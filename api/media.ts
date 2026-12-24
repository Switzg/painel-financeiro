import { db, ensureSchema, withDbTimeout } from "../server/db.js";
import { createConcurrencyLimiter } from "../server/rateLimit.js";
import { sniffImageType } from "../server/media.js";

// GET /api/media?t=<token>: serve a cópia interna de uma imagem de
// aviso/banner/biblioteca guardada no banco.
// Sem login (banner público precisa exibir), mas protegido:
// - token aleatório longo (256 bits) por imagem, gerado no servidor;
//   sem token, token errado ou imagem inexistente: 404, sem revelar
//   nada. Não há listagem nem enumeração possível.
// - anti-hotlink: pedido embutido em outro site (Referer de outro
//   host ou Sec-Fetch-Site: cross-site) recebe 404. Navegação direta
//   com o link completo (quem o recebeu) e o próprio site passam.
// - só imagem raster validada (assinatura conferida de novo aqui;
//   SVG/script nunca sai), servida com nosniff + CSP sandbox: nada
//   executa a partir desta rota.
// - noindex: buscador não indexa a imagem.

type Req = {
  method?: string; url?: string;
  headers?: Record<string, string | string[] | undefined>;
};

// Paralelismo da mídia: uma página com vários avisos/banners pede
// várias imagens de uma vez (o navegador limita por host), então o
// teto por IP é folgado; ele barra a rajada simultânea que tentaria
// saturar instância/banco baixando blobs em paralelo. Por instância.
const MAX_PARALLEL_PER_IP = 24;
const concurrency = createConcurrencyLimiter(128);

function header(req: Req, name: string): string {
  const v = req.headers?.[name];
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

function clientIp(req: Req): string {
  // x-real-ip (borda) antes de x-forwarded-for (forjável na frente).
  const real = header(req, "x-real-ip").trim();
  const first = header(req, "x-forwarded-for").split(",")[0]?.trim();
  const ip = real || first || "desconhecido";
  return ip.slice(0, 64);
}

type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: (body?: Uint8Array) => void;
};

function notFound(res: Res) {
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-robots-tag", "noindex, nofollow, noarchive");
  res.status(404).json({ error: "Imagem não encontrada." });
}

/** Hotlink: imagem embutida em página de outro site. O próprio
    site (Referer do mesmo host, Sec-Fetch-Site same-origin/same-site)
    e a abertura direta do link (sem Referer, Sec-Fetch-Site none)
    passam; outro site embutindo, não. */
function isHotlink(req: Req): boolean {
  const fetchSite = header(req, "sec-fetch-site").toLowerCase();
  if (fetchSite === "cross-site") return true;
  const referer = header(req, "referer");
  const host = header(req, "host");
  if (referer && host) {
    try {
      return new URL(referer).host !== host;
    } catch {
      return true;
    }
  }
  return false;
}

async function handleRequest(req: Req, res: Res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.status(405).json({ error: "Método não permitido." });
    return;
  }
  const url = new URL(req.url ?? "/api/media", "http://localhost");
  const token = url.searchParams.get("t") ?? "";
  if (!/^[A-Za-z0-9_-]{43,64}$/.test(token) || isHotlink(req)) {
    notFound(res);
    return;
  }
  try {
    await withDbTimeout(ensureSchema(), 20_000);
    // Blob de até 4 MB: timeout próprio para não pendurar a função
    // se o banco travar no meio da leitura da imagem.
    const result = await withDbTimeout(db().execute({
      sql: "SELECT content_type, bytes FROM media WHERE access_token = ?",
      args: [token],
    }), 10_000);
    const row = result.rows[0] as unknown as
      Record<string, unknown> | undefined;
    if (!row) {
      notFound(res);
      return;
    }
    const raw = row.bytes;
    let bytes: Uint8Array;
    if (raw instanceof Uint8Array) bytes = raw;
    else if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
    else if (typeof raw === "string") {
      bytes = Uint8Array.from(Buffer.from(raw, "base64"));
    } else {
      notFound(res);
      return;
    }
    // Só imagem raster validada sai daqui: a assinatura dos bytes
    // precisa conferir com um tipo aceito (jpeg/png/webp/gif),
    // independente do que estiver gravado no banco.
    const contentType = sniffImageType(bytes);
    if (!contentType || contentType !== String(row.content_type)) {
      notFound(res);
      return;
    }
    res.setHeader("content-type", contentType);
    res.setHeader("content-length", String(bytes.length));
    res.setHeader("cache-control", "public, max-age=31536000, immutable");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("content-security-policy", "default-src 'none'; sandbox");
    res.setHeader("x-robots-tag", "noindex, nofollow, noarchive");
    res.setHeader("content-disposition", "inline");
    res.setHeader("cross-origin-resource-policy", "same-origin");
    res.status(200).end(req.method === "HEAD" ? undefined : bytes);
  } catch (err) {
    console.error("[api/media] falhou:", err);
    res.status(500).json({ error: "Não foi possível carregar a imagem." });
  }
}

export default async function handler(req: Req, res: Res) {
  const release = concurrency.acquire([
    { key: `ip:${clientIp(req)}`, limit: MAX_PARALLEL_PER_IP },
  ]);
  if (!release) {
    res.setHeader("retry-after", "2");
    res.status(429).json({ error: "Muitas imagens ao mesmo tempo. Tente de novo." });
    return;
  }
  try {
    await handleRequest(req, res);
  } finally {
    release();
  }
}
