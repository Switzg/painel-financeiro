/* Expansão Meryw (sugestões aprovadas 1–15, 18–30, 33–47 e
   98–100): lógica pura, sem banco e sem dependências do Node, para
   ser testável isolada e reusável na tela. Os registros novos vivem
   numa tabela única (expansion_records) com tipo + campos comuns +
   meta validado; nada aqui movimenta dinheiro de verdade, acessa
   banco/cartão ou afirma regra oficial vigente — valores de IR/MEI
   são parâmetros editáveis informados pela pessoa. */

export const EXPANSION_KINDS = [
  "card_offer", "miles", "travel_pot", "shopping_item", "price_obs",
  "fuel", "maintenance", "house_bill", "challenge", "roundup_setting",
  "roundup_entry", "dream_goal", "wealth_snapshot", "wallet_asset",
  "dividend", "ir_doc", "ir_deduction", "mei_profile", "mei_revenue",
  "client", "receivable", "receipt", "mood_entry", "mood_budget",
] as const;
export type ExpansionKind = (typeof EXPANSION_KINDS)[number];

export type ExpansionMetaValue =
  | string | number | boolean | null
  | ExpansionMetaValue[]
  | { [key: string]: ExpansionMetaValue };
export type ExpansionMeta = Record<string, ExpansionMetaValue>;

export type ExpansionRecordInput = {
  title?: string;
  amountCents?: number | null;
  secondaryCents?: number | null;
  quantity?: number | null;
  date?: string | null;
  dueDate?: string | null;
  status?: string | null;
  category?: string | null;
  note?: string | null;
  meta?: ExpansionMeta | null;
};

export type ExpansionRecord = {
  id: number;
  kind: ExpansionKind;
  title: string;
  amountCents: number;
  secondaryCents: number;
  quantity: number;
  date: string | null;
  dueDate: string | null;
  status: string;
  category: string;
  note: string;
  meta: ExpansionMeta;
  createdAt: string;
  updatedAt: string;
};

export type ExpansionTx = {
  id: number;
  type: "receita" | "despesa";
  amountCents: number;
  date: string;
  categoryName: string;
  description: string;
  status: "pago" | "pendente";
  paymentMethod: string | null;
  createdAt: number;
};

const MAX_CENTS = 10_000_000_000;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function isExpansionKind(value: unknown): value is ExpansionKind {
  return typeof value === "string"
    && (EXPANSION_KINDS as readonly string[]).includes(value);
}

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const [y = 0, m = 0, d = 0] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1
    && dt.getUTCDate() === d;
}

export function addDaysKey(date: string, days: number): string {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function diffDaysKey(from: string, to: string): number {
  const parse = (v: string) => {
    const [y = 0, m = 1, d = 1] = v.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((parse(to) - parse(from)) / 86_400_000);
}

function cleanText(value: unknown, max: number): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function cleanMetaValue(value: unknown, depth: number): ExpansionMetaValue {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || Math.abs(value) > 1e12) {
      throw new Error("Número inválido no registro.");
    }
    return Math.round(value * 1_000_000) / 1_000_000;
  }
  if (typeof value === "string") return value.trim().slice(0, 500);
  if (Array.isArray(value)) {
    if (depth >= 3 || value.length > 100) {
      throw new Error("Lista grande demais no registro.");
    }
    return value.map((item) => cleanMetaValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    if (depth >= 3) throw new Error("Registro detalhado demais.");
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > 40) throw new Error("Registro com campos demais.");
    const out: Record<string, ExpansionMetaValue> = {};
    for (const [key, item] of entries) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(key)
        || key === "__proto__" || key === "constructor"
        || key === "prototype") {
        throw new Error("Campo inválido no registro.");
      }
      out[key] = cleanMetaValue(item, depth + 1);
    }
    return out;
  }
  throw new Error("Valor inválido no registro.");
}

export function cleanExpansionMeta(value: unknown): ExpansionMeta {
  if (value === null || value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Detalhes do registro inválidos.");
  }
  const out = cleanMetaValue(value, 0) as ExpansionMeta;
  if (JSON.stringify(out).length > 8_000) {
    throw new Error("Detalhes do registro grandes demais.");
  }
  return out;
}

const STATUS_BY_KIND: Partial<Record<ExpansionKind, string[]>> = {
  shopping_item: ["pendente", "comprado"],
  maintenance: ["pendente", "feito"],
  house_bill: ["ativa", "pausada"],
  challenge: ["ativo", "concluido", "pausado"],
  dream_goal: ["ativo", "concluido", "pausado"],
  dividend: ["previsto", "recebido"],
  ir_doc: ["pendente", "guardado"],
  receivable: ["aberto", "recebido", "cancelado"],
  client: ["ativo", "inativo"],
  miles: ["ativo", "usado", "vencido"],
  travel_pot: ["ativo", "concluido"],
};

const DEFAULT_STATUS: Partial<Record<ExpansionKind, string>> = {
  shopping_item: "pendente",
  maintenance: "pendente",
  house_bill: "ativa",
  challenge: "ativo",
  dream_goal: "ativo",
  dividend: "previsto",
  ir_doc: "pendente",
  receivable: "aberto",
  client: "ativo",
  miles: "ativo",
  travel_pot: "ativo",
};

function centsField(value: unknown, label: string, requiredPositive = false): number {
  if (value === null || value === undefined || value === "") {
    if (requiredPositive) throw new Error(`Informe ${label}.`);
    return 0;
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > MAX_CENTS
    || (requiredPositive && n <= 0)) {
    throw new Error(`Valor inválido em ${label}.`);
  }
  return n;
}

function quantityField(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000_000) {
    throw new Error("Quantidade inválida.");
  }
  return Math.round(n * 1000) / 1000;
}

function metaNumber(meta: ExpansionMeta, key: string): number {
  const value = meta[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function metaText(meta: ExpansionMeta, key: string): string {
  const value = meta[key];
  return typeof value === "string" ? value : "";
}

/** Valida e normaliza um registro da expansão. A mesma função vale
    para criar e editar; o servidor nunca grava meta sem passar aqui. */
export function normalizeExpansionRecord(
  kind: ExpansionKind,
  input: ExpansionRecordInput,
): Required<Omit<ExpansionRecordInput, "meta">> & { meta: ExpansionMeta } {
  const meta = cleanExpansionMeta(input.meta ?? {});
  let title = cleanText(input.title, 140);
  if (!title && kind === "roundup_setting") title = "Arredondamento automático";
  if (!title && kind === "mei_profile") title = "Meu MEI";
  if (!title && kind === "mood_budget") {
    title = cleanText(meta.mood, 40) || "Orçamento por humor";
  }
  if (!title) throw new Error("Informe um nome para o registro.");

  const amountRequired = [
    "shopping_item", "price_obs", "fuel", "house_bill", "dream_goal",
    "wallet_asset", "dividend", "ir_deduction", "mei_revenue",
    "receivable", "receipt", "mood_entry", "roundup_entry",
  ].includes(kind);
  const amountCents = centsField(input.amountCents, "o valor", amountRequired);
  const secondaryCents = centsField(input.secondaryCents, "o segundo valor");
  const quantity = quantityField(input.quantity);
  const date = input.date ? String(input.date) : null;
  const dueDate = input.dueDate ? String(input.dueDate) : null;
  if (date && !isValidDateKey(date)) throw new Error("Data inválida.");
  if (dueDate && !isValidDateKey(dueDate)) {
    throw new Error("Data de vencimento inválida.");
  }
  const allowed = STATUS_BY_KIND[kind];
  const status = cleanText(input.status, 30)
    || DEFAULT_STATUS[kind] || "ativo";
  if (allowed && !allowed.includes(status)) {
    throw new Error("Situação inválida para este registro.");
  }
  const category = cleanText(input.category, 80);
  const note = cleanText(input.note, 500);

  // Regras próprias que evitam registro sem sentido.
  if (kind === "miles" && quantity <= 0) {
    throw new Error("Informe quantas milhas/pontos você tem.");
  }
  if (kind === "fuel" && (quantity <= 0 || metaNumber(meta, "odometerKm") <= 0)) {
    throw new Error("Informe litros e quilometragem do abastecimento.");
  }
  if (kind === "wallet_asset") {
    const target = metaNumber(meta, "targetPercent");
    if (target < 0 || target > 100) {
      throw new Error("A alocação ideal precisa ficar entre 0% e 100%.");
    }
  }
  if (kind === "roundup_setting") {
    const step = metaNumber(meta, "stepCents");
    if (![100, 500, 1000, 2000].includes(step)) {
      throw new Error("Escolha arredondar para R$ 1, R$ 5, R$ 10 ou R$ 20.");
    }
  }
  if (kind === "mood_entry") {
    const mood = metaText(meta, "mood");
    if (!["feliz", "calmo", "cansado", "ansioso", "triste", "animado"]
      .includes(mood)) {
      throw new Error("Escolha como você estava se sentindo.");
    }
    const hour = metaNumber(meta, "hour");
    if (hour < 0 || hour > 23) throw new Error("Hora inválida.");
  }
  if (kind === "mood_budget" && !metaText(meta, "mood")) {
    throw new Error("Escolha o humor deste orçamento.");
  }
  if (kind === "challenge") {
    const challengeKind = metaText(meta, "challengeKind");
    if (!["52_semanas", "sem_delivery", "guardar_troco"]
      .includes(challengeKind)) {
      throw new Error("Escolha o tipo de desafio.");
    }
  }
  if (kind === "mei_profile") {
    const limit = metaNumber(meta, "annualLimitCents");
    const das = metaNumber(meta, "dasCents");
    if (limit < 0 || limit > MAX_CENTS || das < 0 || das > MAX_CENTS) {
      throw new Error("Confira o limite anual e o valor do DAS informados.");
    }
  }

  return {
    title, amountCents, secondaryCents, quantity, date, dueDate,
    status, category, note, meta,
  };
}

/* ---------------- Calculadoras puras ---------------- */

function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`${label} inválido.`);
  return value;
}
function clampMonths(months: number): number {
  const n = Math.round(finite(months, "Prazo"));
  if (n < 1 || n > 600) throw new Error("O prazo precisa ficar entre 1 e 600 meses.");
  return n;
}
function monthlyRateFromAnnual(annualPercent: number): number {
  const annual = finite(annualPercent, "Taxa anual");
  if (annual <= -100 || annual > 1000) throw new Error("Taxa anual inválida.");
  return Math.pow(1 + annual / 100, 1 / 12) - 1;
}

/** 1. Juros compostos com série anual para o gráfico. */
export function compoundInterest(input: {
  initialCents: number; monthlyCents: number;
  annualRatePercent: number; months: number;
}) {
  const months = clampMonths(input.months);
  const initial = Math.max(0, finite(input.initialCents, "Valor inicial"));
  const monthly = Math.max(0, finite(input.monthlyCents, "Aporte mensal"));
  const rate = monthlyRateFromAnnual(input.annualRatePercent);
  let balance = initial;
  const series: { month: number; balanceCents: number;
    contributedCents: number; gainCents: number }[] = [{
    month: 0, balanceCents: Math.round(balance),
    contributedCents: Math.round(initial), gainCents: 0,
  }];
  for (let month = 1; month <= months; month++) {
    balance = balance * (1 + rate) + monthly;
    if (month % 12 === 0 || month === months) {
      const contributed = initial + monthly * month;
      series.push({
        month,
        balanceCents: Math.round(balance),
        contributedCents: Math.round(contributed),
        gainCents: Math.round(balance - contributed),
      });
    }
  }
  const contributedCents = Math.round(initial + monthly * months);
  return {
    months,
    monthlyRatePercent: rate * 100,
    finalCents: Math.round(balance),
    contributedCents,
    gainCents: Math.round(balance) - contributedCents,
    series,
  };
}

/** 2. Financiamento SAC x Price (Price = parcela fixa). */
export function financing(input: {
  principalCents: number; annualRatePercent: number;
  months: number; system: "sac" | "price";
}) {
  const months = clampMonths(input.months);
  const principal = finite(input.principalCents, "Valor financiado");
  if (principal <= 0 || principal > MAX_CENTS) {
    throw new Error("Informe o valor financiado.");
  }
  const rate = monthlyRateFromAnnual(input.annualRatePercent);
  if (rate < 0) throw new Error("A taxa do financiamento não pode ser negativa.");
  let balance = principal;
  let totalPaid = 0;
  let totalInterest = 0;
  let firstPayment = 0;
  let lastPayment = 0;
  const fixedPayment = rate === 0
    ? principal / months
    : principal * rate / (1 - Math.pow(1 + rate, -months));
  const amortizationSac = principal / months;
  const series: { month: number; balanceCents: number;
    paymentCents: number }[] = [];
  for (let month = 1; month <= months; month++) {
    const interest = balance * rate;
    const amortization = input.system === "sac"
      ? Math.min(amortizationSac, balance)
      : Math.min(fixedPayment - interest, balance);
    const payment = amortization + interest;
    if (month === 1) firstPayment = payment;
    lastPayment = payment;
    totalPaid += payment;
    totalInterest += interest;
    balance = Math.max(0, balance - amortization);
    if (month % 12 === 0 || month === months) {
      series.push({
        month, balanceCents: Math.round(balance),
        paymentCents: Math.round(payment),
      });
    }
  }
  return {
    system: input.system,
    months,
    monthlyRatePercent: rate * 100,
    firstPaymentCents: Math.round(firstPayment),
    lastPaymentCents: Math.round(lastPayment),
    totalPaidCents: Math.round(totalPaid),
    totalInterestCents: Math.round(totalInterest),
    series,
  };
}

/** 3. Cartão: benefício líquido anual pelo gasto mensal informado. */
export function cardOfferScore(record: ExpansionRecord, monthlySpendCents: number) {
  const spend = Math.max(0, monthlySpendCents);
  const annualSpend = spend * 12;
  const cashback = annualSpend * metaNumber(record.meta, "cashbackPercent") / 100;
  const points = (annualSpend / 100)
    * metaNumber(record.meta, "pointsPerReal");
  const pointsValue = points
    * metaNumber(record.meta, "pointValueCents");
  const benefits = metaNumber(record.meta, "benefitsCents");
  const annualFee = record.amountCents;
  const grossBenefit = cashback + pointsValue + benefits;
  return {
    id: record.id,
    title: record.title,
    annualFeeCents: Math.round(annualFee),
    cashbackCents: Math.round(cashback),
    points: Math.round(points),
    pointsValueCents: Math.round(pointsValue),
    benefitsCents: Math.round(benefits),
    grossBenefitCents: Math.round(grossBenefit),
    netBenefitCents: Math.round(grossBenefit - annualFee),
    effectiveReturnPercent: annualSpend > 0
      ? (grossBenefit - annualFee) / annualSpend * 100 : 0,
  };
}

/** 6. Viagem: orçamento por dia e ritmo seguro até o fim. */
export function tripDailyBudget(input: {
  budgetCents: number; spentCents: number; pendingCents: number;
  startDate: string; endDate: string; today: string;
}) {
  const totalDays = Math.max(1,
    diffDaysKey(input.startDate, input.endDate) + 1);
  const elapsedDays = Math.min(totalDays, Math.max(0,
    diffDaysKey(input.startDate, input.today) + 1));
  const remainingDays = Math.max(0, totalDays - elapsedDays + 1);
  const remainingCents = input.budgetCents
    - input.spentCents - input.pendingCents;
  return {
    totalDays,
    elapsedDays,
    remainingDays,
    budgetPerDayCents: Math.round(input.budgetCents / totalDays),
    spentPerDayCents: elapsedDays > 0
      ? Math.round(input.spentCents / elapsedDays) : 0,
    remainingCents,
    safePerDayCents: remainingDays > 0
      ? Math.floor(remainingCents / remainingDays) : remainingCents,
    usedPercent: input.budgetCents > 0
      ? (input.spentCents + input.pendingCents) / input.budgetCents * 100 : 0,
  };
}

function recordsOf(records: ExpansionRecord[], kind: ExpansionKind) {
  return records.filter((r) => r.kind === kind);
}
function sum(records: ExpansionRecord[], pick: (r: ExpansionRecord) => number) {
  return records.reduce((total, r) => total + pick(r), 0);
}

/** 8–10. Compras e preços anotados. */
export function shoppingAndPrices(records: ExpansionRecord[]) {
  const items = recordsOf(records, "shopping_item");
  const pending = items.filter((r) => r.status !== "comprado");
  const bought = items.filter((r) => r.status === "comprado");
  const lineTotal = (r: ExpansionRecord) =>
    Math.round(r.amountCents * Math.max(1, r.quantity || 1));
  const observations = recordsOf(records, "price_obs")
    .slice().sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));
  const byProduct = new Map<string, ExpansionRecord[]>();
  for (const obs of observations) {
    const key = obs.title.toLocaleLowerCase("pt-BR");
    byProduct.set(key, [...(byProduct.get(key) ?? []), obs]);
  }
  const products = [...byProduct.values()].map((rows) => {
    const unit = (r: ExpansionRecord) =>
      r.amountCents / Math.max(0.001, r.quantity || 1);
    const sortedByUnit = rows.slice().sort((a, b) => unit(a) - unit(b));
    const first = rows[0]!;
    const latest = rows[rows.length - 1]!;
    return {
      title: latest.title,
      observations: rows.length,
      latestCents: latest.amountCents,
      latestStore: latest.category,
      latestDate: latest.date,
      bestUnitCents: Math.round(unit(sortedByUnit[0]!)),
      bestStore: sortedByUnit[0]!.category,
      averageUnitCents: Math.round(
        rows.reduce((s, r) => s + unit(r), 0) / rows.length),
      changePercent: unit(first) > 0
        ? (unit(latest) - unit(first)) / unit(first) * 100 : 0,
    };
  }).sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
  return {
    pendingCount: pending.length,
    boughtCount: bought.length,
    pendingCents: sum(pending, lineTotal),
    boughtCents: sum(bought, lineTotal),
    products,
  };
}

/** 11–13. Carro: consumo entre tanques cheios, custo/km e manutenção. */
export function carStats(records: ExpansionRecord[], today: string) {
  const fuel = recordsOf(records, "fuel").slice().sort((a, b) =>
    metaNumber(a.meta, "odometerKm") - metaNumber(b.meta, "odometerKm"));
  const full = fuel.filter((r) => r.meta.fullTank === true);
  let consumptionKmPerLiter: number | null = null;
  if (full.length >= 2) {
    const first = full[0]!;
    const last = full[full.length - 1]!;
    const distance = metaNumber(last.meta, "odometerKm")
      - metaNumber(first.meta, "odometerKm");
    const litersBetween = fuel
      .filter((r) => metaNumber(r.meta, "odometerKm")
        > metaNumber(first.meta, "odometerKm")
        && metaNumber(r.meta, "odometerKm")
          <= metaNumber(last.meta, "odometerKm"))
      .reduce((s, r) => s + r.quantity, 0);
    if (distance > 0 && litersBetween > 0) {
      consumptionKmPerLiter = distance / litersBetween;
    }
  }
  const distanceKm = fuel.length >= 2
    ? Math.max(0, metaNumber(fuel[fuel.length - 1]!.meta, "odometerKm")
      - metaNumber(fuel[0]!.meta, "odometerKm")) : 0;
  const fuelCents = sum(fuel, (r) => r.amountCents);
  const maintenance = recordsOf(records, "maintenance");
  const currentKm = fuel.length
    ? metaNumber(fuel[fuel.length - 1]!.meta, "odometerKm") : 0;
  const maintenanceAlerts = maintenance
    .filter((r) => r.status !== "feito")
    .map((r) => {
      const dueKm = metaNumber(r.meta, "dueKm");
      const daysLeft = r.dueDate ? diffDaysKey(today, r.dueDate) : null;
      const kmLeft = dueKm > 0 && currentKm > 0 ? dueKm - currentKm : null;
      return {
        id: r.id, title: r.title, dueDate: r.dueDate, dueKm,
        daysLeft, kmLeft,
        urgent: (daysLeft !== null && daysLeft <= 30)
          || (kmLeft !== null && kmLeft <= 1000),
      };
    })
    .sort((a, b) => Number(b.urgent) - Number(a.urgent));
  return {
    fuelCount: fuel.length,
    fuelCents,
    liters: fuel.reduce((s, r) => s + r.quantity, 0),
    distanceKm,
    currentKm,
    consumptionKmPerLiter,
    fuelCostPerKmCents: distanceKm > 0 ? fuelCents / distanceKm : null,
    maintenanceAlerts,
  };
}

/** 14–15. Contas da casa e divisão automática entre pessoas. */
export function houseBills(records: ExpansionRecord[], today: string) {
  const bills = recordsOf(records, "house_bill")
    .filter((r) => r.status !== "pausada");
  const peopleTotals = new Map<string, number>();
  const rows = bills.map((bill) => {
    const rawPeople = Array.isArray(bill.meta.people)
      ? bill.meta.people.filter((p): p is string => typeof p === "string")
      : [];
    const people = rawPeople.length ? rawPeople : ["Você"];
    const base = Math.floor(bill.amountCents / people.length);
    const rest = bill.amountCents - base * people.length;
    const shares = people.map((name, index) => {
      const amountCents = base + (index < rest ? 1 : 0);
      peopleTotals.set(name, (peopleTotals.get(name) ?? 0) + amountCents);
      return { name, amountCents };
    });
    const dueDay = Math.min(31, Math.max(1,
      Math.round(metaNumber(bill.meta, "dueDay") || 1)));
    const [year = 0, month = 1, day = 1] = today.split("-").map(Number);
    let due = new Date(Date.UTC(year, month - 1, dueDay));
    if (dueDay < day) due = new Date(Date.UTC(year, month, dueDay));
    return {
      id: bill.id, title: bill.title, amountCents: bill.amountCents,
      category: bill.category, dueDay,
      nextDueDate: due.toISOString().slice(0, 10),
      shares,
    };
  }).sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate));
  return {
    monthlyCents: sum(bills, (r) => r.amountCents),
    annualCents: sum(bills, (r) => r.amountCents) * 12,
    bills: rows,
    people: [...peopleTotals.entries()]
      .map(([name, amountCents]) => ({ name, amountCents }))
      .sort((a, b) => b.amountCents - a.amountCents),
  };
}

/** 18–20. Dia da semana, hora do registro e possíveis impulsos. */
export function spendingPatterns(transactions: ExpansionTx[], today: string) {
  const expenses = transactions.filter((t) =>
    t.type === "despesa" && t.status === "pago");
  const weekdayNames = ["Domingo", "Segunda", "Terça", "Quarta",
    "Quinta", "Sexta", "Sábado"];
  const weekdays = weekdayNames.map((label, day) => {
    const rows = expenses.filter((t) => {
      const [y = 0, m = 1, d = 1] = t.date.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === day;
    });
    return {
      day, label, count: rows.length,
      totalCents: rows.reduce((s, t) => s + t.amountCents, 0),
      averageCents: rows.length
        ? Math.round(rows.reduce((s, t) => s + t.amountCents, 0) / rows.length)
        : 0,
    };
  });
  const hourFormatter = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false,
  });
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const rows = expenses.filter((t) =>
      Number(hourFormatter.format(new Date(t.createdAt))) === hour);
    return {
      hour, count: rows.length,
      totalCents: rows.reduce((s, t) => s + t.amountCents, 0),
    };
  });
  const amounts = expenses.map((t) => t.amountCents).sort((a, b) => a - b);
  const median = amounts.length
    ? amounts[Math.floor(amounts.length / 2)]! : 0;
  const descriptionCounts = new Map<string, number>();
  for (const tx of expenses) {
    const key = tx.description.toLocaleLowerCase("pt-BR").trim();
    if (key) descriptionCounts.set(key, (descriptionCounts.get(key) ?? 0) + 1);
  }
  const impulsive = expenses.map((tx) => {
    const hour = Number(hourFormatter.format(new Date(tx.createdAt)));
    const [y = 0, m = 1, d = 1] = tx.date.split("-").map(Number);
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const reasons: string[] = [];
    let score = 0;
    if (median > 0 && tx.amountCents >= median * 2) {
      score += 2; reasons.push("bem acima da sua despesa típica");
    }
    if (hour >= 22 || hour <= 4) {
      score += 1; reasons.push("registrado de madrugada/noite");
    }
    if (weekday === 0 || weekday === 6) {
      score += 1; reasons.push("fim de semana");
    }
    if (/lazer|delivery|restaurante|compra|presente/i
      .test(`${tx.categoryName} ${tx.description}`)) {
      score += 1; reasons.push("categoria de desejo/lazer");
    }
    if ((descriptionCounts.get(
      tx.description.toLocaleLowerCase("pt-BR").trim()) ?? 0) >= 4) {
      score += 1; reasons.push("compra repetida");
    }
    return { ...tx, score, reasons };
  }).filter((tx) => tx.score >= 3 && tx.date >= addDaysKey(today, -90))
    .sort((a, b) => b.score - a.score || b.amountCents - a.amountCents)
    .slice(0, 20);
  return {
    weekdays,
    hours,
    peakWeekday: weekdays.slice().sort((a, b) =>
      b.totalCents - a.totalCents)[0] ?? null,
    peakHour: hours.slice().sort((a, b) =>
      b.totalCents - a.totalCents)[0] ?? null,
    medianExpenseCents: median,
    impulsive,
    impulsiveCents: impulsive.reduce((s, t) => s + t.amountCents, 0),
  };
}

/** 21–26. Desafios, arredondamentos e meta de sonho. */
export function challengesAndRoundups(
  records: ExpansionRecord[],
  transactions: ExpansionTx[],
  today: string,
) {
  const challenges = recordsOf(records, "challenge").map((record) => {
    const kind = metaText(record.meta, "challengeKind");
    const progressCents = Math.round(metaNumber(record.meta, "progressCents"));
    const completedUnits = Math.round(metaNumber(record.meta, "completedUnits"));
    const targetUnits = kind === "52_semanas" ? 52
      : Math.max(1, Math.round(metaNumber(record.meta, "targetUnits") || 30));
    const suggested52 = kind === "52_semanas"
      ? Array.from({ length: 52 }, (_, i) => (i + 1) * 100)
        .reduce((s, v) => s + v, 0)
      : 0;
    return {
      id: record.id, title: record.title, kind,
      status: record.status, targetCents: record.amountCents || suggested52,
      progressCents, completedUnits, targetUnits,
      nextAmountCents: kind === "52_semanas"
        ? Math.min(52, completedUnits + 1) * 100 : 0,
      progressPercent: record.amountCents > 0
        ? Math.min(100, progressCents / record.amountCents * 100)
        : Math.min(100, completedUnits / targetUnits * 100),
    };
  });
  const setting = recordsOf(records, "roundup_setting")[0] ?? null;
  const stepCents = setting
    ? Math.round(metaNumber(setting.meta, "stepCents") || 500) : 500;
  const month = today.slice(0, 7);
  const monthExpenses = transactions.filter((t) =>
    t.type === "despesa" && t.status === "pago" && t.date.startsWith(month));
  const potentialCents = monthExpenses.reduce((total, tx) => {
    const rest = tx.amountCents % stepCents;
    return total + (rest === 0 ? 0 : stepCents - rest);
  }, 0);
  const entries = recordsOf(records, "roundup_entry");
  const dreams = recordsOf(records, "dream_goal").map((record) => {
    const currentCents = Math.round(metaNumber(record.meta, "currentCents"));
    const monthsLeft = record.dueDate
      ? Math.max(0, Math.ceil(diffDaysKey(today, record.dueDate) / 30.44))
      : 0;
    return {
      id: record.id, title: record.title, category: record.category,
      targetCents: record.amountCents, currentCents,
      remainingCents: Math.max(0, record.amountCents - currentCents),
      monthlyNeededCents: monthsLeft > 0
        ? Math.ceil(Math.max(0, record.amountCents - currentCents) / monthsLeft)
        : Math.max(0, record.amountCents - currentCents),
      dueDate: record.dueDate,
      progressPercent: record.amountCents > 0
        ? Math.min(100, currentCents / record.amountCents * 100) : 0,
    };
  });
  return {
    challenges,
    roundup: {
      settingId: setting?.id ?? null,
      enabled: setting?.meta.enabled !== false,
      stepCents,
      goalTitle: setting ? metaText(setting.meta, "goalTitle") : "",
      month,
      potentialCents,
      appliedThisMonth: entries.some((r) =>
        metaText(r.meta, "month") === month),
      vaultCents: sum(entries, (r) => r.amountCents),
      entries: entries.length,
    },
    dreams,
  };
}

/** 27–30. Linha do tempo, foto mensal, inflação pessoal e poder de compra. */
export function wealthAndInflation(
  records: ExpansionRecord[],
  transactions: ExpansionTx[],
  current: { balanceCents: number; caixinhasCents: number; walletCents: number },
) {
  const paid = transactions.filter((t) => t.status === "pago")
    .slice().sort((a, b) => a.date.localeCompare(b.date));
  const byMonth = new Map<string, number>();
  for (const tx of paid) {
    const month = tx.date.slice(0, 7);
    byMonth.set(month, (byMonth.get(month) ?? 0)
      + (tx.type === "receita" ? tx.amountCents : -tx.amountCents));
  }
  let running = 0;
  const timeline = [...byMonth.entries()].sort().map(([month, netCents]) => {
    running += netCents;
    return { month, netCents, balanceCents: running };
  });
  const snapshots = recordsOf(records, "wealth_snapshot")
    .slice().sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")))
    .map((r) => ({
      id: r.id, date: r.date, title: r.title,
      balanceCents: Math.round(metaNumber(r.meta, "balanceCents")),
      caixinhasCents: Math.round(metaNumber(r.meta, "caixinhasCents")),
      walletCents: Math.round(metaNumber(r.meta, "walletCents")),
      totalCents: r.amountCents,
    }));
  const priceRows = recordsOf(records, "price_obs")
    .slice().sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));
  const byProduct = new Map<string, ExpansionRecord[]>();
  for (const row of priceRows) {
    const key = row.title.toLocaleLowerCase("pt-BR");
    byProduct.set(key, [...(byProduct.get(key) ?? []), row]);
  }
  let weightedChange = 0;
  let weightTotal = 0;
  const basket: { title: string; changePercent: number;
    firstDate: string | null; latestDate: string | null }[] = [];
  for (const rows of byProduct.values()) {
    if (rows.length < 2) continue;
    const unit = (r: ExpansionRecord) =>
      r.amountCents / Math.max(0.001, r.quantity || 1);
    const first = rows[0]!;
    const latest = rows[rows.length - 1]!;
    if (unit(first) <= 0) continue;
    const change = (unit(latest) - unit(first)) / unit(first) * 100;
    const weight = Math.max(1, unit(latest));
    weightedChange += change * weight;
    weightTotal += weight;
    basket.push({
      title: latest.title, changePercent: change,
      firstDate: first.date, latestDate: latest.date,
    });
  }
  return {
    timeline,
    snapshots,
    currentTotalCents: current.balanceCents
      + current.caixinhasCents + current.walletCents,
    personalInflationPercent: weightTotal > 0
      ? weightedChange / weightTotal : null,
    basket: basket.sort((a, b) => b.changePercent - a.changePercent),
  };
}

export function purchasingPower(input: {
  amountCents: number; annualInflationPercent: number; years: number;
}) {
  const years = Math.min(80, Math.max(0, finite(input.years, "Anos")));
  const inflation = finite(input.annualInflationPercent, "Inflação anual");
  if (inflation <= -100 || inflation > 1000) throw new Error("Inflação inválida.");
  const factor = Math.pow(1 + inflation / 100, years);
  return {
    years,
    factor,
    futureNeededCents: Math.round(input.amountCents * factor),
    futureAmountInTodayCents: Math.round(input.amountCents / factor),
    lossPercent: (1 - 1 / factor) * 100,
  };
}

/** 33. Renda passiva: capital necessário para uma renda mensal. */
export function passiveIncome(input: {
  monthlyDesiredCents: number; annualYieldPercent: number;
  currentCapitalCents?: number;
}) {
  const monthly = Math.max(0, finite(input.monthlyDesiredCents, "Renda mensal"));
  const annualYield = finite(input.annualYieldPercent, "Rendimento anual");
  if (annualYield <= 0 || annualYield > 1000) {
    throw new Error("Informe um rendimento anual maior que zero.");
  }
  const monthlyRate = monthlyRateFromAnnual(annualYield);
  const required = monthlyRate > 0 ? monthly / monthlyRate : 0;
  const current = Math.max(0, input.currentCapitalCents ?? 0);
  return {
    monthlyDesiredCents: Math.round(monthly),
    annualYieldPercent: annualYield,
    monthlyRatePercent: monthlyRate * 100,
    requiredCapitalCents: Math.round(required),
    currentCapitalCents: Math.round(current),
    missingCents: Math.max(0, Math.round(required - current)),
    currentMonthlyIncomeCents: Math.round(current * monthlyRate),
    progressPercent: required > 0
      ? Math.min(100, current / required * 100) : 0,
  };
}

/** 34–39. Carteira manual, alocação, rebalanceamento e proventos. */
export function walletAndDividends(
  records: ExpansionRecord[],
  caixinhasCents: number,
  today: string,
  contributionCents = 0,
) {
  const assets = recordsOf(records, "wallet_asset");
  const walletCents = sum(assets, (r) => r.amountCents);
  const investedCents = sum(assets, (r) => r.secondaryCents);
  const totalWithCaixinhas = walletCents + caixinhasCents;
  const byClass = new Map<string, {
    currentCents: number; investedCents: number; targetPercent: number;
  }>();
  for (const asset of assets) {
    const key = asset.category || "Outros";
    const row = byClass.get(key) ?? {
      currentCents: 0, investedCents: 0, targetPercent: 0,
    };
    row.currentCents += asset.amountCents;
    row.investedCents += asset.secondaryCents;
    row.targetPercent += metaNumber(asset.meta, "targetPercent");
    byClass.set(key, row);
  }
  if (caixinhasCents > 0) {
    const row = byClass.get("Caixinhas") ?? {
      currentCents: 0, investedCents: 0, targetPercent: 0,
    };
    row.currentCents += caixinhasCents;
    byClass.set("Caixinhas", row);
  }
  const targetTotal = [...byClass.values()]
    .reduce((s, r) => s + r.targetPercent, 0);
  const allocation = [...byClass.entries()].map(([name, row]) => {
    const currentPercent = totalWithCaixinhas > 0
      ? row.currentCents / totalWithCaixinhas * 100 : 0;
    const targetCents = Math.round(
      (totalWithCaixinhas + Math.max(0, contributionCents))
      * row.targetPercent / 100);
    return {
      name,
      currentCents: row.currentCents,
      investedCents: row.investedCents,
      gainCents: row.investedCents > 0
        ? row.currentCents - row.investedCents : 0,
      currentPercent,
      targetPercent: row.targetPercent,
      differencePercent: currentPercent - row.targetPercent,
      rebalanceCents: targetCents - row.currentCents,
    };
  }).sort((a, b) => b.currentCents - a.currentCents);
  const dividends = recordsOf(records, "dividend")
    .slice().sort((a, b) => String(a.dueDate ?? a.date ?? "")
      .localeCompare(String(b.dueDate ?? b.date ?? "")));
  const received = dividends.filter((r) => r.status === "recebido");
  const upcoming = dividends.filter((r) => r.status !== "recebido"
    && String(r.dueDate ?? r.date ?? "") >= today);
  const year = today.slice(0, 4);
  return {
    walletCents,
    investedCents,
    gainCents: investedCents > 0 ? walletCents - investedCents : 0,
    gainPercent: investedCents > 0
      ? (walletCents - investedCents) / investedCents * 100 : 0,
    totalWithCaixinhasCents: totalWithCaixinhas,
    targetTotalPercent: targetTotal,
    allocation,
    dividends: {
      receivedYearCents: sum(received.filter((r) =>
        String(r.date ?? r.dueDate ?? "").startsWith(year)),
        (r) => r.amountCents),
      receivedTotalCents: sum(received, (r) => r.amountCents),
      upcomingCents: sum(upcoming, (r) => r.amountCents),
      upcoming: upcoming.slice(0, 20).map((r) => ({
        id: r.id, title: r.title, amountCents: r.amountCents,
        date: r.dueDate ?? r.date,
        daysLeft: r.dueDate || r.date
          ? diffDaysKey(today, String(r.dueDate ?? r.date)) : null,
      })),
      yieldOnWalletPercent: walletCents > 0
        ? sum(received.filter((r) =>
          String(r.date ?? r.dueDate ?? "").startsWith(year)),
          (r) => r.amountCents) / walletCents * 100 : 0,
    },
  };
}

/** 40–43. IR: comparação simplificado x completo com parâmetros
    editáveis. É estimativa de organização, não apuração oficial. */
export function incomeTaxCompare(input: {
  taxableIncomeCents: number;
  deductionsCents: number;
  simplifiedDiscountPercent: number;
  simplifiedCapCents: number;
  effectiveRatePercent: number;
}) {
  const income = Math.max(0, finite(input.taxableIncomeCents, "Renda tributável"));
  const deductions = Math.max(0, finite(input.deductionsCents, "Deduções"));
  const discountPercent = Math.min(100, Math.max(0,
    finite(input.simplifiedDiscountPercent, "Desconto simplificado")));
  const cap = Math.max(0, finite(input.simplifiedCapCents, "Teto do desconto"));
  const rate = Math.min(100, Math.max(0,
    finite(input.effectiveRatePercent, "Alíquota efetiva estimada")));
  const simplifiedDiscount = Math.min(
    income * discountPercent / 100, cap || Number.POSITIVE_INFINITY);
  const simplifiedBase = Math.max(0, income - simplifiedDiscount);
  const completeBase = Math.max(0, income - deductions);
  const simplifiedTax = simplifiedBase * rate / 100;
  const completeTax = completeBase * rate / 100;
  return {
    simplifiedDiscountCents: Math.round(simplifiedDiscount),
    simplifiedBaseCents: Math.round(simplifiedBase),
    completeBaseCents: Math.round(completeBase),
    simplifiedTaxCents: Math.round(simplifiedTax),
    completeTaxCents: Math.round(completeTax),
    best: simplifiedTax <= completeTax ? "simplificado" : "completo",
    savingCents: Math.round(Math.abs(simplifiedTax - completeTax)),
  };
}

export function taxAndMei(
  records: ExpansionRecord[],
  transactions: ExpansionTx[],
  today: string,
) {
  const year = today.slice(0, 4);
  const docs = recordsOf(records, "ir_doc")
    .filter((r) => String(r.meta.year ?? year) === year
      || String(r.date ?? "").startsWith(year));
  const deductions = recordsOf(records, "ir_deduction")
    .filter((r) => String(r.meta.year ?? year) === year
      || String(r.date ?? "").startsWith(year));
  const profile = recordsOf(records, "mei_profile")[0] ?? null;
  const annualLimitCents = profile
    ? Math.round(metaNumber(profile.meta, "annualLimitCents")) : 0;
  const dasCents = profile
    ? Math.round(metaNumber(profile.meta, "dasCents")) : 0;
  const dasPaidMonths = profile
    ? Math.min(12, Math.max(0,
      Math.round(metaNumber(profile.meta, "dasPaidMonths")))) : 0;
  const revenues = recordsOf(records, "mei_revenue")
    .filter((r) => String(r.date ?? "").startsWith(year));
  const receivables = recordsOf(records, "receivable");
  const receivedReceivables = receivables.filter((r) =>
    r.status === "recebido" && String(r.date ?? r.dueDate ?? "").startsWith(year));
  const revenueCents = sum(revenues, (r) => r.amountCents)
    + sum(receivedReceivables, (r) => r.amountCents);
  const month = Number(today.slice(5, 7));
  const projectedCents = month > 0
    ? Math.round(revenueCents / month * 12) : revenueCents;
  const clients = recordsOf(records, "client");
  const openReceivables = receivables.filter((r) => r.status === "aberto");
  const overdue = openReceivables.filter((r) =>
    r.dueDate && r.dueDate < today);
  const incomeYearCents = transactions
    .filter((t) => t.type === "receita" && t.status === "pago"
      && t.date.startsWith(year))
    .reduce((s, t) => s + t.amountCents, 0);
  return {
    year,
    incomeYearCents,
    documents: {
      total: docs.length,
      stored: docs.filter((r) => r.status === "guardado").length,
      pending: docs.filter((r) => r.status !== "guardado").length,
    },
    deductionsCents: sum(deductions, (r) => r.amountCents),
    deductionsByType: [...deductions.reduce((map, r) => {
      const key = r.category || "Outras";
      map.set(key, (map.get(key) ?? 0) + r.amountCents);
      return map;
    }, new Map<string, number>()).entries()]
      .map(([name, amountCents]) => ({ name, amountCents }))
      .sort((a, b) => b.amountCents - a.amountCents),
    mei: {
      profileId: profile?.id ?? null,
      activity: profile ? metaText(profile.meta, "activity") : "",
      annualLimitCents,
      dasCents,
      dasPaidMonths,
      dasRemainingCents: Math.max(0, 12 - dasPaidMonths) * dasCents,
      revenueCents,
      projectedCents,
      remainingLimitCents: annualLimitCents > 0
        ? annualLimitCents - revenueCents : null,
      usedPercent: annualLimitCents > 0
        ? revenueCents / annualLimitCents * 100 : 0,
      projectedUsedPercent: annualLimitCents > 0
        ? projectedCents / annualLimitCents * 100 : 0,
    },
    clients: {
      total: clients.length,
      active: clients.filter((r) => r.status !== "inativo").length,
      openReceivablesCents: sum(openReceivables, (r) => r.amountCents),
      overdueCents: sum(overdue, (r) => r.amountCents),
      overdueCount: overdue.length,
      receivedYearCents: sum(receivedReceivables, (r) => r.amountCents),
    },
  };
}

/** 98–99. Humor x gasto e orçamento mensal por humor. */
export function moodStats(records: ExpansionRecord[], today: string) {
  const entries = recordsOf(records, "mood_entry");
  const budgets = recordsOf(records, "mood_budget");
  const month = today.slice(0, 7);
  const moods = ["feliz", "calmo", "cansado", "ansioso", "triste", "animado"];
  const rows = moods.map((mood) => {
    const all = entries.filter((r) => metaText(r.meta, "mood") === mood);
    const monthRows = all.filter((r) =>
      String(r.date ?? "").startsWith(month));
    const budget = budgets.find((r) => metaText(r.meta, "mood") === mood);
    const monthCents = sum(monthRows, (r) => r.amountCents);
    return {
      mood,
      count: all.length,
      totalCents: sum(all, (r) => r.amountCents),
      averageCents: all.length
        ? Math.round(sum(all, (r) => r.amountCents) / all.length) : 0,
      monthCount: monthRows.length,
      monthCents,
      budgetCents: budget?.amountCents ?? 0,
      budgetUsedPercent: budget && budget.amountCents > 0
        ? monthCents / budget.amountCents * 100 : 0,
      impulseCount: all.filter((r) => r.meta.impulse === true).length,
    };
  }).sort((a, b) => b.averageCents - a.averageCents);
  const byHour = Array.from({ length: 24 }, (_, hour) => {
    const rowsAtHour = entries.filter((r) =>
      Math.round(metaNumber(r.meta, "hour")) === hour);
    return {
      hour, count: rowsAtHour.length,
      totalCents: sum(rowsAtHour, (r) => r.amountCents),
    };
  });
  return {
    month,
    entries: entries.length,
    rows,
    byHour,
    peakHour: byHour.slice().sort((a, b) =>
      b.totalCents - a.totalCents)[0] ?? null,
  };
}

/** 100. Retrospectiva anual (resumo para compartilhar por escolha). */
export function annualRetrospective(
  transactions: ExpansionTx[],
  year: string,
  current: { caixinhasCents: number; walletCents: number },
) {
  const paid = transactions.filter((t) =>
    t.status === "pago" && t.date.startsWith(year));
  const income = paid.filter((t) => t.type === "receita");
  const expenses = paid.filter((t) => t.type === "despesa");
  const sumTx = (rows: ExpansionTx[]) =>
    rows.reduce((s, t) => s + t.amountCents, 0);
  const byCategory = new Map<string, number>();
  const byMonth = new Map<string, { incomeCents: number; expenseCents: number }>();
  for (const tx of paid) {
    const month = tx.date.slice(0, 7);
    const row = byMonth.get(month) ?? { incomeCents: 0, expenseCents: 0 };
    if (tx.type === "receita") row.incomeCents += tx.amountCents;
    else {
      row.expenseCents += tx.amountCents;
      byCategory.set(tx.categoryName,
        (byCategory.get(tx.categoryName) ?? 0) + tx.amountCents);
    }
    byMonth.set(month, row);
  }
  const months = [...byMonth.entries()].sort().map(([month, row]) => ({
    month, ...row, netCents: row.incomeCents - row.expenseCents,
  }));
  const biggest = expenses.slice()
    .sort((a, b) => b.amountCents - a.amountCents)[0] ?? null;
  return {
    year,
    incomeCents: sumTx(income),
    expenseCents: sumTx(expenses),
    netCents: sumTx(income) - sumTx(expenses),
    count: paid.length,
    averageMonthlyExpenseCents: months.length
      ? Math.round(sumTx(expenses) / months.length) : 0,
    savedRatePercent: sumTx(income) > 0
      ? (sumTx(income) - sumTx(expenses)) / sumTx(income) * 100 : 0,
    topCategories: [...byCategory.entries()]
      .map(([name, amountCents]) => ({ name, amountCents }))
      .sort((a, b) => b.amountCents - a.amountCents).slice(0, 5),
    bestMonth: months.slice().sort((a, b) => b.netCents - a.netCents)[0] ?? null,
    hardestMonth: months.slice().sort((a, b) => a.netCents - b.netCents)[0] ?? null,
    biggestExpense: biggest ? {
      description: biggest.description || biggest.categoryName,
      categoryName: biggest.categoryName,
      amountCents: biggest.amountCents,
      date: biggest.date,
    } : null,
    months,
    caixinhasCents: current.caixinhasCents,
    walletCents: current.walletCents,
  };
}

/** Alertas curtos da expansão (milhas, manutenção, MEI, recebíveis). */
export function expansionAlerts(
  records: ExpansionRecord[],
  today: string,
  derived: {
    car: ReturnType<typeof carStats>;
    taxMei: ReturnType<typeof taxAndMei>;
    mood: ReturnType<typeof moodStats>;
  },
) {
  const alerts: { kind: string; title: string; detail: string;
    severity: "info" | "atencao" | "urgente" }[] = [];
  for (const miles of recordsOf(records, "miles")) {
    if (miles.status !== "ativo" || !miles.dueDate) continue;
    const days = diffDaysKey(today, miles.dueDate);
    if (days <= 90) {
      alerts.push({
        kind: "milhas",
        title: days < 0 ? "Milhas vencidas" : "Milhas perto de vencer",
        detail: `${miles.title}: ${Math.round(miles.quantity).toLocaleString("pt-BR")} `
          + (days < 0 ? `venceram há ${Math.abs(days)} dia(s).`
            : `vencem em ${days} dia(s).`),
        severity: days <= 30 ? "urgente" : "atencao",
      });
    }
  }
  for (const item of derived.car.maintenanceAlerts.filter((r) => r.urgent)) {
    alerts.push({
      kind: "carro", title: "Manutenção do carro",
      detail: `${item.title} está perto do prazo`
        + (item.kmLeft !== null ? ` (${Math.round(item.kmLeft).toLocaleString("pt-BR")} km).` : "."),
      severity: "atencao",
    });
  }
  if (derived.taxMei.mei.annualLimitCents > 0
    && derived.taxMei.mei.projectedUsedPercent >= 90) {
    alerts.push({
      kind: "mei", title: "Limite do MEI no radar",
      detail: `Pelo ritmo atual, o faturamento projetado usa `
        + `${derived.taxMei.mei.projectedUsedPercent.toFixed(0)}% do limite informado.`,
      severity: derived.taxMei.mei.projectedUsedPercent >= 100
        ? "urgente" : "atencao",
    });
  }
  if (derived.taxMei.clients.overdueCount > 0) {
    alerts.push({
      kind: "recebiveis", title: "Recebível vencido",
      detail: `${derived.taxMei.clients.overdueCount} valor(es) vencido(s) `
        + "aguardando recebimento.",
      severity: "atencao",
    });
  }
  for (const row of derived.mood.rows) {
    if (row.budgetCents > 0 && row.budgetUsedPercent >= 90) {
      alerts.push({
        kind: "humor", title: "Orçamento por humor",
        detail: `Gastos quando você está ${row.mood} já usaram `
          + `${row.budgetUsedPercent.toFixed(0)}% do teto do mês.`,
        severity: row.budgetUsedPercent >= 100 ? "urgente" : "atencao",
      });
    }
  }
  return alerts.slice(0, 20);
}
