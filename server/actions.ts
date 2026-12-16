import { z } from "zod";
import { db, ensureSchema } from "./db.js";

// Ações do Painel Financeiro (mesma semântica da versão original):
// - primeira conta registrada vira admin e assume lançamentos sem dono;
// - limite padrão de 01 conta, registros fechados, admin libera;
// - visualização pública somente leitura: sem login, getDashboard devolve
//   os dados do administrador (primeira conta); lançar, editar, excluir,
//   exportar e o painel admin continuam exigindo sessão válida;
// - logado, cada conta enxerga apenas os próprios dados;
// - senhas com PBKDF2-HMAC-SHA256, sessões com token aleatório
//   (no banco fica só o SHA-256 do token, validade de 30 dias).

const typeEnum = z.enum(["receita", "despesa"]);
const statusEnum = z.enum(["pago", "pendente"]);
const PAYMENT_METHODS = [
  "Pix", "Transferência bancária", "Cartão de Crédito", "Cartão de Débito", "Dinheiro",
  "Cartão Corp (VR)", "Boleto", "Outro",
] as const;
type PaymentMethod = (typeof PAYMENT_METHODS)[number];
const paymentMethodEnum = z.enum(PAYMENT_METHODS, "Forma de pagamento inválida.");
// Só formas de cartão guardam o rótulo do cartão (ex.: "Nubank final 1234").
const CARD_PAYMENT_METHODS = new Set<PaymentMethod>([
  "Cartão de Crédito", "Cartão de Débito", "Cartão Corp (VR)", "Transferência bancária",
]);

/** Normaliza forma de pagamento + cartão: vazio vira null e o rótulo
    do cartão só fica quando a forma é um cartão. */
function normalizePayment(
  paymentMethod: PaymentMethod | null | undefined,
  cardLabel: string | null | undefined,
): { paymentMethod: PaymentMethod | null; cardLabel: string | null } {
  const method = paymentMethod ?? null;
  const label = (cardLabel ?? "").trim();
  return {
    paymentMethod: method,
    cardLabel: method && CARD_PAYMENT_METHODS.has(method) && label ? label : null,
  };
}
const roleEnum = z.enum(["admin", "user"]);

// Tipos de caixinha do Nubank (o percentual do CDI é editável à parte,
// porque varia por caixinha e ao longo do tempo).
const CAIXINHA_KINDS = [
  "Caixinha Turbo",
  "RDB imediato (100% do CDI)",
  "RDB Planejado",
  "Caixinha de objetivo/meta",
  "Outro",
] as const;
type CaixinhaKind = (typeof CAIXINHA_KINDS)[number];
const caixinhaKindEnum = z.enum(CAIXINHA_KINDS, "Tipo de caixinha inválido.");
const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;
const dateRe = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// Vencimento da caixinha: data exata (AAAA-MM-DD, ex.: RDB Planejado
// vence num dia certo). Valores antigos só com mês (AAAA-MM) continuam
// aceitos e são tratados como aquele mês, sem quebrar registros salvos.
function isValidMaturityDate(v: string): boolean {
  if (monthRe.test(v)) return true;
  if (!dateRe.test(v)) return false;
  const [y = 0, m = 0, d = 0] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
const maturityField = z.string({ error: "Data de vencimento inválida." })
  .refine(isValidMaturityDate,
    "Data de vencimento inválida. Use uma data real, por exemplo 15/08/2027.")
  .nullable().optional();
const tokenField = z.string({ error: "Sessão inválida. Entre novamente." })
  .min(1, "Sessão inválida. Entre novamente.").max(200);
const emailField = z.string().trim().toLowerCase().email("Informe um e-mail válido.").max(160);
const passwordField = z.string().min(8, "A senha precisa de pelo menos 8 caracteres.").max(200);

const DEFAULT_CATEGORIES: { type: "receita" | "despesa"; name: string; color: string }[] = [
  { type: "receita", name: "Salário", color: "#0F766E" },
  { type: "receita", name: "Outras rendas", color: "#14B8A6" },
  { type: "receita", name: "Investimentos", color: "#0284C7" },
  { type: "receita", name: "Freelance / extras", color: "#65A30D" },
  { type: "despesa", name: "Moradia", color: "#0E2A47" },
  { type: "despesa", name: "Mercado", color: "#D97706" },
  { type: "despesa", name: "Transporte", color: "#7C3AED" },
  { type: "despesa", name: "Saúde", color: "#DB2777" },
  { type: "despesa", name: "Lazer", color: "#EA580C" },
  { type: "despesa", name: "Assinaturas", color: "#0891B2" },
  { type: "despesa", name: "Educação", color: "#4D7C0F" },
  { type: "despesa", name: "Cartão de crédito", color: "#9333EA" },
  { type: "despesa", name: "Contas da casa", color: "#0369A1" },
  { type: "despesa", name: "Impostos e taxas", color: "#B91C1C" },
  { type: "despesa", name: "Pets", color: "#A16207" },
  { type: "despesa", name: "Presentes", color: "#C026D3" },
  { type: "despesa", name: "Cuidados pessoais", color: "#0D9488" },
  // Aporte em investimento sai do bolso (despesa); o resgate entra como
  // receita na categoria Investimentos acima. Vinculando uma caixinha ao
  // lançamento, o saldo dela é ajustado automaticamente.
  { type: "despesa", name: "Investimentos", color: "#0284C7" },
  { type: "despesa", name: "Outros", color: "#64748B" },
];

/* ---------------- Tipos das linhas ---------------- */

type UserRow = {
  id: number; name: string; email: string; passwordHash: string;
  role: "admin" | "user"; suspended: boolean; createdAt: number;
};
type CatRow = {
  id: number; userId: number | null; type: "receita" | "despesa"; name: string;
  color: string; isDefault: boolean; sort: number;
};
type TxRow = {
  id: number; userId: number | null; type: "receita" | "despesa"; amountCents: number;
  date: string; categoryId: number; description: string; recurring: boolean;
  seriesId: string | null; status: "pago" | "pendente";
  installmentCurrent: number | null; installmentTotal: number | null;
  paymentMethod: PaymentMethod | null; cardLabel: string | null;
  caixinhaId: number | null;
};

type CaixinhaRow = {
  id: number; userId: number | null; name: string; kind: CaixinhaKind;
  cdiPercent: number | null; grossCents: number; netCents: number;
  goalCents: number | null;
  maturityDate: string | null; createdAt: number; updatedAt: number;
};

const num = (v: unknown): number => Number(v ?? 0);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const bool = (v: unknown): boolean => Number(v ?? 0) !== 0;

function toUserRow(r: Record<string, unknown>): UserRow {
  return {
    id: num(r.id), name: String(r.name), email: String(r.email),
    passwordHash: String(r.password_hash),
    role: r.role === "admin" ? "admin" : "user",
    suspended: bool(r.suspended), createdAt: num(r.created_at),
  };
}
function toCatRow(r: Record<string, unknown>): CatRow {
  return {
    id: num(r.id), userId: numOrNull(r.user_id),
    type: r.type === "receita" ? "receita" : "despesa",
    name: String(r.name), color: String(r.color),
    isDefault: bool(r.is_default), sort: num(r.sort),
  };
}
function toTxRow(r: Record<string, unknown>): TxRow {
  return {
    id: num(r.id), userId: numOrNull(r.user_id),
    type: r.type === "receita" ? "receita" : "despesa",
    amountCents: num(r.amount_cents), date: String(r.date),
    categoryId: num(r.category_id), description: String(r.description ?? ""),
    recurring: bool(r.recurring),
    seriesId: r.series_id === null || r.series_id === undefined ? null : String(r.series_id),
    status: r.status === "pendente" ? "pendente" : "pago",
    installmentCurrent: numOrNull(r.installment_current),
    installmentTotal: numOrNull(r.installment_total),
    paymentMethod: (PAYMENT_METHODS as readonly string[]).includes(String(r.payment_method))
      ? (r.payment_method as PaymentMethod) : null,
    cardLabel: r.card_label === null || r.card_label === undefined || String(r.card_label) === ""
      ? null : String(r.card_label),
    caixinhaId: numOrNull(r.caixinha_id),
  };
}

function toCaixinhaRow(r: Record<string, unknown>): CaixinhaRow {
  return {
    id: num(r.id), userId: numOrNull(r.user_id),
    name: String(r.name),
    // "RDB Resgate Planejado" era o mesmo tipo duplicado; registros
    // antigos com esse valor são exibidos como "RDB Planejado".
    kind: String(r.kind) === "RDB Resgate Planejado"
      ? "RDB Planejado"
      : (CAIXINHA_KINDS as readonly string[]).includes(String(r.kind))
        ? (r.kind as CaixinhaKind) : "Outro",
    cdiPercent: numOrNull(r.cdi_percent),
    grossCents: num(r.gross_cents), netCents: num(r.net_cents),
    goalCents: numOrNull(r.goal_cents),
    // Coluna antiga maturity_month guarda a data exata (AAAA-MM-DD)
    // ou, em registros antigos, só o mês (AAAA-MM).
    maturityDate: r.maturity_month === null || r.maturity_month === undefined
      ? null : String(r.maturity_month),
    createdAt: num(r.created_at), updatedAt: num(r.updated_at),
  };
}

/* ---------------- Rendimento diário estimado das caixinhas ----------------
   As caixinhas rendem todo dia útil. A partir do último valor informado
   pelo dono (bruto/líquido + data da atualização), o painel projeta uma
   ESTIMATIVA para hoje: bruto × (1 + CDI diário × % do CDI) ^ dias úteis
   decorridos (seg–sex; feriados ignorados). O líquido estimado soma o
   rendimento novo já descontado um IR estimado de 22,5% sobre ele.
   Editar os valores recalibra a projeção (updated_at vira a nova base).
   A taxa diária do CDI vem da API oficial do Banco Central (SGS série
   12, em % ao dia); se a API falhar, usa 13,65% a.a. convertido para o
   dia (base 252) — a página nunca quebra por causa disso. */

const CDI_API_URL =
  process.env.CDI_API_URL ??
  "https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados/ultimos/1?formato=json";
const CDI_FALLBACK_ANNUAL = 0.1365; // 13,65% a.a.
const CDI_CACHE_MS = 6 * 60 * 60 * 1000;
const CDI_FALLBACK_CACHE_MS = 30 * 60 * 1000;

type CdiInfo = {
  /** Taxa diária como fração (ex.: 0,00050788). */
  dailyRate: number;
  /** Data de referência da taxa no BCB (AAAA-MM-DD) ou null no fallback. */
  sourceDate: string | null;
  fallback: boolean;
};
let cdiCache: { info: CdiInfo; fetchedAt: number } | null = null;

async function fetchCdi(): Promise<CdiInfo> {
  const now = Date.now();
  if (cdiCache) {
    const ttl = cdiCache.info.fallback ? CDI_FALLBACK_CACHE_MS : CDI_CACHE_MS;
    if (now - cdiCache.fetchedAt < ttl) return cdiCache.info;
  }
  let info: CdiInfo;
  try {
    const res = await fetch(CDI_API_URL, {
      signal: AbortSignal.timeout(5000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`BCB respondeu ${res.status}`);
    const data = (await res.json()) as { data?: string; valor?: string }[];
    const last = Array.isArray(data) ? data[data.length - 1] : undefined;
    const percentPerDay = Number(String(last?.valor ?? "").replace(",", "."));
    if (!Number.isFinite(percentPerDay) || percentPerDay <= 0 || percentPerDay >= 1) {
      throw new Error("Taxa do CDI fora do esperado.");
    }
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(last?.data ?? ""));
    info = {
      dailyRate: percentPerDay / 100,
      sourceDate: m ? `${m[3]}-${m[2]}-${m[1]}` : null,
      fallback: false,
    };
  } catch {
    info = {
      dailyRate: Math.pow(1 + CDI_FALLBACK_ANNUAL, 1 / 252) - 1,
      sourceDate: null,
      fallback: true,
    };
  }
  cdiCache = { info, fetchedAt: now };
  return info;
}

/** Data (AAAA-MM-DD) de um instante no fuso de São Paulo. */
function saoPauloDateKey(ts: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(ts));
}

/** Dias úteis (seg–sex) depois da data base, até hoje inclusive. */
function businessDaysElapsed(baseKey: string, todayKey: string): number {
  if (todayKey <= baseKey) return 0;
  const [by = 1970, bm = 1, bd = 1] = baseKey.split("-").map(Number);
  const [ty = 1970, tm = 1, td = 1] = todayKey.split("-").map(Number);
  let cursor = Date.UTC(by, bm - 1, bd);
  const end = Date.UTC(ty, tm - 1, td);
  let days = 0;
  // Teto de segurança (~10 anos) para base muito antiga não travar.
  for (let i = 0; i < 3650 && cursor < end; i++) {
    cursor += 86_400_000;
    const dow = new Date(cursor).getUTCDay();
    if (dow >= 1 && dow <= 5) days++;
  }
  return days;
}

function projectCaixinha(r: CaixinhaRow, cdi: CdiInfo, todayKey: string) {
  const baseDate = saoPauloDateKey(r.updatedAt);
  const elapsed = businessDaysElapsed(baseDate, todayKey);
  const pct = r.cdiPercent;
  if (pct === null || pct <= 0 || elapsed === 0) {
    return {
      baseDate, businessDaysElapsed: elapsed,
      estimatedGrossCents: r.grossCents,
      estimatedNetCents: r.netCents,
      estimatedDailyGainCents:
        pct !== null && pct > 0
          ? Math.round(r.grossCents * cdi.dailyRate * (pct / 100))
          : 0,
    };
  }
  const factor = Math.pow(1 + cdi.dailyRate * (pct / 100), elapsed);
  const estimatedGrossCents = Math.round(r.grossCents * factor);
  const newEarnings = estimatedGrossCents - r.grossCents;
  return {
    baseDate, businessDaysElapsed: elapsed,
    estimatedGrossCents,
    // Líquido: o informado mais o rendimento novo já líquido de um IR
    // estimado de 22,5% (alíquota inicial da tabela regressiva).
    estimatedNetCents: r.netCents + Math.round(newEarnings * (1 - 0.225)),
    estimatedDailyGainCents: Math.round(
      estimatedGrossCents * cdi.dailyRate * (pct / 100),
    ),
  };
}

async function query<T>(
  sql: string, args: (string | number | null)[], map: (r: Record<string, unknown>) => T,
): Promise<T[]> {
  const res = await db().execute({ sql, args });
  return res.rows.map((r) => map(r as unknown as Record<string, unknown>));
}
async function queryOne<T>(
  sql: string, args: (string | number | null)[], map: (r: Record<string, unknown>) => T,
): Promise<T | null> {
  const rows = await query(sql, args, map);
  return rows[0] ?? null;
}
async function exec(sql: string, args: (string | number | null)[] = []) {
  return db().execute({ sql, args });
}
async function count(sql: string, args: (string | number | null)[] = []): Promise<number> {
  const row = await queryOne(sql, args, (r) => num(r.n));
  return row ?? 0;
}

/* ---------------- Autenticação ---------------- */

const PBKDF2_ITERATIONS = 210_000;
const SESSION_DAYS = 30;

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

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: salt.buffer as ArrayBuffer, iterations }, key, 256,
  );
  return new Uint8Array(bits);
}

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toBase64(salt)}$${toBase64(hash)}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1) return false;
  const expected = fromBase64(parts[3] ?? "");
  const actual = await pbkdf2(password, fromBase64(parts[2] ?? ""), iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= (actual[i] ?? 0) ^ (expected[i] ?? 0);
  return diff === 0;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toHex(new Uint8Array(digest));
}

async function createSession(userId: number): Promise<string> {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await exec(
    "INSERT INTO sessions (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)",
    [userId, await sha256Hex(token), now + SESSION_DAYS * 24 * 60 * 60 * 1000, now],
  );
  return token;
}

async function userFromToken(token: string | undefined): Promise<UserRow | null> {
  if (!token) return null;
  const session = await queryOne(
    "SELECT id, user_id, expires_at FROM sessions WHERE token_hash = ?",
    [await sha256Hex(token)],
    (r) => ({ id: num(r.id), userId: num(r.user_id), expiresAt: num(r.expires_at) }),
  );
  if (!session) return null;
  if (session.expiresAt < Date.now()) {
    await exec("DELETE FROM sessions WHERE id = ?", [session.id]);
    return null;
  }
  const user = await queryOne("SELECT * FROM users WHERE id = ?", [session.userId], toUserRow);
  if (!user || user.suspended) return null;
  return user;
}

async function requireUser(token: string): Promise<UserRow> {
  const user = await userFromToken(token);
  if (!user) throw new Error("Sessão expirada ou inválida. Entre novamente.");
  return user;
}

async function requireAdmin(token: string): Promise<UserRow> {
  const user = await requireUser(token);
  if (user.role !== "admin") throw new Error("Apenas o administrador pode fazer isso.");
  return user;
}

/* Dono do painel público: o administrador (primeira conta criada).
   Visitante sem sessão enxerga os dados dele, somente leitura. */
async function publicOwner(): Promise<UserRow | null> {
  const admin = await queryOne(
    "SELECT * FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1", [], toUserRow,
  );
  if (admin) return admin;
  return queryOne("SELECT * FROM users ORDER BY id ASC LIMIT 1", [], toUserRow);
}

/* Configuração de registros: por padrão só 01 conta (a do admin) e
   registros fechados. O admin pode abrir e definir o limite. */
async function registrationConfig() {
  const rows = await query("SELECT key, value FROM app_settings", [], (r) => ({
    key: String(r.key), value: String(r.value),
  }));
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const maxUsersRaw = Number(map.get("max_users"));
  return {
    registrationOpen: map.get("registration_open") === "1",
    maxUsers: Number.isInteger(maxUsersRaw) && maxUsersRaw >= 1 ? maxUsersRaw : 1,
  };
}

async function setSetting(key: string, value: string) {
  await exec(
    "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, value],
  );
}

const countUsers = () => count("SELECT count(*) AS n FROM users");

function toUserOut(u: UserRow) {
  return { id: u.id, name: u.name, email: u.email, role: u.role };
}

/* ---------------- Categorias padrão por usuário ---------------- */

async function ensureDefaults(userId: number) {
  const existing = await query(
    "SELECT * FROM categories WHERE user_id = ?", [userId], toCatRow,
  );
  const have = new Set(existing.map((c) => `${c.type}:${c.name.trim().toLowerCase()}`));
  const missing = DEFAULT_CATEGORIES
    .map((c, i) => ({ ...c, sort: i }))
    .filter((c) => !have.has(`${c.type}:${c.name.toLowerCase()}`));
  const now = Date.now();
  for (const c of missing) {
    await exec(
      "INSERT INTO categories (user_id, type, name, color, is_default, sort, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
      [userId, c.type, c.name, c.color, c.sort, now],
    );
  }
  // Mantém as categorias padrão na ordem canônica (ex.: "Outros" por último).
  for (const [i, def] of DEFAULT_CATEGORIES.entries()) {
    const row = existing.find((c) => c.isDefault && c.type === def.type
      && c.name.trim().toLowerCase() === def.name.toLowerCase());
    if (row && row.sort !== i) {
      await exec("UPDATE categories SET sort = ? WHERE id = ?", [i, row.id]);
    }
  }
}

function monthRange(month: string) {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}
function shiftMonth(month: string, delta: number) {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function addMonthsToDate(date: string, delta: number) {
  const [y = 1970, m = 1, day = 1] = date.split("-").map(Number);
  const target = new Date(y, m - 1 + delta, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const d = Math.min(day, last);
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function toTx(r: TxRow, catById: Map<number, CatRow>) {
  return {
    id: r.id, type: r.type, amountCents: r.amountCents, date: r.date,
    categoryId: r.categoryId,
    categoryName: catById.get(r.categoryId)?.name ?? "Sem categoria",
    categoryColor: catById.get(r.categoryId)?.color ?? "#64748B",
    description: r.description, recurring: r.recurring, seriesId: r.seriesId,
    status: r.status, installmentCurrent: r.installmentCurrent, installmentTotal: r.installmentTotal,
    paymentMethod: r.paymentMethod, cardLabel: r.cardLabel,
    caixinhaId: r.caixinhaId,
  };
}
function summarize(rows: TxRow[]) {
  let receitas = 0, despesas = 0;
  for (const r of rows) {
    if (r.status !== "pago") continue;
    if (r.type === "receita") receitas += r.amountCents; else despesas += r.amountCents;
  }
  return { receitas, despesas, saldo: receitas - despesas };
}

/** Data real no formato AAAA-MM-DD (rejeita 2026-02-31, por exemplo). */
function isValidDateString(date: string): boolean {
  const [y = 0, m = 0, d = 0] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Cores para categorias criadas na importação (mesma paleta da interface).
const IMPORT_CATEGORY_COLORS = [
  "#0E2A47", "#D97706", "#0F766E", "#7C3AED", "#DB2777",
  "#0891B2", "#4D7C0F", "#B91C1C", "#EA580C", "#64748B",
];

const ownCategory = (userId: number, categoryId: number) =>
  queryOne("SELECT * FROM categories WHERE id = ? AND user_id = ?", [categoryId, userId], toCatRow);
const ownTransaction = (userId: number, id: number) =>
  queryOne("SELECT * FROM transactions WHERE id = ? AND user_id = ?", [id, userId], toTxRow);
const ownCaixinha = (userId: number, id: number) =>
  queryOne("SELECT * FROM caixinhas WHERE id = ? AND user_id = ?", [id, userId], toCaixinhaRow);

const isInvestimentos = (cat: CatRow) =>
  cat.name.trim().toLowerCase() === "investimentos";

/* Lançamento de Investimentos vinculado a uma caixinha ajusta o saldo
   dela automaticamente: despesa é aporte (soma no bruto e no líquido —
   depósito novo ainda não rendeu) e receita é resgate (subtrai dos
   dois). Só lançamento realizado ("pago") mexe no saldo; pendente só
   ajusta quando é baixado. Editar, excluir (inclusive em massa) e
   mudar o status recalculam o efeito e aplicam a diferença, então o
   saldo da caixinha sempre reflete os lançamentos vinculados. Ajustar
   o saldo também renova o updated_at, que é a base da projeção de
   rendimento diário. */
type CaixinhaEffect = { caixinhaId: number; deltaCents: number };
function caixinhaEffectOf(tx: {
  type: "receita" | "despesa"; amountCents: number;
  status: "pago" | "pendente"; caixinhaId: number | null;
}): CaixinhaEffect | null {
  if (tx.caixinhaId === null || tx.status !== "pago") return null;
  return {
    caixinhaId: tx.caixinhaId,
    deltaCents: tx.type === "despesa" ? tx.amountCents : -tx.amountCents,
  };
}
function addEffect(
  deltas: Map<number, number>, effect: CaixinhaEffect | null, sign: 1 | -1,
) {
  if (!effect) return;
  deltas.set(
    effect.caixinhaId,
    (deltas.get(effect.caixinhaId) ?? 0) + sign * effect.deltaCents,
  );
}

type CaixinhaBalancePlan = { id: number; grossCents: number; netCents: number }[];
/** Valida os ajustes de saldo antes de gravar qualquer coisa.
    strict: resgate/alteração maior que o saldo é recusado em pt-BR.
    Sem strict (exclusões): o saldo só desce até zero, nunca trava a
    exclusão. O líquido também tem piso zero (resgate pode passar do
    líquido sem passar do bruto). Caixinha de outra conta/inexistente:
    strict recusa; sem strict, ignora (ex.: já foi excluída). */
async function planCaixinhaDeltas(
  userId: number, deltas: Map<number, number>, strict: boolean,
): Promise<CaixinhaBalancePlan> {
  const plan: CaixinhaBalancePlan = [];
  for (const [caixinhaId, delta] of deltas) {
    if (delta === 0) continue;
    const cx = await ownCaixinha(userId, caixinhaId);
    if (!cx) {
      if (strict) throw new Error("Caixinha não encontrada.");
      continue;
    }
    const grossCents = cx.grossCents + delta;
    if (grossCents < 0) {
      if (strict) {
        throw new Error(
          `O resgate é maior que o saldo da caixinha "${cx.name}". ` +
          "Confira o valor ou atualize o saldo da caixinha antes.",
        );
      }
      plan.push({ id: cx.id, grossCents: 0, netCents: 0 });
      continue;
    }
    plan.push({
      id: cx.id, grossCents,
      netCents: Math.max(0, cx.netCents + delta),
    });
  }
  return plan;
}
async function commitCaixinhaPlan(userId: number, plan: CaixinhaBalancePlan) {
  const now = Date.now();
  for (const item of plan) {
    await exec(
      `UPDATE caixinhas SET gross_cents = ?, net_cents = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
      [item.grossCents, item.netCents, now, item.id, userId],
    );
  }
}
/** Confere o vínculo pedido: caixinha só em Investimentos e da conta. */
async function validateCaixinhaLink(
  userId: number, cat: CatRow, caixinhaId: number | null,
): Promise<number | null> {
  if (caixinhaId === null) return null;
  if (!isInvestimentos(cat)) {
    throw new Error("Só dá para vincular uma caixinha a lançamentos da categoria Investimentos.");
  }
  const cx = await ownCaixinha(userId, caixinhaId);
  if (!cx) throw new Error("Caixinha não encontrada.");
  return cx.id;
}


/* ---------------- Melhorias: faturas, patrimônio, resumo, alertas ----------------
   Faturas dos cartões: cada cartão tem ciclo próprio entre fechamentos;
   soma as despesas no Cartão de Crédito com data dentro do ciclo e
   cujo rótulo (card_label) contém o texto de identificação do cartão.
   Cartão sem texto pega os lançamentos no crédito que nenhum outro
   cartão identificou. O valor a pagar é aproximado e se refere à
   fatura do próximo vencimento: a fechada, se ela ainda aguarda o
   vencimento, ou a atual aberta, se o vencimento da anterior já
   passou (presumida paga, nunca exibida como vencida) — mais as
   parcelas pendentes de faturas anteriores informadas à mão.
   Patrimônio: contado UMA vez — é o saldo acumulado do painel, que
   já inclui o dinheiro investido; as caixinhas são onde parte desse
   saldo está guardada (composição, não soma). Somar os dois
   duplicaria o mesmo dinheiro.
   Resumo do mês e alertas são calculados dos mesmos dados do dashboard. */

type CardRow = {
  id: number; userId: number; name: string; matchText: string | null;
  closingDay: number; dueDay: number; limitCents: number | null;
  pendingPreviousCents: number;
  /** Compras no dia do fechamento vão para a próxima fatura. */
  closingDayNextInvoice: boolean;
  updatedAt: number;
};
function toCardRow(r: Record<string, unknown>): CardRow {
  return {
    id: num(r.id), userId: num(r.user_id), name: String(r.name),
    matchText: r.match_text ? String(r.match_text) : null,
    closingDay: num(r.closing_day), dueDay: num(r.due_day),
    limitCents: numOrNull(r.limit_cents),
    pendingPreviousCents: num(r.pending_previous_cents),
    closingDayNextInvoice: num(r.closing_day_next_invoice) === 1,
    updatedAt: num(r.updated_at),
  };
}
const ownCards = (userId: number) =>
  query("SELECT * FROM cards WHERE user_id = ? ORDER BY id ASC", [userId], toCardRow);

/** Um cartão sem texto (pega os demais lançamentos) e textos de
    identificação únicos por conta, comparando sem caixa/acentos. */
async function assertCardMatchAvailable(
  userId: number, matchText: string | null, exceptId: number | null,
): Promise<void> {
  const cards = await ownCards(userId);
  const wanted = normalizeCardText(matchText ?? "");
  for (const card of cards) {
    if (exceptId !== null && card.id === exceptId) continue;
    const existing = normalizeCardText(card.matchText ?? "");
    if (!wanted && !existing) {
      throw new Error(
        `O cartão ${card.name} já pega os lançamentos sem identificação. ` +
        "Dê um texto de identificação a este cartão (ex.: Nubank).",
      );
    }
    if (wanted && wanted === existing) {
      throw new Error(
        `O cartão ${card.name} já usa esse texto de identificação.`,
      );
    }
  }
}

/** Minúsculas, sem acentos e espaços normalizados, para comparar o
    texto de identificação do cartão com o rótulo do lançamento. */
function normalizeCardText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim().replace(/\s+/g, " ");
}

/** De qual cartão é um lançamento no crédito: o primeiro cartão (na
    ordem de cadastro) cujo texto aparece no rótulo do lançamento;
    se nenhum identificar, o cartão sem texto (se houver). */
function attributeCardId(cards: CardRow[], cardLabel: string | null): number | null {
  const label = normalizeCardText(cardLabel ?? "");
  if (label) {
    for (const card of cards) {
      const match = normalizeCardText(card.matchText ?? "");
      if (match && label.includes(match)) return card.id;
    }
  }
  return cards.find((c) => !normalizeCardText(c.matchText ?? ""))?.id ?? null;
}

/** Data AAAA-MM-DD com o dia limitado ao último dia do mês. */
function clampedDate(year: number, month1: number, day: number): string {
  const last = new Date(Date.UTC(year, month1, 0)).getUTCDate();
  const d = Math.min(day, last);
  return `${year}-${String(month1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function addDaysKey(key: string, delta: number): string {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + delta * 86_400_000);
  return dt.toISOString().slice(0, 10);
}
function diffDaysKey(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** Vencimento de uma fatura que fecha em closeY/closeM: o dia
    configurado do mês do fechamento (ou do mês seguinte, se o dia de
    vencimento não passar do fechamento). */
function dueDateFor(closingDay: number, dueDay: number, closeY: number, closeM: number): string {
  const cycleEnd = clampedDate(closeY, closeM, closingDay);
  let dueY = closeY, dueM = closeM;
  let dueDate = clampedDate(dueY, dueM, dueDay);
  if (dueDate <= cycleEnd) {
    dueM += 1;
    if (dueM > 12) { dueM = 1; dueY += 1; }
    dueDate = clampedDate(dueY, dueM, dueDay);
  }
  return dueDate;
}

/** Ciclo atual da fatura: fecha no dia configurado; compras do dia
    seguinte ao fechamento anterior até o fechamento entram nela.
    Também devolve o ciclo anterior já fechado, os vencimentos dos
    dois e qual deles é a fatura a pagar: a do próximo vencimento.
    Se a fechada ainda aguarda o vencimento (hoje depois do
    fechamento e até o vencimento, inclusive), ela é a a pagar; se
    o vencimento dela já passou, presume-se paga e a a pagar é a
    atual aberta, que vence no próximo vencimento. Ex.: fechamento
    dia 19 e vencimento dia 26 — em 16/12 a a pagar é a que fecha
    19/12 e vence 26/12 (não a de 26/11); em 20/12 é a fechada em
    19/12 aguardando 26/12; em 27/12 volta a ser a atual aberta. */
function cardCycle(
  closingDay: number, dueDay: number, todayKey: string,
  closingDayNextInvoice = false,
) {
  // Com a opção ligada (banco fecha de manhã), compra no dia do
  // fechamento já é da próxima fatura: o ciclo vai do dia do
  // fechamento do mês anterior até a véspera do fechamento atual
  // (ex.: 19/11–18/12, fecha 19/12, vence 26/12). Desligada, vai do
  // dia seguinte ao fechamento anterior até o dia do fechamento
  // (20/11–19/12). O vencimento não muda nos dois modos.
  const endOffset = closingDayNextInvoice ? -1 : 0;
  const startOffset = closingDayNextInvoice ? 0 : 1;
  const [y = 1970, m = 1] = todayKey.split("-").map(Number);
  let closeY = y, closeM = m;
  let closingDate = clampedDate(closeY, closeM, closingDay);
  let cycleEnd = addDaysKey(closingDate, endOffset);
  if (todayKey > cycleEnd) {
    closeM += 1;
    if (closeM > 12) { closeM = 1; closeY += 1; }
    closingDate = clampedDate(closeY, closeM, closingDay);
    cycleEnd = addDaysKey(closingDate, endOffset);
  }
  let prevY = closeY, prevM = closeM - 1;
  if (prevM < 1) { prevM = 12; prevY -= 1; }
  const prevClosingDate = clampedDate(prevY, prevM, closingDay);
  const prevCycleEnd = addDaysKey(prevClosingDate, endOffset);
  const cycleStart = addDaysKey(prevClosingDate, startOffset);
  let prevPrevY = prevY, prevPrevM = prevM - 1;
  if (prevPrevM < 1) { prevPrevM = 12; prevPrevY -= 1; }
  const prevCycleStart = addDaysKey(
    clampedDate(prevPrevY, prevPrevM, closingDay), startOffset,
  );
  const dueDate = dueDateFor(closingDay, dueDay, closeY, closeM);
  const prevDueDate = dueDateFor(closingDay, dueDay, prevY, prevM);
  const daysToPrevDue = diffDaysKey(todayKey, prevDueDate);
  // A fatura a pagar é a do próximo vencimento (o menor vencimento
  // de hoje em diante): a anterior fechada enquanto o vencimento
  // dela não passa; depois disso ela é presumida paga e a a pagar
  // passa a ser a atual aberta. O vencimento da atual é sempre
  // futuro, pois cai depois do fechamento, que é hoje ou depois.
  const payableClosed = daysToPrevDue >= 0;
  return {
    cycleStart, cycleEnd, dueDate,
    closingDate,
    daysToClose: diffDaysKey(todayKey, closingDate),
    daysToDue: diffDaysKey(todayKey, dueDate),
    prevCycleStart, prevCycleEnd, prevDueDate,
    daysToPrevDue,
    payableClosed,
    payableCycleStart: payableClosed ? prevCycleStart : cycleStart,
    payableCycleEnd: payableClosed ? prevCycleEnd : cycleEnd,
    payableDueDate: payableClosed ? prevDueDate : dueDate,
    daysToPayableDue: payableClosed
      ? daysToPrevDue : diffDaysKey(todayKey, dueDate),
  };
}

/** Taxa mensal equivalente do CDI para um percentual da caixinha. */
function monthlyCdiRate(cdi: CdiInfo, cdiPercent: number | null): number {
  if (cdiPercent === null || cdiPercent <= 0) return 0;
  return Math.pow(1 + cdi.dailyRate * (cdiPercent / 100), 252 / 12) - 1;
}

/** Aporte mensal (fim de cada mês) para sair de pv e chegar em goal em
    n meses rendendo i ao mês. Zero se o rendimento sozinho já chega. */
function monthlyAporteNeeded(pv: number, goal: number, i: number, n: number): number {
  if (pv >= goal) return 0;
  const fvPv = pv * Math.pow(1 + i, n);
  if (fvPv >= goal) return 0;
  if (i <= 0) return Math.ceil((goal - pv) / n);
  return Math.ceil(((goal - fvPv) * i) / (Math.pow(1 + i, n) - 1));
}

/** Meses para atingir a meta com aporte mensal fixo (null = nunca). */
function monthsToGoal(pv: number, goal: number, i: number, pmt: number): number | null {
  if (pv >= goal) return 0;
  if (pmt <= 0 && i <= 0) return null;
  if (i <= 0) return Math.ceil((goal - pv) / pmt);
  const numerator = goal * i + pmt;
  const denominator = pv * i + pmt;
  if (denominator <= 0) return null;
  const n = Math.log(numerator / denominator) / Math.log(1 + i);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.ceil(n);
}

function addMonthsKey(key: string, delta: number): string {
  const [y = 1970, m = 1, d = 1] = key.split("-").map(Number);
  const total = (y * 12 + (m - 1)) + delta;
  return clampedDate(Math.floor(total / 12), (total % 12) + 1, d);
}

/* ---------------- Ações ---------------- */

type Handler = (args: never) => Promise<unknown>;

function defineAction<S extends z.ZodTypeAny>(
  schema: S,
  handler: (args: z.infer<S>) => Promise<unknown>,
): Handler {
  return async (raw: never) => {
    const parsed = schema.safeParse(raw ?? {});
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new Error(first?.message ?? "Dados inválidos.");
    }
    return handler(parsed.data);
  };
}

export const actions: Record<string, Handler> = {
  /* ---------- Conta e acesso ---------- */

  getAuthState: defineAction(
    z.object({ token: z.string().max(200).optional() }),
    async (args) => {
      const [user, config, total] = await Promise.all([
        userFromToken(args.token), registrationConfig(), countUsers(),
      ]);
      const isFirstSetup = total === 0;
      return {
        user: user ? toUserOut(user) : null,
        isFirstSetup,
        canRegister: isFirstSetup || (config.registrationOpen && total < config.maxUsers),
      };
    },
  ),

  register: defineAction(
    z.object({
      name: z.string().trim().min(2, "Informe seu nome.").max(80),
      email: emailField,
      password: passwordField,
    }),
    async (args) => {
      const [config, total] = await Promise.all([registrationConfig(), countUsers()]);
      const isFirst = total === 0;
      if (!isFirst && !config.registrationOpen) {
        throw new Error("Os registros estão fechados. Peça ao administrador para liberar o acesso.");
      }
      if (!isFirst && total >= config.maxUsers) {
        throw new Error("O limite de contas foi atingido. Peça ao administrador para liberar mais acesso.");
      }
      const existing = await queryOne(
        "SELECT * FROM users WHERE email = ?", [args.email], toUserRow,
      );
      if (existing) throw new Error("Já existe uma conta com esse e-mail. Faça login.");

      const inserted = await queryOne(
        `INSERT INTO users (name, email, password_hash, role, suspended, created_at)
         VALUES (?, ?, ?, ?, 0, ?) RETURNING *`,
        [args.name.trim(), args.email, await hashPassword(args.password),
          isFirst ? "admin" : "user", Date.now()],
        toUserRow,
      );
      if (!inserted) throw new Error("Não foi possível criar a conta. Tente de novo.");

      if (isFirst) {
        // Lançamentos/categorias de antes do login passam a ser do admin,
        // para ninguém perder o que já foi lançado.
        await exec("UPDATE categories SET user_id = ? WHERE user_id IS NULL", [inserted.id]);
        await exec("UPDATE transactions SET user_id = ? WHERE user_id IS NULL", [inserted.id]);
        await exec("UPDATE caixinhas SET user_id = ? WHERE user_id IS NULL", [inserted.id]);
      }
      await ensureDefaults(inserted.id);
      const token = await createSession(inserted.id);
      return { token, user: toUserOut(inserted) };
    },
  ),

  login: defineAction(
    z.object({ email: emailField, password: z.string().min(1, "Informe a senha.").max(200) }),
    async (args) => {
      const user = await queryOne(
        "SELECT * FROM users WHERE email = ?", [args.email], toUserRow,
      );
      if (!user || !(await verifyPassword(args.password, user.passwordHash))) {
        throw new Error("E-mail ou senha incorretos.");
      }
      if (user.suspended) throw new Error("Esta conta está suspensa. Fale com o administrador.");
      const token = await createSession(user.id);
      return { token, user: toUserOut(user) };
    },
  ),

  logout: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await exec("DELETE FROM sessions WHERE token_hash = ?", [await sha256Hex(args.token)]);
      return { ok: true };
    },
  ),

  /* ---------- Painel admin ---------- */

  adminOverview: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireAdmin(args.token);
      const [allUsers, config, counts] = await Promise.all([
        query("SELECT * FROM users ORDER BY id ASC", [], toUserRow),
        registrationConfig(),
        query(
          "SELECT user_id, count(*) AS n FROM transactions GROUP BY user_id", [],
          (r) => ({ userId: numOrNull(r.user_id), n: num(r.n) }),
        ),
      ]);
      const countByUser = new Map(counts.map((c) => [c.userId, c.n]));
      return {
        users: allUsers.map((u) => ({
          id: u.id, name: u.name, email: u.email, role: u.role,
          suspended: u.suspended, createdAt: new Date(u.createdAt).toISOString(),
          transactionCount: countByUser.get(u.id) ?? 0,
        })),
        registrationOpen: config.registrationOpen,
        maxUsers: config.maxUsers,
      };
    },
  ),

  adminUpdateRegistration: defineAction(
    z.object({
      token: tokenField,
      registrationOpen: z.boolean(),
      maxUsers: z.number().int().min(1, "O limite precisa ser pelo menos 1.").max(1000),
    }),
    async (args) => {
      await requireAdmin(args.token);
      const total = await countUsers();
      if (args.maxUsers < total) {
        throw new Error(`Já existem ${total} contas; o limite não pode ser menor que isso.`);
      }
      await setSetting("registration_open", args.registrationOpen ? "1" : "0");
      await setSetting("max_users", String(args.maxUsers));
      return { ok: true };
    },
  ),

  adminSetUserRole: defineAction(
    z.object({ token: tokenField, userId: z.number().int().positive(), role: roleEnum }),
    async (args) => {
      const admin = await requireAdmin(args.token);
      const target = await queryOne("SELECT * FROM users WHERE id = ?", [args.userId], toUserRow);
      if (!target) throw new Error("Usuário não encontrado.");
      if (args.role === "user" && target.role === "admin") {
        if (target.id === admin.id) throw new Error("Você não pode rebaixar a própria conta.");
        const admins = await count("SELECT count(*) AS n FROM users WHERE role = 'admin'");
        if (admins <= 1) throw new Error("Precisa existir pelo menos um administrador.");
      }
      await exec("UPDATE users SET role = ? WHERE id = ?", [args.role, args.userId]);
      return { ok: true };
    },
  ),

  adminSetUserSuspended: defineAction(
    z.object({ token: tokenField, userId: z.number().int().positive(), suspended: z.boolean() }),
    async (args) => {
      const admin = await requireAdmin(args.token);
      if (args.userId === admin.id) throw new Error("Você não pode suspender a própria conta.");
      const target = await queryOne("SELECT * FROM users WHERE id = ?", [args.userId], toUserRow);
      if (!target) throw new Error("Usuário não encontrado.");
      await exec(
        "UPDATE users SET suspended = ? WHERE id = ?",
        [args.suspended ? 1 : 0, args.userId],
      );
      if (args.suspended) {
        await exec("DELETE FROM sessions WHERE user_id = ?", [args.userId]);
      }
      return { ok: true };
    },
  ),

  /* ---------- Finanças ----------
     Leitura pública: sem token (ou com token inválido/expirado), devolve
     os dados do administrador em modo somente leitura. Com sessão
     válida, devolve os dados da própria conta. Nenhum dado de outra
     conta, e-mail, hash de senha ou token sai daqui. */

  getDashboard: defineAction(
    z.object({ token: z.string().max(200).optional(), month: z.string().regex(monthRe) }),
    async (args) => {
      const sessionUser = await userFromToken(args.token);
      const user = sessionUser ?? (await publicOwner());
      if (!user) {
        throw new Error("O painel ainda não foi configurado. Crie a conta do administrador para começar.");
      }
      const readOnly = !sessionUser;
      // ensureDefaults grava no banco: só na leitura autenticada do dono.
      if (!readOnly) await ensureDefaults(user.id);
      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ? ORDER BY sort ASC, id ASC",
        [user.id], toCatRow,
      );
      const catById = new Map(cats.map((c) => [c.id, c]));
      const budgetRows = await query(
        "SELECT category_id, amount_cents FROM budgets", [],
        (r) => ({ categoryId: num(r.category_id), amountCents: num(r.amount_cents) }),
      );
      const budgetByCat = new Map(
        budgetRows.filter((b) => catById.has(b.categoryId)).map((b) => [b.categoryId, b.amountCents]),
      );

      const { start, end } = monthRange(args.month);
      const prevMonth = shiftMonth(args.month, -1);
      const prevRange = monthRange(prevMonth);
      const [year = 1970] = args.month.split("-").map(Number);
      const yearStart = `${year}-01-01`;
      const yearEnd = `${year}-12-31`;
      const evoStart = monthRange(shiftMonth(args.month, -5)).start;
      const rangeStart = [prevRange.start, evoStart, yearStart].sort()[0] ?? start;
      const rangeEnd = [end, yearEnd].sort().at(-1) ?? end;

      const allRows = await query(
        `SELECT * FROM transactions
         WHERE user_id = ? AND date >= ? AND date <= ?
         ORDER BY date DESC, id DESC`,
        [user.id, rangeStart, rangeEnd], toTxRow,
      );

      const rows = allRows.filter((r) => r.date >= start && r.date <= end);
      const summary = { ...summarize(rows), count: rows.length };
      const previous = {
        month: prevMonth,
        ...summarize(allRows.filter((r) => r.date >= prevRange.start && r.date <= prevRange.end)),
      };

      let aReceber = 0, aPagar = 0, pendingCount = 0;
      const totals = new Map<number, { totalCents: number; paidCents: number; count: number }>();
      for (const r of rows) {
        if (r.status === "pendente") {
          pendingCount += 1;
          if (r.type === "receita") aReceber += r.amountCents; else aPagar += r.amountCents;
        }
        const t = totals.get(r.categoryId) ?? { totalCents: 0, paidCents: 0, count: 0 };
        t.totalCents += r.amountCents;
        if (r.status === "pago") t.paidCents += r.amountCents;
        t.count += 1;
        totals.set(r.categoryId, t);
      }

      const upcomingRows = await query(
        `SELECT * FROM transactions
         WHERE user_id = ? AND status = 'pendente'
         ORDER BY date ASC, id ASC LIMIT 60`,
        [user.id], toTxRow,
      );

      const evolution = Array.from({ length: 6 }, (_, i) => {
        const month = shiftMonth(args.month, i - 5);
        return { month, ...summarize(allRows.filter((r) => r.date.startsWith(month))) };
      });
      const yearMonths = Array.from({ length: 12 }, (_, i) => {
        const month = `${year}-${String(i + 1).padStart(2, "0")}`;
        return { month, ...summarize(allRows.filter((r) => r.date.startsWith(month))) };
      });

      const totalCount = await count(
        "SELECT count(*) AS n FROM transactions WHERE user_id = ?", [user.id],
      );
      // Saldo acumulado de todos os meses (só realizados/pagos).
      const balanceRows = await query(
        `SELECT type, COALESCE(SUM(amount_cents), 0) AS total FROM transactions
         WHERE user_id = ? AND status = 'pago' GROUP BY type`,
        [user.id],
        (r) => ({ type: String(r.type), total: num(r.total) }),
      );
      const totalReceitas = balanceRows.find((r) => r.type === "receita")?.total ?? 0;
      const totalDespesas = balanceRows.find((r) => r.type === "despesa")?.total ?? 0;
      const totalBalance = {
        receitas: totalReceitas, despesas: totalDespesas,
        saldo: totalReceitas - totalDespesas,
      };

      /* ----- Resumo do mês, fatura, patrimônio, alertas e sugestões ----- */
      const todayKey = saoPauloDateKey(Date.now());
      const prevRows = allRows.filter(
        (r) => r.date >= prevRange.start && r.date <= prevRange.end,
      );
      const catTotalsOf = (list: TxRow[]) => {
        const map = new Map<number, number>();
        for (const r of list) map.set(r.categoryId, (map.get(r.categoryId) ?? 0) + r.amountCents);
        return map;
      };
      const prevCatTotals = catTotalsOf(prevRows);
      const biggestExpenseRow = rows
        .filter((r) => r.type === "despesa")
        .sort((a, b) => b.amountCents - a.amountCents)[0];
      let topGrowth: {
        categoryId: number; name: string; color: string;
        currentCents: number; previousCents: number;
        deltaCents: number; deltaPct: number | null;
      } | null = null;
      for (const [categoryId, t] of totals) {
        const cat = catById.get(categoryId);
        if (!cat || cat.type !== "despesa") continue;
        const prev = prevCatTotals.get(categoryId) ?? 0;
        const delta = t.totalCents - prev;
        if (delta <= 0) continue;
        if (!topGrowth || delta > topGrowth.deltaCents) {
          topGrowth = {
            categoryId, name: cat.name, color: cat.color,
            currentCents: t.totalCents, previousCents: prev, deltaCents: delta,
            deltaPct: prev > 0 ? Math.round((delta / prev) * 100) : null,
          };
        }
      }
      const investimentosIds = new Set(
        cats.filter((c) => isInvestimentos(c)).map((c) => c.id),
      );
      let aporteCents = 0, resgateCents = 0;
      for (const r of rows) {
        if (r.status !== "pago" || !investimentosIds.has(r.categoryId)) continue;
        if (r.type === "despesa") aporteCents += r.amountCents;
        else resgateCents += r.amountCents;
      }
      const monthSummary = {
        receitas: summary.receitas, despesas: summary.despesas, saldo: summary.saldo,
        biggestExpense: biggestExpenseRow ? {
          description: biggestExpenseRow.description
            || catById.get(biggestExpenseRow.categoryId)?.name || "Despesa",
          categoryName: catById.get(biggestExpenseRow.categoryId)?.name ?? "Sem categoria",
          amountCents: biggestExpenseRow.amountCents, date: biggestExpenseRow.date,
        } : null,
        topGrowthCategory: topGrowth,
        aporteCents, resgateCents,
        investedCents: aporteCents - resgateCents,
      };

      // Faturas dos cartões: ciclo atual (aberto) e anterior (fechado)
      // de cada cartão; a a pagar é a do próximo vencimento (ver
      // cardCycle). Lançamento no crédito vai para o
      // cartão cujo texto de identificação aparece no rótulo dele;
      // cartão sem texto pega os que nenhum outro identificou.
      const cardRows = await ownCards(user.id);
      const cardCycles = cardRows.map((card) => ({
        card, cycle: cardCycle(card.closingDay, card.dueDay, todayKey, card.closingDayNextInvoice),
      }));
      type CreditRow = { date: string; amountCents: number; cardLabel: string | null };
      let creditRows: CreditRow[] = [];
      if (cardCycles.length > 0) {
        // Janela larga o bastante para os ciclos que fecham/vencem no
        // mês aberto (calendário) além do ciclo atual/anterior.
        const rangeStart = [
          ...cardCycles.map((c) => c.cycle.prevCycleStart),
          addDaysKey(start, -62),
        ].sort()[0] ?? todayKey;
        const rangeEnd = [
          ...cardCycles.map((c) => c.cycle.cycleEnd), end,
        ].sort().at(-1) ?? todayKey;
        creditRows = await query(
          `SELECT date, amount_cents, card_label FROM transactions
           WHERE user_id = ? AND type = 'despesa'
             AND payment_method = 'Cartão de Crédito'
             AND date >= ? AND date <= ?`,
          [user.id, rangeStart, rangeEnd],
          (r) => ({
            date: String(r.date), amountCents: num(r.amount_cents),
            cardLabel: r.card_label ? String(r.card_label) : null,
          }),
        );
      }
      const cardInvoices = cardCycles.map(({ card, cycle }) => {
        let cycleTotal = 0, cycleCount = 0, prevTotal = 0, prevCount = 0;
        for (const r of creditRows) {
          if (attributeCardId(cardRows, r.cardLabel) !== card.id) continue;
          if (r.date >= cycle.cycleStart && r.date <= cycle.cycleEnd) {
            cycleTotal += r.amountCents; cycleCount += 1;
          } else if (r.date >= cycle.prevCycleStart && r.date <= cycle.prevCycleEnd) {
            prevTotal += r.amountCents; prevCount += 1;
          }
        }
        // Fatura a pagar = a do próximo vencimento: a anterior fechada
        // só enquanto aguarda o vencimento; vencido o prazo dela, ela
        // é presumida paga e a a pagar é a atual aberta. Aproximado:
        // parcelas de faturas anteriores que não estão nos lançamentos
        // entram no valor a pagar (e no total devido, uma vez só). No
        // total devido, a anterior só conta enquanto aguarda pagamento.
        const payableTotalCents = cycle.payableClosed ? prevTotal : cycleTotal;
        const payableCount = cycle.payableClosed ? prevCount : cycleCount;
        const approxPayableCents = payableTotalCents + card.pendingPreviousCents;
        const approxOwedCents = (cycle.payableClosed ? prevTotal + cycleTotal : cycleTotal)
          + card.pendingPreviousCents;
        return {
          id: card.id, name: card.name, matchText: card.matchText,
          closingDay: card.closingDay, dueDay: card.dueDay,
          limitCents: card.limitCents,
          pendingPreviousCents: card.pendingPreviousCents,
          closingDayNextInvoice: card.closingDayNextInvoice,
          closingDate: cycle.closingDate,
          cycleStart: cycle.cycleStart, cycleEnd: cycle.cycleEnd,
          dueDate: cycle.dueDate, daysToClose: cycle.daysToClose,
          daysToDue: cycle.daysToDue,
          nearClosing: cycle.daysToClose <= 3,
          cycleTotalCents: cycleTotal, cycleCount,
          prevCycleStart: cycle.prevCycleStart, prevCycleEnd: cycle.prevCycleEnd,
          prevDueDate: cycle.prevDueDate, daysToPrevDue: cycle.daysToPrevDue,
          prevTotalCents: prevTotal, prevCount,
          payableClosed: cycle.payableClosed,
          payableCycleStart: cycle.payableCycleStart,
          payableCycleEnd: cycle.payableCycleEnd,
          payableDueDate: cycle.payableDueDate,
          daysToPayableDue: cycle.daysToPayableDue,
          payableTotalCents, payableCount,
          approxPayableCents,
          nearDue: cycle.daysToPayableDue >= 0 && cycle.daysToPayableDue <= 5,
          usagePct: card.limitCents
            ? Math.round((approxOwedCents / card.limitCents) * 100) : null,
        };
      });

      /* ----- Calendário financeiro do mês aberto -----
         Totais por dia (entrou/saiu realizados e pendentes) e os
         eventos de fatura que caem no mês: fechamento e vencimento
         de cada cartão, com o valor aproximado do ciclo. */
      type CalendarDay = {
        date: string; incomeCents: number; expenseCents: number;
        pendingIncomeCents: number; pendingExpenseCents: number; count: number;
      };
      const calendarDayMap = new Map<string, CalendarDay>();
      for (let d = start; d <= end; d = addDaysKey(d, 1)) {
        calendarDayMap.set(d, {
          date: d, incomeCents: 0, expenseCents: 0,
          pendingIncomeCents: 0, pendingExpenseCents: 0, count: 0,
        });
      }
      for (const r of rows) {
        const day = calendarDayMap.get(r.date);
        if (!day) continue;
        day.count += 1;
        if (r.type === "receita") {
          if (r.status === "pago") day.incomeCents += r.amountCents;
          else day.pendingIncomeCents += r.amountCents;
        } else if (r.status === "pago") day.expenseCents += r.amountCents;
        else day.pendingExpenseCents += r.amountCents;
      }
      type CalendarEvent = {
        date: string; kind: "fechamento" | "vencimento";
        cardId: number; cardName: string; amountCents: number;
      };
      const calendarEvents: CalendarEvent[] = [];
      const [calY = 1970, calM = 1] = args.month.split("-").map(Number);
      for (const card of cardRows) {
        // Ciclos que fecham no mês anterior, no aberto e no seguinte
        // cobrem todo fechamento/vencimento dentro do mês aberto.
        for (const offset of [-1, 0, 1]) {
          const total = calY * 12 + (calM - 1) + offset;
          const closeY = Math.floor(total / 12);
          const closeM = (total % 12) + 1;
          const closingDate = clampedDate(closeY, closeM, card.closingDay);
          const cycleEnd = addDaysKey(
            closingDate, card.closingDayNextInvoice ? -1 : 0,
          );
          const prevTotalM = total - 1;
          const cycleStart = addDaysKey(
            clampedDate(Math.floor(prevTotalM / 12), (prevTotalM % 12) + 1, card.closingDay),
            card.closingDayNextInvoice ? 0 : 1,
          );
          const dueDate = dueDateFor(card.closingDay, card.dueDay, closeY, closeM);
          let cycleTotal = 0;
          for (const r of creditRows) {
            if (attributeCardId(cardRows, r.cardLabel) !== card.id) continue;
            if (r.date >= cycleStart && r.date <= cycleEnd) cycleTotal += r.amountCents;
          }
          if (closingDate >= start && closingDate <= end) {
            calendarEvents.push({
              date: closingDate, kind: "fechamento", cardId: card.id,
              cardName: card.name, amountCents: cycleTotal,
            });
          }
          if (dueDate >= start && dueDate <= end) {
            calendarEvents.push({
              date: dueDate, kind: "vencimento", cardId: card.id,
              cardName: card.name,
              amountCents: cycleTotal + card.pendingPreviousCents,
            });
          }
        }
      }
      calendarEvents.sort((a, b) => a.date.localeCompare(b.date) || a.cardId - b.cardId);
      const calendar = {
        month: args.month,
        days: [...calendarDayMap.values()],
        events: calendarEvents,
      };

      // Caixinhas estimadas (patrimônio e alerta de vencimento).
      const caixinhaRows = await query(
        "SELECT * FROM caixinhas WHERE user_id = ? ORDER BY id ASC",
        [user.id], toCaixinhaRow,
      );
      const cdi = await fetchCdi();
      const caixinhasEstimated = caixinhaRows.reduce(
        (sum, r) => sum + projectCaixinha(r, cdi, todayKey).estimatedGrossCents, 0,
      );
      // Patrimônio contado uma vez só: o saldo acumulado do painel já
      // inclui o dinheiro investido (aporte é despesa no painel, mas o
      // saldo dele foi ajustado para bater com o banco); as caixinhas
      // mostram ONDE parte desse saldo está guardada. Somar saldo +
      // caixinhas duplicaria o mesmo dinheiro (ex.: saldo R$ 11.950,81
      // e caixinhas R$ 11.950,81 são o mesmo valor, não R$ 23.901,62).
      // Evolução: saldo acumulado do painel no fim de cada um dos
      // últimos 6 meses (até o mês aberto), sem somar caixinha.
      const monthlyRows = await query(
        `SELECT substr(date, 1, 7) AS month, type,
                COALESCE(SUM(amount_cents), 0) AS total
         FROM transactions
         WHERE user_id = ? AND status = 'pago'
         GROUP BY month, type ORDER BY month ASC`,
        [user.id],
        (r) => ({ month: String(r.month), type: String(r.type), total: num(r.total) }),
      );
      const netByMonth = new Map<string, number>();
      for (const r of monthlyRows) {
        netByMonth.set(r.month, (netByMonth.get(r.month) ?? 0)
          + (r.type === "receita" ? r.total : -r.total));
      }
      const patrimonyEvolution = Array.from({ length: 6 }, (_, i) => {
        const m = shiftMonth(args.month, i - 5);
        let cumulative = 0;
        for (const [mm, net] of netByMonth) if (mm <= m) cumulative += net;
        return {
          month: m,
          panelBalanceCents: cumulative,
          caixinhasCents: caixinhasEstimated,
          // Sem duplicar: o total do mês é o saldo acumulado dele.
          totalCents: cumulative,
        };
      });
      const patrimony = {
        panelBalanceCents: totalBalance.saldo,
        caixinhasCents: caixinhasEstimated,
        /** Parte do saldo fora das caixinhas (conta corrente etc.). */
        availableCents: totalBalance.saldo - caixinhasEstimated,
        /** Patrimônio = saldo do painel, contado uma vez só. */
        totalCents: totalBalance.saldo,
        evolution: patrimonyEvolution,
      };

      // Alertas: orçamento perto/estourado no mês aberto, vencimento de
      // RDB Planejado próximo e contas a pagar vencidas/vencendo.
      type AlertOut = {
        id: string; kind: string; severity: "info" | "warn" | "danger";
        title: string; detail: string;
        /** Valor aproximado do alerta (fatura); o cliente formata e
            respeita o olho de privacidade. */
        amountCents?: number;
      };
      const alerts: AlertOut[] = [];
      for (const cat of cats) {
        if (cat.type !== "despesa") continue;
        const budget = budgetByCat.get(cat.id);
        if (!budget) continue;
        const spent = totals.get(cat.id)?.totalCents ?? 0;
        const pct = Math.round((spent / budget) * 100);
        if (spent > budget) {
          alerts.push({
            id: `orcamento-estourado-${cat.id}-${args.month}`, kind: "orcamento",
            severity: "danger",
            title: `Orçamento de ${cat.name} estourado`,
            detail: `${pct}% da meta do mês já foi usado.`,
          });
        } else if (pct >= 80) {
          alerts.push({
            id: `orcamento-perto-${cat.id}-${args.month}`, kind: "orcamento",
            severity: "warn",
            title: `Orçamento de ${cat.name} perto do limite`,
            detail: `${pct}% da meta do mês já foi usado.`,
          });
        }
      }
      for (const cx of caixinhaRows) {
        if (!cx.maturityDate || cx.maturityDate.length !== 10) continue;
        const days = diffDaysKey(todayKey, cx.maturityDate);
        if (days < 0) {
          alerts.push({
            id: `rdb-vencido-${cx.id}-${cx.maturityDate}`, kind: "vencimento",
            severity: "danger",
            title: `Caixinha ${cx.name} venceu`,
            detail: `Venceu há ${-days} ${days === -1 ? "dia" : "dias"} — confira o resgate no banco.`,
          });
        } else if (days <= 90) {
          alerts.push({
            id: `rdb-vencendo-${cx.id}-${cx.maturityDate}`, kind: "vencimento",
            severity: days <= 30 ? "warn" : "info",
            title: `Caixinha ${cx.name} vence em breve`,
            detail: days === 0 ? "Vence hoje." : `Faltam ${days} ${days === 1 ? "dia" : "dias"} para o vencimento.`,
          });
        }
      }
      for (const t of upcomingRows) {
        if (t.type !== "despesa") continue;
        const days = diffDaysKey(todayKey, t.date);
        if (days < 0) {
          alerts.push({
            id: `pagar-vencida-${t.id}-${t.date}`, kind: "a-pagar",
            severity: "danger",
            title: `Conta vencida: ${t.description || catById.get(t.categoryId)?.name || "despesa"}`,
            detail: `Venceu há ${-days} ${days === -1 ? "dia" : "dias"}.`,
          });
        } else if (days <= 7) {
          alerts.push({
            id: `pagar-vencendo-${t.id}-${t.date}`, kind: "a-pagar",
            severity: "warn",
            title: `Conta a pagar: ${t.description || catById.get(t.categoryId)?.name || "despesa"}`,
            detail: days === 0 ? "Vence hoje." : `Vence em ${days} ${days === 1 ? "dia" : "dias"}.`,
          });
        }
      }
      for (const inv of cardInvoices) {
        // Sem alerta de fatura vencida: passado o vencimento, a fatura
        // anterior é presumida paga e a a pagar passa a ser a do
        // próximo vencimento (ver cardCycle).
        if (inv.approxPayableCents > 0 && inv.nearDue) {
          alerts.push({
            id: `fatura-vencendo-${inv.id}-${inv.payableDueDate}`, kind: "fatura",
            severity: "warn",
            title: `Fatura ${inv.name} perto do vencimento`,
            detail: inv.daysToPayableDue === 0
              ? "Vence hoje. Valor aproximado a pagar:"
              : `Vence em ${inv.daysToPayableDue} ${inv.daysToPayableDue === 1 ? "dia" : "dias"}. Valor aproximado a pagar:`,
            amountCents: inv.approxPayableCents,
          });
        }
        if (inv.nearClosing && inv.cycleTotalCents > 0) {
          alerts.push({
            id: `fatura-fechando-${inv.id}-${inv.cycleEnd}`, kind: "fatura",
            severity: "info",
            title: `Fatura ${inv.name} fechando`,
            detail: inv.daysToClose === 0
              ? "Fecha hoje. Valor aproximado do ciclo:"
              : `Fecha em ${inv.daysToClose} ${inv.daysToClose === 1 ? "dia" : "dias"}. Valor aproximado do ciclo:`,
            amountCents: inv.cycleTotalCents + inv.pendingPreviousCents,
          });
        }
      }

      // Sugestões por descrição conhecida: categoria e forma de pagamento
      // mais usados para cada descrição do histórico da conta.
      const suggestionRows = await query(
        `SELECT description, type, category_id, payment_method, card_label,
                count(*) AS n
         FROM transactions
         WHERE user_id = ? AND trim(description) <> ''
         GROUP BY lower(trim(description)), type, category_id,
                  payment_method, card_label
         ORDER BY n DESC LIMIT 400`,
        [user.id],
        (r) => ({
          description: String(r.description), type: String(r.type),
          categoryId: num(r.category_id),
          paymentMethod: (PAYMENT_METHODS as readonly string[])
            .includes(String(r.payment_method))
            ? (r.payment_method as PaymentMethod) : null,
          cardLabel: r.card_label ? String(r.card_label) : null,
          count: num(r.n),
        }),
      );
      const bestSuggestion = new Map<string, (typeof suggestionRows)[number]>();
      for (const r of suggestionRows) {
        const key = `${r.type}:${r.description.trim().toLowerCase()}`;
        if (!bestSuggestion.has(key)) bestSuggestion.set(key, r);
      }
      const descriptionSuggestions = [...bestSuggestion.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, 200);

      return {
        readOnly,
        ownerName: user.name,
        categories: cats.map((c) => ({
          id: c.id, type: c.type, name: c.name, color: c.color, isDefault: c.isDefault,
          budgetCents: budgetByCat.get(c.id) ?? null,
        })),
        transactions: rows.map((r) => toTx(r, catById)),
        summary,
        pending: { aReceber, aPagar, count: pendingCount },
        projection: {
          receitasProjetadas: summary.receitas + aReceber,
          despesasProjetadas: summary.despesas + aPagar,
          saldoProjetado: summary.saldo + aReceber - aPagar,
        },
        previous,
        upcoming: upcomingRows.map((r) => toTx(r, catById)),
        categoryTotals: [...totals.entries()]
          .map(([categoryId, t]) => {
            const c = catById.get(categoryId);
            return {
              categoryId, name: c?.name ?? "Sem categoria", color: c?.color ?? "#64748B",
              type: c?.type ?? ("despesa" as const), ...t,
              budgetCents: budgetByCat.get(categoryId) ?? null,
            };
          })
          .sort((a, b) => b.totalCents - a.totalCents),
        evolution,
        yearView: {
          year, months: yearMonths,
          receitas: yearMonths.reduce((s, m) => s + m.receitas, 0),
          despesas: yearMonths.reduce((s, m) => s + m.despesas, 0),
          saldo: yearMonths.reduce((s, m) => s + m.saldo, 0),
        },
        totalCount,
        totalBalance,
        monthSummary,
        cardInvoices,
        calendar,
        patrimony,
        alerts,
        descriptionSuggestions,
      };
    },
  ),

  /* Ano em revista: fechamento do ano escolhido (total ganho, gasto,
     investido, saldo, melhor/pior mês, categorias campeãs, maior
     despesa, médias mensais e o mês a mês). Leitura segue a
     visualização pública: sem login, mostra o ano do administrador. */
  getYearReview: defineAction(
    z.object({
      token: z.string().max(200).optional(),
      year: z.number().int().min(1970, "Ano inválido.").max(2100, "Ano inválido."),
    }),
    async (args) => {
      const sessionUser = await userFromToken(args.token);
      const user = sessionUser ?? (await publicOwner());
      if (!user) {
        throw new Error("O painel ainda não foi configurado. Crie a conta do administrador para começar.");
      }
      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ? ORDER BY sort ASC, id ASC",
        [user.id], toCatRow,
      );
      const catById = new Map(cats.map((c) => [c.id, c]));
      const investimentosIds = new Set(
        cats.filter((c) => isInvestimentos(c)).map((c) => c.id),
      );
      const yearRows = await query(
        `SELECT * FROM transactions
         WHERE user_id = ? AND date >= ? AND date <= ?
         ORDER BY date ASC, id ASC`,
        [user.id, `${args.year}-01-01`, `${args.year}-12-31`], toTxRow,
      );
      const yearList = await query(
        `SELECT DISTINCT substr(date, 1, 4) AS y FROM transactions
         WHERE user_id = ? ORDER BY y DESC`,
        [user.id],
        (r) => num(r.y),
      );
      const availableYears = [...new Set([args.year, ...yearList])]
        .filter((y) => y >= 1970 && y <= 2100)
        .sort((a, b) => b - a);

      const investedOf = (rows: TxRow[]) => {
        let aporte = 0, resgate = 0;
        for (const r of rows) {
          if (r.status !== "pago" || !investimentosIds.has(r.categoryId)) continue;
          if (r.type === "despesa") aporte += r.amountCents;
          else resgate += r.amountCents;
        }
        return { aporteCents: aporte, resgateCents: resgate, investedCents: aporte - resgate };
      };
      const months = Array.from({ length: 12 }, (_, i) => {
        const month = `${args.year}-${String(i + 1).padStart(2, "0")}`;
        const rows = yearRows.filter((r) => r.date.startsWith(month));
        return { month, ...summarize(rows), ...investedOf(rows), count: rows.length };
      });
      const totals = {
        ...summarize(yearRows),
        ...investedOf(yearRows),
        count: yearRows.length,
        pendingReceitas: yearRows
          .filter((r) => r.status === "pendente" && r.type === "receita")
          .reduce((s, r) => s + r.amountCents, 0),
        pendingDespesas: yearRows
          .filter((r) => r.status === "pendente" && r.type === "despesa")
          .reduce((s, r) => s + r.amountCents, 0),
      };
      const activeMonths = months.filter((m) => m.count > 0);
      const bestMonth = activeMonths.length
        ? [...activeMonths].sort((a, b) => b.saldo - a.saldo)[0] ?? null : null;
      const worstMonth = activeMonths.length
        ? [...activeMonths].sort((a, b) => a.saldo - b.saldo)[0] ?? null : null;
      const avg = (v: number) =>
        activeMonths.length ? Math.round(v / activeMonths.length) : 0;

      const categoryRanking = (type: "receita" | "despesa") => {
        const byCat = new Map<number, { totalCents: number; count: number }>();
        for (const r of yearRows) {
          if (r.type !== type || r.status !== "pago") continue;
          const t = byCat.get(r.categoryId) ?? { totalCents: 0, count: 0 };
          t.totalCents += r.amountCents;
          t.count += 1;
          byCat.set(r.categoryId, t);
        }
        const grand = type === "receita" ? totals.receitas : totals.despesas;
        return [...byCat.entries()]
          .map(([categoryId, t]) => ({
            categoryId,
            name: catById.get(categoryId)?.name ?? "Sem categoria",
            color: catById.get(categoryId)?.color ?? "#64748B",
            totalCents: t.totalCents, count: t.count,
            sharePct: grand > 0 ? Math.round((t.totalCents / grand) * 100) : 0,
          }))
          .sort((a, b) => b.totalCents - a.totalCents);
      };
      const topExpenseCategories = categoryRanking("despesa");
      const topIncomeCategories = categoryRanking("receita");
      const biggest = yearRows
        .filter((r) => r.type === "despesa")
        .sort((a, b) => b.amountCents - a.amountCents)[0];

      return {
        readOnly: !sessionUser,
        ownerName: user.name,
        year: args.year,
        availableYears,
        totals,
        months,
        activeMonths: activeMonths.length,
        bestMonth: bestMonth
          ? { month: bestMonth.month, saldo: bestMonth.saldo } : null,
        worstMonth: worstMonth
          ? { month: worstMonth.month, saldo: worstMonth.saldo } : null,
        championExpenseCategory: topExpenseCategories[0] ?? null,
        championIncomeCategory: topIncomeCategories[0] ?? null,
        topExpenseCategories: topExpenseCategories.slice(0, 8),
        topIncomeCategories: topIncomeCategories.slice(0, 8),
        biggestExpense: biggest ? {
          description: biggest.description
            || catById.get(biggest.categoryId)?.name || "Despesa",
          categoryName: catById.get(biggest.categoryId)?.name ?? "Sem categoria",
          amountCents: biggest.amountCents, date: biggest.date,
          status: biggest.status,
        } : null,
        averages: {
          receitas: avg(totals.receitas),
          despesas: avg(totals.despesas),
          saldo: avg(totals.saldo),
          investedCents: avg(totals.investedCents),
        },
      };
    },
  ),

  addTransaction: defineAction(
    z.object({
      token: tokenField,
      type: typeEnum,
      amountCents: z.number().int().positive("Informe um valor maior que zero."),
      date: z.string().regex(dateRe, "Data inválida."),
      categoryId: z.number().int().positive(),
      description: z.string().trim().max(140).default(""),
      recurring: z.boolean().default(false),
      status: statusEnum.default("pago"),
      installments: z.number().int().min(1).max(48).default(1),
      paymentMethod: paymentMethodEnum.nullable().optional(),
      cardLabel: z.string().trim().max(60).nullable().optional(),
      caixinhaId: z.number().int().positive().nullable().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await ensureDefaults(user.id);
      const cat = await ownCategory(user.id, args.categoryId);
      if (!cat || cat.type !== args.type) throw new Error("Categoria inválida para este tipo de lançamento.");
      const caixinhaId = await validateCaixinhaLink(user.id, cat, args.caixinhaId ?? null);

      const parcelado = args.installments > 1;
      const seriesId = args.recurring || parcelado
        ? `s-${Date.now()}-${Math.random().toString(36).slice(2, 9)}` : null;
      const now = Date.now();

      type NewTx = {
        amountCents: number; date: string; recurring: boolean;
        status: "pago" | "pendente";
        installmentCurrent: number | null; installmentTotal: number | null;
      };
      let values: NewTx[];
      if (parcelado) {
        const base = Math.floor(args.amountCents / args.installments);
        const remainder = args.amountCents - base * args.installments;
        values = Array.from({ length: args.installments }, (_, i) => ({
          amountCents: base + (i < remainder ? 1 : 0),
          date: addMonthsToDate(args.date, i),
          recurring: false,
          status: i === 0 ? args.status : ("pendente" as const),
          installmentCurrent: i + 1, installmentTotal: args.installments,
        }));
      } else {
        const occurrences = args.recurring ? 12 : 1;
        values = Array.from({ length: occurrences }, (_, i) => ({
          amountCents: args.amountCents,
          date: addMonthsToDate(args.date, i),
          recurring: args.recurring,
          status: i === 0 ? args.status : ("pendente" as const),
          installmentCurrent: null, installmentTotal: null,
        }));
      }

      // Parcelas e recorrências herdam a mesma forma de pagamento e o
      // vínculo com a caixinha; só as ocorrências já pagas (a primeira)
      // ajustam o saldo dela agora — as pendentes ajustam ao baixar.
      const payment = normalizePayment(args.paymentMethod, args.cardLabel);
      const deltas = new Map<number, number>();
      for (const v of values) {
        addEffect(deltas, caixinhaEffectOf({
          type: args.type, amountCents: v.amountCents, status: v.status, caixinhaId,
        }), 1);
      }
      const caixinhaPlan = await planCaixinhaDeltas(user.id, deltas, true);
      let firstId = 0;
      for (const v of values) {
        const row = await queryOne(
          `INSERT INTO transactions
             (user_id, type, amount_cents, date, category_id, description, recurring,
              series_id, status, installment_current, installment_total,
              payment_method, card_label, caixinha_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          [user.id, args.type, v.amountCents, v.date, args.categoryId, args.description,
            v.recurring ? 1 : 0, seriesId, v.status,
            v.installmentCurrent, v.installmentTotal,
            payment.paymentMethod, payment.cardLabel, caixinhaId, now, now],
          (r) => num(r.id),
        );
        if (!firstId) firstId = row ?? 0;
      }
      await commitCaixinhaPlan(user.id, caixinhaPlan);
      return { id: firstId, created: values.length };
    },
  ),

  updateTransaction: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive(),
      type: typeEnum,
      amountCents: z.number().int().positive("Informe um valor maior que zero."),
      date: z.string().regex(dateRe, "Data inválida."),
      categoryId: z.number().int().positive(),
      description: z.string().trim().max(140).default(""),
      recurring: z.boolean().default(false),
      status: statusEnum.default("pago"),
      paymentMethod: paymentMethodEnum.nullable().optional(),
      cardLabel: z.string().trim().max(60).nullable().optional(),
      caixinhaId: z.number().int().positive().nullable().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const tx = await ownTransaction(user.id, args.id);
      if (!tx) throw new Error("Lançamento não encontrado.");
      const cat = await ownCategory(user.id, args.categoryId);
      if (!cat || cat.type !== args.type) throw new Error("Categoria inválida para este tipo de lançamento.");
      const payment = normalizePayment(args.paymentMethod, args.cardLabel);
      // Sem caixinhaId no pedido, mantém o vínculo atual se a categoria
      // continuar Investimentos; mudando de categoria, desvincula.
      // null explícito desvincula. Nos dois casos o efeito antigo é
      // desfeito e o novo aplicado (diferença de valor/tipo/status).
      const requested = args.caixinhaId === undefined
        ? (isInvestimentos(cat) ? tx.caixinhaId : null)
        : args.caixinhaId;
      const caixinhaId = await validateCaixinhaLink(user.id, cat, requested);
      const deltas = new Map<number, number>();
      addEffect(deltas, caixinhaEffectOf(tx), -1);
      addEffect(deltas, caixinhaEffectOf({
        type: args.type, amountCents: args.amountCents,
        status: args.status, caixinhaId,
      }), 1);
      const caixinhaPlan = await planCaixinhaDeltas(user.id, deltas, true);
      await exec(
        `UPDATE transactions
         SET type = ?, amount_cents = ?, date = ?, category_id = ?, description = ?,
             recurring = ?, status = ?, payment_method = ?, card_label = ?,
             caixinha_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [args.type, args.amountCents, args.date, args.categoryId, args.description,
          args.recurring ? 1 : 0, args.status, payment.paymentMethod, payment.cardLabel,
          caixinhaId, Date.now(), args.id, user.id],
      );
      await commitCaixinhaPlan(user.id, caixinhaPlan);
      return { ok: true };
    },
  ),

  setTransactionStatus: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive(), status: statusEnum }),
    async (args) => {
      const user = await requireUser(args.token);
      const tx = await ownTransaction(user.id, args.id);
      if (!tx) throw new Error("Lançamento não encontrado.");
      // Baixar um aporte/resgate pendente ajusta a caixinha; voltar
      // para pendente desfaz o ajuste.
      const deltas = new Map<number, number>();
      addEffect(deltas, caixinhaEffectOf(tx), -1);
      addEffect(deltas, caixinhaEffectOf({ ...tx, status: args.status }), 1);
      const caixinhaPlan = await planCaixinhaDeltas(user.id, deltas, true);
      await exec(
        `UPDATE transactions SET status = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [args.status, Date.now(), args.id, user.id],
      );
      await commitCaixinhaPlan(user.id, caixinhaPlan);
      return { ok: true };
    },
  ),

  deleteTransaction: defineAction(
    z.object({
      token: tokenField, id: z.number().int().positive(),
      mode: z.enum(["um", "futuros"]).default("um"),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const tx = await ownTransaction(user.id, args.id);
      if (!tx) throw new Error("Lançamento não encontrado.");
      const targets = args.mode === "futuros" && tx.seriesId
        ? await query(
            `SELECT * FROM transactions
             WHERE user_id = ? AND series_id = ? AND date >= ?`,
            [user.id, tx.seriesId, tx.date], toTxRow,
          )
        : [tx];
      // Excluir desfaz o ajuste na caixinha (piso zero, nunca trava).
      const deltas = new Map<number, number>();
      for (const t of targets) addEffect(deltas, caixinhaEffectOf(t), -1);
      const caixinhaPlan = await planCaixinhaDeltas(user.id, deltas, false);
      const placeholders = targets.map(() => "?").join(", ");
      const rows = await query(
        `DELETE FROM transactions
         WHERE user_id = ? AND id IN (${placeholders}) RETURNING id`,
        [user.id, ...targets.map((t) => t.id)],
        (r) => num(r.id),
      );
      await commitCaixinhaPlan(user.id, caixinhaPlan);
      return { deleted: rows.length };
    },
  ),

  /* Exclusão em massa (exige login): lista candidatos por filtros em
     todos os meses para a interface mostrar a prévia com caixas de
     seleção, e exclui pelos IDs escolhidos. Só alcança lançamentos da
     própria conta; a visualização pública não tem acesso a nenhuma
     das duas ações. */
  listBulkDeleteCandidates: defineAction(
    z.object({
      token: tokenField,
      categoryId: z.number().int().positive().nullable().optional(),
      type: z.enum(["todos", "receita", "despesa"]).default("todos"),
      descriptionContains: z.string().trim().max(140).default(""),
      startMonth: z.string().regex(monthRe, "Mês inicial inválido.").nullable().optional(),
      endMonth: z.string().regex(monthRe, "Mês final inválido.").nullable().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      if (args.startMonth && args.endMonth && args.startMonth > args.endMonth) {
        throw new Error("O mês inicial não pode ser depois do mês final.");
      }
      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ?", [user.id], toCatRow,
      );
      const catById = new Map(cats.map((c) => [c.id, c]));
      const conditions = ["user_id = ?"];
      const params: (string | number | null)[] = [user.id];
      if (args.categoryId) {
        conditions.push("category_id = ?");
        params.push(args.categoryId);
      }
      if (args.type !== "todos") {
        conditions.push("type = ?");
        params.push(args.type);
      }
      if (args.startMonth) {
        conditions.push("date >= ?");
        params.push(monthRange(args.startMonth).start);
      }
      if (args.endMonth) {
        conditions.push("date <= ?");
        params.push(monthRange(args.endMonth).end);
      }
      const rows = await query(
        `SELECT * FROM transactions WHERE ${conditions.join(" AND ")}
         ORDER BY date ASC, id ASC`,
        params, toTxRow,
      );
      // "Contém" filtrado aqui para respeitar acentos e maiúsculas.
      const needle = args.descriptionContains.trim().toLowerCase();
      const matched = needle
        ? rows.filter((r) => r.description.toLowerCase().includes(needle))
        : rows;
      const LIMIT = 1000;
      return {
        rows: matched.slice(0, LIMIT).map((r) => toTx(r, catById)),
        totalMatched: matched.length,
        truncated: matched.length > LIMIT,
      };
    },
  ),

  deleteTransactionsBulk: defineAction(
    z.object({
      token: tokenField,
      ids: z.array(z.number().int().positive())
        .min(1, "Selecione pelo menos um lançamento para excluir.")
        .max(1000, "Exclua no máximo 1.000 lançamentos por vez."),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const ids = [...new Set(args.ids)];
      const placeholders = ids.map(() => "?").join(", ");
      // Excluir em massa também desfaz os ajustes nas caixinhas
      // vinculadas (piso zero, nunca trava a exclusão).
      const targets = await query(
        `SELECT * FROM transactions
         WHERE user_id = ? AND id IN (${placeholders})`,
        [user.id, ...ids], toTxRow,
      );
      const deltas = new Map<number, number>();
      for (const t of targets) addEffect(deltas, caixinhaEffectOf(t), -1);
      const caixinhaPlan = await planCaixinhaDeltas(user.id, deltas, false);
      const rows = await query(
        `DELETE FROM transactions
         WHERE user_id = ? AND id IN (${placeholders}) RETURNING id`,
        [user.id, ...ids],
        (r) => num(r.id),
      );
      await commitCaixinhaPlan(user.id, caixinhaPlan);
      return { deleted: rows.length };
    },
  ),

  setBudget: defineAction(
    z.object({
      token: tokenField,
      categoryId: z.number().int().positive(),
      amountCents: z.number().int().positive("Informe um valor maior que zero.").nullable(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const cat = await ownCategory(user.id, args.categoryId);
      if (!cat) throw new Error("Categoria não encontrada.");
      if (cat.type !== "despesa") throw new Error("Orçamento vale para categorias de despesa.");
      if (args.amountCents === null) {
        await exec("DELETE FROM budgets WHERE category_id = ?", [args.categoryId]);
      } else {
        const now = Date.now();
        await exec(
          `INSERT INTO budgets (category_id, amount_cents, created_at, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(category_id) DO UPDATE SET amount_cents = excluded.amount_cents,
             updated_at = excluded.updated_at`,
          [args.categoryId, args.amountCents, now, now],
        );
      }
      return { ok: true };
    },
  ),

  addCategory: defineAction(
    z.object({
      token: tokenField,
      type: typeEnum,
      name: z.string().trim().min(1, "Dê um nome à categoria.").max(40),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#64748B"),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await ensureDefaults(user.id);
      const siblings = await query(
        "SELECT * FROM categories WHERE user_id = ? AND type = ?",
        [user.id, args.type], toCatRow,
      );
      if (siblings.some((c) => c.name.trim().toLowerCase() === args.name.trim().toLowerCase())) {
        throw new Error("Já existe uma categoria com esse nome.");
      }
      const inserted = await queryOne(
        `INSERT INTO categories (user_id, type, name, color, is_default, sort, created_at)
         VALUES (?, ?, ?, ?, 0, ?, ?) RETURNING id`,
        [user.id, args.type, args.name.trim(), args.color, 100 + siblings.length, Date.now()],
        (r) => num(r.id),
      );
      return { id: inserted ?? 0 };
    },
  ),

  deleteCategory: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const cat = await ownCategory(user.id, args.id);
      if (!cat) throw new Error("Categoria não encontrada.");
      if (cat.isDefault) throw new Error("Categorias padrão não podem ser excluídas.");
      const used = await count(
        "SELECT count(*) AS n FROM transactions WHERE category_id = ?", [args.id],
      );
      if (used > 0) throw new Error("Esta categoria tem lançamentos. Mova ou exclua os lançamentos antes.");
      await exec("DELETE FROM budgets WHERE category_id = ?", [args.id]);
      await exec(
        "DELETE FROM categories WHERE id = ? AND user_id = ?", [args.id, user.id],
      );
      return { ok: true };
    },
  ),

  exportTransactions: defineAction(
    z.object({
      token: tokenField, period: z.enum(["mes", "tudo"]),
      month: z.string().regex(monthRe),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await ensureDefaults(user.id);
      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ?", [user.id], toCatRow,
      );
      const catById = new Map(cats.map((c) => [c.id, c]));
      const { start, end } = monthRange(args.month);
      const rows = args.period === "mes"
        ? await query(
            `SELECT * FROM transactions
             WHERE user_id = ? AND date >= ? AND date <= ?
             ORDER BY date ASC, id ASC`,
            [user.id, start, end], toTxRow,
          )
        : await query(
            `SELECT * FROM transactions WHERE user_id = ?
             ORDER BY date ASC, id ASC`,
            [user.id], toTxRow,
          );
      return {
        rows: rows.map((r) => ({
          date: r.date, type: r.type,
          categoryName: catById.get(r.categoryId)?.name ?? "Sem categoria",
          description: r.description, amountCents: r.amountCents, recurring: r.recurring,
          status: r.status, installmentCurrent: r.installmentCurrent,
          installmentTotal: r.installmentTotal,
          paymentMethod: r.paymentMethod, cardLabel: r.cardLabel,
        })),
      };
    },
  ),

  /* Importação em massa (arquivo JSON escolhido na interface).
     Cada lançamento entra como avulso e pago, sem recorrência nem
     parcelas. Categorias que faltam são criadas para a conta.
     Proteção contra duplicidade por contagem: para cada chave
     (data + descrição + valor), o total final é o maior entre o que
     já existe e o que vem no arquivo — importar o mesmo arquivo de
     novo não cria nada, mas repetições legítimas do arquivo (mesmo
     dia, mesma descrição, mesmo valor) entram todas na 1ª vez. A
     importação nunca cria vínculo com caixinha (o arquivo não traz esse
     dado) e, ao atualizar um lançamento já vinculado, mantém vínculo e
     ajuste de saldo como estão — mesmo se a categoria mudar no arquivo. */
  importTransactions: defineAction(
    z.object({
      token: tokenField,
      entries: z.array(z.object({
        date: z.string().regex(dateRe, "Data inválida em um lançamento do arquivo.")
          .refine(isValidDateString, "Data inválida em um lançamento do arquivo."),
        type: typeEnum,
        category: z.string().trim().min(1, "Categoria vazia em um lançamento do arquivo.").max(60),
        description: z.string().trim().max(200).default(""),
        amountCents: z.number().int().positive("Valor inválido em um lançamento do arquivo."),
        paymentMethod: paymentMethodEnum.nullable().optional(),
        cardLabel: z.string().trim().max(60).nullable().optional(),
      })).min(1, "O arquivo não tem lançamentos para importar.")
        .max(5000, "O arquivo tem lançamentos demais (máximo de 5.000 por importação)."),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await ensureDefaults(user.id);

      // Reimportação atualiza: lançamento do arquivo que casa com um já
      // existente (mesma data + descrição + valor + tipo) atualiza
      // categoria, forma de pagamento e cartão do existente em vez de
      // duplicar; idêntico é pulado. Cópias além das existentes entram
      // como novos (repetições legítimas preservadas).
      const keyOf = (type: string, date: string, description: string, amountCents: number) =>
        `${type}\n${date}\n${amountCents}\n${description}`;
      const existingRows = await query(
        `SELECT id, type, date, description, amount_cents, category_id,
                payment_method, card_label
           FROM transactions WHERE user_id = ? ORDER BY id`,
        [user.id],
        (r) => ({
          id: num(r.id), type: String(r.type), date: String(r.date),
          description: String(r.description ?? ""),
          amountCents: num(r.amount_cents), categoryId: num(r.category_id),
          paymentMethod: (r.payment_method as string | null) ?? null,
          cardLabel: (r.card_label as string | null) ?? null,
        }),
      );
      const existingByKey = new Map<string, typeof existingRows>();
      for (const r of existingRows) {
        const k = keyOf(r.type, r.date, r.description, r.amountCents);
        const list = existingByKey.get(k) ?? [];
        list.push(r);
        existingByKey.set(k, list);
      }
      const seenInFile = new Map<string, number>();
      const matched: { entry: (typeof args.entries)[number]; existing: (typeof existingRows)[number] }[] = [];
      const toImport: typeof args.entries = [];
      for (const e of args.entries) {
        const k = keyOf(e.type, e.date, e.description, e.amountCents);
        const seen = seenInFile.get(k) ?? 0;
        seenInFile.set(k, seen + 1);
        const existing = (existingByKey.get(k) ?? [])[seen];
        if (existing) matched.push({ entry: e, existing });
        else toImport.push(e);
      }

      // Categorias: reaproveita as da conta (tipo + nome, sem diferenciar
      // maiúsculas) e cria as que faltam, depois das padrão. Vale para
      // novos e para atualizações (ex.: categoria nova do arquivo).
      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ?", [user.id], toCatRow,
      );
      const catByKey = new Map(
        cats.map((c) => [`${c.type}:${c.name.trim().toLowerCase()}`, c]),
      );
      const countByType = {
        receita: cats.filter((c) => c.type === "receita").length,
        despesa: cats.filter((c) => c.type === "despesa").length,
      };
      let categoriesCreated = 0;
      const now = Date.now();
      for (const e of args.entries) {
        const k = `${e.type}:${e.category.trim().toLowerCase()}`;
        if (catByKey.has(k)) continue;
        const color = IMPORT_CATEGORY_COLORS[
          categoriesCreated % IMPORT_CATEGORY_COLORS.length
        ] ?? "#64748B";
        const inserted = await queryOne(
          `INSERT INTO categories (user_id, type, name, color, is_default, sort, created_at)
           VALUES (?, ?, ?, ?, 0, ?, ?) RETURNING *`,
          [user.id, e.type, e.category.trim(), color, 100 + countByType[e.type], now],
          toCatRow,
        );
        if (!inserted) throw new Error("Não foi possível criar uma categoria da importação.");
        catByKey.set(k, inserted);
        countByType[e.type] += 1;
        categoriesCreated += 1;
      }

      // Atualiza os que casaram e mudaram; idênticos contam como pulados.
      let updated = 0;
      const updateStatements: { sql: string; args: (string | number | null)[] }[] = [];
      for (const { entry: e, existing } of matched) {
        const payment = normalizePayment(e.paymentMethod, e.cardLabel);
        const cat = catByKey.get(`${e.type}:${e.category.trim().toLowerCase()}`);
        const categoryId = cat?.id ?? existing.categoryId;
        if (
          categoryId === existing.categoryId &&
          payment.paymentMethod === existing.paymentMethod &&
          payment.cardLabel === existing.cardLabel
        ) continue;
        updateStatements.push({
          sql: `UPDATE transactions
                   SET category_id = ?, payment_method = ?, card_label = ?,
                       updated_at = ?
                 WHERE id = ? AND user_id = ?`,
          args: [categoryId, payment.paymentMethod, payment.cardLabel, now, existing.id, user.id],
        });
        updated += 1;
      }
      const skipped = matched.length - updated;

      const insertSql = `INSERT INTO transactions
        (user_id, type, amount_cents, date, category_id, description, recurring,
         series_id, status, installment_current, installment_total,
         payment_method, card_label, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, NULL, 'pago', NULL, NULL, ?, ?, ?, ?)`;
      const statements = [
        ...updateStatements,
        ...toImport.map((e) => {
          const payment = normalizePayment(e.paymentMethod, e.cardLabel);
          const cat = catByKey.get(`${e.type}:${e.category.trim().toLowerCase()}`);
          return {
            sql: insertSql,
            args: [
              user.id, e.type, e.amountCents, e.date, cat?.id ?? 0, e.description,
              payment.paymentMethod, payment.cardLabel, now, now,
            ] as (string | number | null)[],
          };
        }),
      ];
      // Em lotes, para não mandar uma requisição por lançamento ao Turso.
      for (let i = 0; i < statements.length; i += 200) {
        await db().batch(statements.slice(i, i + 200), "write");
      }

      return { imported: toImport.length, updated, skipped, categoriesCreated };
    },
  ),

  /* ---------- Caixinhas ----------
     Valores lançados à mão (bruto e líquido, como aparecem no banco),
     com rendimento diário ESTIMADO pelo CDI desde a última atualização
     (ver projectCaixinha). Leitura segue a visualização pública: sem
     login, mostra as do administrador; criar, editar e excluir exigem
     sessão e só alcançam as caixinhas da própria conta. Os totais usam
     os valores estimados de hoje. Lançamento de Investimentos vinculado
     a uma caixinha ajusta o saldo dela (aporte soma, resgate subtrai). */

  listCaixinhas: defineAction(
    z.object({ token: z.string().max(200).optional() }),
    async (args) => {
      const sessionUser = await userFromToken(args.token);
      const user = sessionUser ?? (await publicOwner());
      if (!user) {
        throw new Error("O painel ainda não foi configurado. Crie a conta do administrador para começar.");
      }
      const rows = await query(
        "SELECT * FROM caixinhas WHERE user_id = ? ORDER BY id ASC",
        [user.id], toCaixinhaRow,
      );
      const cdi = await fetchCdi();
      const today = saoPauloDateKey(Date.now());
      // Ritmo de aportes: média mensal dos aportes vinculados pagos nos
      // últimos 6 meses (despesa de Investimentos com caixinha_id).
      const paceRows = await query(
        `SELECT caixinha_id, COALESCE(SUM(amount_cents), 0) AS total,
                count(*) AS n, MIN(date) AS first_date
         FROM transactions
         WHERE user_id = ? AND type = 'despesa' AND status = 'pago'
           AND caixinha_id IS NOT NULL AND date >= ?
         GROUP BY caixinha_id`,
        [user.id, addMonthsKey(today, -6)],
        (r) => ({
          caixinhaId: num(r.caixinha_id), total: num(r.total),
          n: num(r.n), firstDate: r.first_date ? String(r.first_date) : null,
        }),
      );
      const paceByCaixinha = new Map(paceRows.map((r) => [r.caixinhaId, r]));
      const caixinhas = rows.map((r) => {
        const p = projectCaixinha(r, cdi, today);
        const i = monthlyCdiRate(cdi, r.cdiPercent);
        // Projeção só com rendimento (sem aportes novos): 6/12/24 meses.
        const projection = {
          months6Cents: Math.round(p.estimatedGrossCents * Math.pow(1 + i, 6)),
          months12Cents: Math.round(p.estimatedGrossCents * Math.pow(1 + i, 12)),
          months24Cents: Math.round(p.estimatedGrossCents * Math.pow(1 + i, 24)),
        };
        // Plano da meta: aporte mensal para 12/24/36 meses contando o
        // rendimento, e data estimada mantendo o ritmo atual de aportes.
        let goalPlan: {
          monthlyAporte12Cents: number; monthlyAporte24Cents: number;
          monthlyAporte36Cents: number; paceMonthlyCents: number | null;
          estimatedMonths: number | null; estimatedGoalDate: string | null;
        } | null = null;
        if (r.goalCents !== null && r.goalCents > 0) {
          const pace = paceByCaixinha.get(r.id);
          const paceMonthlyCents = pace && pace.total > 0
            ? Math.round(pace.total / 6) : null;
          const estimatedMonths = paceMonthlyCents !== null
            ? monthsToGoal(p.estimatedGrossCents, r.goalCents, i, paceMonthlyCents)
            : null;
          goalPlan = {
            monthlyAporte12Cents: monthlyAporteNeeded(
              p.estimatedGrossCents, r.goalCents, i, 12),
            monthlyAporte24Cents: monthlyAporteNeeded(
              p.estimatedGrossCents, r.goalCents, i, 24),
            monthlyAporte36Cents: monthlyAporteNeeded(
              p.estimatedGrossCents, r.goalCents, i, 36),
            paceMonthlyCents,
            estimatedMonths,
            estimatedGoalDate: estimatedMonths !== null
              ? addMonthsKey(today, estimatedMonths) : null,
          };
        }
        return {
          id: r.id, name: r.name, kind: r.kind, cdiPercent: r.cdiPercent,
          // Valores informados pelo dono (base da projeção e do formulário).
          grossCents: r.grossCents, netCents: r.netCents,
          // Estimativa de hoje com o rendimento diário do CDI.
          estimatedGrossCents: p.estimatedGrossCents,
          estimatedNetCents: p.estimatedNetCents,
          estimatedDailyGainCents: p.estimatedDailyGainCents,
          businessDaysElapsed: p.businessDaysElapsed,
          baseDate: p.baseDate,
          goalCents: r.goalCents,
          maturityDate: r.maturityDate,
          updatedAt: new Date(r.updatedAt).toISOString(),
          projection,
          goalPlan,
        };
      });
      const grossCents = caixinhas.reduce((s, c) => s + c.estimatedGrossCents, 0);
      const netCents = caixinhas.reduce((s, c) => s + c.estimatedNetCents, 0);
      const informedGrossCents = rows.reduce((s, r) => s + r.grossCents, 0);
      const informedNetCents = rows.reduce((s, r) => s + r.netCents, 0);
      const balanceRows = await query(
        `SELECT type, COALESCE(SUM(amount_cents), 0) AS total FROM transactions
         WHERE user_id = ? AND status = 'pago' GROUP BY type`,
        [user.id],
        (r) => ({ type: String(r.type), total: num(r.total) }),
      );
      const panelBalanceCents =
        (balanceRows.find((r) => r.type === "receita")?.total ?? 0) -
        (balanceRows.find((r) => r.type === "despesa")?.total ?? 0);
      return {
        readOnly: !sessionUser,
        ownerName: user.name,
        caixinhas,
        cdi: {
          dailyRatePercent: cdi.dailyRate * 100,
          annualRatePercent: (Math.pow(1 + cdi.dailyRate, 252) - 1) * 100,
          sourceDate: cdi.sourceDate,
          fallback: cdi.fallback,
          today,
        },
        // Totais estimados de hoje (com rendimento) e os informados.
        totals: { grossCents, netCents, diffCents: grossCents - netCents },
        totalsInformed: {
          grossCents: informedGrossCents,
          netCents: informedNetCents,
          diffCents: informedGrossCents - informedNetCents,
        },
        panelBalanceCents,
        // Projeção do total só com rendimento (sem aportes novos).
        projectionTotals: {
          months6Cents: caixinhas.reduce((sum, c) => sum + c.projection.months6Cents, 0),
          months12Cents: caixinhas.reduce((sum, c) => sum + c.projection.months12Cents, 0),
          months24Cents: caixinhas.reduce((sum, c) => sum + c.projection.months24Cents, 0),
        },
      };
    },
  ),

  /* Cartões de crédito (várias faturas): CRUD só do dono logado; a
     leitura pública mostra as faturas calculadas no dashboard. Texto
     de identificação vazio = cartão que pega os lançamentos no
     crédito que nenhum outro identificou (só pode haver um assim, e
     textos repetidos são recusados para não dividir a fatura). */
  addCard: defineAction(
    z.object({
      token: tokenField,
      name: z.string().trim().min(1, "Dê um nome ao cartão.").max(60),
      matchText: z.string().trim().max(60).nullable().optional(),
      closingDay: z.number().int().min(1, "Dia de fechamento inválido.")
        .max(31, "Dia de fechamento inválido."),
      dueDay: z.number().int().min(1, "Dia de vencimento inválido.")
        .max(31, "Dia de vencimento inválido."),
      limitCents: z.number().int().positive("Informe um limite maior que zero.")
        .nullable().optional(),
      pendingPreviousCents: z.number().int()
        .min(0, "Parcelas pendentes não podem ser negativas.").default(0),
      closingDayNextInvoice: z.boolean().default(false),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const matchText = args.matchText?.trim() ? args.matchText.trim() : null;
      await assertCardMatchAvailable(user.id, matchText, null);
      const now = Date.now();
      const inserted = await queryOne(
        `INSERT INTO cards
           (user_id, name, match_text, closing_day, due_day, limit_cents,
            pending_previous_cents, closing_day_next_invoice,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [user.id, args.name.trim(), matchText, args.closingDay, args.dueDay,
          args.limitCents ?? null, args.pendingPreviousCents,
          args.closingDayNextInvoice ? 1 : 0, now, now],
        (r) => num(r.id),
      );
      return { id: inserted ?? 0 };
    },
  ),

  updateCard: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "Dê um nome ao cartão.").max(60),
      matchText: z.string().trim().max(60).nullable().optional(),
      closingDay: z.number().int().min(1, "Dia de fechamento inválido.")
        .max(31, "Dia de fechamento inválido."),
      dueDay: z.number().int().min(1, "Dia de vencimento inválido.")
        .max(31, "Dia de vencimento inválido."),
      limitCents: z.number().int().positive("Informe um limite maior que zero.")
        .nullable().optional(),
      pendingPreviousCents: z.number().int()
        .min(0, "Parcelas pendentes não podem ser negativas.").default(0),
      closingDayNextInvoice: z.boolean().default(false),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const matchText = args.matchText?.trim() ? args.matchText.trim() : null;
      await assertCardMatchAvailable(user.id, matchText, args.id);
      const rows = await query(
        `UPDATE cards
         SET name = ?, match_text = ?, closing_day = ?, due_day = ?,
             limit_cents = ?, pending_previous_cents = ?,
             closing_day_next_invoice = ?, updated_at = ?
         WHERE id = ? AND user_id = ? RETURNING id`,
        [args.name.trim(), matchText, args.closingDay, args.dueDay,
          args.limitCents ?? null, args.pendingPreviousCents,
          args.closingDayNextInvoice ? 1 : 0, Date.now(), args.id, user.id],
        (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Cartão não encontrado.");
      return { ok: true };
    },
  ),

  deleteCard: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        "DELETE FROM cards WHERE id = ? AND user_id = ? RETURNING id",
        [args.id, user.id],
        (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Cartão não encontrado.");
      return { deleted: rows.length };
    },
  ),

  addCaixinha: defineAction(
    z.object({
      token: tokenField,
      name: z.string().trim().min(1, "Dê um nome à caixinha.").max(60),
      kind: caixinhaKindEnum,
      cdiPercent: z.number().min(0, "Percentual do CDI inválido.").max(1000)
        .nullable().optional(),
      grossCents: z.number().int().min(0, "Informe o valor bruto (pode ser zero)."),
      netCents: z.number().int().min(0, "Informe o valor líquido (pode ser zero)."),
      goalCents: z.number({ error: "Informe um valor de objetivo válido, por exemplo 50.000,00." })
        .int("Informe um valor de objetivo válido, por exemplo 50.000,00.")
        .positive("Informe um valor de objetivo maior que zero.")
        .nullable().optional(),
      maturityDate: maturityField,
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const now = Date.now();
      const inserted = await queryOne(
        `INSERT INTO caixinhas
           (user_id, name, kind, cdi_percent, gross_cents, net_cents,
            goal_cents, maturity_month, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [user.id, args.name.trim(), args.kind, args.cdiPercent ?? null,
          args.grossCents, args.netCents, args.goalCents ?? null,
          args.maturityDate ?? null, now, now],
        (r) => num(r.id),
      );
      return { id: inserted ?? 0 };
    },
  ),

  updateCaixinha: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive(),
      name: z.string().trim().min(1, "Dê um nome à caixinha.").max(60),
      kind: caixinhaKindEnum,
      cdiPercent: z.number().min(0, "Percentual do CDI inválido.").max(1000)
        .nullable().optional(),
      grossCents: z.number().int().min(0, "Informe o valor bruto (pode ser zero)."),
      netCents: z.number().int().min(0, "Informe o valor líquido (pode ser zero)."),
      goalCents: z.number({ error: "Informe um valor de objetivo válido, por exemplo 50.000,00." })
        .int("Informe um valor de objetivo válido, por exemplo 50.000,00.")
        .positive("Informe um valor de objetivo maior que zero.")
        .nullable().optional(),
      maturityDate: maturityField,
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `UPDATE caixinhas
         SET name = ?, kind = ?, cdi_percent = ?, gross_cents = ?,
             net_cents = ?, goal_cents = ?, maturity_month = ?, updated_at = ?
         WHERE id = ? AND user_id = ? RETURNING id`,
        [args.name.trim(), args.kind, args.cdiPercent ?? null,
          args.grossCents, args.netCents, args.goalCents ?? null,
          args.maturityDate ?? null,
          Date.now(), args.id, user.id],
        (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Caixinha não encontrada.");
      return { ok: true };
    },
  ),

  deleteCaixinha: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        "DELETE FROM caixinhas WHERE id = ? AND user_id = ? RETURNING id",
        [args.id, user.id],
        (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Caixinha não encontrada.");
      // Lançamentos vinculados ficam, só perdem o vínculo (sem caixinha,
      // não há saldo para ajustar ao editar/excluir depois).
      await exec(
        "UPDATE transactions SET caixinha_id = NULL WHERE caixinha_id = ? AND user_id = ?",
        [args.id, user.id],
      );
      return { deleted: rows.length };
    },
  ),
};

/** Executa uma ação pelo nome, garantindo o schema antes. */
export async function runAction(action: string, args: unknown): Promise<unknown> {
  const handler = actions[action];
  if (!handler) throw new Error("Ação desconhecida.");
  await ensureSchema();
  return handler(args as never);
}
