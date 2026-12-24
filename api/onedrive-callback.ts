import { handleOneDriveCallback } from "../server/backup.js";

// Retorno da autorização da Microsoft (OAuth): GET com ?code&state.
// Confere o state, guarda o refresh token no servidor e volta para o
// painel com ?onedrive=conectado ou ?onedrive=erro. Nenhum token ou
// detalhe técnico aparece na URL de volta.

type Req = {
  method?: string;
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
};
type Res = {
  status: (code: number) => Res;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
  end: (body?: string) => void;
};

export default async function handler(req: Req, res: Res) {
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-content-type-options", "nosniff");
  if (req.method !== "GET") {
    res.status(405).json({ error: "Método não permitido." });
    return;
  }
  let ok = false;
  try {
    const url = new URL(req.url ?? "/", "https://painel.local");
    // O retorno precisa vir do mesmo navegador/sessão do admin que
    // iniciou a conexão: o cookie de sessão acompanha o redirect.
    const cookie = req.headers?.cookie;
    const cookieText = Array.isArray(cookie) ? cookie.join("; ") : (cookie ?? "");
    const sessionToken = /(?:^|;\s*)pf_session=([^;]+)/.exec(cookieText)?.[1];
    ok = (await handleOneDriveCallback(
      url.searchParams.get("code"),
      url.searchParams.get("state"),
      sessionToken ? decodeURIComponent(sessionToken) : null,
    )).ok;
  } catch (err) {
    console.error("[onedrive-callback] falhou:", err);
    ok = false;
  }
  res.setHeader("location", `/?onedrive=${ok ? "conectado" : "erro"}`);
  res.status(302).end();
}
