import { createHash, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

/* Cópia interna de imagens externas (avisos/banners/corpo do aviso).
   O servidor baixa a imagem uma vez, com proteções anti-SSRF, guarda
   os bytes no banco (tabela media, deduplicado por SHA-256) e o site
   passa a servir /api/media?t=<token aleatório> — o navegador dos membros nunca
   fala com o site de origem (sem rastreamento por IP, sem a imagem
   sumir/mudar depois).

   Proteções da busca:
   - só https, sem credenciais na URL, porta padrão (443);
   - hostname não pode ser localhost/.local nem IP privado, loopback,
     link-local, reservado ou multicast;
   - TODOS os IPs resolvidos no DNS precisam ser públicos e a conexão
     é fixada num IP validado (lookup próprio), com TLS conferido
     contra o hostname — fecha a janela de DNS rebinding entre a
     checagem e a conexão;
   - redirects manuais (máx. 3), cada destino revalidado do zero;
   - timeout total, limite de bytes com leitura em fluxo (não confia
     só no Content-Length), sem cookies nem credenciais;
   - content-type de imagem raster (jpeg/png/webp/gif — SVG recusado,
     pode carregar script) E assinatura (magic bytes) conferindo com
     o tipo declarado. */

export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

export type FetchedImage = {
  bytes: Uint8Array;
  contentType: string;
  sha256: string;
  finalUrl: string;
};

export class ImageCopyError extends Error {}

/** IPv4 privado/reservado/loopback/link-local/multicast/CGNAT/doc. */
function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true; // formato estranho: trata como bloqueado
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local (metadados cloud)
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 + TEST-NET-1 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51) return true; // TEST-NET-2
  if (a === 203 && b === 0) return true; // TEST-NET-3
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast + reservado + broadcast
  return false;
}

/** Expande um IPv6 em 8 grupos de 16 bits (null se malformado).
    Aceita "::", zeros à esquerda e a forma expandida inteira —
    a checagem por prefixo de texto não enxergava, por exemplo,
    0:0:0:0:0:ffff:7f00:0001 (127.0.0.1 mapeado em hexadecimal). */
function expandIpv6(ip: string): number[] | null {
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (side === "") return [];
    const out: number[] = [];
    for (const part of side.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(parseInt(part, 16));
    }
    return out;
  };
  const head = parseSide(halves[0] ?? "");
  if (!head) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const tail = parseSide(halves[1] ?? "");
  if (!tail || head.length + tail.length > 7) return null;
  return [...head, ...Array(8 - head.length - tail.length).fill(0), ...tail];
}

/** IPv6 loopback/ULA/link-local/multicast/doc + IPv4 embutido. */
function isPrivateIpv6(raw: string): boolean {
  const ip = raw.toLowerCase().split("%")[0] ?? "";
  // IPv4 embutido em decimal (::ffff:1.2.3.4, 64:ff9b::1.2.3.4 etc.)
  const embedded = ip.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (embedded && isPrivateIpv4(embedded[1] ?? "")) return true;
  // Forma decimal vira dois grupos hex para expandir igual ao resto.
  let normalized = ip;
  if (embedded) {
    const [a, b, c, d] = (embedded[1] ?? "").split(".").map(Number);
    if ([a, b, c, d].some((n) => n === undefined || n > 255)) return true;
    normalized = ip.slice(0, ip.length - (embedded[1] ?? "").length)
      + (((a ?? 0) << 8) | (b ?? 0)).toString(16) + ":"
      + (((c ?? 0) << 8) | (d ?? 0)).toString(16);
  }
  const g = expandIpv6(normalized);
  if (!g) return true; // formato estranho: bloqueia
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as
    [number, number, number, number, number, number, number, number];
  const headZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;
  if (headZero && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
    return true; // :: (não especificado) e ::1 (loopback)
  }
  // IPv4 mapeado (::ffff:a.b.c.d, inclusive hex ::ffff:7f00:1) e
  // compatível (::a.b.c.d): quem decide é o IPv4 dos últimos 32 bits.
  if (headZero && (g5 === 0xffff || g5 === 0)) {
    return isPrivateIpv4(`${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`);
  }
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentação
  if (g0 === 0x0064 && g1 === 0xff9b) return true; // NAT64 (pode embutir privado)
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isPrivateIpv4(ip);
  if (kind === 6) return isPrivateIpv6(ip);
  return true; // não é IP: bloqueia por segurança neste contexto
}

type Resolver = (hostname: string) => Promise<{ address: string; family: number }[]>;

const defaultResolver: Resolver = async (hostname) =>
  lookup(hostname, { all: true, verbatim: true });

/** Valida a URL e resolve o DNS; devolve um IP público validado. */
async function validateAndResolve(
  url: URL, resolver: Resolver,
): Promise<{ address: string; family: number }> {
  if (url.protocol !== "https:") {
    throw new ImageCopyError("a imagem precisa estar num endereço https.");
  }
  if (url.username || url.password) {
    throw new ImageCopyError("o endereço da imagem não pode ter usuário/senha.");
  }
  if (url.port && url.port !== "443") {
    throw new ImageCopyError("o endereço da imagem usa uma porta não permitida.");
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost")
    || host.endsWith(".local") || host.endsWith(".internal")
    || !host.includes(".")) {
    throw new ImageCopyError("o endereço da imagem não é público.");
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) {
      throw new ImageCopyError("o endereço da imagem aponta para uma rede interna.");
    }
    return { address: host, family: isIP(host) };
  }
  let addresses: { address: string; family: number }[];
  try {
    addresses = await resolver(host);
  } catch {
    throw new ImageCopyError("não foi possível localizar o site da imagem.");
  }
  if (addresses.length === 0) {
    throw new ImageCopyError("não foi possível localizar o site da imagem.");
  }
  // Se QUALQUER endereço for interno, recusa: um nome que mistura
  // público e privado é tentativa de rebinding.
  for (const a of addresses) {
    if (isPrivateIp(a.address)) {
      throw new ImageCopyError("o endereço da imagem aponta para uma rede interna.");
    }
  }
  return addresses[0] as { address: string; family: number };
}

const ALLOWED_TYPES = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
]);

/** Assinatura (magic bytes) precisa bater com o tipo declarado. */
export function sniffImageType(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return "image/png";
  }
  if (bytes.length >= 6) {
    const head = String.fromCharCode(...bytes.slice(0, 6));
    if (head === "GIF87a" || head === "GIF89a") return "image/gif";
  }
  if (bytes.length >= 12) {
    const riff = String.fromCharCode(...bytes.slice(0, 4));
    const webp = String.fromCharCode(...bytes.slice(8, 12));
    if (riff === "RIFF" && webp === "WEBP") return "image/webp";
  }
  return null;
}

type RawResponse = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: AsyncIterable<Uint8Array>;
  destroy: () => void;
};

type Transport = (
  url: URL,
  pinned: { address: string; family: number },
  signal: AbortSignal,
) => Promise<RawResponse>;

/** HTTPS de verdade, conectado no IP validado (TLS pelo hostname). */
const httpsTransport: Transport = (url, pinned, signal) =>
  new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        protocol: "https:",
        hostname: url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        servername: url.hostname,
        // Fixa a conexão no IP já validado: o DNS não é consultado de
        // novo, então não há janela para rebinding.
        lookup: (_host, _opts, cb) => {
          cb(null, pinned.address, pinned.family);
        },
        headers: {
          accept: "image/jpeg,image/png,image/webp,image/gif",
          "user-agent": "PainelFinanceiro/1.0 (copia de imagem do admin)",
        },
        signal,
      },
      (res) => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: res as AsyncIterable<Uint8Array>,
          destroy: () => res.destroy(),
        });
      },
    );
    req.on("error", reject);
    req.end();
  });

export type FetchImageOptions = {
  resolver?: Resolver;
  transport?: Transport;
  maxBytes?: number;
  timeoutMs?: number;
};

/** Baixa a imagem com todas as proteções; lança ImageCopyError com
    mensagem em pt-BR pronta para mostrar ao admin. */
export async function fetchImageCopy(
  rawUrl: string, options: FetchImageOptions = {},
): Promise<FetchedImage> {
  const resolver = options.resolver ?? defaultResolver;
  const transport = options.transport ?? httpsTransport;
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ImageCopyError("o endereço da imagem é inválido.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const pinned = await validateAndResolve(url, resolver);
      let res: RawResponse;
      try {
        res = await transport(url, pinned, controller.signal);
      } catch (err) {
        if (controller.signal.aborted) {
          throw new ImageCopyError("o site da imagem demorou demais para responder.");
        }
        throw new ImageCopyError(
          `não foi possível baixar a imagem (${err instanceof Error ? err.message : "erro de rede"}).`,
        );
      }
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const location = res.headers.location;
        res.destroy();
        const next = Array.isArray(location) ? location[0] : location;
        if (!next) throw new ImageCopyError("o site da imagem redirecionou sem destino.");
        if (hop === MAX_REDIRECTS) {
          throw new ImageCopyError("o endereço da imagem redireciona vezes demais.");
        }
        try {
          url = new URL(next, url);
        } catch {
          throw new ImageCopyError("o site da imagem redirecionou para um endereço inválido.");
        }
        continue; // destino revalidado do zero no próximo giro
      }
      if (res.status !== 200) {
        res.destroy();
        throw new ImageCopyError(`o site da imagem respondeu ${res.status}.`);
      }
      const declared = String(res.headers["content-type"] ?? "")
        .split(";")[0]?.trim().toLowerCase() ?? "";
      if (!ALLOWED_TYPES.has(declared)) {
        res.destroy();
        throw new ImageCopyError(
          declared === "image/svg+xml"
            ? "imagem SVG não é aceita por segurança; use JPG, PNG, WebP ou GIF."
            : "o endereço não aponta para uma imagem JPG, PNG, WebP ou GIF.",
        );
      }
      const declaredLength = Number(res.headers["content-length"] ?? NaN);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        res.destroy();
        throw new ImageCopyError(
          `a imagem passa do limite de ${Math.round(maxBytes / 1024 / 1024)} MB.`,
        );
      }
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for await (const chunk of res.body) {
          total += chunk.length;
          if (total > maxBytes) {
            res.destroy();
            throw new ImageCopyError(
              `a imagem passa do limite de ${Math.round(maxBytes / 1024 / 1024)} MB.`,
            );
          }
          chunks.push(chunk);
        }
      } catch (err) {
        if (err instanceof ImageCopyError) throw err;
        if (controller.signal.aborted) {
          throw new ImageCopyError("o site da imagem demorou demais para responder.");
        }
        throw new ImageCopyError("a imagem foi interrompida durante o download.");
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) { bytes.set(c, offset); offset += c.length; }
      if (bytes.length === 0) {
        throw new ImageCopyError("o site da imagem devolveu um arquivo vazio.");
      }
      const sniffed = sniffImageType(bytes);
      if (!sniffed || sniffed !== declared) {
        throw new ImageCopyError(
          "o arquivo baixado não é uma imagem válida do tipo declarado.",
        );
      }
      return {
        bytes,
        contentType: sniffed,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        finalUrl: url.toString(),
      };
    }
    throw new ImageCopyError("o endereço da imagem redireciona vezes demais.");
  } finally {
    clearTimeout(timer);
  }
}

/** Token de acesso da imagem: aleatório longo (256 bits), gerado
    uma vez por imagem e guardado no banco. Sem login para ver
    (banner público precisa exibir), mas o caminho não é adivinhável,
    não há listagem e token errado/ausente dá 404. Não é o hash do
    conteúdo: quem tem a imagem não deriva o endereço. */
export function newMediaToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Caminho interno servido pelo próprio site. */
export function mediaPath(accessToken: string): string {
  return `/api/media?t=${accessToken}`;
}

export const MEDIA_PATH_RE = /^\/api\/media\?t=([A-Za-z0-9_-]{43,64})$/;
