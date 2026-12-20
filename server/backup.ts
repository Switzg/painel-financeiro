import { z } from "zod";
import { db, ensureSchema } from "./db.js";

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
 * para logs. */

const RETENTION = 12; // backups guardados no OneDrive
const STATE_TTL_MS = 10 * 60 * 1000;
const PBKDF2_ITERATIONS = 600_000;
const MAX_CENTS = 10_000_000_000;
const FILE_RE = /^painel-backup-\d{4}-\d{2}-\d{2}\.json\.enc$/;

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
async function aesEncrypt(keyBytes: Uint8Array, plain: Uint8Array): Promise<{ iv: string; data: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", keyBytes.buffer as ArrayBuffer, "AES-GCM", false, ["encrypt"]);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv.buffer as ArrayBuffer }, key, plain.buffer as ArrayBuffer,
  );
  return { iv: toBase64(iv), data: toBase64(new Uint8Array(cipher)) };
}
async function aesDecrypt(keyBytes: Uint8Array, ivB64: string, dataB64: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", keyBytes.buffer as ArrayBuffer, "AES-GCM", false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(ivB64).buffer as ArrayBuffer },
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

function saoPauloDateKey(ts: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(ts));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/* ---------------- configuração guardada no banco ---------------- */

type BackupConfig = {
  refreshToken: string | null;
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
  return {
    refreshToken: strOrNull(r.refresh_token),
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
    connected: Boolean(cfg.refreshToken),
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

export async function startOneDriveConnect(): Promise<{ authorizeUrl: string }> {
  await ensureSchema();
  if (!clientId() || !clientSecret()) {
    throw new Error("OneDrive ainda não configurado no servidor (faltam as credenciais do aplicativo Microsoft).");
  }
  const state = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await db().batch([
    { sql: "DELETE FROM oauth_states WHERE expires_at < ?", args: [now] },
    {
      sql: "INSERT INTO oauth_states (state_hash, expires_at, created_at) VALUES (?, ?, ?)",
      args: [await sha256Hex(state), now + STATE_TTL_MS, now],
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
  code: string | null, state: string | null,
): Promise<{ ok: boolean }> {
  await ensureSchema();
  if (!code || !state || code.length > 4096 || state.length > 200) return { ok: false };
  const stateHash = await sha256Hex(state);
  const found = await db().execute({
    sql: "DELETE FROM oauth_states WHERE state_hash = ? AND expires_at >= ? RETURNING state_hash",
    args: [stateHash, Date.now()],
  });
  if (found.rows.length === 0) return { ok: false };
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
      refresh_token: tokens.refreshToken,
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
  // A Microsoft pode girar o refresh token: guarda o novo se vier.
  if (tokens.refreshToken && tokens.refreshToken !== cfg.refreshToken) {
    await saveConfig({ refresh_token: tokens.refreshToken });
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

/* ---------------- conteúdo do backup ---------------- */

async function collectPayload(userId: number) {
  const q = async (sql: string, args: (string | number)[]) => {
    const res = await db().execute({ sql, args });
    return res.rows.map((r) => ({ ...(r as unknown as Record<string, unknown>) }));
  };
  const [categories, budgets, transactions, caixinhas, cards, settings] = await Promise.all([
    q("SELECT id, type, name, color, is_default, sort, created_at FROM categories WHERE user_id = ? ORDER BY id", [userId]),
    q(`SELECT b.category_id, b.amount_cents, b.created_at, b.updated_at
       FROM budgets b JOIN categories c ON c.id = b.category_id WHERE c.user_id = ?`, [userId]),
    q(`SELECT id, type, amount_cents, date, category_id, description, recurring,
              series_id, status, installment_current, installment_total,
              payment_method, card_label, caixinha_id, created_at, updated_at
       FROM transactions WHERE user_id = ? ORDER BY id`, [userId]),
    q(`SELECT id, name, kind, cdi_percent, gross_cents, net_cents, goal_cents,
              maturity_month, created_at, updated_at
       FROM caixinhas WHERE user_id = ? ORDER BY id`, [userId]),
    q(`SELECT id, name, match_text, closing_day, due_day, limit_cents,
              pending_previous_cents, closing_day_next_invoice, created_at, updated_at
       FROM cards WHERE user_id = ? ORDER BY id`, [userId]),
    q("SELECT key, value FROM app_settings WHERE key IN ('registration_open', 'max_users')", []),
  ]);
  // Sem hash de senha, sessões nem tentativas de login: backup é dos
  // dados financeiros, não das credenciais.
  return {
    format: "painel-financeiro-dados",
    version: 1,
    exportedAt: new Date().toISOString(),
    categories, budgets, transactions, caixinhas, cards,
    settings: Object.fromEntries(settings.map((s) => [String(s.key), String(s.value)])),
  };
}

async function buildEncryptedBackup(userId: number): Promise<{ fileName: string; content: string }> {
  const cfg = await loadConfig();
  if (!cfg.wrappedKeyPassword) {
    throw new Error("Defina a senha de backup no painel admin antes do primeiro backup.");
  }
  const key = await currentBackupKey(cfg);
  const payload = await collectPayload(userId);
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = await aesEncrypt(key, plain);
  const envelope = {
    format: "painel-financeiro-backup",
    version: 1,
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
export async function runBackup(userId: number, trigger: "manual" | "automatico") {
  await ensureSchema();
  try {
    const cfg = await loadConfig();
    if (!cfg.refreshToken) {
      throw new Error("OneDrive não conectado. Conecte no painel admin para ativar o backup.");
    }
    if (trigger === "manual" && cfg.lastBackupStatus === "ok" && cfg.lastBackupAt
      && Date.now() - cfg.lastBackupAt < 2 * 60 * 1000) {
      throw new Error("Um backup acabou de ser feito. Aguarde um pouco para fazer outro.");
    }
    const accessToken = await accessTokenFromRefresh(cfg);
    const { fileName, content } = await buildEncryptedBackup(userId);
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
      : !cfg.refreshToken ? "OneDrive não conectado."
        : !cfg.wrappedKeyPassword ? "Senha de backup não definida."
          : null;
  if (skip || !adminId) {
    await recordStatus("ignorado", null, skip).catch(() => {});
    return { ok: false, skipped: true, reason: skip };
  }
  try {
    const result = await runBackup(adminId, "automatico");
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
export async function downloadBackup(userId: number) {
  await ensureSchema();
  return buildEncryptedBackup(userId);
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

/** Restaura um arquivo de backup substituindo os dados da conta do
    administrador (lançamentos, categorias, orçamentos, caixinhas e
    cartões). Tudo numa transação: ou entra tudo, ou nada muda.
    A senha confere a chave dentro do próprio arquivo. */
export async function restoreBackup(userId: number, content: string, password: string) {
  await ensureSchema();
  if (content.length > 3_500_000) {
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
  if (envelope.format !== "painel-financeiro-backup" || envelope.version !== 1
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
        `INSERT INTO caixinhas (user_id, name, kind, cdi_percent, gross_cents, net_cents,
                                goal_cents, maturity_month, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [userId, c.name, c.kind, c.cdi_percent, c.gross_cents, c.net_cents,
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
    transactions: p.transactions.length,
    categories: p.categories.length,
    caixinhas: p.caixinhas.length,
    cards: p.cards.length,
  };
}
