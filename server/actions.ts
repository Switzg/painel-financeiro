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
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await ensureDefaults(user.id);
      const cat = await ownCategory(user.id, args.categoryId);
      if (!cat || cat.type !== args.type) throw new Error("Categoria inválida para este tipo de lançamento.");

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

      // Parcelas e recorrências herdam a mesma forma de pagamento.
      const payment = normalizePayment(args.paymentMethod, args.cardLabel);
      let firstId = 0;
      for (const v of values) {
        const row = await queryOne(
          `INSERT INTO transactions
             (user_id, type, amount_cents, date, category_id, description, recurring,
              series_id, status, installment_current, installment_total,
              payment_method, card_label, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          [user.id, args.type, v.amountCents, v.date, args.categoryId, args.description,
            v.recurring ? 1 : 0, seriesId, v.status,
            v.installmentCurrent, v.installmentTotal,
            payment.paymentMethod, payment.cardLabel, now, now],
          (r) => num(r.id),
        );
        if (!firstId) firstId = row ?? 0;
      }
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
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const tx = await ownTransaction(user.id, args.id);
      if (!tx) throw new Error("Lançamento não encontrado.");
      const cat = await ownCategory(user.id, args.categoryId);
      if (!cat || cat.type !== args.type) throw new Error("Categoria inválida para este tipo de lançamento.");
      const payment = normalizePayment(args.paymentMethod, args.cardLabel);
      await exec(
        `UPDATE transactions
         SET type = ?, amount_cents = ?, date = ?, category_id = ?, description = ?,
             recurring = ?, status = ?, payment_method = ?, card_label = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [args.type, args.amountCents, args.date, args.categoryId, args.description,
          args.recurring ? 1 : 0, args.status, payment.paymentMethod, payment.cardLabel,
          Date.now(), args.id, user.id],
      );
      return { ok: true };
    },
  ),

  setTransactionStatus: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive(), status: statusEnum }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `UPDATE transactions SET status = ?, updated_at = ?
         WHERE id = ? AND user_id = ? RETURNING id`,
        [args.status, Date.now(), args.id, user.id],
        (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Lançamento não encontrado.");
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
      let deleted = 0;
      if (args.mode === "futuros" && tx.seriesId) {
        const rows = await query(
          `DELETE FROM transactions
           WHERE user_id = ? AND series_id = ? AND date >= ? RETURNING id`,
          [user.id, tx.seriesId, tx.date],
          (r) => num(r.id),
        );
        deleted = rows.length;
      } else {
        const rows = await query(
          "DELETE FROM transactions WHERE id = ? AND user_id = ? RETURNING id",
          [args.id, user.id],
          (r) => num(r.id),
        );
        deleted = rows.length;
      }
      return { deleted };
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
      const rows = await query(
        `DELETE FROM transactions
         WHERE user_id = ? AND id IN (${placeholders}) RETURNING id`,
        [user.id, ...ids],
        (r) => num(r.id),
      );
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
     dia, mesma descrição, mesmo valor) entram todas na 1ª vez. */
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
     Valores lançados à mão (bruto e líquido, como aparecem no banco).
     Leitura segue a visualização pública: sem login, mostra as do
     administrador; criar, editar e excluir exigem sessão e só alcançam
     as caixinhas da própria conta. A listagem traz os totais e o saldo
     acumulado do painel para a comparação "quanto falta para bater". */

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
      const grossCents = rows.reduce((s, r) => s + r.grossCents, 0);
      const netCents = rows.reduce((s, r) => s + r.netCents, 0);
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
        caixinhas: rows.map((r) => ({
          id: r.id, name: r.name, kind: r.kind, cdiPercent: r.cdiPercent,
          grossCents: r.grossCents, netCents: r.netCents,
          goalCents: r.goalCents,
          maturityDate: r.maturityDate,
          updatedAt: new Date(r.updatedAt).toISOString(),
        })),
        totals: { grossCents, netCents, diffCents: grossCents - netCents },
        panelBalanceCents,
        // Positivo: há mais nas caixinhas que no painel (faltam lançamentos
        // para bater). Negativo: o painel está acima das caixinhas.
        differenceCents: grossCents - panelBalanceCents,
      };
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
