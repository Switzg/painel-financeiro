import { runScheduledBackup } from "../server/backup.js";

// Backup semanal automático (Vercel Cron, ver vercel.json): domingo
// 03:00 UTC. A Vercel chama com "Authorization: Bearer <CRON_SECRET>"
// quando a variável CRON_SECRET está cadastrada; sem o segredo certo,
// nada roda. A resposta não traz dado financeiro nenhum.

type Req = {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
};
type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
};

function secretMatches(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export default async function handler(req: Req, res: Res) {
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-content-type-options", "nosniff");
  if (req.method !== "GET") {
    res.status(405).json({ error: "Método não permitido." });
    return;
  }
  const expected = (process.env.CRON_SECRET ?? "").trim();
  const auth = req.headers?.authorization;
  const provided = (Array.isArray(auth) ? auth[0] : auth) ?? "";
  if (expected.length < 16 || !secretMatches(provided, `Bearer ${expected}`)) {
    res.status(401).json({ error: "Não autorizado." });
    return;
  }
  try {
    const result = await runScheduledBackup();
    res.status(200).json(result);
  } catch (err) {
    console.error("[cron-backup] falhou:", err);
    res.status(500).json({ ok: false, error: "Algo deu errado no backup." });
  }
}
