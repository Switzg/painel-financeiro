import { runAction } from "../server/actions.js";

// Função serverless da Vercel: recebe POST /api com { action, args }
// e responde { result } ou { error: "mensagem em pt-BR" }.
// Roda no runtime Node.js (padrão da Vercel para /api).

type Req = {
  method?: string;
  body?: unknown;
};
type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
};

export default async function handler(req: Req, res: Res) {
  res.setHeader("cache-control", "no-store");
  if (req.method !== "POST") {
    res.status(405).json({ error: "Método não permitido." });
    return;
  }

  let body: { action?: unknown; args?: unknown } = {};
  if (typeof req.body === "string") {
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
  if (!action) {
    res.status(400).json({ error: "Requisição inválida." });
    return;
  }

  try {
    const result = await runAction(action, body.args ?? {});
    res.status(200).json({ result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Algo deu errado. Tente de novo.";
    // Erros de regra/validação voltam com a mensagem; falhas inesperadas
    // também são registradas no log da Vercel para diagnóstico.
    if (!(err instanceof Error) || /turso|libsql|database|fetch|network/i.test(message)) {
      console.error(`[api] ação ${action} falhou:`, err);
    }
    res.status(400).json({ error: message });
  }
}
