import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { runAction } from "../server/actions.js";
import { createConcurrencyLimiter } from "../server/rateLimit.js";

// Função serverless da Vercel: recebe POST /api com { action, args }
// e responde { result } ou { error: "mensagem em pt-BR" }.
// Roda no runtime Node.js (padrão da Vercel para /api).
//
// Sessão em cookie httpOnly (pf_session, SameSite=Lax, Secure em
// produção, 7 dias renovados pelo uso): o JavaScript da página não
// lê o token, então um XSS não o rouba. Como cookie vai junto em
// requisição de outro site, a proteção CSRF é dupla:
// 1) Origin, quando presente, precisa ser o próprio host;
// 2) double-submit: o cliente lê o cookie pf_csrf (não httpOnly) e
//    devolve o valor no cabeçalho x-csrf-token; sem bater, recusa.
// Token no corpo ainda é aceito (migração de quem estava logado com
// a versão antiga) e, quando válido, vira cookie na resposta.

type Req = {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
};
type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string | string[]) => void;
};

const SESSION_COOKIE = "pf_session";
const CSRF_COOKIE = "pf_csrf";
// Aparelho confiável: identificador aleatório persistente por
// navegador/app (celular e PC têm os seus). Cookie httpOnly de
// longa duração + cópia em localStorage (cabeçalho x-device-id)
// para sobreviver à limpeza de um dos dois. Não é credencial de
// login: só diz "este aparelho já entrou antes" para o alerta de
// novo acesso não repetir a cada entrada.
const DEVICE_COOKIE = "pf_device";
const DEVICE_MAX_AGE_S = 400 * 24 * 60 * 60;
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{32,128}$/;
const SESSION_MAX_AGE_S = 7 * 24 * 60 * 60;
// Ações que criam sessão: a resposta traz o token uma vez para virar
// cookie aqui; o cliente não guarda token nenhum.
const SESSION_ACTIONS = new Set(["login", "loginTotp", "register", "passkeyLogin"]);

// Erros internos (banco, rede, SQL) nunca vão para o cliente: só as
// mensagens de regra/validação em pt-BR das ações. O detalhe fica no
// log da Vercel.
const INTERNAL_ERROR =
  /turso|libsql|sqlite|database|sql|constraint|unique|no such|fetch failed|network|econn|timeout|typeerror|referenceerror|undefined is not|null is not|stack/i;

function header(req: Req, name: string): string | undefined {
  const v = req.headers?.[name];
  return Array.isArray(v) ? v[0] : v;
}

function clientIp(req: Req): string {
  // x-real-ip é posto pela borda (Vercel) e não é forjável pelo
  // cliente; x-forwarded-for pode vir com valores inventados na
  // frente da cadeia. Preferir o primeiro.
  const real = header(req, "x-real-ip")?.trim();
  const forwarded = header(req, "x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  const ip = real || first || "desconhecido";
  return ip.slice(0, 64);
}

function parseCookies(req: Req): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header(req, "cookie") ?? "").split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    try {
      out[name] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch { /* cookie malformado é ignorado */ }
  }
  return out;
}

function cookieAttrs(req: Req, httpOnly: boolean, maxAge: number): string {
  const host = header(req, "host") ?? "";
  const secure = process.env.VERCEL || (!host.startsWith("localhost")
    && !host.startsWith("127.0.0.1"));
  return [
    "Path=/",
    `Max-Age=${maxAge}`,
    "SameSite=Lax",
    httpOnly ? "HttpOnly" : "",
    secure ? "Secure" : "",
  ].filter(Boolean).join("; ");
}

function sessionCookies(req: Req, token: string): string[] {
  const csrf = randomBytes(32).toString("hex");
  return [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}; ${cookieAttrs(req, true, SESSION_MAX_AGE_S)}`,
    `${CSRF_COOKIE}=${csrf}; ${cookieAttrs(req, false, SESSION_MAX_AGE_S)}`,
  ];
}

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a); const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// Rate limit global por IP (janela de 1 min). Memória da instância:
// serverless pode ter várias, então é uma barreira contra flood,
// somada aos limites persistentes de login/2FA/registro no banco.
const hits = new Map<string, number[]>();

// Limite de paralelismo (além do por minuto): requisições EM
// ANDAMENTO ao mesmo tempo. A interface faz algumas chamadas em
// paralelo ao abrir (auth, dashboard, avisos...), então os tetos têm
// folga para uso normal; o que eles barram é a rajada simultânea
// pesada de um mesmo IP/sessão saturando instância e banco. Excesso
// recebe 429 imediato (sem fila). Por instância serverless, como o
// limite por minuto acima.
const MAX_PARALLEL_PER_IP = 12;
const MAX_PARALLEL_PER_SESSION = 8;
const concurrency = createConcurrencyLimiter(96);
const MAX_RATE_ENTRIES = 5000;
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  list.push(now);
  // Reinsere no fim: a ordem do mapa vira ordem de uso recente.
  hits.delete(ip);
  hits.set(ip, list);
  if (hits.size > MAX_RATE_ENTRIES) {
    // Expurga expirados primeiro; se ainda passar do teto, sai quem
    // está há mais tempo sem uso. Nunca limpa tudo: limpar zerava o
    // contador de todo mundo (inclusive de quem estava no limite).
    for (const [key, times] of hits) {
      if (hits.size <= MAX_RATE_ENTRIES) break;
      if (key !== ip && times.every((t) => now - t >= 60_000)) {
        hits.delete(key);
      }
    }
    for (const key of hits.keys()) {
      if (hits.size <= MAX_RATE_ENTRIES) break;
      if (key !== ip) hits.delete(key);
    }
  }
  return list.length > 240;
}

async function handleRequest(req: Req, res: Res) {
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-content-type-options", "nosniff");
  if (rateLimited(clientIp(req))) {
    res.setHeader("retry-after", "60");
    res.status(429).json({ error: "Muitas requisições. Aguarde um minuto e tente de novo." });
    return;
  }
  if (req.method !== "POST") {
    res.status(405).json({ error: "Método não permitido." });
    return;
  }

  // CSRF (1): Origin de outro site nunca chama a API.
  const host = header(req, "host") ?? "";
  const origin = header(req, "origin");
  if (origin) {
    let originHost = "";
    try { originHost = new URL(origin).host; } catch { originHost = ""; }
    if (!originHost || originHost !== host) {
      res.status(403).json({ error: "Origem não permitida." });
      return;
    }
  }

  let body: { action?: unknown; args?: unknown } = {};
  if (typeof req.body === "string") {
    if (req.body.length > 4_000_000) {
      res.status(413).json({ error: "Requisição grande demais." });
      return;
    }
    try {
      body = JSON.parse(req.body) as typeof body;
    } catch {
      res.status(400).json({ error: "Requisição inválida." });
      return;
    }
  } else if (req.body && typeof req.body === "object") {
    body = req.body as typeof body;
  }

  const action = typeof body.action === "string" ? body.action : "";
  if (!action || action.length > 64) {
    res.status(400).json({ error: "Requisição inválida." });
    return;
  }

  const cookies = parseCookies(req);
  const cookieDevice = cookies[DEVICE_COOKIE] ?? "";
  const headerDevice = header(req, "x-device-id") ?? "";
  const deviceId = DEVICE_ID_RE.test(cookieDevice) ? cookieDevice
    : DEVICE_ID_RE.test(headerDevice) ? headerDevice
      : randomBytes(32).toString("hex");
  const cookieToken = cookies[SESSION_COOKIE];
  const argsObj = body.args && typeof body.args === "object" && !Array.isArray(body.args)
    ? body.args as Record<string, unknown> : {};
  const bodyToken = typeof argsObj.token === "string" && argsObj.token
    ? argsObj.token : undefined;

  // CSRF (2): autenticado pelo cookie (sem token no corpo), o
  // cabeçalho precisa repetir o cookie pf_csrf (double-submit).
  const READ_ACTIONS = new Set([
    "getAuthState", "getDashboard", "getYearReview", "listCaixinhas",
  ]);
  if (cookieToken && !bodyToken) {
    const csrfCookie = cookies[CSRF_COOKIE] ?? "";
    const csrfHeader = header(req, "x-csrf-token") ?? "";
    // Sem cookie CSRF ainda (sessão migrada), só leitura passa — e a
    // resposta já grava o pf_csrf para as próximas chamadas.
    const csrfOk = csrfCookie
      ? safeEqual(csrfCookie, csrfHeader)
      : READ_ACTIONS.has(action);
    if (!csrfOk) {
      res.status(403).json({
        error: "Sessão expirada ou inválida. Recarregue a página e entre novamente.",
      });
      return;
    }
  }

  try {
    const result = await runAction(action, body.args ?? {}, {
      ip: clientIp(req),
      userAgent: header(req, "user-agent")?.slice(0, 300),
      host,
      sessionToken: cookieToken,
      deviceId,
    }) as Record<string, unknown> | null;

    const setCookies: string[] = [];
    if (action === "logout") {
      setCookies.push(
        `${SESSION_COOKIE}=; ${cookieAttrs(req, true, 0)}`,
        `${CSRF_COOKIE}=; ${cookieAttrs(req, false, 0)}`,
      );
    } else if (result && typeof result.token === "string"
      && SESSION_ACTIONS.has(action)) {
      // Login/registro: token vira cookie httpOnly e sai da resposta.
      setCookies.push(...sessionCookies(req, result.token));
      delete result.token;
    } else if (bodyToken && result && result.user) {
      // Migração: token antigo (localStorage) válido vira cookie.
      setCookies.push(...sessionCookies(req, bodyToken));
    } else if (cookieToken) {
      // Renovação pelo uso: sessão e CSRF acompanham os 7 dias do
      // servidor juntos (valor do CSRF mantido; só nasce um novo se
      // ainda não havia — sessão migrada). Sem renovar o CSRF, ele
      // vencia antes da sessão e as escritas passavam a ser recusadas.
      setCookies.push(
        `${SESSION_COOKIE}=${encodeURIComponent(cookieToken)}; ${cookieAttrs(req, true, SESSION_MAX_AGE_S)}`,
        `${CSRF_COOKIE}=${cookies[CSRF_COOKIE] ?? randomBytes(32).toString("hex")}; ${cookieAttrs(req, false, SESSION_MAX_AGE_S)}`,
      );
    }
    // Fixa/renova o aparelho quando há sessão (login, uso logado e
    // até no sair — é o que reconhece o mesmo celular/PC na próxima
    // entrada). Visitante sem conta não ganha o cookie.
    if (cookieToken || bodyToken || action === "logout"
      || (result && typeof result === "object" && "user" in result && result.user)) {
      setCookies.push(
        `${DEVICE_COOKIE}=${encodeURIComponent(deviceId)}; ${cookieAttrs(req, true, DEVICE_MAX_AGE_S)}`,
      );
      res.setHeader("x-device-id", deviceId);
    }
    if (setCookies.length > 0) res.setHeader("set-cookie", setCookies);
    res.status(200).json({ result });
  } catch (err) {
    const raw = err instanceof Error ? err.message : "";
    const isUserError = raw.length > 0 && raw.length <= 300 && !INTERNAL_ERROR.test(raw);
    if (!isUserError) console.error(`[api] ação ${action} falhou:`, err);
    // Erro do usuário (regra/validação): 400 com a mensagem.
    // Erro interno: 500 genérico, detalhe só no log.
    res.status(isUserError ? 400 : 500).json({
      error: isUserError ? raw : "Algo deu errado. Tente de novo.",
    });
  }
}

export default async function handler(req: Req, res: Res) {
  const keys = [{ key: `ip:${clientIp(req)}`, limit: MAX_PARALLEL_PER_IP }];
  const sessionToken = parseCookies(req)[SESSION_COOKIE];
  if (sessionToken) {
    // Só o hash entra no mapa em memória, nunca o token em si.
    const sessionKey = createHash("sha256").update(sessionToken).digest("hex");
    keys.push({ key: `sess:${sessionKey}`, limit: MAX_PARALLEL_PER_SESSION });
  }
  const release = concurrency.acquire(keys);
  if (!release) {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("retry-after", "2");
    res.status(429).json({
      error: "Muitas requisições ao mesmo tempo. Aguarde alguns segundos e tente de novo.",
    });
    return;
  }
  try {
    await handleRequest(req, res);
  } finally {
    release();
  }
}
