import { z } from "zod";
import { db, ensureSchema } from "./db.js";
import { safeRichUrl, sanitizeRichHtml } from "./richText.js";

/* Backup automático criptografado no OneDrive (Microsoft Graph).
 *
 * Como funciona a criptografia (decisão consciente, documentada):
 * - Existe uma chave de backup aleatória (32 bytes), gerada quando o
 *   administrador define a senha de backup.
 * - Cada arquivo é criptografado com AES-256-GCM usando essa chave
 *   (IV novo a cada arquivo).
 * - A chave fica guardada no banco de duas formas, nunca em texto puro:
 *   1) protegida pela senha de backup (PBKDF2 600 mil iterações) — é
 *      essa cópia que vai dentro do cabeçalho do arquivo e permite
 *      restaurar com a senha, mesmo se o servidor for perdido;
 *   2) protegida por um segredo do servidor (BACKUP_ENCRYPTION_KEY,
 *      variável de ambiente na Vercel) — é o que permite o backup
 *      semanal automático rodar sem ninguém digitar a senha.
 * - Consequências honestas: quem invadir só o OneDrive não lê nada
 *   (precisa da senha). Quem invadir banco + variáveis de ambiente do
 *   servidor consegue ler os backups — por isso o segredo fica fora do
 *   banco. Se esquecer a senha de backup, os arquivos antigos ficam
 *   ilegíveis (dá para definir uma senha nova, mas ela só vale para os
 *   próximos backups).
 *
 * OneDrive: OAuth2 (authorization code) com o escopo mínimo
 * Files.ReadWrite.AppFolder — o painel só enxerga a própria pasta do
 * aplicativo (Apps > Painel Financeiro), nunca o restante do OneDrive.
 * O refresh token fica só no servidor, nunca vai para o cliente nem
 * para logs, e no banco fica criptografado com AES-256-GCM (chave
 * derivada por HKDF do mesmo BACKUP_ENCRYPTION_KEY, com domínio
 * próprio — separada da chave que protege a chave de backup).
 * Registros antigos com o token em texto puro são lidos uma vez e
 * regravados criptografados na primeira leitura (migração
 * compatível, sem precisar reconectar o OneDrive).
 *
 * Conteúdo (payload v2): backup COMPLETO do site — todas as contas
 * (inclusive hash de senha, segredo de 2FA ativo, códigos de
 * recuperação como hash e chaves públicas de passkey, para as contas
 * voltarem funcionando numa restauração), finanças de todas as
 * contas, tickets/mensagens, avisos, banners, mídia (bytes em
 * base64), planos/cupons/licenças, notificações, denúncias,
 * seguidores, metas, preferências, pagamentos de assinatura,
 * engajamento, eventos de login, log de auditoria e configurações
 * do site. Tudo isso só existe dentro do arquivo AES-256-GCM aberto
 * pela senha de backup — nenhum segredo vai em claro no arquivo.
 * FORA do backup, de propósito (efêmero ou sensível demais):
 * sessões, desafios de login/passkey, states de OAuth, tentativas
 * de login, segredo de 2FA pendente (não confirmado) e a tabela
 * backup_config inteira (refresh token do OneDrive e chaves
 * protegidas nunca entram no arquivo). Consequências: restaurar um
 * backup v2 substitui TODOS os dados do site pelos do arquivo,
 * encerra todas as sessões (todo mundo entra de novo) e preserva a
 * conexão atual do OneDrive/senha de backup deste servidor; num
 * servidor novo, é preciso reconectar o OneDrive e definir a senha
 * de backup de novo depois de restaurar (os arquivos antigos
 * continuam abrindo com a senha da época deles).
 * Backups antigos (payload v1, só finanças do administrador)
 * continuam restauráveis pelo caminho antigo. */

const RETENTION = 12; // backups guardados no OneDrive
const STATE_TTL_MS = 10 * 60 * 1000;
const PBKDF2_ITERATIONS = 600_000;
const MAX_CENTS = 10_000_000_000;
const FILE_RE = /^painel-backup-\d{4}-\d{2}-\d{2}\.json\.enc$/;
/** Teto do arquivo aceito na restauração (o caminho pelo navegador
    tem teto menor, do transporte; pelo OneDrive vale este). */
export const MAX_BACKUP_FILE_CHARS = 64_000_000;
/** Teto para baixar o arquivo pela resposta da ação (limite de
    payload da função serverless); acima disso, o arquivo fica no
    OneDrive e a restauração é feita direto de lá. */
export const MAX_BACKUP_DOWNLOAD_CHARS = 3_800_000;

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}
function clientId(): string { return env("ONEDRIVE_CLIENT_ID"); }
function clientSecret(): string { return env("ONEDRIVE_CLIENT_SECRET"); }
function redirectUri(): string {
  return env("ONEDRIVE_REDIRECT_URI")
    || "https://painel-financeiro-ebon-five.vercel.app/api/onedrive-callback";
}
function authBase(): string {
  return (env("MICROSOFT_AUTH_BASE")
    || "https://login.microsoftonline.com/consumers/oauth2/v2.0").replace(/\/$/, "");
}
function graphBase(): string {
  return (env("GRAPH_API_BASE") || "https://graph.microsoft.com/v1.0").replace(/\/$/, "");
}
const SCOPES = "Files.ReadWrite.AppFolder offline_access";

export function backupEnvStatus() {
  return {
    clientConfigured: Boolean(clientId() && clientSecret()),
    serverKeyConfigured: env("BACKUP_ENCRYPTION_KEY").length >= 16,
    cronConfigured: env("CRON_SECRET").length >= 16,
    redirectUri: redirectUri(),
  };
}

/* ---------------- utilidades ---------------- */

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toHex(new Uint8Array(digest));
}
async function pbkdf2Key(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt.buffer as ArrayBuffer, iterations }, key, 256,
  );
  return new Uint8Array(bits);
}
async function aesEncrypt(
  keyBytes: Uint8Array, plain: Uint8Array, aad?: string,
): Promise<{ iv: string; data: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", keyBytes.buffer as ArrayBuffer, "AES-GCM", false, ["encrypt"]);
  const cipher = await crypto.subtle.encrypt(
    {
      name: "AES-GCM", iv: iv.buffer as ArrayBuffer,
      ...(aad ? { additionalData: new TextEncoder().encode(aad).buffer as ArrayBuffer } : {}),
    },
    key, plain.buffer as ArrayBuffer,
  );
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(cipher)) };
}
async function aesDecrypt(
  keyBytes: Uint8Array, ivB64: string, dataB64: string, aad?: string,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", keyBytes.buffer as ArrayBuffer, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM", iv: fromBase64(ivB64).buffer as ArrayBuffer,
      ...(aad ? { additionalData: new TextEncoder().encode(aad).buffer as ArrayBuffer } : {}),
    },
    key, fromBase64(dataB64).buffer as ArrayBuffer,
  );
  return new Uint8Array(plain);
}

/** Chave do servidor a partir de BACKUP_ENCRYPTION_KEY: aceita base64
    de 32 bytes ou qualquer texto longo (deriva com SHA-256). */
async function serverKey(): Promise<Uint8Array> {
  const raw = env("BACKUP_ENCRYPTION_KEY");
  if (raw.length < 16) {
    throw new Error("Backup ainda não configurado no servidor (falta a chave de criptografia).");
  }
  try {
    const decoded = fromBase64(raw);
    if (decoded.length === 32) return decoded;
  } catch { /* segue para derivação por hash */ }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return new Uint8Array(digest);
}

/* ---------------- refresh token criptografado no banco ----------------
 * Formato gravado em backup_config.refresh_token:
 *   enc:v1:<iv base64>:<ciphertext base64>
 * Qualquer outro valor não vazio é tratado como token antigo em
 * texto puro (migração: lê, usa e regrava neste formato).
 * A chave é derivada por HKDF-SHA256 do segredo do servidor já
 * existente (BACKUP_ENCRYPTION_KEY via serverKey()), com info
 * própria: comprometer esta chave não abre a chave de backup, e
 * vice-versa. O AAD amarra o ciphertext a esta coluna/versão. */
const TOKEN_ENC_PREFIX = "enc:v1:";
const TOKEN_AAD = "meryw:backup_config.refresh_token:v1";

async function refreshTokenKey(): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey(
    "raw", (await serverKey()).buffer as ArrayBuffer, "HKDF", false, ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF", hash: "SHA-256",
      salt: new TextEncoder().encode("meryw-backup").buffer as ArrayBuffer,
      info: new TextEncoder().encode("onedrive-refresh-token-v1").buffer as ArrayBuffer,
    },
    base, 256,
  );
  return new Uint8Array(bits);
}

async function encryptRefreshToken(token: string): Promise<string> {
  const { iv, data } = await aesEncrypt(
    await refreshTokenKey(), new TextEncoder().encode(token), TOKEN_AAD,
  );
  return `${TOKEN_ENC_PREFIX}${iv}:${data}`;
}

async function decryptRefreshToken(stored: string): Promise<string> {
  const [iv, data, ...rest] = stored.slice(TOKEN_ENC_PREFIX.length).split(":");
  if (!iv || !data || rest.length > 0) throw new Error("token ilegível");
  const plain = await aesDecrypt(await refreshTokenKey(), iv, data, TOKEN_AAD);
  return new TextDecoder().decode(plain);
}

function saoPauloDateKey(ts: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(ts));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/* ---------------- configuração guardada no banco ---------------- */

type BackupConfig = {
  /** Refresh token já aberto (nunca o valor gravado no banco). */
  refreshToken: string | null;
  /** Há token gravado, mas ele não abriu (segredo do servidor
      ausente/trocado ou valor danificado): reconectar resolve. */
  refreshTokenUnreadable: boolean;
  accountName: string | null;
  connectedAt: number | null;
  wrappedKeyPassword: string | null; // JSON {salt, iv, data}
  wrappedKeyServer: string | null;   // JSON {iv, data}
  passwordSetAt: number | null;
  lastBackupAt: number | null;
  lastBackupFile: string | null;
  lastBackupStatus: string | null;   // "ok" | "erro" | "ignorado"
  lastBackupError: string | null;    // mensagem genérica em pt-BR
};

const numOrNull = (v: unknown): number | null =>
  v === null || v === undefined ? null : Number(v);
const strOrNull = (v: unknown): string | null =>
  v === null || v === undefined || String(v) === "" ? null : String(v);

async function loadConfig(): Promise<BackupConfig> {
  const res = await db().execute("SELECT * FROM backup_config WHERE id = 1");
  const r = (res.rows[0] ?? {}) as unknown as Record<string, unknown>;
  const storedToken = strOrNull(r.refresh_token);
  let refreshToken: string | null = null;
  let refreshTokenUnreadable = false;
  if (storedToken?.startsWith(TOKEN_ENC_PREFIX)) {
    try {
      refreshToken = await decryptRefreshToken(storedToken);
    } catch {
      // Segredo ausente/trocado ou valor danificado: não derruba o
      // painel; o status mostra conectado e o backup pede reconexão.
      refreshTokenUnreadable = true;
    }
  } else if (storedToken) {
    // Migração compatível: token antigo em texto puro. Usa o valor
    // e regrava criptografado — só se o valor no banco ainda for
    // exatamente este (não ressuscita token desconectado/girado por
    // outra requisição no meio do caminho). Se o segredo do
    // servidor ainda não estiver configurado, mantém como está e
    // tenta de novo na próxima leitura.
    refreshToken = storedToken;
    try {
      const encrypted = await encryptRefreshToken(storedToken);
      await db().execute({
        sql: `UPDATE backup_config SET refresh_token = ?, updated_at = ?
              WHERE id = 1 AND refresh_token = ?`,
        args: [encrypted, Date.now(), storedToken],
      });
    } catch { /* sem segredo configurado: migra quando houver */ }
  }
  return {
    refreshToken,
    refreshTokenUnreadable,
    accountName: strOrNull(r.account_name),
    connectedAt: numOrNull(r.connected_at),
    wrappedKeyPassword: strOrNull(r.wrapped_key_password),
    wrappedKeyServer: strOrNull(r.wrapped_key_server),
    passwordSetAt: numOrNull(r.password_set_at),
    lastBackupAt: numOrNull(r.last_backup_at),
    lastBackupFile: strOrNull(r.last_backup_file),
    lastBackupStatus: strOrNull(r.last_backup_status),
    lastBackupError: strOrNull(r.last_backup_error),
  };
}

async function saveConfig(patch: Partial<Record<string, string | number | null>>) {
  const cols = Object.keys(patch);
  if (cols.length === 0) return;
  const now = Date.now();
  const insertCols = ["id", ...cols, "updated_at"];
  const placeholders = insertCols.map(() => "?").join(", ");
  const updates = [...cols, "updated_at"].map((c) => `${c} = excluded.${c}`).join(", ");
  await db().execute({
    sql: `INSERT INTO backup_config (${insertCols.join(", ")}) VALUES (${placeholders})
          ON CONFLICT(id) DO UPDATE SET ${updates}`,
    args: [1, ...cols.map((c) => patch[c] ?? null), now],
  });
}

async function recordStatus(status: "ok" | "erro" | "ignorado", file: string | null, error: string | null) {
  await saveConfig({
    last_backup_at: Date.now(),
    last_backup_file: file,
    last_backup_status: status,
    last_backup_error: error,
  });
}

export async function getBackupStatus() {
  await ensureSchema();
  const cfg = await loadConfig();
  return {
    ...backupEnvStatus(),
    connected: Boolean(cfg.refreshToken) || cfg.refreshTokenUnreadable,
    tokenUnreadable: cfg.refreshTokenUnreadable,
    accountName: cfg.accountName,
    connectedAt: cfg.connectedAt ? new Date(cfg.connectedAt).toISOString() : null,
    passwordSet: Boolean(cfg.wrappedKeyPassword),
    passwordSetAt: cfg.passwordSetAt ? new Date(cfg.passwordSetAt).toISOString() : null,
    lastBackupAt: cfg.lastBackupAt ? new Date(cfg.lastBackupAt).toISOString() : null,
    lastBackupFile: cfg.lastBackupFile,
    lastBackupStatus: cfg.lastBackupStatus,
    lastBackupError: cfg.lastBackupError,
    retention: RETENTION,
  };
}

/* ---------------- conexão OAuth com a Microsoft ---------------- */

export async function startOneDriveConnect(
  adminUserId: number, sessionToken: string,
): Promise<{ authorizeUrl: string }> {
  await ensureSchema();
  if (!clientId() || !clientSecret()) {
    throw new Error("OneDrive ainda não configurado no servidor (faltam as credenciais do aplicativo Microsoft).");
  }
  // O token só é guardado criptografado: sem o segredo do servidor
  // não há onde guardar a conexão com segurança, então nem começa.
  await serverKey();
  const state = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await db().batch([
    { sql: "DELETE FROM oauth_states WHERE expires_at < ?", args: [now] },
    {
      // Amarrado à sessão do admin que iniciou: o retorno só é
      // aceito do mesmo navegador/sessão (só o SHA-256 do token).
      sql: `INSERT INTO oauth_states
              (state_hash, expires_at, created_at, admin_user_id, session_hash)
            VALUES (?, ?, ?, ?, ?)`,
      args: [
        await sha256Hex(state), now + STATE_TTL_MS, now,
        adminUserId, await sha256Hex(sessionToken),
      ],
    },
  ], "write");
  const params = new URLSearchParams({
    client_id: clientId(),
    response_type: "code",
    redirect_uri: redirectUri(),
    response_mode: "query",
    scope: SCOPES,
    state,
  });
  return { authorizeUrl: `${authBase()}/authorize?${params.toString()}` };
}

async function tokenRequest(form: Record<string, string>): Promise<{
  accessToken: string; refreshToken: string | null;
}> {
  let res: Response;
  try {
    res = await fetch(`${authBase()}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId(),
        client_secret: clientSecret(),
        scope: SCOPES,
        ...form,
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("Não foi possível falar com a Microsoft agora. Tente de novo.");
  }
  const data = (await res.json().catch(() => null)) as
    | { access_token?: string; refresh_token?: string }
    | null;
  if (!res.ok || !data?.access_token) {
    throw new Error("A Microsoft recusou a conexão. Confira a configuração e tente de novo.");
  }
  return { accessToken: data.access_token, refreshToken: data.refresh_token ?? null };
}

/** Callback do OAuth: confere o state (uso único, 10 min), troca o
    código por tokens e guarda só o refresh token no servidor. */
export async function handleOneDriveCallback(
  code: string | null, state: string | null, sessionToken: string | null,
): Promise<{ ok: boolean }> {
  await ensureSchema();
  if (!code || !state || code.length > 4096 || state.length > 200) return { ok: false };
  if (!sessionToken) return { ok: false };
  const stateHash = await sha256Hex(state);
  const sessionHash = await sha256Hex(sessionToken);
  // Uso único E amarrado à sessão do admin que iniciou a conexão:
  // sem o cookie da mesma sessão (ou com outra), nada é consumido
  // nem conectado. States antigos sem vínculo caem aqui também —
  // basta iniciar a conexão de novo.
  const found = await db().execute({
    sql: `DELETE FROM oauth_states
           WHERE state_hash = ? AND expires_at >= ? AND session_hash = ?
           RETURNING admin_user_id`,
    args: [stateHash, Date.now(), sessionHash],
  });
  if (found.rows.length === 0) return { ok: false };
  const adminUserId = Number(found.rows[0]?.admin_user_id ?? 0);
  if (!adminUserId) return { ok: false };
  const admin = await db().execute({
    sql: `SELECT u.id FROM sessions s JOIN users u ON u.id = s.user_id
           WHERE s.token_hash = ? AND s.expires_at > ?
             AND u.id = ? AND u.role = 'admin' AND u.suspended = 0`,
    args: [sessionHash, Date.now(), adminUserId],
  });
  if (admin.rows.length === 0) return { ok: false };
  try {
    const tokens = await tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
    });
    if (!tokens.refreshToken) return { ok: false };
    // Nome da conta é só para exibir; com o escopo mínimo o /me pode
    // ser recusado — nesse caso fica o nome genérico, sem quebrar nada.
    let accountName = "Conta Microsoft";
    try {
      const me = await fetch(`${graphBase()}/me?$select=displayName,userPrincipalName`, {
        headers: { authorization: `Bearer ${tokens.accessToken}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (me.ok) {
        const data = (await me.json().catch(() => null)) as
          | { displayName?: string; userPrincipalName?: string } | null;
        accountName = (data?.displayName || data?.userPrincipalName || accountName).slice(0, 120);
      }
    } catch { /* nome é opcional */ }
    await saveConfig({
      refresh_token: await encryptRefreshToken(tokens.refreshToken),
      account_name: accountName,
      connected_at: Date.now(),
    });
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function disconnectOneDrive() {
  await ensureSchema();
  // Revogação local: apaga o refresh token guardado. (A Microsoft
  // também permite remover o acesso em account.microsoft.com.)
  await saveConfig({ refresh_token: null, account_name: null, connected_at: null });
  return { ok: true };
}

async function accessTokenFromRefresh(cfg: BackupConfig): Promise<string> {
  if (cfg.refreshTokenUnreadable) {
    throw new Error("Não foi possível abrir o token do OneDrive guardado (segredo do servidor ausente ou trocado). Desconecte e reconecte no painel admin.");
  }
  if (!cfg.refreshToken) {
    throw new Error("OneDrive não conectado. Conecte no painel admin para ativar o backup.");
  }
  let tokens: { accessToken: string; refreshToken: string | null };
  try {
    tokens = await tokenRequest({
      grant_type: "refresh_token",
      refresh_token: cfg.refreshToken,
    });
  } catch {
    throw new Error("A conexão com o OneDrive expirou ou foi revogada. Reconecte no painel admin.");
  }
  // A Microsoft pode girar o refresh token: guarda o novo se vier,
  // sempre criptografado.
  if (tokens.refreshToken && tokens.refreshToken !== cfg.refreshToken) {
    await saveConfig({ refresh_token: await encryptRefreshToken(tokens.refreshToken) });
  }
  return tokens.accessToken;
}

/* ---------------- senha de backup e chave ---------------- */

type WrappedByPassword = { salt: string; iv: string; data: string; iterations: number };

async function wrapKeyWithPassword(key: Uint8Array, password: string): Promise<WrappedByPassword> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const kek = await pbkdf2Key(password, salt, PBKDF2_ITERATIONS);
  const { iv, data } = await aesEncrypt(kek, key);
  return { salt: toBase64(salt), iv, data, iterations: PBKDF2_ITERATIONS };
}

async function unwrapKeyWithPassword(wrapped: WrappedByPassword, password: string): Promise<Uint8Array> {
  const iterations = Number(wrapped.iterations);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 2_000_000) {
    throw new Error("Arquivo de backup inválido.");
  }
  const kek = await pbkdf2Key(password, fromBase64(wrapped.salt), iterations);
  try {
    const key = await aesDecrypt(kek, wrapped.iv, wrapped.data);
    if (key.length !== 32) throw new Error("bad key");
    return key;
  } catch {
    throw new Error("Senha de backup incorreta ou arquivo danificado.");
  }
}

async function currentBackupKey(cfg: BackupConfig): Promise<Uint8Array> {
  if (!cfg.wrappedKeyServer) {
    throw new Error("Defina a senha de backup no painel admin antes do primeiro backup.");
  }
  const wrapped = JSON.parse(cfg.wrappedKeyServer) as { iv: string; data: string };
  try {
    return await aesDecrypt(await serverKey(), wrapped.iv, wrapped.data);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Backup ainda")) throw err;
    throw new Error("Não foi possível abrir a chave de backup do servidor. Confira a configuração.");
  }
}

/** Define/troca a senha de backup. Trocar exige a senha atual e mantém
    a mesma chave (backups antigos continuam abrindo com a senha antiga,
    porque cada arquivo carrega a própria cópia protegida da chave).
    reset=true gera chave nova — só para quem esqueceu a senha; os
    backups antigos ficam ilegíveis. */
export async function setBackupPassword(
  password: string, currentPassword?: string, reset?: boolean,
) {
  await ensureSchema();
  if (password.length < 10 || password.length > 200) {
    throw new Error("A senha de backup precisa de pelo menos 10 caracteres.");
  }
  await serverKey(); // falha cedo se o segredo do servidor não estiver configurado
  const cfg = await loadConfig();
  let key: Uint8Array;
  if (cfg.wrappedKeyPassword && !reset) {
    if (!currentPassword) {
      throw new Error("Informe a senha de backup atual para trocá-la (ou use a opção de redefinir).");
    }
    key = await unwrapKeyWithPassword(
      JSON.parse(cfg.wrappedKeyPassword) as WrappedByPassword, currentPassword,
    );
  } else {
    key = crypto.getRandomValues(new Uint8Array(32));
  }
  const wrappedPassword = await wrapKeyWithPassword(key, password);
  const wrappedServer = await aesEncrypt(await serverKey(), key);
  await saveConfig({
    wrapped_key_password: JSON.stringify(wrappedPassword),
    wrapped_key_server: JSON.stringify(wrappedServer),
    password_set_at: Date.now(),
  });
  return { ok: true, newKey: Boolean(reset) || !cfg.wrappedKeyPassword };
}

/* ---------------- conteúdo do backup (payload v2, completo) ----------------
 * Allowlist explícita de tabelas/colunas: coluna nova no schema só
 * entra no backup quando for acrescentada aqui (nada vaza por
 * acidente). Formato da coluna: "nome:tipo" ou "nome:tipo?" (aceita
 * NULL); tipos int | real | text | blob (blob vai em base64).
 * A ordem é a de inserção na restauração (pais antes dos filhos) e
 * os IDs originais são preservados, então as referências entre
 * tabelas continuam valendo sem remapeamento.
 * Fora da lista, de propósito: sessions, login_challenges,
 * webauthn_challenges, oauth_states, login_attempts (efêmeros) e
 * backup_config (refresh token/chaves nunca entram no arquivo).
 * Em users, o segredo de 2FA PENDENTE (não confirmado) também fica
 * fora; o ativo entra, senão a restauração quebraria o 2FA de todo
 * mundo. Em login_events, session_id vai NULL (sessões não voltam).
 * Em app_settings, marcadores internos de schema ficam fora e são
 * preservados na restauração. */

type BackupColumn = {
  name: string; type: "int" | "real" | "text" | "blob"; nullable: boolean;
  // Coluna acrescentada depois: backup antigo pode não trazê-la;
  // na restauração ela entra com o padrão seguro (0 = desligado).
  optional?: boolean;
};
type BackupTable = { name: string; columns: BackupColumn[] };

function spec(name: string, cols: string): BackupTable {
  return {
    name,
    columns: cols.trim().split(/\s+/).map((c) => {
      const optional = c.endsWith("~");
      const core = optional ? c.slice(0, -1) : c;
      const nullable = core.endsWith("?");
      const [colName, type] = (nullable ? core.slice(0, -1) : core).split(":");
      return {
        name: colName ?? "", type: type as BackupColumn["type"], nullable,
        ...(optional ? { optional: true } : {}),
      };
    }),
  };
}

const BACKUP_TABLES: BackupTable[] = [
  spec("plans", `id:int name:text price_cents:int features:text active:int sort:int
    created_at:int updated_at:int support_priority:text entitlements:text~`),
  // suspended opcional (~): backup antigo, de antes da coluna
  // existir no banco, restaura com 0.
  spec("ticket_categories", `id:int slug:text name:text description:text
    base_priority:text active:int suspended:int~ sort:int created_at:int updated_at:int`),
  spec("users", `id:int name:text username:text? email:text password_hash:text
    role:text suspended:int suspended_reason:text?~ suspended_at:int?~
    suspended_until:int?~ subscription_status:text subscription_updated_at:int?
    plan_id:int? plan_expires_at:int? totp_secret:text? totp_enabled:int
    totp_last_counter:int? totp_enabled_at:int? profile_visibility:text bio:text?
    verified:int social_links:text? legal_accepted_at:int?
    privacy_policy_version:text? cookies_policy_version:text?
    tour_seen_at:int?~ account_prefs:text?~
    public_expenses:int~ public_expenses_mask_values:int~ created_at:int`),
  spec("app_settings", "key:text value:text"),
  spec("categories", `id:int user_id:int? type:text name:text color:text
    is_default:int sort:int created_at:int`),
  spec("budgets", "id:int category_id:int amount_cents:int created_at:int updated_at:int"),
  // gross_unknown opcional (~): backup antigo restaura com 0 (bruto
  // conhecido), como era antes do bruto opcional (schema v33).
  spec("caixinhas", `id:int user_id:int? name:text kind:text cdi_percent:real?
    gross_cents:int gross_unknown:int~ net_cents:int goal_cents:int? maturity_month:text?
    created_at:int updated_at:int`),
  spec("cards", `id:int user_id:int name:text match_text:text? closing_day:int
    due_day:int limit_cents:int? pending_previous_cents:int
    closing_day_next_invoice:int created_at:int updated_at:int`),
  spec("card_configs", `user_id:int closing_day:int due_day:int limit_cents:int?
    created_at:int updated_at:int`),
  // Pagamentos de fatura (schema v22), depois dos cartões.
  spec("card_invoice_payments", `id:int user_id:int card_id:int
    cycle_start:text cycle_end:text due_date:text amount_cents:int
    paid_date:text source_method:text? source_label:text?
    caixinha_id:int?~ caixinha_cents:int?~ pending_covered_cents:int~ marked_paid_ids:text?~
    created_at:int`),
  // Modo viagem (schema v21) antes dos lançamentos que a referenciam.
  spec("trips", `id:int user_id:int name:text destination:text?
    budget_cents:int? start_date:text? end_date:text?
    created_at:int updated_at:int`),
  spec("transactions", `id:int user_id:int? type:text amount_cents:int date:text
    category_id:int description:text recurring:int series_id:text? status:text
    installment_current:int? installment_total:int? payment_method:text?
    card_label:text? caixinha_id:int? source_caixinha_id:int?~ source_caixinha_cents:int?~ trip_id:int?~ created_at:int updated_at:int`),
  // Dividir conta (schema v21): creator/target são conferidos;
  // creator_tx_id/target_tx_id NÃO são referência rígida (o
  // lançamento do outro lado pode sobreviver à exclusão de uma conta).
  spec("split_requests", `id:int creator_id:int target_id:int description:text
    total_cents:int share_cents:int date:text category_name:text? status:text
    creator_tx_id:int? target_tx_id:int? created_at:int responded_at:int?`),
  spec("subscription_dismissals",
    "user_id:int merchant_key:text created_at:int"),
  // Novidades (schema v26): cofre, cápsula, desafio a dois, dia perfeito.
  spec("almost_purchases", `id:int user_id:int description:text
    amount_cents:int created_at:int`),
  spec("time_capsules", `id:int user_id:int prediction_cents:int note:text?
    reveal_date:text created_at:int`),
  spec("duo_challenges", `id:int creator_id:int partner_id:int title:text
    target_cents:int deadline:text? status:text created_at:int
    responded_at:int?`),
  spec("duo_challenge_entries", `id:int challenge_id:int user_id:int
    amount_cents:int created_at:int`),
  spec("perfect_day_items", `id:int user_id:int label:text
    amount_cents:int sort:int created_at:int`),
  // Preço em horas de vida (schema v27): renda/jornada informadas.
  spec("work_profiles", `user_id:int monthly_income_cents:int?
    hours_per_month:int updated_at:int`),
  spec("user_goals", `id:int user_id:int title:text target_cents:int
    current_cents:int deadline:text? created_at:int updated_at:int`),
  spec("tickets", `id:int user_id:int subject:text category:text priority:text
    status:text assigned_admin_id:int? created_at:int updated_at:int
    closed_at:int? category_id:int? category_name:text? priority_source:text?
    resolution:text?`),
  spec("ticket_messages", `id:int ticket_id:int author_user_id:int
    author_role:text body:text created_at:int is_internal:int`),
  spec("coupons", `id:int code:text percent:int plan_id:int? max_uses:int?
    used_count:int expires_at:int? active:int created_at:int updated_at:int`),
  spec("licenses", `id:int code:text plan_id:int duration_days:int? status:text
    redeemed_by:int? redeemed_at:int? created_by:int? created_at:int`),
  // Resgates de cupom 100% (schema v25): sem eles, restaurar um
  // backup liberaria resgatar o mesmo cupom de novo.
  spec("coupon_redemptions",
    "coupon_id:int user_id:int plan_id:int? redeemed_at:int"),
  spec("notifications", `id:int user_id:int type:text title:text message:text
    link_kind:text? link_id:int? read_at:int? created_at:int`),
  spec("news", `id:int title:text summary:text body:text category:text
    image_url:text? published:int suspended:int featured:int views:int
    author_id:int? created_at:int updated_at:int`),
  spec("banners", `id:int title:text description:text image_url:text?
    link_url:text? active:int sort:int views:int clicks:int created_at:int
    updated_at:int suspended:int ends_on:text?~`),
  spec("reports", `id:int reporter_id:int reported_user_id:int reason:text
    detail:text? status:text assigned_admin_id:int? resolution:text?
    created_at:int updated_at:int`),
  spec("follows", "follower_id:int followed_id:int created_at:int"),
  spec("user_preferences", `user_id:int notify_tickets:int notify_news:int
    notify_broadcast:int updated_at:int`),
  spec("subscription_payments", `id:int user_id:int amount_cents:int method:text
    note:text? months:int? recorded_by:int? created_at:int`),
  spec("content_engagement", "kind:text item_id:int user_id:int action:text created_at:int"),
  spec("media", `sha256:text content_type:text byte_size:int bytes:blob source_url:text? created_at:int
    name:text?~ purpose:text~ in_library:int~ added_at:int?~ access_token:text?~`),
  spec("passkey_credentials", `id:int user_id:int credential_id:text
    public_key_jwk:text sign_count:int label:text? created_at:int last_used_at:int?`),
  // Aparelhos confiáveis: só o hash do identificador (o valor fica
  // no aparelho), para a restauração não gerar alerta em todo mundo.
  spec("trusted_devices", `id:int user_id:int device_hash:text label:text
    first_seen_at:int last_seen_at:int login_count:int created_at:int`),
  spec("totp_recovery_codes", "id:int user_id:int code_hash:text used_at:int? created_at:int"),
  spec("account_recovery_codes", "id:int user_id:int code_hash:text used_at:int? created_at:int"),
  spec("login_events", `id:int user_id:int session_id:int? method:text
    device_label:text? ip_hash:text? created_at:int acknowledged_at:int?`),
  spec("audit_log", `id:int actor_user_id:int? actor_email:text? action:text
    detail:text? ip_hash:text? created_at:int`),
  // Fase 4 (schema v31): organização avançada completa no backup.
  spec("trash_items", `id:int user_id:int kind:text label:text
    amount_cents:int payload:text deleted_at:int expires_at:int`),
  spec("tx_templates", `id:int user_id:int name:text type:text
    amount_cents:int? category_id:int description:text
    payment_method:text? card_label:text? status:text
    created_at:int updated_at:int`),
  spec("category_rules", `id:int user_id:int pattern:text category_id:int
    type:text priority:int active:int created_at:int updated_at:int`),
  spec("attachments", `id:int user_id:int transaction_id:int? filename:text
    content_type:text byte_size:int sha256:text bytes:blob created_at:int`),
  spec("reminders", `id:int user_id:int title:text due_date:text kind:text
    note:text? repeat_kind:text done_at:int? notified_for:text?
    created_at:int updated_at:int`),
  spec("family_spaces", `id:int owner_id:int name:text kind:text
    created_at:int updated_at:int`),
  spec("family_members", `id:int space_id:int user_id:int role:text
    status:text invited_by:int created_at:int responded_at:int?`),
  spec("family_entries", `id:int space_id:int created_by:int type:text
    amount_cents:int description:text category_name:text? date:text
    created_at:int`),
  spec("split_groups", `id:int owner_id:int name:text
    created_at:int updated_at:int`),
  spec("split_group_members", `id:int group_id:int user_id:int? name:text
    created_at:int`),
  spec("split_group_expenses", `id:int group_id:int paid_by_member_id:int
    description:text amount_cents:int date:text created_by:int
    created_at:int`),
  spec("split_group_shares",
    "expense_id:int member_id:int share_cents:int"),
  spec("split_group_settlements", `id:int group_id:int from_member_id:int
    to_member_id:int amount_cents:int date:text created_by:int
    created_at:int`),
  spec("shared_goals", `id:int creator_id:int partner_id:int title:text
    target_cents:int deadline:text? status:text created_at:int
    responded_at:int?`),
  spec("shared_goal_contributions", `id:int goal_id:int user_id:int
    amount_cents:int note:text? date:text created_at:int`),
  // Expansão Meryw (schema v34): registros tipados das sugestões
  // aprovadas; meta é JSON validado na escrita e na restauração
  // continua texto limitado pela validação geral do backup.
  spec("expansion_records", `id:int user_id:int kind:text title:text
    amount_cents:int secondary_cents:int quantity:real date:text?
    due_date:text? status:text category:text note:text meta:text
    created_at:int updated_at:int`),
];

/** Tabelas efêmeras apagadas numa restauração completa (nenhuma
    sessão/desafio antigo sobrevive à troca das contas). */
const EPHEMERAL_TABLES = [
  "sessions", "login_challenges", "webauthn_challenges",
  "oauth_states", "login_attempts",
];

/** Chaves internas de app_settings: fora do backup e preservadas
    na restauração (marcador de schema, migração antiga de cartões). */
function isInternalSettingKey(key: string): boolean {
  return key.startsWith("schema_ready_") || key === "cards_migrated_v1"
    || key === "public_expenses_migrated_v18"
    || key === "entitlements_migrated_v21"
    || key === "natal_banner_seeded_2026";
}

type BackupRow = Record<string, string | number | null>;

function normalizeValue(col: BackupColumn, value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (col.type === "blob") {
    if (value instanceof Uint8Array) return toBase64(value);
    if (value instanceof ArrayBuffer) return toBase64(new Uint8Array(value));
    return String(value);
  }
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number" || typeof value === "string") return value;
  return String(value);
}

async function collectPayload() {
  const tables: Record<string, BackupRow[]> = {};
  await Promise.all(BACKUP_TABLES.map(async (table) => {
    const cols = table.columns.map((c) => c.name).join(", ");
    const res = await db().execute(`SELECT ${cols} FROM ${table.name}`);
    let rows = res.rows.map((r) => {
      const raw = r as unknown as Record<string, unknown>;
      const row: BackupRow = {};
      for (const col of table.columns) row[col.name] = normalizeValue(col, raw[col.name]);
      return row;
    });
    if (table.name === "app_settings") {
      rows = rows.filter((row) => !isInternalSettingKey(String(row.key)));
    }
    if (table.name === "login_events") {
      for (const row of rows) row.session_id = null;
    }
    tables[table.name] = rows;
  }));
  return {
    format: "painel-financeiro-dados",
    version: 2,
    exportedAt: new Date().toISOString(),
    tables,
  };
}

async function buildEncryptedBackup(): Promise<{ fileName: string; content: string }> {
  const cfg = await loadConfig();
  if (!cfg.wrappedKeyPassword) {
    throw new Error("Defina a senha de backup no painel admin antes do primeiro backup.");
  }
  const key = await currentBackupKey(cfg);
  const payload = await collectPayload();
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = await aesEncrypt(key, plain);
  const envelope = {
    format: "painel-financeiro-backup",
    // v2 = payload completo (todas as contas/conteúdo). A restauração
    // aceita v1 (só finanças do admin) e v2.
    version: 2,
    createdAt: new Date().toISOString(),
    // Cópia da chave protegida pela senha: é o que permite restaurar
    // só com o arquivo + a senha, sem depender do servidor.
    keyByPassword: JSON.parse(cfg.wrappedKeyPassword) as WrappedByPassword,
    cipher: { name: "AES-256-GCM", iv: cipher.iv },
    data: cipher.data,
  };
  return {
    fileName: `painel-backup-${saoPauloDateKey(Date.now())}.json.enc`,
    content: JSON.stringify(envelope),
  };
}

/* ---------------- envio ao OneDrive ---------------- */

async function graphFetch(
  accessToken: string, path: string, init: RequestInit = {},
): Promise<Response> {
  try {
    return await fetch(`${graphBase()}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${accessToken}`, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error("Não foi possível falar com o OneDrive agora. Tente de novo.");
  }
}

async function uploadAndPrune(
  accessToken: string, fileName: string, content: string,
): Promise<{ deletedOld: number }> {
  const uploadPath =
    `/me/drive/special/approot:/backups/${encodeURIComponent(fileName)}:/content`;
  const up = await graphFetch(accessToken, uploadPath, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream" },
    body: content,
  });
  if (!up.ok) {
    throw new Error("O OneDrive recusou o envio do backup. Tente de novo ou reconecte a conta.");
  }
  // Retenção: mantém os 12 mais recentes, apaga os antigos. Falha na
  // limpeza não invalida o backup que já subiu.
  let deletedOld = 0;
  try {
    const list = await graphFetch(
      accessToken,
      "/me/drive/special/approot:/backups:/children?$select=id,name,createdDateTime&$top=100",
    );
    if (list.ok) {
      const data = (await list.json().catch(() => null)) as
        | { value?: { id: string; name: string; createdDateTime?: string }[] } | null;
      const files = (data?.value ?? [])
        .filter((f) => FILE_RE.test(f.name))
        .sort((a, b) => String(b.createdDateTime ?? b.name).localeCompare(String(a.createdDateTime ?? a.name)));
      for (const old of files.slice(RETENTION)) {
        const del = await graphFetch(accessToken, `/me/drive/items/${encodeURIComponent(old.id)}`, {
          method: "DELETE",
        });
        if (del.ok || del.status === 204) deletedOld++;
      }
    }
  } catch { /* limpeza é best-effort */ }
  return { deletedOld };
}

/** Backup completo agora (manual ou semanal): gera, criptografa,
    envia para a pasta do aplicativo no OneDrive e registra o status. */
export async function runBackup(trigger: "manual" | "automatico") {
  await ensureSchema();
  try {
    const cfg = await loadConfig();
    if (!cfg.refreshToken && !cfg.refreshTokenUnreadable) {
      throw new Error("OneDrive não conectado. Conecte no painel admin para ativar o backup.");
    }
    // Token ilegível/expirado aparece antes da trava de repetição:
    // o erro que importa é o de reconectar, não o de aguardar.
    const accessToken = await accessTokenFromRefresh(cfg);
    if (trigger === "manual" && cfg.lastBackupStatus === "ok" && cfg.lastBackupAt
      && Date.now() - cfg.lastBackupAt < 2 * 60 * 1000) {
      throw new Error("Um backup acabou de ser feito. Aguarde um pouco para fazer outro.");
    }
    const { fileName, content } = await buildEncryptedBackup();
    const { deletedOld } = await uploadAndPrune(accessToken, fileName, content);
    await recordStatus("ok", fileName, null);
    return { ok: true, fileName, sizeBytes: content.length, deletedOld };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Algo deu errado no backup.";
    await recordStatus("erro", null, message.slice(0, 200)).catch(() => {});
    throw err;
  }
}

/** Backup semanal do cron: sem conexão/senha/configuração, registra
    como ignorado em vez de falhar (o cron não tem ninguém olhando). */
export async function runScheduledBackup() {
  await ensureSchema();
  const admin = await db().execute(
    "SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1",
  );
  const adminId = admin.rows[0] ? Number((admin.rows[0] as unknown as Record<string, unknown>).id) : null;
  const cfg = await loadConfig();
  const envStatus = backupEnvStatus();
  const skip = !adminId ? "Sem conta de administrador."
    : !envStatus.clientConfigured || !envStatus.serverKeyConfigured
      ? "Backup ainda não configurado no servidor."
      : cfg.refreshTokenUnreadable
        ? "Token do OneDrive ilegível (segredo do servidor ausente ou trocado); reconecte."
          : !cfg.refreshToken ? "OneDrive não conectado."
            : !cfg.wrappedKeyPassword ? "Senha de backup não definida."
              : null;
  if (skip || !adminId) {
    await recordStatus("ignorado", null, skip).catch(() => {});
    return { ok: false, skipped: true, reason: skip };
  }
  try {
    const result = await runBackup("automatico");
    return { ok: true, skipped: false, fileName: result.fileName };
  } catch (err) {
    return {
      ok: false, skipped: false,
      reason: err instanceof Error ? err.message : "Algo deu errado no backup.",
    };
  }
}

/** Gera o mesmo arquivo criptografado para baixar na hora (plano B
    quando o OneDrive estiver fora do ar). */
export async function downloadBackup() {
  await ensureSchema();
  const backup = await buildEncryptedBackup();
  if (backup.content.length > MAX_BACKUP_DOWNLOAD_CHARS) {
    throw new Error("O backup completo ficou grande demais para baixar pelo painel (mídia incluída). Faça o backup para o OneDrive e restaure direto de lá, ou baixe o arquivo da pasta do aplicativo no OneDrive.");
  }
  return backup;
}

/* ---------------- restauração ---------------- */

const dateRe = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const cents = z.number().int().min(0).max(MAX_CENTS);
const payloadSchema = z.object({
  format: z.literal("painel-financeiro-dados"),
  version: z.literal(1),
  categories: z.array(z.object({
    id: z.number().int().positive(),
    type: z.enum(["receita", "despesa"]),
    name: z.string().min(1).max(80),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
    is_default: z.number().int().min(0).max(1),
    sort: z.number().int().min(0).max(10000),
    created_at: z.number().int().min(0),
  })).max(1000),
  budgets: z.array(z.object({
    category_id: z.number().int().positive(),
    amount_cents: cents,
    created_at: z.number().int().min(0),
    updated_at: z.number().int().min(0),
  })).max(1000),
  transactions: z.array(z.object({
    id: z.number().int().positive(),
    type: z.enum(["receita", "despesa"]),
    amount_cents: z.number().int().positive().max(MAX_CENTS),
    date: z.string().regex(dateRe),
    category_id: z.number().int().positive(),
    description: z.string().max(500),
    recurring: z.number().int().min(0).max(1),
    series_id: z.string().max(100).nullable(),
    status: z.enum(["pago", "pendente"]),
    installment_current: z.number().int().positive().max(999).nullable(),
    installment_total: z.number().int().positive().max(999).nullable(),
    payment_method: z.string().max(60).nullable(),
    card_label: z.string().max(120).nullable(),
    caixinha_id: z.number().int().positive().nullable(),
    created_at: z.number().int().min(0),
    updated_at: z.number().int().min(0),
  })).max(50000),
  caixinhas: z.array(z.object({
    id: z.number().int().positive(),
    name: z.string().min(1).max(120),
    kind: z.string().min(1).max(80),
    cdi_percent: z.number().min(0).max(1000).nullable(),
    gross_cents: cents,
    gross_unknown: z.number().int().min(0).max(1).optional(),
    net_cents: cents,
    goal_cents: cents.nullable(),
    maturity_month: z.string().max(10).nullable(),
    created_at: z.number().int().min(0),
    updated_at: z.number().int().min(0),
  })).max(200),
  cards: z.array(z.object({
    id: z.number().int().positive(),
    name: z.string().min(1).max(120),
    match_text: z.string().max(120).nullable(),
    closing_day: z.number().int().min(1).max(31),
    due_day: z.number().int().min(1).max(31),
    limit_cents: cents.nullable(),
    pending_previous_cents: cents,
    closing_day_next_invoice: z.number().int().min(0).max(1),
    created_at: z.number().int().min(0),
    updated_at: z.number().int().min(0),
  })).max(100),
  settings: z.record(z.string(), z.string().max(50)).optional(),
});

export type RestoreResult = {
  ok: true;
  /** true = backup completo v2 (site inteiro); false = v1 antigo
      (só finanças do administrador). */
  full: boolean;
  users: number;
  transactions: number;
  categories: number;
  caixinhas: number;
  cards: number;
  tickets: number;
  news: number;
  media: number;
};

/** Restaura um arquivo de backup. A senha confere a chave dentro do
    próprio arquivo. Payload v2 (atual): substitui TODOS os dados do
    site pelos do arquivo, encerra todas as sessões e preserva a
    conexão do OneDrive/senha de backup deste servidor
    (backup_config não entra no arquivo). Payload v1 (antigo):
    substitui só as finanças da conta do administrador, como antes.
    Tudo numa transação: ou entra tudo, ou nada muda. */
export async function restoreBackup(
  userId: number, content: string, password: string,
): Promise<RestoreResult> {
  await ensureSchema();
  if (content.length > MAX_BACKUP_FILE_CHARS) {
    throw new Error("Arquivo de backup grande demais.");
  }
  let envelope: {
    format?: string; version?: number;
    keyByPassword?: WrappedByPassword;
    cipher?: { iv?: string }; data?: string;
  };
  try {
    envelope = JSON.parse(content) as typeof envelope;
  } catch {
    throw new Error("Arquivo de backup inválido.");
  }
  if (envelope.format !== "painel-financeiro-backup"
    || (envelope.version !== 1 && envelope.version !== 2)
    || !envelope.keyByPassword || !envelope.cipher?.iv || !envelope.data) {
    throw new Error("Arquivo de backup inválido.");
  }
  const key = await unwrapKeyWithPassword(envelope.keyByPassword, password);
  let payloadRaw: unknown;
  try {
    const plain = await aesDecrypt(key, envelope.cipher.iv, envelope.data);
    payloadRaw = JSON.parse(new TextDecoder().decode(plain)) as unknown;
  } catch {
    throw new Error("Senha de backup incorreta ou arquivo danificado.");
  }
  const version = (payloadRaw as { version?: unknown } | null)?.version;
  if (version === 2) return restorePayloadV2(payloadRaw);
  if (version === 1) return restorePayloadV1(userId, payloadRaw);
  throw new Error("Conteúdo do backup inválido.");
}

/** Restauração v1 (backups antigos): só as finanças do administrador. */
async function restorePayloadV1(
  userId: number, payloadRaw: unknown,
): Promise<RestoreResult> {
  const parsed = payloadSchema.safeParse(payloadRaw);
  if (!parsed.success) throw new Error("Conteúdo do backup inválido.");
  const p = parsed.data;

  const tx = await db().transaction("write");
  try {
    const run = (sql: string, args: (string | number | null)[]) =>
      tx.execute({ sql, args });
    await run(
      `DELETE FROM budgets WHERE category_id IN
         (SELECT id FROM categories WHERE user_id = ?)`, [userId],
    );
    await run("DELETE FROM transactions WHERE user_id = ?", [userId]);
    await run("DELETE FROM categories WHERE user_id = ?", [userId]);
    await run("DELETE FROM caixinhas WHERE user_id = ?", [userId]);
    await run("DELETE FROM cards WHERE user_id = ?", [userId]);

    const catMap = new Map<number, number>();
    for (const c of p.categories) {
      const res = await run(
        `INSERT INTO categories (user_id, type, name, color, is_default, sort, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [userId, c.type, c.name, c.color, c.is_default, c.sort, c.created_at],
      );
      catMap.set(c.id, Number((res.rows[0] as unknown as Record<string, unknown>).id));
    }
    const caixinhaMap = new Map<number, number>();
    for (const c of p.caixinhas) {
      const res = await run(
        `INSERT INTO caixinhas (user_id, name, kind, cdi_percent, gross_cents,
                                gross_unknown, net_cents,
                                goal_cents, maturity_month, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [userId, c.name, c.kind, c.cdi_percent, c.gross_cents,
          c.gross_unknown ?? 0, c.net_cents,
          c.goal_cents, c.maturity_month, c.created_at, c.updated_at],
      );
      caixinhaMap.set(c.id, Number((res.rows[0] as unknown as Record<string, unknown>).id));
    }
    for (const card of p.cards) {
      await run(
        `INSERT INTO cards (user_id, name, match_text, closing_day, due_day, limit_cents,
                            pending_previous_cents, closing_day_next_invoice, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, card.name, card.match_text, card.closing_day, card.due_day,
          card.limit_cents, card.pending_previous_cents,
          card.closing_day_next_invoice, card.created_at, card.updated_at],
      );
    }
    for (const b of p.budgets) {
      const categoryId = catMap.get(b.category_id);
      if (!categoryId) continue;
      await run(
        "INSERT INTO budgets (category_id, amount_cents, created_at, updated_at) VALUES (?, ?, ?, ?)",
        [categoryId, b.amount_cents, b.created_at, b.updated_at],
      );
    }
    for (const t of p.transactions) {
      const categoryId = catMap.get(t.category_id);
      if (!categoryId) throw new Error("Conteúdo do backup inválido.");
      await run(
        `INSERT INTO transactions (user_id, type, amount_cents, date, category_id, description,
                                   recurring, series_id, status, installment_current,
                                   installment_total, payment_method, card_label, caixinha_id,
                                   created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, t.type, t.amount_cents, t.date, categoryId, t.description,
          t.recurring, t.series_id, t.status, t.installment_current,
          t.installment_total, t.payment_method, t.card_label,
          t.caixinha_id ? (caixinhaMap.get(t.caixinha_id) ?? null) : null,
          t.created_at, t.updated_at],
      );
    }
    if (p.settings) {
      for (const key of ["registration_open", "max_users"] as const) {
        const value = p.settings[key];
        if (value !== undefined) {
          await run(
            `INSERT INTO app_settings (key, value) VALUES (?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
            [key, value],
          );
        }
      }
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
  return {
    ok: true,
    full: false,
    users: 0,
    transactions: p.transactions.length,
    categories: p.categories.length,
    caixinhas: p.caixinhas.length,
    cards: p.cards.length,
    tickets: 0,
    news: 0,
    media: 0,
  };
}

/* ---------------- restauração v2 (backup completo) ----------------
 * O arquivo já foi aberto pela senha, mas o conteúdo ainda é tratado
 * como não confiável (arquivo adulterado com a senha, backup de
 * outra instalação, etc.): cada tabela/coluna é conferida contra a
 * mesma allowlist da coleta, com tipos, tamanhos, unicidade das
 * chaves e referências entre tabelas, ANTES de apagar qualquer
 * coisa. Só depois, numa transação só, apaga o atual e insere o
 * arquivo com os IDs originais. */

const MAX_TEXT_CHARS = 1_000_000;
const MAX_BLOB_B64_CHARS = 6_000_000; // imagem de até ~4 MB em base64
const MAX_ROWS_PER_TABLE = 200_000;
const MAX_TOTAL_ROWS = 600_000;

/** Referências conferidas na restauração: tabela.coluna -> tabela
    alvo (pela coluna id, salvo app_settings/media). Coluna NULL não
    referencia nada. notifications.link_id e audit_log ficam fora:
    podem apontar para item já excluído sem quebrar nada. */
const BACKUP_REFS: Record<string, Record<string, string>> = {
  users: { plan_id: "plans" },
  categories: { user_id: "users" },
  budgets: { category_id: "categories" },
  caixinhas: { user_id: "users" },
  cards: { user_id: "users" },
  card_invoice_payments: { user_id: "users", card_id: "cards", caixinha_id: "caixinhas" },
  card_configs: { user_id: "users" },
  trips: { user_id: "users" },
  transactions: { user_id: "users", category_id: "categories", caixinha_id: "caixinhas", source_caixinha_id: "caixinhas", trip_id: "trips" },
  split_requests: { creator_id: "users", target_id: "users" },
  subscription_dismissals: { user_id: "users" },
  almost_purchases: { user_id: "users" },
  time_capsules: { user_id: "users" },
  duo_challenges: { creator_id: "users", partner_id: "users" },
  duo_challenge_entries: { challenge_id: "duo_challenges", user_id: "users" },
  perfect_day_items: { user_id: "users" },
  work_profiles: { user_id: "users" },
  user_goals: { user_id: "users" },
  tickets: { user_id: "users", assigned_admin_id: "users", category_id: "ticket_categories" },
  ticket_messages: { ticket_id: "tickets", author_user_id: "users" },
  coupons: { plan_id: "plans" },
  licenses: { plan_id: "plans", redeemed_by: "users", created_by: "users" },
  coupon_redemptions: { coupon_id: "coupons", user_id: "users", plan_id: "plans" },
  notifications: { user_id: "users" },
  news: { author_id: "users" },
  reports: { reporter_id: "users", reported_user_id: "users", assigned_admin_id: "users" },
  follows: { follower_id: "users", followed_id: "users" },
  user_preferences: { user_id: "users" },
  subscription_payments: { user_id: "users", recorded_by: "users" },
  content_engagement: { user_id: "users" },
  passkey_credentials: { user_id: "users" },
  trusted_devices: { user_id: "users" },
  totp_recovery_codes: { user_id: "users" },
  account_recovery_codes: { user_id: "users" },
  login_events: { user_id: "users" },
  trash_items: { user_id: "users" },
  tx_templates: { user_id: "users", category_id: "categories" },
  category_rules: { user_id: "users", category_id: "categories" },
  attachments: { user_id: "users" },
  reminders: { user_id: "users" },
  family_spaces: { owner_id: "users" },
  family_members: { space_id: "family_spaces", user_id: "users", invited_by: "users" },
  family_entries: { space_id: "family_spaces", created_by: "users" },
  split_groups: { owner_id: "users" },
  split_group_members: { group_id: "split_groups", user_id: "users" },
  split_group_expenses: { group_id: "split_groups", paid_by_member_id: "split_group_members", created_by: "users" },
  split_group_shares: { expense_id: "split_group_expenses", member_id: "split_group_members" },
  split_group_settlements: { group_id: "split_groups", from_member_id: "split_group_members", to_member_id: "split_group_members", created_by: "users" },
  shared_goals: { creator_id: "users", partner_id: "users" },
  shared_goal_contributions: { goal_id: "shared_goals", user_id: "users" },
  expansion_records: { user_id: "users" },
};

/** Chaves únicas além do id (colunas compostas com "+"). */
const BACKUP_UNIQUES: Record<string, string[]> = {
  users: ["email", "username"],
  app_settings: ["key"],
  budgets: ["category_id"],
  card_configs: ["user_id"],
  user_preferences: ["user_id"],
  follows: ["follower_id+followed_id"],
  content_engagement: ["kind+item_id+user_id+action"],
  media: ["sha256"],
  coupons: ["code"],
  coupon_redemptions: ["coupon_id+user_id"],
  licenses: ["code"],
  ticket_categories: ["slug"],
  passkey_credentials: ["credential_id"],
  trusted_devices: ["user_id+device_hash"],
  subscription_dismissals: ["user_id+merchant_key"],
  family_members: ["space_id+user_id"],
  split_group_shares: ["expense_id+member_id"],
};

function invalidBackup(): Error {
  return new Error("Conteúdo do backup inválido.");
}


/* Sanitização do conteúdo restaurado: um backup adulterado (ou de
   outra instalação) não pode plantar HTML/link/configuração que o
   site não aceitaria pela interface. Corpo de aviso passa pelo
   mesmo sanitizador da publicação; link/imagem só http(s) sem
   usuário embutido (ou caminho interno de mídia mascarado);
   app_settings só chaves conhecidas com valor válido — o resto é
   descartado, não restaurado. */
function restoreSafeImageUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v) return null;
  if (/^\/api\/media\?t=[A-Za-z0-9_-]{43,64}$/.test(v)) return v;
  return safeRichUrl(v);
}
function restoreSafeLinkUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v) return null;
  // Caminho interno do próprio site (sem //, que seria outro host).
  if (/^\/(?!\/)[^\s]*$/.test(v)) return v.slice(0, 500);
  return safeRichUrl(v);
}
const RESTORE_SETTING_RULES: Record<string, (v: string) => string | null> = {
  public_view_enabled: (v) => (v === "0" || v === "1" ? v : null),
  public_mask_values: (v) => (v === "0" || v === "1" ? v : null),
  maintenance_mode: (v) => (v === "0" || v === "1" ? v : null),
  registration_open: (v) => (v === "0" || v === "1" ? v : null),
  max_users: (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 1000 ? String(n) : null;
  },
  max_open_tickets: (v) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 1 && n <= 50 ? String(n) : null;
  },
  site_name: (v) => (v.trim() ? v.trim().slice(0, 60) : null),
  site_description: (v) => v.slice(0, 300),
  maintenance_message: (v) => v.slice(0, 300),
  support_notice: (v) => v.slice(0, 300),
};
function sanitizeRestoredPayload(
  tables: Record<string, BackupRow[]>,
): void {
  for (const row of tables.news ?? []) {
    if (typeof row.body === "string") row.body = sanitizeRichHtml(row.body);
    row.image_url = restoreSafeImageUrl(row.image_url);
  }
  for (const row of tables.banners ?? []) {
    row.link_url = restoreSafeLinkUrl(row.link_url);
    row.image_url = restoreSafeImageUrl(row.image_url);
    // Data de fim restaurada só vale no formato AAAA-MM-DD real.
    if (typeof row.ends_on !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.ends_on)) {
      row.ends_on = null;
    }
  }
  const settings = tables.app_settings;
  if (settings) {
    tables.app_settings = settings.flatMap((row) => {
      const rule = RESTORE_SETTING_RULES[String(row.key ?? "")];
      if (!rule || typeof row.value !== "string") return [];
      const value = rule(row.value);
      return value === null ? [] : [{ key: row.key, value }];
    });
  }
}
/* Formato exato do hash de senha do site (PBKDF2): restaurar um hash
   fora do formato deixaria a conta sem login (ou com custo absurdo
   de verificação), então o backup é recusado. */
function isValidPasswordHash(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const parts = value.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 ||
      iterations > 2_000_000) return false;
  const b64 = /^[A-Za-z0-9+/]+={0,2}$/;
  if (!b64.test(parts[2] ?? "") || !b64.test(parts[3] ?? "")) return false;
  try {
    const saltLen = atob(parts[2] ?? "").length;
    const hashLen = atob(parts[3] ?? "").length;
    return saltLen >= 8 && saltLen <= 64 && hashLen === 32;
  } catch { return false; }
}

async function validatePayloadV2(
  payloadRaw: unknown,
): Promise<Record<string, BackupRow[]>> {
  const payload = payloadRaw as {
    format?: unknown; version?: unknown; tables?: unknown;
  } | null;
  if (!payload || payload.format !== "painel-financeiro-dados"
    || payload.version !== 2
    || !payload.tables || typeof payload.tables !== "object"
    || Array.isArray(payload.tables)) {
    throw invalidBackup();
  }
  const rawTables = payload.tables as Record<string, unknown>;
  const expected = new Set(BACKUP_TABLES.map((t) => t.name));
  for (const name of Object.keys(rawTables)) {
    if (!expected.has(name)) throw invalidBackup();
  }
  const tables: Record<string, BackupRow[]> = {};
  let totalRows = 0;
  for (const table of BACKUP_TABLES) {
    const rawRows = rawTables[table.name]
      // Backup v2 anterior a uma tabela nova (aparelhos confiáveis,
      // viagens, divisões, assinaturas dispensadas): tabela ausente
      // vale como vazia, para backup antigo continuar restaurando.
      ?? (["trusted_devices", "trips", "split_requests",
        "subscription_dismissals", "card_invoice_payments",
        "coupon_redemptions", "almost_purchases", "time_capsules",
        "duo_challenges", "duo_challenge_entries", "perfect_day_items",
        "work_profiles",
        // Fase 4 (schema v31): backup anterior a ela não tem estas
        // tabelas; ausentes valem como vazias.
        "trash_items", "tx_templates", "category_rules", "attachments",
        "reminders", "family_spaces", "family_members", "family_entries",
        "split_groups", "split_group_members", "split_group_expenses",
        "split_group_shares", "split_group_settlements", "shared_goals",
        "shared_goal_contributions",
        // Expansão Meryw (schema v34).
        "expansion_records"]
        .includes(table.name) ? [] : undefined);
    if (!Array.isArray(rawRows) || rawRows.length > MAX_ROWS_PER_TABLE) {
      throw invalidBackup();
    }
    totalRows += rawRows.length;
    if (totalRows > MAX_TOTAL_ROWS) throw invalidBackup();
    const colNames = new Set(table.columns.map((c) => c.name));
    const rows: BackupRow[] = [];
    for (const rawRow of rawRows) {
      if (!rawRow || typeof rawRow !== "object" || Array.isArray(rawRow)) {
        throw invalidBackup();
      }
      const raw = rawRow as Record<string, unknown>;
      const keys = Object.keys(raw);
      const requiredCount = table.columns.filter((c) => !c.optional).length;
      if (keys.length < requiredCount || keys.length > colNames.size
        || keys.some((k) => !colNames.has(k))
        || table.columns.some((c) => !c.optional && !(c.name in raw))) {
        throw invalidBackup();
      }
      const row: BackupRow = {};
      for (const col of table.columns) {
        // Backup antigo sem a coluna nova: padrão seguro por tipo
        // (0 numérico, texto vazio ou NULL se a coluna aceita).
        const value = col.optional && !(col.name in raw)
          ? (col.nullable ? null
            : col.type === "int" || col.type === "real" ? 0 : "")
          : raw[col.name];
        if (value === null) {
          if (!col.nullable) throw invalidBackup();
          row[col.name] = null;
        } else if (col.type === "int") {
          if (typeof value !== "number" || !Number.isSafeInteger(value)) {
            throw invalidBackup();
          }
          row[col.name] = value;
        } else if (col.type === "real") {
          if (typeof value !== "number" || !Number.isFinite(value)) {
            throw invalidBackup();
          }
          row[col.name] = value;
        } else if (col.type === "blob") {
          if (typeof value !== "string" || value.length > MAX_BLOB_B64_CHARS
            || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) {
            throw invalidBackup();
          }
          row[col.name] = value;
        } else {
          if (typeof value !== "string" || value.length > MAX_TEXT_CHARS) {
            throw invalidBackup();
          }
          row[col.name] = value;
        }
      }
      rows.push(row);
    }
    tables[table.name] = rows;
  }

  // Unicidade das chaves (id e as declaradas em BACKUP_UNIQUES).
  for (const table of BACKUP_TABLES) {
    const rows = tables[table.name] ?? [];
    const uniqueKeys = [
      ...(table.columns.some((c) => c.name === "id") ? ["id"] : []),
      ...(BACKUP_UNIQUES[table.name] ?? []),
    ];
    for (const uniqueKey of uniqueKeys) {
      const cols = uniqueKey.split("+");
      const seen = new Set<string>();
      for (const row of rows) {
        const values = cols.map((c) => row[c]);
        if (values.some((v) => v === null)) continue; // NULL não colide
        const fingerprint = values
          .map((v) => (typeof v === "string" ? v.toLowerCase() : String(v)))
          .join("\u0000");
        if (seen.has(fingerprint)) throw invalidBackup();
        seen.add(fingerprint);
      }
    }
  }

  // Referências entre tabelas precisam existir no próprio arquivo.
  const idSets = new Map<string, Set<number>>();
  for (const table of BACKUP_TABLES) {
    if (table.columns.some((c) => c.name === "id")) {
      idSets.set(table.name, new Set(
        (tables[table.name] ?? []).map((r) => Number(r.id)),
      ));
    }
  }
  for (const [tableName, refs] of Object.entries(BACKUP_REFS)) {
    for (const row of tables[tableName] ?? []) {
      for (const [col, target] of Object.entries(refs)) {
        const value = row[col];
        if (value !== null && !idSets.get(target)?.has(Number(value))) {
          throw invalidBackup();
        }
      }
    }
  }
  // Engajamento aponta para aviso ou banner, conforme o tipo.
  for (const row of tables.content_engagement ?? []) {
    const target = row.kind === "news" ? "news"
      : row.kind === "banner" ? "banners" : null;
    if (!target || (row.action !== "view" && row.action !== "click")
      || !idSets.get(target)?.has(Number(row.item_id))) {
      throw invalidBackup();
    }
  }

  // Contas: precisa sobrar pelo menos um administrador ativo, senão
  // a restauração trancaria todo mundo para fora do painel.
  const users = tables.users ?? [];
  if (users.length === 0
    || !users.some((u) => u.role === "admin" && u.suspended === 0)) {
    throw invalidBackup();
  }
  for (const user of users) {
    if ((user.role !== "admin" && user.role !== "user")
      || typeof user.email !== "string" || !user.email.includes("@")
      || !isValidPasswordHash(user.password_hash)
      || (user.totp_enabled !== 0 && user.totp_enabled !== 1)
      || (user.public_expenses !== 0 && user.public_expenses !== 1)
      || (user.public_expenses_mask_values !== 0
        && user.public_expenses_mask_values !== 1)
      || (user.totp_enabled === 1 && !user.totp_secret)) {
      throw invalidBackup();
    }
  }
  // Conteúdo que a interface não aceitaria não entra pelo backup:
  // corpo de aviso sanitizado, link/imagem validados e
  // app_settings só com chaves conhecidas (internas/desconhecidas
  // são descartadas, não restauradas).
  sanitizeRestoredPayload(tables);
  // Mídia: tipo permitido, tamanho e SHA-256 conferindo com os bytes.
  for (const row of tables.media ?? []) {
    if (!["image/jpeg", "image/png", "image/webp", "image/gif"]
      .includes(String(row.content_type))) {
      throw invalidBackup();
    }
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(String(row.bytes));
    } catch {
      throw invalidBackup();
    }
    if (bytes.length !== Number(row.byte_size)) throw invalidBackup();
    const digest = await crypto.subtle.digest(
      "SHA-256", bytes.buffer as ArrayBuffer,
    );
    if (toHex(new Uint8Array(digest)) !== String(row.sha256).toLowerCase()) {
      throw invalidBackup();
    }
  }
  return tables;
}

async function restorePayloadV2(payloadRaw: unknown): Promise<RestoreResult> {
  const tables = await validatePayloadV2(payloadRaw);
  const tx = await db().transaction("write");
  try {
    const deletes: { sql: string; args: (string | number | null)[] }[] = [
      ...EPHEMERAL_TABLES.map((name) => ({ sql: `DELETE FROM ${name}`, args: [] })),
      // Filhos antes dos pais (ordem inversa da inserção).
      ...[...BACKUP_TABLES].reverse()
        .filter((t) => t.name !== "app_settings")
        .map((t) => ({ sql: `DELETE FROM ${t.name}`, args: [] })),
      {
        // Configurações do site voltam as do arquivo; marcadores
        // internos do servidor atual ficam.
        sql: `DELETE FROM app_settings
              WHERE key NOT LIKE 'schema_ready_%' AND key <> 'cards_migrated_v1'
                AND key <> 'public_expenses_migrated_v18'
                AND key <> 'entitlements_migrated_v21'
                AND key <> 'natal_banner_seeded_2026'`,
        args: [],
      },
    ];
    await tx.batch(deletes);
    for (const table of BACKUP_TABLES) {
      const rows = tables[table.name] ?? [];
      if (rows.length === 0) continue;
      const extraCols = table.name === "users"
        ? ["totp_pending_secret", "totp_pending_expires_at"] : [];
      const cols = [...table.columns.map((c) => c.name), ...extraCols];
      const sql = `INSERT INTO ${table.name} (${cols.join(", ")})
                   VALUES (${cols.map(() => "?").join(", ")})`;
      const chunkSize = table.name === "media" ? 10 : 100;
      for (let i = 0; i < rows.length; i += chunkSize) {
        await tx.batch(rows.slice(i, i + chunkSize).map((row) => ({
          sql,
          args: [
            ...table.columns.map((col) => {
              const value = row[col.name] ?? null;
              // Blob volta como bytes; o restante já é escalar.
              return col.type === "blob" && typeof value === "string"
                ? fromBase64(value) : value;
            }),
            ...extraCols.map(() => null),
          ],
        })));
      }
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
  const count = (name: string) => (tables[name] ?? []).length;
  return {
    ok: true,
    full: true,
    users: count("users"),
    transactions: count("transactions"),
    categories: count("categories"),
    caixinhas: count("caixinhas"),
    cards: count("cards"),
    tickets: count("tickets"),
    news: count("news"),
    media: count("media"),
  };
}

/** Restaura o backup mais recente direto da pasta do aplicativo no
    OneDrive, sem o arquivo passar pelo navegador — é o caminho para
    backups grandes (com mídia), acima do teto de upload do painel.
    A senha de backup continua sendo exigida para abrir o arquivo. */
export async function restoreLatestFromOneDrive(
  userId: number, password: string,
): Promise<RestoreResult & { fileName: string }> {
  await ensureSchema();
  const cfg = await loadConfig();
  const accessToken = await accessTokenFromRefresh(cfg);
  const list = await graphFetch(
    accessToken,
    "/me/drive/special/approot:/backups:/children?$select=id,name,createdDateTime,size&$top=100",
  );
  if (!list.ok) {
    throw new Error("Não foi possível listar os backups no OneDrive. Tente de novo ou reconecte a conta.");
  }
  const data = (await list.json().catch(() => null)) as
    | { value?: { name: string; createdDateTime?: string; size?: number }[] }
    | null;
  const files = (data?.value ?? [])
    .filter((f) => FILE_RE.test(f.name))
    .sort((a, b) => String(b.createdDateTime ?? b.name)
      .localeCompare(String(a.createdDateTime ?? a.name)));
  const latest = files[0];
  if (!latest) {
    throw new Error("Nenhum arquivo de backup encontrado na pasta do aplicativo no OneDrive.");
  }
  if (typeof latest.size === "number" && latest.size > MAX_BACKUP_FILE_CHARS) {
    throw new Error("Arquivo de backup grande demais.");
  }
  const download = await graphFetch(
    accessToken,
    `/me/drive/special/approot:/backups/${encodeURIComponent(latest.name)}:/content`,
  );
  if (!download.ok) {
    throw new Error("Não foi possível baixar o backup do OneDrive. Tente de novo.");
  }
  const content = await download.text();
  const result = await restoreBackup(userId, content, password);
  return { ...result, fileName: latest.name };
}
