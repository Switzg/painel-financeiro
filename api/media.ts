import { db, ensureSchema, withDbTimeout } from "../server/db.js";
import { createConcurrencyLimiter } from "../server/rateLimit.js";

// GET /api/media?h=<sha256>: serve a cópia interna de uma imagem de
// aviso/banner guardada no banco. O hash é o endereço (conteúdo
// imutável): cache longo e sem cookie — quem tem o link vê a imagem,
// que é conteúdo publicado para os membros (nada financeiro aqui).
// Sem listagem nem enumeração possível (256 bits).

type Req = {
  method?: string; url?: string;
  headers?: Record<string, string | string[] | undefined>;
};

// Paralelismo da mídia pública: uma página com vários avisos/banners
// pede várias imagens de uma vez (o navegador limita por host), então
// o teto por IP é folgado; ele barra a rajada simultânea que tentaria
// saturar instância/banco baixando blobs em paralelo. Por instância.
const MAX_PARALLEL_PER_IP = 24;
const concurrency = createConcurrencyLimiter(128);

function clientIp(req: Req): string {
  const forwarded = req.headers?.["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
    ?.split(",")[0]?.trim();
  const real = req.headers?.["x-real-ip"];
  const ip = first || (Array.isArray(real) ? real[0] : real) || "desconhecido";
  return ip.slice(0, 64);
}
type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: (body?: Uint8Array) => void;
};

async function handleRequest(req: Req, res: Res) {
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
    await withDbTimeout(ensureSchema(), 20_000);
    // Blob de até 4 MB: timeout próprio para não pendurar a função
    // se o banco travar no meio da leitura da imagem.
    const result = await withDbTimeout(db().execute({
      sql: "SELECT content_type, bytes FROM media WHERE sha256 = ?",
      args: [hash],
    }), 10_000);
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
