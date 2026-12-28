import { z } from "zod";
import { db, ensureSchema, withDbTimeout } from "./db.js";
import { BUILTIN_MEDIA } from "./builtinMedia.js";
import { richTextPlain, sanitizeRichHtml } from "./richText.js";
import {
  COOKIES_POLICY_VERSION, PRIVACY_POLICY_VERSION,
} from "./legal.js";
import {
  normalizeAccountPrefs, parseAccountPrefs, type AccountPrefs,
} from "./accountPrefs.js";
import {
  fetchImageCopy, ImageCopyError, MAX_IMAGE_BYTES, MEDIA_PATH_RE,
  mediaPath, newMediaToken, sniffImageType,
} from "./media.js";
import {
  disconnectOneDrive, downloadBackup, getBackupStatus, restoreBackup,
  restoreLatestFromOneDrive, runBackup, setBackupPassword,
  startOneDriveConnect,
} from "./backup.js";
import {
  budgetSuggestions, forecastBalances, goalMilestones, moneyMap,
  monthComparisonSide, phase3AddMonths, phase3ShiftDate, phase3ShiftMonth,
  proactiveAlerts, summarizePeriod,
  type Phase3Category, type Phase3GoalInput, type Phase3InvoiceInput,
  type Phase3Tx,
} from "./phase3.js";
import {
  answerAssistantQuestion, equalShares, matchCategoryRule,
  normalizePhase4, suggestSettlements, HELP_TOPICS, PRODUCT_UPDATES,
  type CategoryRule,
} from "./phase4.js";
import {
  annualRetrospective, cardOfferScore, challengesAndRoundups, carStats,
  EXPANSION_KINDS,
  expansionAlerts, houseBills, isExpansionKind, moodStats,
  normalizeExpansionRecord, shoppingAndPrices, spendingPatterns,
  taxAndMei, tripDailyBudget, walletAndDividends, wealthAndInflation,
  type ExpansionKind, type ExpansionMeta, type ExpansionRecord,
  type ExpansionTx,
} from "./phase5.js";

// Ações do Meryw (antes Painel Financeiro) (mesma semântica da versão original):
// - primeira conta registrada vira admin e assume lançamentos sem dono;
// - limite padrão de 01 conta, registros fechados, admin libera;
// - visualização pública somente leitura: cada conta pode optar por
//   deixar os próprios gastos públicos (Configurações da conta);
//   sem login, a página inicial lista quem optou e mostra o painel
//   escolhido, somente leitura, se a chave geral do admin estiver
//   ligada. Lançar, editar, excluir, exportar e o painel admin
//   continuam exigindo sessão válida;
// - logado, cada conta enxerga apenas os próprios dados;
// - senhas com PBKDF2-HMAC-SHA256, sessões com token aleatório
//   (no banco fica só o SHA-256 do token; o token viaja em cookie
//   httpOnly — ver api/index.ts — com validade de 7 dias renovada
//   pelo uso; token no corpo ainda é aceito para migrar quem já
//   estava logado com a versão antiga).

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
// Assinatura controlada pelo admin (sem cobrança real).
const SUBSCRIPTION_STATUSES = ["gratuita", "paga", "atrasada"] as const;
type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];
const subscriptionEnum = z.enum(SUBSCRIPTION_STATUSES, "Status de assinatura inválido.");
// Tickets de suporte.
const TICKET_CATEGORIES = ["geral", "conta", "pagamento", "tecnico", "sugestao", "outro"] as const;
const TICKET_PRIORITIES = ["baixa", "media", "alta"] as const;
const MAX_OPEN_TICKETS = 5;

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
const monthField = z.string().regex(monthRe, "Mês inválido.")
  .refine((m) => { const y = Number(m.slice(0, 4)); return y >= 1970 && y <= 2100; }, "Mês inválido.");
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
// Teto de valor por lançamento/saldo (R$ 100 milhões): evita valores
// absurdos que estouram somas e projeções, sem atrapalhar uso real.
const MAX_CENTS = 10_000_000_000;
const amountField = (msg: string) =>
  z.number().int().positive(msg).max(MAX_CENTS, "Valor alto demais. Confira o valor informado.");
const tokenField = z.string({ error: "Sessão inválida. Entre novamente." })
  .min(1, "Sessão inválida. Entre novamente.").max(200);
const emailField = z.string().trim().toLowerCase().email("Informe um e-mail válido.").max(160);
// Step-up: senha atual da conta confirmando uma ação sensível
// (passkey/backup). Opcional no schema porque uma confirmação
// recente na mesma sessão (10 min) também vale — quem decide é
// requireStepUp, não o schema.
const stepUpPasswordField = z.string()
  .min(1, "Informe a senha da sua conta para confirmar.")
  .max(200).optional();
const passwordField = z.string().min(8, "A senha precisa de pelo menos 8 caracteres.").max(200);
// Senhas NOVAS (registro, troca, recuperação): mínimo de 10 e nada de
// senha óbvia. A senha atual de quem já tem conta não é invalidada —
// a regra só vale quando uma senha nova é definida.
const newPasswordField = z.string()
  .min(10, "A senha precisa de pelo menos 10 caracteres.")
  .max(200);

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

/* Links sociais do perfil (schema v10): guardados como JSON em
   users.social_links; só as chaves conhecidas, strings limitadas. */
type SocialLinks = {
  instagram: string | null; whatsapp: string | null;
  youtube: string | null; discord: string | null;
  contactEmail: string | null; website: string | null;
};
const EMPTY_SOCIAL_LINKS: SocialLinks = {
  instagram: null, whatsapp: null, youtube: null, discord: null,
  contactEmail: null, website: null,
};
function parseSocialLinks(raw: unknown): SocialLinks {
  if (!raw || typeof raw !== "string") return { ...EMPTY_SOCIAL_LINKS };
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const pick = (k: keyof SocialLinks) =>
      typeof obj[k] === "string" && (obj[k] as string).trim()
        ? (obj[k] as string).trim().slice(0, 300) : null;
    return {
      instagram: pick("instagram"), whatsapp: pick("whatsapp"),
      youtube: pick("youtube"), discord: pick("discord"),
      contactEmail: pick("contactEmail"), website: pick("website"),
    };
  } catch { return { ...EMPTY_SOCIAL_LINKS }; }
}

type UserRow = {
  id: number; name: string; username: string | null; email: string; passwordHash: string;
  role: "admin" | "user"; suspended: boolean;
  // Suspensão pelo admin (schema v23): motivo mostrado no login,
  // início e fim do prazo (until NULL + suspended = permanente).
  suspendedReason: string | null;
  suspendedAt: number | null;
  suspendedUntil: number | null;
  createdAt: number;
  subscriptionStatus: SubscriptionStatus; subscriptionUpdatedAt: number | null;
  planId: number | null; planExpiresAt: number | null;
  totpSecret: string | null; totpEnabled: boolean;
  totpPendingSecret: string | null; totpPendingExpiresAt: number | null;
  totpLastCounter: number | null; totpEnabledAt: number | null;
  profileVisibility: "publico" | "privado"; bio: string | null;
  // Opt-in de gastos públicos (schema v18) + máscara própria.
  publicExpenses: boolean; publicExpensesMaskValues: boolean;
  verified: boolean; socialLinks: SocialLinks;
  legalAcceptedAt: number | null;
  privacyPolicyVersion: string | null;
  cookiesPolicyVersion: string | null;
  /** Tour guiado concluído/pulado (schema v35); null = ainda não. */
  tourSeenAt: number | null;
  /** Preferências da conta (schema v36); null = ainda não migrou. */
  accountPrefs: AccountPrefs | null;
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
  /** Caixinha do Pix (v29/v30): despesa saiu dela, receita entrou nela. */
  sourceCaixinhaId: number | null;
  /** Quanto do valor mexeu na caixinha; null = inteiro (v29). */
  sourceCaixinhaCents: number | null;
  tripId: number | null;
};

type CaixinhaRow = {
  id: number; userId: number | null; name: string; kind: CaixinhaKind;
  cdiPercent: number | null; grossCents: number;
  /** true = só o líquido foi informado (bruto opcional, schema v33);
      grossCents guarda o líquido como base interna, não é bruto real. */
  grossUnknown: boolean; netCents: number;
  goalCents: number | null;
  maturityDate: string | null; createdAt: number; updatedAt: number;
};

const num = (v: unknown): number => Number(v ?? 0);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const bool = (v: unknown): boolean => Number(v ?? 0) !== 0;

function toUserRow(r: Record<string, unknown>): UserRow {
  return {
    id: num(r.id), name: String(r.name),
    username: r.username ? String(r.username) : null,
    email: String(r.email),
    passwordHash: String(r.password_hash),
    role: r.role === "admin" ? "admin" : "user",
    suspended: bool(r.suspended),
    suspendedReason: r.suspended_reason ? String(r.suspended_reason) : null,
    suspendedAt: numOrNull(r.suspended_at),
    suspendedUntil: numOrNull(r.suspended_until),
    createdAt: num(r.created_at),
    subscriptionStatus: (SUBSCRIPTION_STATUSES as readonly string[]).includes(String(r.subscription_status))
      ? (r.subscription_status as SubscriptionStatus) : "gratuita",
    subscriptionUpdatedAt: numOrNull(r.subscription_updated_at),
    planId: numOrNull(r.plan_id), planExpiresAt: numOrNull(r.plan_expires_at),
    totpSecret: r.totp_secret == null ? null : String(r.totp_secret),
    totpEnabled: bool(r.totp_enabled),
    totpPendingSecret: r.totp_pending_secret == null ? null : String(r.totp_pending_secret),
    totpPendingExpiresAt: numOrNull(r.totp_pending_expires_at),
    totpLastCounter: numOrNull(r.totp_last_counter),
    totpEnabledAt: numOrNull(r.totp_enabled_at),
    profileVisibility: r.profile_visibility === "publico" ? "publico" : "privado",
    bio: r.bio ? String(r.bio) : null,
    publicExpenses: bool(r.public_expenses),
    publicExpensesMaskValues: bool(r.public_expenses_mask_values),
    verified: bool(r.verified),
    socialLinks: parseSocialLinks(r.social_links),
    legalAcceptedAt: numOrNull(r.legal_accepted_at),
    privacyPolicyVersion: r.privacy_policy_version
      ? String(r.privacy_policy_version) : null,
    cookiesPolicyVersion: r.cookies_policy_version
      ? String(r.cookies_policy_version) : null,
    tourSeenAt: numOrNull(r.tour_seen_at),
    accountPrefs: parseAccountPrefs(r.account_prefs),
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
    sourceCaixinhaId: numOrNull(r.source_caixinha_id),
    sourceCaixinhaCents: numOrNull(r.source_caixinha_cents),
    tripId: numOrNull(r.trip_id),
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
    grossCents: num(r.gross_cents), grossUnknown: bool(r.gross_unknown),
    netCents: num(r.net_cents),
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
   pelo dono (líquido, bruto opcional + data da atualização), o painel
   projeta uma ESTIMATIVA para hoje: bruto × (1 + CDI diário × % do CDI)
   ^ dias úteis decorridos (seg–sex; feriados ignorados). O líquido
   estimado soma o rendimento novo já descontado um IR estimado de
   22,5% sobre ele. Sem bruto informado (só líquido), a base é o
   próprio líquido: o rendimento novo estimado nasce dele e já entra
   líquido do mesmo IR — estimatedGrossCents devolve o líquido
   estimado (valor de referência interno) e quem exibe usa grossKnown
   para nunca chamar esse número de bruto.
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
      signal: AbortSignal.timeout(3000),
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

/* ---------------- Rendimento real (acima da inflação) ----------------
   IPCA mensal da API oficial do Banco Central (SGS série 433, em % ao
   mês), acumulado dos últimos 12 meses. Se a API falhar, usa 4,50%
   a.a. como reserva, sinalizado como fallback — a página nunca quebra.
   O rendimento real compara o rendimento líquido anual estimado da
   caixinha (CDI × % dela, com IR estimado de 22,5% sobre o ganho) com
   esse IPCA: real = (1 + líquido) / (1 + IPCA) − 1. O ganho real em
   R$ é quanto o líquido de hoje cresceria em 12 meses já descontada a
   inflação (em dinheiro de hoje). */

const IPCA_API_URL =
  process.env.IPCA_API_URL ??
  "https://api.bcb.gov.br/dados/serie/bcdata.sgs.433/dados/ultimos/12?formato=json";
const IPCA_FALLBACK_12M = 0.045; // 4,50% em 12 meses
const IPCA_CACHE_MS = 12 * 60 * 60 * 1000;
const IPCA_FALLBACK_CACHE_MS = 30 * 60 * 1000;

type IpcaInfo = {
  /** IPCA acumulado em 12 meses como fração (ex.: 0,0447). */
  rate12m: number;
  /** Último mês da série no BCB (AAAA-MM) ou null no fallback. */
  sourceMonth: string | null;
  /** Quantos meses entraram no acumulado (12 no caminho normal). */
  months: number;
  fallback: boolean;
};
let ipcaCache: { info: IpcaInfo; fetchedAt: number } | null = null;

async function fetchIpca(): Promise<IpcaInfo> {
  const now = Date.now();
  if (ipcaCache) {
    const ttl = ipcaCache.info.fallback ? IPCA_FALLBACK_CACHE_MS : IPCA_CACHE_MS;
    if (now - ipcaCache.fetchedAt < ttl) return ipcaCache.info;
  }
  let info: IpcaInfo;
  try {
    const res = await fetch(IPCA_API_URL, {
      signal: AbortSignal.timeout(3000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`BCB respondeu ${res.status}`);
    const data = (await res.json()) as { data?: string; valor?: string }[];
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error("IPCA fora do esperado.");
    }
    const monthly = data.slice(-12).map((d) => Number(String(d.valor ?? "").replace(",", ".")));
    if (monthly.some((v) => !Number.isFinite(v) || v <= -2 || v >= 3)) {
      throw new Error("IPCA fora do esperado.");
    }
    const rate12m = monthly.reduce((acc, v) => acc * (1 + v / 100), 1) - 1;
    if (!Number.isFinite(rate12m) || rate12m <= -0.05 || rate12m >= 0.2) {
      throw new Error("IPCA acumulado fora do esperado.");
    }
    const last = data[data.length - 1];
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(last?.data ?? ""));
    info = {
      rate12m,
      sourceMonth: m ? `${m[3]}-${m[2]}` : null,
      months: monthly.length,
      fallback: false,
    };
  } catch {
    info = { rate12m: IPCA_FALLBACK_12M, sourceMonth: null, months: 12, fallback: true };
  }
  ipcaCache = { info, fetchedAt: now };
  return info;
}

type RealYield = {
  /** Rendimento líquido anual estimado em % (CDI × % da caixinha, IR 22,5%). */
  nominalNetPercent: number;
  /** Rendimento real anual em % (acima do IPCA de 12 meses). */
  realPercent: number;
  /** Ganho líquido nominal estimado em 12 meses, em centavos. */
  nominalGain12Cents: number;
  /** Ganho real estimado em 12 meses (dinheiro de hoje), em centavos. */
  realGain12Cents: number;
  /** Quanto a inflação corrói em 12 meses, em centavos. */
  inflationErosion12Cents: number;
};

/** Rendimento real de uma caixinha; null sem % do CDI informado. */
function realYieldOf(
  estimatedNetCents: number, cdi: CdiInfo, cdiPercent: number | null, ipca: IpcaInfo,
): RealYield | null {
  if (cdiPercent === null || cdiPercent <= 0) return null;
  const grossAnnual = Math.pow(1 + cdi.dailyRate * (cdiPercent / 100), 252) - 1;
  const netAnnual = grossAnnual * (1 - 0.225);
  const realRate = (1 + netAnnual) / (1 + ipca.rate12m) - 1;
  const nominalGain12Cents = Math.round(estimatedNetCents * netAnnual);
  const realGain12Cents = Math.round(estimatedNetCents * realRate);
  return {
    nominalNetPercent: netAnnual * 100,
    realPercent: realRate * 100,
    nominalGain12Cents,
    realGain12Cents,
    inflationErosion12Cents: nominalGain12Cents - realGain12Cents,
  };
}

/** Data (AAAA-MM-DD) de um instante no fuso de São Paulo. */
function saoPauloDateKey(ts: number): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(ts));
}

/**
 * Dias úteis (seg–sex) de rendimento já creditados: da data base
 * (inclusive) até ontem. O banco mostra o rendimento do dia anterior,
 * então o dia de hoje ainda não entra — conferido com valores reais
 * do Nubank em 19/12/2026 (contagem antiga ficava um dia útil atrás).
 */
function businessDaysElapsed(baseKey: string, todayKey: string): number {
  if (todayKey <= baseKey) return 0;
  const [by = 1970, bm = 1, bd = 1] = baseKey.split("-").map(Number);
  const [ty = 1970, tm = 1, td = 1] = todayKey.split("-").map(Number);
  let cursor = Date.UTC(by, bm - 1, bd);
  const end = Date.UTC(ty, tm - 1, td);
  let days = 0;
  // Teto de segurança (~10 anos) para base muito antiga não travar.
  for (let i = 0; i < 3650 && cursor < end; i++) {
    const dow = new Date(cursor).getUTCDay();
    if (dow >= 1 && dow <= 5) days++;
    cursor += 86_400_000;
  }
  return days;
}

function projectCaixinha(r: CaixinhaRow, cdi: CdiInfo, todayKey: string) {
  const baseDate = saoPauloDateKey(r.updatedAt);
  const elapsed = businessDaysElapsed(baseDate, todayKey);
  const pct = r.cdiPercent;
  // Só líquido: a base da estimativa é o líquido informado e o
  // rendimento diário já é o líquido (IR estimado de 22,5% sobre o
  // ganho novo). estimatedGrossCents = líquido estimado, só como
  // referência numérica interna (patrimônio/meta/projeção).
  const dailyGain = (baseCents: number) =>
    pct !== null && pct > 0
      ? Math.round(baseCents * cdi.dailyRate * (pct / 100)
          * (r.grossUnknown ? 1 - 0.225 : 1))
      : 0;
  if (pct === null || pct <= 0 || elapsed === 0) {
    return {
      baseDate, businessDaysElapsed: elapsed,
      estimatedGrossCents: r.grossUnknown ? r.netCents : r.grossCents,
      estimatedNetCents: r.netCents,
      estimatedDailyGainCents: dailyGain(
        r.grossUnknown ? r.netCents : r.grossCents),
    };
  }
  const factor = Math.pow(1 + cdi.dailyRate * (pct / 100), elapsed);
  if (r.grossUnknown) {
    const newEarnings = Math.round(r.netCents * (factor - 1));
    const estimatedNetCents =
      r.netCents + Math.round(newEarnings * (1 - 0.225));
    return {
      baseDate, businessDaysElapsed: elapsed,
      estimatedGrossCents: estimatedNetCents,
      estimatedNetCents,
      estimatedDailyGainCents: dailyGain(estimatedNetCents),
    };
  }
  const estimatedGrossCents = Math.round(r.grossCents * factor);
  const newEarnings = estimatedGrossCents - r.grossCents;
  return {
    baseDate, businessDaysElapsed: elapsed,
    estimatedGrossCents,
    // Líquido: o informado mais o rendimento novo já líquido de um IR
    // estimado de 22,5% (alíquota inicial da tabela regressiva).
    estimatedNetCents: r.netCents + Math.round(newEarnings * (1 - 0.225)),
    estimatedDailyGainCents: dailyGain(estimatedGrossCents),
  };
}

/* Timeouts de consulta: toda ida ao banco por estes helpers tem
   prazo. Consulta comum: 10 s (o normal é dezenas de ms; 10 s já é
   banco travado). Consulta grande conhecida (histórico inteiro,
   ano em revista, exportação, importação, busca em massa): 20 s,
   ainda abaixo do timeout do cliente (30 s) e da função (60 s),
   para o erro chegar tratável em vez de a tela pendurar. O timeout
   abandona a espera no servidor; não cancela a consulta no Turso
   (ver withDbTimeout em server/db.ts). Escrita que estoura o prazo
   pode ainda assim ter sido aplicada — mesmo risco de qualquer
   falha de rede no meio de uma escrita; os prazos são folgados
   para isso ser exceção, não rotina. */
const DB_TIMEOUT_MS = 10_000;
const LARGE_QUERY_TIMEOUT_MS = 20_000;

async function query<T>(
  sql: string, args: (string | number | null)[], map: (r: Record<string, unknown>) => T,
  timeoutMs: number = DB_TIMEOUT_MS,
): Promise<T[]> {
  const res = await withDbTimeout(db().execute({ sql, args }), timeoutMs);
  return res.rows.map((r) => map(r as unknown as Record<string, unknown>));
}
async function queryOne<T>(
  sql: string, args: (string | number | null)[], map: (r: Record<string, unknown>) => T,
  timeoutMs: number = DB_TIMEOUT_MS,
): Promise<T | null> {
  const rows = await query(sql, args, map, timeoutMs);
  return rows[0] ?? null;
}
async function exec(
  sql: string, args: (string | number | null | Uint8Array)[] = [],
  timeoutMs: number = DB_TIMEOUT_MS,
) {
  return withDbTimeout(db().execute({ sql, args }), timeoutMs);
}
async function count(
  sql: string, args: (string | number | null)[] = [],
  timeoutMs: number = DB_TIMEOUT_MS,
): Promise<number> {
  const row = await queryOne(sql, args, (r) => num(r.n), timeoutMs);
  return row ?? 0;
}
/** Lote de escritas com o mesmo timeout das consultas (antes os
    db().batch diretos escapavam de qualquer prazo). */
async function batchExec(
  writes: { sql: string; args: (string | number | null | Uint8Array)[] }[],
  timeoutMs: number = DB_TIMEOUT_MS,
) {
  return withDbTimeout(db().batch(writes, "write"), timeoutMs);
}

/* ---------------- Autenticação ---------------- */

const PBKDF2_ITERATIONS = 600_000; // recomendação OWASP p/ PBKDF2-HMAC-SHA256
const SESSION_DAYS = 7;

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
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 2_000_000) return false;
  let expected: Uint8Array; let salt: Uint8Array;
  try {
    expected = fromBase64(parts[3] ?? "");
    salt = fromBase64(parts[2] ?? "");
  } catch { return false; }
  if (expected.length !== 32 || salt.length < 8 || salt.length > 64) return false;
  const actual = await pbkdf2(password, salt, iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= (actual[i] ?? 0) ^ (expected[i] ?? 0);
  return diff === 0;
}

// Hash fictício válido: login com e-mail inexistente roda a mesma
// verificação de senha, para o tempo de resposta não revelar se a
// conta existe.
const DUMMY_PASSWORD_HASH =
  "pbkdf2$600000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toHex(new Uint8Array(digest));
}

async function createSession(
  userId: number, ctx?: ActionContext,
  trustedDeviceId: number | null = null,
  // true só quando a senha da conta acabou de ser conferida
  // (login com senha, login com senha+2FA, registro): a sessão já
  // nasce com a confirmação de step-up válida. Login por passkey
  // NÃO carimba — ação sensível continua pedindo a senha.
  passwordConfirmed = false,
): Promise<{ token: string; sessionId: number }> {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  const rows = await query(
    `INSERT INTO sessions
       (user_id, token_hash, expires_at, created_at, device_label, ip_hash, last_seen_at, reauthenticated_at, trusted_device_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [userId, await sha256Hex(token),
     now + SESSION_DAYS * 24 * 60 * 60 * 1000, now,
     ctx ? deviceLabel(ctx.userAgent) : null,
     ctx ? await ipHash(ctx.ip) : null, now,
     passwordConfirmed ? now : null, trustedDeviceId],
    (r) => num(r.id),
  );
  return { token, sessionId: rows[0] ?? 0 };
}

/* ---------------- Segurança da conta (sessões, auditoria, senha) ---- */

/** Rótulo aproximado do aparelho a partir do User-Agent (só para a
    lista de sessões e o alerta de novo acesso reconhecer o aparelho). */
function deviceLabel(userAgent: string | undefined): string {
  const ua = userAgent ?? "";
  const browser = /Edg\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox\//.test(ua) ? "Firefox"
    : /Chrome\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari" : "Navegador";
  const os = /Android/.test(ua) ? "Android"
    : /iPhone|iPad|iPod/.test(ua) ? "iPhone/iPad"
    : /Windows/.test(ua) ? "Windows"
    : /Mac OS X|Macintosh/.test(ua) ? "Mac"
    : /Linux/.test(ua) ? "Linux" : "aparelho desconhecido";
  return `${browser} no ${os}`;
}

/** IP nunca fica em texto puro: só o SHA-256, para reconhecer
    "mesmo endereço de antes" sem guardar o endereço. */
async function ipHash(ip: string): Promise<string> {
  return sha256Hex(`ip:${ip}`);
}

/** Registro de ação relevante para o painel admin. Nunca recebe
    segredo, senha, código ou token — só o fato e um detalhe curto.
    Falha ao registrar nunca quebra a ação principal. */
async function logAudit(
  actor: { id: number; email: string } | null,
  action: string, detail: string | null, ctx?: ActionContext,
) {
  try {
    await exec(
      "INSERT INTO audit_log (actor_user_id, actor_email, action, detail, ip_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [actor?.id ?? null, actor?.email ?? null, action,
       detail ? detail.slice(0, 200) : null,
       ctx ? await ipHash(ctx.ip) : null, Date.now()],
    );
    // Mantém só os últimos ~1000 registros.
    await exec(
      "DELETE FROM audit_log WHERE id NOT IN (SELECT id FROM audit_log ORDER BY id DESC LIMIT 1000)",
    );
  } catch { /* auditoria é registro, não pode derrubar o login */ }
}

/* Aparelhos confiáveis: cada navegador/app (celular, PC, outro
   navegador) guarda um identificador aleatório persistente; no
   banco fica só o hash, por conta. Aparelho conhecido entra sem
   alerta; desconhecido gera o alerta de novo acesso uma vez e fica
   fixado para as próximas entradas. Revogar apaga o registro (e as
   sessões dele): se ele entrar de novo, volta a ser desconhecido. */
type TrustedDevice = { id: number | null; known: boolean; label: string };
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{32,128}$/;
const MAX_TRUSTED_DEVICES = 20;

async function deviceHash(deviceId: string): Promise<string> {
  return sha256Hex(`device:${deviceId}`);
}

async function resolveTrustedDevice(
  userId: number, ctx: ActionContext,
  opts: { countLogin?: boolean } = {},
): Promise<TrustedDevice> {
  const label = deviceLabel(ctx.userAgent);
  const deviceId = ctx.deviceId;
  if (!deviceId || !DEVICE_ID_RE.test(deviceId)) {
    return { id: null, known: false, label };
  }
  const hash = await deviceHash(deviceId);
  const now = Date.now();
  const existing = await queryOne(
    `SELECT id, label, last_seen_at FROM trusted_devices
     WHERE user_id = ? AND device_hash = ?`,
    [userId, hash],
    (r) => ({ id: num(r.id), label: String(r.label), lastSeenAt: num(r.last_seen_at) }),
  );
  if (existing) {
    // Último acesso/login: escreve no login ou se passou 1 h (o
    // getAuthState de toda abertura não martela o banco).
    if (opts.countLogin || now - existing.lastSeenAt > 60 * 60 * 1000) {
      await exec(
        `UPDATE trusted_devices
         SET last_seen_at = ?, login_count = login_count + ?
         WHERE id = ?`,
        [now, opts.countLogin ? 1 : 0, existing.id],
      );
    }
    return { id: existing.id, known: true, label: existing.label };
  }
  // Teto por conta: aparelho novo além do teto aposenta o mais
  // antigo sem uso (e as sessões dele), para a lista não crescer
  // sem fim com navegadores descartáveis.
  const total = await count(
    "SELECT count(*) AS n FROM trusted_devices WHERE user_id = ?", [userId],
  );
  if (total >= MAX_TRUSTED_DEVICES) {
    const oldest = await queryOne(
      `SELECT id FROM trusted_devices WHERE user_id = ?
       ORDER BY last_seen_at ASC LIMIT 1`,
      [userId], (r) => num(r.id),
    );
    if (oldest) {
      await batchExec([
        { sql: "DELETE FROM sessions WHERE trusted_device_id = ?", args: [oldest] },
        { sql: "UPDATE login_events SET trusted_device_id = NULL WHERE trusted_device_id = ?", args: [oldest] },
        { sql: "DELETE FROM trusted_devices WHERE id = ?", args: [oldest] },
      ]);
    }
  }
  const rows = await query(
    `INSERT INTO trusted_devices
       (user_id, device_hash, label, first_seen_at, last_seen_at, login_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, device_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at
     RETURNING id`,
    [userId, hash, label, now, now, opts.countLogin ? 1 : 0, now],
    (r) => num(r.id),
  );
  return { id: rows[0] ?? null, known: false, label };
}

/** Sessão já aberta (antes desta versão ou sem vínculo): fixa o
    aparelho atual sem alerta, para celular e PC já logados não
    receberem "novo acesso" na próxima entrada. */
async function ensureCurrentDeviceTrusted(
  user: UserRow, token: string | undefined, ctx: ActionContext,
) {
  if (!token || !ctx.deviceId || !DEVICE_ID_RE.test(ctx.deviceId)) return;
  try {
    const device = await resolveTrustedDevice(user.id, ctx);
    if (device.id) {
      await exec(
        `UPDATE sessions SET trusted_device_id = ?
         WHERE token_hash = ? AND user_id = ?
           AND (trusted_device_id IS NULL OR trusted_device_id <> ?)`,
        [device.id, await sha256Hex(token), user.id, device.id],
      );
    }
  } catch { /* reconhecimento é conforto, não pode quebrar o painel */ }
}

/** Registra a entrada: alerta "novo acesso" só para aparelho
    desconhecido (conhecido já nasce confirmado) + auditoria. */
async function recordLogin(
  user: UserRow, sessionId: number, method: string, ctx: ActionContext,
  device: TrustedDevice = { id: null, known: false, label: deviceLabel(ctx.userAgent) },
  forceKnown = false,
) {
  const now = Date.now();
  try {
    await exec(
      `INSERT INTO login_events
         (user_id, session_id, method, device_label, ip_hash, trusted_device_id, created_at, acknowledged_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [user.id, sessionId || null, method, device.label,
       await ipHash(ctx.ip), device.id, now,
       device.known || forceKnown ? now : null],
    );
  } catch { /* idem */ }
  await logAudit(user, "login",
    device.known || forceKnown ? method : `${method}; aparelho novo`, ctx);
}

const COMMON_PASSWORDS = new Set([
  "1234567890", "12345678", "123456789", "senha123", "senha1234", "password",
  "password1", "qwerty123", "qwertyuiop", "admin123", "administrador",
  "painel123", "financeiro", "brasil123", "futebol123", "mudar123",
  "trocar123", "abc123456", "abcd1234", "1111111111", "0000000000",
  "123123123", "senha12345", "minhasenha", "deus12345", "amor12345",
]);

/** Regra de senha nova: 10+ caracteres, nada de senha comum/óbvia,
    sequência, repetição ou igual ao e-mail/nome. Devolve a mensagem
    de erro em pt-BR ou null se estiver boa. */
function strongPasswordError(
  password: string, email: string, name?: string,
): string | null {
  if (password.length < 10) return "A senha precisa de pelo menos 10 caracteres.";
  const lower = password.toLowerCase();
  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (COMMON_PASSWORDS.has(lower)) {
    return "Essa senha é muito comum e fácil de adivinhar. Escolha outra, mais longa e só sua.";
  }
  if (local.length >= 3 && (lower === local || lower === `${local}123`)) {
    return "A senha não pode ser o seu e-mail. Escolha outra.";
  }
  if (name && lower === name.trim().toLowerCase().replace(/\s+/g, "")) {
    return "A senha não pode ser o seu nome. Escolha outra.";
  }
  if (/^(.)\1+$/.test(password)) {
    return "Senha só com o mesmo caractere repetido é fraca demais. Escolha outra.";
  }
  if (/^(0123456789|1234567890|9876543210|abcdefghij|qwertyuiop)/.test(lower)) {
    return "Senha em sequência é fácil de adivinhar. Escolha outra.";
  }
  return null;
}

/** Máscara da visão pública (opção do admin ou da própria conta):
    o servidor nem envia o valor real — zera todo número de valor/
    percentual (inclusive progresso de parcela/meta) E omite o que
    identifica a vida da pessoa: descrição dos lançamentos, nomes de
    categoria/caixinha/cartão, rótulo do cartão, título/detalhe de
    alertas e metadados de caixinha (tipo, vencimento, base).
    Continuam visíveis de propósito (avisado na tela de quem liga):
    datas, tipo receita/despesa, situação pago/pendente, forma de
    pagamento e contagens. Nome/@ do dono ficam (é o perfil público
    que a pessoa optou por mostrar). */
const MASKED_KEY = /cents|receitas|despesas|saldo|amount|aReceber|aPagar|invested|aporte|resgate|delta|pct|share|percent|cdi|goal|limit|total(?!Count)|balance|projection|pace|rate|estimatedMonths|businessDays/i;
const MASKED_TEXT: Record<string, string | null> = {
  description: "Lançamento oculto",
  categoryName: "Categoria oculta",
  cardName: "Cartão oculto",
  name: "Nome oculto",
  title: "Aviso oculto",
  detail: "Detalhes disponíveis após entrar.",
  kind: "Caixinha",
  cardLabel: null,
  matchText: null,
  sourceLabel: null,
  caixinhaName: "Caixinha oculta",
  maturityDate: null,
  baseDate: null,
  seriesId: null,
};
function maskMoneyValues<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => maskMoneyValues(v)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "descriptionSuggestions") out[k] = [];
      else if (k in MASKED_TEXT && (typeof v === "string" || v === null)) {
        out[k] = v === null || v === "" ? v : MASKED_TEXT[k];
      } else if (typeof v === "number" && MASKED_KEY.test(k)) out[k] = 0;
      else out[k] = maskMoneyValues(v);
    }
    return out as T;
  }
  return value;
}

/* Tetos totais por conta (altos, para não atrapalhar uso legítimo
   nem importação histórica grande): protegem o banco de crescimento
   sem fim por script/conta abusiva. Só valem para CRIAR/importar —
   ler, editar e excluir o que já existe nunca é bloqueado. */
const MAX_TRANSACTIONS_PER_USER = 100_000;
const MAX_CATEGORIES_PER_USER = 500;
const MAX_GOALS_PER_USER = 500;
const MAX_TICKETS_PER_USER = 1_000;
const MAX_TICKET_MESSAGES_PER_TICKET = 2_000;
async function countRows(
  sql: string, args: (string | number | null)[],
): Promise<number> {
  const row = await queryOne(sql, args, (r) => Number(r.n ?? 0));
  return row ?? 0;
}
async function assertTransactionRoom(
  userId: number, adding: number,
): Promise<void> {
  if (adding <= 0) return;
  const current = await countRows(
    "SELECT COUNT(*) AS n FROM transactions WHERE user_id = ?", [userId],
  );
  if (current + adding > MAX_TRANSACTIONS_PER_USER) {
    throw new Error(
      `Limite de ${MAX_TRANSACTIONS_PER_USER.toLocaleString("pt-BR")} lançamentos por conta atingido. Exclua lançamentos antigos para adicionar novos.`,
    );
  }
}

/* Busca textual sem curinga: % _ \ digitados são texto, não padrão. */
function likeEscape(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/* Visão pública do site: DESLIGADA por padrão (sem registro =
   desligada). É a chave geral do admin: desligada, nenhum painel
   público aparece, mesmo de quem optou por deixar os gastos
   públicos; ligada, aparecem só as contas que optaram. */
async function publicViewEnabled(): Promise<boolean> {
  const row = await queryOne(
    "SELECT value FROM app_settings WHERE key = 'public_view_enabled'", [],
    (r) => String(r.value),
  );
  return row === "1";
}

async function publicMaskEnabled(): Promise<boolean> {
  const row = await queryOne(
    "SELECT value FROM app_settings WHERE key = 'public_mask_values'", [],
    (r) => String(r.value),
  );
  return row === "1";
}

/* Modo manutenção: DESLIGADO por padrão (sem registro = desligado).
   Ligado, só admin usa o painel — a trava fica em runAction, que
   recusa qualquer ação de não-admin (menos entrar/sair e consultar
   o estado, para o admin conseguir logar e desligar). */
async function maintenanceEnabled(): Promise<boolean> {
  const row = await queryOne(
    "SELECT value FROM app_settings WHERE key = 'maintenance_mode'", [],
    (r) => String(r.value),
  );
  return row === "1";
}

const MAINTENANCE_MESSAGE =
  "O painel está em manutenção no momento. Tente de novo daqui a pouco.";

/* Configurações do site (estilo veja, adaptado): nome, descrição,
   mensagem de manutenção, aviso de suporte e limite de tickets
   abertos por conta. Persistidas em app_settings e aplicadas na
   tela de entrada, no cabeçalho e nas regras de ticket. */
type SiteSettings = {
  siteName: string; siteDescription: string; maintenanceMessage: string;
  supportNotice: string; maxOpenTickets: number;
};
const SITE_DEFAULTS: SiteSettings = {
  siteName: "Meryw",
  siteDescription: "Suas finanças, só suas.",
  maintenanceMessage: "Estamos fazendo ajustes no painel. Seus dados estão guardados — tente de novo daqui a pouco.",
  supportNotice: "Fale com o administrador por ticket: dúvida, problema ou sugestão.",
  maxOpenTickets: MAX_OPEN_TICKETS,
};
async function siteSettings(): Promise<SiteSettings> {
  const rows = await query(
    `SELECT key, value FROM app_settings WHERE key IN
     ('site_name','site_description','maintenance_message','support_notice','max_open_tickets')`,
    [], (r) => ({ key: String(r.key), value: String(r.value) }),
  );
  const m = new Map(rows.map((r) => [r.key, r.value]));
  const max = Number(m.get("max_open_tickets"));
  return {
    siteName: m.get("site_name")?.trim() || SITE_DEFAULTS.siteName,
    siteDescription: m.get("site_description")?.trim() || SITE_DEFAULTS.siteDescription,
    maintenanceMessage: m.get("maintenance_message")?.trim() || SITE_DEFAULTS.maintenanceMessage,
    supportNotice: m.get("support_notice")?.trim() || SITE_DEFAULTS.supportNotice,
    maxOpenTickets: Number.isInteger(max) && max >= 1 && max <= 50
      ? max : SITE_DEFAULTS.maxOpenTickets,
  };
}

/* Nickname (@): guardado sem @ e em minúsculas, único no banco.
   Letras, números, ponto, hífen e underline; 3 a 30 caracteres. */
const RESERVED_USERNAMES = new Set([
  "admin", "administrador", "suporte", "sistema", "painel", "root",
  "moderador", "oficial", "ajuda", "login", "registro",
]);
function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, "").toLowerCase();
}
function usernameError(username: string): string | null {
  if (!/^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$/.test(username)) {
    return "Nickname inválido: use de 3 a 30 caracteres, só letras minúsculas, números, ponto, hífen ou underline, começando e terminando com letra ou número.";
  }
  if (RESERVED_USERNAMES.has(username)) {
    return "Esse nickname é reservado. Escolha outro.";
  }
  return null;
}

/* ---------------- Passkey (WebAuthn) ----------------
   Login com biometria/PIN do aparelho, sem biblioteca externa:
   verificação da assinatura com WebCrypto, chave pública guardada
   como JWK. Formatos aceitos: ES256 (P-256), RS256 e EdDSA — os que
   navegadores/aparelhos atuais oferecem. A senha (e o 2FA, se
   ativo) continuam como caminho alternativo. */

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64Url(s: string): Uint8Array | null {
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    return fromBase64(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  } catch { return null; }
}

/** Decodificador CBOR mínimo (mapas, textos, bytes, inteiros) — o
    bastante para ler a chave pública COSE da passkey. */
function decodeCbor(bytes: Uint8Array, offset = 0): { value: unknown; next: number } {
  const first = bytes[offset] ?? 0;
  const major = first >> 5;
  let arg = first & 0x1f;
  let pos = offset + 1;
  if (arg === 24) { arg = bytes[pos] ?? 0; pos += 1; }
  else if (arg === 25) { arg = ((bytes[pos] ?? 0) << 8) | (bytes[pos + 1] ?? 0); pos += 2; }
  else if (arg === 26) {
    arg = ((bytes[pos] ?? 0) * 2 ** 24) + ((bytes[pos + 1] ?? 0) << 16)
      + ((bytes[pos + 2] ?? 0) << 8) + (bytes[pos + 3] ?? 0);
    pos += 4;
  } else if (arg === 27) {
    let v = 0;
    for (let i = 0; i < 8; i++) v = v * 256 + (bytes[pos + i] ?? 0);
    arg = v; pos += 8;
  } else if (arg > 27) throw new Error("cbor");
  if (major === 0) return { value: arg, next: pos };
  if (major === 1) return { value: -1 - arg, next: pos };
  if (major === 2) return { value: bytes.slice(pos, pos + arg), next: pos + arg };
  if (major === 3) {
    return { value: new TextDecoder().decode(bytes.slice(pos, pos + arg)), next: pos + arg };
  }
  if (major === 4) {
    const arr: unknown[] = [];
    for (let i = 0; i < arg; i++) {
      const item = decodeCbor(bytes, pos); arr.push(item.value); pos = item.next;
    }
    return { value: arr, next: pos };
  }
  if (major === 5) {
    const map = new Map<unknown, unknown>();
    for (let i = 0; i < arg; i++) {
      const k = decodeCbor(bytes, pos); pos = k.next;
      const v = decodeCbor(bytes, pos); pos = v.next;
      map.set(k.value, v.value);
    }
    return { value: map, next: pos };
  }
  if (major === 7) {
    if (arg === 20) return { value: false, next: pos };
    if (arg === 21) return { value: true, next: pos };
    if (arg === 22 || arg === 23) return { value: null, next: pos };
  }
  throw new Error("cbor");
}

/** Converte a chave pública COSE para JWK (ES256/RS256/EdDSA). */
function coseToJwk(cose: Map<unknown, unknown>): JsonWebKey | null {
  const kty = cose.get(1);
  const alg = cose.get(3);
  const b64 = (v: unknown) => (v instanceof Uint8Array ? toBase64Url(v) : null);
  if (kty === 2 && alg === -7) { // EC2 P-256
    const x = b64(cose.get(-2)); const y = b64(cose.get(-3));
    if (!x || !y) return null;
    return { kty: "EC", crv: "P-256", x, y };
  }
  if (kty === 3 && alg === -257) { // RSA
    const n = b64(cose.get(-1)); const e = b64(cose.get(-2));
    if (!n || !e) return null;
    return { kty: "RSA", n, e };
  }
  if (kty === 1 && alg === -8) { // OKP Ed25519
    const x = b64(cose.get(-2));
    if (!x) return null;
    return { kty: "OKP", crv: "Ed25519", x };
  }
  return null;
}

function jwkVerifyParams(jwk: JsonWebKey): { importAlg: AlgorithmIdentifier | RsaHashedImportParams | EcKeyImportParams; verifyAlg: AlgorithmIdentifier | EcdsaParams | RsaPssParams } | null {
  if (jwk.kty === "EC") {
    return {
      importAlg: { name: "ECDSA", namedCurve: "P-256" },
      verifyAlg: { name: "ECDSA", hash: "SHA-256" },
    };
  }
  if (jwk.kty === "RSA") {
    return {
      importAlg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      verifyAlg: { name: "RSASSA-PKCS1-v1_5" },
    };
  }
  if (jwk.kty === "OKP") {
    return { importAlg: { name: "Ed25519" }, verifyAlg: { name: "Ed25519" } };
  }
  return null;
}

/** RP ID da passkey: o domínio do site (sem porta). Em produção é o
    domínio vercel.app; a passkey fica amarrada a ele. */
function rpIdOf(ctx: ActionContext): string {
  return (ctx.host ?? "localhost").split(":")[0]?.toLowerCase() || "localhost";
}

async function newWebauthnChallenge(
  userId: number | null, purpose: "registro" | "login",
): Promise<string> {
  const challenge = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await exec("DELETE FROM webauthn_challenges WHERE expires_at < ?", [now]);
  await exec(
    "INSERT INTO webauthn_challenges (user_id, purpose, challenge_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
    [userId, purpose, await sha256Hex(challenge), now + 5 * 60 * 1000, now],
  );
  return challenge;
}

/** Consome o desafio (uso único) e confere o clientDataJSON: tipo,
    desafio e origem batendo com o domínio. Devolve o desafio usado. */
async function consumeWebauthnChallenge(
  purpose: "registro" | "login",
  clientDataB64: string, ctx: ActionContext,
): Promise<{ userId: number | null } | null> {
  const raw = fromBase64Url(clientDataB64);
  if (!raw) return null;
  let clientData: { type?: string; challenge?: string; origin?: string };
  try {
    clientData = JSON.parse(new TextDecoder().decode(raw)) as typeof clientData;
  } catch { return null; }
  const expectedType = purpose === "registro" ? "webauthn.create" : "webauthn.get";
  if (clientData.type !== expectedType || !clientData.challenge) return null;
  // Origem precisa ser o próprio site (https, ou http só em localhost).
  try {
    const origin = new URL(clientData.origin ?? "");
    const rp = rpIdOf(ctx);
    const hostOk = origin.hostname === rp || origin.hostname.endsWith(`.${rp}`);
    const schemeOk = origin.protocol === "https:"
      || (origin.protocol === "http:" && rp === "localhost");
    if (!hostOk || !schemeOk) return null;
  } catch { return null; }
  const rows = await query(
    `DELETE FROM webauthn_challenges
     WHERE challenge_hash = ? AND purpose = ? AND expires_at >= ?
     RETURNING user_id`,
    [await sha256Hex(clientData.challenge), purpose, Date.now()],
    (r) => numOrNull(r.user_id),
  );
  if (rows.length === 0) return null;
  return { userId: rows[0] ?? null };
}

/** Confere o hash do RP ID e as flags (presença + verificação do
    usuário/biometria) no authenticatorData. */
async function checkAuthData(
  authData: Uint8Array, ctx: ActionContext,
): Promise<{ signCount: number; rest: Uint8Array } | null> {
  if (authData.length < 37) return null;
  const rpHash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rpIdOf(ctx))),
  );
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= (authData[i] ?? 0) ^ (rpHash[i] ?? 0);
  if (diff !== 0) return null;
  const flags = authData[32] ?? 0;
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  if (!userPresent || !userVerified) return null;
  const signCount = ((authData[33] ?? 0) * 2 ** 24) + ((authData[34] ?? 0) << 16)
    + ((authData[35] ?? 0) << 8) + (authData[36] ?? 0);
  return { signCount, rest: authData.slice(37) };
}

/* ---------------- 2FA (TOTP) ----------------
   Verificação em duas etapas opcional por conta, padrão TOTP
   (RFC 6238): código de 6 dígitos a cada 30 s, HMAC-SHA1, janela de
   ±1 período para relógio levemente dessincronizado. O segredo fica
   só no servidor: é mostrado uma única vez na ativação (QR/chave
   manual) e nunca mais retorna ao cliente nem entra em exportação;
   só vai dentro do backup completo criptografado (que só abre com a
   senha de backup), para o 2FA sobreviver a uma restauração.
   Códigos de recuperação de uso único são
   guardados só como SHA-256. */

const TOTP_PERIOD_S = 30;
const TOTP_SETUP_TTL_MS = 10 * 60 * 1000;
const LOGIN_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const LOGIN_CHALLENGE_MAX_ATTEMPTS = 5;
const RECOVERY_CODE_COUNT = 10;
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(bytes: Uint8Array): string {
  let bits = 0; let value = 0; let out = "";
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text: string): Uint8Array | null {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0; let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) return null;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

async function totpCodeAt(secretBase32: string, counter: number): Promise<string | null> {
  const secret = base32Decode(secretBase32);
  if (!secret || secret.length < 10) return null;
  const msg = new Uint8Array(8);
  let c = counter;
  for (let i = 7; i >= 0; i--) { msg[i] = c & 0xff; c = Math.floor(c / 256); }
  const key = await crypto.subtle.importKey(
    "raw", secret.buffer as ArrayBuffer, { name: "HMAC", hash: "SHA-1" }, false, ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg.buffer as ArrayBuffer));
  const offset = (sig[sig.length - 1] ?? 0) & 0x0f;
  const binary =
    (((sig[offset] ?? 0) & 0x7f) << 24) |
    (((sig[offset + 1] ?? 0) & 0xff) << 16) |
    (((sig[offset + 2] ?? 0) & 0xff) << 8) |
    ((sig[offset + 3] ?? 0) & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

/** Confere o código na janela ±1 período. Devolve o contador usado
    (para gravar e impedir reuso do mesmo código) ou null. */
async function verifyTotpCode(
  secretBase32: string, rawCode: string, lastCounter: number | null,
): Promise<number | null> {
  const code = rawCode.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(Date.now() / 1000 / TOTP_PERIOD_S);
  for (const counter of [current, current - 1, current + 1]) {
    if (lastCounter !== null && counter <= lastCounter) continue;
    const expected = await totpCodeAt(secretBase32, counter);
    if (expected === null) return null;
    let diff = 0;
    for (let i = 0; i < 6; i++) diff |= code.charCodeAt(i) ^ expected.charCodeAt(i);
    if (diff === 0) return counter;
  }
  return null;
}

const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function newRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}
const normalizeRecoveryCode = (code: string) =>
  code.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Gera e grava (só o hash) um novo conjunto de códigos de recuperação,
    apagando os anteriores. Devolve os códigos em texto puro — única vez
    em que eles aparecem. */
async function issueRecoveryCodes(userId: number): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  const now = Date.now();
  const writes: { sql: string; args: (string | number)[] }[] = [
    { sql: "DELETE FROM totp_recovery_codes WHERE user_id = ?", args: [userId] },
  ];
  for (const code of codes) {
    writes.push({
      sql: "INSERT INTO totp_recovery_codes (user_id, code_hash, used_at, created_at) VALUES (?, ?, NULL, ?)",
      args: [userId, await sha256Hex(normalizeRecoveryCode(code)), now],
    });
  }
  await batchExec(writes);
  return codes;
}

/** Consome um código de recuperação válido e não usado. */
async function consumeRecoveryCode(userId: number, rawCode: string): Promise<boolean> {
  const normalized = normalizeRecoveryCode(rawCode);
  if (normalized.length !== 12) return false;
  const rows = await query(
    "UPDATE totp_recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL RETURNING id",
    [Date.now(), userId, await sha256Hex(normalized)],
    (r) => num(r.id),
  );
  return rows.length > 0;
}

const groupSecret = (secret: string) => secret.replace(/(.{4})/g, "$1 ").trim();

/* Limite de tentativas: falhas de login por e-mail e por IP, e
   registros por IP, guardados no banco (instâncias serverless não
   compartilham memória). Janela de 15 min no login, 1 h no registro. */
type ActionContext = {
  ip: string;
  userAgent?: string;
  /** Host da requisição (para o RP ID da passkey). */
  host?: string;
  /** Token da sessão vindo do cookie httpOnly (api/index.ts). */
  sessionToken?: string;
  /** Identificador persistente do aparelho/navegador (cookie
      httpOnly pf_device ou cabeçalho x-device-id; api/index.ts). */
  deviceId?: string;
};
async function countRecentAttempts(key: string, windowMs: number): Promise<number> {
  const cutoff = Date.now() - windowMs;
  // Expurgo por idade a cada consulta, de TODAS as chaves (não só a
  // consultada): chaves de uso único (register:ip:..., login:ip:...)
  // não acumulam para sempre. 24 h cobre a maior janela em uso (1 h).
  await exec("DELETE FROM login_attempts WHERE created_at < ?",
    [Date.now() - 24 * 60 * 60 * 1000]);
  return count(
    "SELECT count(*) AS n FROM login_attempts WHERE key = ? AND created_at >= ?",
    [key, cutoff],
  );
}
async function recordAttempt(key: string) {
  await exec("INSERT INTO login_attempts (key, created_at) VALUES (?, ?)", [key, Date.now()]);
}
async function clearAttempts(key: string) {
  await exec("DELETE FROM login_attempts WHERE key = ?", [key]);
}

/** Limite por usuário para códigos (cupom/licença): só falhas contam,
    na mesma tabela das tentativas de login. Sucesso não zera o
    contador (quem conhece um código válido não ganha passe livre
    para adivinhar outros). */
async function assertCodeAttempts(key: string) {
  if ((await countRecentAttempts(key, 15 * 60 * 1000)) >= 10) {
    throw new Error(
      "Muitas tentativas com código inválido. Aguarde 15 minutos e tente de novo.",
    );
  }
}

/* Suspensão temporária vencida reativa sozinha: limpa motivo/prazo
   no banco e no objeto. Chamado nos caminhos de entrada e na lista
   do admin, para ninguém ficar suspenso além do prazo. */
async function refreshSuspension(user: UserRow): Promise<UserRow> {
  if (user.suspended && user.suspendedUntil !== null
      && user.suspendedUntil <= Date.now()) {
    await exec(
      `UPDATE users SET suspended = 0, suspended_reason = NULL,
              suspended_at = NULL, suspended_until = NULL
       WHERE id = ? AND suspended = 1 AND suspended_until IS NOT NULL
         AND suspended_until <= ?`,
      [user.id, Date.now()],
    );
    user.suspended = false;
    user.suspendedReason = null;
    user.suspendedAt = null;
    user.suspendedUntil = null;
  }
  return user;
}

/* Mensagem de suspensão para a própria pessoa no login (só depois
   da senha correta, para não revelar nada a quem só digita o
   e-mail): motivo + tempo restante ou permanente. */
function suspensionMessage(user: UserRow): string {
  const reason = user.suspendedReason?.trim();
  const base = reason
    ? `Esta conta está suspensa. Motivo: ${reason}`
    : "Esta conta está suspensa. Fale com o administrador.";
  if (user.suspendedUntil === null) {
    return `${base} Suspensão permanente.`;
  }
  const until = new Date(user.suspendedUntil);
  const daysLeft = Math.max(1,
    Math.ceil((user.suspendedUntil - Date.now()) / (24 * 60 * 60 * 1000)));
  return `${base} Suspensão temporária até `
    + `${until.toLocaleDateString("pt-BR")} `
    + `(faltam ${daysLeft} dia${daysLeft === 1 ? "" : "s"}); `
    + "depois disso o acesso volta sozinho.";
}

async function userFromToken(token: string | undefined): Promise<UserRow | null> {
  if (!token) return null;
  // Sessão + usuário numa consulta só (cada ida ao banco custa dezenas
  // de ms; antes eram duas em sequência em toda ação autenticada).
  const row = await queryOne(
    `SELECT s.id AS session_id, s.expires_at AS session_expires_at,
            s.last_seen_at AS session_last_seen_at, u.*
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    [await sha256Hex(token)],
    (r) => ({
      sessionId: num(r.session_id),
      expiresAt: num(r.session_expires_at),
      lastSeenAt: numOrNull(r.session_last_seen_at),
      user: toUserRow(r),
    }),
  );
  if (!row) return null;
  const now = Date.now();
  if (row.expiresAt < now) {
    await exec("DELETE FROM sessions WHERE id = ?", [row.sessionId]);
    return null;
  }
  await refreshSuspension(row.user);
  if (row.user.suspended) return null;
  // Sessão de 7 dias com renovação pelo uso: quem usa o painel não é
  // deslogado; quem some por 7 dias precisa entrar de novo. Renova no
  // máximo uma vez por dia e marca o último uso (a cada 5 min), para
  // não escrever no banco em toda requisição.
  const dayMs = 24 * 60 * 60 * 1000;
  if (row.expiresAt - now < (SESSION_DAYS - 1) * dayMs) {
    await exec(
      "UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE id = ?",
      [now + SESSION_DAYS * dayMs, now, row.sessionId],
    );
  } else if (!row.lastSeenAt || now - row.lastSeenAt > 5 * 60 * 1000) {
    await exec("UPDATE sessions SET last_seen_at = ? WHERE id = ?", [now, row.sessionId]);
  }
  return row.user;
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

/* Step-up (confirmação de senha) para ações sensíveis de passkey e
   backup: uma sessão roubada/esquecida aberta não basta para
   registrar/remover passkey, conectar/desconectar o OneDrive,
   trocar a senha de backup, baixar/restaurar backup ou disparar um
   backup manual. Vale a senha atual da conta informada na ação OU
   uma confirmação feita nesta mesma sessão há no máximo 10 minutos
   (sessions.reauthenticated_at) — é o que permite, por exemplo,
   confirmar uma vez e concluir o registro da passkey (opções +
   registro) sem digitar a senha duas vezes.
   Senha errada conta no limite de tentativas (por conta e por IP,
   mesma tabela do login) e NUNCA cai para o carimbo recente: quem
   digitou errado tenta de novo. */
const STEP_UP_TTL_MS = 10 * 60 * 1000;
const STEP_UP_REQUIRED_MESSAGE =
  "Confirme a senha da sua conta para continuar com esta ação sensível.";

/* Confirmação da senha da conta com limite de tentativas (mesmo
   limitador do step-up): TODA ação que pede a senha atual passa por
   aqui — trocar senha, ligar/desligar 2FA, gerar códigos de
   recuperação, excluir a conta e o step-up. Sem isto, uma sessão
   aberta virava oráculo ilimitado para adivinhar a senha. */
async function verifyPasswordRateLimited(
  user: UserRow, password: string, purpose: string, ctx: ActionContext,
  wrongMessage = "Senha da conta incorreta. Confira e tente de novo.",
): Promise<void> {
  const userKey = `stepup:user:${user.id}`;
  const ipKey = `stepup:ip:${ctx.ip}`;
  const [userFails, ipFails] = await Promise.all([
    countRecentAttempts(userKey, 15 * 60 * 1000),
    countRecentAttempts(ipKey, 15 * 60 * 1000),
  ]);
  if (userFails >= 10 || ipFails >= 30) {
    throw new Error(
      "Muitas tentativas de confirmação. Aguarde 15 minutos e tente de novo.",
    );
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    await Promise.all([recordAttempt(userKey), recordAttempt(ipKey)]);
    await logAudit(user, "confirmacao_senha_falhou", purpose, ctx);
    throw new Error(wrongMessage);
  }
  await clearAttempts(userKey);
}

/* Senha de backup também tem limite próprio de tentativas (conta +
   IP): errar a senha do arquivo repetidamente trava por 15 min. */
async function assertBackupPasswordNotLocked(
  user: UserRow, ctx: ActionContext,
): Promise<void> {
  const [userFails, ipFails] = await Promise.all([
    countRecentAttempts(`backup-pw:user:${user.id}`, 15 * 60 * 1000),
    countRecentAttempts(`backup-pw:ip:${ctx.ip}`, 15 * 60 * 1000),
  ]);
  if (userFails >= 10 || ipFails >= 30) {
    throw new Error(
      "Muitas tentativas com a senha de backup. Aguarde 15 minutos e tente de novo.",
    );
  }
}
async function recordBackupPasswordFailure(
  user: UserRow, ctx: ActionContext,
): Promise<void> {
  await Promise.all([
    recordAttempt(`backup-pw:user:${user.id}`),
    recordAttempt(`backup-pw:ip:${ctx.ip}`),
  ]);
}
async function clearBackupPasswordFailures(user: UserRow): Promise<void> {
  await clearAttempts(`backup-pw:user:${user.id}`);
}
async function withBackupPasswordLimit<T>(
  user: UserRow, ctx: ActionContext, run: () => Promise<T>,
): Promise<T> {
  await assertBackupPasswordNotLocked(user, ctx);
  try {
    const result = await run();
    await clearBackupPasswordFailures(user);
    return result;
  } catch (err) {
    if (err instanceof Error
      && /Senha de backup incorreta/.test(err.message)) {
      await recordBackupPasswordFailure(user, ctx);
      await logAudit(user, "backup_senha_falhou", null, ctx);
    }
    throw err;
  }
}

async function requireStepUp(
  user: UserRow, token: string,
  stepUpPassword: string | undefined,
  purpose: string, ctx: ActionContext,
): Promise<void> {
  const tokenHash = await sha256Hex(token);
  if (stepUpPassword) {
    await verifyPasswordRateLimited(user, stepUpPassword, purpose, ctx);
    await exec(
      "UPDATE sessions SET reauthenticated_at = ? WHERE token_hash = ? AND user_id = ?",
      [Date.now(), tokenHash, user.id],
    );
    await logAudit(user, "confirmacao_senha", purpose, ctx);
    return;
  }
  const row = await queryOne(
    "SELECT reauthenticated_at FROM sessions WHERE token_hash = ? AND user_id = ?",
    [tokenHash, user.id],
    (r) => numOrNull(r.reauthenticated_at),
  );
  if (row !== null && Date.now() - row <= STEP_UP_TTL_MS) return;
  throw new Error(STEP_UP_REQUIRED_MESSAGE);
}

/* Painéis públicos: contas que optaram por deixar os gastos
   públicos (public_expenses = 1), não suspensas. A chave geral do
   admin (public_view_enabled) precisa estar ligada para qualquer
   um aparecer; a máscara vale se a geral OU a da própria conta
   estiver ligada — o visitante nunca vê valor que o dono ou o
   admin mandaram mascarar. */
async function publicExpensesUsers(): Promise<UserRow[]> {
  if (!(await publicViewEnabled())) return [];
  return query(
    `SELECT * FROM users
     WHERE public_expenses = 1 AND suspended = 0
     ORDER BY (role = 'admin') DESC, name COLLATE NOCASE ASC, id ASC
     LIMIT 100`,
    [], toUserRow,
  );
}

type ReadTarget = {
  user: UserRow;
  /** true = painel de outra pessoa (ou visita sem login): só leitura. */
  readOnly: boolean;
  /** Máscara efetiva dos valores neste painel público. */
  masked: boolean;
};

/* Leitura do painel:
   - com publicUserId de outra conta: só se ela optou por gastos
     públicos, não está suspensa e a chave geral está ligada
     (vale logado ou não; é o clique no perfil da página inicial);
   - sem publicUserId e com sessão: a própria conta;
   - sem sessão e sem escolha: o primeiro painel público da lista
     (admin primeiro, como era antes do opt-in por conta).
   Fora disso, nenhum dado sai: erro claro pedindo login. */
async function resolveReadUser(
  sessionUser: UserRow | null,
  publicUserId?: number,
): Promise<ReadTarget> {
  if (publicUserId !== undefined && publicUserId !== sessionUser?.id) {
    if (!(await publicViewEnabled())) {
      throw new Error("Este painel não está público.");
    }
    const owner = await queryOne(
      `SELECT * FROM users
       WHERE id = ? AND public_expenses = 1 AND suspended = 0`,
      [publicUserId], toUserRow,
    );
    if (!owner) throw new Error("Este painel não está público.");
    return {
      user: owner, readOnly: true,
      masked: owner.publicExpensesMaskValues || await publicMaskEnabled(),
    };
  }
  if (sessionUser) {
    return { user: sessionUser, readOnly: false, masked: false };
  }
  const owners = await publicExpensesUsers();
  const owner = owners[0];
  if (!owner) {
    throw new Error("Entre para ver o painel.");
  }
  return {
    user: owner, readOnly: true,
    masked: owner.publicExpensesMaskValues || await publicMaskEnabled(),
  };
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

async function followCounts(userId: number) {
  const row = await queryOne(
    `SELECT (SELECT count(*) FROM follows WHERE followed_id = ?) AS followers,
            (SELECT count(*) FROM follows WHERE follower_id = ?) AS following`,
    [userId, userId],
    (r) => ({ followersCount: num(r.followers), followingCount: num(r.following) }),
  );
  return row ?? { followersCount: 0, followingCount: 0 };
}

async function toUserOut(u: UserRow, includeAccountPrefs = true) {
  const counts = await followCounts(u.id);
  return {
    id: u.id, name: u.name, username: u.username, email: u.email,
    role: u.role, subscriptionStatus: u.subscriptionStatus,
    planId: u.planId,
    planExpiresAt: u.planExpiresAt ? new Date(u.planExpiresAt).toISOString() : null,
    profileVisibility: u.profileVisibility, bio: u.bio,
    publicExpenses: u.publicExpenses,
    publicExpensesMaskValues: u.publicExpensesMaskValues,
    verified: u.verified, socialLinks: u.socialLinks,
    followersCount: counts.followersCount,
    followingCount: counts.followingCount,
    memberSince: new Date(u.createdAt).toISOString(),
    legalAcceptedAt: u.legalAcceptedAt
      ? new Date(u.legalAcceptedAt).toISOString() : null,
    privacyPolicyVersion: u.privacyPolicyVersion,
    cookiesPolicyVersion: u.cookiesPolicyVersion,
    tourSeenAt: u.tourSeenAt ? new Date(u.tourSeenAt).toISOString() : null,
    // Preferências são da própria conta: quando o admin cria/edita
    // outra conta, elas não vão na resposta (filtros salvos podem
    // conter termos de busca da pessoa).
    accountPrefs: includeAccountPrefs ? u.accountPrefs : null,
  };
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
  const writes: { sql: string; args: (string | number)[] }[] = missing.map((c) => ({
    sql: "INSERT INTO categories (user_id, type, name, color, is_default, sort, created_at) VALUES (?, ?, ?, ?, 1, ?, ?)",
    args: [userId, c.type, c.name, c.color, c.sort, now],
  }));
  // Mantém as categorias padrão na ordem canônica (ex.: "Outros" por último).
  for (const [i, def] of DEFAULT_CATEGORIES.entries()) {
    const row = existing.find((c) => c.isDefault && c.type === def.type
      && c.name.trim().toLowerCase() === def.name.toLowerCase());
    if (row && row.sort !== i) {
      writes.push({
        sql: "UPDATE categories SET sort = ? WHERE id = ?",
        args: [i, row.id],
      });
    }
  }
  // Escrita rara (só quando falta categoria padrão), mas em lote para
  // não virar uma fila de idas ao banco.
  if (writes.length > 0) await batchExec(writes);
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

/** Recorrência que não acaba: ao abrir o painel (só o dono, nunca
    na visão pública), cada série recorrente ganha ocorrências
    futuras até ~12 meses à frente, a partir da última existente.
    Idempotente: insere só onde ainda não há ocorrência da série
    naquela data (duas aberturas simultâneas não duplicam). Quem
    excluiu "este e os próximos" desligou o recurring do restante,
    então a série não ressuscita. Ocorrências novas nascem
    pendentes; no máximo 3 meses para trás são repostos (conta
    abandonada por anos não ganha anos de pendências). */
async function renewRecurringSeries(userId: number): Promise<void> {
  const today = saoPauloDateKey(Date.now());
  const horizon = addMonthsToDate(today, 11);
  const floor = addMonthsToDate(today, -3);
  const latest = await query(
    `SELECT t.* FROM transactions t
     WHERE t.user_id = ? AND t.recurring = 1 AND t.series_id IS NOT NULL
       AND t.installment_total IS NULL
       AND t.date = (SELECT MAX(t2.date) FROM transactions t2
                     WHERE t2.user_id = t.user_id
                       AND t2.series_id = t.series_id)
     ORDER BY t.series_id ASC, t.id DESC`,
    [userId], toTxRow,
  );
  const seenSeries = new Set<string>();
  let room = MAX_TRANSACTIONS_PER_USER - await countRows(
    "SELECT COUNT(*) AS n FROM transactions WHERE user_id = ?", [userId],
  );
  const now = Date.now();
  for (const template of latest) {
    if (!template.seriesId || seenSeries.has(template.seriesId)) continue;
    seenSeries.add(template.seriesId);
    for (let k = 1; k <= 24 && room > 0; k++) {
      const date = addMonthsToDate(template.date, k);
      if (date > horizon) break;
      if (date < floor) continue;
      const inserted = await query(
        `INSERT INTO transactions
           (user_id, type, amount_cents, date, category_id, description,
            recurring, series_id, status, installment_current,
            installment_total, payment_method, card_label, caixinha_id,
            source_caixinha_id, source_caixinha_cents, trip_id, created_at, updated_at)
         SELECT ?, ?, ?, ?, ?, ?, 1, ?, 'pendente', NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE NOT EXISTS (
           SELECT 1 FROM transactions
           WHERE user_id = ? AND series_id = ? AND date = ?)
         RETURNING id`,
        [userId, template.type, template.amountCents, date,
         template.categoryId, template.description, template.seriesId,
         template.paymentMethod, template.cardLabel, template.caixinhaId,
         template.sourceCaixinhaId, template.sourceCaixinhaCents, template.tripId, now, now, userId, template.seriesId, date],
        (r) => num(r.id),
      );
      if (inserted.length > 0) room--;
    }
  }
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
    caixinhaId: r.caixinhaId, sourceCaixinhaId: r.sourceCaixinhaId,
    sourceCaixinhaCents: r.sourceCaixinhaCents, tripId: r.tripId,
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
  if (y < 1900 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const dateField = z.string().regex(dateRe, "Data inválida.")
  .refine(isValidDateString, "Data inválida.");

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
  sourceCaixinhaId?: number | null;
  sourceCaixinhaCents?: number | null;
}): CaixinhaEffect | null {
  if (tx.status !== "pago") return null;
  // Pix com dinheiro da caixinha (v29/v30): o lançamento já mexe no
  // saldo total uma vez; aqui só ajusta a composição — despesa abate
  // a caixinha, receita soma nela, pelo valor informado (parcial ou
  // inteiro), sem duplicar. Nunca coexiste com caixinhaId (validado).
  if (tx.sourceCaixinhaId != null) {
    const cents = Math.min(tx.sourceCaixinhaCents ?? tx.amountCents, tx.amountCents);
    if (cents <= 0) return null;
    return {
      caixinhaId: tx.sourceCaixinhaId,
      deltaCents: tx.type === "despesa" ? -cents : cents,
    };
  }
  if (tx.caixinhaId === null) return null;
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
    if (cx.grossUnknown) {
      // Só líquido informado: o saldo real é o líquido — saída maior
      // que ele é recusada (strict) ou para no zero (exclusões), e o
      // bruto interno continua igual ao líquido.
      const netCents = cx.netCents + delta;
      if (netCents < 0) {
        if (strict) {
          throw new Error(
            `A saída é maior que o saldo da caixinha "${cx.name}". ` +
            "Confira o valor ou atualize o saldo da caixinha antes.",
          );
        }
        plan.push({ id: cx.id, grossCents: 0, netCents: 0 });
        continue;
      }
      plan.push({ id: cx.id, grossCents: netCents, netCents });
      continue;
    }
    const grossCents = cx.grossCents + delta;
    if (grossCents < 0) {
      if (strict) {
        throw new Error(
          `A saída é maior que o saldo da caixinha "${cx.name}". ` +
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
/** Caixinha do Pix: despesa saiu dela, receita entrou nela; só no
    Pix fora de Investimentos (lá o vínculo já é aporte/resgate).
    Valor parcial opcional: null = inteiro; precisa caber no valor. */
async function validateSourceCaixinha(
  userId: number, cat: CatRow, type: "receita" | "despesa",
  paymentMethod: PaymentMethod | null, sourceCaixinhaId: number | null,
  sourceCaixinhaCents: number | null, amountCents: number,
): Promise<{ id: number | null; cents: number | null }> {
  if (sourceCaixinhaId === null) {
    if (sourceCaixinhaCents !== null) {
      throw new Error("Escolha a caixinha para informar quanto mexeu nela.");
    }
    return { id: null, cents: null };
  }
  if (paymentMethod !== "Pix" || isInvestimentos(cat)) {
    throw new Error(
      "Caixinha no Pix vale fora da categoria Investimentos. " +
      "Confira a forma de pagamento.",
    );
  }
  if (sourceCaixinhaCents !== null
    && (sourceCaixinhaCents <= 0 || sourceCaixinhaCents > amountCents)) {
    throw new Error(
      type === "despesa"
        ? "Quanto saiu da caixinha precisa ser maior que zero e no máximo o valor do Pix."
        : "Quanto foi para a caixinha precisa ser maior que zero e no máximo o valor do Pix.",
    );
  }
  const cx = await ownCaixinha(userId, sourceCaixinhaId);
  if (!cx) throw new Error("Caixinha não encontrada.");
  return { id: cx.id, cents: sourceCaixinhaCents };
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
  let nextY = closeY, nextM = closeM + 1;
  if (nextM > 12) { nextM = 1; nextY += 1; }
  const nextClosingDate = clampedDate(nextY, nextM, closingDay);
  const nextCycleStart = addDaysKey(closingDate, startOffset);
  const nextCycleEnd = addDaysKey(nextClosingDate, endOffset);
  const nextDueDate = dueDateFor(closingDay, dueDay, nextY, nextM);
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
    nextCycleStart, nextCycleEnd, nextClosingDate, nextDueDate,
    payableClosed,
    payableCycleStart: payableClosed ? prevCycleStart : cycleStart,
    payableCycleEnd: payableClosed ? prevCycleEnd : cycleEnd,
    payableDueDate: payableClosed ? prevDueDate : dueDate,
    daysToPayableDue: payableClosed
      ? daysToPrevDue : diffDaysKey(todayKey, dueDate),
  };
}

/* ---------------- Pagamento de fatura ----------------
   Pagar a fatura NÃO cria lançamento: as compras no crédito já
   entraram como despesa na data da compra. O pagamento é um registro
   à parte (card_invoice_payments) que zera o ciclo pago — a fatura
   a pagar passa a ser a do mês seguinte — e, quando quita o ciclo,
   marca as compras dele que ainda estavam pendentes como pagas.
   Pagamento parcial soma no ciclo e o restante continua a pagar. */
type CardPaymentRow = {
  id: number; cardId: number;
  cycleStart: string; cycleEnd: string; dueDate: string;
  amountCents: number; paidDate: string;
  sourceMethod: string | null; sourceLabel: string | null;
  /** Caixinha de onde saiu o dinheiro (v29); null = conta comum. */
  caixinhaId: number | null;
  /** Quanto saiu dela (v30); null = valor inteiro. */
  caixinhaCents: number | null;
  /** Quanto abateu das parcelas anteriores (para desfazer). */
  pendingCoveredCents: number;
  /** Compras pendentes baixadas por este pagamento (para desfazer). */
  markedPaidIds: number[];
};
const toCardPaymentRow = (r: Record<string, unknown>): CardPaymentRow => ({
  id: num(r.id), cardId: num(r.card_id),
  cycleStart: String(r.cycle_start), cycleEnd: String(r.cycle_end),
  dueDate: String(r.due_date), amountCents: num(r.amount_cents),
  paidDate: String(r.paid_date),
  sourceMethod: r.source_method ? String(r.source_method) : null,
  sourceLabel: r.source_label ? String(r.source_label) : null,
  caixinhaId: numOrNull(r.caixinha_id),
  caixinhaCents: numOrNull(r.caixinha_cents),
  pendingCoveredCents: num(r.pending_covered_cents),
  markedPaidIds: (() => {
    try {
      const v = JSON.parse(String(r.marked_paid_ids ?? "[]")) as unknown;
      return Array.isArray(v)
        ? v.filter((x): x is number => Number.isInteger(x) && (x as number) > 0)
        : [];
    } catch { return []; }
  })(),
});
const ownCardPayments = (userId: number) =>
  query(
    `SELECT * FROM card_invoice_payments WHERE user_id = ?
     ORDER BY paid_date DESC, id DESC`,
    [userId], toCardPaymentRow,
  );

type InvoiceCycleInfo = {
  key: "anterior" | "atual" | "proxima";
  cycleStart: string; cycleEnd: string; dueDate: string;
  totalCents: number; count: number; paidCents: number;
  /** Restante das compras do ciclo (sem parcelas anteriores à mão). */
  remainingCents: number;
};

/** Monta os ciclos anterior/atual/próximo de um cartão com totais das
    compras e pagamentos já registrados, e escolhe a fatura a pagar:
    a do próximo vencimento ainda não quitada. Quitada a fechada que
    aguardava vencimento, assume a atual aberta; quitada também a
    atual (pagamento antecipado), assume a do mês seguinte. As
    parcelas anteriores informadas à mão somam só na fatura a pagar
    (uma vez) e saem do cartão quando o pagamento as cobre. */
function invoiceCycles(
  card: CardRow,
  cycle: ReturnType<typeof cardCycle>,
  totals: { prev: [number, number]; current: [number, number]; next: [number, number] },
  payments: CardPaymentRow[],
) {
  const paidOf = (start: string, end: string) => payments
    .filter((pay) => pay.cardId === card.id
      && pay.cycleStart === start && pay.cycleEnd === end)
    .reduce((sum, pay) => sum + pay.amountCents, 0);
  const make = (
    key: InvoiceCycleInfo["key"], cycleStart: string, cycleEnd: string,
    dueDate: string, [totalCents, count]: [number, number],
  ): InvoiceCycleInfo => {
    const paidCents = paidOf(cycleStart, cycleEnd);
    return {
      key, cycleStart, cycleEnd, dueDate, totalCents, count, paidCents,
      remainingCents: Math.max(0, totalCents - paidCents),
    };
  };
  const prev = make("anterior", cycle.prevCycleStart, cycle.prevCycleEnd,
    cycle.prevDueDate, totals.prev);
  const current = make("atual", cycle.cycleStart, cycle.cycleEnd,
    cycle.dueDate, totals.current);
  const next = make("proxima", cycle.nextCycleStart, cycle.nextCycleEnd,
    cycle.nextDueDate, totals.next);
  // Candidatas em ordem de vencimento: a anterior só enquanto o
  // vencimento dela não passou (depois é presumida paga, como antes);
  // ciclo zerado por pagamento sai da fila e o seguinte assume.
  const candidates = cycle.payableClosed ? [prev, current, next] : [current, next];
  const payable = candidates.find(
    (c) => c.remainingCents + card.pendingPreviousCents > 0,
  ) ?? next;
  const approxPayableCents = payable.remainingCents + card.pendingPreviousCents;
  // Devido total (limite usado): restante dos ciclos da fila até a
  // fatura a pagar, inclusive, + parcelas anteriores à mão.
  const owedCents = candidates
    .slice(0, candidates.indexOf(payable) + 1)
    .reduce((sum, c) => sum + c.remainingCents, 0)
    + card.pendingPreviousCents;
  const lastPayment = payments.find((pay) => pay.cardId === card.id) ?? null;
  return { prev, current, next, payable, approxPayableCents, owedCents, lastPayment };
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


/* ---------------- Parcelamentos abertos ----------------
   Compras parceladas ainda em andamento: agrupa as parcelas da mesma
   compra pelo series_id (criado ao lançar parcelado). Lançamentos
   antigos/importados sem série são agrupados por descrição + nº de
   parcelas + categoria + forma/cartão, com valor de parcela igual
   (tolerância de 1 centavo do resto da divisão) e sem repetir o nº
   da parcela no mesmo grupo — assim duas compras iguais em meses
   diferentes não viram uma só. Compra quitada (todas pagas) fica de
   fora. O comprometido soma as parcelas pendentes; as parcelas de
   faturas anteriores informadas à mão nos cartões (parcelamentos
   que não estão nos lançamentos) vão numa linha separada, sem
   misturar com o total do painel. */
function buildOpenInstallments(
  rows: TxRow[], catById: Map<number, CatRow>, cards: CardRow[], todayKey: string,
) {
  const sorted = [...rows].sort((a, b) =>
    a.date.localeCompare(b.date)
    || (a.installmentCurrent ?? 0) - (b.installmentCurrent ?? 0)
    || a.id - b.id);
  const groups: TxRow[][] = [];
  const bySeries = new Map<string, TxRow[]>();
  const fallback = new Map<string, TxRow[][]>();
  for (const r of sorted) {
    if (r.seriesId) {
      let group = bySeries.get(r.seriesId);
      if (!group) { group = []; bySeries.set(r.seriesId, group); groups.push(group); }
      group.push(r);
      continue;
    }
    const key = [
      normalizeText(r.description), r.installmentTotal ?? 0, r.categoryId,
      r.paymentMethod ?? "", normalizeCardText(r.cardLabel ?? ""),
    ].join("|");
    const candidates = fallback.get(key) ?? [];
    let group = candidates.find((g) =>
      Math.abs((g[0]?.amountCents ?? 0) - r.amountCents) <= 1
      && (r.installmentCurrent === null
        || !g.some((x) => x.installmentCurrent === r.installmentCurrent)));
    if (!group) {
      group = [];
      candidates.push(group);
      fallback.set(key, candidates);
      groups.push(group);
    }
    group.push(r);
  }

  const purchases = groups.flatMap((group) => {
    const items = [...group].sort((a, b) =>
      a.date.localeCompare(b.date)
      || (a.installmentCurrent ?? 0) - (b.installmentCurrent ?? 0)
      || a.id - b.id);
    const pending = items.filter((r) => r.status === "pendente");
    if (pending.length === 0) return []; // quitada: fora da lista
    const paid = items.filter((r) => r.status === "pago");
    const first = items[0];
    const next = pending[0];
    if (!first || !next) return [];
    const totalInstallments = Math.max(
      ...items.map((r) => r.installmentTotal ?? 0), items.length,
    );
    const totalCents = items.reduce((sum, r) => sum + r.amountCents, 0);
    const paidCents = paid.reduce((sum, r) => sum + r.amountCents, 0);
    const remainingCents = pending.reduce((sum, r) => sum + r.amountCents, 0);
    const overdue = pending.filter((r) => r.date < todayKey);
    const cat = catById.get(first.categoryId);
    const cardId = first.paymentMethod === "Cartão de Crédito"
      ? attributeCardId(cards, first.cardLabel) : null;
    return [{
      /** Chave estável do grupo (série ou primeiro lançamento). */
      id: first.seriesId ?? `tx-${first.id}`,
      description: first.description || cat?.name || "Compra parcelada",
      categoryId: first.categoryId,
      categoryName: cat?.name ?? "Sem categoria",
      categoryColor: cat?.color ?? "#64748B",
      paymentMethod: first.paymentMethod,
      cardLabel: first.cardLabel,
      /** Cartão cadastrado dono das parcelas, quando identificado. */
      cardName: cards.find((c) => c.id === cardId)?.name ?? null,
      totalCents,
      monthlyCents: next.amountCents,
      paidCount: paid.length,
      remainingCount: pending.length,
      totalInstallments,
      recordedCount: items.length,
      paidCents,
      remainingCents,
      nextDueDate: next.date,
      nextInstallmentCurrent: next.installmentCurrent,
      lastInstallmentDate: items[items.length - 1]?.date ?? next.date,
      firstInstallmentDate: first.date,
      overdueCount: overdue.length,
      overdueCents: overdue.reduce((sum, r) => sum + r.amountCents, 0),
      progressPct: totalInstallments > 0
        ? Math.round((paid.length / totalInstallments) * 1000) / 10 : 0,
    }];
  }).sort((a, b) =>
    a.nextDueDate.localeCompare(b.nextDueDate)
    || b.remainingCents - a.remainingCents);

  // Comprometido nos próximos 12 meses a partir do mês atual;
  // parcela pendente já vencida entra no mês atual (é para já).
  const currentMonth = todayKey.slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => ({
    month: shiftMonth(currentMonth, i), amountCents: 0, count: 0,
  }));
  let beyond12MonthsCents = 0;
  for (const group of groups) {
    for (const r of group) {
      if (r.status !== "pendente") continue;
      // Só compras em aberto entram (grupo quitado não tem pendente).
      const month = r.date.slice(0, 7);
      const idx = months.findIndex((m) => m.month === month);
      if (idx >= 0) {
        const cell = months[idx];
        if (cell) { cell.amountCents += r.amountCents; cell.count += 1; }
      } else if (month < currentMonth) {
        const cell = months[0];
        if (cell) { cell.amountCents += r.amountCents; cell.count += 1; }
      } else {
        beyond12MonthsCents += r.amountCents;
      }
    }
  }

  const manualPendingPrevious = cards
    .filter((c) => c.pendingPreviousCents > 0)
    .map((c) => ({
      cardId: c.id, cardName: c.name, amountCents: c.pendingPreviousCents,
    }));
  const manualTotal = manualPendingPrevious
    .reduce((sum, c) => sum + c.amountCents, 0);
  const totalCommittedCents = purchases
    .reduce((sum, p) => sum + p.remainingCents, 0);
  return {
    purchases,
    summary: {
      openCount: purchases.length,
      totalCommittedCents,
      overdueCents: purchases.reduce((sum, p) => sum + p.overdueCents, 0),
      nextDueDate: purchases[0]?.nextDueDate ?? null,
      months,
      beyond12MonthsCents,
      manualPendingPrevious,
      manualPendingPreviousCents: manualTotal,
      grandTotalCommittedCents: totalCommittedCents + manualTotal,
    },
  };
}

/* ---------------- Importar fatura/extrato (CSV) com conciliação -----
   Aceita os CSVs comuns: fatura do Nubank (date,category,title,amount,
   valor positivo = compra, negativo = pagamento/estorno), extrato do
   Nubank (Data,Valor,Identificador,Descrição, valor com sinal) e
   extrato do Itaú (data;histórico;valor, dd/mm/aaaa e decimal com
   vírgula), além de CSV genérico com colunas de data/descrição/valor
   (separador ; , ou tab, aspas, R$, valor negativo ou entre parênteses).
   Cada linha é conciliada com os lançamentos existentes (mesmo tipo e
   valor, data próxima e descrição parecida): o que já está lançado vem
   marcado como "já lançado" e só o que falta é oferecido para importar,
   com categoria e forma de pagamento sugeridas e editáveis na prévia.
   A importação em si reaproveita importTransactions, então reimportar
   o mesmo arquivo não duplica. */

type StatementSource = "auto" | "nubank-fatura" | "nubank-extrato" | "itau-extrato" | "generico";

function normalizeText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/** Divide uma linha CSV respeitando aspas duplas ("" = aspas escapadas). */
function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cell.trim());
      cell = "";
    } else cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

function detectDelimiter(line: string): string {
  let best = ",";
  let bestCount = -1;
  for (const d of [";", ",", "\t"]) {
    let count = 0;
    let inQuotes = false;
    for (const ch of line) {
      if (ch === '"') inQuotes = !inQuotes;
      else if (!inQuotes && ch === d) count++;
    }
    if (count > bestCount) { bestCount = count; best = d; }
  }
  return best;
}

/** Valor monetário pt-BR/en para centavos com sinal; null se inválido.
    Aceita "1.234,56", "-45,90", "R$ 230,00", "(45,90)", "1234.56". */
function parseStatementAmount(raw: string): number | null {
  let s = raw.trim().replace(/R\$/gi, "").replace(/\s/g, "");
  if (!s) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (s.endsWith("-")) { sign = -1; s = s.slice(0, -1); }
  if (s.startsWith("-")) { sign = -1; s = s.slice(1); }
  if (s.startsWith("+")) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s)) return null;
  let normalized: string;
  if (s.includes(",")) {
    // Decimal com vírgula: pontos são separadores de milhar.
    normalized = s.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    normalized = s.replace(/\./g, ""); // só milhar, sem centavos
  } else {
    normalized = s;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return sign * Math.round(value * 100);
}

/** Data dd/mm/aaaa, dd-mm-aaaa ou aaaa-mm-dd para AAAA-MM-DD. */
function parseStatementDate(raw: string): string | null {
  const s = raw.trim();
  let y = 0, m = 0, d = 0;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (match) { y = Number(match[1]); m = Number(match[2]); d = Number(match[3]); }
  else {
    match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(s);
    if (!match) return null;
    d = Number(match[1]); m = Number(match[2]); y = Number(match[3]);
    if (y < 100) y += 2000;
  }
  const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isValidDateString(key) ? key : null;
}

const STATEMENT_CATEGORY_HINTS: { type: "receita" | "despesa"; words: string[]; category: string }[] = [
  { type: "despesa", words: ["ifood", "99food", "99 food", "rappi", "restaurante", "lanche", "pizza", "hamburguer", "delivery"], category: "App Delivery" },
  { type: "despesa", words: ["mercado", "supermercado", "atacadao", "assai", "carrefour", "pao de acucar", "hortifruti"], category: "Mercado" },
  { type: "despesa", words: ["uber", "99app", "99 *", "cabify", "onibus", "metro", "bilhete unico", "posto", "combustivel", "estacionamento", "pedagio"], category: "Transporte" },
  { type: "despesa", words: ["farmacia", "drogaria", "drogasil", "hospital", "clinica", "dentista", "laboratorio"], category: "Saúde" },
  { type: "despesa", words: ["netflix", "spotify", "amazon prime", "hbo", "disney", "youtube premium", "apple.com", "google play", "assinatura"], category: "Assinaturas" },
  { type: "despesa", words: ["escola", "faculdade", "curso", "udemy", "alura", "livraria"], category: "Educação" },
  { type: "despesa", words: ["aluguel", "condominio", "imobiliaria"], category: "Moradia" },
  { type: "despesa", words: ["energia", "enel", "sabesp", "agua", "internet", "vivo", "claro", "tim ", "telefone"], category: "Contas da casa" },
  { type: "despesa", words: ["imposto", "darf", "ipva", "iptu", "taxa"], category: "Impostos e taxas" },
  { type: "despesa", words: ["petshop", "veterinar", "racao"], category: "Pets" },
  { type: "despesa", words: ["salao", "barbearia", "cosmetico", "perfumaria"], category: "Cuidados pessoais" },
  { type: "receita", words: ["salario", "pagamento de salario", "folha de pagamento", "13o salario", "decimo terceiro"], category: "Salário" },
  { type: "receita", words: ["rendimento", "juros", "dividendo", "resgate"], category: "Investimentos" },
  { type: "receita", words: ["freelance", "freela"], category: "Freelance / extras" },
];

function guessStatementPayment(
  description: string, source: Exclude<StatementSource, "auto">,
): { paymentMethod: PaymentMethod | null; cardLabel: string | null } {
  const d = normalizeText(description);
  const bank = ["itau", "nubank", "bradesco", "santander", "caixa", "banco do brasil", "inter", "c6"]
    .find((b) => d.includes(b));
  const bankLabel = bank
    ? bank.replace(/\b\w/g, (c) => c.toUpperCase()).replace("Itau", "Itaú")
    : null;
  if (d.includes("pix")) return { paymentMethod: "Pix", cardLabel: null };
  if (d.includes("boleto")) return { paymentMethod: "Boleto", cardLabel: null };
  if (/\b(ted|doc|transferencia|transf)\b/.test(d)) {
    return { paymentMethod: "Transferência bancária", cardLabel: bankLabel };
  }
  if (d.includes("saque") || d.includes("dinheiro")) {
    return { paymentMethod: "Dinheiro", cardLabel: null };
  }
  if (d.includes("vale refeicao") || d.includes("alelo") || d.includes("sodexo") || /\bvr\b/.test(d)) {
    return { paymentMethod: "Cartão Corp (VR)", cardLabel: null };
  }
  if (d.includes("debito")) {
    return { paymentMethod: "Cartão de Débito", cardLabel: bankLabel };
  }
  if (d.includes("credito") || d.includes("fatura")) {
    return { paymentMethod: "Cartão de Crédito", cardLabel: bankLabel };
  }
  if (source === "nubank-fatura") {
    return { paymentMethod: "Cartão de Crédito", cardLabel: "Nubank" };
  }
  return { paymentMethod: null, cardLabel: null };
}

/** Similaridade 0..1 entre descrições (tokens em comum). */
function descriptionSimilarity(a: string, b: string): number {
  const tokens = (s: string) => new Set(
    normalizeText(s).split(/[^a-z0-9]+/).filter((t) => t.length > 2),
  );
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common++;
  const na = normalizeText(a);
  const nb = normalizeText(b);
  const contains = na.length > 3 && nb.length > 3 && (na.includes(nb) || nb.includes(na));
  return Math.min(1, common / Math.max(ta.size, tb.size) + (contains ? 0.3 : 0));
}

type ParsedStatementRow = {
  date: string; description: string; amountCents: number;
  type: "receita" | "despesa"; fileCategory: string | null;
};

function parseStatementCsv(
  text: string, hint: StatementSource,
): { source: Exclude<StatementSource, "auto">; rows: ParsedStatementRow[]; skippedRows: number } {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r\n|\r|\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) throw new Error("O arquivo está vazio. Cole o CSV da fatura/extrato e tente de novo.");

  // Cabeçalho pode vir depois de linhas de preâmbulo (extrato do Itaú).
  let headerIdx = -1;
  let delimiter = ",";
  let header: string[] = [];
  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const line = lines[i] ?? "";
    const d = detectDelimiter(line);
    const cells = splitCsvLine(line, d).map(normalizeText);
    const hasDate = cells.some((c) => ["data", "date", "dia"].includes(c));
    const hasAmount = cells.some((c) =>
      ["valor", "amount", "quantia", "credito", "debito"].includes(c));
    if (hasDate && hasAmount) { headerIdx = i; delimiter = d; header = cells; break; }
  }
  if (headerIdx < 0) {
    // Sem cabeçalho reconhecível: tenta ler cada linha como
    // data;descrição;valor (detectando o separador na primeira linha).
    delimiter = detectDelimiter(lines[0] ?? "");
  }

  const col = (names: string[]) => header.findIndex((h) => names.includes(h));
  const dateCol = col(["data", "date", "dia"]);
  const descCol = col(["descricao", "description", "titulo", "title", "lancamento", "historico", "detalhe", "estabelecimento"]);
  const amountCol = col(["valor", "amount", "quantia"]);
  const creditCol = col(["credito"]);
  const debitCol = col(["debito"]);
  const categoryCol = col(["categoria", "category"]);

  let source: Exclude<StatementSource, "auto">;
  if (hint !== "auto") source = hint;
  else if (header.includes("title") || header.includes("titulo")) source = "nubank-fatura";
  else if (header.includes("identificador")) source = "nubank-extrato";
  else if (delimiter === ";") source = "itau-extrato";
  else source = "generico";

  const rows: ParsedStatementRow[] = [];
  let skippedRows = 0;
  const startLine = headerIdx >= 0 ? headerIdx + 1 : 0;
  for (let i = startLine; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i] ?? "", delimiter);
    if (cells.length < 2) { skippedRows++; continue; }

    let dateRaw = "";
    let description = "";
    let signedCents: number | null = null;
    let fileCategory: string | null = null;

    if (headerIdx >= 0) {
      dateRaw = dateCol >= 0 ? (cells[dateCol] ?? "") : "";
      description = descCol >= 0 ? (cells[descCol] ?? "") : "";
      fileCategory = categoryCol >= 0 && cells[categoryCol] ? (cells[categoryCol] ?? null) : null;
      if (amountCol >= 0) {
        signedCents = parseStatementAmount(cells[amountCol] ?? "");
      } else if (creditCol >= 0 || debitCol >= 0) {
        const credit = creditCol >= 0 ? parseStatementAmount(cells[creditCol] ?? "") : null;
        const debit = debitCol >= 0 ? parseStatementAmount(cells[debitCol] ?? "") : null;
        if (credit !== null || debit !== null) {
          signedCents = Math.abs(credit ?? 0) - Math.abs(debit ?? 0);
        }
      }
      if (!description) {
        // Sem coluna de descrição: junta as células que sobraram.
        description = cells
          .filter((_, idx) => ![dateCol, amountCol, creditCol, debitCol, categoryCol].includes(idx))
          .join(" ").trim();
      }
    } else {
      // Sem cabeçalho: primeira célula com data, última com valor.
      const dateIdx = cells.findIndex((c) => parseStatementDate(c) !== null);
      let amountIdx = -1;
      for (let j = cells.length - 1; j >= 0; j--) {
        if (j !== dateIdx && parseStatementAmount(cells[j] ?? "") !== null) { amountIdx = j; break; }
      }
      if (dateIdx < 0 || amountIdx < 0) { skippedRows++; continue; }
      dateRaw = cells[dateIdx] ?? "";
      signedCents = parseStatementAmount(cells[amountIdx] ?? "");
      description = cells
        .filter((_, idx) => idx !== dateIdx && idx !== amountIdx)
        .join(" ").trim();
    }

    const date = parseStatementDate(dateRaw);
    const descNorm = normalizeText(description);
    if (!date || signedCents === null || signedCents === 0) { skippedRows++; continue; }
    // Linhas de saldo/total do extrato não são lançamentos.
    if (/^(saldo|total)\b/.test(descNorm)) { skippedRows++; continue; }

    // Fatura: positivo é compra (despesa), negativo é pagamento/estorno.
    // Extrato: negativo sai (despesa), positivo entra (receita).
    const type: "receita" | "despesa" = source === "nubank-fatura"
      ? (signedCents > 0 ? "despesa" : "receita")
      : (signedCents < 0 ? "despesa" : "receita");
    if (Math.abs(signedCents) > MAX_CENTS) { skippedRows++; continue; }
    rows.push({
      date,
      description: description.replace(/\s+/g, " ").trim().slice(0, 200),
      amountCents: Math.abs(signedCents),
      type,
      fileCategory,
    });
    if (rows.length > 5000) {
      throw new Error("O arquivo tem lançamentos demais (máximo de 5.000 por importação). Divida em arquivos menores.");
    }
  }
  if (rows.length === 0) {
    throw new Error("Não encontrei lançamentos nesse CSV. Confira se é a fatura/extrato em CSV (data, descrição e valor) e tente de novo.");
  }
  return { source, rows, skippedRows };
}

/* ---------------- Ações ---------------- */

type Handler = (args: never, ctx: ActionContext) => Promise<unknown>;

function defineAction<S extends z.ZodTypeAny>(
  schema: S,
  handler: (args: z.infer<S>, ctx: ActionContext) => Promise<unknown>,
): Handler {
  return async (raw: never, ctx: ActionContext) => {
    const parsed = schema.safeParse(raw ?? {});
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      throw new Error(first?.message ?? "Dados inválidos.");
    }
    return handler(parsed.data, ctx);
  };
}

/* ---------------- Planos, cupons, licenças e tickets ---------------- */

/* Recursos por plano (schema v21): interruptores do admin por plano
   com trava real no servidor. As chaves são fixas; o catálogo abaixo
   é a fonte dos rótulos/descrições em pt-BR exibidos na tela de
   planos comparativos e nos interruptores do admin.
   Padrão pelo preço (migração única em db.ts e plano novo sem
   entitlements): grátis = simulador, importar extrato e dividir
   conta; intermediário (> 0 e < R$ 30,00) = tudo menos gastos
   públicos (vitrine pública é o recurso premium); R$ 30,00+ = tudo.
   Admin nunca é barrado. Sem plano, plano vencido/inativo ou
   assinatura atrasada: vale o plano gratuito ativo de menor ordem
   (ou o padrão grátis, se não houver plano gratuito ativo).
   Leitura de dado que já existe nunca é barrada (não sequestra
   dado de quem perdeu o plano): a trava é em criar/usar o recurso. */
const ENTITLEMENT_KEYS = [
  "exportacao", "relatorios", "caixinhas", "faturas", "gastos_publicos",
  "dividir_conta", "assinaturas", "simulador", "viagem", "importar_foto",
  "importar_extrato",
  // Schema v26: termômetro de liberdade, cofre do "quase comprei",
  // previsão de fatura, mapa de vazamentos, desafio a dois,
  // cápsula do tempo e modo salário.
  "termometro", "cofre_quase", "previsao_fatura", "vazamentos",
  "desafio_dois", "capsula_tempo", "modo_salario", "dia_perfeito",
  // Schema v27: preço em horas de vida e árvore do patrimônio.
  "horas_vida", "arvore_patrimonio",
  // Recursos reais que faltavam no catálogo.
  "orcamentos", "metas", "calendario", "parcelamentos", "perfil_publico",
  // Fase 3 das 45 melhorias: central financeira.
  "central_financeira",
  // Fase 4: organização avançada.
  "organizacao",
  // Expansão Meryw: sugestões aprovadas 1–15, 18–30, 33–47, 98–100.
  "expansao",
] as const;
type EntitlementKey = (typeof ENTITLEMENT_KEYS)[number];
type Entitlements = Record<EntitlementKey, boolean>;
const ENTITLEMENT_CATALOG: { key: EntitlementKey; label: string; description: string }[] = [
  { key: "exportacao", label: "Exportação", description: "Exportar seus lançamentos em planilha/arquivo." },
  { key: "relatorios", label: "Relatórios e ano em revista", description: "Fechamento do ano, categorias campeãs e médias mensais." },
  { key: "caixinhas", label: "Caixinhas", description: "Cadastrar caixinhas e acompanhar o rendimento estimado." },
  { key: "faturas", label: "Faturas de cartão", description: "Cadastrar cartões e acompanhar fechamento e vencimento da fatura." },
  { key: "gastos_publicos", label: "Gastos públicos", description: "Deixar seu painel público na página inicial, por sua escolha." },
  { key: "dividir_conta", label: "Dividir conta", description: "Dividir uma conta com outra pessoa pelo @, com aceite dela." },
  { key: "assinaturas", label: "Radar de assinaturas", description: "Recorrências, aumento de preço, próximas cobranças, total anual e ajuda para cancelar ou lembrar." },
  { key: "simulador", label: "Simuladores avançados (trava de tela)", description: "Guardar/investir, compra parcelada, objetivo, quitar dívida e impacto no orçamento antes de decidir. O cálculo acontece no aparelho: é uma trava de tela do aplicativo, não uma trava no servidor." },
  { key: "viagem", label: "Modo viagem", description: "Orçamento da viagem com os gastos vinculados e o que resta." },
  { key: "importar_foto", label: "Importar por foto (trava de tela)", description: "Fotografar um comprovante/extrato e revisar os lançamentos lidos no aparelho. A leitura (OCR) acontece no aparelho e a foto não é enviada: é uma trava de tela do aplicativo, não uma trava no servidor." },
  { key: "importar_extrato", label: "Importar extrato", description: "Importar fatura/extrato em arquivo com conciliação dos lançamentos." },
  { key: "termometro", label: "Termômetro de liberdade", description: "Quantos dias você viveria sem salário com o que tem guardado." },
  { key: "cofre_quase", label: "Cofre do quase comprei", description: "Registrar compras que você desistiu e ver quanto economizou." },
  { key: "previsao_fatura", label: "Previsão de fatura", description: "Estimativa de como a fatura atual deve fechar, pelo seu ritmo de gasto." },
  { key: "vazamentos", label: "Mapa de vazamentos", description: "Gastos pequenos repetidos que somam muito no mês." },
  { key: "desafio_dois", label: "Desafio a dois", description: "Meta de economia compartilhada com outra pessoa pelo @." },
  { key: "capsula_tempo", label: "Cápsula do tempo", description: "Previsão guardada que só é revelada na data escolhida." },
  { key: "modo_salario", label: "Modo salário", description: "Sugestão de divisão do salário quando ele cai, pelo seu histórico." },
  { key: "dia_perfeito", label: "Dia perfeito", description: "Montar seu dia ideal item a item e ver quanto ele custa." },
  { key: "horas_vida", label: "Preço em horas de vida", description: "Cada compra convertida em horas do seu trabalho, pela sua renda e jornada." },
  { key: "arvore_patrimonio", label: "Árvore do patrimônio", description: "Seu patrimônio como uma árvore: galho por caixinha, floresce ou murcha conforme o mês." },
  { key: "orcamentos", label: "Orçamentos por categoria", description: "Definir teto mensal por categoria e acompanhar o uso." },
  { key: "metas", label: "Metas e conquistas", description: "Criar metas de economia e acompanhar conquistas." },
  { key: "calendario", label: "Calendário financeiro", description: "Vencimentos e lançamentos organizados no calendário do mês." },
  { key: "parcelamentos", label: "Parcelamentos abertos", description: "Compras parceladas em andamento, restante e próxima parcela." },
  { key: "perfil_publico", label: "Perfil público de membro", description: "Aparecer na busca de membros com nome, @ e bio (sem finanças)." },
  { key: "central_financeira", label: "Central financeira", description: "Resumo semanal/mensal, previsão de saldo 30/60/90, comparador de meses, mapa do dinheiro, orçamento inteligente, metas com marcos e alertas proativos." },
  { key: "organizacao", label: "Organização avançada", description: "Lixeira de 30 dias, modelos, regras automáticas, comprovantes privados, lembretes, família/casal, grupos com acerto, objetivos a dois, histórico, assistente, ajuda, novidades, status e exportação premium." },
  { key: "expansao", label: "Expansão Meryw", description: "Calculadoras, cartões e milhas, viagem, compras e preços, carro, casa, hábitos, desafios, patrimônio, carteira e proventos, IR, MEI, clientes, humor e retrospectiva." },
];
const entitlementLabel = (key: EntitlementKey): string =>
  ENTITLEMENT_CATALOG.find((c) => c.key === key)?.label ?? key;

function defaultEntitlementsForPrice(priceCents: number): Entitlements {
  const out = Object.fromEntries(
    ENTITLEMENT_KEYS.map((k) => [k, false]),
  ) as Entitlements;
  if (priceCents <= 0) {
    out.simulador = true; out.importar_extrato = true; out.dividir_conta = true;
    out.termometro = true; out.cofre_quase = true; out.vazamentos = true;
    out.capsula_tempo = true; out.modo_salario = true; out.dia_perfeito = true;
    out.horas_vida = true; out.arvore_patrimonio = true;
    out.orcamentos = true; out.metas = true; out.calendario = true;
    out.parcelamentos = true; out.perfil_publico = true;
    out.central_financeira = true; out.organizacao = true; out.expansao = true;
    return out;
  }
  for (const k of ENTITLEMENT_KEYS) out[k] = true;
  if (priceCents < 3000) out.gastos_publicos = false;
  return out;
}
/** JSON guardado -> objeto completo. Vazio/inválido = padrão pelo
    preço; chave ausente num JSON válido é recurso novo posterior ao
    plano e vale o padrão pelo preço (o admin desligar grava a chave
    explicitamente como false, então desligado continua desligado). */
function parseEntitlements(raw: unknown, priceCents: number): Entitlements {
  if (typeof raw !== "string" || !raw.trim()) {
    return defaultEntitlementsForPrice(priceCents);
  }
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return defaultEntitlementsForPrice(priceCents);
    }
    const defaults = defaultEntitlementsForPrice(priceCents);
    const out = Object.fromEntries(
      ENTITLEMENT_KEYS.map((k) => [
        k, k in obj ? obj[k] === true : defaults[k],
      ]),
    ) as Entitlements;
    return out;
  } catch { return defaultEntitlementsForPrice(priceCents); }
}
/** Valida o objeto vindo do admin: só chaves conhecidas, só
    booleanos. Parcial é aceito e mesclado sobre a base (plano atual
    ou padrão pelo preço), para um interruptor não apagar os outros. */
function mergeEntitlements(
  base: Entitlements, input: Record<string, boolean> | undefined,
): Entitlements {
  if (!input) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(input)) {
    if (!(ENTITLEMENT_KEYS as readonly string[]).includes(k)
        || typeof v !== "boolean") {
      throw new Error(`Recurso do plano inválido: "${k}".`);
    }
    out[k as EntitlementKey] = v;
  }
  return out;
}
const ALL_ENTITLEMENTS: Entitlements = Object.fromEntries(
  ENTITLEMENT_KEYS.map((k) => [k, true]),
) as Entitlements;

type PlanRow = {
  id: number; name: string; priceCents: number; features: string;
  active: boolean; sort: number; supportPriority: string;
  entitlements: Entitlements;
};
function toPlanRow(r: Record<string, unknown>): PlanRow {
  const priceCents = num(r.price_cents);
  return {
    id: num(r.id), name: String(r.name), priceCents,
    features: String(r.features ?? ""), active: bool(r.active),
    sort: num(r.sort),
    supportPriority: ["baixa", "media", "alta"].includes(String(r.support_priority))
      ? String(r.support_priority) : "baixa",
    entitlements: parseEntitlements(r.entitlements, priceCents),
  };
}
function planOut(pl: PlanRow) {
  return {
    id: pl.id, name: pl.name, priceCents: pl.priceCents,
    features: pl.features.split("\n").map((f) => f.trim()).filter(Boolean),
    active: pl.active, supportPriority: pl.supportPriority,
    entitlements: pl.entitlements,
  };
}

/** Recursos que valem para esta conta agora + de qual plano vieram. */
async function effectiveEntitlements(user: UserRow): Promise<{
  entitlements: Entitlements;
  plan: { id: number; name: string } | null;
}> {
  if (user.role === "admin") {
    return { entitlements: { ...ALL_ENTITLEMENTS }, plan: null };
  }
  const expired = user.planExpiresAt !== null
    && user.planExpiresAt < Date.now();
  if (user.planId && !expired && user.subscriptionStatus !== "atrasada") {
    const plan = await queryOne(
      "SELECT * FROM plans WHERE id = ?", [user.planId], toPlanRow,
    );
    if (plan && plan.active) {
      return {
        entitlements: plan.entitlements,
        plan: { id: plan.id, name: plan.name },
      };
    }
  }
  const free = await queryOne(
    `SELECT * FROM plans WHERE active = 1 AND price_cents <= 0
     ORDER BY sort ASC, id ASC LIMIT 1`,
    [], toPlanRow,
  );
  if (free) {
    return {
      entitlements: free.entitlements,
      plan: { id: free.id, name: free.name },
    };
  }
  return { entitlements: defaultEntitlementsForPrice(0), plan: null };
}

/** Trava real do recurso no servidor (admin passa sempre). */
async function assertEntitlement(user: UserRow, key: EntitlementKey) {
  if (user.role === "admin") return;
  const { entitlements, plan } = await effectiveEntitlements(user);
  if (entitlements[key]) return;
  throw new Error(
    `O recurso "${entitlementLabel(key)}" não está incluído no seu plano atual`
    + (plan ? ` (${plan.name})` : "")
    + ". Veja os planos em Minha conta → Meu plano para liberar.",
  );
}

type CouponRow = {
  id: number; code: string; percent: number; planId: number | null;
  planName: string | null; maxUses: number | null; usedCount: number;
  expiresAt: number | null; active: boolean; createdAt: number;
};
function toCouponRow(r: Record<string, unknown>): CouponRow {
  return {
    id: num(r.id), code: String(r.code), percent: num(r.percent),
    planId: numOrNull(r.plan_id),
    planName: r.plan_name ? String(r.plan_name) : null,
    maxUses: numOrNull(r.max_uses), usedCount: num(r.used_count),
    expiresAt: numOrNull(r.expires_at), active: bool(r.active),
    createdAt: num(r.created_at),
  };
}
function couponOut(c: CouponRow) {
  return {
    id: c.id, code: c.code, percent: c.percent, planId: c.planId,
    planName: c.planName, maxUses: c.maxUses, usedCount: c.usedCount,
    expiresAt: c.expiresAt ? new Date(c.expiresAt).toISOString() : null,
    active: c.active, createdAt: new Date(c.createdAt).toISOString(),
  };
}

/* Chave de licença legível, sem caracteres confusos (0/O, 1/I/L). */
function newLicenseCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return `PF-${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`;
}

type TicketRow = {
  id: number; userId: number; subject: string; category: string;
  categoryId: number | null; categoryName: string | null;
  priority: string; prioritySource: string | null;
  resolution: string | null;
  status: string; assignedAdminId: number | null;
  assignedName: string | null;
  ownerName: string | null; ownerEmail: string | null;
  ownerUsername: string | null;
  createdAt: number; updatedAt: number; closedAt: number | null;
};
function toTicketRow(r: Record<string, unknown>): TicketRow {
  return {
    id: num(r.id), userId: num(r.user_id), subject: String(r.subject),
    category: String(r.category),
    categoryId: numOrNull(r.category_id),
    categoryName: r.category_name ? String(r.category_name) : null,
    priority: String(r.priority),
    prioritySource: r.priority_source ? String(r.priority_source) : null,
    resolution: r.resolution ? String(r.resolution) : null,
    status: String(r.status),
    assignedAdminId: numOrNull(r.assigned_admin_id),
    assignedName: r.assigned_name ? String(r.assigned_name) : null,
    ownerName: r.owner_name ? String(r.owner_name) : null,
    ownerEmail: r.owner_email ? String(r.owner_email) : null,
    ownerUsername: r.owner_username ? String(r.owner_username) : null,
    createdAt: num(r.created_at), updatedAt: num(r.updated_at),
    closedAt: numOrNull(r.closed_at),
  };
}
function ticketOut(t: TicketRow) {
  return {
    id: t.id, userId: t.userId, subject: t.subject,
    category: t.category, categoryId: t.categoryId,
    categoryName: t.categoryName,
    priority: t.priority, prioritySource: t.prioritySource,
    resolution: t.resolution, status: t.status,
    assignedAdminId: t.assignedAdminId, assignedName: t.assignedName,
    ownerName: t.ownerName, ownerEmail: t.ownerEmail,
    ownerUsername: t.ownerUsername,
    createdAt: new Date(t.createdAt).toISOString(),
    updatedAt: new Date(t.updatedAt).toISOString(),
    closedAt: t.closedAt ? new Date(t.closedAt).toISOString() : null,
  };
}
async function loadTicket(ticketId: number): Promise<TicketRow> {
  const ticket = await queryOne(
    `SELECT t.*, a.name AS assigned_name,
            u.name AS owner_name, u.email AS owner_email,
            u.username AS owner_username
     FROM tickets t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN users a ON a.id = t.assigned_admin_id
     WHERE t.id = ?`,
    [ticketId], toTicketRow,
  );
  if (!ticket) throw new Error("Ticket não encontrado.");
  return ticket;
}
function assertTicketAccess(user: UserRow, ticket: TicketRow) {
  if (user.role !== "admin" && ticket.userId !== user.id) {
    throw new Error("Ticket não encontrado.");
  }
}

/* Categorias de ticket configuráveis + prioridade derivada.
   O usuário NÃO escolhe prioridade: ela é o maior nível entre a
   prioridade base da categoria e a prioridade de suporte do plano
   assinado (só conta com assinatura paga e plano válido; gratuita
   ou atrasada entra como baixa). Admin pode ajustar depois. */
type TicketCategoryRow = {
  id: number; slug: string; name: string; description: string;
  basePriority: string; active: boolean; sort: number;
};
function toTicketCategoryRow(r: Record<string, unknown>): TicketCategoryRow {
  return {
    id: num(r.id), slug: String(r.slug), name: String(r.name),
    description: String(r.description ?? ""),
    basePriority: ["baixa", "media", "alta"].includes(String(r.base_priority))
      ? String(r.base_priority) : "media",
    active: bool(r.active), sort: num(r.sort),
  };
}
const PRIORITY_LEVEL: Record<string, number> = { baixa: 0, media: 1, alta: 2 };
function maxPriority(a: string, b: string): string {
  return (PRIORITY_LEVEL[a] ?? 1) >= (PRIORITY_LEVEL[b] ?? 1) ? a : b;
}
async function planSupportPriority(user: UserRow): Promise<{ priority: string; planName: string | null }> {
  if (!user.planId || user.subscriptionStatus !== "paga"
      || (user.planExpiresAt !== null && user.planExpiresAt < Date.now())) {
    return { priority: "baixa", planName: null };
  }
  const plan = await queryOne("SELECT * FROM plans WHERE id = ?", [user.planId], toPlanRow);
  if (!plan || !plan.active) return { priority: "baixa", planName: null };
  return { priority: plan.supportPriority, planName: plan.name };
}
async function deriveTicketPriority(user: UserRow, category: TicketCategoryRow) {
  const plan = await planSupportPriority(user);
  const priority = maxPriority(category.basePriority, plan.priority);
  const source = plan.planName
    ? `categoria ${category.name} (${category.basePriority}) × plano ${plan.planName} (${plan.priority})`
    : `categoria ${category.name} (${category.basePriority}) × sem plano pago (baixa)`;
  return { priority, source };
}


/* ---------------- Schema v21: código único, dividir conta,
   assinaturas detectadas e modo viagem ---------------- */

const formatBRL = (cents: number): string =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
    .format(cents / 100);

/** Chave única do limite de tentativas de código (licença, cupom e o
    campo único redeemCode compartilham o mesmo contador). */
const codeAttemptKey = (userId: number) => `code:user:${userId}`;

/** Não rebaixar quem já tem plano melhor vigente: resgatar licença/
    cupom inferior sobre plano superior ou vitalício em vigor é
    recusado ANTES de consumir o código (a pessoa guarda o código
    para quando o plano atual vencer). Mesmo plano: estende. Plano
    melhor ou vitalício sobre finito: ativa. */
async function assertPlanActivationAllowed(
  user: UserRow, planId: number, planPriceCents: number,
  durationDays: number | null,
): Promise<void> {
  const now = Date.now();
  const currentActive = user.planId !== null
    && user.subscriptionStatus !== "atrasada"
    && (user.planExpiresAt === null || user.planExpiresAt > now);
  if (!currentActive || user.planId === planId) return;
  const current = await queryOne(
    "SELECT * FROM plans WHERE id = ?", [user.planId], toPlanRow,
  );
  if (!current) return;
  const currentLifetime = user.planExpiresAt === null;
  const newExpiresAt = durationDays
    ? now + durationDays * 24 * 60 * 60 * 1000 : null;
  // Plano mais caro é upgrade mesmo com prazo menor (ex.: sair do
  // gratuito vitalício para 30 dias do pago). Mesmo preço ou menor
  // não pode encurtar nem trocar vitalício por prazo.
  const inferior = planPriceCents < current.priceCents
    || (planPriceCents <= current.priceCents
      && ((currentLifetime && newExpiresAt !== null)
        || (newExpiresAt !== null && user.planExpiresAt !== null
          && newExpiresAt < user.planExpiresAt)));
  if (inferior) {
    throw new Error(
      `Você já tem o plano ${current.name} vigente${currentLifetime ? " (vitalício)" : ""}, que é melhor ou mais longo que esse código. O código NÃO foi consumido: guarde para resgatar quando o plano atual vencer, ou fale com o suporte.`,
    );
  }
}

/** Ativa um plano na conta (licença ou cupom de 100%). Se já é o
    mesmo plano ainda válido, o prazo soma a partir do vencimento
    atual em vez de encurtar o que a pessoa já tinha. Vitalício do
    mesmo plano continua vitalício (resgate finito não impõe prazo). */
async function activatePlan(
  user: UserRow, planId: number, planPriceCents: number,
  durationDays: number | null,
): Promise<number | null> {
  await assertPlanActivationAllowed(user, planId, planPriceCents, durationDays);
  const now = Date.now();
  let expiresAt: number | null = null;
  if (durationDays) {
    if (user.planId === planId && user.planExpiresAt === null
        && user.subscriptionStatus !== "atrasada") {
      expiresAt = null; // já é vitalício neste plano
    } else {
      const base = user.planId === planId && user.planExpiresAt
        && user.planExpiresAt > now ? user.planExpiresAt : now;
      expiresAt = base + durationDays * 24 * 60 * 60 * 1000;
    }
  }
  await exec(
    `UPDATE users SET plan_id = ?, plan_expires_at = ?,
            subscription_status = ?, subscription_updated_at = ?
     WHERE id = ?`,
    [planId, expiresAt, planPriceCents > 0 ? "paga" : "gratuita", now, user.id],
  );
  return expiresAt;
}

type LicenseHit = {
  id: number; planId: number; planName: string; planPrice: number;
  durationDays: number | null; status: string;
};
const loadLicense = (code: string) => queryOne(
  `SELECT l.*, p.name AS plan_name, p.price_cents AS plan_price
   FROM licenses l JOIN plans p ON p.id = l.plan_id
   WHERE l.code = ?`,
  [code],
  (r): LicenseHit => ({
    id: num(r.id), planId: num(r.plan_id),
    planName: String(r.plan_name), planPrice: num(r.plan_price),
    durationDays: numOrNull(r.duration_days), status: String(r.status),
  }),
);

/** Resgata a licença (uso único, atômico) e ativa o plano. */
async function redeemLicenseHit(
  user: UserRow, license: LicenseHit, ctx: ActionContext,
) {
  // Antes de consumir: plano inferior ao vigente não queima a licença.
  await assertPlanActivationAllowed(
    user, license.planId, license.planPrice, license.durationDays,
  );
  const now = Date.now();
  const claimed = await query(
    `UPDATE licenses SET status = 'resgatada', redeemed_by = ?,
            redeemed_at = ?
     WHERE id = ? AND status = 'disponivel' RETURNING id`,
    [user.id, now, license.id], (r) => num(r.id),
  );
  if (claimed.length === 0) {
    await recordAttempt(codeAttemptKey(user.id));
    throw new Error("Licença inválida, já resgatada ou revogada. Confira o código.");
  }
  const expiresAt = await activatePlan(
    user, license.planId, license.planPrice, license.durationDays,
  );
  await logAudit(user, "licenca_resgatada",
    `${license.planName} (${license.durationDays ? license.durationDays + " dias" : "vitalícia"})`, ctx);
  await notifyUser(user.id, {
    type: "license", title: "Licença ativada",
    message: `O plano ${license.planName} foi ativado na sua conta`
      + (license.durationDays
        ? ` por ${license.durationDays} dias.` : " (vitalício)."),
    linkKind: "plan", linkId: null,
  });
  return {
    ok: true, kind: "licenca" as const, planId: license.planId,
    planName: license.planName, durationDays: license.durationDays,
    planExpiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
  };
}

/** Confere o cupom. Com activate=true (campo único) e desconto de
    100% para um plano, consome um uso atomicamente e ativa o plano
    por 30 dias; abaixo de 100% nada é consumido (sem pagamento
    integrado, é só a conferência do desconto). */
async function checkCoupon(
  user: UserRow, code: string, planIdArg: number | null | undefined,
  activate: boolean, ctx: ActionContext,
) {
  const fail = async (message: string): Promise<never> => {
    await recordAttempt(codeAttemptKey(user.id));
    throw new Error(message);
  };
  const coupon = await queryOne(
    `SELECT c.*, p.name AS plan_name FROM coupons c
     LEFT JOIN plans p ON p.id = c.plan_id WHERE c.code = ?`,
    [code], toCouponRow,
  );
  if (!coupon || !coupon.active) return fail("Cupom inválido ou desativado.");
  if (coupon.expiresAt && coupon.expiresAt < Date.now()) {
    return fail("Esse cupom já venceu.");
  }
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
    return fail("Esse cupom já atingiu o limite de usos.");
  }
  if (coupon.planId && planIdArg && coupon.planId !== planIdArg) {
    return fail(`Esse cupom vale só para o plano ${coupon.planName ?? ""}.`);
  }
  // Cupom de 100% precisa estar vinculado a um plano pelo admin:
  // genérico não deixa a pessoa escolher livremente o plano mais
  // caro para ativar de graça. A conferência do desconto continua
  // funcionando; a ativação, não.
  if (activate && coupon.percent >= 100 && !coupon.planId) {
    return fail(
      "Esse cupom de 100% não está vinculado a um plano, então não ativa plano nenhum. Fale com o suporte para o administrador vincular o cupom ao plano certo.",
    );
  }
  const planId = coupon.percent >= 100 && coupon.planId
    ? coupon.planId
    : (planIdArg ?? coupon.planId);
  const plan = planId
    ? await queryOne("SELECT * FROM plans WHERE id = ?", [planId], toPlanRow)
    : null;
  if (planId && !plan) return fail("Plano não encontrado.");
  const discounts = plan ? [] : (await query(
    "SELECT * FROM plans WHERE active = 1 AND price_cents > 0 ORDER BY price_cents, id",
    [], toPlanRow,
  )).map((pl) => ({
    planId: pl.id, planName: pl.name, priceCents: pl.priceCents,
    discountedPriceCents: Math.round(pl.priceCents * (100 - coupon.percent) / 100),
  }));
  const base = {
    ok: true, kind: "cupom" as const, code: coupon.code, discounts,
    percent: coupon.percent,
    planId: plan?.id ?? null,
    planName: plan?.name ?? coupon.planName,
    priceCents: plan?.priceCents ?? null,
    discountedPriceCents: plan
      ? Math.round(plan.priceCents * (100 - coupon.percent) / 100)
      : null,
    activated: false,
    planExpiresAt: null as string | null,
  };
  if (!activate || coupon.percent < 100 || !plan) return base;
  if (!plan.active) {
    return fail("Esse plano não está disponível no momento.");
  }
  // Uma vez por conta: o mesmo cupom de 100% não empilha prazo na
  // mesma conta (coupon_redemptions, schema v25).
  const already = await queryOne(
    "SELECT redeemed_at FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
    [coupon.id, user.id], (r) => num(r.redeemed_at),
  );
  if (already !== null) {
    return fail(
      "Você já resgatou esse cupom nesta conta. Cada conta só pode resgatar o mesmo cupom de 100% uma vez.",
    );
  }
  // Plano inferior ao vigente: recusa sem consumir uso nem resgate.
  try {
    await assertPlanActivationAllowed(user, plan.id, plan.priceCents, 30);
  } catch (err) {
    await recordAttempt(codeAttemptKey(user.id));
    throw err;
  }
  const now = Date.now();
  // Consumo atômico: só desconta se ainda houver uso e validade.
  const consumed = await query(
    `UPDATE coupons SET used_count = used_count + 1, updated_at = ?
     WHERE id = ? AND active = 1
       AND (expires_at IS NULL OR expires_at >= ?)
       AND (max_uses IS NULL OR used_count < max_uses)
     RETURNING id`,
    [now, coupon.id, now], (r) => num(r.id),
  );
  if (consumed.length === 0) {
    return fail("Esse cupom já atingiu o limite de usos.");
  }
  // Registra o resgate (chave primária cupom+conta): se outra
  // requisição simultânea ganhou a corrida, devolve o uso e recusa.
  try {
    await exec(
      `INSERT INTO coupon_redemptions (coupon_id, user_id, plan_id, redeemed_at)
       VALUES (?, ?, ?, ?)`,
      [coupon.id, user.id, plan.id, now],
    );
  } catch {
    await exec(
      "UPDATE coupons SET used_count = MAX(used_count - 1, 0) WHERE id = ?",
      [coupon.id],
    );
    return fail(
      "Você já resgatou esse cupom nesta conta. Cada conta só pode resgatar o mesmo cupom de 100% uma vez.",
    );
  }
  let expiresAt: number | null;
  try {
    expiresAt = await activatePlan(user, plan.id, plan.priceCents, 30);
  } catch (err) {
    await exec(
      "DELETE FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?",
      [coupon.id, user.id],
    );
    await exec(
      "UPDATE coupons SET used_count = MAX(used_count - 1, 0) WHERE id = ?",
      [coupon.id],
    );
    throw err;
  }
  await logAudit(user, "cupom_resgatado",
    `${coupon.code} (100% · ${plan.name} · 30 dias)`, ctx);
  await notifyUser(user.id, {
    type: "license", title: "Plano ativado pelo cupom",
    message: `O cupom ${coupon.code} ativou o plano ${plan.name} `
      + "na sua conta por 30 dias.",
    linkKind: "plan", linkId: null,
  });
  return {
    ...base, activated: true,
    planExpiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
  };
}

/* ---- Dividir conta ---- */

type SplitRow = {
  id: number; creatorId: number; targetId: number; description: string;
  totalCents: number; shareCents: number; date: string;
  categoryName: string | null; status: string;
  creatorTxId: number | null; targetTxId: number | null;
  createdAt: number; respondedAt: number | null;
  creatorName: string; creatorUsername: string | null;
  targetName: string; targetUsername: string | null;
};
function toSplitRow(r: Record<string, unknown>): SplitRow {
  return {
    id: num(r.id), creatorId: num(r.creator_id), targetId: num(r.target_id),
    description: String(r.description), totalCents: num(r.total_cents),
    shareCents: num(r.share_cents), date: String(r.date),
    categoryName: r.category_name ? String(r.category_name) : null,
    status: String(r.status),
    creatorTxId: numOrNull(r.creator_tx_id),
    targetTxId: numOrNull(r.target_tx_id),
    createdAt: num(r.created_at), respondedAt: numOrNull(r.responded_at),
    creatorName: String(r.creator_name ?? ""),
    creatorUsername: r.creator_username ? String(r.creator_username) : null,
    targetName: String(r.target_name ?? ""),
    targetUsername: r.target_username ? String(r.target_username) : null,
  };
}
const SPLIT_SELECT = `SELECT s.*,
    c.name AS creator_name, c.username AS creator_username,
    t.name AS target_name, t.username AS target_username
  FROM split_requests s
  JOIN users c ON c.id = s.creator_id
  JOIN users t ON t.id = s.target_id`;
function splitOut(s: SplitRow, viewerId: number) {
  return {
    id: s.id, description: s.description,
    totalCents: s.totalCents, shareCents: s.shareCents,
    creatorShareCents: s.totalCents - s.shareCents,
    date: s.date, categoryName: s.categoryName ?? "Outros", status: s.status,
    direction: s.creatorId === viewerId ? "enviada" : "recebida",
    creatorId: s.creatorId, creatorName: s.creatorName,
    creatorUsername: s.creatorUsername,
    targetId: s.targetId, targetName: s.targetName,
    targetUsername: s.targetUsername,
    creator: { id: s.creatorId, name: s.creatorName, username: s.creatorUsername },
    target: { id: s.targetId, name: s.targetName, username: s.targetUsername },
    creatorTxId: s.creatorTxId, targetTxId: s.targetTxId,
    createdAt: new Date(s.createdAt).toISOString(),
    respondedAt: s.respondedAt ? new Date(s.respondedAt).toISOString() : null,
  };
}
const atHandle = (username: string | null, name: string): string =>
  username ? `@${username}` : name;

/** Categoria de despesa da conta pelo nome (sem caixa/acento);
    sem casamento, "Outros"; sem "Outros", a primeira despesa. */
async function splitCategoryId(
  userId: number, categoryName: string | null,
): Promise<number> {
  await ensureDefaults(userId);
  const cats = await query(
    "SELECT * FROM categories WHERE user_id = ? AND type = 'despesa' ORDER BY sort ASC, id ASC",
    [userId], toCatRow,
  );
  const wanted = categoryName ? normalizeText(categoryName) : "";
  const found = (wanted
    ? cats.find((c) => normalizeText(c.name) === wanted) : undefined)
    ?? cats.find((c) => normalizeText(c.name) === "outros")
    ?? cats[0];
  if (!found) throw new Error("Categoria não encontrada.");
  return found.id;
}

/* ---- Assinaturas detectadas ---- */

/** Chave do estabelecimento: descrição sem acento/caixa, sem
    números, datas e marca de parcela ("3/12", "parcela 3"). */
function merchantKey(description: string): string {
  return normalizeText(description)
    .replace(/\bparc(?:ela)?\.?\s*\d+\s*(?:\/|de)\s*\d+\b/g, " ")
    .replace(/\b\d+\s*\/\s*\d+\b/g, " ")
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, " ")
    .replace(/\b\d+(?:[.,]\d+)?\b/g, " ")
    .replace(/[^a-z ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
const medianOf = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[mid] ?? 0)
    : Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
};

/** Radar de assinaturas: mesma detecção da tela própria e da central.
    Analisa despesas pagas dos últimos 13 meses, agrupa pela descrição
    normalizada e enriquece com última cobrança, valor anterior,
    variação de preço, total anual e próximas datas estimadas. */
async function detectSubscriptions(userId: number, today: string) {
  const since = addMonthsToDate(today, -13);
  const [rows, dismissed] = await Promise.all([
    query(
      `SELECT t.date, t.amount_cents, t.description,
              c.name AS category_name
       FROM transactions t
       JOIN categories c ON c.id = t.category_id
       WHERE t.user_id = ? AND t.type = 'despesa' AND t.status = 'pago'
         AND t.date >= ? AND t.date <= ?
         AND (t.installment_total IS NULL OR t.installment_total <= 1)
       ORDER BY t.date ASC, t.id ASC`,
      [userId, since, today],
      (r) => ({
        date: String(r.date), amountCents: num(r.amount_cents),
        description: String(r.description ?? ""),
        categoryName: String(r.category_name ?? "Outros"),
      }),
      LARGE_QUERY_TIMEOUT_MS,
    ),
    query(
      "SELECT merchant_key FROM subscription_dismissals WHERE user_id = ?",
      [userId], (r) => String(r.merchant_key),
    ),
  ]);
  const dismissedSet = new Set(dismissed);
  type Group = {
    key: string;
    entries: { date: string; amountCents: number }[];
    names: Map<string, number>;
    categories: Map<string, number>;
    subscriptionMonths: Set<string>;
  };
  const groups = new Map<string, Group>();
  for (const r of rows) {
    const key = merchantKey(r.description);
    if (!key || dismissedSet.has(key)) continue;
    const g: Group = groups.get(key) ?? {
      key, entries: [], names: new Map(),
      categories: new Map(), subscriptionMonths: new Set(),
    };
    g.entries.push({ date: r.date, amountCents: r.amountCents });
    const name = r.description.trim();
    if (name) g.names.set(name, (g.names.get(name) ?? 0) + 1);
    g.categories.set(r.categoryName, (g.categories.get(r.categoryName) ?? 0) + 1);
    if (normalizeText(r.categoryName) === "assinaturas") {
      g.subscriptionMonths.add(r.date.slice(0, 7));
    }
    groups.set(key, g);
  }
  const mostCommon = (m: Map<string, number>): string =>
    [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const subscriptions = [];
  for (const g of groups.values()) {
    const dates = g.entries.map((e) => e.date);
    const amounts = g.entries.map((e) => e.amountCents);
    const months = new Set(dates.map((d) => d.slice(0, 7)));
    const uniqueDates = [...new Set(dates)].sort();
    const intervals: number[] = [];
    for (let i = 1; i < uniqueDates.length; i++) {
      intervals.push(diffDaysKey(uniqueDates[i - 1] ?? "", uniqueDates[i] ?? ""));
    }
    const medianInterval = intervals.length ? medianOf(intervals) : 0;
    const monthly = dates.length >= 3 && months.size >= 3
      && medianInterval >= 25 && medianInterval <= 35;
    const byCategory = g.subscriptionMonths.size >= 2;
    if (!monthly && !byCategory) continue;
    const amountCents = medianOf(amounts);
    const minAmountCents = Math.min(...amounts);
    const maxAmountCents = Math.max(...amounts);
    const lastDate = uniqueDates[uniqueDates.length - 1] ?? today;
    const latestAmountCents = [...g.entries]
      .filter((e) => e.date === lastDate)
      .reduce((sum, e) => sum + e.amountCents, 0);
    const previousEntries = g.entries.filter((e) => e.date < lastDate);
    const previousDate = previousEntries.map((e) => e.date).sort().at(-1);
    const previousAmountCents = previousDate
      ? previousEntries.filter((e) => e.date === previousDate)
          .reduce((sum, e) => sum + e.amountCents, 0)
      : null;
    const changeCents = previousAmountCents === null
      ? null : latestAmountCents - previousAmountCents;
    const changePct = previousAmountCents && previousAmountCents > 0
      && changeCents !== null
      ? Math.round((changeCents / previousAmountCents) * 1000) / 10 : null;
    const nextExpectedDate = addMonthsToDate(lastDate, 1);
    subscriptions.push({
      key: g.key,
      name: mostCommon(g.names) || g.key,
      categoryName: mostCommon(g.categories) || "Outros",
      amountCents,
      minAmountCents, maxAmountCents,
      amountVariationPct: amountCents > 0
        ? Math.round(((maxAmountCents - minAmountCents) / amountCents) * 1000) / 10
        : 0,
      latestAmountCents,
      previousAmountCents,
      changeCents,
      changePct,
      // Aumento relevante: pelo menos 3% e R$ 1,00, para não alertar
      // por arredondamento de centavos.
      priceIncreased: changeCents !== null && changeCents >= 100
        && (changePct ?? 0) >= 3,
      annualCents: amountCents * 12,
      occurrences: dates.length,
      months: months.size,
      lastDate,
      nextExpectedDate,
      nextExpectedDates: [1, 2, 3].map((n) => addMonthsToDate(lastDate, n)),
      confidence: (months.size >= 6 ? "alta"
        : months.size >= 3 ? "media" : "baixa") as "baixa" | "media" | "alta",
      totalMonthlyCents: amountCents,
    });
  }
  subscriptions.sort((a, b) => b.amountCents - a.amountCents);
  const top = subscriptions.slice(0, 50);
  return {
    subscriptions: top,
    totalMonthlyCents: top.reduce((sum, x) => sum + x.totalMonthlyCents, 0),
    totalAnnualCents: top.reduce((sum, x) => sum + x.annualCents, 0),
  };
}

/* ---- Modo viagem ---- */

type TripRow = {
  id: number; userId: number; name: string; destination: string | null;
  budgetCents: number | null; startDate: string | null;
  endDate: string | null; createdAt: number; updatedAt: number;
};
function toTripRow(r: Record<string, unknown>): TripRow {
  return {
    id: num(r.id), userId: num(r.user_id), name: String(r.name),
    destination: r.destination ? String(r.destination) : null,
    budgetCents: numOrNull(r.budget_cents),
    startDate: r.start_date ? String(r.start_date) : null,
    endDate: r.end_date ? String(r.end_date) : null,
    createdAt: num(r.created_at), updatedAt: num(r.updated_at),
  };
}
const ownTrip = (userId: number, id: number) =>
  queryOne("SELECT * FROM trips WHERE id = ? AND user_id = ?", [id, userId], toTripRow);
/** Confere a viagem pedida num lançamento: precisa ser da conta. */
async function validateTripLink(
  userId: number, tripId: number | null,
): Promise<number | null> {
  if (tripId === null) return null;
  const trip = await ownTrip(userId, tripId);
  if (!trip) throw new Error("Viagem não encontrada.");
  return trip.id;
}

/* ---------------- Schema v10: notificações e afins ----------------
   Notificações internas (sino), notícias, banners, denúncias,
   seguidores, metas, preferências, conquistas e pagamentos de
   assinatura registrados pelo admin. As preferências controlam só
   tickets/notícias/comunicados; os demais avisos (seguidor, denúncia
   resolvida, plano/pagamento) sempre chegam. Falha ao notificar
   nunca derruba a ação principal (mesmo espírito da auditoria). */

type NotifyPref = "tickets" | "news" | "broadcast";
const NOTIFY_PREF_COLUMN: Record<NotifyPref, string> = {
  tickets: "notify_tickets",
  news: "notify_news",
  broadcast: "notify_broadcast",
};
type NotifyOpts = {
  type: string; title: string; message: string;
  linkKind?: string | null; linkId?: number | null;
  pref?: NotifyPref | null;
};

async function notifyUser(userId: number, opts: NotifyOpts): Promise<boolean> {
  try {
    const prefClause = opts.pref
      ? `AND coalesce(p.${NOTIFY_PREF_COLUMN[opts.pref]}, 1) = 1` : "";
    const res = await exec(
      `INSERT INTO notifications
         (user_id, type, title, message, link_kind, link_id, read_at, created_at)
       SELECT u.id, ?, ?, ?, ?, ?, NULL, ?
       FROM users u
       LEFT JOIN user_preferences p ON p.user_id = u.id
       WHERE u.id = ? AND u.suspended = 0 ${prefClause}`,
      [opts.type, opts.title.slice(0, 160), opts.message.slice(0, 1000),
       opts.linkKind ?? null, opts.linkId ?? null, Date.now(), userId],
    );
    return Number(res.rowsAffected ?? 0) > 0;
  } catch { return false; }
}

async function notifyUsers(userIds: number[], opts: NotifyOpts) {
  for (const id of [...new Set(userIds)]) await notifyUser(id, opts);
}

/** Todos os admins ativos (menos quem agiu). */
async function notifyAdmins(exceptUserId: number, opts: NotifyOpts) {
  try {
    const admins = await query(
      "SELECT id FROM users WHERE role = 'admin' AND suspended = 0 AND id <> ?",
      [exceptUserId], (r) => num(r.id),
    );
    await notifyUsers(admins, opts);
  } catch { /* notificação não derruba a ação */ }
}

/** Comunicado/notícia para todo mundo (inclusive o autor — senão, com
    uma conta só, o aviso não chega a ninguém e parece quebrado), respeitando a
    preferência indicada. Devolve quantas notificações foram criadas. */
async function notifyEveryoneExcept(
  _authorId: number, pref: NotifyPref, opts: NotifyOpts,
): Promise<number> {
  const res = await exec(
    `INSERT INTO notifications
       (user_id, type, title, message, link_kind, link_id, read_at, created_at)
     SELECT u.id, ?, ?, ?, ?, ?, NULL, ?
     FROM users u
     LEFT JOIN user_preferences p ON p.user_id = u.id
     WHERE u.suspended = 0
       AND coalesce(p.${NOTIFY_PREF_COLUMN[pref]}, 1) = 1`,
    [opts.type, opts.title.slice(0, 160), opts.message.slice(0, 1000),
     opts.linkKind ?? null, opts.linkId ?? null, Date.now()],
  );
  return Number(res.rowsAffected ?? 0);
}

type Preferences = {
  notifyTickets: boolean; notifyNews: boolean; notifyBroadcast: boolean;
};
async function getPreferences(userId: number): Promise<Preferences> {
  const row = await queryOne(
    "SELECT * FROM user_preferences WHERE user_id = ?", [userId],
    (r) => ({
      notifyTickets: bool(r.notify_tickets),
      notifyNews: bool(r.notify_news),
      notifyBroadcast: bool(r.notify_broadcast),
    }),
  );
  return row ?? { notifyTickets: true, notifyNews: true, notifyBroadcast: true };
}

/** URL externa segura: só http/https (domínio sem esquema ganha
    https://). Caminho interno (/...) só quando allowRelative. */
function cleanUrl(
  raw: string | null | undefined, label: string, allowRelative = false,
): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  if (v.length > 500 || /\s/.test(v) || v.includes("\\")) {
    throw new Error(`${label} inválido. Confira o endereço informado.`);
  }
  if (allowRelative && v.startsWith("/") && !v.startsWith("//")) return v;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  let url: URL;
  try { url = new URL(withScheme); } catch {
    throw new Error(`${label} inválido. Confira o endereço informado.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${label} inválido: use um endereço http ou https.`);
  }
  if (url.username || url.password) {
    throw new Error(`${label} inválido: não use usuário/senha no endereço.`);
  }
  if (!url.hostname.includes(".")) {
    throw new Error(`${label} inválido. Confira o endereço informado.`);
  }
  return url.toString();
}

const socialLinksField = z.object({
  instagram: z.string().trim().max(200).nullable().optional(),
  whatsapp: z.string().trim().max(30).nullable().optional(),
  youtube: z.string().trim().max(200).nullable().optional(),
  discord: z.string().trim().max(200).nullable().optional(),
  contactEmail: z.string().trim().max(160).nullable().optional(),
  website: z.string().trim().max(300).nullable().optional(),
}).optional();

/** Valida/limita os links sociais e mistura com os atuais (campo
    ausente mantém, campo vazio apaga). */
function validateSocialLinks(
  input: z.infer<typeof socialLinksField>, existing: SocialLinks,
): SocialLinks {
  if (!input) return existing;
  const out: SocialLinks = { ...existing };
  const handle = (
    value: string | null | undefined, label: string, re: RegExp,
    hosts: string[],
  ): string | null | undefined => {
    if (value === undefined) return undefined;
    const v = (value ?? "").trim();
    if (!v) return null;
    if (/\s/.test(v)) throw new Error(`${label} inválido: não use espaços.`);
    // Usuário/handle primeiro (pode ter ponto, ex.: maria.fin); só vira
    // URL se tiver esquema ou barra (instagram.com/maria). URL de
    // outro domínio (ou com usuário/senha embutido, via cleanUrl)
    // não entra: campo Instagram só aponta para instagram.com etc.
    if (re.test(v)) return v;
    if (/^https?:\/\//i.test(v) || v.includes("/")) {
      const url = cleanUrl(v, label);
      if (!url) return null;
      const host = new URL(url).hostname.toLowerCase();
      if (!hosts.includes(host)) {
        throw new Error(
          `${label} inválido: o endereço precisa ser de ${hosts[0]}.`,
        );
      }
      return url;
    }
    throw new Error(`${label} inválido. Confira o usuário informado.`);
  };
  const ig = handle(input.instagram, "Instagram", /^@?[A-Za-z0-9._]{1,30}$/,
    ["instagram.com", "www.instagram.com"]);
  if (ig !== undefined) out.instagram = ig?.replace(/^@/, "") ?? null;
  const yt = handle(input.youtube, "YouTube", /^@?[A-Za-z0-9._-]{3,50}$/,
    ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]);
  if (yt !== undefined) out.youtube = yt;
  const dc = handle(input.discord, "Discord", /^[a-z0-9._]{2,32}$/,
    ["discord.com", "www.discord.com", "discord.gg"]);
  if (dc !== undefined) out.discord = dc;
  if (input.whatsapp !== undefined) {
    const v = (input.whatsapp ?? "").trim();
    if (!v) out.whatsapp = null;
    else {
      // Aceita número ou link wa.me/whatsapp.com do próprio número;
      // guarda só os dígitos (o link é montado na exibição).
      const urlMatch = /^(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com\/send\?phone=)\/?([0-9]+)$/i
        .exec(v);
      const digits = (urlMatch?.[1] ?? v).replace(/\D/g, "");
      if ((!urlMatch && !/^\+?[0-9 ()-]+$/.test(v))
        || digits.length < 10 || digits.length > 15) {
        throw new Error("WhatsApp inválido: informe DDD + número (ex.: 11 99999-9999).");
      }
      out.whatsapp = digits;
    }
  }
  if (input.contactEmail !== undefined) {
    const v = (input.contactEmail ?? "").trim().toLowerCase();
    if (!v) out.contactEmail = null;
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
      throw new Error("E-mail de contato inválido.");
    } else out.contactEmail = v;
  }
  if (input.website !== undefined) {
    out.website = cleanUrl(input.website, "Site");
  }
  return out;
}

function notificationOut(r: Record<string, unknown>) {
  return {
    id: num(r.id), type: String(r.type), title: String(r.title),
    message: String(r.message),
    linkKind: r.link_kind ? String(r.link_kind) : null,
    linkId: numOrNull(r.link_id),
    read: r.read_at !== null && r.read_at !== undefined,
    createdAt: new Date(num(r.created_at)).toISOString(),
  };
}

function newsOut(r: Record<string, unknown>) {
  return {
    id: num(r.id), title: String(r.title),
    summary: String(r.summary ?? ""), body: String(r.body),
    category: String(r.category ?? "geral"),
    imageUrl: r.image_url ? String(r.image_url) : null,
    published: bool(r.published), suspended: bool(r.suspended),
    featured: bool(r.featured),
    views: num(r.views),
    authorId: numOrNull(r.author_id),
    authorName: r.author_name ? String(r.author_name) : null,
    createdAt: new Date(num(r.created_at)).toISOString(),
    updatedAt: new Date(num(r.updated_at)).toISOString(),
  };
}

function bannerOut(r: Record<string, unknown>) {
  return {
    id: num(r.id), title: String(r.title),
    description: String(r.description ?? ""),
    imageUrl: r.image_url ? String(r.image_url) : null,
    linkUrl: r.link_url ? String(r.link_url) : null,
    active: bool(r.active), suspended: bool(r.suspended), sort: num(r.sort),
    views: num(r.views), clicks: num(r.clicks),
    endsOn: r.ends_on ? String(r.ends_on) : null,
    createdAt: new Date(num(r.created_at)).toISOString(),
    updatedAt: new Date(num(r.updated_at)).toISOString(),
  };
}

/** Registra visualização/clique único por conta e devolve o total de
    contas distintas. Recarregar não conta de novo (PK da tabela). */
async function trackEngagement(
  kind: "news" | "banner", itemId: number, userId: number,
  action: "view" | "click",
): Promise<number> {
  await exec(
    `INSERT OR IGNORE INTO content_engagement
       (kind, item_id, user_id, action, created_at) VALUES (?, ?, ?, ?, ?)`,
    [kind, itemId, userId, action, Date.now()],
  );
  const total = await count(
    `SELECT count(*) AS n FROM content_engagement
     WHERE kind = ? AND item_id = ? AND action = ?`,
    [kind, itemId, action],
  );
  const table = kind === "news" ? "news" : "banners";
  const column = action === "view" ? "views" : "clicks";
  await exec(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, [total, itemId]);
  return total;
}


/* Biblioteca de imagens do admin: imagens guardadas no próprio site
   (tabela media, com nome e uso), para escolher ao criar banner/aviso
   sem depender de link externo. Nada em public/: a rota
   /api/media?t=<token aleatório longo> serve sem login (banner
   público exibe), mas sem listagem, com anti-hotlink e token
   errado/ausente = 404. As artes
   banner/aviso foram semeadas no banco (schema v20) como itens
   normais da biblioteca; os caminhos públicos antigos só são
   aceitos para converter referência velha no caminho interno. */
const MEDIA_PURPOSES = ["banner", "aviso", "geral"] as const;
type MediaPurpose = (typeof MEDIA_PURPOSES)[number];
// Só as artes originais têm caminho público antigo (legacyPaths);
// arte nova do mesmo uso (ex.: Natal) não pode herdar o caminho da
// outra, senão referência velha passaria a mostrar a arte errada.
const LEGACY_BUILTIN_PATHS: Record<string, string> = Object.fromEntries(
  BUILTIN_MEDIA.flatMap((m) =>
    (m.legacyPaths ?? []).map((old) => [old, m.sha256])),
);

function mediaPurposeOf(v: unknown): MediaPurpose {
  return MEDIA_PURPOSES.includes(v as MediaPurpose)
    ? (v as MediaPurpose) : "geral";
}

/** Token de acesso da imagem (gera e guarda se faltar). */
async function mediaTokenFor(sha256: string): Promise<string | null> {
  const row = await queryOne(
    "SELECT access_token FROM media WHERE sha256 = ?", [sha256],
    (r) => ({ token: r.access_token ? String(r.access_token) : null }),
  );
  if (!row) return null;
  if (row.token) return row.token;
  const token = newMediaToken();
  await exec("UPDATE media SET access_token = ? WHERE sha256 = ?",
    [token, sha256]);
  return token;
}

/** Onde a imagem está em uso (avisos, banners e corpo de avisos). */
async function mediaUsage(sha256: string): Promise<{ news: number; banners: number }> {
  const token = await mediaTokenFor(sha256);
  if (!token) return { news: 0, banners: 0 };
  const path = mediaPath(token);
  const [news, banners] = await Promise.all([
    count(
      `SELECT count(*) AS n FROM news
       WHERE image_url = ? OR instr(body, ?) > 0`,
      [path, token],
    ),
    count("SELECT count(*) AS n FROM banners WHERE image_url = ?", [path]),
  ]);
  return { news, banners };
}

/** Guarda a cópia interna da imagem e devolve o caminho próprio
    (/api/media?t=<token>). URL já interna é mantida como está. Se a
    cópia falhar, devolve imageUrl null + aviso claro: o salvamento
    NÃO quebra, mas a URL externa também não fica — membro nenhum
    carrega imagem de fora. */
async function localizeImage(
  rawUrl: string | null,
): Promise<{ imageUrl: string | null; warning: string | null }> {
  if (!rawUrl) return { imageUrl: null, warning: null };
  // Caminho público antigo das artes: vira o caminho interno com
  // token (a arte já está semeada no banco, schema v20).
  const legacySha = LEGACY_BUILTIN_PATHS[rawUrl];
  if (legacySha) {
    const token = await mediaTokenFor(legacySha);
    return token
      ? { imageUrl: mediaPath(token), warning: null }
      : { imageUrl: null, warning: "Salvo sem a imagem: ela não está mais na biblioteca." };
  }
  const internal = MEDIA_PATH_RE.exec(rawUrl);
  if (internal) {
    // Toque: media.created_at é o "último uso conhecido" para o GC
    // de órfãs (ver collectOrphanMedia). Reusar/pré-visualizar uma
    // cópia interna renova a carência dela, para uma imagem ainda em
    // edição (rascunho não salvo) nunca ser coletada no meio.
    await exec("UPDATE media SET created_at = ? WHERE access_token = ?",
      [Date.now(), internal[1] ?? ""]);
    return { imageUrl: rawUrl, warning: null };
  }
  try {
    const img = await fetchImageCopy(rawUrl);
    await exec(
      `INSERT INTO media (sha256, content_type, byte_size, bytes, source_url, created_at, access_token)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(sha256) DO UPDATE SET created_at = excluded.created_at`,
      [img.sha256, img.contentType, img.bytes.length, img.bytes,
       img.finalUrl.slice(0, 500), Date.now(), newMediaToken()],
    );
    const token = await mediaTokenFor(img.sha256);
    return { imageUrl: token ? mediaPath(token) : null, warning: null };
  } catch (err) {
    const reason = err instanceof ImageCopyError
      ? err.message : "erro inesperado ao baixar a imagem.";
    return {
      imageUrl: null,
      warning: `Salvo sem a imagem: não foi possível guardar uma cópia dela (${reason}) Confira o link e salve de novo para tentar outra vez.`,
    };
  }
}

/** Imagens externas no corpo do aviso viram cópias internas; as que
    falharem são removidas do texto (com aviso), nunca ficam externas. */
async function localizeBodyImages(
  html: string,
): Promise<{ html: string; warning: string | null }> {
  const srcs = [...html.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi)]
    .map((m) => m[1] as string);
  const external = [...new Set(srcs.filter((u) => !MEDIA_PATH_RE.test(u)))];
  // Imagens internas já no corpo: toque em lote (carência do GC).
  const internalTokens = [...new Set(
    srcs.map((u) => MEDIA_PATH_RE.exec(u)?.[1]).filter(Boolean),
  )] as string[];
  if (internalTokens.length > 0) {
    await exec(
      `UPDATE media SET created_at = ?
       WHERE access_token IN (${internalTokens.map(() => "?").join(", ")})`,
      [Date.now(), ...internalTokens],
    );
  }
  if (external.length === 0) return { html, warning: null };
  let out = html;
  const failed: string[] = [];
  // No máximo 10 imagens por aviso são copiadas; excedente é removido.
  for (const src of external.slice(0, 10)) {
    const { imageUrl } = await localizeImage(src);
    if (imageUrl) out = out.split(`src="${src}"`).join(`src="${imageUrl}"`);
    else failed.push(src);
  }
  for (const src of [...failed, ...external.slice(10)]) {
    out = out.replace(
      new RegExp(`<img\\b[^>]*\\bsrc="${src.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>`, "gi"),
      "",
    );
  }
  const removed = failed.length + Math.max(0, external.length - 10);
  return {
    html: out,
    warning: removed > 0
      ? `${removed} imagem(ns) do texto não puderam ser copiadas e foram removidas do aviso.`
      : null,
  };
}

/* GC de mídia pública órfã: cópia interna que nenhum aviso/banner
   referencia mais (imagem trocada, aviso/banner excluído, prévia
   abandonada no editor) continuava servida pelo link com token
   para quem o tivesse, para sempre. A coleta apaga em lote
   (máx. 100 por rodada) só o que está sem referência em
   news.image_url, news.body e banners.image_url E sem toque há
   mais de 7 dias (carência: protege rascunho em edição e página
   em cache; o hash é de 256 bits, não enumerável nesse período).
   Roda de forma oportunista ao salvar/excluir aviso/banner e ao
   copiar imagem (no máximo 1x/hora por instância) e forçada na
   ação "copiar imagens externas". Falha do GC nunca quebra o
   salvamento que o disparou. */
const MEDIA_GC_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
const MEDIA_GC_BATCH = 100;
const MEDIA_GC_MIN_INTERVAL_MS = 60 * 60 * 1000;
let lastMediaGcAt = 0;

async function collectOrphanMedia(
  force = false,
): Promise<{ removed: number; bytesRemoved: number }> {
  const now = Date.now();
  if (!force && now - lastMediaGcAt < MEDIA_GC_MIN_INTERVAL_MS) {
    return { removed: 0, bytesRemoved: 0 };
  }
  // Marca antes da consulta: chamadas simultâneas na mesma
  // instância não disparam coletas em paralelo.
  lastMediaGcAt = now;
  try {
    const rows = await query(
      `DELETE FROM media WHERE sha256 IN (
         SELECT m.sha256 FROM media m
         WHERE m.in_library = 0
           AND m.created_at < ?
           AND NOT EXISTS (
             SELECT 1 FROM news n
             WHERE n.image_url = '/api/media?t=' || m.access_token
                OR instr(n.body, m.access_token) > 0)
           AND NOT EXISTS (
             SELECT 1 FROM banners b
             WHERE b.image_url = '/api/media?t=' || m.access_token)
         ORDER BY m.created_at ASC LIMIT ${MEDIA_GC_BATCH})
       RETURNING byte_size`,
      [now - MEDIA_GC_GRACE_MS],
      (r) => num(r.byte_size),
      LARGE_QUERY_TIMEOUT_MS,
    );
    return {
      removed: rows.length,
      bytesRemoved: rows.reduce((sum, n) => sum + n, 0),
    };
  } catch (err) {
    console.warn("[media-gc] coleta de órfãs falhou:", err);
    return { removed: 0, bytesRemoved: 0 };
  }
}

const REPORT_STATUSES = ["pendente", "em_analise", "resolvida", "rejeitada"] as const;
type ReportStatus = (typeof REPORT_STATUSES)[number];

function reportOut(r: Record<string, unknown>) {
  return {
    id: num(r.id),
    reporterId: num(r.reporter_id),
    reporterName: r.reporter_name ? String(r.reporter_name) : null,
    reporterUsername: r.reporter_username ? String(r.reporter_username) : null,
    reportedUserId: num(r.reported_user_id),
    reportedName: r.reported_name ? String(r.reported_name) : null,
    reportedUsername: r.reported_username ? String(r.reported_username) : null,
    reason: String(r.reason),
    detail: r.detail ? String(r.detail) : null,
    status: (REPORT_STATUSES as readonly string[]).includes(String(r.status))
      ? (r.status as ReportStatus) : "pendente",
    assignedAdminId: numOrNull(r.assigned_admin_id),
    assignedName: r.assigned_name ? String(r.assigned_name) : null,
    resolution: r.resolution ? String(r.resolution) : null,
    createdAt: new Date(num(r.created_at)).toISOString(),
    updatedAt: new Date(num(r.updated_at)).toISOString(),
  };
}
const REPORT_SELECT = `SELECT rp.*,
    rep.name AS reporter_name, rep.username AS reporter_username,
    tgt.name AS reported_name, tgt.username AS reported_username,
    adm.name AS assigned_name
  FROM reports rp
  JOIN users rep ON rep.id = rp.reporter_id
  JOIN users tgt ON tgt.id = rp.reported_user_id
  LEFT JOIN users adm ON adm.id = rp.assigned_admin_id`;

function goalOut(r: Record<string, unknown>) {
  const target = num(r.target_cents);
  const current = num(r.current_cents);
  return {
    id: num(r.id), title: String(r.title),
    targetCents: target, currentCents: current,
    deadline: r.deadline ? String(r.deadline) : null,
    progressPercent: target > 0
      ? Math.min(100, Math.round((current / target) * 100)) : 0,
    createdAt: new Date(num(r.created_at)).toISOString(),
    updatedAt: new Date(num(r.updated_at)).toISOString(),
  };
}

function paymentOut(r: Record<string, unknown>) {
  return {
    id: num(r.id), userId: num(r.user_id),
    userName: r.user_name ? String(r.user_name) : null,
    username: r.username ? String(r.username) : null,
    amountCents: num(r.amount_cents), method: String(r.method),
    note: r.note ? String(r.note) : null,
    months: numOrNull(r.months),
    recordedBy: numOrNull(r.recorded_by),
    recordedByName: r.recorded_by_name ? String(r.recorded_by_name) : null,
    createdAt: new Date(num(r.created_at)).toISOString(),
  };
}
const PAYMENT_SELECT = `SELECT sp.*, u.name AS user_name,
    u.username AS username, adm.name AS recorded_by_name
  FROM subscription_payments sp
  JOIN users u ON u.id = sp.user_id
  LEFT JOIN users adm ON adm.id = sp.recorded_by`;

/** Soma meses de calendário a um timestamp (dia limitado ao mês). */
function addMonthsToTs(ts: number, months: number): number {
  const d = new Date(ts);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(
    d.getUTCFullYear(), d.getUTCMonth() + months, 1,
    d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(),
  ));
  const last = new Date(Date.UTC(
    target.getUTCFullYear(), target.getUTCMonth() + 1, 0,
  )).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.getTime();
}

/** Apaga a conta e TODOS os dados dela (cascata manual, num lote só).
    Conteúdo compartilhado sobrevive sem o autor: notícias ficam sem
    autor, licenças resgatadas/criadas perdem o vínculo, tickets de
    outras pessoas perdem o admin responsável e a auditoria é
    anonimizada. Quem chama confere as travas (si mesmo/último admin)
    e registra a auditoria depois. */
async function deleteUserCascade(target: UserRow) {
  const id = target.id;
  // backup_config é única e sem coluna de dono: pertence ao admin
  // dono (o primeiro admin). Excluir esse admin apaga a configuração
  // (refresh token do OneDrive e chaves protegidas); excluir outro
  // admin não desconecta o backup do dono.
  const isOwnerAdmin = target.role === "admin"
    && (await queryOne(
      "SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1",
      [], (r) => num(r.id),
    )) === id;
  const stmt = (sql: string, args: (string | number | null)[] = [id]) => ({ sql, args });
  const writes = [
    stmt("DELETE FROM ticket_messages WHERE ticket_id IN (SELECT id FROM tickets WHERE user_id = ?)"),
    stmt("DELETE FROM ticket_messages WHERE author_user_id = ?"),
    stmt("UPDATE tickets SET assigned_admin_id = NULL WHERE assigned_admin_id = ?"),
    stmt("DELETE FROM tickets WHERE user_id = ?"),
    stmt("DELETE FROM budgets WHERE category_id IN (SELECT id FROM categories WHERE user_id = ?)"),
    stmt("DELETE FROM tx_templates WHERE user_id = ?"),
    stmt("DELETE FROM category_rules WHERE user_id = ?"),
    stmt("DELETE FROM transactions WHERE user_id = ?"),
    stmt("DELETE FROM categories WHERE user_id = ?"),
    stmt("DELETE FROM caixinhas WHERE user_id = ?"),
    stmt("DELETE FROM card_invoice_payments WHERE user_id = ?"),
    stmt("DELETE FROM cards WHERE user_id = ?"),
    stmt("DELETE FROM card_configs WHERE user_id = ?"),
    stmt("DELETE FROM sessions WHERE user_id = ?"),
    stmt("DELETE FROM trusted_devices WHERE user_id = ?"),
    stmt("DELETE FROM login_challenges WHERE user_id = ?"),
    stmt("DELETE FROM login_events WHERE user_id = ?"),
    stmt("DELETE FROM totp_recovery_codes WHERE user_id = ?"),
    stmt("DELETE FROM account_recovery_codes WHERE user_id = ?"),
    stmt("DELETE FROM passkey_credentials WHERE user_id = ?"),
    stmt("DELETE FROM webauthn_challenges WHERE user_id = ?"),
    stmt("DELETE FROM notifications WHERE user_id = ?"),
    stmt("DELETE FROM content_engagement WHERE user_id = ?"),
    stmt("DELETE FROM user_goals WHERE user_id = ?"),
    stmt("DELETE FROM coupon_redemptions WHERE user_id = ?"),
    stmt("DELETE FROM user_preferences WHERE user_id = ?"),
    stmt("DELETE FROM subscription_payments WHERE user_id = ?"),
    // Schema v21: divisões dos dois lados somem (o lançamento da
    // outra pessoa fica), viagens e assinaturas dispensadas idem.
    stmt("DELETE FROM split_requests WHERE creator_id = ? OR target_id = ?", [id, id]),
    stmt("DELETE FROM subscription_dismissals WHERE user_id = ?"),
    stmt("DELETE FROM trips WHERE user_id = ?"),
    stmt("DELETE FROM almost_purchases WHERE user_id = ?"),
    stmt("DELETE FROM perfect_day_items WHERE user_id = ?"),
    stmt("DELETE FROM work_profiles WHERE user_id = ?"),
    stmt("DELETE FROM time_capsules WHERE user_id = ?"),
    stmt(`DELETE FROM duo_challenge_entries WHERE user_id = ?
          OR challenge_id IN (SELECT id FROM duo_challenges
                              WHERE creator_id = ? OR partner_id = ?)`, [id, id, id]),
    stmt("DELETE FROM duo_challenges WHERE creator_id = ? OR partner_id = ?", [id, id]),
    stmt("UPDATE subscription_payments SET recorded_by = NULL WHERE recorded_by = ?"),
    stmt("DELETE FROM follows WHERE follower_id = ? OR followed_id = ?", [id, id]),
    stmt("DELETE FROM reports WHERE reporter_id = ? OR reported_user_id = ?", [id, id]),
    stmt("UPDATE reports SET assigned_admin_id = NULL WHERE assigned_admin_id = ?"),
    stmt("UPDATE news SET author_id = NULL WHERE author_id = ?"),
    stmt("UPDATE licenses SET redeemed_by = NULL WHERE redeemed_by = ?"),
    stmt("UPDATE licenses SET created_by = NULL WHERE created_by = ?"),
    stmt("UPDATE audit_log SET actor_user_id = NULL, actor_email = NULL WHERE actor_user_id = ?"),
    stmt(
      "DELETE FROM login_attempts WHERE key IN (?, ?, ?, ?, ?, ?, ?)",
      [`login:email:${target.email}`, `totp:email:${target.email}`,
       `recover:email:${target.email}`,
       target.username ? `login:email:${target.username}` : "",
       `coupon:user:${id}`, `license:user:${id}`, `code:user:${id}`],
    ),
    ...(isOwnerAdmin ? [stmt("DELETE FROM backup_config", [])] : []),
    // Fase 4: organização avançada some com a conta; espaços/grupos
    // de outras pessoas perdem só a participação de quem saiu.
    stmt("DELETE FROM trash_items WHERE user_id = ?"),
    stmt("DELETE FROM attachments WHERE user_id = ?"),
    stmt("DELETE FROM reminders WHERE user_id = ?"),
    stmt(`DELETE FROM family_entries WHERE space_id IN
            (SELECT id FROM family_spaces WHERE owner_id = ?)`),
    stmt(`DELETE FROM family_members WHERE space_id IN
            (SELECT id FROM family_spaces WHERE owner_id = ?)`),
    stmt("DELETE FROM family_members WHERE user_id = ?"),
    // Lançamentos que a pessoa criou em espaço de outra pessoa
    // também somem (senão ficam órfãos, com descrição e valor).
    stmt("DELETE FROM family_entries WHERE created_by = ?"),
    stmt("DELETE FROM family_spaces WHERE owner_id = ?"),
    stmt(`DELETE FROM split_group_shares WHERE expense_id IN
            (SELECT e.id FROM split_group_expenses e
             JOIN split_groups g ON g.id = e.group_id WHERE g.owner_id = ?)`),
    stmt(`DELETE FROM split_group_expenses WHERE group_id IN
            (SELECT id FROM split_groups WHERE owner_id = ?)`),
    stmt(`DELETE FROM split_group_settlements WHERE group_id IN
            (SELECT id FROM split_groups WHERE owner_id = ?)`),
    stmt(`DELETE FROM split_group_members WHERE group_id IN
            (SELECT id FROM split_groups WHERE owner_id = ?)`),
    stmt("UPDATE split_group_members SET user_id = NULL WHERE user_id = ?"),
    // Despesas/acertos que a pessoa registrou em grupo de outra
    // pessoa somem junto (com as partes), sem deixar órfãos.
    stmt(`DELETE FROM split_group_shares WHERE expense_id IN
            (SELECT id FROM split_group_expenses WHERE created_by = ?)`),
    stmt("DELETE FROM split_group_expenses WHERE created_by = ?"),
    stmt("DELETE FROM split_group_settlements WHERE created_by = ?"),
    stmt("DELETE FROM split_groups WHERE owner_id = ?"),
    stmt(`DELETE FROM shared_goal_contributions WHERE user_id = ?
            OR goal_id IN (SELECT id FROM shared_goals
                           WHERE creator_id = ? OR partner_id = ?)`, [id, id, id]),
    stmt("DELETE FROM shared_goals WHERE creator_id = ? OR partner_id = ?", [id, id]),
    // Expansão Meryw: todos os registros são da própria conta.
    stmt("DELETE FROM expansion_records WHERE user_id = ?"),
    stmt("DELETE FROM oauth_states WHERE admin_user_id = ?"),
    stmt("DELETE FROM users WHERE id = ?"),
  ];
  await batchExec(writes);
}

/** Trava compartilhada: não apagar/rebaixar/suspender o último admin. */
async function assertNotLastAdmin(target: UserRow, verb: string) {
  // Só admin ativo (não suspenso) conta: suspender/rebaixar/excluir
  // um admin já suspenso não deixa o painel sem administrador, e um
  // segundo admin suspenso não salva o último admin ativo.
  if (target.role !== "admin" || target.suspended) return;
  const admins = await count(
    "SELECT count(*) AS n FROM users WHERE role = 'admin' AND suspended = 0",
  );
  if (admins <= 1) {
    throw new Error(`Não é possível ${verb} o único administrador do painel.`);
  }
}


/* ---------------- Fase 4: organização avançada ----------------
   Lixeira 30 dias, modelos, regras, comprovantes privados,
   lembretes, família/casal, grupos com acerto, objetivos a dois,
   histórico, assistente, status, novidades, ajuda e exportação
   premium. Leitura do que já existe nunca é barrada por plano;
   criar/usar exige o recurso "organizacao". */

const TRASH_DAYS = 30;
const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_USER = 200;
const MAX_ATTACHMENT_TOTAL_BYTES = 50 * 1024 * 1024;

async function phase4Gate(user: UserRow) {
  await assertEntitlement(user, "organizacao");
}
async function phase4Activity(
  user: UserRow, action: string, detail: string | null, ctx?: ActionContext,
) {
  await logAudit(user, action, detail, ctx);
}
async function purgeExpiredTrash(userId?: number) {
  if (userId) {
    await exec(
      "DELETE FROM trash_items WHERE user_id = ? AND expires_at <= ?",
      [userId, Date.now()],
    );
  } else {
    await exec("DELETE FROM trash_items WHERE expires_at <= ?", [Date.now()]);
  }
}
/** Foto do lançamento excluído para a lixeira (30 dias). */
async function moveTxToTrash(userId: number, targets: TxRow[]) {
  if (!targets.length) return;
  const cats = await query(
    "SELECT * FROM categories WHERE user_id = ?", [userId], toCatRow,
  );
  const catById = new Map(cats.map((c) => [c.id, c]));
  const now = Date.now();
  for (const t of targets) {
    const cat = catById.get(t.categoryId);
    const payload = JSON.stringify({
      tx: t,
      category: cat
        ? { name: cat.name, type: cat.type, color: cat.color } : null,
    });
    await exec(
      `INSERT INTO trash_items
         (user_id, kind, label, amount_cents, payload, deleted_at, expires_at)
       VALUES (?, 'lancamento', ?, ?, ?, ?, ?)`,
      [userId,
       (t.description || cat?.name || "Lançamento").slice(0, 140),
       t.amountCents, payload, now, now + TRASH_DAYS * 24 * 60 * 60 * 1000],
    );
  }
}
async function loadCategoryRules(userId: number): Promise<CategoryRule[]> {
  return query(
    `SELECT * FROM category_rules WHERE user_id = ? AND active = 1
     ORDER BY priority DESC, id ASC`,
    [userId],
    (r) => ({
      id: num(r.id), pattern: String(r.pattern),
      categoryId: num(r.category_id),
      type: String(r.type) === "receita" ? "receita" as const : "despesa" as const,
      priority: num(r.priority), active: bool(r.active),
    }),
  );
}
/** Aplica regra automática na criação: descrição que casa entra na
    categoria da regra (se ela ainda existir e for do mesmo tipo). */
async function applyCategoryRule(
  userId: number, type: "receita" | "despesa",
  description: string, categoryId: number,
): Promise<number> {
  try {
    const rules = await loadCategoryRules(userId);
    const hit = matchCategoryRule(rules, type, description);
    if (!hit) return categoryId;
    const cat = await ownCategory(userId, hit.categoryId);
    return cat && cat.type === type ? cat.id : categoryId;
  } catch { return categoryId; }
}
async function targetByUsername(username: string, selfId: number) {
  const target = await queryOne(
    "SELECT * FROM users WHERE lower(username) = ?",
    [normalizeUsername(username)], toUserRow,
  );
  if (!target || target.suspended || target.id === selfId) return null;
  return target;
}
type FamilyMemberRow = {
  id: number; spaceId: number; userId: number; role: string;
  status: string; name: string; username: string | null;
};
async function familyMembership(spaceId: number, userId: number) {
  return queryOne(
    `SELECT m.*, u.name AS member_name, u.username AS member_username
     FROM family_members m JOIN users u ON u.id = m.user_id
     WHERE m.space_id = ? AND m.user_id = ?`,
    [spaceId, userId],
    (r): FamilyMemberRow => ({
      id: num(r.id), spaceId: num(r.space_id), userId: num(r.user_id),
      role: String(r.role), status: String(r.status),
      name: String(r.member_name),
      username: r.member_username ? String(r.member_username) : null,
    }),
  );
}
async function requireFamily(spaceId: number, userId: number, roles?: string[]) {
  const space = await queryOne(
    "SELECT * FROM family_spaces WHERE id = ?", [spaceId],
    (r) => ({
      id: num(r.id), ownerId: num(r.owner_id), name: String(r.name),
      kind: String(r.kind),
    }),
  );
  const member = space ? await familyMembership(spaceId, userId) : null;
  if (!space || !member || member.status !== "ativo") {
    throw new Error("Espaço compartilhado não encontrado.");
  }
  if (roles && !roles.includes(member.role)) {
    throw new Error("Seu papel neste espaço não permite isso. Peça ao dono do espaço.");
  }
  return { space, member };
}
async function splitGroupAccess(groupId: number, userId: number) {
  const group = await queryOne(
    "SELECT * FROM split_groups WHERE id = ?", [groupId],
    (r) => ({ id: num(r.id), ownerId: num(r.owner_id), name: String(r.name) }),
  );
  if (!group) throw new Error("Grupo não encontrado.");
  if (group.ownerId !== userId) {
    const member = await queryOne(
      "SELECT id FROM split_group_members WHERE group_id = ? AND user_id = ?",
      [groupId, userId], (r) => num(r.id),
    );
    if (!member) throw new Error("Grupo não encontrado.");
  }
  return group;
}
function sniffAttachmentType(bytes: Uint8Array): string | null {
  const image = sniffImageType(bytes);
  if (image) return image;
  // PDF: assinatura %PDF-
  if (bytes.length > 5 && bytes[0] === 0x25 && bytes[1] === 0x50
      && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return "application/pdf";
  }
  return null;
}
const ACTIVITY_LABELS: Record<string, string> = {
  login: "Entrada na conta", login_falhou: "Tentativa de entrada recusada",
  registro: "Conta criada", senha_trocada: "Senha trocada",
  "2fa_ativado": "2FA ativado", "2fa_desativado": "2FA desativado",
  passkey_registrada: "Passkey registrada",
  passkey_removida: "Passkey removida",
  sessao_revogada: "Sessão encerrada",
  sessoes_revogadas: "Outras sessões encerradas",
  aparelho_revogado: "Aparelho esquecido",
  perfil_atualizado: "Perfil atualizado",
  codigos_recuperacao_conta: "Códigos de recuperação gerados",
  licenca_resgatada: "Licença resgatada", cupom_resgatado: "Cupom resgatado",
  lancamento_excluido: "Lançamento excluído (foi para a lixeira)",
  lixeira_restaurado: "Lançamento restaurado da lixeira",
  lixeira_esvaziada: "Lixeira esvaziada",
  modelo_criado: "Modelo de lançamento criado",
  regra_criada: "Regra automática criada",
  comprovante_anexado: "Comprovante anexado",
  comprovante_excluido: "Comprovante excluído",
  lembrete_criado: "Lembrete criado",
  familia_criada: "Espaço de família/casal criado",
  familia_convite: "Convite de família/casal enviado",
  grupo_divisao_criado: "Grupo de divisão criado",
  objetivo_dois_criado: "Objetivo a dois criado",
  exportacao_premium: "Exportação premium gerada",
};


/* ---------------- Expansão Meryw ----------------
   Sugestões aprovadas 1–15, 18–30, 33–47 e 98–100. Registros
   tipados da própria conta em expansion_records; leitura do que já
   existe nunca é barrada por plano, criar/usar exige "expansao".
   Nenhuma operação movimenta dinheiro de verdade: contribuir,
   aplicar arredondamento e receber são registros de organização. */

const EXPANSION_MAX_PER_USER = 2000;
const EXPANSION_MAX_PER_KIND = 500;

async function expansionGate(user: UserRow) {
  await assertEntitlement(user, "expansao");
}

function toExpansionRecord(r: Record<string, unknown>): ExpansionRecord {
  let meta: ExpansionMeta = {};
  try {
    const parsed = JSON.parse(String(r.meta ?? "{}")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      meta = parsed as ExpansionMeta;
    }
  } catch { meta = {}; }
  const kind = String(r.kind);
  return {
    id: num(r.id),
    kind: (isExpansionKind(kind) ? kind : "shopping_item") as ExpansionKind,
    title: String(r.title ?? ""),
    amountCents: num(r.amount_cents),
    secondaryCents: num(r.secondary_cents),
    quantity: Number(r.quantity ?? 0),
    date: r.date ? String(r.date) : null,
    dueDate: r.due_date ? String(r.due_date) : null,
    status: String(r.status ?? "ativo"),
    category: String(r.category ?? ""),
    note: String(r.note ?? ""),
    meta,
    createdAt: new Date(num(r.created_at)).toISOString(),
    updatedAt: new Date(num(r.updated_at)).toISOString(),
  };
}

async function loadExpansionRecords(userId: number): Promise<ExpansionRecord[]> {
  return query(
    `SELECT * FROM expansion_records WHERE user_id = ?
     ORDER BY kind ASC, COALESCE(due_date, date, '9999-12-31') ASC, id DESC
     LIMIT ?`,
    [userId, EXPANSION_MAX_PER_USER], toExpansionRecord,
    LARGE_QUERY_TIMEOUT_MS,
  );
}

async function loadExpansionContext(user: UserRow) {
  const today = saoPauloDateKey(Date.now());
  const [records, cats, txRows, caixinhaRows, cardRows, tripRows,
    goalRows, attachmentRows] = await Promise.all([
    loadExpansionRecords(user.id),
    query("SELECT * FROM categories WHERE user_id = ? ORDER BY type, sort, id",
      [user.id], toCatRow),
    query(
      `SELECT * FROM transactions WHERE user_id = ?
       ORDER BY date ASC, id ASC LIMIT 20000`,
      [user.id], toTxRow, LARGE_QUERY_TIMEOUT_MS,
    ),
    query("SELECT * FROM caixinhas WHERE user_id = ? ORDER BY id ASC",
      [user.id], toCaixinhaRow),
    query("SELECT * FROM cards WHERE user_id = ? ORDER BY id ASC",
      [user.id], (r) => ({
        id: num(r.id), name: String(r.name),
        closingDay: num(r.closing_day), dueDay: num(r.due_day),
        limitCents: numOrNull(r.limit_cents),
      })),
    query("SELECT * FROM trips WHERE user_id = ? ORDER BY start_date DESC, id DESC LIMIT 50",
      [user.id], (r) => ({
        id: num(r.id), name: String(r.name),
        destination: r.destination ? String(r.destination) : "",
        budgetCents: num(r.budget_cents),
        startDate: r.start_date ? String(r.start_date) : today,
        endDate: r.end_date ? String(r.end_date) : today,
      })),
    query("SELECT * FROM user_goals WHERE user_id = ? ORDER BY id ASC LIMIT 100",
      [user.id], goalOut),
    query(
      `SELECT id, filename, byte_size, created_at FROM attachments
       WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 200`,
      [user.id], (r) => ({
        id: num(r.id), filename: String(r.filename),
        byteSize: num(r.byte_size),
        createdAt: new Date(num(r.created_at)).toISOString(),
      }),
    ),
  ]);
  const catById = new Map(cats.map((c) => [c.id, c]));
  // created_at do lançamento: toTxRow não o expõe; buscar à parte
  // só id+created_at para a hora do registro (sugestão 19).
  const createdRows = await query(
    "SELECT id, created_at FROM transactions WHERE user_id = ? LIMIT 20000",
    [user.id], (r) => ({ id: num(r.id), createdAt: num(r.created_at) }),
    LARGE_QUERY_TIMEOUT_MS,
  );
  const createdById = new Map(createdRows.map((r) => [r.id, r.createdAt]));
  const transactions: ExpansionTx[] = txRows.map((t) => ({
    id: t.id, type: t.type, amountCents: t.amountCents, date: t.date,
    categoryName: catById.get(t.categoryId)?.name ?? "Sem categoria",
    description: t.description, status: t.status,
    paymentMethod: t.paymentMethod,
    createdAt: createdById.get(t.id) ?? Date.now(),
  }));
  const balanceCents = transactions
    .filter((t) => t.status === "pago")
    .reduce((s, t) => s + (t.type === "receita"
      ? t.amountCents : -t.amountCents), 0);
  const caixinhasCents = caixinhaRows.reduce((s, c) => s + c.netCents, 0);
  const trips = tripRows.map((trip) => {
    const linked = txRows.filter((t) => t.tripId === trip.id);
    const spentCents = linked
      .filter((t) => t.type === "despesa" && t.status === "pago")
      .reduce((s, t) => s + t.amountCents, 0);
    const pendingCents = linked
      .filter((t) => t.type === "despesa" && t.status === "pendente")
      .reduce((s, t) => s + t.amountCents, 0);
    return {
      ...trip, spentCents, pendingCents,
      remainingCents: trip.budgetCents - spentCents - pendingCents,
      daily: tripDailyBudget({
        budgetCents: trip.budgetCents, spentCents, pendingCents,
        startDate: trip.startDate, endDate: trip.endDate, today,
      }),
    };
  });
  return {
    today, records, cats, transactions, balanceCents, caixinhasCents,
    caixinhas: caixinhaRows.map((c) => ({
      id: c.id, name: c.name, kind: c.kind, netCents: c.netCents,
      grossKnown: !c.grossUnknown, goalCents: c.goalCents,
      maturityDate: c.maturityDate,
    })),
    cards: cardRows, trips, goals: goalRows, attachments: attachmentRows,
  };
}

function expansionOverviewData(
  user: UserRow,
  ctx: Awaited<ReturnType<typeof loadExpansionContext>>,
  locked: boolean,
) {
  const { today, records, transactions } = ctx;
  const monthlyCardSpend = (() => {
    const cutoff = addDaysKey(today, -90);
    const rows = transactions.filter((t) => t.type === "despesa"
      && t.status === "pago" && t.date >= cutoff
      && /cart[aã]o de cr[eé]dito/i.test(t.paymentMethod ?? ""));
    return Math.round(rows.reduce((s, t) => s + t.amountCents, 0) / 3);
  })();
  const car = carStats(records, today);
  const taxMei = taxAndMei(records, transactions, today);
  const mood = moodStats(records, today);
  const wallet = walletAndDividends(records, ctx.caixinhasCents, today);
  const years = [...new Set(transactions.map((t) => t.date.slice(0, 4)))]
    .filter((y) => /^\d{4}$/.test(y)).sort().reverse();
  const currentYear = today.slice(0, 4);
  return {
    locked,
    today,
    ownerName: user.name,
    records,
    categories: ctx.cats.map((c) => ({
      id: c.id, name: c.name, type: c.type, color: c.color,
    })),
    cards: ctx.cards,
    caixinhas: ctx.caixinhas,
    trips: ctx.trips,
    goals: ctx.goals,
    attachments: ctx.attachments,
    balanceCents: ctx.balanceCents,
    caixinhasCents: ctx.caixinhasCents,
    monthlyCardSpendCents: monthlyCardSpend,
    cardOffers: records.filter((r) => r.kind === "card_offer")
      .map((r) => cardOfferScore(r, monthlyCardSpend))
      .sort((a, b) => b.netBenefitCents - a.netBenefitCents),
    miles: records.filter((r) => r.kind === "miles").map((r) => ({
      id: r.id, title: r.title, quantity: r.quantity,
      dueDate: r.dueDate, status: r.status,
      daysLeft: r.dueDate
        ? Math.round((Date.parse(r.dueDate) - Date.parse(today)) / 86_400_000)
        : null,
      estimatedValueCents: Math.round(
        r.quantity / 1000
        * (typeof r.meta.valuePerThousandCents === "number"
          ? r.meta.valuePerThousandCents : 0)),
    })),
    shopping: shoppingAndPrices(records),
    car,
    house: houseBills(records, today),
    patterns: spendingPatterns(transactions, today),
    habits: challengesAndRoundups(records, transactions, today),
    wealth: wealthAndInflation(records, transactions, {
      balanceCents: ctx.balanceCents,
      caixinhasCents: ctx.caixinhasCents,
      walletCents: wallet.walletCents,
    }),
    wallet,
    taxMei,
    mood,
    retrospectiveYears: years.length ? years : [currentYear],
    retrospective: annualRetrospective(transactions, currentYear, {
      caixinhasCents: ctx.caixinhasCents,
      walletCents: wallet.walletCents,
    }),
    alerts: expansionAlerts(records, today, { car, taxMei, mood }),
  };
}


export const actions: Record<string, Handler> = {
  /* ---------- Conta e acesso ---------- */

  getAuthState: defineAction(
    z.object({ token: z.string().max(200).optional() }),
    async (args, ctx) => {
      const [user, config, total, publicView, maintenance, site] = await Promise.all([
        userFromToken(args.token), registrationConfig(), countUsers(),
        publicViewEnabled(), maintenanceEnabled(), siteSettings(),
      ]);
      const isFirstSetup = total === 0;
      if (user) await ensureCurrentDeviceTrusted(user, args.token, ctx);
      return {
        user: user ? await toUserOut(user) : null,
        isFirstSetup,
        canRegister: !maintenance
          && (isFirstSetup || (config.registrationOpen && total < config.maxUsers)),
        publicViewEnabled: publicView,
        maintenanceEnabled: maintenance,
        site,
      };
    },
  ),

  /* Tour guiado: concluir ou pular registra NA CONTA (schema v35),
     para não reaparecer em aparelho novo/navegação anônima. Antes o
     registro era só localStorage do aparelho. Idempotente: a
     primeira data fica (COALESCE), rever o tour não muda nada. */
  markTourSeen: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      await exec(
        "UPDATE users SET tour_seen_at = COALESCE(tour_seen_at, ?) WHERE id = ?",
        [Date.now(), user.id],
      );
      const seenAt = await queryOne(
        "SELECT tour_seen_at FROM users WHERE id = ?", [user.id],
        (r) => numOrNull(r.tour_seen_at),
      );
      return {
        ok: true,
        tourSeenAt: seenAt ? new Date(seenAt).toISOString() : null,
      };
    },
  ),

  /* Preferências da conta (schema v36): layout do painel/resumo,
     filtros salvos, primeiros passos dispensados e alertas
     dispensados registrados NA CONTA, para valerem em aparelho novo
     e não vazarem entre contas no mesmo aparelho. Atualização
     parcial: só os campos enviados mudam (o resto fica como está),
     com validação/tetos em server/accountPrefs.ts. Tema, olho de
     privacidade e modo foco continuam só no aparelho. */
  saveAccountPrefs: defineAction(
    z.object({
      token: tokenField,
      prefs: z.object({
        panelLayout: z.object({
          order: z.array(z.string().max(48)).max(24),
          hidden: z.array(z.string().max(48)).max(24),
        }).optional(),
        resumoLayout: z.object({
          order: z.array(z.string().max(48)).max(24),
          hidden: z.array(z.string().max(48)).max(24),
        }).optional(),
        savedFilters: z.array(z.object({
          id: z.string().max(80),
          name: z.string().max(48),
          search: z.string().max(120),
          type: z.enum(["todos", "receita", "despesa"]),
          status: z.enum(["todos", "pago", "pendente"]),
          categoryId: z.number().int().min(0),
          sort: z.enum(["data", "maior", "menor"]),
          group: z.enum(["data", "categoria", "pagamento", "tipo", "situacao"]),
        })).max(24).optional(),
        onboardingHidden: z.boolean().optional(),
        dismissedAlerts: z.array(z.string().max(200)).max(500).optional(),
      }),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const patch = normalizeAccountPrefs(args.prefs);
      const current = await queryOne(
        "SELECT account_prefs FROM users WHERE id = ?", [user.id],
        (r) => parseAccountPrefs(r.account_prefs),
      );
      const merged: AccountPrefs = { ...(current ?? {}), ...patch };
      await exec(
        "UPDATE users SET account_prefs = ? WHERE id = ?",
        [JSON.stringify(merged), user.id],
      );
      return { ok: true, accountPrefs: merged };
    },
  ),

  register: defineAction(
    z.object({
      name: z.string().trim().min(2, "Informe seu nome.").max(80),
      email: emailField,
      username: z.string().trim().min(1, "Escolha um nickname (@).").max(32),
      password: newPasswordField,
      // Aceite explícito dos documentos legais vigentes: sem marcar
      // a caixa (ou com versão desatualizada) o cadastro é recusado
      // aqui no servidor, não só na tela.
      acceptedLegal: z.literal(true, {
        error: "Para criar a conta, aceite a Política de Privacidade e a Política de Cookies.",
      }),
      privacyPolicyVersion: z.string().max(20),
      cookiesPolicyVersion: z.string().max(20),
    }),
    async (args, ctx) => {
      if (args.privacyPolicyVersion !== PRIVACY_POLICY_VERSION
        || args.cookiesPolicyVersion !== COOKIES_POLICY_VERSION) {
        throw new Error(
          "A Política de Privacidade ou a de Cookies foi atualizada. "
          + "Recarregue a página, leia a versão vigente e aceite para continuar.");
      }
      const username = normalizeUsername(args.username);
      const nickError = usernameError(username);
      if (nickError) throw new Error(nickError);
      const weak = strongPasswordError(args.password, args.email, args.name);
      if (weak) throw new Error(weak);
      const registerKey = `register:ip:${ctx.ip}`;
      if ((await countRecentAttempts(registerKey, 60 * 60 * 1000)) >= 10) {
        throw new Error("Muitas tentativas de registro. Aguarde um pouco e tente de novo.");
      }
      await recordAttempt(registerKey);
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
      // Mensagem genérica igual para e-mail e nickname em uso: não
      // confirma qual dos dois já tem conta (enumeração).
      if (existing) throw new Error("Não foi possível criar a conta com esses dados. Se você já tem conta, faça login; senão, confira e-mail e nickname e tente outro.");
      const nickTaken = await queryOne(
        "SELECT * FROM users WHERE username = ?", [username], toUserRow,
      );
      if (nickTaken) throw new Error("Não foi possível criar a conta com esses dados. Se você já tem conta, faça login; senão, confira e-mail e nickname e tente outro.");

      // Inserção atômica: o papel e o limite são decididos no próprio
      // INSERT, então dois registros simultâneos não viram dois admins
      // nem furam o limite de contas.
      let inserted: UserRow | null;
      const now = Date.now();
      try {
        inserted = await queryOne(
          `INSERT INTO users
             (name, username, email, password_hash, role, suspended,
              legal_accepted_at, privacy_policy_version,
              cookies_policy_version, created_at)
           SELECT ?, ?, ?, ?,
                  CASE WHEN (SELECT count(*) FROM users) = 0 THEN 'admin' ELSE 'user' END,
                  0, ?, ?, ?, ?
           WHERE (SELECT count(*) FROM users) = 0
              OR (? = 1 AND (SELECT count(*) FROM users) < ?)
           RETURNING *`,
          [args.name.trim(), username, args.email, await hashPassword(args.password),
            now, PRIVACY_POLICY_VERSION, COOKIES_POLICY_VERSION,
            now, config.registrationOpen ? 1 : 0, config.maxUsers],
          toUserRow,
        );
      } catch (err) {
        if (err instanceof Error && /unique|constraint/i.test(err.message)) {
          throw new Error("Não foi possível criar a conta com esses dados. Se você já tem conta, faça login; senão, confira e-mail e nickname e tente outro.");
        }
        throw err;
      }
      if (!inserted) {
        throw new Error("Os registros estão fechados ou o limite de contas foi atingido. Peça ao administrador para liberar o acesso.");
      }

      if (inserted.role === "admin") {
        // Lançamentos/categorias de antes do login passam a ser do admin,
        // para ninguém perder o que já foi lançado.
        await exec("UPDATE categories SET user_id = ? WHERE user_id IS NULL", [inserted.id]);
        await exec("UPDATE transactions SET user_id = ? WHERE user_id IS NULL", [inserted.id]);
        await exec("UPDATE caixinhas SET user_id = ? WHERE user_id IS NULL", [inserted.id]);
      }
      await ensureDefaults(inserted.id);
      const device = await resolveTrustedDevice(inserted.id, ctx, { countLogin: true });
      const { token, sessionId } = await createSession(inserted.id, ctx, device.id, true);
      await logAudit(inserted, "registro",
        `${inserted.role}; aceite privacidade v${PRIVACY_POLICY_VERSION}`
        + ` e cookies v${COOKIES_POLICY_VERSION}`, ctx);
      await recordLogin(inserted, sessionId, "registro", ctx, device, true);
      return { token, user: await toUserOut(inserted) };
    },
  ),

  login: defineAction(
    z.object({
      // E-mail ou nickname (@), no mesmo campo.
      email: z.string().trim().min(1, "Informe seu e-mail ou nickname.").max(160),
      password: z.string().min(1, "Informe a senha.").max(200),
    }),
    async (args, ctx) => {
      const identifier = normalizeUsername(args.email);
      const emailKey = `login:email:${identifier}`;
      const ipKey = `login:ip:${ctx.ip}`;
      const [emailFails, ipFails] = await Promise.all([
        countRecentAttempts(emailKey, 15 * 60 * 1000),
        countRecentAttempts(ipKey, 15 * 60 * 1000),
      ]);
      if (emailFails >= 10 || ipFails >= 30) {
        throw new Error("Muitas tentativas de login. Aguarde 15 minutos e tente de novo.");
      }
      const user = await queryOne(
        "SELECT * FROM users WHERE email = ? OR username = ?",
        [identifier, identifier], toUserRow,
      );
      // E-mail inexistente verifica contra hash fictício: mesmo tempo
      // de resposta e mesma mensagem, sem revelar se a conta existe.
      const passwordOk = await verifyPassword(
        args.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH,
      );
      if (!user || !passwordOk) {
        await Promise.all([recordAttempt(emailKey), recordAttempt(ipKey)]);
        if (user) await logAudit(user, "login_falhou", "senha incorreta", ctx);
        throw new Error("E-mail/nickname ou senha incorretos.");
      }
      await refreshSuspension(user);
      if (user.suspended) throw new Error(suspensionMessage(user));
      // Hash antigo (menos iterações) é refeito no padrão atual.
      const storedIterations = Number(user.passwordHash.split("$")[1]);
      if (!Number.isInteger(storedIterations) || storedIterations < PBKDF2_ITERATIONS) {
        await exec("UPDATE users SET password_hash = ? WHERE id = ?",
          [await hashPassword(args.password), user.id]);
      }
      // 2FA ativo: a senha certa ainda não cria sessão. Devolve um
      // desafio de curta duração para a segunda etapa (código do
      // autenticador ou de recuperação) em loginTotp.
      if (user.totpEnabled && user.totpSecret) {
        await exec("DELETE FROM login_challenges WHERE user_id = ? OR expires_at < ?",
          [user.id, Date.now()]);
        const challengeToken = toHex(crypto.getRandomValues(new Uint8Array(32)));
        const now = Date.now();
        await exec(
          "INSERT INTO login_challenges (user_id, token_hash, attempts, expires_at, created_at) VALUES (?, ?, 0, ?, ?)",
          [user.id, await sha256Hex(challengeToken), now + LOGIN_CHALLENGE_TTL_MS, now],
        );
        return { requiresTotp: true as const, challengeToken };
      }
      await clearAttempts(emailKey);
      await exec("DELETE FROM sessions WHERE expires_at < ?", [Date.now()]);
      const device = await resolveTrustedDevice(user.id, ctx, { countLogin: true });
      const { token, sessionId } = await createSession(user.id, ctx, device.id, true);
      await recordLogin(user, sessionId, "senha", ctx, device);
      return { requiresTotp: false as const, token, user: await toUserOut(user) };
    },
  ),

  /* Segunda etapa do login com 2FA: código TOTP de 6 dígitos ou um
     código de recuperação (uso único). Sem desafio válido — que só
     nasce depois de e-mail+senha corretos — nada aqui revela se a
     conta existe. Falhas contam no limite de tentativas existente e
     num limite próprio, e o desafio morre após poucas tentativas. */
  loginTotp: defineAction(
    z.object({
      challengeToken: z.string().min(1, "Código inválido ou expirado. Faça login de novo.").max(200),
      code: z.string().trim().min(1, "Informe o código.").max(40),
    }),
    async (args, ctx) => {
      const invalid = "Código inválido ou expirado. Confira o código e tente de novo.";
      const challenge = await queryOne(
        `SELECT c.id AS challenge_id, c.attempts AS attempts,
                c.expires_at AS challenge_expires_at, u.*
         FROM login_challenges c JOIN users u ON u.id = c.user_id
         WHERE c.token_hash = ?`,
        [await sha256Hex(args.challengeToken)],
        (r) => ({
          challengeId: num(r.challenge_id),
          attempts: num(r.attempts),
          expiresAt: num(r.challenge_expires_at),
          user: toUserRow(r),
        }),
      );
      if (!challenge || challenge.expiresAt < Date.now()) {
        if (challenge) await exec("DELETE FROM login_challenges WHERE id = ?", [challenge.challengeId]);
        throw new Error(invalid);
      }
      const { user } = challenge;
      const emailKey = `login:email:${user.email}`;
      const ipKey = `login:ip:${ctx.ip}`;
      const totpEmailKey = `totp:email:${user.email}`;
      const totpIpKey = `totp:ip:${ctx.ip}`;
      const [totpEmailFails, totpIpFails] = await Promise.all([
        countRecentAttempts(totpEmailKey, 15 * 60 * 1000),
        countRecentAttempts(totpIpKey, 15 * 60 * 1000),
      ]);
      if (totpEmailFails >= 10 || totpIpFails >= 30
        || challenge.attempts >= LOGIN_CHALLENGE_MAX_ATTEMPTS) {
        await exec("DELETE FROM login_challenges WHERE id = ?", [challenge.challengeId]);
        throw new Error("Muitas tentativas. Aguarde 15 minutos e faça login de novo.");
      }
      await refreshSuspension(user);
      if (user.suspended) {
        await exec("DELETE FROM login_challenges WHERE id = ?", [challenge.challengeId]);
        throw new Error(suspensionMessage(user));
      }
      if (!user.totpEnabled || !user.totpSecret) {
        await exec("DELETE FROM login_challenges WHERE id = ?", [challenge.challengeId]);
        throw new Error(invalid);
      }
      const counter = await verifyTotpCode(user.totpSecret, args.code, user.totpLastCounter);
      const ok = counter !== null || (await consumeRecoveryCode(user.id, args.code));
      if (!ok) {
        await Promise.all([
          exec("UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ?",
            [challenge.challengeId]),
          recordAttempt(emailKey), recordAttempt(ipKey),
          recordAttempt(totpEmailKey), recordAttempt(totpIpKey),
        ]);
        throw new Error(invalid);
      }
      if (counter !== null) {
        await exec("UPDATE users SET totp_last_counter = ? WHERE id = ?", [counter, user.id]);
      }
      await exec("DELETE FROM login_challenges WHERE id = ?", [challenge.challengeId]);
      await Promise.all([
        clearAttempts(emailKey), clearAttempts(totpEmailKey),
      ]);
      await exec("DELETE FROM sessions WHERE expires_at < ?", [Date.now()]);
      const device = await resolveTrustedDevice(user.id, ctx, { countLogin: true });
      const { token, sessionId } = await createSession(user.id, ctx, device.id, true);
      await recordLogin(user, sessionId, "senha + 2FA", ctx, device);
      return { token, user: await toUserOut(user) };
    },
  ),

  logout: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await exec("DELETE FROM sessions WHERE token_hash = ?", [await sha256Hex(args.token)]);
      return { ok: true };
    },
  ),

  /* ---------- Verificação em duas etapas (2FA/TOTP) ----------
     Opt-in por conta, na área da conta. Ativar exige a senha e um
     código válido do autenticador; o segredo só aparece nessa
     ativação. Desativar exige senha + código válido. */

  totpStatus: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const remaining = user.totpEnabled
        ? await count(
          "SELECT count(*) AS n FROM totp_recovery_codes WHERE user_id = ? AND used_at IS NULL",
          [user.id],
        )
        : 0;
      return {
        enabled: user.totpEnabled,
        enabledAt: user.totpEnabledAt ? new Date(user.totpEnabledAt).toISOString() : null,
        recoveryCodesRemaining: remaining,
      };
    },
  ),

  totpSetupStart: defineAction(
    z.object({ token: tokenField, password: z.string().min(1, "Informe sua senha.").max(200) }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      if (user.totpEnabled) throw new Error("A verificação em duas etapas já está ativa nesta conta.");
      await verifyPasswordRateLimited(
        user, args.password, "ativar 2FA", ctx, "Senha incorreta.",
      );
      // 160 bits de segredo, como recomendam os autenticadores.
      const secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)));
      const expiresAt = Date.now() + TOTP_SETUP_TTL_MS;
      await exec(
        "UPDATE users SET totp_pending_secret = ?, totp_pending_expires_at = ? WHERE id = ?",
        [secret, expiresAt, user.id],
      );
      const label = encodeURIComponent(`Meryw:${user.email}`);
      const otpauthUrl =
        `otpauth://totp/${label}?secret=${secret}` +
        `&issuer=${encodeURIComponent("Meryw")}` +
        `&algorithm=SHA1&digits=6&period=${TOTP_PERIOD_S}`;
      return { secret: groupSecret(secret), otpauthUrl, expiresAt: new Date(expiresAt).toISOString() };
    },
  ),

  totpSetupConfirm: defineAction(
    z.object({
      token: tokenField,
      code: z.string().trim().min(1, "Informe o código de 6 dígitos.").max(20),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      if (user.totpEnabled) throw new Error("A verificação em duas etapas já está ativa nesta conta.");
      if (!user.totpPendingSecret || !user.totpPendingExpiresAt
        || user.totpPendingExpiresAt < Date.now()) {
        throw new Error("A ativação expirou. Comece de novo para gerar um novo QR code.");
      }
      const counter = await verifyTotpCode(user.totpPendingSecret, args.code, null);
      if (counter === null) {
        throw new Error("Código incorreto. Confira o código no aplicativo autenticador e tente de novo.");
      }
      const now = Date.now();
      await exec(
        `UPDATE users SET totp_secret = totp_pending_secret, totp_enabled = 1,
           totp_pending_secret = NULL, totp_pending_expires_at = NULL,
           totp_last_counter = ?, totp_enabled_at = ?
         WHERE id = ?`,
        [counter, now, user.id],
      );
      const recoveryCodes = await issueRecoveryCodes(user.id);
      await logAudit(user, "2fa_ativado", null, ctx);
      return { ok: true, recoveryCodes };
    },
  ),

  totpDisable: defineAction(
    z.object({
      token: tokenField,
      password: z.string().min(1, "Informe sua senha.").max(200),
      code: z.string().trim().min(1, "Informe o código.").max(40),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      if (!user.totpEnabled || !user.totpSecret) {
        throw new Error("A verificação em duas etapas não está ativa nesta conta.");
      }
      await verifyPasswordRateLimited(
        user, args.password, "desativar 2FA", ctx, "Senha incorreta.",
      );
      const counter = await verifyTotpCode(user.totpSecret, args.code, user.totpLastCounter);
      const ok = counter !== null || (await consumeRecoveryCode(user.id, args.code));
      if (!ok) throw new Error("Código incorreto. Confira o código e tente de novo.");
      await batchExec([
        {
          sql: `UPDATE users SET totp_secret = NULL, totp_enabled = 0,
                  totp_pending_secret = NULL, totp_pending_expires_at = NULL,
                  totp_last_counter = NULL, totp_enabled_at = NULL
                WHERE id = ?`,
          args: [user.id],
        },
        { sql: "DELETE FROM totp_recovery_codes WHERE user_id = ?", args: [user.id] },
        { sql: "DELETE FROM login_challenges WHERE user_id = ?", args: [user.id] },
        // Encerra as outras sessões: quem estiver logado em outro
        // aparelho precisa entrar de novo (já sem o 2FA).
        {
          sql: "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?",
          args: [user.id, await sha256Hex(args.token)],
        },
      ]);
      await logAudit(user, "2fa_desativado", null, ctx);
      return { ok: true };
    },
  ),

  /* ---------- Sessões ativas e alerta de novo acesso ----------
     Lista os aparelhos logados (rótulo aproximado, criado/último
     uso), permite revogar um ou todos os outros, e mostra os
     acessos recentes ainda não confirmados pelo dono. */

  listSessions: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const currentHash = await sha256Hex(args.token);
      const rows = await query(
        `SELECT id, token_hash, device_label, created_at, last_seen_at, expires_at
         FROM sessions WHERE user_id = ? AND expires_at >= ?
         ORDER BY coalesce(last_seen_at, created_at) DESC`,
        [user.id, Date.now()],
        (r) => ({
          id: num(r.id),
          current: String(r.token_hash) === currentHash,
          deviceLabel: r.device_label ? String(r.device_label) : "Aparelho desconhecido",
          createdAt: new Date(num(r.created_at)).toISOString(),
          lastSeenAt: r.last_seen_at
            ? new Date(num(r.last_seen_at)).toISOString() : null,
          expiresAt: new Date(num(r.expires_at)).toISOString(),
        }),
      );
      return { sessions: rows };
    },
  ),

  revokeSession: defineAction(
    z.object({ token: tokenField, sessionId: z.number().int().positive() }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      const rows = await query(
        "DELETE FROM sessions WHERE id = ? AND user_id = ? RETURNING id",
        [args.sessionId, user.id], (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Sessão não encontrada.");
      await logAudit(user, "sessao_revogada", `sessão ${args.sessionId}`, ctx);
      return { ok: true };
    },
  ),

  revokeOtherSessions: defineAction(
    z.object({ token: tokenField }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      const rows = await query(
        "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ? RETURNING id",
        [user.id, await sha256Hex(args.token)], (r) => num(r.id),
      );
      await logAudit(user, "sessoes_revogadas", `${rows.length} outra(s) sessão(ões)`, ctx);
      return { ok: true, revoked: rows.length };
    },
  ),

  loginAlerts: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const current = await queryOne(
        "SELECT id FROM sessions WHERE token_hash = ?",
        [await sha256Hex(args.token)], (r) => num(r.id),
      );
      const rows = await query(
        `SELECT id, session_id, method, device_label, trusted_device_id, created_at
         FROM login_events
         WHERE user_id = ? AND acknowledged_at IS NULL
           AND (session_id IS NULL OR session_id <> ?)
         ORDER BY created_at DESC LIMIT 10`,
        [user.id, current ?? -1],
        (r) => ({
          id: num(r.id),
          method: String(r.method),
          deviceLabel: r.device_label ? String(r.device_label) : "Aparelho desconhecido",
          trustedDeviceId: numOrNull(r.trusted_device_id),
          createdAt: new Date(num(r.created_at)).toISOString(),
        }),
      );
      return { alerts: rows };
    },
  ),

  ackLoginAlerts: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      await exec(
        "UPDATE login_events SET acknowledged_at = ? WHERE user_id = ? AND acknowledged_at IS NULL",
        [Date.now(), user.id],
      );
      return { ok: true };
    },
  ),

  /* Aparelhos confiáveis (celular e PC, cada navegador/app fixado
     uma vez): lista com primeiro/último acesso, renomear e revogar.
     Revogar encerra as sessões daquele aparelho; se ele entrar de
     novo, é tratado como desconhecido e gera alerta. */
  listTrustedDevices: defineAction(
    z.object({ token: tokenField }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await ensureCurrentDeviceTrusted(user, args.token, ctx);
      const currentHash = ctx.deviceId && DEVICE_ID_RE.test(ctx.deviceId)
        ? await deviceHash(ctx.deviceId) : null;
      const rows = await query(
        `SELECT d.id, d.device_hash, d.label, d.first_seen_at,
                d.last_seen_at, d.login_count,
                (SELECT count(*) FROM sessions s
                 WHERE s.trusted_device_id = d.id AND s.expires_at >= ?) AS active_sessions
         FROM trusted_devices d
         WHERE d.user_id = ?
         ORDER BY d.last_seen_at DESC`,
        [Date.now(), user.id],
        (r) => ({
          id: num(r.id),
          current: currentHash !== null && String(r.device_hash) === currentHash,
          label: String(r.label),
          firstSeenAt: new Date(num(r.first_seen_at)).toISOString(),
          lastSeenAt: new Date(num(r.last_seen_at)).toISOString(),
          loginCount: num(r.login_count),
          activeSessions: num(r.active_sessions),
        }),
      );
      return { devices: rows };
    },
  ),

  renameTrustedDevice: defineAction(
    z.object({
      token: tokenField,
      deviceId: z.number().int().positive(),
      label: z.string().trim().min(1, "Informe um nome para o aparelho.").max(60),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        "UPDATE trusted_devices SET label = ? WHERE id = ? AND user_id = ? RETURNING id",
        [args.label, args.deviceId, user.id], (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Aparelho não encontrado.");
      return { ok: true };
    },
  ),

  revokeTrustedDevice: defineAction(
    z.object({ token: tokenField, deviceId: z.number().int().positive() }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      const device = await queryOne(
        "SELECT id, label FROM trusted_devices WHERE id = ? AND user_id = ?",
        [args.deviceId, user.id],
        (r) => ({ id: num(r.id), label: String(r.label) }),
      );
      if (!device) throw new Error("Aparelho não encontrado.");
      const ended = await query(
        "DELETE FROM sessions WHERE trusted_device_id = ? AND user_id = ? RETURNING id",
        [device.id, user.id], (r) => num(r.id),
      );
      await batchExec([
        { sql: "UPDATE login_events SET trusted_device_id = NULL WHERE trusted_device_id = ?",
          args: [device.id] },
        { sql: "DELETE FROM trusted_devices WHERE id = ? AND user_id = ?",
          args: [device.id, user.id] },
      ]);
      await logAudit(user, "aparelho_revogado",
        `${device.label}; ${ended.length} sessão(ões) encerrada(s)`, ctx);
      return { ok: true, revokedSessions: ended.length };
    },
  ),

  /* ---------- Senha: troca e recuperação sem e-mail ----------
     Trocar exige a senha atual. Recuperar (esqueci a senha) usa um
     código de recuperação da conta gerado antes, na área logada:
     uso único, só o hash no banco. Sem serviço de e-mail pago, é o
     caminho gratuito viável — quem nunca gerou o código e perdeu a
     senha depende do administrador (que pode suspender/reativar,
     mas não lê a senha de ninguém). Se o 2FA estiver ativo, a
     recuperação pede também o código do autenticador/recuperação
     do 2FA. Depois de recuperar, todas as sessões caem. */

  changePassword: defineAction(
    z.object({
      token: tokenField,
      currentPassword: z.string().min(1, "Informe a senha atual.").max(200),
      newPassword: newPasswordField,
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await verifyPasswordRateLimited(
        user, args.currentPassword, "trocar senha", ctx,
        "Senha atual incorreta.",
      );
      const weak = strongPasswordError(args.newPassword, user.email, user.name);
      if (weak) throw new Error(weak);
      await exec("UPDATE users SET password_hash = ? WHERE id = ?",
        [await hashPassword(args.newPassword), user.id]);
      await exec(
        "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?",
        [user.id, await sha256Hex(args.token)],
      );
      await exec(
        "UPDATE sessions SET reauthenticated_at = ? WHERE token_hash = ? AND user_id = ?",
        [Date.now(), await sha256Hex(args.token), user.id],
      );
      await logAudit(user, "senha_trocada", null, ctx);
      return { ok: true };
    },
  ),

  /* Perfil de membro + configurações da conta (todos os usuários).
     Perfil público mostra só nome, @, bio, plano e desde quando é
     membro — nunca e-mail nem dados financeiros. */
  updateProfile: defineAction(
    z.object({
      token: tokenField,
      name: z.string().trim().min(2, "Informe seu nome.").max(80),
      username: z.string().trim().max(32).optional(),
      visibility: z.enum(["publico", "privado"]),
      bio: z.string().trim().max(160).optional(),
      socialLinks: socialLinksField,
      // Gastos públicos (opt-in da própria conta) e máscara própria.
      publicExpenses: z.boolean().optional(),
      publicExpensesMaskValues: z.boolean().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      let username: string | null = user.username;
      if (args.username !== undefined) {
        const raw = args.username.trim();
        if (!raw) {
          username = null;
        } else {
          username = normalizeUsername(raw);
          const err = usernameError(username);
          if (err) throw new Error(err);
          const taken = await queryOne(
            "SELECT id FROM users WHERE username = ? AND id <> ?",
            [username, user.id], (r) => num(r.id),
          );
          if (taken) throw new Error("Esse nickname já está em uso. Escolha outro.");
        }
      }
      if (args.visibility === "publico" && !username) {
        throw new Error("Para deixar o perfil público, escolha um nickname (@).");
      }
      const socialLinks = validateSocialLinks(args.socialLinks, user.socialLinks);
      const publicExpenses = args.publicExpenses ?? user.publicExpenses;
      // Trava do plano só ao LIGAR os gastos públicos; quem já tinha
      // ligado não é forçado a desligar ao salvar o perfil.
      if (publicExpenses && !user.publicExpenses) {
        await assertEntitlement(user, "gastos_publicos");
      }
      if (args.visibility === "publico" && user.profileVisibility !== "publico") {
        await assertEntitlement(user, "perfil_publico");
      }
      const publicExpensesMask = args.publicExpensesMaskValues
        ?? user.publicExpensesMaskValues;
      try {
        await exec(
          `UPDATE users SET name = ?, username = ?, profile_visibility = ?,
                  bio = ?, social_links = ?, public_expenses = ?,
                  public_expenses_mask_values = ? WHERE id = ?`,
          // Bio omitida preserva a atual; bio vazia apaga de propósito.
          [args.name, username, args.visibility,
           args.bio === undefined ? user.bio : (args.bio.trim() || null),
           JSON.stringify(socialLinks), publicExpenses ? 1 : 0,
           publicExpensesMask ? 1 : 0, user.id],
        );
      } catch {
        throw new Error("Esse nickname já está em uso. Escolha outro.");
      }
      await logAudit(user, "perfil_atualizado",
        `visibilidade: ${args.visibility}${username ? ` · @${username}` : ""}`
        + ` · gastos públicos: ${publicExpenses ? "sim" : "não"}`
        + `${publicExpenses && publicExpensesMask ? " (valores mascarados)" : ""}`,
        ctx);
      const fresh = await requireUser(args.token);
      return { user: await toUserOut(fresh) };
    },
  ),

  listPublicMembers: defineAction(
    z.object({ token: tokenField, query: z.string().trim().max(60).optional() }),
    async (args) => {
      const me = await requireUser(args.token);
      const q = (args.query ?? "").replace(/^@+/, "").toLowerCase();
      // Busca no SQL, antes do LIMIT: filtrar depois cortaria membros
      // que existem além dos 100 primeiros. %/_/\ do texto são
      // literais (ESCAPE), não curingas.
      const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
      const rows = await query(
        `SELECT u.*, p.name AS plan_name,
                (SELECT count(*) FROM follows f WHERE f.followed_id = u.id)
                  AS followers_count,
                (SELECT count(*) FROM follows f WHERE f.follower_id = u.id)
                  AS following_count,
                EXISTS (SELECT 1 FROM follows f
                        WHERE f.follower_id = ? AND f.followed_id = u.id)
                  AS is_following
         FROM users u
         LEFT JOIN plans p ON p.id = u.plan_id
         WHERE u.profile_visibility = 'publico' AND u.username IS NOT NULL
           AND u.suspended = 0
           AND (? = '' OR lower(u.username) LIKE ? ESCAPE '\\'
                OR lower(u.name) LIKE ? ESCAPE '\\')
         ORDER BY u.name COLLATE NOCASE ASC LIMIT 100`,
        [me.id, q, like, like], (r) => ({
          user: toUserRow(r),
          planName: r.plan_name ? String(r.plan_name) : null,
          followersCount: num(r.followers_count),
          followingCount: num(r.following_count),
          isFollowing: bool(r.is_following),
        }),
      );
      // Deduplicação: um membro por @ (a lista já vem de users, mas
      // qualquer junção futura não pode duplicar a pessoa na tela).
      const seen = new Set<string>();
      const members = rows
        .filter(({ user }) => {
          const key = (user.username ?? `id:${user.id}`).toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .map(({ user, planName, followersCount, followingCount, isFollowing }) => ({
          name: user.name, username: user.username, bio: user.bio,
          planName, memberSince: new Date(user.createdAt).toISOString(),
          role: user.role, visibility: user.profileVisibility,
          verified: user.verified, socialLinks: user.socialLinks,
          followersCount, followingCount, isFollowing,
        }));
      return { members };
    },
  ),

  /* Página inicial deslogada: quem optou por deixar os gastos
     públicos. Sem e-mail, sem redes sociais, sem valores aqui —
     só nome, @, bio e se os valores estão mascarados. Chave geral
     desligada = lista vazia. */
  listPublicProfiles: defineAction(
    z.object({ token: z.string().max(200).optional() }),
    async () => {
      const [enabled, globalMask, owners] = await Promise.all([
        publicViewEnabled(), publicMaskEnabled(), publicExpensesUsers(),
      ]);
      return {
        publicViewEnabled: enabled,
        profiles: owners.map((u) => ({
          id: u.id, name: u.name, username: u.username, bio: u.bio,
          role: u.role, verified: u.verified,
          memberSince: new Date(u.createdAt).toISOString(),
          maskedValues: u.publicExpensesMaskValues || globalMask,
        })),
      };
    },
  ),

  getMemberProfile: defineAction(
    z.object({ token: tokenField, username: z.string().trim().min(1).max(32) }),
    async (args) => {
      const me = await requireUser(args.token);
      const username = normalizeUsername(args.username);
      const row = await queryOne(
        `SELECT u.*, p.name AS plan_name,
                (SELECT count(*) FROM follows f WHERE f.followed_id = u.id)
                  AS followers_count,
                (SELECT count(*) FROM follows f WHERE f.follower_id = u.id)
                  AS following_count,
                EXISTS (SELECT 1 FROM follows f
                        WHERE f.follower_id = ? AND f.followed_id = u.id)
                  AS is_following
         FROM users u
         LEFT JOIN plans p ON p.id = u.plan_id WHERE u.username = ?`,
        [me.id, username],
        (r) => ({
          user: toUserRow(r),
          planName: r.plan_name ? String(r.plan_name) : null,
          followersCount: num(r.followers_count),
          followingCount: num(r.following_count),
          isFollowing: bool(r.is_following),
        }),
      );
      if (!row || row.user.suspended
        || (row.user.profileVisibility !== "publico" && row.user.id !== me.id && me.role !== "admin")) {
        throw new Error("Perfil não encontrado ou privado.");
      }
      const { user, planName, followersCount, followingCount, isFollowing } = row;
      return {
        profile: {
          name: user.name, username: user.username, bio: user.bio,
          planName, memberSince: new Date(user.createdAt).toISOString(),
          isMe: user.id === me.id,
          visibility: user.profileVisibility,
          role: user.role,
          verified: user.verified, socialLinks: user.socialLinks,
          followersCount, followingCount, isFollowing,
          subscriptionStatus: user.id === me.id || me.role === "admin"
            ? user.subscriptionStatus : null,
        },
      };
    },
  ),

  accountRecoveryStatus: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const remaining = await count(
        "SELECT count(*) AS n FROM account_recovery_codes WHERE user_id = ? AND used_at IS NULL",
        [user.id],
      );
      return { codesRemaining: remaining };
    },
  ),

  generateAccountRecoveryCodes: defineAction(
    z.object({
      token: tokenField,
      password: z.string().min(1, "Informe sua senha.").max(200),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await verifyPasswordRateLimited(
        user, args.password, "gerar códigos de recuperação", ctx,
        "Senha incorreta.",
      );
      const codes = Array.from({ length: 5 }, newRecoveryCode);
      const now = Date.now();
      const writes: { sql: string; args: (string | number)[] }[] = [
        { sql: "DELETE FROM account_recovery_codes WHERE user_id = ?", args: [user.id] },
      ];
      for (const code of codes) {
        writes.push({
          sql: "INSERT INTO account_recovery_codes (user_id, code_hash, used_at, created_at) VALUES (?, ?, NULL, ?)",
          args: [user.id, await sha256Hex(normalizeRecoveryCode(code)), now],
        });
      }
      await batchExec(writes);
      await logAudit(user, "codigos_recuperacao_conta", "gerados (5)", ctx);
      return { codes };
    },
  ),

  resetPasswordWithRecovery: defineAction(
    z.object({
      email: emailField,
      code: z.string().trim().min(1, "Informe o código de recuperação da conta.").max(40),
      newPassword: newPasswordField,
      totpCode: z.string().trim().max(40).optional(),
    }),
    async (args, ctx) => {
      const generic = "Não foi possível recuperar. Confira e-mail, código e tente de novo.";
      const emailKey = `recover:email:${args.email}`;
      const ipKey = `recover:ip:${ctx.ip}`;
      const [emailFails, ipFails] = await Promise.all([
        countRecentAttempts(emailKey, 15 * 60 * 1000),
        countRecentAttempts(ipKey, 15 * 60 * 1000),
      ]);
      if (emailFails >= 5 || ipFails >= 20) {
        throw new Error("Muitas tentativas. Aguarde 15 minutos e tente de novo.");
      }
      const weak = strongPasswordError(args.newPassword, args.email);
      if (weak) throw new Error(weak);
      const user = await queryOne(
        "SELECT * FROM users WHERE email = ?", [args.email], toUserRow,
      );
      const normalized = normalizeRecoveryCode(args.code);
      let codeOk = false;
      if (user && normalized.length === 12) {
        const rows = await query(
          "SELECT id FROM account_recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL",
          [user.id, await sha256Hex(normalized)], (r) => num(r.id),
        );
        codeOk = rows.length > 0;
      }
      if (user) await refreshSuspension(user);
      if (!user || !codeOk || user.suspended) {
        await Promise.all([recordAttempt(emailKey), recordAttempt(ipKey)]);
        if (user) await logAudit(user, "recuperacao_falhou", null, ctx);
        throw new Error(generic);
      }
      // 2FA ativo continua valendo na recuperação.
      if (user.totpEnabled && user.totpSecret) {
        const totp = (args.totpCode ?? "").trim();
        const counter = totp
          ? await verifyTotpCode(user.totpSecret, totp, user.totpLastCounter)
          : null;
        const recoveryOk = counter === null && totp
          ? await consumeRecoveryCode(user.id, totp) : false;
        if (counter === null && !recoveryOk) {
          await Promise.all([recordAttempt(emailKey), recordAttempt(ipKey)]);
          throw new Error(
            "Esta conta tem verificação em duas etapas: informe também o código do autenticador (ou um código de recuperação do 2FA).",
          );
        }
        if (counter !== null) {
          await exec("UPDATE users SET totp_last_counter = ? WHERE id = ?",
            [counter, user.id]);
        }
      }
      // Consumo atômico: só quem atualizar a linha ainda não usada
      // (exatamente 1) troca a senha — duas requisições simultâneas
      // com o mesmo código não passam as duas.
      const consumedCode = await query(
        `UPDATE account_recovery_codes SET used_at = ?
         WHERE user_id = ? AND code_hash = ? AND used_at IS NULL
         RETURNING id`,
        [Date.now(), user.id, await sha256Hex(normalized)],
        (r) => num(r.id),
      );
      if (consumedCode.length !== 1) {
        await Promise.all([recordAttempt(emailKey), recordAttempt(ipKey)]);
        throw new Error(generic);
      }
      await exec("UPDATE users SET password_hash = ? WHERE id = ?",
        [await hashPassword(args.newPassword), user.id]);
      await batchExec([
        { sql: "DELETE FROM sessions WHERE user_id = ?", args: [user.id] },
        { sql: "DELETE FROM login_challenges WHERE user_id = ?", args: [user.id] },
      ]);
      await clearAttempts(emailKey);
      await logAudit(user, "senha_recuperada", "código de recuperação da conta", ctx);
      return { ok: true };
    },
  ),

  /* ---------- Passkey (WebAuthn) ----------
     Registrar/remover exige sessão + step-up (senha da conta ou
     confirmação recente): passkey nova é uma chave permanente da
     conta, não pode nascer de uma sessão esquecida aberta. Entrar
     com passkey dispensa a senha,
     mas se o 2FA estiver ativo ele continua sendo pedido depois.
     Desafios de uso único com 5 minutos; só a chave pública fica
     guardada. A passkey vale para este domínio (RP ID). */

  passkeyList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `SELECT id, label, created_at, last_used_at FROM passkey_credentials
         WHERE user_id = ? ORDER BY id ASC`,
        [user.id],
        (r) => ({
          id: num(r.id),
          label: r.label ? String(r.label) : "Passkey",
          createdAt: new Date(num(r.created_at)).toISOString(),
          lastUsedAt: r.last_used_at
            ? new Date(num(r.last_used_at)).toISOString() : null,
        }),
      );
      return { passkeys: rows };
    },
  ),

  passkeyRegisterOptions: defineAction(
    z.object({ token: tokenField, stepUpPassword: stepUpPasswordField }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await requireStepUp(user, args.token, args.stepUpPassword,
        "registrar passkey", ctx);
      const challenge = await newWebauthnChallenge(user.id, "registro");
      const existing = await query(
        "SELECT credential_id FROM passkey_credentials WHERE user_id = ?",
        [user.id], (r) => String(r.credential_id),
      );
      return {
        challenge,
        rpId: rpIdOf(ctx),
        userId: toBase64Url(new TextEncoder().encode(String(user.id))),
        userName: user.email,
        userDisplayName: user.name,
        excludeCredentialIds: existing,
      };
    },
  ),

  passkeyRegister: defineAction(
    z.object({
      token: tokenField,
      credentialId: z.string().min(1).max(500),
      clientDataJSON: z.string().min(1).max(4000),
      attestationObject: z.string().min(1).max(20000),
      label: z.string().trim().max(60).optional(),
      stepUpPassword: stepUpPasswordField,
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      // Normalmente vale o carimbo das opções (confirmado segundos
      // antes); a senha também é aceita aqui, para o registro não
      // depender só do carimbo se ele tiver vencido no caminho.
      await requireStepUp(user, args.token, args.stepUpPassword,
        "registrar passkey", ctx);
      const consumed = await consumeWebauthnChallenge("registro", args.clientDataJSON, ctx);
      if (!consumed || consumed.userId !== user.id) {
        throw new Error("O registro da passkey expirou. Tente de novo.");
      }
      const attRaw = fromBase64Url(args.attestationObject);
      if (!attRaw) throw new Error("Passkey inválida. Tente de novo.");
      let attestation: Map<unknown, unknown>;
      try {
        const decoded = decodeCbor(attRaw).value;
        if (!(decoded instanceof Map)) throw new Error("cbor");
        attestation = decoded;
      } catch { throw new Error("Passkey inválida. Tente de novo."); }
      const authData = attestation.get("authData");
      if (!(authData instanceof Uint8Array)) {
        throw new Error("Passkey inválida. Tente de novo.");
      }
      const checked = await checkAuthData(authData, ctx);
      if (!checked) throw new Error("Passkey inválida para este site. Tente de novo.");
      // Dados da credencial atestada: AAGUID (16) + tamanho do ID (2)
      // + ID + chave pública COSE.
      const rest = checked.rest;
      if (rest.length < 18) throw new Error("Passkey inválida. Tente de novo.");
      const credIdLen = ((rest[16] ?? 0) << 8) | (rest[17] ?? 0);
      const credId = rest.slice(18, 18 + credIdLen);
      if (toBase64Url(credId) !== args.credentialId) {
        throw new Error("Passkey inválida. Tente de novo.");
      }
      let jwk: JsonWebKey | null = null;
      try {
        const cose = decodeCbor(rest, 18 + credIdLen).value;
        if (cose instanceof Map) jwk = coseToJwk(cose);
      } catch { jwk = null; }
      if (!jwk) {
        throw new Error("Este aparelho ofereceu um tipo de passkey que o painel ainda não aceita. Use a senha e o 2FA.");
      }
      try {
        await exec(
          `INSERT INTO passkey_credentials
             (user_id, credential_id, public_key_jwk, sign_count, label, created_at, last_used_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL)`,
          [user.id, args.credentialId, JSON.stringify(jwk), checked.signCount,
           args.label?.trim() || deviceLabel(ctx.userAgent), Date.now()],
        );
      } catch (err) {
        if (err instanceof Error && /unique|constraint/i.test(err.message)) {
          throw new Error("Esta passkey já está registrada.");
        }
        throw err;
      }
      await logAudit(user, "passkey_registrada", deviceLabel(ctx.userAgent), ctx);
      return { ok: true };
    },
  ),

  passkeyRemove: defineAction(
    z.object({
      token: tokenField, passkeyId: z.number().int().positive(),
      stepUpPassword: stepUpPasswordField,
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await requireStepUp(user, args.token, args.stepUpPassword,
        "remover passkey", ctx);
      const rows = await query(
        "DELETE FROM passkey_credentials WHERE id = ? AND user_id = ? RETURNING id",
        [args.passkeyId, user.id], (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Passkey não encontrada.");
      await logAudit(user, "passkey_removida", `passkey ${args.passkeyId}`, ctx);
      return { ok: true };
    },
  ),

  passkeyLoginOptions: defineAction(
    z.object({}),
    async (_args, ctx) => {
      // Sem login, mas com teto persistente por IP: cada pedido
      // cria um desafio no banco, então conta como tentativa.
      const ipKey = `passkey-options:ip:${ctx.ip}`;
      if ((await countRecentAttempts(ipKey, 15 * 60 * 1000)) >= 30) {
        throw new Error("Muitas tentativas. Aguarde 15 minutos e tente de novo.");
      }
      await recordAttempt(ipKey);
      const challenge = await newWebauthnChallenge(null, "login");
      return { challenge, rpId: rpIdOf(ctx) };
    },
  ),

  passkeyLogin: defineAction(
    z.object({
      credentialId: z.string().min(1).max(500),
      clientDataJSON: z.string().min(1).max(4000),
      authenticatorData: z.string().min(1).max(4000),
      signature: z.string().min(1).max(4000),
    }),
    async (args, ctx) => {
      const invalid = "Não foi possível entrar com a passkey. Use e-mail e senha.";
      const ipKey = `passkey:ip:${ctx.ip}`;
      if ((await countRecentAttempts(ipKey, 15 * 60 * 1000)) >= 20) {
        throw new Error("Muitas tentativas. Aguarde 15 minutos e tente de novo.");
      }
      const consumed = await consumeWebauthnChallenge("login", args.clientDataJSON, ctx);
      const cred = await queryOne(
        `SELECT p.id AS cred_id, p.public_key_jwk, p.sign_count, u.*
         FROM passkey_credentials p JOIN users u ON u.id = p.user_id
         WHERE p.credential_id = ?`,
        [args.credentialId],
        (r) => ({
          credId: num(r.cred_id),
          jwk: String(r.public_key_jwk),
          signCount: num(r.sign_count),
          user: toUserRow(r),
        }),
      );
      const authData = fromBase64Url(args.authenticatorData);
      const signature = fromBase64Url(args.signature);
      const clientDataRaw = fromBase64Url(args.clientDataJSON);
      if (cred) await refreshSuspension(cred.user);
      if (!consumed || !cred || !authData || !signature || !clientDataRaw
        || cred.user.suspended) {
        await recordAttempt(ipKey);
        throw new Error(invalid);
      }
      const checked = await checkAuthData(authData, ctx);
      if (!checked) {
        await recordAttempt(ipKey);
        throw new Error(invalid);
      }
      // Contador que não avança pode ser credencial clonada.
      if (checked.signCount > 0 && cred.signCount > 0
        && checked.signCount <= cred.signCount) {
        await recordAttempt(ipKey);
        await logAudit(cred.user, "passkey_suspeita", "contador não avançou", ctx);
        throw new Error(invalid);
      }
      let verified = false;
      try {
        const jwk = JSON.parse(cred.jwk) as JsonWebKey;
        const params = jwkVerifyParams(jwk);
        if (params) {
          const key = await crypto.subtle.importKey(
            "jwk", jwk, params.importAlg, false, ["verify"],
          );
          const clientHash = new Uint8Array(
            await crypto.subtle.digest("SHA-256", clientDataRaw.buffer as ArrayBuffer),
          );
          const signed = new Uint8Array(authData.length + clientHash.length);
          signed.set(authData); signed.set(clientHash, authData.length);
          // ECDSA no WebAuthn assina em DER; o WebCrypto espera r||s.
          let sigBytes: Uint8Array = signature;
          if (jwk.kty === "EC") {
            const der = signature;
            if (der[0] === 0x30) {
              let pos = 2;
              const readInt = (): Uint8Array | null => {
                if (der[pos] !== 0x02) return null;
                const len = der[pos + 1] ?? 0;
                let v = der.slice(pos + 2, pos + 2 + len);
                pos += 2 + len;
                while (v.length > 32 && v[0] === 0) v = v.slice(1);
                if (v.length > 32) return null;
                const out = new Uint8Array(32);
                out.set(v, 32 - v.length);
                return out;
              };
              const r = readInt(); const sPart = readInt();
              if (r && sPart) {
                sigBytes = new Uint8Array(64);
                sigBytes.set(r); sigBytes.set(sPart, 32);
              }
            }
          }
          verified = await crypto.subtle.verify(
            params.verifyAlg, key,
            sigBytes.buffer as ArrayBuffer, signed.buffer as ArrayBuffer,
          );
        }
      } catch { verified = false; }
      if (!verified) {
        await recordAttempt(ipKey);
        await logAudit(cred.user, "login_falhou", "passkey inválida", ctx);
        throw new Error(invalid);
      }
      await exec(
        "UPDATE passkey_credentials SET sign_count = ?, last_used_at = ? WHERE id = ?",
        [checked.signCount, Date.now(), cred.credId],
      );
      const { user } = cred;
      // 2FA ativo continua sendo pedido depois da passkey.
      if (user.totpEnabled && user.totpSecret) {
        await exec("DELETE FROM login_challenges WHERE user_id = ? OR expires_at < ?",
          [user.id, Date.now()]);
        const challengeToken = toHex(crypto.getRandomValues(new Uint8Array(32)));
        const now = Date.now();
        await exec(
          "INSERT INTO login_challenges (user_id, token_hash, attempts, expires_at, created_at) VALUES (?, ?, 0, ?, ?)",
          [user.id, await sha256Hex(challengeToken), now + LOGIN_CHALLENGE_TTL_MS, now],
        );
        return { requiresTotp: true as const, challengeToken };
      }
      const device = await resolveTrustedDevice(user.id, ctx, { countLogin: true });
      const { token, sessionId } = await createSession(user.id, ctx, device.id);
      await recordLogin(user, sessionId, "passkey", ctx, device);
      return { requiresTotp: false as const, token, user: await toUserOut(user) };
    },
  ),

  /* ---------- Painel admin ---------- */

  adminOverview: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireAdmin(args.token);
      const [allUsers, config, counts, plans] = await Promise.all([
        query("SELECT * FROM users ORDER BY id ASC", [], toUserRow),
        registrationConfig(),
        query(
          "SELECT user_id, count(*) AS n FROM transactions GROUP BY user_id", [],
          (r) => ({ userId: numOrNull(r.user_id), n: num(r.n) }),
        ),
        query("SELECT * FROM plans ORDER BY sort ASC, id ASC", [], toPlanRow),
      ]);
      await Promise.all(allUsers.map((u) => refreshSuspension(u)));
      const followRows = await query(
        `SELECT u.id AS user_id,
                (SELECT count(*) FROM follows f WHERE f.followed_id = u.id)
                  AS followers_count,
                (SELECT count(*) FROM follows f WHERE f.follower_id = u.id)
                  AS following_count
         FROM users u`, [],
        (r) => ({
          userId: num(r.user_id),
          followersCount: num(r.followers_count),
          followingCount: num(r.following_count),
        }),
      );
      const followsByUser = new Map(followRows.map((f) => [f.userId, f]));
      const planName = new Map(plans.map((pl) => [pl.id, pl.name]));
      const countByUser = new Map(counts.map((c) => [c.userId, c.n]));
      return {
        users: allUsers.map((u) => ({
          id: u.id, name: u.name, username: u.username, email: u.email,
          role: u.role,
          suspended: u.suspended,
          suspendedReason: u.suspended ? u.suspendedReason : null,
          suspendedAt: u.suspendedAt
            ? new Date(u.suspendedAt).toISOString() : null,
          suspendedUntil: u.suspendedUntil
            ? new Date(u.suspendedUntil).toISOString() : null,
          createdAt: new Date(u.createdAt).toISOString(),
          transactionCount: countByUser.get(u.id) ?? 0,
          subscriptionStatus: u.subscriptionStatus,
          subscriptionUpdatedAt: u.subscriptionUpdatedAt
            ? new Date(u.subscriptionUpdatedAt).toISOString() : null,
          planId: u.planId,
          planName: u.planId ? (planName.get(u.planId) ?? null) : null,
          planExpiresAt: u.planExpiresAt
            ? new Date(u.planExpiresAt).toISOString() : null,
          verified: u.verified, socialLinks: u.socialLinks,
          publicExpenses: u.publicExpenses,
          publicExpensesMaskValues: u.publicExpensesMaskValues,
          followersCount: followsByUser.get(u.id)?.followersCount ?? 0,
          followingCount: followsByUser.get(u.id)?.followingCount ?? 0,
        })),
        registrationOpen: config.registrationOpen,
        maxUsers: config.maxUsers,
        publicMaskValues: await publicMaskEnabled(),
        publicViewEnabled: await publicViewEnabled(),
        maintenanceEnabled: await maintenanceEnabled(),
        site: await siteSettings(),
      };
    },
  ),

  adminUpdateRegistration: defineAction(
    z.object({
      token: tokenField,
      registrationOpen: z.boolean(),
      maxUsers: z.number().int().min(1, "O limite precisa ser pelo menos 1.").max(1000),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const total = await countUsers();
      if (args.maxUsers < total) {
        throw new Error(`Já existem ${total} contas; o limite não pode ser menor que isso.`);
      }
      await setSetting("registration_open", args.registrationOpen ? "1" : "0");
      await setSetting("max_users", String(args.maxUsers));
      await logAudit(admin, "config_registros",
        `abertos=${args.registrationOpen ? "sim" : "não"}, limite=${args.maxUsers}`, ctx);
      return { ok: true };
    },
  ),

  adminSetUserRole: defineAction(
    z.object({ token: tokenField, userId: z.number().int().positive(), role: roleEnum }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const target = await queryOne("SELECT * FROM users WHERE id = ?", [args.userId], toUserRow);
      if (!target) throw new Error("Usuário não encontrado.");
      if (args.role === "user" && target.role === "admin") {
        if (target.id === admin.id) throw new Error("Você não pode rebaixar a própria conta.");
        const admins = await count("SELECT count(*) AS n FROM users WHERE role = 'admin'");
        if (admins <= 1) throw new Error("Precisa existir pelo menos um administrador.");
      }
      await exec("UPDATE users SET role = ? WHERE id = ?", [args.role, args.userId]);
      await logAudit(admin, "usuario_papel", `${target.email} -> ${args.role}`, ctx);
      return { ok: true };
    },
  ),

  adminSetUserSuspended: defineAction(
    z.object({
      token: tokenField, userId: z.number().int().positive(),
      suspended: z.boolean(),
      // Ao suspender: motivo obrigatório (aparece para a pessoa no
      // login) e prazo em dias; null/ausente = permanente.
      reason: z.string().trim().max(300).optional(),
      durationDays: z.number().int().min(1).max(3650).nullable().optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      if (args.userId === admin.id) throw new Error("Você não pode suspender a própria conta.");
      const target = await queryOne("SELECT * FROM users WHERE id = ?", [args.userId], toUserRow);
      if (!target) throw new Error("Usuário não encontrado.");
      await refreshSuspension(target);
      if (!args.suspended) {
        await exec(
          `UPDATE users SET suspended = 0, suspended_reason = NULL,
                  suspended_at = NULL, suspended_until = NULL
           WHERE id = ?`,
          [args.userId],
        );
        await logAudit(admin, "usuario_reativado", target.email, ctx);
        return { ok: true, suspendedUntil: null };
      }
      const reason = args.reason?.trim() ?? "";
      if (reason.length < 3) {
        throw new Error("Informe o motivo da suspensão (ele aparece para a pessoa ao tentar entrar).");
      }
      await assertNotLastAdmin(target, "suspender");
      const now = Date.now();
      const until = args.durationDays
        ? now + args.durationDays * 24 * 60 * 60 * 1000
        : null;
      await exec(
        `UPDATE users SET suspended = 1, suspended_reason = ?,
                suspended_at = ?, suspended_until = ?
         WHERE id = ?`,
        [reason, now, until, args.userId],
      );
      await exec("DELETE FROM sessions WHERE user_id = ?", [args.userId]);
      await exec("DELETE FROM login_challenges WHERE user_id = ?", [args.userId]);
      await logAudit(admin, "usuario_suspenso",
        `${target.email} — motivo: ${reason} — `
        + (until ? `por ${args.durationDays} dia(s), até ${new Date(until).toLocaleDateString("pt-BR")}` : "permanente"),
        ctx);
      return {
        ok: true,
        suspendedUntil: until ? new Date(until).toISOString() : null,
      };
    },
  ),


  /* Registro de ações (auditoria) e máscara da visão pública. */
  /* Auditoria para o console (tail -f): sem afterId devolve os
     últimos registros em ordem cronológica; com afterId, só os
     novos desde aquele id — o cliente busca de tempos em tempos e
     acrescenta no terminal. */
  adminAuditLog: defineAction(
    z.object({
      token: tokenField,
      afterId: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    }),
    async (args) => {
      await requireAdmin(args.token);
      const limit = args.limit ?? 200;
      const mapRow = (r: Record<string, unknown>) => ({
        id: num(r.id),
        actorEmail: r.actor_email ? String(r.actor_email) : null,
        action: String(r.action),
        detail: r.detail ? String(r.detail) : null,
        createdAt: new Date(num(r.created_at)).toISOString(),
      });
      if (args.afterId !== undefined) {
        const rows = await query(
          `SELECT id, actor_email, action, detail, created_at FROM audit_log
           WHERE id > ? ORDER BY id ASC LIMIT ?`,
          [args.afterId, limit], mapRow,
        );
        return { entries: rows };
      }
      const rows = await query(
        `SELECT id, actor_email, action, detail, created_at FROM audit_log
         ORDER BY id DESC LIMIT ?`,
        [limit], mapRow,
      );
      return { entries: rows.reverse() };
    },
  ),

  adminSetPublicMask: defineAction(
    z.object({ token: tokenField, masked: z.boolean() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await setSetting("public_mask_values", args.masked ? "1" : "0");
      await logAudit(admin, "visao_publica_mascara",
        args.masked ? "valores mascarados" : "valores visíveis", ctx);
      return { ok: true, publicMaskValues: args.masked };
    },
  ),

  adminSetPublicView: defineAction(
    z.object({ token: tokenField, enabled: z.boolean() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await setSetting("public_view_enabled", args.enabled ? "1" : "0");
      await logAudit(admin, "visao_publica",
        args.enabled ? "ligada" : "desligada", ctx);
      return { ok: true, publicViewEnabled: args.enabled };
    },
  ),

  /* Assinatura do usuário (gratuita/paga/atrasada), sem cobrança
     real: é só o controle de quem está em dia, feito pelo admin. */
  adminSetSubscription: defineAction(
    z.object({
      token: tokenField, userId: z.number().int().positive(),
      status: subscriptionEnum,
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const target = await queryOne("SELECT * FROM users WHERE id = ?", [args.userId], toUserRow);
      if (!target) throw new Error("Usuário não encontrado.");
      await exec(
        "UPDATE users SET subscription_status = ?, subscription_updated_at = ? WHERE id = ?",
        [args.status, Date.now(), args.userId],
      );
      await logAudit(admin, "assinatura_status",
        `${target.email} -> ${args.status}`, ctx);
      if (target.id !== admin.id && target.subscriptionStatus !== args.status) {
        const label = args.status === "paga" ? "paga (em dia)"
          : args.status === "atrasada" ? "atrasada" : "gratuita";
        await notifyUser(target.id, {
          type: "subscription", title: "Assinatura atualizada",
          message: `Sua assinatura agora está como ${label}.`,
          linkKind: "plan", linkId: null,
        });
      }
      return { ok: true };
    },
  ),

  /* Nickname (@) do usuário, editável pelo admin (vazio remove). */
  adminSetUsername: defineAction(
    z.object({
      token: tokenField, userId: z.number().int().positive(),
      username: z.string().trim().max(32).nullable(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const target = await queryOne("SELECT * FROM users WHERE id = ?", [args.userId], toUserRow);
      if (!target) throw new Error("Usuário não encontrado.");
      const username = args.username ? normalizeUsername(args.username) : null;
      if (username) {
        const err = usernameError(username);
        if (err) throw new Error(err);
        const taken = await queryOne(
          "SELECT * FROM users WHERE username = ? AND id <> ?",
          [username, args.userId], toUserRow,
        );
        if (taken) throw new Error("Esse nickname já está em uso. Escolha outro.");
      }
      try {
        await exec("UPDATE users SET username = ? WHERE id = ?", [username, args.userId]);
      } catch (err) {
        if (err instanceof Error && /unique|constraint/i.test(err.message)) {
          throw new Error("Esse nickname já está em uso. Escolha outro.");
        }
        throw err;
      }
      await logAudit(admin, "usuario_nickname",
        `${target.email} -> ${username ? "@" + username : "(sem nickname)"}`, ctx);
      return { ok: true, username };
    },
  ),

  /* Modo manutenção: ligado, só admin usa o painel (trava em
     runAction). O admin continua entrando para desligar. */
  adminSetMaintenance: defineAction(
    z.object({ token: tokenField, enabled: z.boolean() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await setSetting("maintenance_mode", args.enabled ? "1" : "0");
      await logAudit(admin, "manutencao", args.enabled ? "ligado" : "desligado", ctx);
      return { ok: true, maintenanceEnabled: args.enabled };
    },
  ),

  /* Estatísticas de uso (analytics) a partir dos dados existentes:
     usuários, lançamentos, logins e atividade dos últimos dias. */
  adminStats: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireAdmin(args.token);
      const now = Date.now();
      const day = 24 * 60 * 60 * 1000;
      const [
        usersTotal, admins, suspended, users7, users30,
        txTotal, tx7, tx30, logins24, logins7, logins30,
        active7, active30, audit7, subs, ticketsOpen, ticketsTotal,
        recentLogins, loginDays, txDays,
      ] = await Promise.all([
        countUsers(),
        count("SELECT count(*) AS n FROM users WHERE role = 'admin'"),
        count("SELECT count(*) AS n FROM users WHERE suspended = 1"),
        count("SELECT count(*) AS n FROM users WHERE created_at >= ?", [now - 7 * day]),
        count("SELECT count(*) AS n FROM users WHERE created_at >= ?", [now - 30 * day]),
        count("SELECT count(*) AS n FROM transactions"),
        count("SELECT count(*) AS n FROM transactions WHERE created_at >= ?", [now - 7 * day]),
        count("SELECT count(*) AS n FROM transactions WHERE created_at >= ?", [now - 30 * day]),
        count("SELECT count(*) AS n FROM login_events WHERE created_at >= ?", [now - day]),
        count("SELECT count(*) AS n FROM login_events WHERE created_at >= ?", [now - 7 * day]),
        count("SELECT count(*) AS n FROM login_events WHERE created_at >= ?", [now - 30 * day]),
        count("SELECT count(DISTINCT user_id) AS n FROM login_events WHERE created_at >= ?", [now - 7 * day]),
        count("SELECT count(DISTINCT user_id) AS n FROM login_events WHERE created_at >= ?", [now - 30 * day]),
        count("SELECT count(*) AS n FROM audit_log WHERE created_at >= ?", [now - 7 * day]),
        query(
          "SELECT subscription_status AS st, count(*) AS n FROM users GROUP BY subscription_status",
          [], (r) => ({ st: String(r.st), n: num(r.n) }),
        ),
        count("SELECT count(*) AS n FROM tickets WHERE status <> 'fechado'"),
        count("SELECT count(*) AS n FROM tickets"),
        query(
          `SELECT u.name AS name, u.username AS username, u.email AS email,
                  e.method AS method, e.device_label AS device_label,
                  e.created_at AS created_at
           FROM login_events e JOIN users u ON u.id = e.user_id
           ORDER BY e.id DESC LIMIT 10`,
          [],
          (r) => ({
            name: String(r.name),
            username: r.username ? String(r.username) : null,
            email: String(r.email), method: String(r.method),
            deviceLabel: r.device_label ? String(r.device_label) : "Aparelho desconhecido",
            createdAt: new Date(num(r.created_at)).toISOString(),
          }),
        ),
        query("SELECT created_at FROM login_events WHERE created_at >= ?",
          [now - 14 * day], (r) => num(r.created_at), LARGE_QUERY_TIMEOUT_MS),
        query("SELECT created_at FROM transactions WHERE created_at >= ?",
          [now - 14 * day], (r) => num(r.created_at), LARGE_QUERY_TIMEOUT_MS),
      ]);
      const subCount = (st: string) => subs.find((x) => x.st === st)?.n ?? 0;
      // Atividade dia a dia (14 dias, fuso de São Paulo).
      const days: { date: string; logins: number; transactions: number }[] = [];
      for (let i = 13; i >= 0; i--) {
        days.push({
          date: saoPauloDateKey(now - i * day), logins: 0, transactions: 0,
        });
      }
      const byDate = new Map(days.map((d) => [d.date, d]));
      for (const ts of loginDays) {
        const d = byDate.get(saoPauloDateKey(ts));
        if (d) d.logins += 1;
      }
      for (const ts of txDays) {
        const d = byDate.get(saoPauloDateKey(ts));
        if (d) d.transactions += 1;
      }
      return {
        users: {
          total: usersTotal, admins, suspended,
          new7: users7, new30: users30, active7, active30,
        },
        transactions: { total: txTotal, last7: tx7, last30: tx30 },
        logins: { last24h: logins24, last7: logins7, last30: logins30 },
        auditEvents7: audit7,
        subscriptions: {
          gratuita: subCount("gratuita"), paga: subCount("paga"),
          atrasada: subCount("atrasada"),
        },
        tickets: { open: ticketsOpen, total: ticketsTotal },
        recentLogins,
        activity14: days,
      };
    },
  ),

  /* ---------- Planos, cupons e licenças VIP (sem cobrança) ---------- */

  adminCommerce: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireAdmin(args.token);
      const [plans, coupons, userCounts, licenseCounts] = await Promise.all([
        query("SELECT * FROM plans ORDER BY sort ASC, id ASC", [], toPlanRow),
        query(
          `SELECT c.*, p.name AS plan_name FROM coupons c
           LEFT JOIN plans p ON p.id = c.plan_id ORDER BY c.id DESC`,
          [], toCouponRow,
        ),
        query(
          "SELECT plan_id, count(*) AS n FROM users WHERE plan_id IS NOT NULL GROUP BY plan_id",
          [], (r) => ({ planId: num(r.plan_id), n: num(r.n) }),
        ),
        query(
          "SELECT status, count(*) AS n FROM licenses GROUP BY status",
          [], (r) => ({ status: String(r.status), n: num(r.n) }),
        ),
      ]);
      const usersByPlan = new Map(userCounts.map((c) => [c.planId, c.n]));
      const licByStatus = new Map(licenseCounts.map((c) => [c.status, c.n]));
      return {
        plans: plans.map((pl) => ({
          ...planOut(pl), userCount: usersByPlan.get(pl.id) ?? 0,
        })),
        coupons: coupons.map(couponOut),
        licenses: {
          disponivel: licByStatus.get("disponivel") ?? 0,
          resgatada: licByStatus.get("resgatada") ?? 0,
          revogada: licByStatus.get("revogada") ?? 0,
        },
      };
    },
  ),

  adminPlanSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      name: z.string().trim().min(1, "Informe o nome do plano.").max(60),
      priceCents: z.number().int().min(0, "Preço inválido.").max(MAX_CENTS),
      features: z.string().max(2000).default(""),
      active: z.boolean().default(true),
      supportPriority: z.enum(TICKET_PRIORITIES).default("baixa"),
      // Interruptores de recursos do plano (schema v21). Opcional e
      // parcial: mescla sobre o plano atual (edição) ou sobre o
      // padrão pelo preço (plano novo, inclusive objeto vazio).
      entitlements: z.record(z.string(), z.boolean()).optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const now = Date.now();
      if (args.id) {
        const current = await queryOne(
          "SELECT * FROM plans WHERE id = ?", [args.id], toPlanRow,
        );
        if (!current) throw new Error("Plano não encontrado.");
        const entitlements = mergeEntitlements(
          current.entitlements, args.entitlements,
        );
        const rows = await query(
          `UPDATE plans SET name = ?, price_cents = ?, features = ?,
                  active = ?, support_priority = ?, entitlements = ?,
                  updated_at = ?
           WHERE id = ? RETURNING id`,
          [args.name, args.priceCents, args.features.trim(),
           args.active ? 1 : 0, args.supportPriority,
           JSON.stringify(entitlements), now, args.id],
          (r) => num(r.id),
        );
        if (rows.length === 0) throw new Error("Plano não encontrado.");
        await logAudit(admin, "plano_editado", args.name, ctx);
        return { ok: true, id: args.id, entitlements };
      }
      const entitlements = mergeEntitlements(
        defaultEntitlementsForPrice(args.priceCents), args.entitlements,
      );
      const sort = await count("SELECT count(*) AS n FROM plans");
      const created = await queryOne(
        `INSERT INTO plans (name, price_cents, features, active, support_priority, entitlements, sort, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [args.name, args.priceCents, args.features.trim(),
         args.active ? 1 : 0, args.supportPriority,
         JSON.stringify(entitlements), sort, now, now],
        (r) => num(r.id),
      );
      await logAudit(admin, "plano_criado", args.name, ctx);
      return { ok: true, id: created ?? 0, entitlements };
    },
  ),

  adminPlanDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const plan = await queryOne("SELECT * FROM plans WHERE id = ?", [args.id], toPlanRow);
      if (!plan) throw new Error("Plano não encontrado.");
      const [users, licenses] = await Promise.all([
        count("SELECT count(*) AS n FROM users WHERE plan_id = ?", [args.id]),
        count("SELECT count(*) AS n FROM licenses WHERE plan_id = ?", [args.id]),
      ]);
      if (users > 0 || licenses > 0) {
        throw new Error(
          "Esse plano está em uso (usuários ou licenças). Desative o plano em vez de excluir.",
        );
      }
      await exec("UPDATE coupons SET plan_id = NULL WHERE plan_id = ?", [args.id]);
      await exec("UPDATE coupon_redemptions SET plan_id = NULL WHERE plan_id = ?", [args.id]);
      await exec("DELETE FROM plans WHERE id = ?", [args.id]);
      await logAudit(admin, "plano_excluido", plan.name, ctx);
      return { ok: true };
    },
  ),

  adminCouponSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      code: z.string().trim().min(3, "O código precisa de pelo menos 3 caracteres.").max(40),
      percent: z.number().int().min(1, "Desconto entre 1% e 100%.").max(100),
      planId: z.number().int().positive().nullable().optional(),
      maxUses: z.number().int().min(1).max(100000).nullable().optional(),
      expiresAt: z.string().max(40).nullable().optional(),
      active: z.boolean().default(true),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const code = args.code.trim().toUpperCase().replace(/\s+/g, "");
      if (!/^[A-Z0-9._-]+$/.test(code)) {
        throw new Error("Código inválido: use letras, números, ponto, hífen ou underline, sem espaços.");
      }
      if (args.planId) {
        const plan = await queryOne("SELECT * FROM plans WHERE id = ?", [args.planId], toPlanRow);
        if (!plan) throw new Error("Plano do cupom não encontrado.");
      }
      // Cupom de 100% ativa plano de verdade: sem plano vinculado,
      // quem resgata escolheria o plano mais caro de graça.
      if (args.percent >= 100 && !args.planId) {
        throw new Error(
          "Cupom de 100% precisa estar vinculado a um plano específico. Escolha o plano que ele ativa (cada conta só resgata o mesmo cupom uma vez).",
        );
      }
      let expiresAt: number | null = null;
      if (args.expiresAt) {
        const ts = Date.parse(args.expiresAt);
        if (!Number.isFinite(ts)) throw new Error("Validade do cupom inválida.");
        expiresAt = ts;
      }
      const now = Date.now();
      try {
        if (args.id) {
          const rows = await query(
            `UPDATE coupons SET code = ?, percent = ?, plan_id = ?,
                    max_uses = ?, expires_at = ?, active = ?, updated_at = ?
             WHERE id = ? RETURNING id`,
            [code, args.percent, args.planId ?? null, args.maxUses ?? null,
             expiresAt, args.active ? 1 : 0, now, args.id],
            (r) => num(r.id),
          );
          if (rows.length === 0) throw new Error("Cupom não encontrado.");
          await logAudit(admin, "cupom_editado", `${code} (${args.percent}%)`, ctx);
          return { ok: true, id: args.id };
        }
        const created = await queryOne(
          `INSERT INTO coupons
             (code, percent, plan_id, max_uses, used_count, expires_at, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?) RETURNING id`,
          [code, args.percent, args.planId ?? null, args.maxUses ?? null,
           expiresAt, args.active ? 1 : 0, now, now],
          (r) => num(r.id),
        );
        await logAudit(admin, "cupom_criado", `${code} (${args.percent}%)`, ctx);
        return { ok: true, id: created ?? 0 };
      } catch (err) {
        if (err instanceof Error && /unique|constraint/i.test(err.message)) {
          throw new Error("Já existe um cupom com esse código.");
        }
        throw err;
      }
    },
  ),

  adminCouponDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await exec("DELETE FROM coupon_redemptions WHERE coupon_id = ?", [args.id]);
      const rows = await query(
        "DELETE FROM coupons WHERE id = ? RETURNING code", [args.id],
        (r) => String(r.code),
      );
      if (rows.length === 0) throw new Error("Cupom não encontrado.");
      await logAudit(admin, "cupom_excluido", rows[0] ?? null, ctx);
      return { ok: true };
    },
  ),

  /* Gerador de licenças VIP: chaves de ativação de um plano por
     30/90/365 dias ou vitalícia (durationDays null). */
  adminLicenseGenerate: defineAction(
    z.object({
      token: tokenField,
      planId: z.number().int().positive(),
      durationDays: z.union([
        z.literal(30), z.literal(90), z.literal(365), z.null(),
      ]),
      quantity: z.number().int().min(1).max(100),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const plan = await queryOne("SELECT * FROM plans WHERE id = ?", [args.planId], toPlanRow);
      if (!plan) throw new Error("Plano não encontrado.");
      const now = Date.now();
      const codes: string[] = [];
      const writes: { sql: string; args: (string | number | null)[] }[] = [];
      const seen = new Set<string>();
      while (codes.length < args.quantity) {
        const code = newLicenseCode();
        if (seen.has(code)) continue;
        seen.add(code);
        codes.push(code);
        writes.push({
          sql: `INSERT INTO licenses
                  (code, plan_id, duration_days, status, created_by, created_at)
                VALUES (?, ?, ?, 'disponivel', ?, ?)`,
          args: [code, args.planId, args.durationDays, admin.id, now],
        });
      }
      await batchExec(writes);
      await logAudit(admin, "licencas_geradas",
        `${args.quantity} x ${plan.name} (${args.durationDays ? args.durationDays + " dias" : "vitalícia"})`, ctx);
      return { codes };
    },
  ),

  adminLicenseList: defineAction(
    z.object({
      token: tokenField,
      query: z.string().trim().max(80).optional(),
      status: z.enum(["todas", "disponivel", "resgatada", "revogada"]).default("todas"),
    }),
    async (args) => {
      await requireAdmin(args.token);
      const like = `%${likeEscape((args.query ?? "").toUpperCase())}%`;
      const rows = await query(
        `SELECT l.*, p.name AS plan_name,
                u.name AS redeemed_name, u.email AS redeemed_email,
                u.username AS redeemed_username
         FROM licenses l
         JOIN plans p ON p.id = l.plan_id
         LEFT JOIN users u ON u.id = l.redeemed_by
         WHERE (? = 'todas' OR l.status = ?)
           AND (l.code LIKE ? ESCAPE '\\' OR upper(p.name) LIKE ? ESCAPE '\\'
                OR upper(coalesce(u.email, '')) LIKE ? ESCAPE '\\'
                OR upper(coalesce(u.username, '')) LIKE ? ESCAPE '\\')
         ORDER BY l.id DESC LIMIT 200`,
        [args.status, args.status, like, like, like, like],
        (r) => ({
          id: num(r.id), code: String(r.code),
          planId: num(r.plan_id), planName: String(r.plan_name),
          durationDays: numOrNull(r.duration_days),
          status: String(r.status),
          redeemedByName: r.redeemed_name ? String(r.redeemed_name) : null,
          redeemedByEmail: r.redeemed_email ? String(r.redeemed_email) : null,
          redeemedByUsername: r.redeemed_username ? String(r.redeemed_username) : null,
          redeemedAt: r.redeemed_at
            ? new Date(num(r.redeemed_at)).toISOString() : null,
          createdAt: new Date(num(r.created_at)).toISOString(),
        }),
      );
      return { licenses: rows };
    },
  ),

  adminLicenseRevoke: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const rows = await query(
        `UPDATE licenses SET status = 'revogada'
         WHERE id = ? AND status = 'disponivel' RETURNING code`,
        [args.id], (r) => String(r.code),
      );
      if (rows.length === 0) {
        throw new Error("Licença não encontrada ou já resgatada/revogada.");
      }
      await logAudit(admin, "licenca_revogada", rows[0] ?? null, ctx);
      return { ok: true };
    },
  ),

  adminLicenseDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const rows = await query(
        "DELETE FROM licenses WHERE id = ? AND status <> 'resgatada' RETURNING code",
        [args.id], (r) => String(r.code),
      );
      if (rows.length === 0) {
        throw new Error("Licença não encontrada ou já resgatada (histórico mantido).");
      }
      await logAudit(admin, "licenca_excluida", rows[0] ?? null, ctx);
      return { ok: true };
    },
  ),

  /* Planos na página pública (sem login): só o que já é vitrine —
     nome, preço, textos e recursos liberados dos planos ativos.
     Sem contagem de usuários, sem cupom/licença, sem dado pessoal.
     A ativação continua exigindo conta (redeemCode). */
  publicPlans: defineAction(
    z.object({}),
    async () => {
      const plans = await query(
        "SELECT * FROM plans WHERE active = 1 ORDER BY sort ASC, id ASC",
        [], toPlanRow,
      );
      return {
        plans: plans.map((pl) => {
          const out = planOut(pl);
          return {
            id: out.id, name: out.name, priceCents: out.priceCents,
            features: out.features, entitlements: out.entitlements,
          };
        }),
        catalog: ENTITLEMENT_CATALOG,
      };
    },
  ),

  /* Meu plano: plano atual, validade, assinatura e planos ativos. */
  myPlan: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const [plan, plans] = await Promise.all([
        user.planId
          ? queryOne("SELECT * FROM plans WHERE id = ?", [user.planId], toPlanRow)
          : Promise.resolve(null),
        query(
          "SELECT * FROM plans WHERE active = 1 ORDER BY sort ASC, id ASC",
          [], toPlanRow,
        ),
      ]);
      const effective = await effectiveEntitlements(user);
      return {
        subscriptionStatus: user.subscriptionStatus,
        plan: plan ? planOut(plan) : null,
        planExpiresAt: user.planExpiresAt
          ? new Date(user.planExpiresAt).toISOString() : null,
        planExpired: Boolean(
          user.planExpiresAt && user.planExpiresAt < Date.now(),
        ),
        plans: plans.map(planOut),
        // Recursos que valem agora (admin = todos; vencido/atrasado/
        // sem plano = plano gratuito) e o catálogo para a tela
        // comparativa e os interruptores do admin.
        entitlements: effective.entitlements,
        effectivePlan: effective.plan,
        catalog: ENTITLEMENT_CATALOG,
      };
    },
  ),

  /* Campo único cupom/licença (schema v21): reconhece sozinho o
     que foi digitado. Licença disponível ativa o plano (uso único,
     atômico); cupom confere o desconto e, sendo 100% para um plano,
     consome um uso e ativa o plano por 30 dias. Abaixo de 100% o
     cupom não é consumido (sem pagamento integrado). Tentativas
     inválidas compartilham o mesmo limite das ações antigas. */
  redeemCode: defineAction(
    z.object({
      token: tokenField,
      code: z.string().trim().min(3, "Informe o código do cupom ou da licença.").max(60),
      planId: z.number().int().positive().nullable().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await assertCodeAttempts(codeAttemptKey(user.id));
      const code = args.code.trim().toUpperCase().replace(/\s+/g, "");
      const license = await loadLicense(code);
      if (license && license.status === "disponivel") {
        return redeemLicenseHit(user, license, ctx);
      }
      const coupon = await queryOne(
        "SELECT id FROM coupons WHERE code = ?", [code], (r) => num(r.id),
      );
      if (coupon) {
        return checkCoupon(user, code, args.planId, true, ctx);
      }
      await recordAttempt(codeAttemptKey(user.id));
      throw new Error(license
        ? "Licença inválida, já resgatada ou revogada. Confira o código."
        : "Código inválido. Confira o cupom ou a licença e tente de novo.");
    },
  ),

  /* O recurso está liberado para esta conta? Para telas que rodam
     no aparelho (simulador, importar por foto) consultarem a trava
     do plano sem tentar a ação. Não lança erro de plano: devolve
     allowed true/false. */
  featureAccess: defineAction(
    z.object({
      token: tokenField,
      feature: z.enum(ENTITLEMENT_KEYS, "Recurso inválido."),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const { entitlements, plan } = await effectiveEntitlements(user);
      return {
        allowed: entitlements[args.feature],
        feature: args.feature,
        planName: plan?.name ?? null,
      };
    },
  ),

  /* Resgatar licença VIP (compatível): ativa o plano na conta
     (validade a partir do resgate; vitalícia não vence). Uso único,
     atômico. O campo único é redeemCode. */
  licenseRedeem: defineAction(
    z.object({
      token: tokenField,
      code: z.string().trim().min(4, "Informe o código da licença.").max(60),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await assertCodeAttempts(codeAttemptKey(user.id));
      const code = args.code.trim().toUpperCase().replace(/\s+/g, "");
      const license = await loadLicense(code);
      if (!license || license.status !== "disponivel") {
        await recordAttempt(codeAttemptKey(user.id));
        throw new Error("Licença inválida, já resgatada ou revogada. Confira o código.");
      }
      return redeemLicenseHit(user, license, ctx);
    },
  ),

  /* Validar cupom (compatível; não consome uso nem ativa — quem
     ativa cupom de 100% é o campo único redeemCode). */
  couponValidate: defineAction(
    z.object({
      token: tokenField,
      code: z.string().trim().min(3, "Informe o código do cupom.").max(40),
      planId: z.number().int().positive().nullable().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await assertCodeAttempts(codeAttemptKey(user.id));
      const code = args.code.trim().toUpperCase().replace(/\s+/g, "");
      return checkCoupon(user, code, args.planId, false, ctx);
    },
  ),

  /* ---------- Dividir conta (schema v21) ----------
     Quem cria pede pelo @ da outra pessoa; ela recebe notificação
     e aceita/recusa. Aceitar cria a despesa de cada lado (criador:
     total − parte; alvo: a parte), recusar não lança nada e o
     criador é avisado dos dois desfechos. Responder/cancelar/listar
     não têm trava de plano: ninguém fica preso a um pedido por ter
     perdido o plano. Só criar exige o recurso dividir_conta. */

  splitCreate: defineAction(
    z.object({
      token: tokenField,
      username: z.string().trim().min(1, "Informe o @ da outra pessoa.").max(32),
      description: z.string().trim().min(1, "Descreva a conta dividida.").max(140),
      totalCents: amountField("Informe o valor total da conta."),
      shareCents: amountField("Informe a parte da outra pessoa."),
      date: dateField,
      categoryName: z.string().trim().max(60).nullable().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "dividir_conta");
      if (args.shareCents >= args.totalCents) {
        throw new Error("A parte da outra pessoa precisa ser menor que o valor total da conta.");
      }
      const pending = await count(
        `SELECT count(*) AS n FROM split_requests
         WHERE creator_id = ? AND status = 'pendente'`,
        [user.id],
      );
      if (pending >= 20) {
        throw new Error("Você já tem 20 divisões aguardando resposta. Aguarde ou cancele alguma antes de criar outra.");
      }
      // Erro genérico igual para @ inexistente, suspenso ou o
      // próprio: não vaza e-mail nem confirma existência de conta.
      const generic = "Não encontramos uma conta com esse @ para dividir. Confira o @ e tente de novo.";
      const target = await queryOne(
        "SELECT * FROM users WHERE lower(username) = ?",
        [normalizeUsername(args.username)], toUserRow,
      );
      if (!target || target.suspended || target.id === user.id) {
        throw new Error(generic);
      }
      // Anti-spam por par: criar/cancelar em ciclo não pode virar
      // enxurrada de notificações para a mesma pessoa. Conta os
      // pedidos das últimas 24h entre as duas contas (qualquer
      // situação), a partir dos registros que já existem.
      const pairToday = await count(
        `SELECT count(*) AS n FROM split_requests
         WHERE creator_id = ? AND target_id = ? AND created_at >= ?`,
        [user.id, target.id, Date.now() - 24 * 60 * 60 * 1000],
      );
      if (pairToday >= 10) {
        throw new Error(
          "Você já criou muitas divisões para essa pessoa nas últimas 24 horas. Aguarde um pouco antes de criar outra para ela.",
        );
      }
      const now = Date.now();
      const inserted = await queryOne(
        `INSERT INTO split_requests
           (creator_id, target_id, description, total_cents, share_cents,
            date, category_name, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pendente', ?) RETURNING id`,
        [user.id, target.id, args.description, args.totalCents,
         args.shareCents, args.date, args.categoryName?.trim() || null, now],
        (r) => num(r.id),
      );
      const id = inserted ?? 0;
      await notifyUser(target.id, {
        type: "split_request", title: "Divisão de conta",
        message: `${atHandle(user.username, user.name)} dividiu essa conta `
          + `no valor de ${formatBRL(args.shareCents)} com você`,
        linkKind: "split", linkId: id,
      });
      const row = await queryOne(
        `${SPLIT_SELECT} WHERE s.id = ?`, [id], toSplitRow,
      );
      return { ok: true, id, status: "pendente", split: row ? splitOut(row, user.id) : null };
    },
  ),

  splitList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const [received, sent] = await Promise.all([
        query(
          `${SPLIT_SELECT} WHERE s.target_id = ?
           ORDER BY s.created_at DESC, s.id DESC LIMIT 100`,
          [user.id], toSplitRow,
        ),
        query(
          `${SPLIT_SELECT} WHERE s.creator_id = ?
           ORDER BY s.created_at DESC, s.id DESC LIMIT 100`,
          [user.id], toSplitRow,
        ),
      ]);
      return {
        received: received.map((s) => splitOut(s, user.id)),
        sent: sent.map((s) => splitOut(s, user.id)),
      };
    },
  ),

  splitRespond: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive(),
      accept: z.boolean(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const split = await queryOne(
        `${SPLIT_SELECT} WHERE s.id = ?`, [args.id], toSplitRow,
      );
      // Só o alvo responde, e só pedido pendente. Erro genérico:
      // quem não é o alvo não descobre que o pedido existe.
      if (!split || split.targetId !== user.id || split.status !== "pendente") {
        throw new Error("Solicitação não encontrada ou já respondida.");
      }
      const now = Date.now();
      let creatorTxId: number | null = null;
      let targetTxId: number | null = null;
      if (!args.accept) {
        const rows = await query(
          `UPDATE split_requests SET status = 'recusada', responded_at = ?
           WHERE id = ? AND target_id = ? AND status = 'pendente'
           RETURNING id`,
          [now, split.id, user.id], (r) => num(r.id),
        );
        if (rows.length === 0) {
          throw new Error("Solicitação não encontrada ou já respondida.");
        }
      } else {
        await assertTransactionRoom(split.creatorId, 1);
        await assertTransactionRoom(split.targetId, 1);
        const [creatorCatId, targetCatId] = await Promise.all([
          splitCategoryId(split.creatorId, split.categoryName),
          splitCategoryId(split.targetId, split.categoryName),
        ]);
        const creatorAmount = split.totalCents - split.shareCents;
        const creatorDesc = `Divisão: ${split.description} `
          + `(${atHandle(split.targetUsername, split.targetName)})`;
        const targetDesc = `Divisão: ${split.description} `
          + `(${atHandle(split.creatorUsername, split.creatorName)})`;
        // Lote transacional: os lançamentos só entram se o pedido
        // ainda estiver pendente, e a virada de status fecha o lote.
        // Resposta duplicada/concorrente não duplica lançamento.
        const results = await batchExec([
          {
            sql: `INSERT INTO transactions
                    (user_id, type, amount_cents, date, category_id,
                     description, recurring, series_id, status,
                     installment_current, installment_total,
                     payment_method, card_label, caixinha_id, trip_id,
                     created_at, updated_at)
                  SELECT ?, 'despesa', ?, ?, ?, ?, 0, NULL, 'pago',
                         NULL, NULL, NULL, NULL, NULL, NULL, ?, ?
                  WHERE EXISTS (SELECT 1 FROM split_requests
                                WHERE id = ? AND target_id = ?
                                  AND status = 'pendente')
                  RETURNING id`,
            args: [split.creatorId, creatorAmount, split.date, creatorCatId,
              creatorDesc.slice(0, 200), now, now, split.id, user.id],
          },
          {
            sql: `INSERT INTO transactions
                    (user_id, type, amount_cents, date, category_id,
                     description, recurring, series_id, status,
                     installment_current, installment_total,
                     payment_method, card_label, caixinha_id, trip_id,
                     created_at, updated_at)
                  SELECT ?, 'despesa', ?, ?, ?, ?, 0, NULL, 'pago',
                         NULL, NULL, NULL, NULL, NULL, NULL, ?, ?
                  WHERE EXISTS (SELECT 1 FROM split_requests
                                WHERE id = ? AND target_id = ?
                                  AND status = 'pendente')
                  RETURNING id`,
            args: [split.targetId, split.shareCents, split.date, targetCatId,
              targetDesc.slice(0, 200), now, now, split.id, user.id],
          },
          {
            sql: `UPDATE split_requests
                  SET status = 'aceita', responded_at = ?
                  WHERE id = ? AND target_id = ? AND status = 'pendente'
                  RETURNING id`,
            args: [now, split.id, user.id],
          },
        ]);
        const idOf = (i: number): number | null => {
          const row = results[i]?.rows[0] as
            Record<string, unknown> | undefined;
          return row ? num(row.id) : null;
        };
        creatorTxId = idOf(0);
        targetTxId = idOf(1);
        if (!idOf(2)) {
          throw new Error("Solicitação não encontrada ou já respondida.");
        }
        await exec(
          `UPDATE split_requests
           SET creator_tx_id = ?, target_tx_id = ? WHERE id = ?`,
          [creatorTxId, targetTxId, split.id],
        );
      }
      const status = args.accept ? "aceita" : "recusada";
      await notifyUser(split.creatorId, {
        type: "split_response",
        title: args.accept ? "Divisão aceita" : "Divisão recusada",
        message: args.accept
          ? `${atHandle(user.username, user.name)} aceitou a divisão de `
            + `"${split.description}". Sua parte: `
            + `${formatBRL(split.totalCents - split.shareCents)} já foi lançada.`
          : `${atHandle(user.username, user.name)} recusou a divisão de `
            + `"${split.description}". Nenhum lançamento foi criado.`,
        linkKind: "split", linkId: split.id,
      });
      return { ok: true, id: split.id, status, creatorTxId, targetTxId };
    },
  ),

  splitCancel: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const split = await queryOne(
        `${SPLIT_SELECT} WHERE s.id = ?`, [args.id], toSplitRow,
      );
      if (!split || split.creatorId !== user.id || split.status !== "pendente") {
        throw new Error("Solicitação não encontrada ou já respondida.");
      }
      const rows = await query(
        `UPDATE split_requests SET status = 'cancelada', responded_at = ?
         WHERE id = ? AND creator_id = ? AND status = 'pendente'
         RETURNING id`,
        [Date.now(), split.id, user.id], (r) => num(r.id),
      );
      if (rows.length === 0) {
        throw new Error("Solicitação não encontrada ou já respondida.");
      }
      // Cancelar sempre pode; notificar, nem sempre: depois de
      // vários cancelamentos para a mesma pessoa em 24h, o aviso é
      // omitido para não virar spam (o pedido some da lista dela).
      const cancelsToday = await count(
        `SELECT count(*) AS n FROM split_requests
         WHERE creator_id = ? AND target_id = ? AND status = 'cancelada'
           AND responded_at >= ?`,
        [user.id, split.targetId, Date.now() - 24 * 60 * 60 * 1000],
      );
      if (cancelsToday <= 5) await notifyUser(split.targetId, {
        type: "split_cancelled", title: "Divisão cancelada",
        message: `${atHandle(user.username, user.name)} cancelou a divisão `
          + `de "${split.description}" (${formatBRL(split.shareCents)}).`,
        linkKind: "split", linkId: split.id,
      });
      return { ok: true, id: split.id, status: "cancelada" };
    },
  ),

  /* ---------- Assinaturas detectadas (schema v21) ----------
     Analisa as despesas pagas dos últimos 13 meses e agrupa pela
     descrição normalizada (sem números/datas/parcelas). Entra quem
     repete em ritmo mensal (≥3 ocorrências em ≥3 meses, intervalo
     mediano de 25–35 dias) ou está na categoria Assinaturas em ≥2
     meses. Parcelas ficam fora. Dispensar guarda a chave e some
     da lista; restore=true traz de volta. */

  subscriptionsDetected: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "assinaturas");
      return detectSubscriptions(user.id, saoPauloDateKey(Date.now()));
    },
  ),

  subscriptionDismiss: defineAction(
    z.object({
      token: tokenField,
      key: z.string().trim().min(1, "Informe a assinatura.").max(200),
      restore: z.boolean().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const key = args.key.trim().toLowerCase();
      if (args.restore) {
        await exec(
          `DELETE FROM subscription_dismissals
           WHERE user_id = ? AND merchant_key = ?`,
          [user.id, key],
        );
        return { ok: true, key, dismissed: false };
      }
      await exec(
        `INSERT INTO subscription_dismissals (user_id, merchant_key, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id, merchant_key) DO NOTHING`,
        [user.id, key, Date.now()],
      );
      return { ok: true, key, dismissed: true };
    },
  ),

  /* ---------- Modo viagem (schema v21) ----------
     Criar/editar exige o recurso viagem; listar e excluir não têm
     trava (dado existente não fica sequestrado). Excluir desvincula
     os lançamentos, nunca apaga. Gasto = despesas pagas vinculadas;
     pendentes vão à parte. */

  tripsList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `SELECT tr.*,
           coalesce(sum(CASE WHEN t.type = 'despesa' AND t.status = 'pago'
                             THEN t.amount_cents ELSE 0 END), 0) AS spent_cents,
           coalesce(sum(CASE WHEN t.type = 'despesa' AND t.status = 'pendente'
                             THEN t.amount_cents ELSE 0 END), 0) AS pending_cents,
           count(t.id) AS tx_count
         FROM trips tr
         LEFT JOIN transactions t
           ON t.trip_id = tr.id AND t.user_id = tr.user_id
         WHERE tr.user_id = ?
         GROUP BY tr.id
         ORDER BY tr.start_date IS NULL ASC, tr.start_date DESC, tr.id DESC`,
        [user.id],
        (r) => ({ trip: toTripRow(r), spentCents: num(r.spent_cents),
          pendingCents: num(r.pending_cents), txCount: num(r.tx_count) }),
      );
      return {
        trips: rows.map(({ trip, spentCents, pendingCents, txCount }) => ({
          id: trip.id, name: trip.name, destination: trip.destination ?? "",
          budgetCents: trip.budgetCents,
          startDate: trip.startDate, endDate: trip.endDate,
          spentCents, pendingCents, txCount,
          remainingCents: trip.budgetCents === null
            ? null : trip.budgetCents - spentCents,
          createdAt: new Date(trip.createdAt).toISOString(),
          updatedAt: new Date(trip.updatedAt).toISOString(),
        })),
      };
    },
  ),

  tripSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      name: z.string().trim().min(1, "Dê um nome à viagem.").max(80),
      destination: z.string().trim().max(80).nullable().optional(),
      budgetCents: z.number().int()
        .min(0, "O orçamento não pode ser negativo.")
        .max(MAX_CENTS, "Valor alto demais. Confira o valor informado.")
        .nullable().optional(),
      startDate: dateField.nullable().optional(),
      endDate: dateField.nullable().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "viagem");
      const startDate = args.startDate ?? null;
      const endDate = args.endDate ?? null;
      if (startDate && endDate && endDate < startDate) {
        throw new Error("A data de volta não pode ser antes da data de ida.");
      }
      const now = Date.now();
      if (args.id) {
        const rows = await query(
          `UPDATE trips SET name = ?, destination = ?, budget_cents = ?,
                  start_date = ?, end_date = ?, updated_at = ?
           WHERE id = ? AND user_id = ? RETURNING id`,
          [args.name, args.destination?.trim() || null,
           args.budgetCents ?? null, startDate, endDate, now,
           args.id, user.id],
          (r) => num(r.id),
        );
        if (rows.length === 0) throw new Error("Viagem não encontrada.");
        return { ok: true, id: args.id };
      }
      const created = await queryOne(
        `INSERT INTO trips
           (user_id, name, destination, budget_cents, start_date,
            end_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [user.id, args.name, args.destination?.trim() || null,
         args.budgetCents ?? null, startDate, endDate, now, now],
        (r) => num(r.id),
      );
      return { ok: true, id: created ?? 0 };
    },
  ),

  tripDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const trip = await ownTrip(user.id, args.id);
      if (!trip) throw new Error("Viagem não encontrada.");
      await batchExec([
        {
          sql: `UPDATE transactions SET trip_id = NULL
                WHERE trip_id = ? AND user_id = ?`,
          args: [trip.id, user.id],
        },
        {
          sql: "DELETE FROM trips WHERE id = ? AND user_id = ?",
          args: [trip.id, user.id],
        },
      ]);
      return { ok: true, id: trip.id };
    },
  ),

  /* ---------- Novidades (schema v26) ----------
     Termômetro de liberdade, previsão de fatura, mapa de
     vazamentos e modo salário são cálculos sobre os lançamentos
     existentes; cofre do "quase comprei", cápsula do tempo,
     desafio a dois e dia perfeito têm tabelas próprias. Cada um
     tem interruptor de plano: criar/usar exige o recurso, ler o
     que já existe e responder convite nunca é barrado. */

  insightsOverview: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const { entitlements } = await effectiveEntitlements(user);
      const today = saoPauloDateKey(Date.now());
      const since90 = addDaysKey(today, -89);
      const [balanceRow, expenseRows, caixinhaRow] = await Promise.all([
        queryOne(
          `SELECT COALESCE(SUM(CASE WHEN type = 'receita' THEN amount_cents
                                    ELSE -amount_cents END), 0) AS balance,
                  MIN(date) AS first_date
           FROM transactions WHERE user_id = ? AND status = 'pago'`,
          [user.id],
          (r) => ({ balance: num(r.balance),
                    firstDate: r.first_date ? String(r.first_date) : null }),
        ),
        query(
          `SELECT t.date, t.amount_cents, t.description, t.payment_method,
                  t.card_label, t.installment_total, c.name AS category_name
           FROM transactions t JOIN categories c ON c.id = t.category_id
           WHERE t.user_id = ? AND t.type = 'despesa' AND t.status = 'pago'
             AND t.date >= ? AND t.date <= ?
           ORDER BY t.date ASC, t.id ASC`,
          [user.id, since90, today],
          (r) => ({ date: String(r.date), amountCents: num(r.amount_cents),
                    description: String(r.description ?? ""),
                    paymentMethod: r.payment_method ? String(r.payment_method) : null,
                    cardLabel: r.card_label ? String(r.card_label) : null,
                    installmentTotal: numOrNull(r.installment_total),
                    categoryName: String(r.category_name) }),
        ),
        queryOne(
          `SELECT COALESCE(SUM(net_cents), 0) AS total FROM caixinhas
           WHERE user_id = ?`,
          [user.id], (r) => num(r.total),
        ),
      ]);
      const balanceCents = balanceRow?.balance ?? 0;
      const totalExpense90 = expenseRows.reduce((s, r) => s + r.amountCents, 0);
      // Janela real de observação: conta nova não é punida dividindo
      // por 90 dias que ela nem viveu no painel.
      const firstDate = balanceRow?.firstDate;
      const observedDays = firstDate && firstDate > since90
        ? Math.max(1, diffDaysKey(firstDate, today) + 1) : 90;
      const avgDailyExpenseCents = Math.round(totalExpense90 / observedDays);

      const termometro = entitlements.termometro ? {
        balanceCents,
        caixinhasCents: caixinhaRow ?? 0,
        avgDailyExpenseCents,
        observedDays,
        freedomDays: avgDailyExpenseCents > 0
          ? Math.floor(Math.max(0, balanceCents) / avgDailyExpenseCents)
          : null,
      } : null;

      let vazamentos: { label: string; count: number; avgCents: number;
                        monthlyCents: number }[] | null = null;
      if (entitlements.vazamentos) {
        const groups = new Map<string, { label: string; count: number; total: number }>();
        for (const r of expenseRows) {
          if (r.installmentTotal && r.installmentTotal > 1) continue;
          const key = normalizeText(r.description)
            .replace(/\d+/g, " ").replace(/\s+/g, " ").trim()
            || normalizeText(r.categoryName);
          if (!key) continue;
          const g = groups.get(key) ?? {
            label: r.description.trim() || r.categoryName, count: 0, total: 0,
          };
          g.count += 1; g.total += r.amountCents;
          groups.set(key, g);
        }
        vazamentos = [...groups.values()]
          .filter((g) => g.count >= 3 && g.total / g.count <= 15_000)
          .map((g) => ({
            label: g.label, count: g.count,
            avgCents: Math.round(g.total / g.count),
            monthlyCents: Math.round(g.total / (observedDays / 30)),
          }))
          .sort((a, b) => b.monthlyCents - a.monthlyCents)
          .slice(0, 8);
      }

      let previsaoFatura: {
        cardId: number; cardName: string; cycleStart: string;
        cycleEnd: string; dueDate: string; spentCents: number;
        projectedCents: number; daysElapsed: number; daysTotal: number;
      }[] | null = null;
      if (entitlements.previsao_fatura) {
        const cards = await ownCards(user.id);
        previsaoFatura = [];
        for (const card of cards) {
          const cycle = cardCycle(card.closingDay, card.dueDay, today,
            card.closingDayNextInvoice);
          const rows = await query(
            `SELECT amount_cents, card_label, date FROM transactions
             WHERE user_id = ? AND type = 'despesa'
               AND payment_method = 'Cartão de Crédito'
               AND date >= ? AND date <= ?`,
            [user.id, cycle.cycleStart, today],
            (r) => ({ amountCents: num(r.amount_cents),
                      cardLabel: r.card_label ? String(r.card_label) : null,
                      date: String(r.date) }),
          );
          const mine = rows.filter(
            (r) => attributeCardId(cards, r.cardLabel) === card.id);
          const spentCents = mine.reduce((s, r) => s + r.amountCents, 0);
          const daysTotal = Math.max(1,
            diffDaysKey(cycle.cycleStart, cycle.cycleEnd) + 1);
          const daysElapsed = Math.min(daysTotal, Math.max(1,
            diffDaysKey(cycle.cycleStart, today) + 1));
          // Parcelas já lançadas no futuro do ciclo entram inteiras;
          // o ritmo projeta só o gasto à vista restante.
          const futureRows = await query(
            `SELECT amount_cents, card_label FROM transactions
             WHERE user_id = ? AND type = 'despesa'
               AND payment_method = 'Cartão de Crédito'
               AND date > ? AND date <= ?`,
            [user.id, today, cycle.cycleEnd],
            (r) => ({ amountCents: num(r.amount_cents),
                      cardLabel: r.card_label ? String(r.card_label) : null }),
          );
          const knownFutureCents = futureRows
            .filter((r) => attributeCardId(cards, r.cardLabel) === card.id)
            .reduce((s, r) => s + r.amountCents, 0);
          const projectedCents = Math.round(
            spentCents * (daysTotal / daysElapsed)) + knownFutureCents;
          previsaoFatura.push({
            cardId: card.id, cardName: card.name,
            cycleStart: cycle.cycleStart, cycleEnd: cycle.cycleEnd,
            dueDate: cycle.dueDate, spentCents,
            projectedCents: Math.max(spentCents + knownFutureCents, projectedCents),
            daysElapsed, daysTotal,
          });
        }
      }

      const salary = (entitlements.modo_salario || entitlements.horas_vida)
        ? await queryOne(
          `SELECT t.amount_cents, t.date FROM transactions t
           JOIN categories c ON c.id = t.category_id
           WHERE t.user_id = ? AND t.type = 'receita' AND t.status = 'pago'
             AND t.date >= ? AND t.date <= ?
             AND lower(c.name) LIKE '%sal%'
           ORDER BY t.date DESC, t.id DESC LIMIT 1`,
          [user.id, addDaysKey(today, -62), today],
          (r) => ({ amountCents: num(r.amount_cents), date: String(r.date) }),
        ) ?? await queryOne(
          `SELECT amount_cents, date FROM transactions
           WHERE user_id = ? AND type = 'receita' AND status = 'pago'
             AND date >= ? AND date <= ?
           ORDER BY amount_cents DESC, date DESC LIMIT 1`,
          [user.id, addDaysKey(today, -62), today],
          (r) => ({ amountCents: num(r.amount_cents), date: String(r.date) }),
        ) : null;
      let modoSalario: {
        salaryCents: number; salaryDate: string;
        contasCents: number; guardarCents: number; livreCents: number;
        avgMonthlyExpenseCents: number;
      } | null = null;
      if (entitlements.modo_salario) {
        if (salary) {
          const avgMonthlyExpenseCents = Math.round(
            totalExpense90 / (observedDays / 30));
          // Contas = gasto médio mensal (teto: 70% do salário);
          // guardar = 20% do que sobra; livre = o resto. Ajustável
          // na tela — é sugestão, não regra.
          const contasCents = Math.min(avgMonthlyExpenseCents,
            Math.round(salary.amountCents * 0.7));
          const guardarCents = Math.round(
            Math.max(0, salary.amountCents - contasCents) * 0.2);
          modoSalario = {
            salaryCents: salary.amountCents, salaryDate: salary.date,
            contasCents, guardarCents,
            livreCents: Math.max(0,
              salary.amountCents - contasCents - guardarCents),
            avgMonthlyExpenseCents,
          };
        }
      }

      /* Preço em horas de vida: renda/jornada salvas pela pessoa ou
         sugeridas (último salário; senão média mensal de receitas
         dos últimos 90 dias). Jornada padrão 176h/mês (44h/semana
         em 4 semanas) até a pessoa ajustar. */
      let horasVida: {
        monthlyIncomeCents: number | null;
        incomeSource: "salvo" | "salario" | "receitas" | null;
        hoursPerMonth: number; hourlyCents: number | null;
        monthExpenseCents: number; monthHours: number | null;
        recentExpenses: { description: string; amountCents: number;
                          date: string; hours: number | null }[];
      } | null = null;
      if (entitlements.horas_vida) {
        const profile = await queryOne(
          `SELECT monthly_income_cents, hours_per_month
           FROM work_profiles WHERE user_id = ?`,
          [user.id],
          (r) => ({ income: numOrNull(r.monthly_income_cents),
                    hours: num(r.hours_per_month) }),
        );
        let monthlyIncomeCents = profile?.income ?? null;
        let incomeSource: "salvo" | "salario" | "receitas" | null =
          monthlyIncomeCents ? "salvo" : null;
        if (!monthlyIncomeCents && salary) {
          monthlyIncomeCents = salary.amountCents;
          incomeSource = "salario";
        }
        if (!monthlyIncomeCents) {
          const incomeRow = await queryOne(
            `SELECT COALESCE(SUM(amount_cents), 0) AS total
             FROM transactions WHERE user_id = ? AND type = 'receita'
               AND status = 'pago' AND date >= ? AND date <= ?`,
            [user.id, since90, today], (r) => num(r.total),
          );
          const avg = Math.round((incomeRow ?? 0) / (observedDays / 30));
          if (avg > 0) { monthlyIncomeCents = avg; incomeSource = "receitas"; }
        }
        const hoursPerMonth = Math.min(744, Math.max(1, profile?.hours || 176));
        const hourlyCents = monthlyIncomeCents
          ? monthlyIncomeCents / hoursPerMonth : null;
        const monthStart = `${today.slice(0, 7)}-01`;
        const monthExpenseCents = expenseRows
          .filter((r) => r.date >= monthStart)
          .reduce((s, r) => s + r.amountCents, 0);
        horasVida = {
          monthlyIncomeCents, incomeSource, hoursPerMonth,
          hourlyCents: hourlyCents ? Math.round(hourlyCents) : null,
          monthExpenseCents,
          monthHours: hourlyCents
            ? Math.round((monthExpenseCents / hourlyCents) * 10) / 10 : null,
          recentExpenses: [...expenseRows].reverse().slice(0, 8).map((r) => ({
            description: r.description.trim() || r.categoryName,
            amountCents: r.amountCents, date: r.date,
            hours: hourlyCents
              ? Math.round((r.amountCents / hourlyCents) * 100) / 100 : null,
          })),
        };
      }

      /* Árvore do patrimônio: total contado uma vez (saldo do
         painel), galho por caixinha e saúde pelo resultado do mês
         e pelo crescimento em 30 dias. Só cálculo, sem tabela. */
      let arvore: {
        totalCents: number; caixinhasCents: number; availableCents: number;
        monthNetCents: number; growth30Cents: number;
        health: "florindo" | "saudavel" | "murcha" | "seca";
        caixinhas: { id: number; name: string; netCents: number;
                     goalCents: number | null }[];
      } | null = null;
      if (entitlements.arvore_patrimonio) {
        const monthStart = `${today.slice(0, 7)}-01`;
        const [caixinhaRows, monthRow, balance30Row] = await Promise.all([
          query(
            `SELECT id, name, net_cents, goal_cents FROM caixinhas
             WHERE user_id = ? ORDER BY net_cents DESC, id ASC LIMIT 50`,
            [user.id],
            (r) => ({ id: num(r.id), name: String(r.name),
                      netCents: num(r.net_cents),
                      goalCents: numOrNull(r.goal_cents) }),
          ),
          queryOne(
            `SELECT COALESCE(SUM(CASE WHEN type = 'receita' THEN amount_cents
                                      ELSE -amount_cents END), 0) AS net
             FROM transactions WHERE user_id = ? AND status = 'pago'
               AND date >= ? AND date <= ?`,
            [user.id, monthStart, today], (r) => num(r.net),
          ),
          queryOne(
            `SELECT COALESCE(SUM(CASE WHEN type = 'receita' THEN amount_cents
                                      ELSE -amount_cents END), 0) AS balance
             FROM transactions WHERE user_id = ? AND status = 'pago'
               AND date <= ?`,
            [user.id, addDaysKey(today, -30)], (r) => num(r.balance),
          ),
        ]);
        const caixinhasCents = caixinhaRows.reduce((s, c) => s + c.netCents, 0);
        const monthNetCents = monthRow ?? 0;
        const growth30Cents = balanceCents - (balance30Row ?? 0);
        const health = balanceCents <= 0 ? "seca"
          : monthNetCents > 0 && growth30Cents > 0 ? "florindo"
          : monthNetCents >= 0 || growth30Cents >= 0 ? "saudavel"
          : "murcha";
        arvore = {
          totalCents: balanceCents, caixinhasCents,
          availableCents: balanceCents - caixinhasCents,
          monthNetCents, growth30Cents, health,
          caixinhas: caixinhaRows,
        };
      }

      return { termometro, vazamentos, previsaoFatura, modoSalario,
               horasVida, arvore, balanceCents };
    },
  ),

  /* ---------- Central financeira (fase 3 das 45) ----------
     Resumo semanal/mensal, previsão 30/60/90, comparador, mapa do
     dinheiro, orçamento inteligente, metas com marcos, radar e
     alertas proativos. Só cálculo sobre dados existentes; seções
     com trava própria (assinaturas/orçamentos/metas) vêm null sem
     o recurso, sem sequestrar leitura do resto da central. */
  phase3Overview: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "central_financeira");
      const { entitlements } = await effectiveEntitlements(user);
      const today = saoPauloDateKey(Date.now());
      const currentMonth = today.slice(0, 7);
      await renewRecurringSeries(user.id);
      const rangeStart = `${phase3ShiftMonth(currentMonth, -13)}-01`;
      const rangeEnd = phase3AddMonths(today, 4);
      const [
        cats, budgetRows, rangeRows, pendingRows, balanceRow,
        goalRows, caixinhaRows, cardRows, cardPaymentRows, creditRows,
        subscriptions, cdi,
      ] = await Promise.all([
        query(
          "SELECT * FROM categories WHERE user_id = ? ORDER BY sort ASC, id ASC",
          [user.id], toCatRow,
        ),
        query(
          `SELECT b.category_id, b.amount_cents FROM budgets b
           JOIN categories c ON c.id = b.category_id WHERE c.user_id = ?`,
          [user.id],
          (r) => ({ categoryId: num(r.category_id), amountCents: num(r.amount_cents) }),
        ),
        query(
          `SELECT * FROM transactions
           WHERE user_id = ? AND date >= ? AND date <= ?
           ORDER BY date ASC, id ASC`,
          [user.id, rangeStart, rangeEnd], toTxRow, LARGE_QUERY_TIMEOUT_MS,
        ),
        query(
          `SELECT * FROM transactions
           WHERE user_id = ? AND status = 'pendente'
           ORDER BY date ASC, id ASC LIMIT 2000`,
          [user.id], toTxRow, LARGE_QUERY_TIMEOUT_MS,
        ),
        queryOne(
          `SELECT COALESCE(SUM(CASE WHEN type = 'receita' THEN amount_cents
                                    ELSE -amount_cents END), 0) AS balance
           FROM transactions WHERE user_id = ? AND status = 'pago'`,
          [user.id], (r) => num(r.balance),
        ),
        query(
          "SELECT * FROM user_goals WHERE user_id = ? ORDER BY id ASC LIMIT 100",
          [user.id], goalOut,
        ),
        query(
          "SELECT * FROM caixinhas WHERE user_id = ? ORDER BY id ASC",
          [user.id], toCaixinhaRow,
        ),
        ownCards(user.id),
        ownCardPayments(user.id),
        query(
          `SELECT date, amount_cents, card_label FROM transactions
           WHERE user_id = ? AND type = 'despesa'
             AND payment_method = 'Cartão de Crédito'
             AND date >= ? AND date <= ?`,
          [user.id, addDaysKey(today, -100), addDaysKey(today, 100)],
          (r) => ({
            date: String(r.date), amountCents: num(r.amount_cents),
            cardLabel: r.card_label ? String(r.card_label) : null,
          }),
          LARGE_QUERY_TIMEOUT_MS,
        ),
        entitlements.assinaturas
          ? detectSubscriptions(user.id, today)
          : Promise.resolve(null),
        fetchCdi(),
      ]);
      const budgetByCat = new Map(budgetRows.map((b) => [b.categoryId, b.amountCents]));
      const catById = new Map(cats.map((c) => [c.id, c]));
      const categories: Phase3Category[] = cats.map((c) => ({
        id: c.id, type: c.type, name: c.name, color: c.color,
        budgetCents: budgetByCat.get(c.id) ?? null,
      }));
      const txById = new Map<number, TxRow>();
      for (const row of [...rangeRows, ...pendingRows]) txById.set(row.id, row);
      const rows: Phase3Tx[] = [...txById.values()].map((r) => ({
        id: r.id, type: r.type, status: r.status,
        amountCents: r.amountCents, date: r.date,
        categoryId: r.categoryId,
        categoryName: catById.get(r.categoryId)?.name ?? "Sem categoria",
        categoryColor: catById.get(r.categoryId)?.color ?? "#64748B",
        description: r.description, recurring: r.recurring,
        installmentTotal: r.installmentTotal,
        paymentMethod: r.paymentMethod,
      }));

      // Faturas que vencem no horizonte, sem descontar de novo do
      // saldo: as compras já entraram como despesa na data da compra.
      const invoices: Phase3InvoiceInput[] = [];
      for (const card of cardRows) {
        const cycle = cardCycle(
          card.closingDay, card.dueDay, today, card.closingDayNextInvoice,
        );
        const totalOf = (start: string, end: string): [number, number] => {
          let total = 0, count = 0;
          for (const r of creditRows) {
            if (attributeCardId(cardRows, r.cardLabel) !== card.id) continue;
            if (r.date >= start && r.date <= end) {
              total += r.amountCents; count += 1;
            }
          }
          return [total, count];
        };
        const cycles = invoiceCycles(card, cycle, {
          prev: totalOf(cycle.prevCycleStart, cycle.prevCycleEnd),
          current: totalOf(cycle.cycleStart, cycle.cycleEnd),
          next: totalOf(cycle.nextCycleStart, cycle.nextCycleEnd),
        }, cardPaymentRows);
        for (const item of [cycles.prev, cycles.current, cycles.next]) {
          const remainingCents = item.remainingCents
            + (item.key === cycles.payable.key ? card.pendingPreviousCents : 0);
          if (remainingCents <= 0) continue;
          invoices.push({
            cardId: card.id, cardName: card.name,
            dueDate: item.dueDate, remainingCents,
            closingDate: item.cycleEnd,
            cycleRemainingCents: item.remainingCents,
          });
        }
      }

      const balanceCents = balanceRow ?? 0;
      const { dailyRhythmCents, horizons } = forecastBalances({
        today, balanceCents, rows, invoices,
      });
      const weekly = summarizePeriod(
        rows, phase3ShiftDate(today, -6), today,
        phase3ShiftDate(today, -13), phase3ShiftDate(today, -7),
      );
      const previousMonth = phase3ShiftMonth(currentMonth, -1);
      const previousMonthEnd = phase3AddMonths(today, -1);
      const monthly = summarizePeriod(
        rows, `${currentMonth}-01`, today,
        `${previousMonth}-01`, previousMonthEnd,
      );
      const months = Array.from({ length: 13 }, (_, i) =>
        monthComparisonSide(rows, phase3ShiftMonth(currentMonth, i - 12)));
      const completeMonths = months.slice(9, 12);
      const medianOfMonths = (pick: (m: typeof months[number]) => number) => {
        const values = completeMonths.map(pick).filter((v) => v > 0)
          .sort((a, b) => a - b);
        if (values.length === 0) return 0;
        const mid = Math.floor(values.length / 2);
        return values.length % 2
          ? (values[mid] ?? 0)
          : Math.round(((values[mid - 1] ?? 0) + (values[mid] ?? 0)) / 2);
      };
      const monthlyIncomeCents = medianOfMonths((m) => m.incomeCents)
        || monthly.incomeCents;
      const monthlyExpenseCents = medianOfMonths((m) => m.expenseCents)
        || monthly.expenseCents;

      const goalInputs: Phase3GoalInput[] = [
        ...(entitlements.metas ? goalRows.map((g) => ({
          id: g.id, kind: "meta" as const, title: g.title,
          targetCents: g.targetCents, currentCents: g.currentCents,
          deadline: g.deadline, createdAt: g.createdAt,
        })) : []),
        ...(entitlements.caixinhas ? caixinhaRows
          .filter((c) => c.goalCents !== null && c.goalCents > 0)
          .map((c) => ({
            id: c.id, kind: "caixinha" as const, title: c.name,
            targetCents: c.goalCents ?? 0,
            currentCents: projectCaixinha(c, cdi, today).estimatedGrossCents,
            deadline: c.maturityDate && c.maturityDate.length === 10
              ? c.maturityDate : null,
            createdAt: new Date(c.createdAt).toISOString(),
          })) : []),
      ];
      const goals = entitlements.metas || entitlements.caixinhas
        ? goalMilestones(goalInputs, today) : null;
      const subscriptionItems = subscriptions?.subscriptions ?? [];
      const alerts = proactiveAlerts({
        today, rows, categories, forecasts: horizons,
        goals: goals ?? [],
        subscriptions: subscriptionItems.map((s) => ({
          key: s.key, name: s.name, amountCents: s.amountCents,
          nextExpectedDate: s.nextExpectedDate,
          priceIncreased: s.priceIncreased, changePct: s.changePct,
        })),
        invoices, monthlyIncomeCents,
      });

      return {
        today, balanceCents, monthlyIncomeCents, monthlyExpenseCents,
        access: {
          assinaturas: entitlements.assinaturas,
          orcamentos: entitlements.orcamentos,
          metas: entitlements.metas,
          simulador: entitlements.simulador,
        },
        weekly, monthly, dailyRhythmCents,
        forecasts: horizons,
        months,
        moneyMap: moneyMap(rows, currentMonth),
        budgetSuggestions: entitlements.orcamentos
          ? budgetSuggestions({ today, rows, categories }) : null,
        goals,
        subscriptions: subscriptions ? {
          items: subscriptions.subscriptions,
          totalMonthlyCents: subscriptions.totalMonthlyCents,
          totalAnnualCents: subscriptions.totalAnnualCents,
        } : null,
        alerts,
      };
    },
  ),

  almostList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const items = await query(
        `SELECT id, description, amount_cents, created_at
         FROM almost_purchases WHERE user_id = ?
         ORDER BY created_at DESC, id DESC LIMIT 200`,
        [user.id],
        (r) => ({ id: num(r.id), description: String(r.description),
                  amountCents: num(r.amount_cents),
                  createdAt: new Date(num(r.created_at)).toISOString() }),
      );
      const today = saoPauloDateKey(Date.now());
      const monthStart = `${today.slice(0, 7)}-01`;
      const monthTotalCents = items
        .filter((i) => saoPauloDateKey(Date.parse(i.createdAt)) >= monthStart)
        .reduce((s, i) => s + i.amountCents, 0);
      return { items, totalCents: items.reduce((s, i) => s + i.amountCents, 0),
               monthTotalCents };
    },
  ),

  almostCreate: defineAction(
    z.object({
      token: tokenField,
      description: z.string().trim().min(1, "O que você quase comprou?").max(140),
      amountCents: amountField("Informe quanto custava."),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "cofre_quase");
      const total = await count(
        "SELECT count(*) AS n FROM almost_purchases WHERE user_id = ?",
        [user.id],
      );
      if (total >= 1000) throw new Error("Cofre cheio: apague registros antigos para adicionar novos.");
      const inserted = await queryOne(
        `INSERT INTO almost_purchases (user_id, description, amount_cents, created_at)
         VALUES (?, ?, ?, ?) RETURNING id`,
        [user.id, args.description, args.amountCents, Date.now()],
        (r) => num(r.id),
      );
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  almostDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        "DELETE FROM almost_purchases WHERE id = ? AND user_id = ? RETURNING id",
        [args.id, user.id], (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Registro não encontrado.");
      return { ok: true, id: args.id };
    },
  ),

  capsuleList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const today = saoPauloDateKey(Date.now());
      const [rows, balanceRow] = await Promise.all([
        query(
          `SELECT id, prediction_cents, note, reveal_date, created_at
           FROM time_capsules WHERE user_id = ?
           ORDER BY reveal_date ASC, id ASC LIMIT 100`,
          [user.id],
          (r) => ({ id: num(r.id), predictionCents: num(r.prediction_cents),
                    note: r.note ? String(r.note) : null,
                    revealDate: String(r.reveal_date),
                    createdAt: new Date(num(r.created_at)).toISOString() }),
        ),
        queryOne(
          `SELECT COALESCE(SUM(CASE WHEN type = 'receita' THEN amount_cents
                                    ELSE -amount_cents END), 0) AS balance
           FROM transactions WHERE user_id = ? AND status = 'pago'`,
          [user.id], (r) => num(r.balance),
        ),
      ]);
      const balanceCents = balanceRow ?? 0;
      return {
        balanceCents,
        capsules: rows.map((c) => {
          const revealed = c.revealDate <= today;
          // Antes da data, nem o valor nem a nota saem do servidor:
          // a graça é não poder espiar (nem pela API).
          return revealed
            ? { ...c, revealed: true, balanceCents,
                diffCents: balanceCents - c.predictionCents }
            : { id: c.id, revealDate: c.revealDate, createdAt: c.createdAt,
                revealed: false, predictionCents: null, note: null,
                balanceCents: null, diffCents: null };
        }),
      };
    },
  ),

  capsuleCreate: defineAction(
    z.object({
      token: tokenField,
      predictionCents: z.number().int().min(0, "Informe sua previsão.")
        .max(MAX_CENTS, "Valor alto demais."),
      note: z.string().trim().max(280).nullable().optional(),
      revealDate: dateField,
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "capsula_tempo");
      const today = saoPauloDateKey(Date.now());
      if (args.revealDate <= today) {
        throw new Error("Escolha uma data futura para revelar a cápsula.");
      }
      const total = await count(
        "SELECT count(*) AS n FROM time_capsules WHERE user_id = ?",
        [user.id],
      );
      if (total >= 50) throw new Error("Você já tem 50 cápsulas. Apague alguma para criar outra.");
      const inserted = await queryOne(
        `INSERT INTO time_capsules
           (user_id, prediction_cents, note, reveal_date, created_at)
         VALUES (?, ?, ?, ?, ?) RETURNING id`,
        [user.id, args.predictionCents, args.note?.trim() || null,
         args.revealDate, Date.now()],
        (r) => num(r.id),
      );
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  capsuleDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        "DELETE FROM time_capsules WHERE id = ? AND user_id = ? RETURNING id",
        [args.id, user.id], (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Cápsula não encontrada.");
      return { ok: true, id: args.id };
    },
  ),

  duoCreate: defineAction(
    z.object({
      token: tokenField,
      username: z.string().trim().min(1, "Informe o @ da outra pessoa.").max(32),
      title: z.string().trim().min(1, "Dê um nome ao desafio.").max(120),
      targetCents: amountField("Informe a meta do desafio."),
      deadline: dateField.nullable().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "desafio_dois");
      const pending = await count(
        `SELECT count(*) AS n FROM duo_challenges
         WHERE creator_id = ? AND status = 'pendente'`,
        [user.id],
      );
      if (pending >= 10) {
        throw new Error("Você já tem 10 desafios aguardando resposta.");
      }
      const generic = "Não encontramos uma conta com esse @ para o desafio. Confira o @ e tente de novo.";
      const target = await queryOne(
        "SELECT * FROM users WHERE lower(username) = ?",
        [normalizeUsername(args.username)], toUserRow,
      );
      if (!target || target.suspended || target.id === user.id) {
        throw new Error(generic);
      }
      const pairToday = await count(
        `SELECT count(*) AS n FROM duo_challenges
         WHERE creator_id = ? AND partner_id = ? AND created_at >= ?`,
        [user.id, target.id, Date.now() - 24 * 60 * 60 * 1000],
      );
      if (pairToday >= 5) {
        throw new Error("Você já convidou essa pessoa várias vezes hoje. Aguarde um pouco.");
      }
      const inserted = await queryOne(
        `INSERT INTO duo_challenges
           (creator_id, partner_id, title, target_cents, deadline,
            status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pendente', ?) RETURNING id`,
        [user.id, target.id, args.title, args.targetCents,
         args.deadline ?? null, Date.now()],
        (r) => num(r.id),
      );
      const id = inserted ?? 0;
      await notifyUser(target.id, {
        type: "duo_challenge", title: "Desafio a dois",
        message: `${atHandle(user.username, user.name)} te convidou para o desafio `
          + `"${args.title}" — meta de ${formatBRL(args.targetCents)} juntos.`,
        linkKind: "duo", linkId: id,
      });
      return { ok: true, id, status: "pendente" };
    },
  ),

  duoList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `SELECT d.*, cu.name AS creator_name, cu.username AS creator_username,
                pu.name AS partner_name, pu.username AS partner_username
         FROM duo_challenges d
         JOIN users cu ON cu.id = d.creator_id
         JOIN users pu ON pu.id = d.partner_id
         WHERE d.creator_id = ? OR d.partner_id = ?
         ORDER BY d.created_at DESC, d.id DESC LIMIT 100`,
        [user.id, user.id],
        (r) => ({
          id: num(r.id), creatorId: num(r.creator_id),
          partnerId: num(r.partner_id), title: String(r.title),
          targetCents: num(r.target_cents),
          deadline: r.deadline ? String(r.deadline) : null,
          status: String(r.status),
          creatorName: String(r.creator_name),
          creatorUsername: r.creator_username ? String(r.creator_username) : null,
          partnerName: String(r.partner_name),
          partnerUsername: r.partner_username ? String(r.partner_username) : null,
          createdAt: new Date(num(r.created_at)).toISOString(),
        }),
      );
      const entries = rows.length === 0 ? [] : await query(
        `SELECT challenge_id, user_id, COALESCE(SUM(amount_cents), 0) AS total
         FROM duo_challenge_entries
         WHERE challenge_id IN (${rows.map(() => "?").join(",")})
         GROUP BY challenge_id, user_id`,
        rows.map((r) => r.id),
        (r) => ({ challengeId: num(r.challenge_id), userId: num(r.user_id),
                  total: num(r.total) }),
      );
      return {
        challenges: rows.map((d) => {
          const mine = entries.find(
            (e) => e.challengeId === d.id && e.userId === user.id)?.total ?? 0;
          const theirs = entries.find(
            (e) => e.challengeId === d.id && e.userId !== user.id)?.total ?? 0;
          const totalCents = mine + theirs;
          return {
            ...d,
            role: d.creatorId === user.id ? "creator" : "partner",
            otherName: d.creatorId === user.id ? d.partnerName : d.creatorName,
            otherUsername: d.creatorId === user.id
              ? d.partnerUsername : d.creatorUsername,
            myCents: mine, otherCents: theirs, totalCents,
            progressPercent: d.targetCents > 0
              ? Math.min(100, Math.round((totalCents / d.targetCents) * 100))
              : 0,
            done: totalCents >= d.targetCents,
          };
        }),
      };
    },
  ),

  duoRespond: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive(),
      accept: z.boolean(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const status = args.accept ? "aceito" : "recusado";
      const rows = await query(
        `UPDATE duo_challenges SET status = ?, responded_at = ?
         WHERE id = ? AND partner_id = ? AND status = 'pendente'
         RETURNING creator_id, title`,
        [status, Date.now(), args.id, user.id],
        (r) => ({ creatorId: num(r.creator_id), title: String(r.title) }),
      );
      const row = rows[0];
      if (!row) throw new Error("Convite não encontrado ou já respondido.");
      await notifyUser(row.creatorId, {
        type: "duo_response",
        title: args.accept ? "Desafio aceito" : "Desafio recusado",
        message: args.accept
          ? `${atHandle(user.username, user.name)} aceitou o desafio "${row.title}". Bora guardar juntos!`
          : `${atHandle(user.username, user.name)} recusou o desafio "${row.title}".`,
        linkKind: "duo", linkId: args.id,
      });
      return { ok: true, id: args.id, status };
    },
  ),

  duoContribute: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive(),
      amountCents: amountField("Informe quanto você guardou."),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      // Aportar não tem trava: quem foi convidado participa mesmo
      // sem o plano (só criar o desafio exige o recurso).
      const challenge = await queryOne(
        `SELECT creator_id, partner_id, title, target_cents, status
         FROM duo_challenges WHERE id = ?`,
        [args.id],
        (r) => ({ creatorId: num(r.creator_id), partnerId: num(r.partner_id),
                  title: String(r.title), targetCents: num(r.target_cents),
                  status: String(r.status) }),
      );
      if (!challenge
          || (challenge.creatorId !== user.id && challenge.partnerId !== user.id)
          || challenge.status !== "aceito") {
        throw new Error("Desafio não encontrado ou ainda não aceito.");
      }
      const totalEntries = await count(
        "SELECT count(*) AS n FROM duo_challenge_entries WHERE challenge_id = ?",
        [args.id],
      );
      if (totalEntries >= 2000) throw new Error("Desafio com aportes demais.");
      await exec(
        `INSERT INTO duo_challenge_entries
           (challenge_id, user_id, amount_cents, created_at)
         VALUES (?, ?, ?, ?)`,
        [args.id, user.id, args.amountCents, Date.now()],
      );
      const otherId = challenge.creatorId === user.id
        ? challenge.partnerId : challenge.creatorId;
      const totalRow = await queryOne(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total
         FROM duo_challenge_entries WHERE challenge_id = ?`,
        [args.id], (r) => num(r.total),
      );
      const totalCents = totalRow ?? 0;
      await notifyUser(otherId, {
        type: "duo_contribution", title: "Desafio a dois",
        message: totalCents >= challenge.targetCents
          ? `Meta batida no desafio "${challenge.title}"! Vocês juntaram ${formatBRL(totalCents)}.`
          : `${atHandle(user.username, user.name)} guardou ${formatBRL(args.amountCents)} `
            + `no desafio "${challenge.title}" (${formatBRL(totalCents)} de ${formatBRL(challenge.targetCents)}).`,
        linkKind: "duo", linkId: args.id,
      });
      return { ok: true, id: args.id, totalCents,
               done: totalCents >= challenge.targetCents };
    },
  ),

  duoCancel: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `UPDATE duo_challenges SET status = 'cancelado', responded_at = ?
         WHERE id = ? AND creator_id = ? AND status = 'pendente'
         RETURNING partner_id, title`,
        [Date.now(), args.id, user.id],
        (r) => ({ partnerId: num(r.partner_id), title: String(r.title) }),
      );
      const row = rows[0];
      if (!row) throw new Error("Convite não encontrado ou já respondido.");
      await notifyUser(row.partnerId, {
        type: "duo_cancelled", title: "Desafio cancelado",
        message: `${atHandle(user.username, user.name)} cancelou o convite do desafio "${row.title}".`,
        linkKind: "duo", linkId: args.id,
      });
      return { ok: true, id: args.id, status: "cancelado" };
    },
  ),

  workProfileSave: defineAction(
    z.object({
      token: tokenField,
      monthlyIncomeCents: z.number().int().positive("Informe sua renda mensal.")
        .max(MAX_CENTS, "Valor alto demais.").nullable(),
      hoursPerMonth: z.number().int()
        .min(1, "Informe quantas horas você trabalha por mês.")
        .max(744, "Horas demais para um mês."),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "horas_vida");
      await exec(
        `INSERT INTO work_profiles
           (user_id, monthly_income_cents, hours_per_month, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           monthly_income_cents = excluded.monthly_income_cents,
           hours_per_month = excluded.hours_per_month,
           updated_at = excluded.updated_at`,
        [user.id, args.monthlyIncomeCents, args.hoursPerMonth, Date.now()],
      );
      return { ok: true };
    },
  ),

  perfectDayList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const items = await query(
        `SELECT id, label, amount_cents FROM perfect_day_items
         WHERE user_id = ? ORDER BY sort ASC, id ASC LIMIT 100`,
        [user.id],
        (r) => ({ id: num(r.id), label: String(r.label),
                  amountCents: num(r.amount_cents) }),
      );
      return { items,
               totalCents: items.reduce((s, i) => s + i.amountCents, 0) };
    },
  ),

  perfectDaySave: defineAction(
    z.object({
      token: tokenField,
      items: z.array(z.object({
        label: z.string().trim().min(1, "Nomeie cada item do dia.").max(80),
        amountCents: amountField("Informe o custo de cada item."),
      })).max(30, "Máximo de 30 itens no dia perfeito."),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "dia_perfeito");
      const now = Date.now();
      await batchExec([
        { sql: "DELETE FROM perfect_day_items WHERE user_id = ?",
          args: [user.id] },
        ...args.items.map((item, i) => ({
          sql: `INSERT INTO perfect_day_items
                  (user_id, label, amount_cents, sort, created_at)
                VALUES (?, ?, ?, ?, ?)`,
          args: [user.id, item.label, item.amountCents, i, now],
        })),
      ]);
      return { ok: true,
               totalCents: args.items.reduce((s, i) => s + i.amountCents, 0) };
    },
  ),

  /* ---------- Tickets de suporte (estilo veja, adaptado) ----------
     Usuário abre com assunto/categoria/descrição — prioridade é
     derivada (categoria x plano), nunca escolhida por ele. Admin
     vê a fila, assume (um por ticket), transfere, responde como
     suporte, nota interna, ajusta status/prioridade/categoria e
     fecha com resolução. Categorias são configuráveis no admin. */

  /* Categorias ativas para o usuário abrir ticket, já com a
     prioridade que será aplicada (derivada do plano dele). */
  ticketCategories: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const [categories, site] = await Promise.all([
        query(
          `SELECT * FROM ticket_categories WHERE active = 1
           ORDER BY sort ASC, id ASC`, [], toTicketCategoryRow,
        ),
        siteSettings(),
      ]);
      const withPriority = await Promise.all(categories.map(async (c) => {
        const derived = await deriveTicketPriority(user, c);
        return {
          id: c.id, slug: c.slug, name: c.name,
          description: c.description, basePriority: c.basePriority,
          derivedPriority: derived.priority,
        };
      }));
      return { categories: withPriority, supportNotice: site.supportNotice };
    },
  ),

  ticketCreate: defineAction(
    z.object({
      token: tokenField,
      subject: z.string().trim().min(3, "Informe o assunto do ticket.").max(120),
      // Categoria configurável (id ou slug antigo). Prioridade NÃO
      // vem do usuário: é derivada de categoria × plano assinado.
      categoryId: z.number().int().positive().optional(),
      category: z.string().trim().max(40).optional(),
      description: z.string().trim().min(5, "Descreva o problema ou pedido.").max(4000),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      const site = await siteSettings();
      const open = await count(
        "SELECT count(*) AS n FROM tickets WHERE user_id = ? AND status <> 'fechado'",
        [user.id],
      );
      const totalTickets = await count(
        "SELECT count(*) AS n FROM tickets WHERE user_id = ?", [user.id],
      );
      if (totalTickets >= MAX_TICKETS_PER_USER) {
        throw new Error(
          `Limite de ${MAX_TICKETS_PER_USER.toLocaleString("pt-BR")} tickets por conta atingido. Fale com o suporte por outro canal.`,
        );
      }
      if (open >= site.maxOpenTickets) {
        throw new Error(
          `Você já tem ${site.maxOpenTickets} tickets abertos. Feche ou aguarde um deles antes de abrir outro.`,
        );
      }
      const category = args.categoryId
        ? await queryOne(
            "SELECT * FROM ticket_categories WHERE id = ? AND active = 1",
            [args.categoryId], toTicketCategoryRow)
        : await queryOne(
            "SELECT * FROM ticket_categories WHERE slug = ? AND active = 1",
            [(args.category ?? "geral").toLowerCase()], toTicketCategoryRow);
      if (!category) throw new Error("Categoria de ticket inválida ou desativada.");
      const derived = await deriveTicketPriority(user, category);
      const now = Date.now();
      const id = await queryOne(
        `INSERT INTO tickets
           (user_id, subject, category, category_id, category_name,
            priority, priority_source, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'aberto', ?, ?) RETURNING id`,
        [user.id, args.subject, category.slug, category.id, category.name,
         derived.priority, derived.source, now, now],
        (r) => num(r.id),
      );
      if (!id) throw new Error("Não foi possível abrir o ticket. Tente de novo.");
      // Abertura é sempre como usuário (mesmo se a conta é admin):
      // autoria da conversa distingue dono x suporte, não o cargo.
      await exec(
        `INSERT INTO ticket_messages
           (ticket_id, author_user_id, author_role, body, created_at)
         VALUES (?, ?, 'user', ?, ?)`,
        [id, user.id, args.description, now],
      );
      await logAudit(user, "ticket_aberto",
        `#${id} ${args.subject} [${category.name} · prioridade ${derived.priority}]`, ctx);
      return { ok: true, id, priority: derived.priority, prioritySource: derived.source };
    },
  ),

  ticketListMine: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const [rows, site] = await Promise.all([
        query(
          `SELECT t.*, a.name AS assigned_name FROM tickets t
           LEFT JOIN users a ON a.id = t.assigned_admin_id
           WHERE t.user_id = ? ORDER BY t.updated_at DESC LIMIT 100`,
          [user.id], toTicketRow,
        ),
        siteSettings(),
      ]);
      return { tickets: rows.map(ticketOut), maxOpen: site.maxOpenTickets };
    },
  ),

  ticketGet: defineAction(
    z.object({ token: tokenField, ticketId: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const ticket = await loadTicket(args.ticketId);
      assertTicketAccess(user, ticket);
      const isAdminView = user.role === "admin";
      // Nota interna é do suporte: o dono do ticket nunca a vê, mesmo
      // sendo admin (aí ele está do lado de quem pediu ajuda).
      const showInternal = isAdminView && ticket.userId !== user.id;
      const messages = await query(
        `SELECT m.*, u.name AS author_name, u.username AS author_username
         FROM ticket_messages m JOIN users u ON u.id = m.author_user_id
         WHERE m.ticket_id = ? ${showInternal ? "" : "AND m.is_internal = 0"}
         ORDER BY m.id ASC LIMIT 500`,
        [args.ticketId],
        (r) => ({
          id: num(r.id), authorUserId: num(r.author_user_id),
          authorName: String(r.author_name),
          authorUsername: r.author_username ? String(r.author_username) : null,
          // Papel NA CONVERSA: 'admin' = suporte, 'user' = dono.
          authorRole: r.author_role === "admin" ? "admin" : "user",
          isInternal: bool(r.is_internal),
          body: String(r.body),
          createdAt: new Date(num(r.created_at)).toISOString(),
        }),
      );
      const admins = isAdminView
        ? await query(
            `SELECT id, name, username FROM users
             WHERE role = 'admin' AND suspended = 0 ORDER BY name ASC`,
            [], (r) => ({
              id: num(r.id), name: String(r.name),
              username: r.username ? String(r.username) : null,
            }),
          )
        : [];
      const categories = isAdminView
        ? await query(
            "SELECT * FROM ticket_categories ORDER BY sort ASC, id ASC",
            [], toTicketCategoryRow,
          )
        : [];
      return {
        ticket: ticketOut(ticket), messages, admins,
        categories: categories.map((c) => ({
          id: c.id, slug: c.slug, name: c.name, description: c.description,
          basePriority: c.basePriority, active: c.active, sort: c.sort,
        })),
      };
    },
  ),

  ticketReply: defineAction(
    z.object({
      token: tokenField, ticketId: z.number().int().positive(),
      body: z.string().trim().min(1, "Escreva a mensagem.").max(4000),
      // true quando a resposta vem da tela do admin (suporte);
      // false/ausente = dono respondendo. Servidor confere o cargo.
      asAdmin: z.boolean().optional(),
      internal: z.boolean().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      const ticket = await loadTicket(args.ticketId);
      assertTicketAccess(user, ticket);
      if (ticket.status === "fechado") {
        throw new Error("Esse ticket está fechado. Reabra para continuar a conversa.");
      }
      if (args.asAdmin && user.role !== "admin") {
        throw new Error("Só o administrador responde como suporte.");
      }
      // Admin respondendo ticket de outra pessoa é suporte, mesmo sem
      // asAdmin no pedido: sem isso ele furava a trava de atendimento
      // e a resposta saía como se fosse do dono.
      const asAdmin = user.role === "admin"
        && (Boolean(args.asAdmin) || ticket.userId !== user.id);
      if (args.internal && !asAdmin) {
        throw new Error("Nota interna é só do suporte.");
      }
      if (args.internal && ticket.userId === user.id) {
        throw new Error("Nota interna não pode ser criada no seu próprio ticket.");
      }
      const messageCount = await count(
        "SELECT count(*) AS n FROM ticket_messages WHERE ticket_id = ?",
        [args.ticketId],
      );
      if (messageCount >= MAX_TICKET_MESSAGES_PER_TICKET) {
        throw new Error(
          "Este ticket atingiu o limite de mensagens. Feche e abra um novo ticket para continuar.",
        );
      }
      const now = Date.now();
      if (asAdmin) {
        if (ticket.assignedAdminId && ticket.assignedAdminId !== user.id) {
          throw new Error(
            `Esse ticket está em atendimento por ${ticket.assignedName ?? "outro admin"}.`,
          );
        }
        if (!ticket.assignedAdminId) {
          const assigned = await exec(
            `UPDATE tickets SET assigned_admin_id = ?, updated_at = ?
             WHERE id = ? AND assigned_admin_id IS NULL`,
            [user.id, now, args.ticketId],
          );
          if (Number(assigned.rowsAffected ?? 0) === 0) {
            throw new Error("Outro admin acabou de assumir esse ticket.");
          }
        }
      }
      await exec(
        `INSERT INTO ticket_messages
           (ticket_id, author_user_id, author_role, is_internal, body, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [args.ticketId, user.id, asAdmin ? "admin" : "user",
         args.internal ? 1 : 0, args.body, now],
      );
      if (!args.internal) {
        // Fluxo estilo veja: suporte responde -> aguardando usuário;
        // usuário responde -> volta para atendimento/aberto.
        const next = asAdmin
          ? "aguardando_usuario"
          : (ticket.assignedAdminId || ticket.status === "aguardando_usuario"
              ? "em_atendimento" : "aberto");
        await exec(
          "UPDATE tickets SET status = ?, updated_at = ? WHERE id = ?",
          [next, now, args.ticketId],
        );
      } else {
        await exec("UPDATE tickets SET updated_at = ? WHERE id = ?", [now, args.ticketId]);
      }
      await logAudit(user, args.internal ? "ticket_nota_interna" : "ticket_resposta",
        `#${args.ticketId}${asAdmin ? " (suporte)" : ""}`, ctx);
      if (!args.internal) {
        const opts: NotifyOpts = {
          type: "ticket",
          title: asAdmin ? "Resposta do suporte" : "Nova resposta no ticket",
          message: `Ticket #${args.ticketId} “${ticket.subject}” recebeu uma resposta.`,
          linkKind: "ticket", linkId: args.ticketId, pref: "tickets",
        };
        if (asAdmin) {
          if (ticket.userId !== user.id) await notifyUser(ticket.userId, opts);
        } else if (ticket.assignedAdminId && ticket.assignedAdminId !== user.id) {
          await notifyUser(ticket.assignedAdminId, opts);
        } else if (!ticket.assignedAdminId) {
          await notifyAdmins(user.id, opts);
        }
      }
      return { ok: true };
    },
  ),

  ticketClose: defineAction(
    z.object({
      token: tokenField, ticketId: z.number().int().positive(),
      resolution: z.string().trim().max(500).optional(),
      asAdmin: z.boolean().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      const ticket = await loadTicket(args.ticketId);
      assertTicketAccess(user, ticket);
      if (args.asAdmin && user.role !== "admin") {
        throw new Error("Só o administrador fecha como suporte.");
      }
      const asAdmin = user.role === "admin"
        && (Boolean(args.asAdmin) || ticket.userId !== user.id);
      if (asAdmin
          && ticket.assignedAdminId && ticket.assignedAdminId !== user.id) {
        throw new Error(
          `Esse ticket está em atendimento por ${ticket.assignedName ?? "outro admin"}.`,
        );
      }
      if (ticket.status === "fechado") return { ok: true };
      const now = Date.now();
      await exec(
        `UPDATE tickets SET status = 'fechado', closed_at = ?, updated_at = ?,
                resolution = COALESCE(?, resolution) WHERE id = ?`,
        [now, now, args.resolution?.trim() || null, args.ticketId],
      );
      if (args.resolution?.trim()) {
        await exec(
          `INSERT INTO ticket_messages
             (ticket_id, author_user_id, author_role, body, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          [args.ticketId, user.id, asAdmin ? "admin" : "user",
           `Ticket fechado. Resolução: ${args.resolution.trim()}`, now],
        );
      }
      await logAudit(user, "ticket_fechado", `#${args.ticketId}`, ctx);
      {
        const opts: NotifyOpts = {
          type: "ticket", title: "Ticket fechado",
          message: `O ticket #${args.ticketId} “${ticket.subject}” foi fechado.`,
          linkKind: "ticket", linkId: args.ticketId, pref: "tickets",
        };
        if (asAdmin) {
          if (ticket.userId !== user.id) await notifyUser(ticket.userId, opts);
        } else if (ticket.assignedAdminId && ticket.assignedAdminId !== user.id) {
          await notifyUser(ticket.assignedAdminId, opts);
        } else if (!ticket.assignedAdminId) {
          await notifyAdmins(user.id, opts);
        }
      }
      return { ok: true };
    },
  ),

  ticketReopen: defineAction(
    z.object({
      token: tokenField, ticketId: z.number().int().positive(),
      message: z.string().trim().max(4000).optional(),
      asAdmin: z.boolean().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      const ticket = await loadTicket(args.ticketId);
      assertTicketAccess(user, ticket);
      if (args.asAdmin && user.role !== "admin") {
        throw new Error("Só o administrador reabre como suporte.");
      }
      const asAdmin = user.role === "admin"
        && (Boolean(args.asAdmin) || ticket.userId !== user.id);
      if (asAdmin
          && ticket.assignedAdminId && ticket.assignedAdminId !== user.id) {
        throw new Error(
          `Esse ticket está em atendimento por ${ticket.assignedName ?? "outro admin"}.`,
        );
      }
      if (ticket.status !== "fechado") return { ok: true };
      if (!asAdmin) {
        const site = await siteSettings();
        const open = await count(
          "SELECT count(*) AS n FROM tickets WHERE user_id = ? AND status <> 'fechado'",
          [user.id],
        );
        if (open >= site.maxOpenTickets) {
          throw new Error(
            `Você já tem ${site.maxOpenTickets} tickets abertos. Feche um antes de reabrir este.`,
          );
        }
      }
      const now = Date.now();
      await exec(
        `UPDATE tickets SET status = ?, closed_at = NULL, updated_at = ?
         WHERE id = ?`,
        [ticket.assignedAdminId ? "em_atendimento" : "aberto", now, args.ticketId],
      );
      if (args.message?.trim()) {
        await exec(
          `INSERT INTO ticket_messages
             (ticket_id, author_user_id, author_role, body, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          [args.ticketId, user.id, asAdmin ? "admin" : "user",
           args.message.trim(), now],
        );
      }
      await logAudit(user, "ticket_reaberto", `#${args.ticketId}`, ctx);
      {
        const opts: NotifyOpts = {
          type: "ticket", title: "Ticket reaberto",
          message: `O ticket #${args.ticketId} “${ticket.subject}” foi reaberto.`,
          linkKind: "ticket", linkId: args.ticketId, pref: "tickets",
        };
        if (asAdmin) {
          if (ticket.userId !== user.id) await notifyUser(ticket.userId, opts);
        } else if (ticket.assignedAdminId && ticket.assignedAdminId !== user.id) {
          await notifyUser(ticket.assignedAdminId, opts);
        } else if (!ticket.assignedAdminId) {
          await notifyAdmins(user.id, opts);
        }
      }
      return { ok: true };
    },
  ),

  adminTicketList: defineAction(
    z.object({
      token: tokenField,
      filter: z.enum(["todos", "abertos", "em_atendimento", "aguardando_usuario", "fechados", "meus"])
        .default("todos"),
      query: z.string().trim().max(80).optional(),
      categoryId: z.number().int().positive().optional(),
      priority: z.enum(TICKET_PRIORITIES).optional(),
    }),
    async (args) => {
      const admin = await requireAdmin(args.token);
      const like = `%${likeEscape((args.query ?? "").toLowerCase())}%`;
      const rows = await query(
        `SELECT t.*, a.name AS assigned_name,
                u.name AS owner_name, u.email AS owner_email,
                u.username AS owner_username
         FROM tickets t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN users a ON a.id = t.assigned_admin_id
         WHERE (CASE ?
                  WHEN 'abertos' THEN t.status = 'aberto'
                  WHEN 'em_atendimento' THEN t.status = 'em_atendimento'
                  WHEN 'aguardando_usuario' THEN t.status = 'aguardando_usuario'
                  WHEN 'fechados' THEN t.status = 'fechado'
                  WHEN 'meus' THEN t.assigned_admin_id = ? AND t.status <> 'fechado'
                  ELSE 1 END)
           AND (? IS NULL OR t.category_id = ?)
           AND (? IS NULL OR t.priority = ?)
           AND (lower(t.subject) LIKE ? ESCAPE '\\'
                OR lower(u.name) LIKE ? ESCAPE '\\'
                OR lower(u.email) LIKE ? ESCAPE '\\'
                OR lower(coalesce(u.username, '')) LIKE ? ESCAPE '\\'
                OR lower(coalesce(t.category_name, t.category)) LIKE ? ESCAPE '\\')
         ORDER BY (t.status = 'fechado') ASC,
                  CASE t.priority WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END,
                  t.updated_at DESC
         LIMIT 200`,
        [args.filter, admin.id,
         args.categoryId ?? null, args.categoryId ?? null,
         args.priority ?? null, args.priority ?? null,
         like, like, like, like, like],
        toTicketRow,
      );
      const counts = await query(
        "SELECT status, count(*) AS n FROM tickets GROUP BY status",
        [], (r) => ({ status: String(r.status), n: num(r.n) }),
      );
      const byStatus = new Map(counts.map((c) => [c.status, c.n]));
      const categories = await query(
        "SELECT * FROM ticket_categories ORDER BY sort ASC, id ASC",
        [], toTicketCategoryRow,
      );
      return {
        tickets: rows.map(ticketOut),
        counts: {
          aberto: byStatus.get("aberto") ?? 0,
          emAtendimento: byStatus.get("em_atendimento") ?? 0,
          aguardandoUsuario: byStatus.get("aguardando_usuario") ?? 0,
          fechado: byStatus.get("fechado") ?? 0,
        },
        categories: categories.map((c) => ({
          id: c.id, slug: c.slug, name: c.name, description: c.description,
          basePriority: c.basePriority, active: c.active, sort: c.sort,
        })),
      };
    },
  ),

  adminTicketClaim: defineAction(
    z.object({ token: tokenField, ticketId: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const ticket = await loadTicket(args.ticketId);
      if (ticket.status === "fechado") {
        throw new Error("Esse ticket está fechado. Reabra antes de assumir.");
      }
      if (ticket.assignedAdminId && ticket.assignedAdminId !== admin.id) {
        throw new Error(
          `Esse ticket já está em atendimento por ${ticket.assignedName ?? "outro admin"}.`,
        );
      }
      const now = Date.now();
      const claimed = await exec(
        `UPDATE tickets SET assigned_admin_id = ?,
                status = CASE WHEN status = 'aguardando_usuario'
                              THEN 'aguardando_usuario' ELSE 'em_atendimento' END,
                updated_at = ?
         WHERE id = ? AND (assigned_admin_id IS NULL OR assigned_admin_id = ?)`,
        [admin.id, now, args.ticketId, admin.id],
      );
      if (Number(claimed.rowsAffected ?? 0) === 0) {
        throw new Error("Outro admin acabou de assumir esse ticket.");
      }
      await logAudit(admin, "ticket_assumido", `#${args.ticketId}`, ctx);
      return { ok: true };
    },
  ),

  adminTicketRelease: defineAction(
    z.object({ token: tokenField, ticketId: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const rows = await query(
        `UPDATE tickets SET assigned_admin_id = NULL,
                status = CASE WHEN status = 'fechado' THEN 'fechado' ELSE 'aberto' END,
                updated_at = ?
         WHERE id = ? AND assigned_admin_id = ? RETURNING id`,
        [Date.now(), args.ticketId, admin.id], (r) => num(r.id),
      );
      if (rows.length === 0) {
        throw new Error("Esse ticket não está assumido por você.");
      }
      await logAudit(admin, "ticket_liberado", `#${args.ticketId}`, ctx);
      return { ok: true };
    },
  ),

  /* Transferir para outro admin (estilo veja), com motivo opcional
     registrado como nota interna. */
  adminTicketTransfer: defineAction(
    z.object({
      token: tokenField, ticketId: z.number().int().positive(),
      toAdminId: z.number().int().positive(),
      reason: z.string().trim().max(500).optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const ticket = await loadTicket(args.ticketId);
      if (ticket.status === "fechado") throw new Error("Ticket fechado não transfere.");
      if (ticket.assignedAdminId && ticket.assignedAdminId !== admin.id) {
        throw new Error(
          `Esse ticket está em atendimento por ${ticket.assignedName ?? "outro admin"}.`,
        );
      }
      const target = await queryOne(
        "SELECT * FROM users WHERE id = ? AND role = 'admin' AND suspended = 0",
        [args.toAdminId], toUserRow,
      );
      if (!target) throw new Error("Admin de destino não encontrado.");
      const now = Date.now();
      const moved = await exec(
        `UPDATE tickets SET assigned_admin_id = ?,
                status = CASE WHEN status = 'aguardando_usuario'
                              THEN 'aguardando_usuario' ELSE 'em_atendimento' END,
                updated_at = ?
         WHERE id = ? AND (assigned_admin_id IS NULL OR assigned_admin_id = ?)`,
        [target.id, now, args.ticketId, admin.id],
      );
      if (Number(moved.rowsAffected ?? 0) === 0) {
        throw new Error("Esse ticket acabou de ser assumido por outro admin.");
      }
      await exec(
        `INSERT INTO ticket_messages
           (ticket_id, author_user_id, author_role, is_internal, body, created_at)
         VALUES (?, ?, 'admin', 1, ?, ?)`,
        [args.ticketId, admin.id,
         `Ticket transferido para ${target.name}${args.reason ? `: ${args.reason}` : ""}.`,
         now],
      );
      await logAudit(admin, "ticket_transferido",
        `#${args.ticketId} -> ${target.name}`, ctx);
      return { ok: true };
    },
  ),

  /* Admin ajusta status/prioridade/categoria do ticket. Prioridade
     manual aqui é exceção registrada (priority_source = admin). */
  adminTicketUpdate: defineAction(
    z.object({
      token: tokenField, ticketId: z.number().int().positive(),
      status: z.enum(["aberto", "em_atendimento", "aguardando_usuario", "fechado"]).optional(),
      priority: z.enum(TICKET_PRIORITIES).optional(),
      categoryId: z.number().int().positive().optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const ticket = await loadTicket(args.ticketId);
      if (ticket.assignedAdminId && ticket.assignedAdminId !== admin.id) {
        throw new Error(
          `Esse ticket está em atendimento por ${ticket.assignedName ?? "outro admin"}.`,
        );
      }
      const now = Date.now();
      let category: TicketCategoryRow | null = null;
      if (args.categoryId) {
        category = await queryOne(
          "SELECT * FROM ticket_categories WHERE id = ?",
          [args.categoryId], toTicketCategoryRow,
        );
        if (!category) throw new Error("Categoria não encontrada.");
      }
      const updated = await exec(
        `UPDATE tickets SET
           status = COALESCE(?, status),
           closed_at = CASE WHEN ? = 'fechado' THEN ?
                            WHEN ? IS NOT NULL THEN NULL ELSE closed_at END,
           priority = COALESCE(?, priority),
           priority_source = CASE WHEN ? IS NOT NULL
                                  THEN 'ajustada pelo admin' ELSE priority_source END,
           category_id = COALESCE(?, category_id),
           category = COALESCE(?, category),
           category_name = COALESCE(?, category_name),
           updated_at = ?
         WHERE id = ? AND (assigned_admin_id IS NULL OR assigned_admin_id = ?)`,
        [args.status ?? null, args.status ?? null, now, args.status ?? null,
         args.priority ?? null, args.priority ?? null,
         category?.id ?? null, category?.slug ?? null, category?.name ?? null,
         now, args.ticketId, admin.id],
      );
      if (Number(updated.rowsAffected ?? 0) === 0) {
        throw new Error("Esse ticket acabou de ser assumido por outro admin.");
      }
      await logAudit(admin, "ticket_atualizado",
        `#${args.ticketId} status=${args.status ?? ticket.status} prioridade=${args.priority ?? ticket.priority}${category ? ` categoria=${category.name}` : ""}`,
        ctx);
      if (args.status && args.status !== ticket.status
          && ticket.userId !== admin.id) {
        const label: Record<string, string> = {
          aberto: "aberto", em_atendimento: "em atendimento",
          aguardando_usuario: "aguardando você", fechado: "fechado",
        };
        await notifyUser(ticket.userId, {
          type: "ticket", title: "Ticket atualizado",
          message: `O ticket #${args.ticketId} “${ticket.subject}” agora está `
            + `${label[args.status] ?? args.status}.`,
          linkKind: "ticket", linkId: args.ticketId, pref: "tickets",
        });
      }
      return { ok: true };
    },
  ),

  /* CRUD de categorias de ticket (admin). Excluir só sem tickets;
     com tickets, desativa (histórico preservado). */
  adminTicketCategorySave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      name: z.string().trim().min(2, "Informe o nome da categoria.").max(60),
      description: z.string().trim().max(200).default(""),
      basePriority: z.enum(TICKET_PRIORITIES).default("media"),
      active: z.boolean().default(true),
      sort: z.number().int().min(0).max(999).optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const now = Date.now();
      if (args.id) {
        const rows = await query(
          `UPDATE ticket_categories SET name = ?, description = ?,
                  base_priority = ?, active = ?, sort = COALESCE(?, sort),
                  updated_at = ? WHERE id = ? RETURNING id`,
          [args.name, args.description, args.basePriority,
           args.active ? 1 : 0, args.sort ?? null, now, args.id],
          (r) => num(r.id),
        );
        if (rows.length === 0) throw new Error("Categoria não encontrada.");
        await logAudit(admin, "ticket_categoria_editada", args.name, ctx);
        return { ok: true, id: args.id };
      }
      const slugBase = args.name.toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36)
        || "categoria";
      let slug = slugBase;
      for (let i = 2; ; i++) {
        const taken = await queryOne(
          "SELECT id FROM ticket_categories WHERE slug = ?", [slug],
          (r) => num(r.id),
        );
        if (!taken) break;
        slug = `${slugBase}-${i}`;
      }
      const sort = args.sort ?? await count("SELECT count(*) AS n FROM ticket_categories");
      const created = await queryOne(
        `INSERT INTO ticket_categories
           (slug, name, description, base_priority, active, sort, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [slug, args.name, args.description, args.basePriority,
         args.active ? 1 : 0, sort, now, now],
        (r) => num(r.id),
      );
      await logAudit(admin, "ticket_categoria_criada", args.name, ctx);
      return { ok: true, id: created ?? 0 };
    },
  ),

  adminTicketCategoryDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const cat = await queryOne(
        "SELECT * FROM ticket_categories WHERE id = ?", [args.id],
        toTicketCategoryRow,
      );
      if (!cat) throw new Error("Categoria não encontrada.");
      const used = await count(
        "SELECT count(*) AS n FROM tickets WHERE category_id = ?", [args.id],
      );
      if (used > 0) {
        throw new Error(
          "Essa categoria já tem tickets. Desative em vez de excluir para preservar o histórico.",
        );
      }
      await exec("DELETE FROM ticket_categories WHERE id = ?", [args.id]);
      await logAudit(admin, "ticket_categoria_excluida", cat.name, ctx);
      return { ok: true };
    },
  ),

  /* Configurações do site (admin): nome, descrição, mensagens e
     limite de tickets. Manutenção/registros/visão pública têm
     toggles próprios; aqui ficam os textos e limites gerais. */
  adminSiteSettingsSave: defineAction(
    z.object({
      token: tokenField,
      siteName: z.string().trim().min(2, "Informe o nome do site.").max(60),
      siteDescription: z.string().trim().max(160).default(""),
      maintenanceMessage: z.string().trim().max(300).default(""),
      supportNotice: z.string().trim().max(300).default(""),
      maxOpenTickets: z.number().int().min(1).max(50),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await setSetting("site_name", args.siteName);
      await setSetting("site_description", args.siteDescription);
      await setSetting("maintenance_message", args.maintenanceMessage);
      await setSetting("support_notice", args.supportNotice);
      await setSetting("max_open_tickets", String(args.maxOpenTickets));
      await logAudit(admin, "config_site", args.siteName, ctx);
      return { ok: true, site: await siteSettings() };
    },
  ),

  /* ---------- Backup automático no OneDrive (só admin) ----------
     Arquivo semanal criptografado na pasta do aplicativo no OneDrive
     do administrador. Nada aqui é público: status exige sessão de
     administrador; conexão, desconexão, senha de backup, backup
     manual, download e restauração exigem também step-up (senha da
     conta ou confirmação recente) — são as ações que mexem no
     destino/chave/cópia dos dados. O backup semanal agendado (cron)
     não passa por aqui e não é afetado. Detalhes da criptografia em
     server/backup.ts. */

  backupStatus: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireAdmin(args.token);
      return getBackupStatus();
    },
  ),

  backupConnectStart: defineAction(
    z.object({ token: tokenField, stepUpPassword: stepUpPasswordField }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await requireStepUp(admin, args.token, args.stepUpPassword,
        "conectar OneDrive do backup", ctx);
      await logAudit(admin, "backup_conectar_inicio", null, ctx);
      return startOneDriveConnect(admin.id, args.token);
    },
  ),

  backupDisconnect: defineAction(
    z.object({ token: tokenField, stepUpPassword: stepUpPasswordField }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await requireStepUp(admin, args.token, args.stepUpPassword,
        "desconectar OneDrive do backup", ctx);
      const result = await disconnectOneDrive();
      await logAudit(admin, "backup_desconectado", null, ctx);
      return result;
    },
  ),

  backupSetPassword: defineAction(
    z.object({
      token: tokenField,
      password: z.string().min(10, "A senha de backup precisa de pelo menos 10 caracteres.").max(200),
      currentPassword: z.string().max(200).optional(),
      reset: z.boolean().optional(),
      // Senha DA CONTA (step-up), separada da senha de backup acima:
      // inclusive na redefinição sem a senha de backup atual, quem
      // pede precisa provar que é o dono da conta.
      stepUpPassword: stepUpPasswordField,
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await requireStepUp(admin, args.token, args.stepUpPassword,
        "definir senha de backup", ctx);
      const result = await withBackupPasswordLimit(admin, ctx, () =>
        setBackupPassword(args.password, args.currentPassword, args.reset));
      await logAudit(admin, "backup_senha_definida", args.reset ? "redefinição" : null, ctx);
      return result;
    },
  ),

  backupNow: defineAction(
    z.object({ token: tokenField, stepUpPassword: stepUpPasswordField }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await requireStepUp(admin, args.token, args.stepUpPassword,
        "backup manual", ctx);
      const result = await runBackup("manual");
      await logAudit(admin, "backup_manual", result.fileName, ctx);
      return result;
    },
  ),

  backupDownload: defineAction(
    z.object({ token: tokenField, stepUpPassword: stepUpPasswordField }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await requireStepUp(admin, args.token, args.stepUpPassword,
        "baixar backup", ctx);
      const result = await downloadBackup();
      await logAudit(admin, "backup_baixado", result.fileName, ctx);
      return result;
    },
  ),

  backupRestore: defineAction(
    z.object({
      token: tokenField,
      fileContent: z.string().min(1, "Escolha o arquivo de backup.").max(3_800_000),
      password: z.string().min(1, "Informe a senha de backup.").max(200),
      confirm: z.literal(true, { error: "Confirme a restauração para continuar." }),
      stepUpPassword: stepUpPasswordField,
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await requireStepUp(admin, args.token, args.stepUpPassword,
        "restaurar backup", ctx);
      const result = await withBackupPasswordLimit(admin, ctx, () =>
        restoreBackup(admin.id, args.fileContent, args.password));
      await logAudit(admin, "backup_restaurado",
        result.full
          ? `completo: ${result.users} contas, ${result.transactions} lançamentos`
          : `${result.transactions} lançamentos (backup antigo)`, ctx);
      return result;
    },
  ),

  // Restaura o arquivo mais recente direto do OneDrive (sem passar
  // pelo navegador): caminho para backup completo grande, com mídia.
  backupRestoreFromOneDrive: defineAction(
    z.object({
      token: tokenField,
      password: z.string().min(1, "Informe a senha de backup.").max(200),
      confirm: z.literal(true, { error: "Confirme a restauração para continuar." }),
      stepUpPassword: stepUpPasswordField,
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await requireStepUp(admin, args.token, args.stepUpPassword,
        "restaurar backup do OneDrive", ctx);
      const result = await withBackupPasswordLimit(admin, ctx, () =>
        restoreLatestFromOneDrive(admin.id, args.password));
      await logAudit(admin, "backup_restaurado",
        `${result.fileName}: ${result.users} contas, ${result.transactions} lançamentos`,
        ctx);
      return result;
    },
  ),

  /* ---------- Finanças ----------
     Leitura pública: sem token, devolve o painel público escolhido
     (publicUserId de quem optou) ou o primeiro da lista, somente
     leitura. Com sessão válida e sem escolha, devolve os dados da
     própria conta. Conta que não optou nunca sai daqui, nem
     e-mail, hash de senha ou token. */

  getDashboard: defineAction(
    z.object({
      token: z.string().max(200).optional(), month: monthField,
      publicUserId: z.number().int().positive().optional(),
    }),
    async (args) => {
      const sessionUser = await userFromToken(args.token);
      const { user, readOnly, masked } =
        await resolveReadUser(sessionUser, args.publicUserId);
      const { start, end } = monthRange(args.month);
      const prevMonth = shiftMonth(args.month, -1);
      const prevRange = monthRange(prevMonth);
      const [year = 1970] = args.month.split("-").map(Number);
      const yearStart = `${year}-01-01`;
      const yearEnd = `${year}-12-31`;
      const evoStart = monthRange(shiftMonth(args.month, -5)).start;
      const rangeStart = [prevRange.start, evoStart, yearStart].sort()[0] ?? start;
      const rangeEnd = [end, yearEnd].sort().at(-1) ?? end;
      const todayKey = saoPauloDateKey(Date.now());
      // Recorrências renovam ao abrir o próprio painel (nunca na
      // visão pública/somente leitura).
      if (!readOnly) await renewRecurringSeries(user.id);
      // Janela das compras no crédito larga o bastante para cobrir os
      // ciclos atual/anterior e os fechamentos/vencimentos do calendário
      // do mês aberto, sem depender dos cartões: o excedente é filtrado
      // em memória, então o resultado é o mesmo da janela exata.
      const creditStart = addDaysKey([start, todayKey].sort()[0] ?? start, -100);
      const creditEnd = addDaysKey([end, todayKey].sort().at(-1) ?? end, 70);

      /* Todas as buscas independentes em paralelo: antes eram ~14 idas
         sequenciais ao banco (mais o CDI no BCB), e com a latência do
         Turso isso somava segundos. Agora é uma onda só; as categorias
         vêm logo depois porque ensureDefaults pode criar as que faltam. */
      const [
        budgetRows, allRows, upcomingRows, totalCount, balanceRows,
        cardRows, cardPaymentRows, creditRows, caixinhaRows, cdi, monthlyRows, suggestionRows,
        installmentRows, goalRows,
      ] = await Promise.all([
        // ensureDefaults grava no banco: só na leitura autenticada do dono.
        (readOnly ? Promise.resolve() : ensureDefaults(user.id)).then(() =>
          query(
            `SELECT b.category_id, b.amount_cents FROM budgets b
             JOIN categories c ON c.id = b.category_id WHERE c.user_id = ?`,
            [user.id],
            (r) => ({ categoryId: num(r.category_id), amountCents: num(r.amount_cents) }),
          )),
        query(
          `SELECT * FROM transactions
           WHERE user_id = ? AND date >= ? AND date <= ?
           ORDER BY date DESC, id DESC`,
          [user.id, rangeStart, rangeEnd], toTxRow, LARGE_QUERY_TIMEOUT_MS,
        ),
        query(
          `SELECT * FROM transactions
           WHERE user_id = ? AND status = 'pendente'
           ORDER BY date ASC, id ASC LIMIT 60`,
          [user.id], toTxRow,
        ),
        count("SELECT count(*) AS n FROM transactions WHERE user_id = ?", [user.id]),
        // Saldo acumulado de todos os meses (só realizados/pagos).
        query(
          `SELECT type, COALESCE(SUM(amount_cents), 0) AS total FROM transactions
           WHERE user_id = ? AND status = 'pago' GROUP BY type`,
          [user.id],
          (r) => ({ type: String(r.type), total: num(r.total) }),
        ),
        ownCards(user.id),
        ownCardPayments(user.id),
        query(
          `SELECT date, amount_cents, card_label FROM transactions
           WHERE user_id = ? AND type = 'despesa'
             AND payment_method = 'Cartão de Crédito'
             AND date >= ? AND date <= ?`,
          [user.id, creditStart, creditEnd],
          (r) => ({
            date: String(r.date), amountCents: num(r.amount_cents),
            cardLabel: r.card_label ? String(r.card_label) : null,
          }),
          LARGE_QUERY_TIMEOUT_MS,
        ),
        query(
          "SELECT * FROM caixinhas WHERE user_id = ? ORDER BY id ASC",
          [user.id], toCaixinhaRow,
        ),
        fetchCdi(),
        query(
          `SELECT substr(date, 1, 7) AS month, type,
                  COALESCE(SUM(amount_cents), 0) AS total
           FROM transactions
           WHERE user_id = ? AND status = 'pago'
           GROUP BY month, type ORDER BY month ASC`,
          [user.id],
          (r) => ({ month: String(r.month), type: String(r.type), total: num(r.total) }),
          LARGE_QUERY_TIMEOUT_MS,
        ),
        // Sugestões por descrição conhecida (categoria e forma mais usados).
        query(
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
          LARGE_QUERY_TIMEOUT_MS,
        ),
        // Parcelas de compras parceladas (todas, para agrupar as em
        // aberto); entra na mesma onda paralela, sem fila nova.
        query(
          `SELECT * FROM transactions
           WHERE user_id = ? AND type = 'despesa' AND installment_total > 1
           ORDER BY date ASC, installment_current ASC, id ASC`,
          [user.id], toTxRow, LARGE_QUERY_TIMEOUT_MS,
        ),
        // Metas para o alerta proativo de meta atrasada (só dono).
        readOnly ? Promise.resolve([]) : query(
          "SELECT * FROM user_goals WHERE user_id = ? ORDER BY id ASC LIMIT 100",
          [user.id], goalOut,
        ),
      ]);
      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ? ORDER BY sort ASC, id ASC",
        [user.id], toCatRow,
      );
      const catById = new Map(cats.map((c) => [c.id, c]));
      const budgetByCat = new Map(
        budgetRows.filter((b) => catById.has(b.categoryId)).map((b) => [b.categoryId, b.amountCents]),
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

      const evolution = Array.from({ length: 6 }, (_, i) => {
        const month = shiftMonth(args.month, i - 5);
        return { month, ...summarize(allRows.filter((r) => r.date.startsWith(month))) };
      });
      const yearMonths = Array.from({ length: 12 }, (_, i) => {
        const month = `${year}-${String(i + 1).padStart(2, "0")}`;
        return { month, ...summarize(allRows.filter((r) => r.date.startsWith(month))) };
      });

      const totalReceitas = balanceRows.find((r) => r.type === "receita")?.total ?? 0;
      const totalDespesas = balanceRows.find((r) => r.type === "despesa")?.total ?? 0;
      const totalBalance = {
        receitas: totalReceitas, despesas: totalDespesas,
        saldo: totalReceitas - totalDespesas,
      };

      /* ----- Resumo do mês, fatura, patrimônio, alertas e sugestões ----- */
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
      const cardCycles = cardRows.map((card) => ({
        card, cycle: cardCycle(card.closingDay, card.dueDay, todayKey, card.closingDayNextInvoice),
      }));
      const cardInvoices = cardCycles.map(({ card, cycle }) => {
        let cycleTotal = 0, cycleCount = 0, prevTotal = 0, prevCount = 0;
        let nextTotal = 0, nextCount = 0;
        for (const r of creditRows) {
          if (attributeCardId(cardRows, r.cardLabel) !== card.id) continue;
          if (r.date >= cycle.cycleStart && r.date <= cycle.cycleEnd) {
            cycleTotal += r.amountCents; cycleCount += 1;
          } else if (r.date >= cycle.prevCycleStart && r.date <= cycle.prevCycleEnd) {
            prevTotal += r.amountCents; prevCount += 1;
          } else if (r.date >= cycle.nextCycleStart && r.date <= cycle.nextCycleEnd) {
            nextTotal += r.amountCents; nextCount += 1;
          }
        }
        // Fatura a pagar = a do próximo vencimento ainda não quitada
        // (ver invoiceCycles): pagar zera o ciclo e a do mês seguinte
        // assume. Aproximado a pagar = restante do ciclo a pagar +
        // parcelas de faturas anteriores informadas à mão (uma vez).
        const inv = invoiceCycles(card, cycle, {
          prev: [prevTotal, prevCount],
          current: [cycleTotal, cycleCount],
          next: [nextTotal, nextCount],
        }, cardPaymentRows);
        const { payable } = inv;
        const daysToPayableDue = diffDaysKey(todayKey, payable.dueDate);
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
          cyclePaidCents: inv.current.paidCents,
          cycleRemainingCents: inv.current.remainingCents,
          prevCycleStart: cycle.prevCycleStart, prevCycleEnd: cycle.prevCycleEnd,
          prevDueDate: cycle.prevDueDate, daysToPrevDue: cycle.daysToPrevDue,
          prevTotalCents: prevTotal, prevCount,
          prevPaidCents: inv.prev.paidCents,
          nextCycleStart: cycle.nextCycleStart, nextCycleEnd: cycle.nextCycleEnd,
          nextDueDate: cycle.nextDueDate,
          nextTotalCents: nextTotal, nextCount,
          nextPaidCents: inv.next.paidCents,
          // A fatura a pagar pode ser a anterior fechada, a atual
          // aberta ou a próxima (quando as anteriores foram pagas).
          payableKey: payable.key,
          payableClosed: payable.key === "anterior",
          payableCycleStart: payable.cycleStart,
          payableCycleEnd: payable.cycleEnd,
          payableDueDate: payable.dueDate,
          daysToPayableDue,
          payableTotalCents: payable.totalCents,
          payableCount: payable.count,
          payablePaidCents: payable.paidCents,
          payableRemainingCents: payable.remainingCents,
          approxPayableCents: inv.approxPayableCents,
          lastPayment: inv.lastPayment ? {
            id: inv.lastPayment.id,
            amountCents: inv.lastPayment.amountCents,
            paidDate: inv.lastPayment.paidDate,
            cycleStart: inv.lastPayment.cycleStart,
            cycleEnd: inv.lastPayment.cycleEnd,
            dueDate: inv.lastPayment.dueDate,
            sourceMethod: inv.lastPayment.sourceMethod,
            sourceLabel: inv.lastPayment.sourceLabel,
            caixinhaId: inv.lastPayment.caixinhaId,
            caixinhaCents: inv.lastPayment.caixinhaCents,
            caixinhaName: inv.lastPayment.caixinhaId !== null
              ? (caixinhaRows.find((c) => c.id === inv.lastPayment?.caixinhaId)?.name ?? null)
              : null,
          } : null,
          nearDue: daysToPayableDue >= 0 && daysToPayableDue <= 5,
          usagePct: card.limitCents
            ? Math.round((inv.owedCents / card.limitCents) * 100) : null,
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
          // Ciclo já pago (total ou parcial) mostra só o restante.
          const cyclePaid = cardPaymentRows
            .filter((pay) => pay.cardId === card.id
              && pay.cycleStart === cycleStart && pay.cycleEnd === cycleEnd)
            .reduce((sum, pay) => sum + pay.amountCents, 0);
          cycleTotal = Math.max(0, cycleTotal - cyclePaid);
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
        action?: string;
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
        if (inv.nearClosing && inv.cycleRemainingCents > 0) {
          alerts.push({
            id: `fatura-fechando-${inv.id}-${inv.cycleEnd}`, kind: "fatura",
            severity: "info",
            title: `Fatura ${inv.name} fechando`,
            detail: inv.daysToClose === 0
              ? "Fecha hoje. Valor aproximado do ciclo:"
              : `Fecha em ${inv.daysToClose} ${inv.daysToClose === 1 ? "dia" : "dias"}. Valor aproximado do ciclo:`,
            amountCents: inv.cycleRemainingCents,
          });
        }
      }

      /* Alertas proativos da fase 3 no próprio painel (só dono
         logado, mês atual): gasto fora do padrão, saldo projetado
         baixo/negativo e meta atrasada/apertada. Assinatura subindo
         fica no radar/central, atrás da trava de assinaturas. */
      if (!readOnly && args.month === todayKey.slice(0, 7)) {
        const { entitlements: phase3Entitlements } =
          await effectiveEntitlements(user);
        if (phase3Entitlements.central_financeira) {
          const phase3Categories: Phase3Category[] = cats.map((c) => ({
            id: c.id, type: c.type, name: c.name, color: c.color,
            budgetCents: budgetByCat.get(c.id) ?? null,
          }));
          const txById = new Map<number, TxRow>();
          for (const row of [...allRows, ...upcomingRows]) txById.set(row.id, row);
          const phase3Rows: Phase3Tx[] = [...txById.values()].map((r) => ({
            id: r.id, type: r.type, status: r.status,
            amountCents: r.amountCents, date: r.date,
            categoryId: r.categoryId,
            categoryName: catById.get(r.categoryId)?.name ?? "Sem categoria",
            categoryColor: catById.get(r.categoryId)?.color ?? "#64748B",
            description: r.description, recurring: r.recurring,
            installmentTotal: r.installmentTotal,
            paymentMethod: r.paymentMethod,
          }));
          const phase3Invoices: Phase3InvoiceInput[] = cardInvoices.map((inv) => ({
            cardId: inv.id, cardName: inv.name,
            dueDate: inv.payableDueDate,
            remainingCents: inv.approxPayableCents,
            closingDate: inv.closingDate,
            cycleRemainingCents: inv.cycleRemainingCents,
          }));
          const { horizons } = forecastBalances({
            today: todayKey, balanceCents: totalBalance.saldo,
            rows: phase3Rows, invoices: phase3Invoices,
          });
          const goalInputs: Phase3GoalInput[] = [
            ...(phase3Entitlements.metas ? goalRows.map((g) => ({
              id: g.id, kind: "meta" as const, title: g.title,
              targetCents: g.targetCents, currentCents: g.currentCents,
              deadline: g.deadline, createdAt: g.createdAt,
            })) : []),
            ...(phase3Entitlements.caixinhas ? caixinhaRows
              .filter((c) => c.goalCents !== null && c.goalCents > 0)
              .map((c) => ({
                id: c.id, kind: "caixinha" as const, title: c.name,
                targetCents: c.goalCents ?? 0,
                currentCents: projectCaixinha(c, cdi, todayKey).estimatedGrossCents,
                deadline: c.maturityDate && c.maturityDate.length === 10
                  ? c.maturityDate : null,
                createdAt: new Date(c.createdAt).toISOString(),
              })) : []),
          ];
          const proactive = proactiveAlerts({
            today: todayKey, rows: phase3Rows,
            categories: phase3Categories, forecasts: horizons,
            goals: goalMilestones(goalInputs, todayKey),
            subscriptions: [], invoices: phase3Invoices,
            monthlyIncomeCents: 0,
          }).filter((a) =>
            a.kind === "gasto-fora-padrao" || a.kind === "saldo"
            || a.kind === "meta");
          for (const alert of proactive) {
            if (!alerts.some((a) => a.id === alert.id)) alerts.push(alert);
          }
        }
      }

      const bestSuggestion = new Map<string, (typeof suggestionRows)[number]>();
      for (const r of suggestionRows) {
        const key = `${r.type}:${r.description.trim().toLowerCase()}`;
        if (!bestSuggestion.has(key)) bestSuggestion.set(key, r);
      }
      const descriptionSuggestions = [...bestSuggestion.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, 200);

      /* ----- Visão por forma de pagamento -----
         Últimos 6 meses até o mês aberto, só realizados (pagos): quanto
         entrou e saiu em cada forma (Pix, cartão, dinheiro... e "sem
         forma" para lançamentos antigos), mês a mês e no período, com
         a fatia de cada forma no total que entrou/saiu. */
      const paymentMonths = Array.from({ length: 6 }, (_, i) => shiftMonth(args.month, i - 5));
      type PaymentAgg = {
        method: PaymentMethod | null;
        incomeCents: number; expenseCents: number; count: number;
        months: { month: string; incomeCents: number; expenseCents: number }[];
      };
      const paymentAgg = new Map<string, PaymentAgg>();
      const ensurePaymentAgg = (method: PaymentMethod | null): PaymentAgg => {
        const key = method ?? "";
        let agg = paymentAgg.get(key);
        if (!agg) {
          agg = {
            method, incomeCents: 0, expenseCents: 0, count: 0,
            months: paymentMonths.map((month) => ({ month, incomeCents: 0, expenseCents: 0 })),
          };
          paymentAgg.set(key, agg);
        }
        return agg;
      };
      for (const r of allRows) {
        if (r.status !== "pago") continue;
        const monthIdx = paymentMonths.indexOf(r.date.slice(0, 7));
        if (monthIdx < 0) continue;
        const agg = ensurePaymentAgg(r.paymentMethod);
        const cell = agg.months[monthIdx];
        if (!cell) continue;
        agg.count += 1;
        if (r.type === "receita") {
          agg.incomeCents += r.amountCents;
          cell.incomeCents += r.amountCents;
        } else {
          agg.expenseCents += r.amountCents;
          cell.expenseCents += r.amountCents;
        }
      }
      const paymentIncomeTotal = [...paymentAgg.values()]
        .reduce((sum, a) => sum + a.incomeCents, 0);
      const paymentExpenseTotal = [...paymentAgg.values()]
        .reduce((sum, a) => sum + a.expenseCents, 0);
      const paymentMethodView = {
        months: paymentMonths,
        totals: { incomeCents: paymentIncomeTotal, expenseCents: paymentExpenseTotal },
        methods: [...paymentAgg.values()]
          .map((a) => ({
            method: a.method,
            label: a.method ?? "Sem forma informada",
            incomeCents: a.incomeCents,
            expenseCents: a.expenseCents,
            count: a.count,
            shareIncomePct: paymentIncomeTotal > 0
              ? (a.incomeCents / paymentIncomeTotal) * 100 : 0,
            shareExpensePct: paymentExpenseTotal > 0
              ? (a.expenseCents / paymentExpenseTotal) * 100 : 0,
            months: a.months,
          }))
          .sort((a, b) =>
            (b.expenseCents + b.incomeCents) - (a.expenseCents + a.incomeCents)),
      };

      return {
        readOnly,
        maskedValues: masked,
        ownerId: user.id,
        ownerName: user.name,
        ownerUsername: user.username,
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
        calendar: (!sessionUser || sessionUser.id !== user.id
          || (await effectiveEntitlements(sessionUser)).entitlements.calendario)
          ? calendar : { month: args.month, days: [], events: [] },
        patrimony,
        alerts,
        descriptionSuggestions,
        paymentMethodView,
        openInstallments: (!sessionUser || sessionUser.id !== user.id
          || (await effectiveEntitlements(sessionUser)).entitlements.parcelamentos)
          ? buildOpenInstallments(installmentRows, catById, cardRows, todayKey)
          : buildOpenInstallments([], catById, [], todayKey),
      };
    },
  ),

  /* Ano em revista: fechamento do ano escolhido (total ganho, gasto,
     investido, saldo, melhor/pior mês, categorias campeãs, maior
     despesa, médias mensais e o mês a mês). Leitura segue a
     visualização pública: sem login, mostra o ano do painel público escolhido. */
  getYearReview: defineAction(
    z.object({
      token: z.string().max(200).optional(),
      year: z.number().int().min(1970, "Ano inválido.").max(2100, "Ano inválido."),
      publicUserId: z.number().int().positive().optional(),
    }),
    async (args) => {
      const sessionUser = await userFromToken(args.token);
      const { user, readOnly, masked } =
        await resolveReadUser(sessionUser, args.publicUserId);
      // Trava de relatórios só no próprio painel logado; visitante
      // do painel público de quem optou continua vendo.
      if (!readOnly && sessionUser) {
        await assertEntitlement(sessionUser, "relatorios");
      }
      const [cats, yearRows, yearList] = await Promise.all([
        query(
          "SELECT * FROM categories WHERE user_id = ? ORDER BY sort ASC, id ASC",
          [user.id], toCatRow,
        ),
        query(
          `SELECT * FROM transactions
           WHERE user_id = ? AND date >= ? AND date <= ?
           ORDER BY date ASC, id ASC`,
          [user.id, `${args.year}-01-01`, `${args.year}-12-31`], toTxRow,
          LARGE_QUERY_TIMEOUT_MS,
        ),
        query(
          `SELECT DISTINCT substr(date, 1, 4) AS y FROM transactions
           WHERE user_id = ? ORDER BY y DESC`,
          [user.id],
          (r) => num(r.y),
        ),
      ]);
      const catById = new Map(cats.map((c) => [c.id, c]));
      const investimentosIds = new Set(
        cats.filter((c) => isInvestimentos(c)).map((c) => c.id),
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
        readOnly,
        maskedValues: masked,
        ownerId: user.id,
        ownerName: user.name,
        ownerUsername: user.username,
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
      amountCents: amountField("Informe um valor maior que zero."),
      date: dateField,
      categoryId: z.number().int().positive(),
      description: z.string().trim().max(140).default(""),
      recurring: z.boolean().default(false),
      status: statusEnum.default("pago"),
      installments: z.number().int().min(1).max(48).default(1),
      paymentMethod: paymentMethodEnum.nullable().optional(),
      cardLabel: z.string().trim().max(60).nullable().optional(),
      caixinhaId: z.number().int().positive().nullable().optional(),
      sourceCaixinhaId: z.number().int().positive().nullable().optional(),
      sourceCaixinhaCents: z.number().int().positive().nullable().optional(),
      tripId: z.number().int().positive().nullable().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await ensureDefaults(user.id);
      // Regra automática (fase 4): descrição que casa entra na
      // categoria da regra, salvo vínculo de caixinha de
      // Investimentos informado (aí a escolha da pessoa manda).
      const ruledCategoryId = args.caixinhaId
        ? args.categoryId
        : await applyCategoryRule(user.id, args.type, args.description, args.categoryId);
      const cat = await ownCategory(user.id, ruledCategoryId);
      if (!cat || cat.type !== args.type) throw new Error("Categoria inválida para este tipo de lançamento.");
      const caixinhaId = await validateCaixinhaLink(user.id, cat, args.caixinhaId ?? null);
      const payment = normalizePayment(args.paymentMethod, args.cardLabel);
      const source = await validateSourceCaixinha(
        user.id, cat, args.type, payment.paymentMethod,
        args.sourceCaixinhaId ?? null, args.sourceCaixinhaCents ?? null,
        args.amountCents,
      );
      const sourceCaixinhaId = source.id;
      const tripId = await validateTripLink(user.id, args.tripId ?? null);
      // Vincular é usar o recurso: sem o plano, não vincula caixinha/
      // viagem nova (ler/excluir o que já existe continua livre).
      if (caixinhaId !== null || sourceCaixinhaId !== null) {
        await assertEntitlement(user, "caixinhas");
      }
      if (tripId !== null) await assertEntitlement(user, "viagem");

      const parcelado = args.installments > 1;
      const seriesId = args.recurring || parcelado
        ? `s-${crypto.randomUUID()}` : null;
      const now = Date.now();

      type NewTx = {
        amountCents: number; sourceCaixinhaCents: number | null;
        date: string; recurring: boolean;
        status: "pago" | "pendente";
        installmentCurrent: number | null; installmentTotal: number | null;
      };
      let values: NewTx[];
      if (parcelado) {
        const base = Math.floor(args.amountCents / args.installments);
        const remainder = args.amountCents - base * args.installments;
        // Valor parcial da caixinha divide entre as parcelas na
        // mesma proporção do resto de centavos.
        const cxTotal = source.cents;
        const cxBase = cxTotal === null ? null
          : Math.floor(cxTotal / args.installments);
        const cxRemainder = cxTotal === null || cxBase === null ? 0
          : cxTotal - cxBase * args.installments;
        values = Array.from({ length: args.installments }, (_, i) => ({
          amountCents: base + (i < remainder ? 1 : 0),
          sourceCaixinhaCents: cxBase === null ? null
            : cxBase + (i < cxRemainder ? 1 : 0) || null,
          date: addMonthsToDate(args.date, i),
          recurring: false,
          status: i === 0 ? args.status : ("pendente" as const),
          installmentCurrent: i + 1, installmentTotal: args.installments,
        }));
      } else {
        const occurrences = args.recurring ? 12 : 1;
        values = Array.from({ length: occurrences }, (_, i) => ({
          amountCents: args.amountCents,
          sourceCaixinhaCents: source.cents,
          date: addMonthsToDate(args.date, i),
          recurring: args.recurring,
          status: i === 0 ? args.status : ("pendente" as const),
          installmentCurrent: null, installmentTotal: null,
        }));
      }

      await assertTransactionRoom(user.id, values.length);
      // Parcelas e recorrências herdam a mesma forma de pagamento e o
      // vínculo com a caixinha (inclusive a origem do Pix); só as
      // ocorrências já pagas (a primeira) ajustam o saldo dela agora
      // — as pendentes ajustam ao baixar.
      const deltas = new Map<number, number>();
      for (const v of values) {
        addEffect(deltas, caixinhaEffectOf({
          type: args.type, amountCents: v.amountCents, status: v.status,
          caixinhaId, sourceCaixinhaId,
          sourceCaixinhaCents: v.sourceCaixinhaCents,
        }), 1);
      }
      const caixinhaPlan = await planCaixinhaDeltas(user.id, deltas, true);
      let firstId = 0;
      for (const v of values) {
        const row = await queryOne(
          `INSERT INTO transactions
             (user_id, type, amount_cents, date, category_id, description, recurring,
              series_id, status, installment_current, installment_total,
              payment_method, card_label, caixinha_id, source_caixinha_id,
              source_caixinha_cents, trip_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          [user.id, args.type, v.amountCents, v.date, ruledCategoryId, args.description,
            v.recurring ? 1 : 0, seriesId, v.status,
            v.installmentCurrent, v.installmentTotal,
            payment.paymentMethod, payment.cardLabel, caixinhaId,
            sourceCaixinhaId, v.sourceCaixinhaCents, tripId, now, now],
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
      amountCents: amountField("Informe um valor maior que zero."),
      date: dateField,
      categoryId: z.number().int().positive(),
      description: z.string().trim().max(140).default(""),
      recurring: z.boolean().default(false),
      status: statusEnum.default("pago"),
      paymentMethod: paymentMethodEnum.nullable().optional(),
      cardLabel: z.string().trim().max(60).nullable().optional(),
      caixinhaId: z.number().int().positive().nullable().optional(),
      sourceCaixinhaId: z.number().int().positive().nullable().optional(),
      sourceCaixinhaCents: z.number().int().positive().nullable().optional(),
      tripId: z.number().int().positive().nullable().optional(),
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
      // Origem do Pix: sem sourceCaixinhaId no pedido, mantém a atual
      // se continuar despesa no Pix fora de Investimentos; mudando
      // tipo/forma/categoria, desvincula e o abatimento é desfeito.
      // null explícito desvincula (dinheiro não veio da caixinha).
      const sourceEligible = payment.paymentMethod === "Pix"
        && !isInvestimentos(cat);
      const requestedSource = args.sourceCaixinhaId === undefined
        ? (sourceEligible ? tx.sourceCaixinhaId : null)
        : args.sourceCaixinhaId;
      const requestedCents = args.sourceCaixinhaCents === undefined
        ? (requestedSource !== null && requestedSource === tx.sourceCaixinhaId
          ? tx.sourceCaixinhaCents : null)
        : args.sourceCaixinhaCents;
      const source = await validateSourceCaixinha(
        user.id, cat, args.type, payment.paymentMethod, requestedSource,
        requestedCents, args.amountCents,
      );
      const sourceCaixinhaId = source.id;
      const sourceCaixinhaCents = source.cents;
      // Sem tripId no pedido mantém a viagem atual; null desvincula.
      const tripId = await validateTripLink(
        user.id, args.tripId === undefined ? tx.tripId : args.tripId,
      );
      // Vínculo NOVO é uso do recurso; manter o vínculo que já
      // existia ao editar o próprio lançamento não é barrado.
      if ((caixinhaId !== null && caixinhaId !== tx.caixinhaId)
        || (sourceCaixinhaId !== null
          && sourceCaixinhaId !== tx.sourceCaixinhaId)) {
        await assertEntitlement(user, "caixinhas");
      }
      if (tripId !== null && tripId !== tx.tripId) {
        await assertEntitlement(user, "viagem");
      }
      const deltas = new Map<number, number>();
      addEffect(deltas, caixinhaEffectOf(tx), -1);
      addEffect(deltas, caixinhaEffectOf({
        type: args.type, amountCents: args.amountCents,
        status: args.status, caixinhaId, sourceCaixinhaId,
        sourceCaixinhaCents,
      }), 1);
      const caixinhaPlan = await planCaixinhaDeltas(user.id, deltas, true);
      await exec(
        `UPDATE transactions
         SET type = ?, amount_cents = ?, date = ?, category_id = ?, description = ?,
             recurring = ?, status = ?, payment_method = ?, card_label = ?,
             caixinha_id = ?, source_caixinha_id = ?, source_caixinha_cents = ?,
             trip_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [args.type, args.amountCents, args.date, args.categoryId, args.description,
          args.recurring ? 1 : 0, args.status, payment.paymentMethod, payment.cardLabel,
          caixinhaId, sourceCaixinhaId, sourceCaixinhaCents, tripId,
          Date.now(), args.id, user.id],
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
    async (args, ctx) => {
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
      // Lixeira (fase 4): foto por 30 dias para restaurar.
      await moveTxToTrash(user.id, targets);
      await phase4Activity(user, "lancamento_excluido",
        tx.description || null, ctx);
      // "Este e os próximos" encerra a recorrência: o que sobrou da
      // série não gera ocorrências novas ao abrir o painel.
      if (args.mode === "futuros" && tx.seriesId) {
        await exec(
          "UPDATE transactions SET recurring = 0 WHERE user_id = ? AND series_id = ?",
          [user.id, tx.seriesId],
        );
      }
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
      startMonth: monthField.nullable().optional(),
      endMonth: monthField.nullable().optional(),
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
        params, toTxRow, LARGE_QUERY_TIMEOUT_MS,
      );
      // "Contém" sem acento nem maiúscula: "cartao" acha "Cartão".
      const needle = normalizeText(args.descriptionContains.trim());
      const matched = needle
        ? rows.filter((r) => normalizeText(r.description).includes(needle))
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
      await moveTxToTrash(user.id, targets);
      return { deleted: rows.length };
    },
  ),

  setBudget: defineAction(
    z.object({
      token: tokenField,
      categoryId: z.number().int().positive(),
      amountCents: amountField("Informe um valor maior que zero.").nullable(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const cat = await ownCategory(user.id, args.categoryId);
      if (!cat) throw new Error("Categoria não encontrada.");
      if (cat.type !== "despesa") throw new Error("Orçamento vale para categorias de despesa.");
      if (args.amountCents !== null) await assertEntitlement(user, "orcamentos");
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
      const totalCategories = await count(
        "SELECT count(*) AS n FROM categories WHERE user_id = ?", [user.id],
      );
      if (totalCategories >= MAX_CATEGORIES_PER_USER) {
        throw new Error(
          `Limite de ${MAX_CATEGORIES_PER_USER} categorias por conta atingido. Exclua uma categoria sem uso para criar outra.`,
        );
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
      const [templatesUsed, rulesUsed] = await Promise.all([
        count("SELECT count(*) AS n FROM tx_templates WHERE category_id = ?", [args.id]),
        count("SELECT count(*) AS n FROM category_rules WHERE category_id = ?", [args.id]),
      ]);
      if (templatesUsed > 0 || rulesUsed > 0) {
        throw new Error("Esta categoria é usada por modelos ou regras automáticas. Exclua ou troque a categoria deles antes.");
      }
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
      month: monthField,
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "exportacao");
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
            [user.id, start, end], toTxRow, LARGE_QUERY_TIMEOUT_MS,
          )
        : await query(
            `SELECT * FROM transactions WHERE user_id = ?
             ORDER BY date ASC, id ASC`,
            [user.id], toTxRow, LARGE_QUERY_TIMEOUT_MS,
          );
      return {
        rows: rows.map((r) => ({
          date: r.date, type: r.type,
          categoryName: catById.get(r.categoryId)?.name ?? "Sem categoria",
          description: r.description, amountCents: r.amountCents, recurring: r.recurring,
          status: r.status, installmentCurrent: r.installmentCurrent,
          installmentTotal: r.installmentTotal,
          paymentMethod: r.paymentMethod, cardLabel: r.cardLabel,
          tripId: r.tripId,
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
        amountCents: amountField("Valor inválido em um lançamento do arquivo."),
        paymentMethod: paymentMethodEnum.nullable().optional(),
        cardLabel: z.string().trim().max(60).nullable().optional(),
      })).min(1, "O arquivo não tem lançamentos para importar.")
        .max(5000, "O arquivo tem lançamentos demais (máximo de 5.000 por importação)."),
      // Origem opcional: "foto" cobra o recurso importar_foto em vez
      // de importar_extrato (a leitura da foto é no aparelho; aqui
      // só chegam os lançamentos já revisados).
      source: z.enum(["extrato", "foto", "arquivo"]).optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(
        user, args.source === "foto" ? "importar_foto" : "importar_extrato",
      );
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
        LARGE_QUERY_TIMEOUT_MS,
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
      const missingCategories = new Set(
        args.entries
          .map((e) => `${e.type}:${e.category.trim().toLowerCase()}`)
          .filter((k) => !catByKey.has(k)),
      );
      if (missingCategories.size > 200) {
        throw new Error("O arquivo criaria categorias demais (máximo de 200 novas por importação). Confira o arquivo.");
      }
      if (cats.length + missingCategories.size > MAX_CATEGORIES_PER_USER) {
        throw new Error(
          `A importação passaria do limite de ${MAX_CATEGORIES_PER_USER} categorias por conta. Confira o arquivo.`,
        );
      }
      // Só os novos contam para o teto: reimportar/atualizar o que
      // já existe continua liberado mesmo com a conta no limite.
      await assertTransactionRoom(user.id, toImport.length);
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

      // Regras automáticas (fase 4) valem também na importação:
      // descrição que casa entra na categoria da regra.
      const importRules = await loadCategoryRules(user.id).catch(() => []);
      const ruledCatId = (
        e: { type: "receita" | "despesa"; description: string },
        fallback: number,
      ) => {
        const hit = matchCategoryRule(importRules, e.type, e.description);
        return hit && cats.concat([...catByKey.values()])
          .some((c) => c.id === hit.categoryId && c.type === e.type)
          ? hit.categoryId : fallback;
      };

      // Atualiza os que casaram e mudaram; idênticos contam como pulados.
      let updated = 0;
      const updateStatements: { sql: string; args: (string | number | null)[] }[] = [];
      for (const { entry: e, existing } of matched) {
        const payment = normalizePayment(e.paymentMethod, e.cardLabel);
        const cat = catByKey.get(`${e.type}:${e.category.trim().toLowerCase()}`);
        const categoryId = ruledCatId(e, cat?.id ?? existing.categoryId);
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
              user.id, e.type, e.amountCents, e.date,
              ruledCatId(e, cat?.id ?? 0), e.description,
              payment.paymentMethod, payment.cardLabel, now, now,
            ] as (string | number | null)[],
          };
        }),
      ];
      // Em lotes, para não mandar uma requisição por lançamento ao Turso.
      for (let i = 0; i < statements.length; i += 200) {
        await batchExec(statements.slice(i, i + 200), LARGE_QUERY_TIMEOUT_MS);
      }

      return { imported: toImport.length, updated, skipped, categoriesCreated };
    },
  ),

  /* Conciliação de fatura/extrato CSV: lê o arquivo (ou texto colado),
     sugere categoria/forma de pagamento e marca o que já está lançado
     (mesmo tipo e valor, data a até 4 dias e descrição parecida).
     Nada é gravado aqui — importar o que falta é via importTransactions
     com as linhas escolhidas na prévia editável, o que mantém a mesma
     proteção contra duplicidade da importação JSON. Exige login. */
  parseStatement: defineAction(
    z.object({
      token: tokenField,
      text: z.string().min(1, "Cole o conteúdo do CSV ou escolha o arquivo.")
        .max(2_000_000, "Esse arquivo passa de 2 MB de texto. Divida em arquivos menores."),
      source: z.enum(["auto", "nubank-fatura", "nubank-extrato", "itau-extrato", "generico"])
        .default("auto"),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "importar_extrato");
      await ensureDefaults(user.id);
      const parsed = parseStatementCsv(args.text, args.source);

      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ?", [user.id], toCatRow,
      );
      const catById = new Map(cats.map((c) => [c.id, c]));
      const catName = (type: "receita" | "despesa", wanted: string | null): string => {
        const ofType = cats.filter((c) => c.type === type);
        if (wanted) {
          const found = ofType.find(
            (c) => normalizeText(c.name) === normalizeText(wanted),
          );
          if (found) return found.name;
        }
        const fallback = type === "despesa" ? "Outros" : "Outras rendas";
        return ofType.find((c) => c.name === fallback)?.name
          ?? ofType[0]?.name ?? fallback;
      };

      const existing = await query(
        `SELECT id, type, date, description, amount_cents, category_id,
                payment_method, card_label
           FROM transactions WHERE user_id = ? ORDER BY id`,
        [user.id],
        (r) => ({
          id: num(r.id), type: String(r.type), date: String(r.date),
          description: String(r.description ?? ""),
          amountCents: num(r.amount_cents), categoryId: num(r.category_id),
          paymentMethod: (PAYMENT_METHODS as readonly string[])
            .includes(String(r.payment_method))
            ? (r.payment_method as PaymentMethod) : null,
          cardLabel: r.card_label ? String(r.card_label) : null,
        }),
        LARGE_QUERY_TIMEOUT_MS,
      );
      // Histórico: descrição conhecida sugere categoria/forma já usadas.
      const historyByDesc = new Map<string, (typeof existing)[number]>();
      for (const e of existing) {
        const key = `${e.type}:${normalizeText(e.description)}`;
        if (e.description.trim() && !historyByDesc.has(key)) historyByDesc.set(key, e);
      }

      // Conciliação gulosa pelo melhor placar: cada lançamento existente
      // casa com no máximo uma linha do arquivo (repetições legítimas
      // iguais precisam de cópias existentes para casar todas).
      type Pair = { rowIdx: number; existingIdx: number; score: number };
      const pairs: Pair[] = [];
      const existingByTypeAmount = new Map<string, number[]>();
      existing.forEach((e, existingIdx) => {
        const k = `${e.type}:${e.amountCents}`;
        const list = existingByTypeAmount.get(k) ?? [];
        list.push(existingIdx);
        existingByTypeAmount.set(k, list);
      });
      parsed.rows.forEach((row, rowIdx) => {
        for (const existingIdx of existingByTypeAmount.get(`${row.type}:${row.amountCents}`) ?? []) {
          const e = existing[existingIdx];
          if (!e) continue;
          const dayDiff = Math.abs(diffDaysKey(row.date, e.date));
          if (dayDiff > 4) return;
          const dateScore = [50, 40, 30, 20, 10][dayDiff] ?? 0;
          const score = dateScore
            + Math.round(descriptionSimilarity(row.description, e.description) * 50);
          if (score >= 50) pairs.push({ rowIdx, existingIdx, score });
        }
      });
      pairs.sort((a, b) => b.score - a.score);
      const matchedByRow = new Map<number, { existing: (typeof existing)[number]; score: number }>();
      const usedExisting = new Set<number>();
      for (const pair of pairs) {
        if (matchedByRow.has(pair.rowIdx) || usedExisting.has(pair.existingIdx)) continue;
        const e = existing[pair.existingIdx];
        if (!e) continue;
        matchedByRow.set(pair.rowIdx, { existing: e, score: pair.score });
        usedExisting.add(pair.existingIdx);
      }

      const rows = parsed.rows.map((row, idx) => {
        const matched = matchedByRow.get(idx);
        const history = historyByDesc.get(`${row.type}:${normalizeText(row.description)}`);
        const hint = STATEMENT_CATEGORY_HINTS.find(
          (h) => h.type === row.type
            && h.words.some((w) => normalizeText(row.description).includes(w)),
        );
        const guessedPayment = guessStatementPayment(row.description, parsed.source);
        const paymentMethod = history?.paymentMethod ?? guessedPayment.paymentMethod;
        const cardLabel = history?.cardLabel ?? guessedPayment.cardLabel;
        const descNorm = normalizeText(row.description);
        // Pagamento da fatura não é receita nova: vem desmarcado na prévia.
        const suggested = !(
          descNorm.includes("pagamento recebido")
          || descNorm.includes("pagamento de fatura")
          || descNorm === "pagamento"
        );
        return {
          index: idx,
          date: row.date,
          description: row.description,
          amountCents: row.amountCents,
          type: row.type,
          category: history
            ? (catById.get(history.categoryId)?.name ?? catName(row.type, null))
            : catName(row.type, hint?.category ?? row.fileCategory),
          paymentMethod,
          cardLabel: paymentMethod && CARD_PAYMENT_METHODS.has(paymentMethod)
            ? cardLabel : null,
          status: matched ? "ja-lancado" as const : "falta" as const,
          suggested,
          matched: matched ? {
            id: matched.existing.id,
            date: matched.existing.date,
            description: matched.existing.description,
            score: matched.score,
          } : null,
        };
      });

      return {
        source: parsed.source,
        totalRows: rows.length,
        matchedCount: rows.filter((r) => r.status === "ja-lancado").length,
        missingCount: rows.filter((r) => r.status === "falta").length,
        skippedRows: parsed.skippedRows,
        rows,
      };
    },
  ),

  /* ---------- Caixinhas ----------
     Valores lançados à mão (líquido sempre; bruto opcional, porque o
     app do banco pode mostrar só o líquido — schema v33),
     com rendimento diário ESTIMADO pelo CDI desde a última atualização
     (ver projectCaixinha). Leitura segue a visualização pública: sem
     login, mostra as do painel público escolhido; criar, editar e excluir exigem
     sessão e só alcançam as caixinhas da própria conta. Os totais usam
     os valores estimados de hoje. Lançamento de Investimentos vinculado
     a uma caixinha ajusta o saldo dela (aporte soma, resgate subtrai). */

  listCaixinhas: defineAction(
    z.object({
      token: z.string().max(200).optional(),
      publicUserId: z.number().int().positive().optional(),
    }),
    async (args) => {
      const sessionUser = await userFromToken(args.token);
      const { user, readOnly, masked } =
        await resolveReadUser(sessionUser, args.publicUserId);
      const today = saoPauloDateKey(Date.now());
      /* Buscas independentes em paralelo (antes: caixinhas, depois
         CDI/IPCA no BCB, depois ritmo de aportes, depois saldo — cada
         ida ao banco/BCB esperando a anterior). */
      const [rows, cdi, ipca, paceRows, balanceRows] = await Promise.all([
        query(
          "SELECT * FROM caixinhas WHERE user_id = ? ORDER BY id ASC",
          [user.id], toCaixinhaRow,
        ),
        fetchCdi(),
        fetchIpca(),
        // Ritmo de aportes: média mensal dos aportes vinculados pagos nos
        // últimos 6 meses (despesa de Investimentos com caixinha_id).
        query(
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
        ),
        query(
          `SELECT type, COALESCE(SUM(amount_cents), 0) AS total FROM transactions
           WHERE user_id = ? AND status = 'pago' GROUP BY type`,
          [user.id],
          (r) => ({ type: String(r.type), total: num(r.total) }),
        ),
      ]);
      const paceByCaixinha = new Map(paceRows.map((r) => [r.caixinhaId, r]));
      const caixinhas = rows.map((r) => {
        const p = projectCaixinha(r, cdi, today);
        const i = monthlyCdiRate(cdi, r.cdiPercent);
        // Projeção só com rendimento (sem aportes novos): 6/12/24 meses.
        // Com bruto, projeta o bruto; só com líquido, projeta o líquido
        // com a taxa já líquida do IR estimado (22,5% sobre o ganho).
        const projBase = r.grossUnknown ? p.estimatedNetCents : p.estimatedGrossCents;
        const projRate = r.grossUnknown ? i * (1 - 0.225) : i;
        const projection = {
          months6Cents: Math.round(projBase * Math.pow(1 + projRate, 6)),
          months12Cents: Math.round(projBase * Math.pow(1 + projRate, 12)),
          months24Cents: Math.round(projBase * Math.pow(1 + projRate, 24)),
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
          // grossKnown=false: só o líquido foi informado; grossCents é
          // só a base interna (= líquido) e não deve ser exibido.
          grossCents: r.grossCents, grossKnown: !r.grossUnknown,
          netCents: r.netCents,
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
          // Rendimento real: líquido anual estimado vs. IPCA 12 meses.
          realYield: realYieldOf(p.estimatedNetCents, cdi, r.cdiPercent, ipca),
        };
      });
      const grossCents = caixinhas.reduce((s, c) => s + c.estimatedGrossCents, 0);
      const netCents = caixinhas.reduce((s, c) => s + c.estimatedNetCents, 0);
      const informedGrossCents = rows.reduce((s, r) => s + r.grossCents, 0);
      const informedNetCents = rows.reduce((s, r) => s + r.netCents, 0);
      const panelBalanceCents =
        (balanceRows.find((r) => r.type === "receita")?.total ?? 0) -
        (balanceRows.find((r) => r.type === "despesa")?.total ?? 0);
      return {
        readOnly,
        maskedValues: masked,
        ownerId: user.id,
        ownerName: user.name,
        ownerUsername: user.username,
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
        // IPCA acumulado de 12 meses (BCB SGS 433) usado no rendimento real.
        ipca: {
          rate12mPercent: ipca.rate12m * 100,
          sourceMonth: ipca.sourceMonth,
          months: ipca.months,
          fallback: ipca.fallback,
        },
        // Rendimento real do conjunto: soma dos ganhos das caixinhas com
        // % do CDI; as taxas saem do total líquido dessas caixinhas.
        realYieldTotals: (() => {
          const withYield = caixinhas.filter((c) => c.realYield !== null);
          if (withYield.length === 0) return null;
          const baseNet = withYield.reduce((sum, c) => sum + c.estimatedNetCents, 0);
          const nominalGain12Cents = withYield.reduce(
            (sum, c) => sum + (c.realYield?.nominalGain12Cents ?? 0), 0);
          const realGain12Cents = withYield.reduce(
            (sum, c) => sum + (c.realYield?.realGain12Cents ?? 0), 0);
          return {
            baseNetCents: baseNet,
            nominalNetPercent: baseNet > 0 ? (nominalGain12Cents / baseNet) * 100 : 0,
            realPercent: baseNet > 0 ? (realGain12Cents / baseNet) * 100 : 0,
            nominalGain12Cents,
            realGain12Cents,
            inflationErosion12Cents: nominalGain12Cents - realGain12Cents,
          };
        })(),
        // Projeção do total só com rendimento (sem aportes novos).
        // baseCents é a soma das bases projetadas (bruto estimado de
        // quem tem bruto + líquido estimado de quem só tem líquido),
        // para a tela mostrar o ganho projetado sem misturar bases.
        projectionTotals: {
          baseCents: caixinhas.reduce((sum, c) => sum
            + (c.grossKnown ? c.estimatedGrossCents : c.estimatedNetCents), 0),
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
      limitCents: amountField("Informe um limite maior que zero.")
        .nullable().optional(),
      pendingPreviousCents: z.number().int()
        .min(0, "Parcelas pendentes não podem ser negativas.")
        .max(MAX_CENTS, "Valor alto demais. Confira o valor informado.").default(0),
      closingDayNextInvoice: z.boolean().default(false),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "faturas");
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
      limitCents: amountField("Informe um limite maior que zero.")
        .nullable().optional(),
      pendingPreviousCents: z.number().int()
        .min(0, "Parcelas pendentes não podem ser negativas.")
        .max(MAX_CENTS, "Valor alto demais. Confira o valor informado.").default(0),
      closingDayNextInvoice: z.boolean().default(false),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "faturas");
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
      await exec(
        "DELETE FROM card_invoice_payments WHERE card_id = ? AND user_id = ?",
        [args.id, user.id],
      );
      const rows = await query(
        "DELETE FROM cards WHERE id = ? AND user_id = ? RETURNING id",
        [args.id, user.id],
        (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Cartão não encontrado.");
      return { deleted: rows.length };
    },
  ),

  /* Pagar a fatura a pagar do cartão: registra valor, data e conta
     de origem, zera o ciclo (a próxima fatura assume no dashboard)
     e marca as compras do ciclo ainda pendentes como pagas quando o
     pagamento quita o ciclo. NÃO cria lançamento novo — as compras
     já são despesa desde a data da compra, então o gasto não duplica
     nem o saldo muda. Pagamento parcial é aceito e soma no ciclo.
     O servidor recalcula qual é a fatura a pagar (não confia no
     cliente) e recusa valor acima do restante. */
  payCardInvoice: defineAction(
    z.object({
      token: tokenField,
      cardId: z.number().int().positive(),
      amountCents: amountField("Informe o valor pago, maior que zero."),
      paidDate: dateField,
      sourceMethod: paymentMethodEnum.nullable().optional(),
      sourceLabel: z.string().trim().max(60).nullable().optional(),
      /** Caixinha de onde saiu o dinheiro; null = não foi da caixinha. */
      caixinhaId: z.number().int().positive().nullable().optional(),
      /** Quanto saiu dela; null/ausente = valor inteiro. */
      caixinhaCents: z.number().int().positive().nullable().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "faturas");
      const todayKey = saoPauloDateKey(Date.now());
      if (args.paidDate > todayKey) {
        throw new Error("A data do pagamento não pode ser no futuro.");
      }
      const cards = await ownCards(user.id);
      const card = cards.find((c) => c.id === args.cardId);
      if (!card) throw new Error("Cartão não encontrado.");
      const cycle = cardCycle(
        card.closingDay, card.dueDay, todayKey, card.closingDayNextInvoice,
      );
      const [creditRows, payments] = await Promise.all([
        query(
          `SELECT id, date, amount_cents, card_label, status
           FROM transactions
           WHERE user_id = ? AND type = 'despesa'
             AND payment_method = 'Cartão de Crédito'
             AND date >= ? AND date <= ?`,
          [user.id, cycle.prevCycleStart, cycle.nextCycleEnd],
          (r) => ({
            id: num(r.id), date: String(r.date),
            amountCents: num(r.amount_cents),
            cardLabel: r.card_label ? String(r.card_label) : null,
            status: String(r.status),
          }),
        ),
        ownCardPayments(user.id),
      ]);
      const mine = creditRows.filter(
        (r) => attributeCardId(cards, r.cardLabel) === card.id,
      );
      const totalOf = (start: string, end: string): [number, number] => {
        const rows = mine.filter((r) => r.date >= start && r.date <= end);
        return [rows.reduce((sum, r) => sum + r.amountCents, 0), rows.length];
      };
      const inv = invoiceCycles(card, cycle, {
        prev: totalOf(cycle.prevCycleStart, cycle.prevCycleEnd),
        current: totalOf(cycle.cycleStart, cycle.cycleEnd),
        next: totalOf(cycle.nextCycleStart, cycle.nextCycleEnd),
      }, payments);
      const { payable } = inv;
      if (inv.approxPayableCents <= 0) {
        throw new Error("Esta fatura já está zerada — nada a pagar.");
      }
      if (args.amountCents > inv.approxPayableCents) {
        throw new Error(
          "O valor passa do restante desta fatura. Confira o valor informado.",
        );
      }
      // Origem em caixinha: abate o saldo dela (composição do
      // patrimônio), sem lançamento novo e sem mexer no saldo total
      // — as compras já são despesa desde a data da compra.
      const caixinhaId = args.caixinhaId ?? null;
      const caixinhaCents = args.caixinhaCents ?? null;
      if (caixinhaId === null && caixinhaCents !== null) {
        throw new Error("Escolha a caixinha para informar quanto saiu dela.");
      }
      if (caixinhaCents !== null && caixinhaCents > args.amountCents) {
        throw new Error(
          "Quanto saiu da caixinha precisa ser no máximo o valor pago da fatura.",
        );
      }
      let caixinhaName: string | null = null;
      let caixinhaPlan: CaixinhaBalancePlan = [];
      if (caixinhaId !== null) {
        await assertEntitlement(user, "caixinhas");
        const cx = await ownCaixinha(user.id, caixinhaId);
        if (!cx) throw new Error("Caixinha não encontrada.");
        caixinhaName = cx.name;
        caixinhaPlan = await planCaixinhaDeltas(
          user.id,
          new Map([[caixinhaId, -(caixinhaCents ?? args.amountCents)]]),
          true,
        );
      }
      const now = Date.now();
      const sourceLabel = args.sourceLabel?.trim() ? args.sourceLabel.trim() : null;
      // O pagamento cobre primeiro as compras do ciclo; o que passar
      // disso abate as parcelas anteriores informadas à mão, que
      // então deixam de somar na próxima fatura.
      const pendingCovered = Math.min(
        card.pendingPreviousCents,
        Math.max(0, args.amountCents - payable.remainingCents),
      );
      const cycleSettled = args.amountCents >= payable.remainingCents;
      const markedPaidIds = cycleSettled
        ? mine
            .filter((r) => r.status === "pendente"
              && r.date >= payable.cycleStart && r.date <= payable.cycleEnd)
            .map((r) => r.id)
        : [];
      const writes: { sql: string; args: (string | number | null)[] }[] = [{
        sql: `INSERT INTO card_invoice_payments
                (user_id, card_id, cycle_start, cycle_end, due_date,
                 amount_cents, paid_date, source_method, source_label,
                 caixinha_id, caixinha_cents, pending_covered_cents,
                 marked_paid_ids, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [user.id, card.id, payable.cycleStart, payable.cycleEnd,
          payable.dueDate, args.amountCents, args.paidDate,
          args.sourceMethod ?? null, sourceLabel,
          caixinhaId, caixinhaCents, pendingCovered,
          markedPaidIds.length ? JSON.stringify(markedPaidIds) : null, now],
      }];
      // Abatimento da caixinha no mesmo lote: ou grava tudo, ou nada.
      for (const item of caixinhaPlan) {
        writes.push({
          sql: `UPDATE caixinhas
                SET gross_cents = ?, net_cents = ?, updated_at = ?
                WHERE id = ? AND user_id = ?`,
          args: [item.grossCents, item.netCents, now, item.id, user.id],
        });
      }
      if (pendingCovered > 0) {
        writes.push({
          sql: `UPDATE cards
                SET pending_previous_cents = pending_previous_cents - ?,
                    updated_at = ?
                WHERE id = ? AND user_id = ?`,
          args: [pendingCovered, now, card.id, user.id],
        });
      }
      // Quitado o ciclo, as compras dele ainda pendentes viram pagas
      // (é a baixa da fatura; nenhum lançamento novo é criado).
      const markedPaid = markedPaidIds.length;
      if (markedPaidIds.length > 0) {
        writes.push({
          sql: `UPDATE transactions SET status = 'pago', updated_at = ?
                WHERE user_id = ? AND id IN (${markedPaidIds.map(() => "?").join(", ")})`,
          args: [now, user.id, ...markedPaidIds],
        });
      }
      await batchExec(writes);
      return {
        ok: true,
        cardName: card.name,
        cycleStart: payable.cycleStart,
        cycleEnd: payable.cycleEnd,
        dueDate: payable.dueDate,
        paidCents: args.amountCents,
        remainingCents: inv.approxPayableCents - args.amountCents,
        settled: args.amountCents >= inv.approxPayableCents,
        markedPaid,
        caixinhaId, caixinhaCents, caixinhaName,
      };
    },
  ),

  /* Desfazer o último pagamento de fatura do cartão: apaga o
     registro (a fatura volta a ficar a pagar), devolve o valor à
     caixinha de origem, restaura as parcelas anteriores abatidas e
     volta para pendente as compras que este pagamento baixou.
     Só o último pagamento do cartão pode ser desfeito — desfazer um
     antigo com outro depois embaralharia o ciclo. Desfazer nunca é
     barrado por plano. Pagamentos anteriores à v29 não guardaram
     parcelas/compras baixadas: desfazer só apaga o registro (e
     devolve à caixinha se houver origem registrada). */
  undoCardInvoicePayment: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const payments = await ownCardPayments(user.id);
      const payment = payments.find((p) => p.id === args.id);
      if (!payment) throw new Error("Pagamento de fatura não encontrado.");
      const latest = payments.find((p) => p.cardId === payment.cardId);
      if (!latest || latest.id !== payment.id) {
        throw new Error(
          "Só dá para desfazer o último pagamento deste cartão. " +
          "Desfaça o mais recente primeiro.",
        );
      }
      const now = Date.now();
      const writes: { sql: string; args: (string | number | null)[] }[] = [{
        sql: "DELETE FROM card_invoice_payments WHERE id = ? AND user_id = ?",
        args: [payment.id, user.id],
      }];
      if (payment.pendingCoveredCents > 0) {
        writes.push({
          sql: `UPDATE cards
                SET pending_previous_cents = pending_previous_cents + ?,
                    updated_at = ?
                WHERE id = ? AND user_id = ?`,
          args: [payment.pendingCoveredCents, now, payment.cardId, user.id],
        });
      }
      let caixinhaName: string | null = null;
      if (payment.caixinhaId !== null) {
        const cx = await ownCaixinha(user.id, payment.caixinhaId);
        if (cx) {
          caixinhaName = cx.name;
          const plan = await planCaixinhaDeltas(
            user.id,
            new Map([[cx.id, payment.caixinhaCents ?? payment.amountCents]]),
            false,
          );
          for (const item of plan) {
            writes.push({
              sql: `UPDATE caixinhas
                    SET gross_cents = ?, net_cents = ?, updated_at = ?
                    WHERE id = ? AND user_id = ?`,
              args: [item.grossCents, item.netCents, now, item.id, user.id],
            });
          }
        }
      }
      if (payment.markedPaidIds.length > 0) {
        writes.push({
          sql: `UPDATE transactions SET status = 'pendente', updated_at = ?
                WHERE user_id = ? AND status = 'pago'
                  AND id IN (${payment.markedPaidIds.map(() => "?").join(", ")})`,
          args: [now, user.id, ...payment.markedPaidIds],
        });
      }
      await batchExec(writes);
      return {
        ok: true,
        amountCents: payment.caixinhaCents ?? payment.amountCents,
        caixinhaId: payment.caixinhaId, caixinhaName,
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
      // Bruto opcional: null/ausente = só o líquido foi informado.
      grossCents: z.number().int().min(0, "Informe o valor bruto (pode ser zero) ou deixe vazio.").max(MAX_CENTS, "Valor alto demais. Confira o valor informado.").nullable().optional(),
      netCents: z.number().int().min(0, "Informe o valor líquido (pode ser zero).").max(MAX_CENTS, "Valor alto demais. Confira o valor informado."),
      goalCents: z.number({ error: "Informe um valor de objetivo válido, por exemplo 50.000,00." })
        .int("Informe um valor de objetivo válido, por exemplo 50.000,00.")
        .positive("Informe um valor de objetivo maior que zero.").max(MAX_CENTS, "Valor alto demais. Confira o valor informado.")
        .nullable().optional(),
      maturityDate: maturityField,
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "caixinhas");
      if (args.grossCents != null && args.netCents > args.grossCents) {
        throw new Error(
          "O valor líquido não pode ser maior que o bruto. Se o app só mostra o líquido, deixe o bruto vazio.",
        );
      }
      if (args.maturityDate && args.maturityDate.length === 10
        && args.maturityDate < saoPauloDateKey(Date.now())) {
        throw new Error(
          "A data de vencimento já passou. Confira a data ou deixe o campo vazio.",
        );
      }
      const now = Date.now();
      const inserted = await queryOne(
        `INSERT INTO caixinhas
           (user_id, name, kind, cdi_percent, gross_cents, gross_unknown,
            net_cents, goal_cents, maturity_month, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [user.id, args.name.trim(), args.kind, args.cdiPercent ?? null,
          // Sem bruto: guarda o líquido como base interna + a marca.
          args.grossCents ?? args.netCents, args.grossCents == null ? 1 : 0,
          args.netCents, args.goalCents ?? null,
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
      // Bruto opcional: null/ausente = só o líquido foi informado.
      grossCents: z.number().int().min(0, "Informe o valor bruto (pode ser zero) ou deixe vazio.").max(MAX_CENTS, "Valor alto demais. Confira o valor informado.").nullable().optional(),
      netCents: z.number().int().min(0, "Informe o valor líquido (pode ser zero).").max(MAX_CENTS, "Valor alto demais. Confira o valor informado."),
      goalCents: z.number({ error: "Informe um valor de objetivo válido, por exemplo 50.000,00." })
        .int("Informe um valor de objetivo válido, por exemplo 50.000,00.")
        .positive("Informe um valor de objetivo maior que zero.").max(MAX_CENTS, "Valor alto demais. Confira o valor informado.")
        .nullable().optional(),
      maturityDate: maturityField,
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "caixinhas");
      if (args.grossCents != null && args.netCents > args.grossCents) {
        throw new Error(
          "O valor líquido não pode ser maior que o bruto. Se o app só mostra o líquido, deixe o bruto vazio.",
        );
      }
      const existingRow = await queryOne(
        `SELECT maturity_month, gross_cents, gross_unknown, net_cents,
                updated_at FROM caixinhas WHERE id = ? AND user_id = ?`,
        [args.id, user.id],
        (r) => ({
          maturity: r.maturity_month ? String(r.maturity_month) : null,
          grossCents: num(r.gross_cents),
          grossUnknown: num(r.gross_unknown) === 1,
          netCents: num(r.net_cents),
          updatedAt: num(r.updated_at),
        }),
      );
      const existingCaixinha = existingRow?.maturity ?? null;
      if (existingCaixinha === null && !(await queryOne(
        "SELECT id FROM caixinhas WHERE id = ? AND user_id = ?",
        [args.id, user.id], (r) => num(r.id),
      ))) {
        throw new Error("Caixinha não encontrada.");
      }
      // Vencimento passado só barra se for data NOVA: caixinha que já
      // venceu continua editável nos outros campos.
      if (args.maturityDate && args.maturityDate.length === 10
        && args.maturityDate < saoPauloDateKey(Date.now())
        && args.maturityDate !== existingCaixinha) {
        throw new Error(
          "A data de vencimento já passou. Confira a data ou deixe o campo vazio.",
        );
      }
      const rows = await query(
        `UPDATE caixinhas
         SET name = ?, kind = ?, cdi_percent = ?, gross_cents = ?,
             gross_unknown = ?, net_cents = ?, goal_cents = ?,
             maturity_month = ?, updated_at = ?
         WHERE id = ? AND user_id = ? RETURNING id`,
        [args.name.trim(), args.kind, args.cdiPercent ?? null,
          args.grossCents ?? args.netCents, args.grossCents == null ? 1 : 0,
          args.netCents, args.goalCents ?? null,
          args.maturityDate ?? null,
          // Editar nome/meta/tipo sem mudar os valores NÃO recalibra
          // a base: updated_at é o início da estimativa de rendimento.
          existingRow
            && existingRow.netCents === args.netCents
            && existingRow.grossUnknown === (args.grossCents == null)
            && existingRow.grossCents === (args.grossCents ?? args.netCents)
            ? existingRow.updatedAt
            : Date.now(),
          args.id, user.id],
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
      await exec(
        "UPDATE transactions SET source_caixinha_id = NULL, source_caixinha_cents = NULL WHERE source_caixinha_id = ? AND user_id = ?",
        [args.id, user.id],
      );
      // Pagamento de fatura já registrado fica; só perde a origem
      // (desfazer depois não tem caixinha para devolver).
      await exec(
        "UPDATE card_invoice_payments SET caixinha_id = NULL, caixinha_cents = NULL WHERE caixinha_id = ? AND user_id = ?",
        [args.id, user.id],
      );
      return { deleted: rows.length };
    },
  ),

  /* ---------- Notificações (sino) e comunicado do admin ---------- */

  notificationsList: defineAction(
    z.object({ token: tokenField, unreadOnly: z.boolean().optional() }),
    async (args) => {
      const user = await requireUser(args.token);
      const [rows, unreadCount] = await Promise.all([
        query(
          `SELECT * FROM notifications WHERE user_id = ?
             ${args.unreadOnly ? "AND read_at IS NULL" : ""}
           ORDER BY created_at DESC, id DESC LIMIT 100`,
          [user.id], notificationOut,
        ),
        count(
          "SELECT count(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL",
          [user.id],
        ),
      ]);
      return { notifications: rows, unreadCount };
    },
  ),

  notificationRead: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      await exec(
        `UPDATE notifications SET read_at = coalesce(read_at, ?)
         WHERE id = ? AND user_id = ?`,
        [Date.now(), args.id, user.id],
      );
      const unreadCount = await count(
        "SELECT count(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL",
        [user.id],
      );
      return { ok: true, unreadCount };
    },
  ),

  notificationsReadAll: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const res = await exec(
        "UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL",
        [Date.now(), user.id],
      );
      return { ok: true, updated: Number(res.rowsAffected ?? 0), unreadCount: 0 };
    },
  ),

  notificationDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const res = await exec(
        "DELETE FROM notifications WHERE id = ? AND user_id = ?",
        [args.id, user.id],
      );
      const unreadCount = await count(
        "SELECT count(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL",
        [user.id],
      );
      return { ok: true, deleted: Number(res.rowsAffected ?? 0), unreadCount };
    },
  ),

  notificationsDeleteAll: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const res = await exec(
        "DELETE FROM notifications WHERE user_id = ?", [user.id],
      );
      return { ok: true, deleted: Number(res.rowsAffected ?? 0), unreadCount: 0 };
    },
  ),

  /* Comunicado do admin para todos (inclusive ele), respeitando quem
     desligou "comunicados" nas preferências. */
  adminBroadcast: defineAction(
    z.object({
      token: tokenField,
      title: z.string().trim().min(3, "Informe o título do comunicado.").max(120),
      message: z.string().trim().min(1, "Escreva a mensagem do comunicado.").max(1000),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const sent = await notifyEveryoneExcept(admin.id, "broadcast", {
        type: "broadcast", title: args.title, message: args.message,
        linkKind: null, linkId: null, pref: "broadcast",
      });
      await logAudit(admin, "comunicado_enviado",
        `${args.title} (${sent} destinatário(s))`, ctx);
      return { ok: true, sent };
    },
  ),

  /* ---------- Notícias ---------- */

  newsList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireUser(args.token);
      const rows = await query(
        `SELECT n.*, u.name AS author_name FROM news n
         LEFT JOIN users u ON u.id = n.author_id
         WHERE n.published = 1 AND n.suspended = 0
         ORDER BY n.featured DESC, n.created_at DESC, n.id DESC LIMIT 100`,
        [], newsOut,
      );
      return { news: rows };
    },
  ),

  newsRead: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `SELECT * FROM news
         WHERE id = ? AND ((published = 1 AND suspended = 0) OR ? = 'admin')`,
        [args.id, user.role], newsOut,
      );
      const item = rows[0];
      if (!item) throw new Error("Notícia não encontrada.");
      item.views = await trackEngagement("news", item.id, user.id, "view");
      if (item.authorId) {
        const author = await queryOne(
          "SELECT name FROM users WHERE id = ?", [item.authorId],
          (r) => String(r.name),
        );
        item.authorName = author;
      }
      return { item };
    },
  ),

  adminNewsList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireAdmin(args.token);
      const rows = await query(
        `SELECT n.*, u.name AS author_name FROM news n
         LEFT JOIN users u ON u.id = n.author_id
         ORDER BY n.featured DESC, n.created_at DESC, n.id DESC LIMIT 200`,
        [], newsOut,
      );
      return { news: rows };
    },
  ),

  adminNewsSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      title: z.string().trim().min(3, "Informe o título da notícia.").max(160),
      summary: z.string().trim().max(300).optional(),
      body: z.string().trim().min(1, "Escreva o texto da notícia.").max(60000),
      category: z.string().trim().max(60).optional(),
      imageUrl: z.string().trim().max(500).nullable().optional(),
      published: z.boolean().default(false),
      featured: z.boolean().default(false),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const rawImage = (args.imageUrl ?? "").trim();
      const externalImage = MEDIA_PATH_RE.test(rawImage)
        || rawImage in LEGACY_BUILTIN_PATHS
        ? rawImage : cleanUrl(args.imageUrl, "Imagem da notícia");
      // Cópia interna: membro nunca carrega imagem de site externo.
      const localized = await localizeImage(externalImage);
      const imageUrl = localized.imageUrl;
      const bodyLocalized = await localizeBodyImages(sanitizeRichHtml(args.body));
      const body = bodyLocalized.html;
      const imageWarning = [localized.warning, bodyLocalized.warning]
        .filter(Boolean).join(" ") || null;
      if (!richTextPlain(body)) {
        throw new Error("Escreva o texto da notícia.");
      }
      const summary = args.summary?.trim() ?? "";
      const category = args.category?.trim() || "geral";
      const now = Date.now();
      let id: number;
      let wasPublished = false;
      let isSuspended = false;
      if (args.id) {
        const existing = await queryOne(
          "SELECT published, suspended FROM news WHERE id = ?", [args.id],
          (r) => ({ published: bool(r.published), suspended: bool(r.suspended) }),
        );
        if (existing === null) throw new Error("Notícia não encontrada.");
        // Suspenso continua suspenso ao editar; só o menu Suspender/
        // Reativar muda isso. "Publicado" para fins de aviso é o que
        // o membro realmente via (publicado e não suspenso).
        isSuspended = existing.suspended;
        wasPublished = existing.published && !existing.suspended;
        await exec(
          `UPDATE news SET title = ?, summary = ?, body = ?, category = ?,
                  image_url = ?, published = ?, featured = ?, updated_at = ?
           WHERE id = ?`,
          [args.title, summary, body, category, imageUrl,
           args.published ? 1 : 0, args.featured ? 1 : 0, now, args.id],
        );
        id = args.id;
      } else {
        const created = await queryOne(
          `INSERT INTO news
             (title, summary, body, category, image_url, published,
              featured, views, author_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?) RETURNING id`,
          [args.title, summary, body, category, imageUrl,
           args.published ? 1 : 0, args.featured ? 1 : 0, admin.id, now, now],
          (r) => num(r.id),
        );
        if (!created) throw new Error("Não foi possível salvar a notícia.");
        id = created;
      }
      // Publicar (criar já publicada ou sair do rascunho) avisa quem
      // aceita notícias; editar uma já publicada não avisa de novo.
      let notified = 0;
      if (args.published && !isSuspended && !wasPublished) {
        notified = await notifyEveryoneExcept(admin.id, "news", {
          type: "news", title: "Nova notícia",
          message: summary || args.title,
          linkKind: "news", linkId: id, pref: "news",
        });
      }
      await logAudit(admin, args.id ? "noticia_editada" : "noticia_criada",
        `${args.title}${isSuspended ? " (suspensa)" : args.published ? " (publicada)" : " (rascunho)"}`, ctx);
      await collectOrphanMedia();
      return { ok: true, id, notified, imageWarning };
    },
  ),

  adminNewsDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await exec(
        "DELETE FROM content_engagement WHERE kind = 'news' AND item_id = ?",
        [args.id],
      );
      const rows = await query(
        "DELETE FROM news WHERE id = ? RETURNING title", [args.id],
        (r) => String(r.title),
      );
      if (rows.length === 0) throw new Error("Notícia não encontrada.");
      await logAudit(admin, "noticia_excluida", rows[0] ?? null, ctx);
      await collectOrphanMedia();
      return { ok: true };
    },
  ),

  /* Suspender/reativar aviso sem excluir: suspenso some da lista e
     da leitura dos membros (admin continua vendo na lista do admin),
     mantendo publicado/destaque para voltar como estava. */
  adminNewsSetSuspended: defineAction(
    z.object({
      token: tokenField, id: z.number().int().positive(),
      suspended: z.boolean(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const rows = await query(
        `UPDATE news SET suspended = ?, updated_at = ?
         WHERE id = ? RETURNING title`,
        [args.suspended ? 1 : 0, Date.now(), args.id],
        (r) => String(r.title),
      );
      if (rows.length === 0) throw new Error("Notícia não encontrada.");
      await logAudit(admin,
        args.suspended ? "noticia_suspensa" : "noticia_reativada",
        rows[0] ?? null, ctx);
      return { ok: true, suspended: args.suspended };
    },
  ),

  /* ---------- Banners ---------- */

  bannersList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireUser(args.token);
      const rows = await query(
        `SELECT * FROM banners
         WHERE active = 1 AND suspended = 0
           AND (ends_on IS NULL OR ends_on >= ?)
         ORDER BY sort ASC, id ASC LIMIT 50`,
        [saoPauloDateKey(Date.now())], bannerOut,
      );
      return { banners: rows };
    },
  ),

  bannerTrack: defineAction(
    z.object({
      token: tokenField, id: z.number().int().positive(),
      kind: z.enum(["view", "click"]),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `SELECT id FROM banners
         WHERE id = ? AND active = 1 AND suspended = 0
           AND (ends_on IS NULL OR ends_on >= ?)`,
        [args.id, saoPauloDateKey(Date.now())], (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Banner não encontrado.");
      const total = await trackEngagement("banner", args.id, user.id, args.kind);
      return { ok: true, total };
    },
  ),

  adminBannersList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireAdmin(args.token);
      const rows = await query(
        "SELECT * FROM banners ORDER BY sort ASC, id ASC LIMIT 200",
        [], bannerOut,
      );
      return { banners: rows };
    },
  ),

  adminBannerSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      title: z.string().trim().min(2, "Informe o título do banner.").max(120),
      description: z.string().trim().max(300).optional(),
      imageUrl: z.string().trim().max(500).nullable().optional(),
      linkUrl: z.string().trim().max(500).nullable().optional(),
      active: z.boolean().default(true),
      sort: z.number().int().min(0).max(9999).optional(),
      endsOn: dateField.nullable().optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const rawImage = (args.imageUrl ?? "").trim();
      const externalImage = MEDIA_PATH_RE.test(rawImage)
        || rawImage in LEGACY_BUILTIN_PATHS
        ? rawImage : cleanUrl(args.imageUrl, "Imagem do banner");
      const localized = await localizeImage(externalImage);
      const imageUrl = localized.imageUrl;
      const imageWarning = localized.warning;
      const linkUrl = cleanUrl(args.linkUrl, "Link do banner", true);
      const description = args.description?.trim() ?? "";
      const now = Date.now();
      if (args.id) {
        const rows = await query(
          `UPDATE banners SET title = ?, description = ?, image_url = ?,
                  link_url = ?, active = ?, sort = coalesce(?, sort),
                  ends_on = ?, updated_at = ?
           WHERE id = ? RETURNING id`,
          [args.title, description, imageUrl, linkUrl,
           args.active ? 1 : 0, args.sort ?? null,
           args.endsOn ?? null, now, args.id],
          (r) => num(r.id),
        );
        if (rows.length === 0) throw new Error("Banner não encontrado.");
        await logAudit(admin, "banner_editado", args.title, ctx);
        await collectOrphanMedia();
        return { ok: true, id: args.id, imageWarning };
      }
      const sort = args.sort
        ?? await count("SELECT count(*) AS n FROM banners");
      const created = await queryOne(
        `INSERT INTO banners
           (title, description, image_url, link_url, active, sort,
            views, clicks, ends_on, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?) RETURNING id`,
        [args.title, description, imageUrl, linkUrl,
         args.active ? 1 : 0, sort, args.endsOn ?? null, now, now],
        (r) => num(r.id),
      );
      if (!created) throw new Error("Não foi possível salvar o banner.");
      await logAudit(admin, "banner_criado", args.title, ctx);
      await collectOrphanMedia();
      return { ok: true, id: created, imageWarning };
    },
  ),

  adminBannerDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      await exec(
        "DELETE FROM content_engagement WHERE kind = 'banner' AND item_id = ?",
        [args.id],
      );
      const rows = await query(
        "DELETE FROM banners WHERE id = ? RETURNING title", [args.id],
        (r) => String(r.title),
      );
      if (rows.length === 0) throw new Error("Banner não encontrado.");
      await logAudit(admin, "banner_excluido", rows[0] ?? null, ctx);
      await collectOrphanMedia();
      return { ok: true };
    },
  ),

  /* Suspender/reativar banner sem excluir: suspenso sai da faixa do
     painel e não conta view/clique, mantendo ativo/ordem. */
  adminBannerSetSuspended: defineAction(
    z.object({
      token: tokenField, id: z.number().int().positive(),
      suspended: z.boolean(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const rows = await query(
        `UPDATE banners SET suspended = ?, updated_at = ?
         WHERE id = ? RETURNING title`,
        [args.suspended ? 1 : 0, Date.now(), args.id],
        (r) => String(r.title),
      );
      if (rows.length === 0) throw new Error("Banner não encontrado.");
      await logAudit(admin,
        args.suspended ? "banner_suspenso" : "banner_reativado",
        rows[0] ?? null, ctx);
      return { ok: true, suspended: args.suspended };
    },
  ),

  /* Migração em lote: imagens externas antigas (avisos, banners e
     corpo dos avisos) viram cópias internas. Idempotente — rodar de
     novo só pega o que ainda estiver externo. */
  /* Copia uma imagem externa agora (prévia do admin já usa a cópia
     interna; ao salvar, o caminho interno é mantido). */
  adminCopyImage: defineAction(
    z.object({ token: tokenField, url: z.string().trim().min(1).max(500) }),
    async (args) => {
      await requireAdmin(args.token);
      const raw = args.url.trim();
      const external = MEDIA_PATH_RE.test(raw)
        ? raw : cleanUrl(raw, "Imagem");
      const loc = await localizeImage(external);
      await collectOrphanMedia();
      return { ok: true, imageUrl: loc.imageUrl, imageWarning: loc.warning };
    },
  ),

  adminLocalizeImages: defineAction(
    z.object({ token: tokenField }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      let copied = 0; let failed = 0;
      const newsRows = await query(
        "SELECT id, image_url, body FROM news ORDER BY id LIMIT 500", [],
        (r) => ({ id: num(r.id), imageUrl: r.image_url ? String(r.image_url) : null, body: String(r.body) }),
      );
      for (const n of newsRows) {
        let changed = false;
        let imageUrl = n.imageUrl;
        if (imageUrl && !MEDIA_PATH_RE.test(imageUrl)) {
          const loc = await localizeImage(imageUrl);
          if (loc.imageUrl) { imageUrl = loc.imageUrl; copied++; }
          else { imageUrl = null; failed++; }
          changed = true;
        }
        const bodyLoc = await localizeBodyImages(n.body);
        if (bodyLoc.html !== n.body) changed = true;
        if (bodyLoc.warning) failed++;
        if (changed) {
          await exec(
            "UPDATE news SET image_url = ?, body = ?, updated_at = ? WHERE id = ?",
            [imageUrl, bodyLoc.html, Date.now(), n.id],
          );
        }
      }
      const bannerRows = await query(
        "SELECT id, image_url FROM banners ORDER BY id LIMIT 500", [],
        (r) => ({ id: num(r.id), imageUrl: r.image_url ? String(r.image_url) : null }),
      );
      for (const b of bannerRows) {
        if (!b.imageUrl || MEDIA_PATH_RE.test(b.imageUrl)) continue;
        const loc = await localizeImage(b.imageUrl);
        if (loc.imageUrl) copied++; else failed++;
        await exec(
          "UPDATE banners SET image_url = ?, updated_at = ? WHERE id = ?",
          [loc.imageUrl, Date.now(), b.id],
        );
      }
      // Aproveita a manutenção manual para forçar o GC de órfãs
      // (sem esperar o intervalo oportunista de 1 hora).
      const gc = await collectOrphanMedia(true);
      await logAudit(admin, "imagens_copiadas",
        `${copied} copiada(s), ${failed} falha(s), `
        + `${gc.removed} imagem(ns) órfã(s) removida(s)`, ctx);
      return {
        ok: true, copied, failed,
        mediaRemoved: gc.removed, mediaBytesRemoved: gc.bytesRemoved,
      };
    },
  ),

  /* ---------- Biblioteca de imagens ---------- */

  /* Lista organizada: itens da biblioteca + cópias internas já em uso
     (para reaproveitar), com uso atual contado — as artes banner/
     aviso já estão semeadas no banco. Ordenação/filtro/busca são
     da tela. */
  adminMediaList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      await requireAdmin(args.token);
      const rows = await query(
        `SELECT m.sha256, m.access_token, m.content_type, m.byte_size, m.source_url,
                m.created_at, m.name, m.purpose, m.in_library, m.added_at,
                (SELECT count(*) FROM news n
                  WHERE n.image_url = '/api/media?t=' || m.access_token
                     OR instr(n.body, m.access_token) > 0) AS used_news,
                (SELECT count(*) FROM banners b
                  WHERE b.image_url = '/api/media?t=' || m.access_token) AS used_banners
         FROM media m
         ORDER BY coalesce(m.added_at, m.created_at) DESC LIMIT 300`,
        [],
        (r) => {
          const sha256 = String(r.sha256);
          const usedNews = num(r.used_news);
          const usedBanners = num(r.used_banners);
          const stored = mediaPurposeOf(r.purpose);
          return {
            id: sha256,
            url: mediaPath(String(r.access_token ?? "")),
            name: r.name ? String(r.name)
              : r.source_url ? String(r.source_url).split("/").pop() || "Imagem"
              : "Imagem sem nome",
            // Cópia antiga sem uso definido herda o uso real.
            purpose: stored !== "geral" ? stored
              : usedBanners > 0 ? "banner" as const
              : usedNews > 0 ? "aviso" as const : "geral" as const,
            contentType: String(r.content_type),
            byteSize: num(r.byte_size),
            addedAt: r.added_at ? num(r.added_at) : num(r.created_at),
            inLibrary: bool(r.in_library),
            builtin: false,
            usedNews,
            usedBanners,
          };
        },
        LARGE_QUERY_TIMEOUT_MS,
      );
      return { images: rows };
    },
  ),

  /* Upload do aparelho: o cliente manda base64 (já reduzido se
     grande); o servidor confere assinatura e tamanho, deduplica
     pelo hash e guarda na biblioteca com nome/uso. */
  adminMediaUpload: defineAction(
    z.object({
      token: tokenField,
      name: z.string().trim().min(1, "Dê um nome à imagem.").max(120),
      purpose: z.enum(MEDIA_PURPOSES).default("geral"),
      // Imagem válida bem pequena (ex.: GIF de 1x1) tem base64 curto:
      // o mínimo é só para barrar campo vazio, com erro em pt-BR.
      dataBase64: z.string()
        .min(16, "Arquivo de imagem inválido ou vazio. Escolha outra imagem.")
        .max(4_000_000, "Imagem grande demais. Reduza o tamanho e tente de novo."),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const compact = args.dataBase64.replace(/\s+/g, "");
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
        throw new Error("Arquivo de imagem inválido. Escolha outra imagem.");
      }
      const bytes = Buffer.from(compact, "base64");
      if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
        throw new Error(
          `Imagem grande demais (máximo ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MB). `
          + "Reduza o tamanho e tente de novo.",
        );
      }
      const contentType = sniffImageType(bytes);
      if (!contentType) {
        throw new Error(
          "Formato não aceito. Use imagem JPG, PNG, WebP ou GIF.",
        );
      }
      const { createHash } = await import("node:crypto");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const now = Date.now();
      await exec(
        `INSERT INTO media
           (sha256, content_type, byte_size, bytes, source_url, created_at,
            name, purpose, in_library, added_at, access_token)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(sha256) DO UPDATE SET
           created_at = excluded.created_at,
           name = excluded.name,
           purpose = excluded.purpose,
           in_library = 1,
           added_at = coalesce(media.added_at, excluded.added_at)`,
        [sha256, contentType, bytes.length, bytes, now,
         args.name, args.purpose, now, newMediaToken()],
      );
      await logAudit(admin, "imagem_biblioteca_enviada",
        `${args.name} (${args.purpose})`, ctx);
      const token = await mediaTokenFor(sha256);
      return { ok: true, id: sha256, url: token ? mediaPath(token) : "" };
    },
  ),

  /* Renomear / mudar o uso / guardar na biblioteca uma cópia que já
     existe (ex.: imagem copiada de um link antigo). */
  adminMediaUpdate: defineAction(
    z.object({
      token: tokenField,
      id: z.string().regex(/^[a-f0-9]{64}$/),
      name: z.string().trim().min(1, "Dê um nome à imagem.").max(120),
      purpose: z.enum(MEDIA_PURPOSES),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const rows = await query(
        `UPDATE media SET name = ?, purpose = ?, in_library = 1,
                added_at = coalesce(added_at, ?)
         WHERE sha256 = ? RETURNING sha256`,
        [args.name, args.purpose, Date.now(), args.id],
        (r) => String(r.sha256),
      );
      if (rows.length === 0) throw new Error("Imagem não encontrada.");
      await logAudit(admin, "imagem_biblioteca_editada",
        `${args.name} (${args.purpose})`, ctx);
      return { ok: true };
    },
  ),

  /* Excluir da biblioteca: imagem em uso em aviso/banner não sai
     (quebraria o conteúdo publicado); primeiro troque/remova de lá. */
  adminMediaDelete: defineAction(
    z.object({
      token: tokenField,
      id: z.string().regex(/^[a-f0-9]{64}$/),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const usage = await mediaUsage(args.id);
      if (usage.news > 0 || usage.banners > 0) {
        const parts = [
          usage.banners > 0 ? `${usage.banners} banner(s)` : "",
          usage.news > 0 ? `${usage.news} aviso(s)` : "",
        ].filter(Boolean).join(" e ");
        throw new Error(
          `Esta imagem está em uso em ${parts}. `
          + "Troque a imagem lá primeiro, depois exclua da biblioteca.",
        );
      }
      const rows = await query(
        "DELETE FROM media WHERE sha256 = ? RETURNING name",
        [args.id],
        (r) => (r.name ? String(r.name) : "Imagem"),
      );
      if (rows.length === 0) throw new Error("Imagem não encontrada.");
      await logAudit(admin, "imagem_biblioteca_excluida", rows[0] ?? null, ctx);
      return { ok: true };
    },
  ),

  /* ---------- Denúncias de perfil ---------- */

  reportCreate: defineAction(
    z.object({
      token: tokenField,
      username: z.string().trim().min(1, "Informe o usuário denunciado.").max(32),
      reason: z.string().trim().min(3, "Informe o motivo da denúncia.").max(80),
      detail: z.string().trim().max(1000).optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      const username = normalizeUsername(args.username);
      const target = await queryOne(
        "SELECT * FROM users WHERE username = ?", [username], toUserRow,
      );
      // Genérico igual para @ inexistente e para a própria conta:
      // não confirma existência de conta pelo erro da denúncia.
      if (!target || target.id === user.id) {
        throw new Error(
          "Não foi possível enviar a denúncia para esse usuário. Confira o @ e tente de novo.",
        );
      }
      const open = await count(
        `SELECT count(*) AS n FROM reports
         WHERE reporter_id = ? AND status IN ('pendente', 'em_analise')`,
        [user.id],
      );
      if (open >= 5) {
        throw new Error(
          "Você já tem 5 denúncias aguardando análise. Aguarde a resposta antes de enviar outra.",
        );
      }
      const duplicate = await count(
        `SELECT count(*) AS n FROM reports
         WHERE reporter_id = ? AND reported_user_id = ?
           AND status IN ('pendente', 'em_analise')`,
        [user.id, target.id],
      );
      if (duplicate > 0) {
        throw new Error("Você já denunciou esse usuário e a denúncia está em análise.");
      }
      const now = Date.now();
      const id = await queryOne(
        `INSERT INTO reports
           (reporter_id, reported_user_id, reason, detail, status,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pendente', ?, ?) RETURNING id`,
        [user.id, target.id, args.reason, args.detail?.trim() || null, now, now],
        (r) => num(r.id),
      );
      if (!id) throw new Error("Não foi possível enviar a denúncia.");
      await logAudit(user, "denuncia_criada",
        `#${id} contra @${username}: ${args.reason}`, ctx);
      return { ok: true, id };
    },
  ),

  myReports: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `${REPORT_SELECT} WHERE rp.reporter_id = ?
         ORDER BY rp.created_at DESC, rp.id DESC LIMIT 100`,
        [user.id], reportOut,
      );
      return { reports: rows };
    },
  ),

  adminReportsList: defineAction(
    z.object({
      token: tokenField,
      status: z.enum(REPORT_STATUSES).optional(),
    }),
    async (args) => {
      await requireAdmin(args.token);
      const rows = await query(
        `${REPORT_SELECT}
         WHERE (? IS NULL OR rp.status = ?)
         ORDER BY (rp.status IN ('resolvida', 'rejeitada')) ASC,
                  rp.created_at DESC, rp.id DESC LIMIT 200`,
        [args.status ?? null, args.status ?? null], reportOut,
      );
      return { reports: rows };
    },
  ),

  adminReportUpdate: defineAction(
    z.object({
      token: tokenField, id: z.number().int().positive(),
      status: z.enum(REPORT_STATUSES).optional(),
      assign: z.enum(["me", "none"]).optional(),
      resolution: z.string().trim().max(1000).nullable().optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const current = await queryOne(
        `${REPORT_SELECT} WHERE rp.id = ?`, [args.id], reportOut,
      );
      if (!current) throw new Error("Denúncia não encontrada.");
      const now = Date.now();
      await exec(
        `UPDATE reports SET
           status = coalesce(?, status),
           assigned_admin_id = CASE WHEN ? = 'me' THEN ?
                                    WHEN ? = 'none' THEN NULL
                                    ELSE assigned_admin_id END,
           resolution = CASE WHEN ? = 1 THEN ? ELSE resolution END,
           updated_at = ?
         WHERE id = ?`,
        [args.status ?? null, args.assign ?? null, admin.id,
         args.assign ?? null,
         args.resolution !== undefined ? 1 : 0,
         args.resolution?.trim() || null, now, args.id],
      );
      await logAudit(admin, "denuncia_atualizada",
        `#${args.id} status=${args.status ?? current.status}`
        + `${args.assign ? ` responsavel=${args.assign}` : ""}`, ctx);
      if (args.status === "resolvida" && current.status !== "resolvida"
          && current.reporterId !== admin.id) {
        const resolution = args.resolution?.trim() || current.resolution;
        await notifyUser(current.reporterId, {
          type: "report", title: "Denúncia resolvida",
          message: `Sua denúncia contra @${current.reportedUsername ?? "usuário"} `
            + "foi analisada e resolvida."
            + (resolution ? ` Resolução: ${resolution}` : ""),
          linkKind: "report", linkId: args.id,
        });
      }
      const fresh = await queryOne(
        `${REPORT_SELECT} WHERE rp.id = ?`, [args.id], reportOut,
      );
      return { ok: true, report: fresh };
    },
  ),

  /* ---------- Seguir perfil público ---------- */

  followToggle: defineAction(
    z.object({
      token: tokenField,
      username: z.string().trim().min(1, "Informe o usuário.").max(32),
    }),
    async (args) => {
      const me = await requireUser(args.token);
      const username = normalizeUsername(args.username);
      const target = await queryOne(
        "SELECT * FROM users WHERE username = ?", [username], toUserRow,
      );
      if (!target) throw new Error("Perfil não encontrado ou privado.");
      if (target.id === me.id) {
        throw new Error("Você não pode seguir a própria conta.");
      }
      const existing = await count(
        "SELECT count(*) AS n FROM follows WHERE follower_id = ? AND followed_id = ?",
        [me.id, target.id],
      );
      let following: boolean;
      if (existing > 0) {
        // Deixar de seguir sempre pode, mesmo se o perfil ficou privado.
        await exec(
          "DELETE FROM follows WHERE follower_id = ? AND followed_id = ?",
          [me.id, target.id],
        );
        following = false;
      } else {
        if (target.suspended
            || (target.profileVisibility !== "publico" && target.role !== "admin")) {
          throw new Error("Perfil não encontrado ou privado.");
        }
        const inserted = await exec(
          `INSERT INTO follows (follower_id, followed_id, created_at)
           VALUES (?, ?, ?) ON CONFLICT(follower_id, followed_id) DO NOTHING`,
          [me.id, target.id, Date.now()],
        );
        following = true;
        // Cooldown anti-spam: seguir/deixar de seguir em ciclo não
        // gera uma notificação por volta — no máximo uma a cada 24 h
        // da mesma pessoa para o mesmo perfil.
        const recentNotice = await count(
          `SELECT count(*) AS n FROM notifications
           WHERE user_id = ? AND type = 'follow'
             AND link_kind = 'profile' AND link_id = ?
             AND created_at >= ?`,
          [target.id, me.id, Date.now() - 24 * 60 * 60 * 1000],
        );
        if (Number(inserted.rowsAffected ?? 0) > 0 && recentNotice === 0) {
          await notifyUser(target.id, {
            type: "follow", title: "Novo seguidor",
            message: `${me.name}${me.username ? ` (@${me.username})` : ""} `
              + "começou a seguir você.",
            linkKind: "profile", linkId: me.id,
          });
        }
      }
      const counts = await followCounts(target.id);
      return {
        ok: true, following, username: target.username,
        followersCount: counts.followersCount,
        followingCount: counts.followingCount,
      };
    },
  ),


  /* ---------- Usuários pelo admin: verificado, criar/editar/excluir ---------- */

  adminSetVerified: defineAction(
    z.object({
      token: tokenField, userId: z.number().int().positive(),
      verified: z.boolean(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const rows = await query(
        "UPDATE users SET verified = ? WHERE id = ? RETURNING email",
        [args.verified ? 1 : 0, args.userId], (r) => String(r.email),
      );
      if (rows.length === 0) throw new Error("Usuário não encontrado.");
      await logAudit(admin,
        args.verified ? "usuario_verificado" : "usuario_verificacao_removida",
        rows[0] ?? null, ctx);
      return { ok: true, verified: args.verified };
    },
  ),

  adminCreateUser: defineAction(
    z.object({
      token: tokenField,
      name: z.string().trim().min(2, "Informe o nome.").max(80),
      username: z.string().trim().max(32).nullable().optional(),
      email: emailField,
      password: newPasswordField,
      role: roleEnum.default("user"),
      subscriptionStatus: subscriptionEnum.default("gratuita"),
      planId: z.number().int().positive().nullable().optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const weak = strongPasswordError(args.password, args.email, args.name);
      if (weak) throw new Error(weak);
      let username: string | null = null;
      if (args.username?.trim()) {
        username = normalizeUsername(args.username);
        const err = usernameError(username);
        if (err) throw new Error(err);
      }
      if (args.planId) {
        const plan = await queryOne(
          "SELECT id FROM plans WHERE id = ?", [args.planId], (r) => num(r.id),
        );
        if (!plan) throw new Error("Plano não encontrado.");
      }
      const emailTaken = await queryOne(
        "SELECT id FROM users WHERE email = ?", [args.email], (r) => num(r.id),
      );
      if (emailTaken) throw new Error("Já existe uma conta com esse e-mail.");
      if (username) {
        const nickTaken = await queryOne(
          "SELECT id FROM users WHERE username = ?", [username], (r) => num(r.id),
        );
        if (nickTaken) throw new Error("Esse nickname já está em uso. Escolha outro.");
      }
      const now = Date.now();
      let created: UserRow | null;
      try {
        created = await queryOne(
          `INSERT INTO users
             (name, username, email, password_hash, role, suspended,
              subscription_status, subscription_updated_at, plan_id,
              plan_expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, ?) RETURNING *`,
          [args.name, username, args.email,
           await hashPassword(args.password), args.role,
           args.subscriptionStatus, now, args.planId ?? null, now],
          toUserRow,
        );
      } catch (err) {
        if (err instanceof Error && /unique|constraint/i.test(err.message)) {
          throw new Error("Já existe uma conta com esse e-mail ou nickname.");
        }
        throw err;
      }
      if (!created) throw new Error("Não foi possível criar o usuário.");
      await ensureDefaults(created.id);
      await logAudit(admin, "usuario_criado",
        `${created.email} (${created.role}, ${created.subscriptionStatus})`, ctx);
      return { ok: true, id: created.id, user: await toUserOut(created, false) };
    },
  ),

  adminUpdateUser: defineAction(
    z.object({
      token: tokenField, userId: z.number().int().positive(),
      name: z.string().trim().min(2, "Informe o nome.").max(80),
      email: emailField,
      username: z.string().trim().max(32).nullable().optional(),
      role: roleEnum,
      subscriptionStatus: subscriptionEnum,
      planId: z.number().int().positive().nullable().optional(),
      suspended: z.boolean().optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const target = await queryOne(
        "SELECT * FROM users WHERE id = ?", [args.userId], toUserRow,
      );
      if (!target) throw new Error("Usuário não encontrado.");
      // Salvaguardas: não se rebaixar/suspender, nem deixar o painel
      // sem administrador.
      if (target.id === admin.id && args.role !== "admin") {
        throw new Error("Você não pode rebaixar a própria conta.");
      }
      if (target.id === admin.id && args.suspended) {
        throw new Error("Você não pode suspender a própria conta.");
      }
      await refreshSuspension(target);
      if (args.suspended && !target.suspended) {
        throw new Error(
          "Para suspender, use o botão Suspender e informe o motivo e o prazo.",
        );
      }
      if (target.role === "admin" && args.role !== "admin") {
        await assertNotLastAdmin(target, "rebaixar");
      }
      let username: string | null = target.username;
      if (args.username !== undefined) {
        if (!args.username?.trim()) username = null;
        else {
          username = normalizeUsername(args.username);
          const err = usernameError(username);
          if (err) throw new Error(err);
        }
      }
      if (target.profileVisibility === "publico" && !username) {
        throw new Error(
          "Esse perfil é público e precisa de nickname. Deixe o perfil privado antes de remover o @.",
        );
      }
      const planId = args.planId !== undefined ? args.planId : target.planId;
      if (planId) {
        const plan = await queryOne(
          "SELECT id FROM plans WHERE id = ?", [planId], (r) => num(r.id),
        );
        if (!plan) throw new Error("Plano não encontrado.");
      }
      const emailTaken = await queryOne(
        "SELECT id FROM users WHERE email = ? AND id <> ?",
        [args.email, target.id], (r) => num(r.id),
      );
      if (emailTaken) throw new Error("Já existe outra conta com esse e-mail.");
      if (username) {
        const nickTaken = await queryOne(
          "SELECT id FROM users WHERE username = ? AND id <> ?",
          [username, target.id], (r) => num(r.id),
        );
        if (nickTaken) throw new Error("Esse nickname já está em uso. Escolha outro.");
      }
      const suspended = args.suspended ?? target.suspended;
      const now = Date.now();
      try {
        await exec(
          `UPDATE users SET name = ?, email = ?, username = ?, role = ?,
                  subscription_status = ?,
                  subscription_updated_at = CASE WHEN ? <> subscription_status
                    THEN ? ELSE subscription_updated_at END,
                  plan_id = ?, suspended = ?,
                  suspended_reason = CASE WHEN ? = 0 THEN NULL
                    ELSE suspended_reason END,
                  suspended_at = CASE WHEN ? = 0 THEN NULL
                    ELSE suspended_at END,
                  suspended_until = CASE WHEN ? = 0 THEN NULL
                    ELSE suspended_until END
           WHERE id = ?`,
          [args.name, args.email, username, args.role,
           args.subscriptionStatus, args.subscriptionStatus, now,
           planId, suspended ? 1 : 0,
           suspended ? 1 : 0, suspended ? 1 : 0, suspended ? 1 : 0,
           target.id],
        );
      } catch (err) {
        if (err instanceof Error && /unique|constraint/i.test(err.message)) {
          throw new Error("Já existe outra conta com esse e-mail ou nickname.");
        }
        throw err;
      }
      if (suspended && !target.suspended) {
        await exec("DELETE FROM sessions WHERE user_id = ?", [target.id]);
        await exec("DELETE FROM login_challenges WHERE user_id = ?", [target.id]);
      }
      await logAudit(admin, "usuario_editado",
        `${target.email} -> ${args.email} (${args.role}, ${args.subscriptionStatus}`
        + `${suspended ? ", suspenso" : ""})`, ctx);
      if (target.id !== admin.id
          && target.subscriptionStatus !== args.subscriptionStatus) {
        const label = args.subscriptionStatus === "paga" ? "paga (em dia)"
          : args.subscriptionStatus === "atrasada" ? "atrasada" : "gratuita";
        await notifyUser(target.id, {
          type: "subscription", title: "Assinatura atualizada",
          message: `Sua assinatura agora está como ${label}.`,
          linkKind: "plan", linkId: null,
        });
      }
      const fresh = await queryOne(
        "SELECT * FROM users WHERE id = ?", [target.id], toUserRow,
      );
      return {
        ok: true, user: fresh ? await toUserOut(fresh, false) : null,
        suspended,
      };
    },
  ),

  adminDeleteUser: defineAction(
    z.object({ token: tokenField, userId: z.number().int().positive() }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      if (args.userId === admin.id) {
        throw new Error("Você não pode excluir a própria conta por aqui. Use “Excluir minha conta”.");
      }
      const target = await queryOne(
        "SELECT * FROM users WHERE id = ?", [args.userId], toUserRow,
      );
      if (!target) throw new Error("Usuário não encontrado.");
      await assertNotLastAdmin(target, "excluir");
      await deleteUserCascade(target);
      // Sem e-mail/identificador do excluído na auditoria: a conta
      // foi apagada, o registro não guarda dado pessoal dela.
      await logAudit(admin, "usuario_excluido",
        "conta de usuário excluída (dados apagados em cascata)", ctx);
      return { ok: true };
    },
  ),

  /* Excluir a própria conta (confirma com a senha): apaga todos os
     dados em cascata. O único admin não pode sair sem deixar outro. */
  deleteMyAccount: defineAction(
    z.object({
      token: tokenField,
      password: z.string().min(1, "Informe sua senha para confirmar.").max(200),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await verifyPasswordRateLimited(
        user, args.password, "excluir conta", ctx,
        "Senha incorreta. A conta não foi excluída.",
      );
      await assertNotLastAdmin(user, "excluir");
      await deleteUserCascade(user);
      await logAudit(null, "conta_excluida",
        "excluída pelo próprio usuário (dados apagados em cascata)", ctx);
      return { ok: true };
    },
  ),

  /* ---------- Conquistas, metas e preferências ---------- */

  achievementsList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const uid = user.id;
      const [
        txCount, caixinhaCount, caixinhaGross, budgetCount, ticketCount,
        goalCount, goalsDone, followers,
      ] = await Promise.all([
        count("SELECT count(*) AS n FROM transactions WHERE user_id = ?", [uid]),
        count("SELECT count(*) AS n FROM caixinhas WHERE user_id = ?", [uid]),
        count(
          "SELECT coalesce(sum(gross_cents), 0) AS n FROM caixinhas WHERE user_id = ?",
          [uid],
        ),
        count(
          `SELECT count(*) AS n FROM budgets b
           JOIN categories c ON c.id = b.category_id WHERE c.user_id = ?`,
          [uid],
        ),
        count("SELECT count(*) AS n FROM tickets WHERE user_id = ?", [uid]),
        count("SELECT count(*) AS n FROM user_goals WHERE user_id = ?", [uid]),
        count(
          `SELECT count(*) AS n FROM user_goals
           WHERE user_id = ? AND target_cents > 0 AND current_cents >= target_cents`,
          [uid],
        ),
        count("SELECT count(*) AS n FROM follows WHERE followed_id = ?", [uid]),
      ]);
      const accountDays = Math.max(
        0, Math.floor((Date.now() - user.createdAt) / (24 * 60 * 60 * 1000)),
      );
      const planPaid = user.subscriptionStatus === "paga" && Boolean(user.planId)
        && (user.planExpiresAt === null || user.planExpiresAt >= Date.now());
      const def = (
        key: string, title: string, description: string,
        progress: number, target: number,
      ) => ({
        key, title, description,
        unlocked: progress >= target,
        progress: Math.min(progress, target), target,
      });
      const achievements = [
        def("primeiro_lancamento", "Primeiro lançamento",
          "Registre seu primeiro lançamento.", txCount, 1),
        def("lancamentos_50", "Organização em dia",
          "Registre 50 lançamentos.", txCount, 50),
        def("lancamentos_200", "Controle total",
          "Registre 200 lançamentos.", txCount, 200),
        def("primeira_caixinha", "Primeira caixinha",
          "Cadastre uma caixinha.", caixinhaCount, 1),
        def("caixinhas_3", "Reservas separadas",
          "Tenha 3 caixinhas cadastradas.", caixinhaCount, 3),
        def("mil_em_caixinhas", "Primeiros R$ 1.000 guardados",
          "Some R$ 1.000,00 guardados nas caixinhas.",
          Math.floor(caixinhaGross / 100), 1000),
        def("primeiro_orcamento", "Orçamento definido",
          "Defina orçamento para uma categoria.", budgetCount, 1),
        def("orcamentos_5", "Planejamento completo",
          "Defina orçamento para 5 categorias.", budgetCount, 5),
        def("primeira_meta", "Meta criada",
          "Crie uma meta financeira.", goalCount, 1),
        def("meta_concluida", "Meta alcançada",
          "Complete uma meta financeira.", goalsDone, 1),
        def("primeiro_ticket", "Primeiro contato",
          "Abra um ticket de suporte.", ticketCount, 1),
        def("plano_pago", "Assinante",
          "Tenha um plano pago ativo.", planPaid ? 1 : 0, 1),
        def("seguranca_2fa", "Conta protegida",
          "Ative a verificação em duas etapas (2FA).",
          user.totpEnabled ? 1 : 0, 1),
        def("perfil_publico", "Perfil público",
          "Deixe seu perfil público para outros membros.",
          user.profileVisibility === "publico" ? 1 : 0, 1),
        def("primeiro_seguidor", "Primeiro seguidor",
          "Tenha alguém seguindo seu perfil.", followers, 1),
        def("seguidores_10", "Conhecido na comunidade",
          "Chegue a 10 seguidores.", followers, 10),
        def("veterano_30", "Um mês de painel",
          "Complete 30 dias de conta.", accountDays, 30),
        def("veterano_365", "Um ano de painel",
          "Complete 365 dias de conta.", accountDays, 365),
      ];
      return { achievements };
    },
  ),

  goalsList: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        "SELECT * FROM user_goals WHERE user_id = ? ORDER BY id ASC LIMIT 100",
        [user.id], goalOut,
      );
      return { goals: rows };
    },
  ),

  goalSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      title: z.string().trim().min(2, "Informe o nome da meta.").max(80),
      targetCents: amountField("Informe o valor da meta."),
      currentCents: z.number().int().min(0, "O valor atual não pode ser negativo.")
        .max(MAX_CENTS, "Valor alto demais. Confira o valor informado."),
      deadline: dateField.nullable().optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "metas");
      const now = Date.now();
      const deadline = args.deadline ?? null;
      let id: number;
      if (args.id) {
        const rows = await query(
          `UPDATE user_goals SET title = ?, target_cents = ?,
                  current_cents = ?, deadline = ?, updated_at = ?
           WHERE id = ? AND user_id = ? RETURNING id`,
          [args.title, args.targetCents, args.currentCents, deadline,
           now, args.id, user.id],
          (r) => num(r.id),
        );
        if (rows.length === 0) throw new Error("Meta não encontrada.");
        id = args.id;
      } else {
        const totalGoals = await count(
          "SELECT count(*) AS n FROM user_goals WHERE user_id = ?", [user.id],
        );
        if (totalGoals >= MAX_GOALS_PER_USER) {
          throw new Error(
            `Limite de ${MAX_GOALS_PER_USER} metas por conta atingido. Exclua uma meta antiga para criar outra.`,
          );
        }
        const created = await queryOne(
          `INSERT INTO user_goals
             (user_id, title, target_cents, current_cents, deadline,
              created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          [user.id, args.title, args.targetCents, args.currentCents,
           deadline, now, now],
          (r) => num(r.id),
        );
        if (!created) throw new Error("Não foi possível salvar a meta.");
        id = created;
      }
      const goal = await queryOne(
        "SELECT * FROM user_goals WHERE id = ? AND user_id = ?",
        [id, user.id], goalOut,
      );
      return { ok: true, id, goal };
    },
  ),

  goalDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        "DELETE FROM user_goals WHERE id = ? AND user_id = ? RETURNING id",
        [args.id, user.id], (r) => num(r.id),
      );
      if (rows.length === 0) throw new Error("Meta não encontrada.");
      return { ok: true, deleted: rows.length };
    },
  ),

  preferencesGet: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      return { preferences: await getPreferences(user.id) };
    },
  ),

  preferencesSave: defineAction(
    z.object({
      token: tokenField,
      notifyTickets: z.boolean(),
      notifyNews: z.boolean(),
      notifyBroadcast: z.boolean(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await exec(
        `INSERT INTO user_preferences
           (user_id, notify_tickets, notify_news, notify_broadcast, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           notify_tickets = excluded.notify_tickets,
           notify_news = excluded.notify_news,
           notify_broadcast = excluded.notify_broadcast,
           updated_at = excluded.updated_at`,
        [user.id, args.notifyTickets ? 1 : 0, args.notifyNews ? 1 : 0,
         args.notifyBroadcast ? 1 : 0, Date.now()],
      );
      return { ok: true, preferences: await getPreferences(user.id) };
    },
  ),

  /* ---------- Pagamentos de assinatura (registro do admin) ---------- */

  subscriptionPaymentsMine: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      const rows = await query(
        `${PAYMENT_SELECT} WHERE sp.user_id = ?
         ORDER BY sp.created_at DESC, sp.id DESC LIMIT 100`,
        [user.id], paymentOut,
      );
      return { payments: rows };
    },
  ),

  /* Registra um pagamento recebido fora do painel (Pix etc.): marca
     a assinatura como paga e, se houver plano + meses, estende a
     validade a partir do vencimento atual (ou de hoje, se vencido). */
  adminRecordPayment: defineAction(
    z.object({
      token: tokenField, userId: z.number().int().positive(),
      amountCents: amountField("Informe o valor recebido."),
      method: z.string().trim().min(2, "Informe a forma de pagamento.").max(40),
      note: z.string().trim().max(300).optional(),
      months: z.number().int().min(1).max(60).nullable().optional(),
      planId: z.number().int().positive().nullable().optional(),
    }),
    async (args, ctx) => {
      const admin = await requireAdmin(args.token);
      const target = await queryOne(
        "SELECT * FROM users WHERE id = ?", [args.userId], toUserRow,
      );
      if (!target) throw new Error("Usuário não encontrado.");
      const now = Date.now();
      const months = args.months ?? null;
      const id = await queryOne(
        `INSERT INTO subscription_payments
           (user_id, amount_cents, method, note, months, recorded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [target.id, args.amountCents, args.method,
         args.note?.trim() || null, months, admin.id, now],
        (r) => num(r.id),
      );
      if (!id) throw new Error("Não foi possível registrar o pagamento.");
      const planId = args.planId ?? target.planId;
      if (args.planId) {
        const plan = await queryOne(
          "SELECT id FROM plans WHERE id = ?", [args.planId], (r) => num(r.id),
        );
        if (!plan) throw new Error("Plano não encontrado.");
      }
      let planExpiresAt = target.planExpiresAt;
      if (months && planId) {
        const base = planExpiresAt && planExpiresAt > now ? planExpiresAt : now;
        planExpiresAt = addMonthsToTs(base, months);
      }
      await exec(
        `UPDATE users SET subscription_status = 'paga',
                subscription_updated_at = ?, plan_expires_at = ?,
                plan_id = ?
         WHERE id = ?`,
        [now, planExpiresAt, planId, target.id],
      );
      await logAudit(admin, "pagamento_registrado",
        `${target.email}: ${args.method}`
        + `${months ? `, ${months} mês(es)` : ""}`, ctx);
      if (target.id !== admin.id) {
        await notifyUser(target.id, {
          type: "payment", title: "Pagamento confirmado",
          message: "Seu pagamento foi registrado e sua assinatura está em dia."
            + (months && planId
              ? ` Plano válido até ${new Date(planExpiresAt ?? now).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`
              : ""),
          linkKind: "plan", linkId: null,
        });
      }
      return {
        ok: true, id,
        planExpiresAt: planExpiresAt
          ? new Date(planExpiresAt).toISOString() : null,
      };
    },
  ),

  adminPaymentsList: defineAction(
    z.object({
      token: tokenField,
      userId: z.number().int().positive().nullable().optional(),
    }),
    async (args) => {
      await requireAdmin(args.token);
      const rows = await query(
        `${PAYMENT_SELECT}
         WHERE (? IS NULL OR sp.user_id = ?)
         ORDER BY sp.created_at DESC, sp.id DESC LIMIT 200`,
        [args.userId ?? null, args.userId ?? null], paymentOut,
      );
      return { payments: rows };
    },
  ),

  /* ---------- Fase 4: organização avançada ---------- */

  publicStatus: defineAction(
    z.object({}),
    async () => {
      const started = Date.now();
      let database = true;
      try {
        await queryOne("SELECT 1 AS n", [], (r) => num(r.n));
      } catch { database = false; }
      const maintenance = await maintenanceEnabled().catch(() => false);
      const backup = await getBackupStatus().catch(() => null);
      const backupOk = Boolean(backup?.connected && backup.passwordSet
        && backup.clientConfigured && backup.serverKeyConfigured
        && backup.lastBackupStatus !== "erro");
      return {
        ok: database && !maintenance,
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - started,
        services: [
          { id: "site", label: "Site e painel",
            status: maintenance ? "manutencao" : "operacional" },
          { id: "banco", label: "Banco de dados",
            status: database ? "operacional" : "indisponivel" },
          { id: "app", label: "Aplicativo Android",
            status: maintenance ? "manutencao" : "operacional" },
          { id: "backup", label: "Backup criptografado",
            status: !database ? "indisponivel"
              : backupOk ? "operacional" : "atencao" },
        ],
        maintenance,
      };
    },
  ),

  phase4Overview: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      await ensureDefaults(user.id);
      await purgeExpiredTrash(user.id);
      const today = saoPauloDateKey(Date.now());
      const { entitlements } = await effectiveEntitlements(user);
      const locked = user.role !== "admin" && !entitlements.organizacao;
      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ? ORDER BY type, sort, id",
        [user.id], toCatRow,
      );
      const catById = new Map(cats.map((c) => [c.id, c]));
      const trash = await query(
        `SELECT * FROM trash_items WHERE user_id = ?
         ORDER BY deleted_at DESC, id DESC LIMIT 200`,
        [user.id],
        (r) => ({
          id: num(r.id), label: String(r.label),
          amountCents: num(r.amount_cents),
          deletedAt: new Date(num(r.deleted_at)).toISOString(),
          expiresAt: new Date(num(r.expires_at)).toISOString(),
          daysLeft: Math.max(0, Math.ceil(
            (num(r.expires_at) - Date.now()) / 86_400_000)),
        }),
      );
      const templates = await query(
        "SELECT * FROM tx_templates WHERE user_id = ? ORDER BY name, id",
        [user.id],
        (r) => ({
          id: num(r.id), name: String(r.name),
          type: String(r.type) as "receita" | "despesa",
          amountCents: numOrNull(r.amount_cents),
          categoryId: num(r.category_id),
          categoryName: catById.get(num(r.category_id))?.name ?? "Sem categoria",
          description: String(r.description ?? ""),
          paymentMethod: (r.payment_method as string | null) ?? null,
          cardLabel: (r.card_label as string | null) ?? null,
          status: String(r.status),
        }),
      );
      const rules = await query(
        `SELECT * FROM category_rules WHERE user_id = ?
         ORDER BY priority DESC, id ASC`,
        [user.id],
        (r) => ({
          id: num(r.id), pattern: String(r.pattern),
          categoryId: num(r.category_id),
          categoryName: catById.get(num(r.category_id))?.name ?? "Sem categoria",
          type: String(r.type), priority: num(r.priority),
          active: bool(r.active),
        }),
      );
      const attachments = await query(
        `SELECT a.id, a.transaction_id, a.filename, a.content_type,
                a.byte_size, a.created_at, t.description AS tx_description,
                t.date AS tx_date
         FROM attachments a
         LEFT JOIN transactions t
           ON t.id = a.transaction_id AND t.user_id = a.user_id
         WHERE a.user_id = ? ORDER BY a.created_at DESC, a.id DESC LIMIT 200`,
        [user.id],
        (r) => ({
          id: num(r.id), transactionId: numOrNull(r.transaction_id),
          filename: String(r.filename), contentType: String(r.content_type),
          byteSize: num(r.byte_size),
          createdAt: new Date(num(r.created_at)).toISOString(),
          txDescription: r.tx_description ? String(r.tx_description) : null,
          txDate: r.tx_date ? String(r.tx_date) : null,
        }),
      );
      const attachmentBytes = attachments.reduce((s, a) => s + a.byteSize, 0);
      // Lembretes próprios + inteligentes (pendentes e metas).
      const reminders = await query(
        `SELECT * FROM reminders WHERE user_id = ?
         ORDER BY done_at IS NOT NULL, due_date ASC, id ASC LIMIT 100`,
        [user.id],
        (r) => ({
          id: num(r.id), title: String(r.title),
          dueDate: String(r.due_date), kind: String(r.kind),
          note: r.note ? String(r.note) : null,
          repeatKind: String(r.repeat_kind),
          done: r.done_at !== null && r.done_at !== undefined,
          daysLeft: diffDaysKey(today, String(r.due_date)),
        }),
      );
      // Notifica lembrete vencendo (uma vez por data).
      for (const r of reminders) {
        if (!r.done && r.daysLeft <= 3 && r.daysLeft >= -7) {
          const row = await queryOne(
            "SELECT notified_for FROM reminders WHERE id = ? AND user_id = ?",
            [r.id, user.id],
            (x) => (x.notified_for ? String(x.notified_for) : null),
          );
          if (row !== r.dueDate) {
            await exec(
              "UPDATE reminders SET notified_for = ? WHERE id = ? AND user_id = ?",
              [r.dueDate, r.id, user.id],
            );
            await notifyUser(user.id, {
              type: "reminder", title: "Lembrete",
              message: r.daysLeft < 0
                ? `“${r.title}” venceu em ${r.dueDate.split("-").reverse().join("/")}.`
                : r.daysLeft === 0
                  ? `“${r.title}” é hoje.`
                  : `“${r.title}” vence em ${r.daysLeft} dia(s).`,
              linkKind: "reminder", linkId: r.id,
            });
          }
        }
      }
      const pendingSoon = await query(
        `SELECT * FROM transactions
         WHERE user_id = ? AND status = 'pendente' AND date <= ?
         ORDER BY date ASC, id ASC LIMIT 20`,
        [user.id, addDaysKey(today, 7)], toTxRow,
      );
      const smartReminders = pendingSoon.map((t) => ({
        id: `tx-${t.id}`,
        title: t.type === "despesa" ? "Conta a pagar" : "Valor a receber",
        detail: `${t.description || catById.get(t.categoryId)?.name || "Lançamento"} · ${formatBRL(t.amountCents)}`,
        dueDate: t.date, daysLeft: diffDaysKey(today, t.date),
      }));
      // Família/casal
      const familyRows = await query(
        `SELECT s.id, s.owner_id, s.name, s.kind, m.role, m.status
         FROM family_spaces s
         JOIN family_members m ON m.space_id = s.id AND m.user_id = ?
         WHERE m.status IN ('ativo', 'pendente')
         ORDER BY s.created_at DESC, s.id DESC`,
        [user.id],
        (r) => ({
          id: num(r.id), ownerId: num(r.owner_id), name: String(r.name),
          kind: String(r.kind), myRole: String(r.role),
          myStatus: String(r.status),
        }),
      );
      const family = [];
      for (const space of familyRows) {
        const members = await query(
          `SELECT m.id, m.user_id, m.role, m.status, u.name, u.username
           FROM family_members m JOIN users u ON u.id = m.user_id
           WHERE m.space_id = ? AND m.status <> 'recusado'
           ORDER BY m.created_at ASC, m.id ASC`,
          [space.id],
          (r) => ({
            id: num(r.id), userId: num(r.user_id), role: String(r.role),
            status: String(r.status), name: String(r.name),
            username: r.username ? String(r.username) : null,
            isMe: num(r.user_id) === user.id,
          }),
        );
        const entries = space.myStatus === "ativo" ? await query(
          `SELECT e.*, u.name AS author_name FROM family_entries e
           JOIN users u ON u.id = e.created_by
           WHERE e.space_id = ? ORDER BY e.date DESC, e.id DESC LIMIT 100`,
          [space.id],
          (r) => ({
            id: num(r.id), createdBy: num(r.created_by),
            authorName: String(r.author_name),
            type: String(r.type), amountCents: num(r.amount_cents),
            description: String(r.description ?? ""),
            categoryName: r.category_name ? String(r.category_name) : null,
            date: String(r.date), isMine: num(r.created_by) === user.id,
          }),
        ) : [];
        const income = entries.filter((e) => e.type === "receita")
          .reduce((s, e) => s + e.amountCents, 0);
        const expense = entries.filter((e) => e.type === "despesa")
          .reduce((s, e) => s + e.amountCents, 0);
        family.push({
          ...space, members, entries,
          totals: { incomeCents: income, expenseCents: expense,
                    balanceCents: income - expense },
        });
      }
      // Grupos de divisão
      const groupRows = await query(
        `SELECT DISTINCT g.id, g.owner_id, g.name FROM split_groups g
         LEFT JOIN split_group_members m
           ON m.group_id = g.id AND m.user_id = ?
         WHERE g.owner_id = ? OR m.id IS NOT NULL
         ORDER BY g.created_at DESC, g.id DESC`,
        [user.id, user.id],
        (r) => ({ id: num(r.id), ownerId: num(r.owner_id),
                  name: String(r.name) }),
      );
      const groups = [];
      for (const g of groupRows) {
        const members = await query(
          `SELECT * FROM split_group_members WHERE group_id = ?
           ORDER BY created_at ASC, id ASC`,
          [g.id],
          (r) => ({ id: num(r.id), userId: numOrNull(r.user_id),
                    name: String(r.name) }),
        );
        const expenses = await query(
          `SELECT * FROM split_group_expenses WHERE group_id = ?
           ORDER BY date DESC, id DESC LIMIT 200`,
          [g.id],
          (r) => ({
            id: num(r.id), paidByMemberId: num(r.paid_by_member_id),
            description: String(r.description),
            amountCents: num(r.amount_cents), date: String(r.date),
          }),
        );
        const shares = expenses.length ? await query(
          `SELECT s.* FROM split_group_shares s
           JOIN split_group_expenses e ON e.id = s.expense_id
           WHERE e.group_id = ?`,
          [g.id],
          (r) => ({ expenseId: num(r.expense_id),
                    memberId: num(r.member_id),
                    shareCents: num(r.share_cents) }),
        ) : [];
        const settlements = await query(
          `SELECT * FROM split_group_settlements WHERE group_id = ?
           ORDER BY date DESC, id DESC LIMIT 200`,
          [g.id],
          (r) => ({
            id: num(r.id), fromMemberId: num(r.from_member_id),
            toMemberId: num(r.to_member_id),
            amountCents: num(r.amount_cents), date: String(r.date),
          }),
        );
        const balanceBy = new Map(members.map((m) => [m.id, 0]));
        for (const e of expenses) {
          balanceBy.set(e.paidByMemberId,
            (balanceBy.get(e.paidByMemberId) ?? 0) + e.amountCents);
        }
        for (const s of shares) {
          balanceBy.set(s.memberId,
            (balanceBy.get(s.memberId) ?? 0) - s.shareCents);
        }
        for (const s of settlements) {
          balanceBy.set(s.fromMemberId,
            (balanceBy.get(s.fromMemberId) ?? 0) + s.amountCents);
          balanceBy.set(s.toMemberId,
            (balanceBy.get(s.toMemberId) ?? 0) - s.amountCents);
        }
        const nameOf = (id: number) =>
          members.find((m) => m.id === id)?.name ?? "Pessoa";
        groups.push({
          ...g, isOwner: g.ownerId === user.id,
          members: members.map((m) => ({
            ...m, balanceCents: balanceBy.get(m.id) ?? 0,
          })),
          expenses: expenses.map((e) => ({
            ...e, paidByName: nameOf(e.paidByMemberId),
          })),
          settlements: settlements.map((s) => ({
            ...s, fromName: nameOf(s.fromMemberId),
            toName: nameOf(s.toMemberId),
          })),
          suggestions: suggestSettlements(
            members.map((m) => ({
              memberId: m.id, balanceCents: balanceBy.get(m.id) ?? 0,
            })),
          ).map((s) => ({
            ...s, fromName: nameOf(s.fromMemberId),
            toName: nameOf(s.toMemberId),
          })),
          totalCents: expenses.reduce((s, e) => s + e.amountCents, 0),
        });
      }
      // Objetivos a dois
      const goalRows = await query(
        `SELECT g.*, cu.name AS creator_name, cu.username AS creator_username,
                pu.name AS partner_name, pu.username AS partner_username
         FROM shared_goals g
         JOIN users cu ON cu.id = g.creator_id
         JOIN users pu ON pu.id = g.partner_id
         WHERE (g.creator_id = ? OR g.partner_id = ?)
           AND g.status <> 'cancelado'
         ORDER BY g.created_at DESC, g.id DESC LIMIT 50`,
        [user.id, user.id],
        (r) => ({
          id: num(r.id), creatorId: num(r.creator_id),
          partnerId: num(r.partner_id), title: String(r.title),
          targetCents: num(r.target_cents),
          deadline: r.deadline ? String(r.deadline) : null,
          status: String(r.status),
          creatorName: String(r.creator_name),
          partnerName: String(r.partner_name),
          otherName: num(r.creator_id) === user.id
            ? String(r.partner_name) : String(r.creator_name),
          otherUsername: num(r.creator_id) === user.id
            ? (r.partner_username ? String(r.partner_username) : null)
            : (r.creator_username ? String(r.creator_username) : null),
          role: num(r.creator_id) === user.id ? "creator" : "partner",
        }),
      );
      const sharedGoals = [];
      for (const goal of goalRows) {
        const contributions = await query(
          `SELECT c.*, u.name AS author_name
           FROM shared_goal_contributions c
           JOIN users u ON u.id = c.user_id
           WHERE c.goal_id = ? ORDER BY c.date DESC, c.id DESC LIMIT 100`,
          [goal.id],
          (r) => ({
            id: num(r.id), userId: num(r.user_id),
            authorName: String(r.author_name),
            amountCents: num(r.amount_cents),
            note: r.note ? String(r.note) : null,
            date: String(r.date), isMine: num(r.user_id) === user.id,
          }),
        );
        const mine = contributions.filter((c) => c.userId === user.id)
          .reduce((s, c) => s + c.amountCents, 0);
        const theirs = contributions.filter((c) => c.userId !== user.id)
          .reduce((s, c) => s + c.amountCents, 0);
        sharedGoals.push({
          ...goal, contributions, myCents: mine, otherCents: theirs,
          totalCents: mine + theirs,
          progressPercent: goal.targetCents > 0
            ? Math.min(100, Math.round(((mine + theirs) / goal.targetCents) * 100))
            : 0,
          done: mine + theirs >= goal.targetCents,
        });
      }
      // Histórico de atividades da própria conta.
      const auditRows = await query(
        `SELECT action, detail, created_at FROM audit_log
         WHERE actor_user_id = ? ORDER BY created_at DESC, id DESC LIMIT 60`,
        [user.id],
        (r) => ({
          action: String(r.action),
          label: ACTIVITY_LABELS[String(r.action)] ?? String(r.action),
          detail: r.detail ? String(r.detail) : null,
          createdAt: new Date(num(r.created_at)).toISOString(),
        }),
      );
      const loginRows = await query(
        `SELECT method, device_label, created_at FROM login_events
         WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 30`,
        [user.id],
        (r) => ({
          action: "login",
          label: `Entrada (${String(r.method)})`,
          detail: r.device_label ? String(r.device_label) : null,
          createdAt: new Date(num(r.created_at)).toISOString(),
        }),
      );
      const activity = [...auditRows, ...loginRows]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 60);
      const passkeyCount = await count(
        "SELECT count(*) AS n FROM passkey_credentials WHERE user_id = ?",
        [user.id],
      );
      const recentTx = await query(
        `SELECT t.id, t.description, t.date, t.amount_cents, t.type,
                c.name AS category_name
         FROM transactions t JOIN categories c ON c.id = t.category_id
         WHERE t.user_id = ? ORDER BY t.date DESC, t.id DESC LIMIT 50`,
        [user.id],
        (r) => ({
          id: num(r.id),
          label: `${String(r.description || r.category_name)} · ${String(r.date).split("-").reverse().join("/")} · ${formatBRL(num(r.amount_cents))}`,
        }),
      );
      return {
        locked, today,
        categories: cats.map((c) => ({
          id: c.id, name: c.name, type: c.type, color: c.color,
        })),
        trash, templates, rules, attachments, attachmentBytes,
        reminders, smartReminders, family, groups, sharedGoals,
        activity, passkeyCount, recentTx,
        updates: PRODUCT_UPDATES, help: HELP_TOPICS,
      };
    },
  ),

  trashRestore: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await purgeExpiredTrash(user.id);
      const item = await queryOne(
        "SELECT * FROM trash_items WHERE id = ? AND user_id = ?",
        [args.id, user.id],
        (r) => ({ id: num(r.id), payload: String(r.payload),
                  label: String(r.label) }),
      );
      if (!item) throw new Error("Item não está mais na lixeira (pode ter passado dos 30 dias).");
      let parsed: { tx: TxRow; category: { name: string; type: string; color: string } | null };
      try { parsed = JSON.parse(item.payload); }
      catch { throw new Error("Não foi possível restaurar este item."); }
      const t = parsed.tx;
      await ensureDefaults(user.id);
      let cat = await ownCategory(user.id, t.categoryId);
      if (!cat || cat.type !== t.type) {
        const name = parsed.category?.name ?? "Outros";
        cat = await queryOne(
          `SELECT * FROM categories WHERE user_id = ? AND type = ?
             AND lower(name) = lower(?) LIMIT 1`,
          [user.id, t.type, name], toCatRow,
        );
        if (!cat) {
          const inserted = await queryOne(
            `INSERT INTO categories (user_id, type, name, color, is_default, sort, created_at)
             VALUES (?, ?, ?, ?, 0, 100, ?) RETURNING *`,
            [user.id, t.type, name.slice(0, 40),
             /^#[0-9a-fA-F]{6}$/.test(parsed.category?.color ?? "")
               ? parsed.category!.color : "#64748B", Date.now()],
            toCatRow,
          );
          cat = inserted;
        }
      }
      if (!cat) throw new Error("Não foi possível restaurar a categoria.");
      // Vínculos que não existem mais voltam vazios, sem travar.
      const caixinhaId = t.caixinhaId
        && await ownCaixinha(user.id, t.caixinhaId) ? t.caixinhaId : null;
      const sourceCaixinhaId = t.sourceCaixinhaId
        && await ownCaixinha(user.id, t.sourceCaixinhaId)
        ? t.sourceCaixinhaId : null;
      const tripId = t.tripId && await ownTrip(user.id, t.tripId)
        ? t.tripId : null;
      await assertTransactionRoom(user.id, 1);
      const deltas = new Map<number, number>();
      addEffect(deltas, caixinhaEffectOf({
        type: t.type, amountCents: t.amountCents, status: t.status,
        caixinhaId, sourceCaixinhaId,
        sourceCaixinhaCents: t.sourceCaixinhaCents,
      }), 1);
      const plan = await planCaixinhaDeltas(user.id, deltas, false);
      const now = Date.now();
      const inserted = await queryOne(
        `INSERT INTO transactions
           (user_id, type, amount_cents, date, category_id, description,
            recurring, series_id, status, installment_current,
            installment_total, payment_method, card_label, caixinha_id,
            source_caixinha_id, source_caixinha_cents, trip_id,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id`,
        [user.id, t.type, t.amountCents, t.date, cat.id, t.description,
         t.status, t.installmentCurrent, t.installmentTotal,
         t.paymentMethod, t.cardLabel, caixinhaId, sourceCaixinhaId,
         sourceCaixinhaId ? t.sourceCaixinhaCents : null, tripId, now, now],
        (r) => num(r.id),
      );
      await commitCaixinhaPlan(user.id, plan);
      await exec(
        "DELETE FROM trash_items WHERE id = ? AND user_id = ?",
        [args.id, user.id],
      );
      await phase4Activity(user, "lixeira_restaurado", item.label, ctx);
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  trashDeleteForever: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      if (args.id) {
        await exec(
          "DELETE FROM trash_items WHERE id = ? AND user_id = ?",
          [args.id, user.id],
        );
      } else {
        await exec("DELETE FROM trash_items WHERE user_id = ?", [user.id]);
        await phase4Activity(user, "lixeira_esvaziada", null, ctx);
      }
      return { ok: true };
    },
  ),

  templateSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      name: z.string().trim().min(1, "Dê um nome ao modelo.").max(60),
      type: typeEnum,
      amountCents: amountField("Informe um valor válido.")
        .nullable().optional(),
      categoryId: z.number().int().positive(),
      description: z.string().trim().max(140).default(""),
      paymentMethod: paymentMethodEnum.nullable().optional(),
      cardLabel: z.string().trim().max(60).nullable().optional(),
      status: statusEnum.default("pago"),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const cat = await ownCategory(user.id, args.categoryId);
      if (!cat || cat.type !== args.type) {
        throw new Error("Categoria inválida para este modelo.");
      }
      const payment = normalizePayment(args.paymentMethod, args.cardLabel);
      const now = Date.now();
      if (args.id) {
        const res = await exec(
          `UPDATE tx_templates SET name = ?, type = ?, amount_cents = ?,
             category_id = ?, description = ?, payment_method = ?,
             card_label = ?, status = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`,
          [args.name, args.type, args.amountCents ?? null, args.categoryId,
           args.description, payment.paymentMethod, payment.cardLabel,
           args.status, now, args.id, user.id],
        );
        if (!Number(res.rowsAffected ?? 0)) {
          throw new Error("Modelo não encontrado.");
        }
        return { ok: true, id: args.id };
      }
      const total = await count(
        "SELECT count(*) AS n FROM tx_templates WHERE user_id = ?", [user.id],
      );
      if (total >= 50) throw new Error("Limite de 50 modelos por conta.");
      const inserted = await queryOne(
        `INSERT INTO tx_templates
           (user_id, name, type, amount_cents, category_id, description,
            payment_method, card_label, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [user.id, args.name, args.type, args.amountCents ?? null,
         args.categoryId, args.description, payment.paymentMethod,
         payment.cardLabel, args.status, now, now],
        (r) => num(r.id),
      );
      await phase4Activity(user, "modelo_criado", args.name, ctx);
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  templateDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      await exec(
        "DELETE FROM tx_templates WHERE id = ? AND user_id = ?",
        [args.id, user.id],
      );
      return { ok: true };
    },
  ),

  templateApply: defineAction(
    z.object({
      token: tokenField, id: z.number().int().positive(),
      amountCents: amountField("Informe o valor do lançamento.")
        .nullable().optional(),
      date: dateField.optional(),
      // Pix: a pergunta da caixinha continua obrigatória — a tela
      // manda a resposta (null = conta comum) já respondida.
      sourceCaixinhaId: z.number().int().positive().nullable().optional(),
      sourceCaixinhaCents: z.number().int().positive().nullable().optional(),
      sourceAnswered: z.boolean().default(false),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const tpl = await queryOne(
        "SELECT * FROM tx_templates WHERE id = ? AND user_id = ?",
        [args.id, user.id],
        (r) => ({
          id: num(r.id), type: String(r.type) as "receita" | "despesa",
          amountCents: numOrNull(r.amount_cents),
          categoryId: num(r.category_id),
          description: String(r.description ?? ""),
          paymentMethod: (r.payment_method as PaymentMethod | null) ?? null,
          cardLabel: (r.card_label as string | null) ?? null,
          status: String(r.status) as "pago" | "pendente",
        }),
      );
      if (!tpl) throw new Error("Modelo não encontrado.");
      const amount = args.amountCents ?? tpl.amountCents;
      if (!amount) throw new Error("Este modelo não tem valor fixo: informe o valor.");
      const cat = await ownCategory(user.id, tpl.categoryId);
      if (!cat || cat.type !== tpl.type) {
        throw new Error("A categoria deste modelo não existe mais. Edite o modelo.");
      }
      if (tpl.paymentMethod === "Pix" && !isInvestimentos(cat)
          && !args.sourceAnswered) {
        throw new Error("Responda se o dinheiro saiu de alguma caixinha.");
      }
      const source = await validateSourceCaixinha(
        user.id, cat, tpl.type, tpl.paymentMethod,
        args.sourceCaixinhaId ?? null, args.sourceCaixinhaCents ?? null,
        amount,
      );
      if (source.id !== null) await assertEntitlement(user, "caixinhas");
      await assertTransactionRoom(user.id, 1);
      const deltas = new Map<number, number>();
      addEffect(deltas, caixinhaEffectOf({
        type: tpl.type, amountCents: amount, status: tpl.status,
        caixinhaId: null, sourceCaixinhaId: source.id,
        sourceCaixinhaCents: source.cents,
      }), 1);
      const plan = await planCaixinhaDeltas(user.id, deltas, true);
      const now = Date.now();
      const inserted = await queryOne(
        `INSERT INTO transactions
           (user_id, type, amount_cents, date, category_id, description,
            recurring, series_id, status, installment_current,
            installment_total, payment_method, card_label, caixinha_id,
            source_caixinha_id, source_caixinha_cents, trip_id,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, NULL, NULL, ?, ?, NULL, ?, ?, NULL, ?, ?)
         RETURNING id`,
        [user.id, tpl.type, amount,
         args.date ?? saoPauloDateKey(now), tpl.categoryId, tpl.description,
         tpl.status, tpl.paymentMethod, tpl.cardLabel,
         source.id, source.cents, now, now],
        (r) => num(r.id),
      );
      await commitCaixinhaPlan(user.id, plan);
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  ruleSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      pattern: z.string().trim().min(2, "Escreva pelo menos 2 letras do texto.").max(80),
      categoryId: z.number().int().positive(),
      priority: z.number().int().min(0).max(100).default(0),
      active: z.boolean().default(true),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const cat = await ownCategory(user.id, args.categoryId);
      if (!cat) throw new Error("Categoria não encontrada.");
      const now = Date.now();
      if (args.id) {
        const res = await exec(
          `UPDATE category_rules SET pattern = ?, category_id = ?, type = ?,
             priority = ?, active = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`,
          [args.pattern, args.categoryId, cat.type, args.priority,
           args.active ? 1 : 0, now, args.id, user.id],
        );
        if (!Number(res.rowsAffected ?? 0)) throw new Error("Regra não encontrada.");
        return { ok: true, id: args.id };
      }
      const total = await count(
        "SELECT count(*) AS n FROM category_rules WHERE user_id = ?", [user.id],
      );
      if (total >= 100) throw new Error("Limite de 100 regras por conta.");
      const inserted = await queryOne(
        `INSERT INTO category_rules
           (user_id, pattern, category_id, type, priority, active,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [user.id, args.pattern, args.categoryId, cat.type, args.priority,
         args.active ? 1 : 0, now, now],
        (r) => num(r.id),
      );
      await phase4Activity(user, "regra_criada",
        `${args.pattern} → ${cat.name}`, ctx);
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  ruleDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      await exec(
        "DELETE FROM category_rules WHERE id = ? AND user_id = ?",
        [args.id, user.id],
      );
      return { ok: true };
    },
  ),

  ruleApplyExisting: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const rule = await queryOne(
        "SELECT * FROM category_rules WHERE id = ? AND user_id = ?",
        [args.id, user.id],
        (r) => ({ pattern: String(r.pattern),
                  categoryId: num(r.category_id), type: String(r.type) }),
      );
      if (!rule) throw new Error("Regra não encontrada.");
      const cat = await ownCategory(user.id, rule.categoryId);
      if (!cat) throw new Error("A categoria desta regra não existe mais.");
      const rows = await query(
        `SELECT id, description FROM transactions
         WHERE user_id = ? AND type = ? AND category_id <> ?`,
        [user.id, rule.type, rule.categoryId],
        (r) => ({ id: num(r.id), description: String(r.description ?? "") }),
        LARGE_QUERY_TIMEOUT_MS,
      );
      const needle = normalizePhase4(rule.pattern);
      const hits = rows.filter((r) =>
        normalizePhase4(r.description).includes(needle));
      for (const hit of hits.slice(0, 1000)) {
        await exec(
          "UPDATE transactions SET category_id = ?, updated_at = ? WHERE id = ? AND user_id = ?",
          [rule.categoryId, Date.now(), hit.id, user.id],
        );
      }
      return { ok: true, updated: Math.min(hits.length, 1000),
               totalMatched: hits.length };
    },
  ),

  attachmentUpload: defineAction(
    z.object({
      token: tokenField,
      filename: z.string().trim().min(1, "Arquivo sem nome.").max(160),
      // Base64 sem prefixo data:; teto ~2 MB de arquivo.
      base64: z.string().min(1).max(2_900_000, "Comprovante grande demais (máximo de 2 MB)."),
      transactionId: z.number().int().positive().nullable().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      let bytes: Uint8Array;
      try { bytes = fromBase64(args.base64); }
      catch { throw new Error("Arquivo inválido. Tente enviar de novo."); }
      if (bytes.length === 0 || bytes.length > MAX_ATTACHMENT_BYTES) {
        throw new Error("Comprovante grande demais (máximo de 2 MB).");
      }
      const contentType = sniffAttachmentType(bytes);
      if (!contentType) {
        throw new Error("Só aceito foto (JPG, PNG, WebP, GIF) ou PDF como comprovante.");
      }
      if (args.transactionId) {
        const tx = await ownTransaction(user.id, args.transactionId);
        if (!tx) throw new Error("Lançamento não encontrado para anexar.");
      }
      const stats = await queryOne(
        `SELECT count(*) AS n, COALESCE(SUM(byte_size), 0) AS total
         FROM attachments WHERE user_id = ?`,
        [user.id],
        (r) => ({ n: num(r.n), total: num(r.total) }),
      );
      if ((stats?.n ?? 0) >= MAX_ATTACHMENTS_PER_USER) {
        throw new Error(`Limite de ${MAX_ATTACHMENTS_PER_USER} comprovantes por conta.`);
      }
      if ((stats?.total ?? 0) + bytes.length > MAX_ATTACHMENT_TOTAL_BYTES) {
        throw new Error("Espaço de comprovantes cheio (50 MB). Exclua algum antigo.");
      }
      const digest = await crypto.subtle.digest(
        "SHA-256", bytes.buffer as ArrayBuffer,
      );
      const sha = toHex(new Uint8Array(digest));
      const insertedRes = await exec(
        `INSERT INTO attachments
           (user_id, transaction_id, filename, content_type, byte_size,
            sha256, bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [user.id, args.transactionId ?? null,
         args.filename.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 160),
         contentType, bytes.length, sha, bytes, Date.now()],
      );
      const inserted = Number(insertedRes.lastInsertRowid ?? 0);
      await phase4Activity(user, "comprovante_anexado", args.filename, ctx);
      return { ok: true, id: inserted };
    },
  ),

  attachmentDownload: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      // Privado de verdade: só a própria conta, só com sessão.
      const row = await queryOne(
        `SELECT filename, content_type, bytes FROM attachments
         WHERE id = ? AND user_id = ?`,
        [args.id, user.id],
        (r) => ({ filename: String(r.filename),
                  contentType: String(r.content_type), bytes: r.bytes }),
      );
      if (!row) throw new Error("Comprovante não encontrado.");
      const raw = row.bytes;
      let bytes: Uint8Array;
      if (raw instanceof Uint8Array) bytes = raw;
      else if (raw instanceof ArrayBuffer) bytes = new Uint8Array(raw);
      else if (typeof raw === "string") bytes = fromBase64(raw);
      else throw new Error("Comprovante não encontrado.");
      if (sniffAttachmentType(bytes) !== row.contentType) {
        throw new Error("Comprovante não encontrado.");
      }
      return {
        filename: row.filename, contentType: row.contentType,
        base64: toBase64(bytes),
      };
    },
  ),

  attachmentDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      const res = await exec(
        "DELETE FROM attachments WHERE id = ? AND user_id = ?",
        [args.id, user.id],
      );
      if (Number(res.rowsAffected ?? 0)) {
        await phase4Activity(user, "comprovante_excluido", null, ctx);
      }
      return { ok: true };
    },
  ),

  reminderSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      title: z.string().trim().min(1, "Dê um título ao lembrete.").max(120),
      dueDate: dateField,
      kind: z.enum(["geral", "fatura", "meta", "revisao", "conta"])
        .default("geral"),
      note: z.string().trim().max(300).nullable().optional(),
      repeatKind: z.enum(["nenhum", "semanal", "mensal"]).default("nenhum"),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const now = Date.now();
      if (args.id) {
        const res = await exec(
          `UPDATE reminders SET title = ?, due_date = ?, kind = ?, note = ?,
             repeat_kind = ?, notified_for = NULL, updated_at = ?
           WHERE id = ? AND user_id = ?`,
          [args.title, args.dueDate, args.kind, args.note ?? null,
           args.repeatKind, now, args.id, user.id],
        );
        if (!Number(res.rowsAffected ?? 0)) throw new Error("Lembrete não encontrado.");
        return { ok: true, id: args.id };
      }
      const total = await count(
        `SELECT count(*) AS n FROM reminders
         WHERE user_id = ? AND done_at IS NULL`, [user.id],
      );
      if (total >= 100) throw new Error("Limite de 100 lembretes abertos.");
      const inserted = await queryOne(
        `INSERT INTO reminders
           (user_id, title, due_date, kind, note, repeat_kind,
            created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [user.id, args.title, args.dueDate, args.kind, args.note ?? null,
         args.repeatKind, now, now],
        (r) => num(r.id),
      );
      await phase4Activity(user, "lembrete_criado", args.title, ctx);
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  reminderComplete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const row = await queryOne(
        "SELECT * FROM reminders WHERE id = ? AND user_id = ?",
        [args.id, user.id],
        (r) => ({ dueDate: String(r.due_date),
                  repeatKind: String(r.repeat_kind),
                  done: r.done_at !== null && r.done_at !== undefined }),
      );
      if (!row) throw new Error("Lembrete não encontrado.");
      if (row.repeatKind !== "nenhum" && !row.done) {
        const next = row.repeatKind === "semanal"
          ? addDaysKey(row.dueDate, 7)
          : addMonthsToDate(row.dueDate, 1);
        await exec(
          `UPDATE reminders SET due_date = ?, notified_for = NULL,
             updated_at = ? WHERE id = ? AND user_id = ?`,
          [next, Date.now(), args.id, user.id],
        );
        return { ok: true, nextDueDate: next };
      }
      await exec(
        `UPDATE reminders SET done_at = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        [Date.now(), Date.now(), args.id, user.id],
      );
      return { ok: true, nextDueDate: null };
    },
  ),

  reminderDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      await exec(
        "DELETE FROM reminders WHERE id = ? AND user_id = ?",
        [args.id, user.id],
      );
      return { ok: true };
    },
  ),

  familyCreate: defineAction(
    z.object({
      token: tokenField,
      name: z.string().trim().min(1, "Dê um nome ao espaço.").max(60),
      kind: z.enum(["casal", "familia"]).default("familia"),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const total = await count(
        "SELECT count(*) AS n FROM family_spaces WHERE owner_id = ?",
        [user.id],
      );
      if (total >= 10) throw new Error("Limite de 10 espaços compartilhados.");
      const now = Date.now();
      const inserted = await queryOne(
        `INSERT INTO family_spaces (owner_id, name, kind, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?) RETURNING id`,
        [user.id, args.name, args.kind, now, now], (r) => num(r.id),
      );
      const id = inserted ?? 0;
      await exec(
        `INSERT INTO family_members
           (space_id, user_id, role, status, invited_by, created_at, responded_at)
         VALUES (?, ?, 'dono', 'ativo', ?, ?, ?)`,
        [id, user.id, user.id, now, now],
      );
      await phase4Activity(user, "familia_criada", args.name, ctx);
      return { ok: true, id };
    },
  ),

  familyInvite: defineAction(
    z.object({
      token: tokenField, spaceId: z.number().int().positive(),
      username: z.string().trim().min(1, "Informe o @ da pessoa.").max(32),
      role: z.enum(["leitor", "editor"]).default("leitor"),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const { space } = await requireFamily(args.spaceId, user.id, ["dono"]);
      const target = await targetByUsername(args.username, user.id);
      if (!target) {
        throw new Error("Não encontramos uma conta com esse @ para convidar. Confira o @ e tente de novo.");
      }
      const existing = await familyMembership(args.spaceId, target.id);
      if (existing && existing.status === "ativo") {
        throw new Error("Essa pessoa já faz parte do espaço.");
      }
      const members = await count(
        `SELECT count(*) AS n FROM family_members
         WHERE space_id = ? AND status <> 'recusado'`, [args.spaceId],
      );
      if (!existing && members >= 20) {
        throw new Error("Este espaço já tem 20 pessoas.");
      }
      const now = Date.now();
      if (existing) {
        await exec(
          `UPDATE family_members SET role = ?, status = 'pendente',
             invited_by = ?, created_at = ?, responded_at = NULL
           WHERE id = ?`,
          [args.role, user.id, now, existing.id],
        );
      } else {
        await exec(
          `INSERT INTO family_members
             (space_id, user_id, role, status, invited_by, created_at)
           VALUES (?, ?, ?, 'pendente', ?, ?)`,
          [args.spaceId, target.id, args.role, user.id, now],
        );
      }
      await notifyUser(target.id, {
        type: "family_invite", title: "Convite compartilhado",
        message: `${atHandle(user.username, user.name)} te convidou para `
          + `o espaço “${space.name}” como ${args.role}.`,
        linkKind: "family", linkId: args.spaceId,
      });
      await phase4Activity(user, "familia_convite", space.name, ctx);
      return { ok: true };
    },
  ),

  familyRespond: defineAction(
    z.object({
      token: tokenField, spaceId: z.number().int().positive(),
      accept: z.boolean(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const member = await familyMembership(args.spaceId, user.id);
      if (!member || member.status !== "pendente") {
        throw new Error("Convite não encontrado.");
      }
      await exec(
        `UPDATE family_members SET status = ?, responded_at = ?
         WHERE id = ?`,
        [args.accept ? "ativo" : "recusado", Date.now(), member.id],
      );
      const space = await queryOne(
        "SELECT owner_id, name FROM family_spaces WHERE id = ?",
        [args.spaceId],
        (r) => ({ ownerId: num(r.owner_id), name: String(r.name) }),
      );
      if (space) {
        await notifyUser(space.ownerId, {
          type: "family_invite", title: "Convite compartilhado",
          message: args.accept
            ? `${atHandle(user.username, user.name)} aceitou entrar em “${space.name}”.`
            : `${atHandle(user.username, user.name)} recusou o convite de “${space.name}”.`,
          linkKind: "family", linkId: args.spaceId,
        });
      }
      return { ok: true, status: args.accept ? "ativo" : "recusado" };
    },
  ),

  familySetRole: defineAction(
    z.object({
      token: tokenField, spaceId: z.number().int().positive(),
      memberId: z.number().int().positive(),
      role: z.enum(["leitor", "editor"]),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await requireFamily(args.spaceId, user.id, ["dono"]);
      const res = await exec(
        `UPDATE family_members SET role = ?
         WHERE id = ? AND space_id = ? AND role <> 'dono'`,
        [args.role, args.memberId, args.spaceId],
      );
      if (!Number(res.rowsAffected ?? 0)) throw new Error("Pessoa não encontrada.");
      return { ok: true };
    },
  ),

  familyRemoveMember: defineAction(
    z.object({
      token: tokenField, spaceId: z.number().int().positive(),
      memberId: z.number().int().positive(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const { member } = await requireFamily(args.spaceId, user.id);
      // Dono remove qualquer um (menos a si); membro sai sozinho.
      if (member.role !== "dono" && member.id !== args.memberId) {
        throw new Error("Só o dono do espaço remove outras pessoas.");
      }
      if (member.role === "dono" && member.id === args.memberId) {
        throw new Error("O dono não sai do próprio espaço: exclua o espaço se quiser encerrar.");
      }
      await exec(
        "DELETE FROM family_members WHERE id = ? AND space_id = ?",
        [args.memberId, args.spaceId],
      );
      return { ok: true };
    },
  ),

  familyDelete: defineAction(
    z.object({ token: tokenField, spaceId: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      await requireFamily(args.spaceId, user.id, ["dono"]);
      await batchExec([
        { sql: "DELETE FROM family_entries WHERE space_id = ?",
          args: [args.spaceId] },
        { sql: "DELETE FROM family_members WHERE space_id = ?",
          args: [args.spaceId] },
        { sql: "DELETE FROM family_spaces WHERE id = ? AND owner_id = ?",
          args: [args.spaceId, user.id] },
      ]);
      return { ok: true };
    },
  ),

  familyEntryCreate: defineAction(
    z.object({
      token: tokenField, spaceId: z.number().int().positive(),
      type: typeEnum,
      amountCents: amountField("Informe o valor."),
      description: z.string().trim().max(140).default(""),
      categoryName: z.string().trim().max(60).nullable().optional(),
      date: dateField.optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      await requireFamily(args.spaceId, user.id, ["dono", "editor"]);
      const inserted = await queryOne(
        `INSERT INTO family_entries
           (space_id, created_by, type, amount_cents, description,
            category_name, date, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [args.spaceId, user.id, args.type, args.amountCents,
         args.description, args.categoryName?.trim() || null,
         args.date ?? saoPauloDateKey(Date.now()), Date.now()],
        (r) => num(r.id),
      );
      await exec(
        "UPDATE family_spaces SET updated_at = ? WHERE id = ?",
        [Date.now(), args.spaceId],
      );
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  familyEntryDelete: defineAction(
    z.object({
      token: tokenField, spaceId: z.number().int().positive(),
      entryId: z.number().int().positive(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const { member } = await requireFamily(args.spaceId, user.id);
      const entry = await queryOne(
        "SELECT created_by FROM family_entries WHERE id = ? AND space_id = ?",
        [args.entryId, args.spaceId], (r) => num(r.created_by),
      );
      if (!entry) throw new Error("Lançamento do espaço não encontrado.");
      if (member.role !== "dono" && entry !== user.id) {
        throw new Error("Só quem lançou (ou o dono) apaga este lançamento.");
      }
      await exec(
        "DELETE FROM family_entries WHERE id = ? AND space_id = ?",
        [args.entryId, args.spaceId],
      );
      return { ok: true };
    },
  ),

  splitGroupCreate: defineAction(
    z.object({
      token: tokenField,
      name: z.string().trim().min(1, "Dê um nome ao grupo.").max(60),
      members: z.array(z.string().trim().min(1).max(60))
        .min(1, "Adicione pelo menos uma pessoa além de você.").max(30),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const total = await count(
        "SELECT count(*) AS n FROM split_groups WHERE owner_id = ?",
        [user.id],
      );
      if (total >= 30) throw new Error("Limite de 30 grupos de divisão.");
      const now = Date.now();
      const inserted = await queryOne(
        `INSERT INTO split_groups (owner_id, name, created_at, updated_at)
         VALUES (?, ?, ?, ?) RETURNING id`,
        [user.id, args.name, now, now], (r) => num(r.id),
      );
      const groupId = inserted ?? 0;
      await exec(
        `INSERT INTO split_group_members (group_id, user_id, name, created_at)
         VALUES (?, ?, ?, ?)`,
        [groupId, user.id, user.name, now],
      );
      const seen = new Set([normalizePhase4(user.name)]);
      for (const raw of args.members) {
        const name = raw.trim();
        if (!name || seen.has(normalizePhase4(name))) continue;
        seen.add(normalizePhase4(name));
        // "@fulano" vincula a conta se existir; nome comum fica só nome.
        let memberUserId: number | null = null;
        let display = name;
        if (name.startsWith("@")) {
          const target = await targetByUsername(name, user.id);
          if (target) { memberUserId = target.id; display = target.name; }
        }
        await exec(
          `INSERT INTO split_group_members (group_id, user_id, name, created_at)
           VALUES (?, ?, ?, ?)`,
          [groupId, memberUserId, display.slice(0, 60), now],
        );
        if (memberUserId) {
          await notifyUser(memberUserId, {
            type: "split_group", title: "Grupo de divisão",
            message: `${atHandle(user.username, user.name)} te colocou `
              + `no grupo “${args.name}” para dividir despesas.`,
            linkKind: "split_group", linkId: groupId,
          });
        }
      }
      await phase4Activity(user, "grupo_divisao_criado", args.name, ctx);
      return { ok: true, id: groupId };
    },
  ),

  splitGroupAddMember: defineAction(
    z.object({
      token: tokenField, groupId: z.number().int().positive(),
      name: z.string().trim().min(1, "Informe o nome ou @.").max(60),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const group = await splitGroupAccess(args.groupId, user.id);
      if (group.ownerId !== user.id) {
        throw new Error("Só quem criou o grupo adiciona pessoas.");
      }
      const members = await count(
        "SELECT count(*) AS n FROM split_group_members WHERE group_id = ?",
        [args.groupId],
      );
      if (members >= 31) throw new Error("Grupo cheio (31 pessoas).");
      let memberUserId: number | null = null;
      let display = args.name;
      if (args.name.startsWith("@")) {
        const target = await targetByUsername(args.name, user.id);
        if (target) { memberUserId = target.id; display = target.name; }
      }
      const inserted = await queryOne(
        `INSERT INTO split_group_members (group_id, user_id, name, created_at)
         VALUES (?, ?, ?, ?) RETURNING id`,
        [args.groupId, memberUserId, display.slice(0, 60), Date.now()],
        (r) => num(r.id),
      );
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  splitGroupExpenseCreate: defineAction(
    z.object({
      token: tokenField, groupId: z.number().int().positive(),
      paidByMemberId: z.number().int().positive(),
      description: z.string().trim().min(1, "Descreva a despesa.").max(140),
      amountCents: amountField("Informe o valor da despesa."),
      date: dateField.optional(),
      // Quem entra na divisão; vazio = todo o grupo.
      memberIds: z.array(z.number().int().positive()).max(31).optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      await splitGroupAccess(args.groupId, user.id);
      const members = await query(
        "SELECT id FROM split_group_members WHERE group_id = ? ORDER BY id",
        [args.groupId], (r) => num(r.id),
      );
      if (!members.includes(args.paidByMemberId)) {
        throw new Error("Quem pagou precisa ser do grupo.");
      }
      const participants = args.memberIds?.length
        ? [...new Set(args.memberIds)].filter((id) => members.includes(id))
        : members;
      if (!participants.length) {
        throw new Error("Escolha quem entra nesta divisão.");
      }
      const inserted = await queryOne(
        `INSERT INTO split_group_expenses
           (group_id, paid_by_member_id, description, amount_cents, date,
            created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [args.groupId, args.paidByMemberId, args.description,
         args.amountCents, args.date ?? saoPauloDateKey(Date.now()),
         user.id, Date.now()],
        (r) => num(r.id),
      );
      const expenseId = inserted ?? 0;
      const shares = equalShares(args.amountCents, participants.length);
      for (const [i, memberId] of participants.entries()) {
        await exec(
          `INSERT INTO split_group_shares (expense_id, member_id, share_cents)
           VALUES (?, ?, ?)`,
          [expenseId, memberId, shares[i] ?? 0],
        );
      }
      return { ok: true, id: expenseId };
    },
  ),

  splitGroupSettle: defineAction(
    z.object({
      token: tokenField, groupId: z.number().int().positive(),
      fromMemberId: z.number().int().positive(),
      toMemberId: z.number().int().positive(),
      amountCents: amountField("Informe o valor do acerto."),
      date: dateField.optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      await splitGroupAccess(args.groupId, user.id);
      if (args.fromMemberId === args.toMemberId) {
        throw new Error("O acerto precisa ser entre duas pessoas diferentes.");
      }
      const members = await query(
        "SELECT id FROM split_group_members WHERE group_id = ?",
        [args.groupId], (r) => num(r.id),
      );
      if (!members.includes(args.fromMemberId)
          || !members.includes(args.toMemberId)) {
        throw new Error("As duas pessoas precisam ser do grupo.");
      }
      const inserted = await queryOne(
        `INSERT INTO split_group_settlements
           (group_id, from_member_id, to_member_id, amount_cents, date,
            created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        [args.groupId, args.fromMemberId, args.toMemberId, args.amountCents,
         args.date ?? saoPauloDateKey(Date.now()), user.id, Date.now()],
        (r) => num(r.id),
      );
      return { ok: true, id: inserted ?? 0 };
    },
  ),

  splitGroupDeleteExpense: defineAction(
    z.object({
      token: tokenField, groupId: z.number().int().positive(),
      expenseId: z.number().int().positive(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const group = await splitGroupAccess(args.groupId, user.id);
      if (group.ownerId !== user.id) {
        throw new Error("Só quem criou o grupo apaga despesas dele.");
      }
      await batchExec([
        { sql: "DELETE FROM split_group_shares WHERE expense_id = ?",
          args: [args.expenseId] },
        { sql: "DELETE FROM split_group_expenses WHERE id = ? AND group_id = ?",
          args: [args.expenseId, args.groupId] },
      ]);
      return { ok: true };
    },
  ),

  splitGroupDelete: defineAction(
    z.object({ token: tokenField, groupId: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const group = await splitGroupAccess(args.groupId, user.id);
      if (group.ownerId !== user.id) {
        throw new Error("Só quem criou o grupo pode excluí-lo.");
      }
      await batchExec([
        { sql: `DELETE FROM split_group_shares WHERE expense_id IN
                  (SELECT id FROM split_group_expenses WHERE group_id = ?)`,
          args: [args.groupId] },
        { sql: "DELETE FROM split_group_expenses WHERE group_id = ?",
          args: [args.groupId] },
        { sql: "DELETE FROM split_group_settlements WHERE group_id = ?",
          args: [args.groupId] },
        { sql: "DELETE FROM split_group_members WHERE group_id = ?",
          args: [args.groupId] },
        { sql: "DELETE FROM split_groups WHERE id = ?",
          args: [args.groupId] },
      ]);
      return { ok: true };
    },
  ),

  sharedGoalCreate: defineAction(
    z.object({
      token: tokenField,
      username: z.string().trim().min(1, "Informe o @ da outra pessoa.").max(32),
      title: z.string().trim().min(1, "Dê um nome ao objetivo.").max(120),
      targetCents: amountField("Informe a meta do objetivo."),
      deadline: dateField.nullable().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const pending = await count(
        `SELECT count(*) AS n FROM shared_goals
         WHERE creator_id = ? AND status = 'pendente'`, [user.id],
      );
      if (pending >= 10) {
        throw new Error("Você já tem 10 objetivos aguardando resposta.");
      }
      const target = await targetByUsername(args.username, user.id);
      if (!target) {
        throw new Error("Não encontramos uma conta com esse @ para o objetivo. Confira o @ e tente de novo.");
      }
      const inserted = await queryOne(
        `INSERT INTO shared_goals
           (creator_id, partner_id, title, target_cents, deadline, status,
            created_at)
         VALUES (?, ?, ?, ?, ?, 'pendente', ?) RETURNING id`,
        [user.id, target.id, args.title, args.targetCents,
         args.deadline ?? null, Date.now()],
        (r) => num(r.id),
      );
      const id = inserted ?? 0;
      await notifyUser(target.id, {
        type: "shared_goal", title: "Objetivo a dois",
        message: `${atHandle(user.username, user.name)} te convidou para `
          + `o objetivo “${args.title}” — meta de `
          + `${formatBRL(args.targetCents)} juntos.`,
        linkKind: "shared_goal", linkId: id,
      });
      await phase4Activity(user, "objetivo_dois_criado", args.title, ctx);
      return { ok: true, id, status: "pendente" };
    },
  ),

  sharedGoalRespond: defineAction(
    z.object({
      token: tokenField, id: z.number().int().positive(),
      accept: z.boolean(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const goal = await queryOne(
        "SELECT * FROM shared_goals WHERE id = ? AND partner_id = ?",
        [args.id, user.id],
        (r) => ({ creatorId: num(r.creator_id), title: String(r.title),
                  status: String(r.status) }),
      );
      if (!goal || goal.status !== "pendente") {
        throw new Error("Convite de objetivo não encontrado.");
      }
      await exec(
        "UPDATE shared_goals SET status = ?, responded_at = ? WHERE id = ?",
        [args.accept ? "ativo" : "cancelado", Date.now(), args.id],
      );
      await notifyUser(goal.creatorId, {
        type: "shared_goal", title: "Objetivo a dois",
        message: args.accept
          ? `${atHandle(user.username, user.name)} aceitou o objetivo “${goal.title}”.`
          : `${atHandle(user.username, user.name)} recusou o objetivo “${goal.title}”.`,
        linkKind: "shared_goal", linkId: args.id,
      });
      return { ok: true, status: args.accept ? "ativo" : "cancelado" };
    },
  ),

  sharedGoalContribute: defineAction(
    z.object({
      token: tokenField, id: z.number().int().positive(),
      amountCents: amountField("Informe o valor da contribuição."),
      note: z.string().trim().max(140).nullable().optional(),
      date: dateField.optional(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const goal = await queryOne(
        `SELECT * FROM shared_goals WHERE id = ?
           AND (creator_id = ? OR partner_id = ?)`,
        [args.id, user.id, user.id],
        (r) => ({ creatorId: num(r.creator_id),
                  partnerId: num(r.partner_id), title: String(r.title),
                  targetCents: num(r.target_cents), status: String(r.status) }),
      );
      if (!goal) throw new Error("Objetivo não encontrado.");
      if (goal.status !== "ativo") {
        throw new Error("Este objetivo ainda não foi aceito pela outra pessoa.");
      }
      const inserted = await queryOne(
        `INSERT INTO shared_goal_contributions
           (goal_id, user_id, amount_cents, note, date, created_at)
         VALUES (?, ?, ?, ?, ?, ?) RETURNING id`,
        [args.id, user.id, args.amountCents, args.note ?? null,
         args.date ?? saoPauloDateKey(Date.now()), Date.now()],
        (r) => num(r.id),
      );
      const total = await queryOne(
        `SELECT COALESCE(SUM(amount_cents), 0) AS total
         FROM shared_goal_contributions WHERE goal_id = ?`,
        [args.id], (r) => num(r.total),
      ) ?? 0;
      const otherId = goal.creatorId === user.id
        ? goal.partnerId : goal.creatorId;
      await notifyUser(otherId, {
        type: "shared_goal", title: "Objetivo a dois",
        message: total >= goal.targetCents
          ? `Objetivo “${goal.title}” atingido: ${formatBRL(total)} juntos!`
          : `${atHandle(user.username, user.name)} contribuiu `
            + `${formatBRL(args.amountCents)} para “${goal.title}” `
            + `(${formatBRL(total)} de ${formatBRL(goal.targetCents)}).`,
        linkKind: "shared_goal", linkId: args.id,
      });
      return { ok: true, id: inserted ?? 0, totalCents: total,
               done: total >= goal.targetCents };
    },
  ),

  sharedGoalDeleteContribution: defineAction(
    z.object({
      token: tokenField, contributionId: z.number().int().positive(),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await exec(
        `DELETE FROM shared_goal_contributions
         WHERE id = ? AND user_id = ?`,
        [args.contributionId, user.id],
      );
      return { ok: true };
    },
  ),

  sharedGoalCancel: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args) => {
      const user = await requireUser(args.token);
      const res = await exec(
        `UPDATE shared_goals SET status = 'cancelado'
         WHERE id = ? AND (creator_id = ? OR partner_id = ?)`,
        [args.id, user.id, user.id],
      );
      if (!Number(res.rowsAffected ?? 0)) throw new Error("Objetivo não encontrado.");
      return { ok: true };
    },
  ),

  phase4Ask: defineAction(
    z.object({
      token: tokenField,
      question: z.string().trim().min(2, "Escreva sua pergunta.").max(300),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      await phase4Gate(user);
      const today = saoPauloDateKey(Date.now());
      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ?", [user.id], toCatRow,
      );
      const catById = new Map(cats.map((c) => [c.id, c]));
      const rows = await query(
        `SELECT * FROM transactions WHERE user_id = ?
         ORDER BY date ASC, id ASC`,
        [user.id], toTxRow, LARGE_QUERY_TIMEOUT_MS,
      );
      const paid = rows.filter((r) => r.status === "pago");
      const balance = paid.reduce((s, r) =>
        s + (r.type === "receita" ? r.amountCents : -r.amountCents), 0);
      const pendingExpense = rows
        .filter((r) => r.status === "pendente" && r.type === "despesa")
        .reduce((s, r) => s + r.amountCents, 0);
      const pendingIncome = rows
        .filter((r) => r.status === "pendente" && r.type === "receita")
        .reduce((s, r) => s + r.amountCents, 0);
      const caixinhas = await queryOne(
        `SELECT COALESCE(SUM(net_cents), 0) AS total FROM caixinhas
         WHERE user_id = ?`,
        [user.id], (r) => num(r.total),
      ) ?? 0;
      // Fatura a pagar: compras no crédito pendentes do ciclo atual
      // (aproximação honesta para a resposta; o card mostra o exato).
      const cardPayable = rows
        .filter((r) => r.type === "despesa" && r.status === "pendente"
          && r.paymentMethod === "Cartão de Crédito")
        .reduce((s, r) => s + r.amountCents, 0);
      return answerAssistantQuestion(args.question, {
        today, balanceCents: balance,
        pendingExpenseCents: pendingExpense,
        pendingIncomeCents: pendingIncome,
        caixinhasCents: caixinhas, cardPayableCents: cardPayable,
        rows: rows.map((r) => ({
          type: r.type, amountCents: r.amountCents, date: r.date,
          categoryName: catById.get(r.categoryId)?.name ?? "Sem categoria",
          description: r.description, status: r.status,
          paymentMethod: r.paymentMethod,
        })),
      });
    },
  ),

  phase4Export: defineAction(
    z.object({
      token: tokenField,
      period: z.enum(["mes", "ano", "tudo"]).default("ano"),
      month: monthField.optional(),
      year: z.number().int().min(1970).max(2100).optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await assertEntitlement(user, "exportacao");
      await phase4Gate(user);
      const today = saoPauloDateKey(Date.now());
      const month = args.month ?? today.slice(0, 7);
      const year = args.year ?? Number(today.slice(0, 4));
      const cats = await query(
        "SELECT * FROM categories WHERE user_id = ?", [user.id], toCatRow,
      );
      const catById = new Map(cats.map((c) => [c.id, c]));
      const all = await query(
        `SELECT * FROM transactions WHERE user_id = ?
         ORDER BY date ASC, id ASC`,
        [user.id], toTxRow, LARGE_QUERY_TIMEOUT_MS,
      );
      const rows = all.filter((r) => args.period === "tudo"
        || (args.period === "mes" ? r.date.startsWith(month)
          : r.date.startsWith(String(year))));
      const paid = rows.filter((r) => r.status === "pago");
      const income = paid.filter((r) => r.type === "receita")
        .reduce((s, r) => s + r.amountCents, 0);
      const expense = paid.filter((r) => r.type === "despesa")
        .reduce((s, r) => s + r.amountCents, 0);
      const byCategory = new Map<string, number>();
      for (const r of paid.filter((x) => x.type === "despesa")) {
        const name = catById.get(r.categoryId)?.name ?? "Sem categoria";
        byCategory.set(name, (byCategory.get(name) ?? 0) + r.amountCents);
      }
      const byMonth = new Map<string, { income: number; expense: number }>();
      for (const r of paid) {
        const key = r.date.slice(0, 7);
        const item = byMonth.get(key) ?? { income: 0, expense: 0 };
        if (r.type === "receita") item.income += r.amountCents;
        else item.expense += r.amountCents;
        byMonth.set(key, item);
      }
      await phase4Activity(user, "exportacao_premium",
        args.period === "mes" ? month : args.period === "ano"
          ? String(year) : "tudo", ctx);
      return {
        period: args.period, month, year,
        ownerName: user.name,
        generatedAt: new Date().toISOString(),
        summary: {
          incomeCents: income, expenseCents: expense,
          netCents: income - expense, count: rows.length,
          pendingCents: rows.filter((r) => r.status === "pendente")
            .reduce((s, r) => s + (r.type === "despesa"
              ? r.amountCents : -r.amountCents), 0),
        },
        categories: [...byCategory.entries()]
          .map(([name, totalCents]) => ({ name, totalCents }))
          .sort((a, b) => b.totalCents - a.totalCents),
        months: [...byMonth.entries()].sort()
          .map(([key, v]) => ({ month: key, incomeCents: v.income,
                                expenseCents: v.expense,
                                netCents: v.income - v.expense })),
        rows: rows.map((r) => ({
          date: r.date, type: r.type,
          categoryName: catById.get(r.categoryId)?.name ?? "Sem categoria",
          description: r.description, amountCents: r.amountCents,
          status: r.status, paymentMethod: r.paymentMethod,
          cardLabel: r.cardLabel,
          installmentCurrent: r.installmentCurrent,
          installmentTotal: r.installmentTotal,
        })),
      };
    },
  ),

  /* ---------- Expansão Meryw ---------- */

  expansionOverview: defineAction(
    z.object({ token: tokenField }),
    async (args) => {
      const user = await requireUser(args.token);
      await ensureDefaults(user.id);
      const { entitlements } = await effectiveEntitlements(user);
      const locked = user.role !== "admin" && !entitlements.expansao;
      const ctx = await loadExpansionContext(user);
      return expansionOverviewData(user, ctx, locked);
    },
  ),

  expansionSave: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      kind: z.enum(EXPANSION_KINDS),
      title: z.string().max(200).optional(),
      amountCents: z.number().int().min(0).max(MAX_CENTS).nullable().optional(),
      secondaryCents: z.number().int().min(0).max(MAX_CENTS).nullable().optional(),
      quantity: z.number().min(0).max(1_000_000_000).nullable().optional(),
      date: z.string().max(10).nullable().optional(),
      dueDate: z.string().max(10).nullable().optional(),
      status: z.string().max(30).nullable().optional(),
      category: z.string().max(120).nullable().optional(),
      note: z.string().max(800).nullable().optional(),
      meta: z.record(z.string(), z.unknown()).nullable().optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await expansionGate(user);
      const kind = args.kind as ExpansionKind;
      const data = normalizeExpansionRecord(kind, {
        title: args.title,
        amountCents: args.amountCents,
        secondaryCents: args.secondaryCents,
        quantity: args.quantity,
        date: args.date,
        dueDate: args.dueDate,
        status: args.status,
        category: args.category,
        note: args.note,
        meta: (args.meta ?? {}) as ExpansionMeta,
      });
      // Referências dentro do meta precisam ser da própria conta.
      const attachmentId = typeof data.meta.attachmentId === "number"
        ? data.meta.attachmentId : null;
      if (attachmentId) {
        const found = await count(
          "SELECT count(*) AS n FROM attachments WHERE id = ? AND user_id = ?",
          [attachmentId, user.id],
        );
        if (!found) throw new Error("Comprovante não encontrado na sua conta.");
      }
      const clientId = typeof data.meta.clientId === "number"
        ? data.meta.clientId : null;
      if (clientId) {
        const found = await count(
          `SELECT count(*) AS n FROM expansion_records
           WHERE id = ? AND user_id = ? AND kind = 'client'`,
          [clientId, user.id],
        );
        if (!found) throw new Error("Cliente não encontrado na sua conta.");
      }
      const now = Date.now();
      let id = args.id ?? null;
      if (!id && (kind === "roundup_setting" || kind === "mei_profile")) {
        id = await queryOne(
          `SELECT id FROM expansion_records
           WHERE user_id = ? AND kind = ? ORDER BY id ASC LIMIT 1`,
          [user.id, kind], (r) => num(r.id),
        );
      }
      if (!id && kind === "mood_budget") {
        const mood = typeof data.meta.mood === "string" ? data.meta.mood : "";
        const rows = await loadExpansionRecords(user.id);
        id = rows.find((r) => r.kind === "mood_budget"
          && r.meta.mood === mood)?.id ?? null;
      }
      if (id) {
        const existing = await queryOne(
          "SELECT kind FROM expansion_records WHERE id = ? AND user_id = ?",
          [id, user.id], (r) => String(r.kind),
        );
        if (!existing) throw new Error("Registro não encontrado.");
        if (existing !== kind) {
          throw new Error("Este registro é de outro tipo e não pode mudar de tipo.");
        }
        await exec(
          `UPDATE expansion_records SET title = ?, amount_cents = ?,
             secondary_cents = ?, quantity = ?, date = ?, due_date = ?,
             status = ?, category = ?, note = ?, meta = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`,
          [data.title, data.amountCents, data.secondaryCents,
           data.quantity, data.date, data.dueDate, data.status,
           data.category, data.note, JSON.stringify(data.meta), now,
           id, user.id],
        );
      } else {
        const total = await count(
          "SELECT count(*) AS n FROM expansion_records WHERE user_id = ?",
          [user.id],
        );
        if (total >= EXPANSION_MAX_PER_USER) {
          throw new Error("Você atingiu o limite de registros da Expansão Meryw. Apague algum registro antigo para continuar.");
        }
        const sameKind = await count(
          `SELECT count(*) AS n FROM expansion_records
           WHERE user_id = ? AND kind = ?`,
          [user.id, kind],
        );
        if (sameKind >= EXPANSION_MAX_PER_KIND) {
          throw new Error("Você atingiu o limite deste tipo de registro. Apague algum antigo para continuar.");
        }
        const inserted = await exec(
          `INSERT INTO expansion_records
             (user_id, kind, title, amount_cents, secondary_cents, quantity,
              date, due_date, status, category, note, meta, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           RETURNING id`,
          [user.id, kind, data.title, data.amountCents,
           data.secondaryCents, data.quantity, data.date, data.dueDate,
           data.status, data.category, data.note,
           JSON.stringify(data.meta), now, now],
        );
        id = num(inserted.rows[0]?.id);
      }
      await logAudit(user, "expansao_salvar", `${kind}:${data.title}`, ctx);
      const record = await queryOne(
        "SELECT * FROM expansion_records WHERE id = ? AND user_id = ?",
        [id, user.id], toExpansionRecord,
      );
      return { ok: true, id, record };
    },
  ),

  expansionDelete: defineAction(
    z.object({ token: tokenField, id: z.number().int().positive() }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      // Apagar o que já existe nunca é barrado por plano.
      const deleted = await exec(
        `DELETE FROM expansion_records WHERE id = ? AND user_id = ?
         RETURNING id`,
        [args.id, user.id],
      );
      if (!deleted.rows.length) throw new Error("Registro não encontrado.");
      await logAudit(user, "expansao_excluir", String(args.id), ctx);
      return { ok: true };
    },
  ),

  expansionAction: defineAction(
    z.object({
      token: tokenField,
      id: z.number().int().positive().nullable().optional(),
      operation: z.enum([
        "toggle", "contribute", "increment", "apply_roundup",
        "snapshot", "receipt",
      ]),
      amountCents: z.number().int().positive().max(MAX_CENTS).optional(),
      person: z.string().max(80).optional(),
      note: z.string().max(300).optional(),
    }),
    async (args, ctx) => {
      const user = await requireUser(args.token);
      await expansionGate(user);
      const today = saoPauloDateKey(Date.now());
      const now = Date.now();

      if (args.operation === "snapshot") {
        const context = await loadExpansionContext(user);
        const walletCents = context.records
          .filter((r) => r.kind === "wallet_asset")
          .reduce((s, r) => s + r.amountCents, 0);
        const totalCents = context.balanceCents
          + context.caixinhasCents + walletCents;
        const existing = context.records.find((r) =>
          r.kind === "wealth_snapshot" && r.date === today);
        const meta = {
          balanceCents: context.balanceCents,
          caixinhasCents: context.caixinhasCents,
          walletCents,
        };
        if (existing) {
          await exec(
            `UPDATE expansion_records SET amount_cents = ?, meta = ?,
               updated_at = ? WHERE id = ? AND user_id = ?`,
            [totalCents, JSON.stringify(meta), now, existing.id, user.id],
          );
          return { ok: true, id: existing.id, totalCents, updated: true };
        }
        const inserted = await exec(
          `INSERT INTO expansion_records
             (user_id, kind, title, amount_cents, secondary_cents, quantity,
              date, due_date, status, category, note, meta, created_at, updated_at)
           VALUES (?, 'wealth_snapshot', ?, ?, 0, 0, ?, NULL, 'ativo', '', '', ?, ?, ?)
           RETURNING id`,
          [user.id, `Foto de ${today.split("-").reverse().join("/")}`,
           totalCents, today, JSON.stringify(meta), now, now],
        );
        await logAudit(user, "expansao_foto_patrimonio", today, ctx);
        return { ok: true, id: num(inserted.rows[0]?.id), totalCents };
      }

      if (args.operation === "apply_roundup") {
        const context = await loadExpansionContext(user);
        const habits = challengesAndRoundups(
          context.records, context.transactions, today);
        if (!habits.roundup.enabled) {
          throw new Error("O arredondamento automático está desligado.");
        }
        if (habits.roundup.appliedThisMonth) {
          throw new Error("O arredondamento deste mês já foi aplicado ao cofre.");
        }
        if (habits.roundup.potentialCents <= 0) {
          throw new Error("Ainda não há troco para arredondar neste mês.");
        }
        const setting = context.records.find((r) =>
          r.kind === "roundup_setting");
        const goalRecordId = typeof setting?.meta.goalRecordId === "number"
          ? setting.meta.goalRecordId : null;
        const inserted = await exec(
          `INSERT INTO expansion_records
             (user_id, kind, title, amount_cents, secondary_cents, quantity,
              date, due_date, status, category, note, meta, created_at, updated_at)
           VALUES (?, 'roundup_entry', ?, ?, 0, 0, ?, NULL, 'ativo', ?, '', ?, ?, ?)
           RETURNING id`,
          [user.id, `Arredondamentos de ${habits.roundup.month}`,
           habits.roundup.potentialCents, today,
           habits.roundup.goalTitle,
           JSON.stringify({
             month: habits.roundup.month,
             stepCents: habits.roundup.stepCents,
             goalRecordId,
           }), now, now],
        );
        if (goalRecordId) {
          const goal = context.records.find((r) =>
            r.id === goalRecordId && r.kind === "dream_goal");
          if (goal) {
            const current = (typeof goal.meta.currentCents === "number"
              ? goal.meta.currentCents : 0) + habits.roundup.potentialCents;
            await exec(
              `UPDATE expansion_records SET meta = ?, updated_at = ?
               WHERE id = ? AND user_id = ?`,
              [JSON.stringify({ ...goal.meta, currentCents: current }),
               now, goal.id, user.id],
            );
          }
        }
        await logAudit(user, "expansao_arredondamento",
          habits.roundup.month, ctx);
        return {
          ok: true, id: num(inserted.rows[0]?.id),
          amountCents: habits.roundup.potentialCents,
        };
      }

      if (!args.id) throw new Error("Escolha o registro.");
      const record = await queryOne(
        "SELECT * FROM expansion_records WHERE id = ? AND user_id = ?",
        [args.id, user.id], toExpansionRecord,
      );
      if (!record) throw new Error("Registro não encontrado.");

      if (args.operation === "receipt") {
        if (record.kind !== "receivable" && record.kind !== "client") {
          throw new Error("O recibo nasce de um recebível ou cliente.");
        }
        const year = today.slice(0, 4);
        const countYear = await count(
          `SELECT count(*) AS n FROM expansion_records
           WHERE user_id = ? AND kind = 'receipt' AND date LIKE ?`,
          [user.id, `${year}-%`],
        );
        const number = `${year}-${String(countYear + 1).padStart(4, "0")}`;
        const amountCents = args.amountCents ?? record.amountCents;
        if (!amountCents || amountCents <= 0) {
          throw new Error("Informe o valor do recibo.");
        }
        const payer = record.kind === "client"
          ? record.title
          : (typeof record.meta.clientName === "string"
            && record.meta.clientName
            ? record.meta.clientName : record.title);
        const service = record.kind === "receivable"
          ? record.title : (args.note?.trim() || "Serviço prestado");
        const inserted = await exec(
          `INSERT INTO expansion_records
             (user_id, kind, title, amount_cents, secondary_cents, quantity,
              date, due_date, status, category, note, meta, created_at, updated_at)
           VALUES (?, 'receipt', ?, ?, 0, 0, ?, NULL, 'ativo', ?, ?, ?, ?, ?)
           RETURNING id`,
          [user.id, `Recibo ${number}`, amountCents, today, payer,
           service,
           JSON.stringify({
             number, payer, service, sourceRecordId: record.id,
             issuer: user.name,
           }), now, now],
        );
        await logAudit(user, "expansao_recibo", number, ctx);
        return {
          ok: true, id: num(inserted.rows[0]?.id),
          receipt: {
            number, issuer: user.name, payer, service,
            amountCents, date: today,
          },
        };
      }

      const meta: ExpansionMeta = { ...record.meta };
      let status = record.status;
      let date = record.date;
      if (args.operation === "toggle") {
        const toggles: Partial<Record<ExpansionKind, [string, string]>> = {
          shopping_item: ["pendente", "comprado"],
          maintenance: ["pendente", "feito"],
          house_bill: ["ativa", "pausada"],
          challenge: ["ativo", "concluido"],
          dream_goal: ["ativo", "concluido"],
          dividend: ["previsto", "recebido"],
          ir_doc: ["pendente", "guardado"],
          receivable: ["aberto", "recebido"],
          client: ["ativo", "inativo"],
          miles: ["ativo", "usado"],
          travel_pot: ["ativo", "concluido"],
        };
        const pair = toggles[record.kind];
        if (!pair) throw new Error("Este registro não tem concluir/reabrir.");
        status = status === pair[1] ? pair[0] : pair[1];
        if (record.kind === "receivable" && status === "recebido") {
          date = today;
        }
        if (record.kind === "maintenance" && status === "feito") {
          date = today;
        }
      } else if (args.operation === "contribute") {
        const amount = args.amountCents ?? 0;
        if (amount <= 0) throw new Error("Informe quanto entrou.");
        if (record.kind === "travel_pot") {
          const contributions = Array.isArray(meta.contributions)
            ? meta.contributions : [];
          contributions.push({
            person: (args.person ?? user.name).trim().slice(0, 80) || user.name,
            amountCents: amount, date: today,
          });
          meta.contributions = contributions.slice(-200);
          const total = contributions.reduce<number>((sum, item) => {
            const row = item as { amountCents?: unknown };
            return sum + (typeof row.amountCents === "number"
              ? row.amountCents : 0);
          }, 0);
          if (record.amountCents > 0 && total >= record.amountCents) {
            status = "concluido";
          }
        } else if (record.kind === "dream_goal") {
          const current = (typeof meta.currentCents === "number"
            ? meta.currentCents : 0) + amount;
          meta.currentCents = current;
          if (record.amountCents > 0 && current >= record.amountCents) {
            status = "concluido";
          }
        } else if (record.kind === "challenge") {
          const progress = (typeof meta.progressCents === "number"
            ? meta.progressCents : 0) + amount;
          meta.progressCents = progress;
          if (record.amountCents > 0 && progress >= record.amountCents) {
            status = "concluido";
          }
        } else {
          throw new Error("Contribuir vale para cofrinho de viagem, meta de sonho ou desafio.");
        }
      } else if (args.operation === "increment") {
        if (record.kind !== "challenge") {
          throw new Error("Avançar vale para desafios.");
        }
        const completed = (typeof meta.completedUnits === "number"
          ? meta.completedUnits : 0) + 1;
        meta.completedUnits = completed;
        if (meta.challengeKind === "52_semanas") {
          meta.progressCents = (typeof meta.progressCents === "number"
            ? meta.progressCents : 0) + Math.min(52, completed) * 100;
          if (completed >= 52) status = "concluido";
        } else if (args.amountCents) {
          meta.progressCents = (typeof meta.progressCents === "number"
            ? meta.progressCents : 0) + args.amountCents;
        }
        const targetUnits = typeof meta.targetUnits === "number"
          ? meta.targetUnits : 30;
        if (meta.challengeKind !== "52_semanas"
          && completed >= targetUnits) {
          status = "concluido";
        }
      }
      await exec(
        `UPDATE expansion_records SET status = ?, date = ?, meta = ?,
           updated_at = ? WHERE id = ? AND user_id = ?`,
        [status, date, JSON.stringify(meta), now, record.id, user.id],
      );
      await logAudit(user, `expansao_${args.operation}`,
        `${record.kind}:${record.title}`, ctx);
      return { ok: true, id: record.id, status };
    },
  ),

  expansionRetrospective: defineAction(
    z.object({
      token: tokenField,
      year: z.string().regex(/^\d{4}$/, "Ano inválido."),
    }),
    async (args) => {
      const user = await requireUser(args.token);
      const ctx = await loadExpansionContext(user);
      const walletCents = ctx.records
        .filter((r) => r.kind === "wallet_asset")
        .reduce((s, r) => s + r.amountCents, 0);
      return annualRetrospective(ctx.transactions, args.year, {
        caixinhasCents: ctx.caixinhasCents,
        walletCents,
      });
    },
  ),

};

/** Executa uma ação pelo nome, garantindo o schema antes. O token da
    sessão vem do cookie httpOnly (api/index.ts injeta em ctx); um
    token explícito no corpo continua aceito para migrar sessões da
    versão antiga (localStorage) sem deslogar ninguém. */
export async function runAction(
  action: string, args: unknown, ctx: ActionContext = { ip: "desconhecido" },
): Promise<unknown> {
  // hasOwn: "constructor"/"toString"/"__proto__" etc. não são ações
  // (sem isso, actions[action] herdava do protótipo de Object).
  const handler = Object.hasOwn(actions, action) ? actions[action] : undefined;
  if (!handler) throw new Error("Ação desconhecida.");
  await withDbTimeout(ensureSchema(), LARGE_QUERY_TIMEOUT_MS);
  let finalArgs = args;
  if (ctx.sessionToken && args && typeof args === "object" && !Array.isArray(args)) {
    const obj = args as Record<string, unknown>;
    if (typeof obj.token !== "string" || obj.token.length === 0) {
      finalArgs = { ...obj, token: ctx.sessionToken };
    }
  }
  // Modo manutenção: só admin usa o painel. Entrar/sair e consultar
  // o estado continuam liberados (o admin precisa logar para
  // desligar; o não-admin cai na tela de manutenção). Qualquer
  // outra ação de visitante ou usuário comum é recusada aqui,
  // antes de chegar na ação — inclusive leitura pública e registro.
  const MAINTENANCE_FREE = new Set([
    "getAuthState", "login", "loginTotp",
    "passkeyLoginOptions", "passkeyLogin", "logout", "publicStatus",
  ]);
  if (!MAINTENANCE_FREE.has(action) && await maintenanceEnabled()) {
    const token = finalArgs && typeof finalArgs === "object"
      && !Array.isArray(finalArgs)
      ? (finalArgs as Record<string, unknown>).token : undefined;
    const user = await userFromToken(
      typeof token === "string" ? token : undefined,
    );
    if (!user || user.role !== "admin") {
      throw new Error(MAINTENANCE_MESSAGE);
    }
  }
  const result = await handler(finalArgs as never, ctx);
  // Máscara do painel público: vale a geral do admin OU a da
  // própria conta (resolveReadUser já decidiu e marcou o
  // resultado). O visitante recebe os valores zerados do servidor
  // e a tela mostra •••. No próprio painel logado, nada muda.
  if ((action === "getDashboard" || action === "getYearReview"
      || action === "listCaixinhas")
    && result && typeof result === "object"
    && (result as { readOnly?: unknown }).readOnly === true
    && (result as { maskedValues?: unknown }).maskedValues === true) {
    return { ...maskMoneyValues(result as Record<string, unknown>), maskedValues: true };
  }
  return result;
}
