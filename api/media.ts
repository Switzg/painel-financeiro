import { db, ensureSchema } from "../server/db.js";

// GET /api/media?h=<sha256>: serve a cópia interna de uma imagem de
// aviso/banner guardada no banco. O hash é o endereço (conteúdo
// imutável): cache longo e sem cookie — quem tem o link vê a imagem,
// que é conteúdo publicado para os membros (nada financeiro aqui).
// Sem listagem nem enumeração possível (256 bits).

type Req = { method?: string; url?: string };
type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: (body?: Uint8Array) => void;
};

export default async function handler(req: Req, res: Res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.status(405).json({ error: "Método não permitido." });
    return;
  }
  const url = new URL(req.url ?? "/api/media", "http://localhost");
  const hash = url.searchParams.get("h") ?? "";
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    res.status(400).json({ error: "Imagem inválida." });
    return;
  }
  try {
    await ensureSchema();
    const result = await db().execute({
      sql: "SELECT content_type, bytes FROM media WHERE sha256 = ?",
      args: [hash],
    });
    const row = result.rows[0] as unknown as
      Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: "Imagem não encontrada." });
      return;
    }
    const raw = row.bytes;
    let bytes: Uint8Array;
    if (raw instanceof Uint8Array) bytes = raw;
    else if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
    else if (typeof raw === "string") {
      bytes = Uint8Array.from(Buffer.from(raw, "base64"));
    } else {
      res.status(404).json({ error: "Imagem não encontrada." });
      return;
    }
    res.setHeader("content-type", String(row.content_type));
    res.setHeader("content-length", String(bytes.length));
    res.setHeader("cache-control", "public, max-age=31536000, immutable");
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("content-disposition", "inline");
    res.status(200).end(req.method === "HEAD" ? undefined : bytes);
  } catch (err) {
    console.error("[api/media] falhou:", err);
    res.status(500).json({ error: "Não foi possível carregar a imagem." });
  }
}
