import { createConcurrencyLimiter } from "../server/rateLimit.js";

// Download e verificação de atualização do aplicativo Android pelo
// PRÓPRIO site, sem mandar a pessoa para fora:
//
//   GET /baixar-apk        -> o APK mais recente (rewrite p/ cá)
//   GET /api/apk?info=1    -> { latest, versionName, downloadPath }
//
// Quem busca o arquivo é o servidor: ele descobre a release mais
// recente (apk-N) e repassa os bytes em fluxo (streaming) com o
// domínio do site na barra de endereços. O aparelho de quem baixa
// nunca fala com o serviço onde o arquivo fica guardado — nem o IP
// dele chega lá; só o servidor faz essa requisição. Isso passa mais
// confiança para quem não conhece esse serviço e ainda permite
// tirar o domínio dele do CSP da página.
//
// A versão é descoberta pelo redirecionamento do endereço "latest"
// (sem API e sem token, então sem limite de chamadas de API). O
// resultado fica em memória da instância por alguns minutos; o
// arquivo em si é buscado na hora, porque o endereço final dele é
// assinado e expira.

const LATEST_URL =
  "https://github.com/Switzg/painel-financeiro/releases/latest/download/meryw.apk";
const RELEASE_URL = (version: number) =>
  `https://github.com/Switzg/painel-financeiro/releases/download/apk-${version}/meryw.apk`;
const VERSION_CACHE_MS = 5 * 60 * 1000;
const MAX_APK_BYTES = 200 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 20_000;

type Req = {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
  on?: (event: string, listener: () => void) => void;
};
type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
  write: (chunk: Uint8Array) => boolean;
  end: (body?: Uint8Array) => void;
  on?: (event: string, listener: () => void) => void;
  headersSent?: boolean;
};

// Download é pesado (alguns MB por vez): teto de paralelismo por IP
// e por instância, como nas imagens públicas. O cache de borda
// (s-maxage abaixo) absorve a maior parte dos downloads repetidos.
const concurrency = createConcurrencyLimiter(32);
const MAX_PARALLEL_PER_IP = 4;

function clientIp(req: Req): string {
  const forwarded = req.headers?.["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
    ?.split(",")[0]?.trim();
  const real = req.headers?.["x-real-ip"];
  // x-real-ip (borda) antes de x-forwarded-for (forjável na frente).
  const ip = (Array.isArray(real) ? real[0] : real)?.trim() || first || "desconhecido";
  return ip.slice(0, 64);
}

let cachedVersion: { version: number; expiresAt: number } | null = null;
let resolving: Promise<number> | null = null;

async function resolveLatestVersion(): Promise<number> {
  if (cachedVersion && cachedVersion.expiresAt > Date.now()) {
    return cachedVersion.version;
  }
  // Várias requisições ao mesmo tempo compartilham uma descoberta só.
  resolving ??= (async () => {
    const res = await fetch(LATEST_URL, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      headers: { "user-agent": "Meryw (download do aplicativo)" },
    });
    const location = res.headers.get("location") ?? "";
    const match = /\/releases\/download\/apk-(\d+)\/meryw\.apk(?:[?#]|$)/.exec(location);
    if (!match) throw new Error(`release inesperada: ${res.status}`);
    const version = Number(match[1]);
    if (!Number.isSafeInteger(version) || version <= 0) {
      throw new Error("versão inválida");
    }
    cachedVersion = { version, expiresAt: Date.now() + VERSION_CACHE_MS };
    return version;
  })().finally(() => { resolving = null; });
  return resolving;
}

function fail(res: Res, status: number, message: string) {
  res.setHeader("cache-control", "no-store");
  res.status(status).json({ error: message });
}

async function handleInfo(res: Res) {
  const latest = await resolveLatestVersion();
  res.setHeader("cache-control", "public, max-age=0, s-maxage=300, stale-while-revalidate=600");
  res.status(200).json({
    latest,
    versionName: `1.${latest}`,
    downloadPath: "/baixar-apk",
  });
}

async function handleDownload(req: Req, res: Res) {
  const version = await resolveLatestVersion();
  const range = req.headers?.range;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  let upstream: Response;
  try {
    upstream = await fetch(RELEASE_URL(version), {
      method: req.method === "HEAD" ? "HEAD" : "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent": "Meryw (download do aplicativo)",
        ...(typeof range === "string" && /^bytes=\d*-\d*$/.test(range)
          ? { range }
          : {}),
      },
    });
  } finally {
    // O prazo vale para começar a responder; o corpo pode demorar
    // conforme a conexão de quem baixa.
    clearTimeout(timer);
  }
  if (upstream.status !== 200 && upstream.status !== 206) {
    throw new Error(`arquivo respondeu ${upstream.status}`);
  }
  const length = Number(upstream.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_APK_BYTES) {
    throw new Error("arquivo grande demais");
  }
  res.setHeader("content-type", "application/vnd.android.package-archive");
  res.setHeader(
    "content-disposition",
    `attachment; filename="meryw-1.${version}.apk"`,
  );
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("x-meryw-app-version", `1.${version}`);
  res.setHeader("accept-ranges", "bytes");
  if (Number.isFinite(length) && length >= 0) {
    res.setHeader("content-length", String(length));
  }
  const contentRange = upstream.headers.get("content-range");
  if (upstream.status === 206 && contentRange) {
    res.setHeader("content-range", contentRange);
    res.setHeader("cache-control", "no-store");
  } else {
    // Cache de borda curto: downloads repetidos não pesam no servidor
    // e uma versão nova aparece em poucos minutos.
    res.setHeader("cache-control", "public, max-age=0, s-maxage=300, stale-while-revalidate=600");
  }
  res.status(upstream.status);
  if (req.method === "HEAD" || !upstream.body) {
    res.end();
    return;
  }
  const reader = upstream.body.getReader();
  let clientGone = false;
  req.on?.("close", () => {
    clientGone = true;
    void reader.cancel().catch(() => {});
  });
  for (;;) {
    const { done, value } = await reader.read();
    if (done || clientGone) break;
    if (value && !res.write(value)) {
      // Espera a conexão de quem baixa esvaziar antes de ler mais.
      await new Promise<void>((resolve) => {
        let settled = false;
        const wake = () => { if (!settled) { settled = true; resolve(); } };
        res.on?.("drain", wake);
        setTimeout(wake, 5_000);
      });
    }
  }
  if (!clientGone) res.end();
}

export default async function handler(req: Req, res: Res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    fail(res, 405, "Método não permitido.");
    return;
  }
  const release = concurrency.acquire([
    { key: `ip:${clientIp(req)}`, limit: MAX_PARALLEL_PER_IP },
  ]);
  if (!release) {
    res.setHeader("retry-after", "5");
    fail(res, 429, "Muitos downloads ao mesmo tempo. Tente de novo em instantes.");
    return;
  }
  try {
    const url = new URL(req.url ?? "/api/apk", "http://localhost");
    if (url.searchParams.get("info") === "1") await handleInfo(res);
    else await handleDownload(req, res);
  } catch (err) {
    console.error("[api/apk] falhou:", err);
    if (!res.headersSent) {
      fail(res, 502, "Não foi possível baixar o aplicativo agora. Tente de novo em instantes.");
    } else {
      res.end();
    }
  } finally {
    release();
  }
}
