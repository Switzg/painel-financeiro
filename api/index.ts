import { runAction } from "../server/actions.js";

// Função serverless da Vercel: recebe POST /api com { action, args }
// e responde { result } ou { error: "mensagem em pt-BR" }.
// Roda no runtime Node.js (padrão da Vercel para /api).

type Req = {
  method?: string;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
};
type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
};

// Erros internos (banco, rede, SQL) nunca vão para o cliente: só as
// mensagens de regra/validação em pt-BR das ações. O detalhe fica no
// log da Vercel.
const INTERNAL_ERROR =
  /turso|libsql|sqlite|database|sql|constraint|unique|no such|fetch failed|network|econn|timeout|typeerror|referenceerror|undefined is not|null is not|stack/i;

function clientIp(req: Req): string {
  const forwarded = req.headers?.["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
    ?.split(",")[0]?.trim();
  const real = req.headers?.["x-real-ip"];
  const ip = first || (Array.isArray(real) ? real[0] : real) || "desconhecido";
  return ip.slice(0, 64);
}

export default async function handler(req: Req, res: Res) {
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-content-type-options", "nosniff");
  if (req.method !== "POST") {
    res.status(405).json({ error: "Método não permitido." });
    return;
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

  try {
    const result = await runAction(action, body.args ?? {}, { ip: clientIp(req) });
    res.status(200).json({ result });
  } catch (err) {
    const raw = err instanceof Error ? err.message : "";
    const isUserError = raw.length > 0 && raw.length <= 300 && !INTERNAL_ERROR.test(raw);
    if (!isUserError) console.error(`[api] ação ${action} falhou:`, err);
    res.status(400).json({
      error: isUserError ? raw : "Algo deu errado. Tente de novo.",
    });
  }
}
