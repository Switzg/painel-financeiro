import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, asc, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import * as schema from "./schema";

const typeEnum = z.enum(["receita", "despesa"]);
const statusEnum = z.enum(["pago", "pendente"]);
const roleEnum = z.enum(["admin", "user"]);
const monthRe = /^\d{4}-(0[1-9]|1[0-2])$/;
const dateRe = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const tokenField = z.string().min(1, "Sessão inválida. Entre novamente.").max(200);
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

/* ---------------- Autenticação ----------------
   Senhas com PBKDF2-HMAC-SHA256 (210 mil iterações, salt aleatório por
   usuário). Sessões: token aleatório de 32 bytes entregue ao cliente;
   no banco fica só o SHA-256 do token, com validade de 30 dias. */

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

type UserRow = typeof schema.users.$inferSelect;

async function createSession(ctx: Ctx, userId: number): Promise<string> {
  const db = ctx.db<typeof schema>();
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  await db.insert(schema.sessions).values({
    userId,
    tokenHash: await sha256Hex(token),
    expiresAt: new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000),
  });
  return token;
}

async function userFromToken(ctx: Ctx, token: string | undefined): Promise<UserRow | null> {
  if (!token) return null;
  const db = ctx.db<typeof schema>();
  const [session] = await db.select().from(schema.sessions)
    .where(eq(schema.sessions.tokenHash, await sha256Hex(token)));
  if (!session) return null;
  if (session.expiresAt.getTime() < Date.now()) {
    await db.delete(schema.sessions).where(eq(schema.sessions.id, session.id));
    return null;
  }
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, session.userId));
  if (!user || user.suspended) return null;
  return user;
}

async function requireUser(ctx: Ctx, token: string): Promise<UserRow> {
  const user = await userFromToken(ctx, token);
  if (!user) throw new Error("Sessão expirada ou inválida. Entre novamente.");
  return user;
}

async function requireAdmin(ctx: Ctx, token: string): Promise<UserRow> {
  const user = await requireUser(ctx, token);
  if (user.role !== "admin") throw new Error("Apenas o administrador pode fazer isso.");
  return user;
}

/* Configuração de registros: por padrão só 01 conta (a do admin) e
   registros fechados. O admin pode abrir e definir o limite. */
async function registrationConfig(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.appSettings);
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const maxUsersRaw = Number(map.get("max_users"));
  return {
    registrationOpen: map.get("registration_open") === "1",
    maxUsers: Number.isInteger(maxUsersRaw) && maxUsersRaw >= 1 ? maxUsersRaw : 1,
  };
}

async function setSetting(ctx: Ctx, key: string, value: string) {
  const db = ctx.db<typeof schema>();
  const [existing] = await db.select().from(schema.appSettings).where(eq(schema.appSettings.key, key));
  if (existing) {
    await db.update(schema.appSettings).set({ value }).where(eq(schema.appSettings.key, key));
  } else {
    await db.insert(schema.appSettings).values({ key, value });
  }
}

async function countUsers(ctx: Ctx): Promise<number> {
  const db = ctx.db<typeof schema>();
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(schema.users);
  return row?.n ?? 0;
}

const userOut = z.object({
  id: z.number(), name: z.string(), email: z.string(), role: roleEnum,
});
function toUserOut(u: UserRow) {
  return { id: u.id, name: u.name, email: u.email, role: u.role };
}

/* ---------------- Categorias padrão por usuário ---------------- */

async function ensureDefaults(ctx: Ctx, userId: number) {
  const db = ctx.db<typeof schema>();
  const existing = await db.select().from(schema.categories)
    .where(eq(schema.categories.userId, userId));
  const have = new Set(existing.map((c) => `${c.type}:${c.name.trim().toLowerCase()}`));
  const missing = DEFAULT_CATEGORIES
    .map((c, i) => ({ ...c, sort: i }))
    .filter((c) => !have.has(`${c.type}:${c.name.toLowerCase()}`));
  if (missing.length > 0) {
    await db.insert(schema.categories).values(
      missing.map((c) => ({ userId, type: c.type, name: c.name, color: c.color, isDefault: true, sort: c.sort })),
    );
  }
  // Mantém as categorias padrão na ordem canônica (ex.: "Outros" por último).
  for (const [i, def] of DEFAULT_CATEGORIES.entries()) {
    const row = existing.find((c) => c.isDefault && c.type === def.type
      && c.name.trim().toLowerCase() === def.name.toLowerCase());
    if (row && row.sort !== i) {
      await db.update(schema.categories).set({ sort: i }).where(eq(schema.categories.id, row.id));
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

const categoryOut = z.object({
  id: z.number(), type: typeEnum, name: z.string(), color: z.string(),
  isDefault: z.boolean(), budgetCents: z.number().nullable(),
});
const txOut = z.object({
  id: z.number(), type: typeEnum, amountCents: z.number(), date: z.string(),
  categoryId: z.number(), categoryName: z.string(), categoryColor: z.string(),
  description: z.string(), recurring: z.boolean(), seriesId: z.string().nullable(),
  status: statusEnum, installmentCurrent: z.number().nullable(), installmentTotal: z.number().nullable(),
});
const monthTotals = z.object({ month: z.string(), receitas: z.number(), despesas: z.number(), saldo: z.number() });

type TxRow = typeof schema.transactions.$inferSelect;
type CatRow = typeof schema.categories.$inferSelect;
function toTx(r: TxRow, catById: Map<number, CatRow>) {
  return {
    id: r.id, type: r.type, amountCents: r.amountCents, date: r.date,
    categoryId: r.categoryId,
    categoryName: catById.get(r.categoryId)?.name ?? "Sem categoria",
    categoryColor: catById.get(r.categoryId)?.color ?? "#64748B",
    description: r.description, recurring: r.recurring, seriesId: r.seriesId,
    status: r.status, installmentCurrent: r.installmentCurrent, installmentTotal: r.installmentTotal,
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

async function ownCategory(ctx: Ctx, userId: number, categoryId: number) {
  const db = ctx.db<typeof schema>();
  const [cat] = await db.select().from(schema.categories)
    .where(and(eq(schema.categories.id, categoryId), eq(schema.categories.userId, userId)));
  return cat ?? null;
}
async function ownTransaction(ctx: Ctx, userId: number, id: number) {
  const db = ctx.db<typeof schema>();
  const [tx] = await db.select().from(schema.transactions)
    .where(and(eq(schema.transactions.id, id), eq(schema.transactions.userId, userId)));
  return tx ?? null;
}

export const Actions = {
  /* ---------- Conta e acesso ---------- */

  getAuthState: defineAction({
    description: "Informa se há sessão ativa, se é a primeira configuração (primeiro registro vira admin) e se novos registros estão liberados.",
    request: z.object({ token: z.string().max(200).optional() }),
    response: z.object({
      user: userOut.nullable(),
      isFirstSetup: z.boolean(),
      canRegister: z.boolean(),
    }),
    async handler(ctx, args) {
      const [user, config, total] = await Promise.all([
        userFromToken(ctx, args.token), registrationConfig(ctx), countUsers(ctx),
      ]);
      const isFirstSetup = total === 0;
      return {
        user: user ? toUserOut(user) : null,
        isFirstSetup,
        canRegister: isFirstSetup || (config.registrationOpen && total < config.maxUsers),
      };
    },
  }),

  register: defineAction({
    description: "Cria uma conta. A primeira conta vira administradora e assume os lançamentos já existentes; depois, novos registros só com liberação do admin e dentro do limite definido.",
    request: z.object({
      name: z.string().trim().min(2, "Informe seu nome.").max(80),
      email: emailField,
      password: passwordField,
    }),
    response: z.object({ token: z.string(), user: userOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [config, total] = await Promise.all([registrationConfig(ctx), countUsers(ctx)]);
      const isFirst = total === 0;
      if (!isFirst && !config.registrationOpen) {
        throw new Error("Os registros estão fechados. Peça ao administrador para liberar o acesso.");
      }
      if (!isFirst && total >= config.maxUsers) {
        throw new Error("O limite de contas foi atingido. Peça ao administrador para liberar mais acesso.");
      }
      const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, args.email));
      if (existing) throw new Error("Já existe uma conta com esse e-mail. Faça login.");

      const [inserted] = await db.insert(schema.users).values({
        name: args.name.trim(),
        email: args.email,
        passwordHash: await hashPassword(args.password),
        role: isFirst ? "admin" : "user",
      }).returning();
      if (!inserted) throw new Error("Não foi possível criar a conta. Tente de novo.");

      if (isFirst) {
        // Lançamentos/categorias de antes do login passam a ser do admin,
        // para ninguém perder o que já foi lançado.
        await db.update(schema.categories).set({ userId: inserted.id })
          .where(isNull(schema.categories.userId));
        await db.update(schema.transactions).set({ userId: inserted.id })
          .where(isNull(schema.transactions.userId));
      }
      await ensureDefaults(ctx, inserted.id);
      const token = await createSession(ctx, inserted.id);
      ctx.invalidateQueries();
      return { token, user: toUserOut(inserted) };
    },
  }),

  login: defineAction({
    description: "Entra com e-mail e senha e devolve um token de sessão.",
    request: z.object({ email: emailField, password: z.string().min(1, "Informe a senha.").max(200) }),
    response: z.object({ token: z.string(), user: userOut }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [user] = await db.select().from(schema.users).where(eq(schema.users.email, args.email));
      if (!user || !(await verifyPassword(args.password, user.passwordHash))) {
        throw new Error("E-mail ou senha incorretos.");
      }
      if (user.suspended) throw new Error("Esta conta está suspensa. Fale com o administrador.");
      const token = await createSession(ctx, user.id);
      ctx.invalidateQueries();
      return { token, user: toUserOut(user) };
    },
  }),

  logout: defineAction({
    description: "Encerra a sessão atual.",
    request: z.object({ token: tokenField }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.sessions)
        .where(eq(schema.sessions.tokenHash, await sha256Hex(args.token)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  /* ---------- Painel admin ---------- */

  adminOverview: defineAction({
    description: "Admin: lista usuários e a configuração de registros (aberto/fechado e limite de contas).",
    request: z.object({ token: tokenField }),
    response: z.object({
      users: z.array(z.object({
        id: z.number(), name: z.string(), email: z.string(), role: roleEnum,
        suspended: z.boolean(), createdAt: z.string(), transactionCount: z.number(),
      })),
      registrationOpen: z.boolean(),
      maxUsers: z.number(),
    }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const [allUsers, config, counts] = await Promise.all([
        db.select().from(schema.users).orderBy(asc(schema.users.id)),
        registrationConfig(ctx),
        db.select({ userId: schema.transactions.userId, n: sql<number>`count(*)` })
          .from(schema.transactions).groupBy(schema.transactions.userId),
      ]);
      const countByUser = new Map(counts.map((c) => [c.userId, c.n]));
      return {
        users: allUsers.map((u) => ({
          id: u.id, name: u.name, email: u.email, role: u.role,
          suspended: u.suspended, createdAt: u.createdAt.toISOString(),
          transactionCount: countByUser.get(u.id) ?? 0,
        })),
        registrationOpen: config.registrationOpen,
        maxUsers: config.maxUsers,
      };
    },
  }),

  adminUpdateRegistration: defineAction({
    description: "Admin: abre ou fecha novos registros e define quantas contas são permitidas no total.",
    request: z.object({
      token: tokenField,
      registrationOpen: z.boolean(),
      maxUsers: z.number().int().min(1, "O limite precisa ser pelo menos 1.").max(1000),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      await requireAdmin(ctx, args.token);
      const total = await countUsers(ctx);
      if (args.maxUsers < total) {
        throw new Error(`Já existem ${total} contas; o limite não pode ser menor que isso.`);
      }
      await setSetting(ctx, "registration_open", args.registrationOpen ? "1" : "0");
      await setSetting(ctx, "max_users", String(args.maxUsers));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  adminSetUserRole: defineAction({
    description: "Admin: promove um usuário a administrador ou rebaixa para usuário comum (sem rebaixar a si mesmo nem o último admin).",
    request: z.object({ token: tokenField, userId: z.number().int().positive(), role: roleEnum }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const admin = await requireAdmin(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const [target] = await db.select().from(schema.users).where(eq(schema.users.id, args.userId));
      if (!target) throw new Error("Usuário não encontrado.");
      if (args.role === "user" && target.role === "admin") {
        if (target.id === admin.id) throw new Error("Você não pode rebaixar a própria conta.");
        const admins = await db.select({ n: sql<number>`count(*)` }).from(schema.users)
          .where(eq(schema.users.role, "admin"));
        if ((admins[0]?.n ?? 0) <= 1) throw new Error("Precisa existir pelo menos um administrador.");
      }
      await db.update(schema.users).set({ role: args.role }).where(eq(schema.users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  adminSetUserSuspended: defineAction({
    description: "Admin: suspende ou reativa uma conta; suspender encerra as sessões dela na hora.",
    request: z.object({ token: tokenField, userId: z.number().int().positive(), suspended: z.boolean() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const admin = await requireAdmin(ctx, args.token);
      if (args.userId === admin.id) throw new Error("Você não pode suspender a própria conta.");
      const db = ctx.db<typeof schema>();
      const [target] = await db.select().from(schema.users).where(eq(schema.users.id, args.userId));
      if (!target) throw new Error("Usuário não encontrado.");
      await db.update(schema.users).set({ suspended: args.suspended })
        .where(eq(schema.users.id, args.userId));
      if (args.suspended) {
        await db.delete(schema.sessions).where(eq(schema.sessions.userId, args.userId));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  /* ---------- Finanças (sempre da conta logada) ---------- */

  getDashboard: defineAction({
    description: "Retorna categorias com orçamento, lançamentos do mês, resumo realizado, pendências, projeção de fechamento, comparativo com o mês anterior, evolução de 6 meses e visão anual das finanças pessoais da conta logada.",
    request: z.object({ token: tokenField, month: z.string().regex(monthRe) }),
    response: z.object({
      categories: z.array(categoryOut),
      transactions: z.array(txOut),
      summary: z.object({ receitas: z.number(), despesas: z.number(), saldo: z.number(), count: z.number() }),
      pending: z.object({ aReceber: z.number(), aPagar: z.number(), count: z.number() }),
      projection: z.object({ saldoProjetado: z.number(), receitasProjetadas: z.number(), despesasProjetadas: z.number() }),
      previous: z.object({ month: z.string(), receitas: z.number(), despesas: z.number(), saldo: z.number() }),
      upcoming: z.array(txOut),
      categoryTotals: z.array(z.object({
        categoryId: z.number(), name: z.string(), color: z.string(), type: typeEnum,
        totalCents: z.number(), paidCents: z.number(), count: z.number(), budgetCents: z.number().nullable(),
      })),
      evolution: z.array(monthTotals),
      yearView: z.object({
        year: z.number(), months: z.array(monthTotals),
        receitas: z.number(), despesas: z.number(), saldo: z.number(),
      }),
      totalCount: z.number(),
    }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      await ensureDefaults(ctx, user.id);
      const db = ctx.db<typeof schema>();
      const cats = await db.select().from(schema.categories)
        .where(eq(schema.categories.userId, user.id))
        .orderBy(asc(schema.categories.sort), asc(schema.categories.id));
      const catById = new Map(cats.map((c) => [c.id, c]));
      const budgetRows = await db.select().from(schema.budgets);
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

      const allRows = await db.select().from(schema.transactions)
        .where(and(
          eq(schema.transactions.userId, user.id),
          gte(schema.transactions.date, rangeStart),
          lte(schema.transactions.date, rangeEnd),
        ))
        .orderBy(desc(schema.transactions.date), desc(schema.transactions.id));

      const rows = allRows.filter((r) => r.date >= start && r.date <= end);
      const summary = { ...summarize(rows), count: rows.length };
      const previous = { month: prevMonth, ...summarize(allRows.filter((r) => r.date >= prevRange.start && r.date <= prevRange.end)) };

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

      const upcomingRows = await db.select().from(schema.transactions)
        .where(and(eq(schema.transactions.userId, user.id), eq(schema.transactions.status, "pendente")))
        .orderBy(asc(schema.transactions.date), asc(schema.transactions.id))
        .limit(60);

      const evolution = Array.from({ length: 6 }, (_, i) => {
        const month = shiftMonth(args.month, i - 5);
        return { month, ...summarize(allRows.filter((r) => r.date.startsWith(month))) };
      });
      const yearMonths = Array.from({ length: 12 }, (_, i) => {
        const month = `${year}-${String(i + 1).padStart(2, "0")}`;
        return { month, ...summarize(allRows.filter((r) => r.date.startsWith(month))) };
      });

      const [countRow] = await db.select({ n: sql<number>`count(*)` }).from(schema.transactions)
        .where(eq(schema.transactions.userId, user.id));

      return {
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
        totalCount: countRow?.n ?? 0,
      };
    },
  }),

  addTransaction: defineAction({
    description: "Lança receita ou despesa pessoal na conta logada; suporta recorrência mensal (12 meses), compra parcelada (valor total dividido nas parcelas) e status pago ou pendente (conta a pagar/receber).",
    request: z.object({
      token: tokenField,
      type: typeEnum,
      amountCents: z.number().int().positive("Informe um valor maior que zero."),
      date: z.string().regex(dateRe, "Data inválida."),
      categoryId: z.number().int().positive(),
      description: z.string().trim().max(140).default(""),
      recurring: z.boolean().default(false),
      status: statusEnum.default("pago"),
      installments: z.number().int().min(1).max(48).default(1),
    }),
    response: z.object({ id: z.number(), created: z.number() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      await ensureDefaults(ctx, user.id);
      const db = ctx.db<typeof schema>();
      const cat = await ownCategory(ctx, user.id, args.categoryId);
      if (!cat || cat.type !== args.type) throw new Error("Categoria inválida para este tipo de lançamento.");

      const parcelado = args.installments > 1;
      const seriesId = args.recurring || parcelado
        ? `s-${Date.now()}-${Math.random().toString(36).slice(2, 9)}` : null;

      let values: (typeof schema.transactions.$inferInsert)[];
      if (parcelado) {
        const base = Math.floor(args.amountCents / args.installments);
        const remainder = args.amountCents - base * args.installments;
        values = Array.from({ length: args.installments }, (_, i) => ({
          userId: user.id,
          type: args.type,
          amountCents: base + (i < remainder ? 1 : 0),
          date: addMonthsToDate(args.date, i),
          categoryId: args.categoryId,
          description: args.description,
          recurring: false, seriesId,
          status: i === 0 ? args.status : ("pendente" as const),
          installmentCurrent: i + 1, installmentTotal: args.installments,
        }));
      } else {
        const occurrences = args.recurring ? 12 : 1;
        values = Array.from({ length: occurrences }, (_, i) => ({
          userId: user.id,
          type: args.type, amountCents: args.amountCents,
          date: addMonthsToDate(args.date, i), categoryId: args.categoryId,
          description: args.description, recurring: args.recurring, seriesId,
          status: i === 0 ? args.status : ("pendente" as const),
          installmentCurrent: null, installmentTotal: null,
        }));
      }
      const inserted = await db.insert(schema.transactions).values(values).returning({ id: schema.transactions.id });
      ctx.invalidateQueries();
      return { id: inserted[0]?.id ?? 0, created: inserted.length };
    },
  }),

  updateTransaction: defineAction({
    description: "Edita um lançamento existente da conta logada (valor, data/vencimento, categoria, descrição, tipo e status pago/pendente).",
    request: z.object({
      token: tokenField,
      id: z.number().int().positive(),
      type: typeEnum,
      amountCents: z.number().int().positive("Informe um valor maior que zero."),
      date: z.string().regex(dateRe, "Data inválida."),
      categoryId: z.number().int().positive(),
      description: z.string().trim().max(140).default(""),
      recurring: z.boolean().default(false),
      status: statusEnum.default("pago"),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const tx = await ownTransaction(ctx, user.id, args.id);
      if (!tx) throw new Error("Lançamento não encontrado.");
      const cat = await ownCategory(ctx, user.id, args.categoryId);
      if (!cat || cat.type !== args.type) throw new Error("Categoria inválida para este tipo de lançamento.");
      await db.update(schema.transactions).set({
        type: args.type, amountCents: args.amountCents, date: args.date,
        categoryId: args.categoryId, description: args.description,
        recurring: args.recurring, status: args.status, updatedAt: new Date(),
      }).where(and(eq(schema.transactions.id, args.id), eq(schema.transactions.userId, user.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setTransactionStatus: defineAction({
    description: "Marca um lançamento da conta logada como pago/recebido ou volta para pendente.",
    request: z.object({ token: tokenField, id: z.number().int().positive(), status: statusEnum }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const rows = await db.update(schema.transactions)
        .set({ status: args.status, updatedAt: new Date() })
        .where(and(eq(schema.transactions.id, args.id), eq(schema.transactions.userId, user.id)))
        .returning({ id: schema.transactions.id });
      if (rows.length === 0) throw new Error("Lançamento não encontrado.");
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteTransaction: defineAction({
    description: "Exclui um lançamento da conta logada; no modo 'futuros', exclui também as ocorrências seguintes da mesma recorrência ou parcelamento.",
    request: z.object({ token: tokenField, id: z.number().int().positive(), mode: z.enum(["um", "futuros"]).default("um") }),
    response: z.object({ deleted: z.number() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const tx = await ownTransaction(ctx, user.id, args.id);
      if (!tx) throw new Error("Lançamento não encontrado.");
      let deleted = 0;
      if (args.mode === "futuros" && tx.seriesId) {
        const rows = await db.delete(schema.transactions)
          .where(and(
            eq(schema.transactions.userId, user.id),
            eq(schema.transactions.seriesId, tx.seriesId),
            gte(schema.transactions.date, tx.date),
          ))
          .returning({ id: schema.transactions.id });
        deleted = rows.length;
      } else {
        const rows = await db.delete(schema.transactions)
          .where(and(eq(schema.transactions.id, args.id), eq(schema.transactions.userId, user.id)))
          .returning({ id: schema.transactions.id });
        deleted = rows.length;
      }
      ctx.invalidateQueries();
      return { deleted };
    },
  }),

  setBudget: defineAction({
    description: "Define (ou remove, com valor nulo) o orçamento/meta mensal de uma categoria de despesa da conta logada.",
    request: z.object({
      token: tokenField,
      categoryId: z.number().int().positive(),
      amountCents: z.number().int().positive("Informe um valor maior que zero.").nullable(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const cat = await ownCategory(ctx, user.id, args.categoryId);
      if (!cat) throw new Error("Categoria não encontrada.");
      if (cat.type !== "despesa") throw new Error("Orçamento vale para categorias de despesa.");
      if (args.amountCents === null) {
        await db.delete(schema.budgets).where(eq(schema.budgets.categoryId, args.categoryId));
      } else {
        const [existing] = await db.select().from(schema.budgets)
          .where(eq(schema.budgets.categoryId, args.categoryId));
        if (existing) {
          await db.update(schema.budgets)
            .set({ amountCents: args.amountCents, updatedAt: new Date() })
            .where(eq(schema.budgets.categoryId, args.categoryId));
        } else {
          await db.insert(schema.budgets).values({ categoryId: args.categoryId, amountCents: args.amountCents });
        }
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  addCategory: defineAction({
    description: "Cria uma categoria própria de receita ou despesa pessoal na conta logada.",
    request: z.object({
      token: tokenField,
      type: typeEnum,
      name: z.string().trim().min(1, "Dê um nome à categoria.").max(40),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#64748B"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      await ensureDefaults(ctx, user.id);
      const db = ctx.db<typeof schema>();
      const siblings = await db.select().from(schema.categories)
        .where(and(eq(schema.categories.userId, user.id), eq(schema.categories.type, args.type)));
      if (siblings.some((c) => c.name.trim().toLowerCase() === args.name.trim().toLowerCase())) {
        throw new Error("Já existe uma categoria com esse nome.");
      }
      const [inserted] = await db.insert(schema.categories).values({
        userId: user.id,
        type: args.type, name: args.name.trim(), color: args.color,
        isDefault: false, sort: 100 + siblings.length,
      }).returning({ id: schema.categories.id });
      ctx.invalidateQueries();
      return { id: inserted?.id ?? 0 };
    },
  }),

  deleteCategory: defineAction({
    description: "Exclui uma categoria própria da conta logada que não tenha lançamentos (e seu orçamento, se houver).",
    request: z.object({ token: tokenField, id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      const db = ctx.db<typeof schema>();
      const cat = await ownCategory(ctx, user.id, args.id);
      if (!cat) throw new Error("Categoria não encontrada.");
      if (cat.isDefault) throw new Error("Categorias padrão não podem ser excluídas.");
      const [used] = await db.select({ n: sql<number>`count(*)` }).from(schema.transactions)
        .where(eq(schema.transactions.categoryId, args.id));
      if ((used?.n ?? 0) > 0) throw new Error("Esta categoria tem lançamentos. Mova ou exclua os lançamentos antes.");
      await db.delete(schema.budgets).where(eq(schema.budgets.categoryId, args.id));
      await db.delete(schema.categories)
        .where(and(eq(schema.categories.id, args.id), eq(schema.categories.userId, user.id)));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  exportTransactions: defineAction({
    description: "Retorna os lançamentos pessoais da conta logada no período escolhido (mês selecionado ou todo o histórico) para exportar em planilha, com status e parcelas.",
    request: z.object({ token: tokenField, period: z.enum(["mes", "tudo"]), month: z.string().regex(monthRe) }),
    response: z.object({
      rows: z.array(z.object({
        date: z.string(), type: typeEnum, categoryName: z.string(), description: z.string(),
        amountCents: z.number(), recurring: z.boolean(), status: statusEnum,
        installmentCurrent: z.number().nullable(), installmentTotal: z.number().nullable(),
      })),
    }),
    async handler(ctx, args) {
      const user = await requireUser(ctx, args.token);
      await ensureDefaults(ctx, user.id);
      const db = ctx.db<typeof schema>();
      const cats = await db.select().from(schema.categories)
        .where(eq(schema.categories.userId, user.id));
      const catById = new Map(cats.map((c) => [c.id, c]));
      const { start, end } = monthRange(args.month);
      const rows = await db.select().from(schema.transactions)
        .where(args.period === "mes"
          ? and(eq(schema.transactions.userId, user.id), gte(schema.transactions.date, start), lte(schema.transactions.date, end))
          : eq(schema.transactions.userId, user.id))
        .orderBy(asc(schema.transactions.date), asc(schema.transactions.id));
      return {
        rows: rows.map((r) => ({
          date: r.date, type: r.type,
          categoryName: catById.get(r.categoryId)?.name ?? "Sem categoria",
          description: r.description, amountCents: r.amountCents, recurring: r.recurring,
          status: r.status, installmentCurrent: r.installmentCurrent, installmentTotal: r.installmentTotal,
        })),
      };
    },
  }),
} satisfies ActionsModule;
