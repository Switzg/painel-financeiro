/* Fase 3 das 45 melhorias: lógica pura da central financeira.
   Sem banco, sem navegador e sem coleta nova: tudo é cálculo sobre
   lançamentos, categorias, orçamentos, metas, caixinhas, faturas e
   assinaturas que a conta já tem. O servidor monta a visão e a tela
   reaproveita as funções dos simuladores avançados. */

export type Phase3Tx = {
  id?: number;
  type: "receita" | "despesa";
  status: "pago" | "pendente";
  amountCents: number;
  date: string;
  categoryId: number;
  categoryName: string;
  categoryColor: string;
  description: string;
  recurring: boolean;
  installmentTotal: number | null;
  paymentMethod: string | null;
};

export type Phase3Category = {
  id: number;
  type: "receita" | "despesa";
  name: string;
  color: string;
  budgetCents: number | null;
};

export type Phase3GoalInput = {
  id: number;
  kind: "meta" | "caixinha";
  title: string;
  targetCents: number;
  currentCents: number;
  deadline: string | null;
  createdAt: string | null;
};

export type Phase3SubscriptionInput = {
  key: string;
  name: string;
  amountCents: number;
  nextExpectedDate: string;
  priceIncreased: boolean;
  changePct: number | null;
};

export type Phase3InvoiceInput = {
  cardId: number;
  cardName: string;
  dueDate: string;
  remainingCents: number;
  closingDate: string;
  cycleRemainingCents: number;
};

export type Phase3Alert = {
  id: string;
  kind: string;
  severity: "info" | "warn" | "danger";
  title: string;
  detail: string;
  amountCents?: number;
  action: string;
};

/* ---------------- datas (AAAA-MM-DD, sem fuso) ---------------- */

export function phase3ShiftDate(date: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
}

export function phase3DiffDays(from: string, to: string): number {
  const a = Date.parse(`${from}T12:00:00Z`);
  const b = Date.parse(`${to}T12:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function phase3ShiftMonth(month: string, delta: number): string {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

export function phase3MonthEnd(month: string): string {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

export function phase3AddMonths(date: string, delta: number): string {
  const month = phase3ShiftMonth(date.slice(0, 7), delta);
  const day = Math.min(Number(date.slice(8, 10)) || 1,
    Number(phase3MonthEnd(month).slice(8, 10)));
  return `${month}-${String(day).padStart(2, "0")}`;
}

const pctChange = (current: number, previous: number): number | null =>
  previous === 0 ? (current === 0 ? 0 : null)
    : Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;

const median = (values: number[]): number => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[mid] ?? 0)
    : Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
};

/* ---------------- resumo semanal / mensal ---------------- */

export type PeriodSummary = {
  start: string;
  end: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  count: number;
  pendingIncomeCents: number;
  pendingExpenseCents: number;
  dailyExpenseCents: number;
  biggestExpense: {
    description: string; categoryName: string;
    amountCents: number; date: string;
  } | null;
  topExpenseCategory: {
    categoryId: number; name: string; color: string; totalCents: number;
  } | null;
  previous: {
    start: string; end: string;
    incomeCents: number; expenseCents: number; netCents: number;
    incomeChangePct: number | null;
    expenseChangePct: number | null;
    netChangeCents: number;
  };
  highlights: string[];
};

function periodTotals(rows: Phase3Tx[], start: string, end: string) {
  const inside = rows.filter((r) => r.date >= start && r.date <= end);
  const paid = inside.filter((r) => r.status === "pago");
  const incomeCents = paid.filter((r) => r.type === "receita")
    .reduce((s, r) => s + r.amountCents, 0);
  const expenseCents = paid.filter((r) => r.type === "despesa")
    .reduce((s, r) => s + r.amountCents, 0);
  return { inside, paid, incomeCents, expenseCents, netCents: incomeCents - expenseCents };
}

export function summarizePeriod(
  rows: Phase3Tx[], start: string, end: string,
  previousStart: string, previousEnd: string,
): PeriodSummary {
  const cur = periodTotals(rows, start, end);
  const prev = periodTotals(rows, previousStart, previousEnd);
  const days = Math.max(1, phase3DiffDays(start, end) + 1);
  const biggest = cur.paid.filter((r) => r.type === "despesa")
    .sort((a, b) => b.amountCents - a.amountCents)[0];
  const byCat = new Map<number, { categoryId: number; name: string; color: string; totalCents: number }>();
  for (const r of cur.paid) {
    if (r.type !== "despesa") continue;
    const item = byCat.get(r.categoryId) ?? {
      categoryId: r.categoryId, name: r.categoryName,
      color: r.categoryColor, totalCents: 0,
    };
    item.totalCents += r.amountCents;
    byCat.set(r.categoryId, item);
  }
  const top = [...byCat.values()].sort((a, b) => b.totalCents - a.totalCents)[0] ?? null;
  const expenseChangePct = pctChange(cur.expenseCents, prev.expenseCents);
  const highlights: string[] = [];
  if (cur.paid.length === 0) {
    highlights.push("Nenhum lançamento realizado neste período ainda.");
  } else {
    if (cur.netCents > 0) highlights.push("Sobrou dinheiro no período: entrou mais do que saiu.");
    else if (cur.netCents < 0) highlights.push("Saiu mais do que entrou neste período.");
    else highlights.push("Entrou e saiu o mesmo valor neste período.");
    if (expenseChangePct !== null && prev.expenseCents > 0) {
      highlights.push(expenseChangePct > 0
        ? `As despesas subiram ${Math.abs(expenseChangePct).toLocaleString("pt-BR")}% contra o período anterior comparável.`
        : expenseChangePct < 0
          ? `As despesas caíram ${Math.abs(expenseChangePct).toLocaleString("pt-BR")}% contra o período anterior comparável.`
          : "As despesas ficaram iguais às do período anterior comparável.");
    }
    if (top) highlights.push(`${top.name} foi a categoria que mais pesou nas despesas.`);
  }
  return {
    start, end,
    incomeCents: cur.incomeCents,
    expenseCents: cur.expenseCents,
    netCents: cur.netCents,
    count: cur.paid.length,
    pendingIncomeCents: cur.inside
      .filter((r) => r.status === "pendente" && r.type === "receita")
      .reduce((s, r) => s + r.amountCents, 0),
    pendingExpenseCents: cur.inside
      .filter((r) => r.status === "pendente" && r.type === "despesa")
      .reduce((s, r) => s + r.amountCents, 0),
    dailyExpenseCents: Math.round(cur.expenseCents / days),
    biggestExpense: biggest ? {
      description: biggest.description || biggest.categoryName,
      categoryName: biggest.categoryName,
      amountCents: biggest.amountCents,
      date: biggest.date,
    } : null,
    topExpenseCategory: top,
    previous: {
      start: previousStart, end: previousEnd,
      incomeCents: prev.incomeCents,
      expenseCents: prev.expenseCents,
      netCents: prev.netCents,
      incomeChangePct: pctChange(cur.incomeCents, prev.incomeCents),
      expenseChangePct,
      netChangeCents: cur.netCents - prev.netCents,
    },
    highlights,
  };
}

/* ---------------- previsão de saldo 30/60/90 ---------------- */

export type BalanceForecast = {
  days: number;
  until: string;
  knownIncomeCents: number;
  knownExpenseCents: number;
  recurringExpenseCents: number;
  installmentExpenseCents: number;
  rhythmExpenseCents: number;
  knownOnlyBalanceCents: number;
  withRhythmBalanceCents: number;
  /** Saída de caixa conhecida sem duplicar fatura: pendentes fora do
      crédito + restante das faturas que vencem no horizonte. As
      compras do cartão já são despesa no saldo do painel, por isso a
      fatura não é descontada de novo do saldo projetado. */
  cashOutflowCents: number;
  invoiceDueCents: number;
};

export function forecastBalances(input: {
  today: string;
  balanceCents: number;
  rows: Phase3Tx[];
  invoices: Phase3InvoiceInput[];
}): { dailyRhythmCents: number; horizons: BalanceForecast[] } {
  const rhythmStart = phase3ShiftDate(input.today, -89);
  const rhythmRows = input.rows.filter((r) =>
    r.status === "pago" && r.type === "despesa"
    && r.date >= rhythmStart && r.date <= input.today
    && !r.recurring && (r.installmentTotal === null || r.installmentTotal <= 1));
  const first = rhythmRows.map((r) => r.date).sort()[0];
  const observedDays = first && first > rhythmStart
    ? Math.max(1, phase3DiffDays(first, input.today) + 1) : 90;
  const dailyRhythmCents = Math.round(
    rhythmRows.reduce((s, r) => s + r.amountCents, 0) / observedDays,
  );
  const horizons = [30, 60, 90].map((days) => {
    const until = phase3ShiftDate(input.today, days);
    const pending = input.rows.filter((r) =>
      r.status === "pendente" && r.date <= until);
    const knownIncomeCents = pending.filter((r) => r.type === "receita")
      .reduce((s, r) => s + r.amountCents, 0);
    const expenses = pending.filter((r) => r.type === "despesa");
    const knownExpenseCents = expenses.reduce((s, r) => s + r.amountCents, 0);
    const rhythmExpenseCents = dailyRhythmCents * days;
    const invoiceDueCents = input.invoices
      .filter((inv) => inv.dueDate <= until)
      .reduce((s, inv) => s + Math.max(0, inv.remainingCents), 0);
    const pendingOutsideCredit = expenses
      .filter((r) => r.paymentMethod !== "Cartão de Crédito")
      .reduce((s, r) => s + r.amountCents, 0);
    const knownOnlyBalanceCents =
      input.balanceCents + knownIncomeCents - knownExpenseCents;
    return {
      days, until, knownIncomeCents, knownExpenseCents,
      recurringExpenseCents: expenses.filter((r) => r.recurring)
        .reduce((s, r) => s + r.amountCents, 0),
      installmentExpenseCents: expenses
        .filter((r) => (r.installmentTotal ?? 1) > 1)
        .reduce((s, r) => s + r.amountCents, 0),
      rhythmExpenseCents,
      knownOnlyBalanceCents,
      withRhythmBalanceCents: knownOnlyBalanceCents - rhythmExpenseCents,
      cashOutflowCents: pendingOutsideCredit + invoiceDueCents,
      invoiceDueCents,
    };
  });
  return { dailyRhythmCents, horizons };
}

/* ---------------- comparador de meses ---------------- */

export type MonthComparisonSide = {
  month: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
  count: number;
  pendingIncomeCents: number;
  pendingExpenseCents: number;
  categories: {
    categoryId: number; name: string; color: string;
    type: "receita" | "despesa"; totalCents: number; count: number;
  }[];
};

export function monthComparisonSide(
  rows: Phase3Tx[], month: string,
): MonthComparisonSide {
  const inside = rows.filter((r) => r.date.startsWith(month));
  const paid = inside.filter((r) => r.status === "pago");
  const incomeCents = paid.filter((r) => r.type === "receita")
    .reduce((s, r) => s + r.amountCents, 0);
  const expenseCents = paid.filter((r) => r.type === "despesa")
    .reduce((s, r) => s + r.amountCents, 0);
  const byCat = new Map<string, MonthComparisonSide["categories"][number]>();
  for (const r of paid) {
    const key = `${r.type}:${r.categoryId}`;
    const item = byCat.get(key) ?? {
      categoryId: r.categoryId, name: r.categoryName, color: r.categoryColor,
      type: r.type, totalCents: 0, count: 0,
    };
    item.totalCents += r.amountCents;
    item.count += 1;
    byCat.set(key, item);
  }
  return {
    month, incomeCents, expenseCents,
    netCents: incomeCents - expenseCents,
    count: paid.length,
    pendingIncomeCents: inside
      .filter((r) => r.status === "pendente" && r.type === "receita")
      .reduce((s, r) => s + r.amountCents, 0),
    pendingExpenseCents: inside
      .filter((r) => r.status === "pendente" && r.type === "despesa")
      .reduce((s, r) => s + r.amountCents, 0),
    categories: [...byCat.values()].sort((a, b) => b.totalCents - a.totalCents),
  };
}

/* ---------------- mapa do dinheiro ---------------- */

export type MoneyMap = {
  month: string;
  incomeCents: number;
  expenseCents: number;
  investedCents: number;
  leftoverCents: number;
  deficitCents: number;
  sources: { name: string; color: string; totalCents: number; sharePct: number }[];
  destinations: {
    name: string; color: string; totalCents: number; sharePct: number;
    kind: "despesa" | "guardado" | "sobra";
  }[];
};

const isInvestmentCategory = (name: string): boolean =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()
    === "investimentos";

export function moneyMap(rows: Phase3Tx[], month: string): MoneyMap {
  const paid = rows.filter((r) => r.status === "pago" && r.date.startsWith(month));
  const group = (type: "receita" | "despesa", invested: boolean) => {
    const map = new Map<string, { name: string; color: string; totalCents: number }>();
    for (const r of paid) {
      if (r.type !== type) continue;
      if (isInvestmentCategory(r.categoryName) !== invested) continue;
      const item = map.get(r.categoryName) ?? {
        name: r.categoryName, color: r.categoryColor, totalCents: 0,
      };
      item.totalCents += r.amountCents;
      map.set(r.categoryName, item);
    }
    return [...map.values()].sort((a, b) => b.totalCents - a.totalCents);
  };
  const incomeGroups = group("receita", false);
  const redeemedGroups = group("receita", true);
  const expenseGroups = group("despesa", false);
  const investedGroups = group("despesa", true);
  const sum = (items: { totalCents: number }[]) =>
    items.reduce((s, i) => s + i.totalCents, 0);
  const incomeCents = sum(incomeGroups) + sum(redeemedGroups);
  const expenseCents = sum(expenseGroups);
  const investedCents = sum(investedGroups);
  const leftoverCents = Math.max(0, incomeCents - expenseCents - investedCents);
  const deficitCents = Math.max(0, expenseCents + investedCents - incomeCents);
  const sourceTotal = incomeCents + deficitCents;
  const destinationTotal = expenseCents + investedCents + leftoverCents;
  const share = (value: number, total: number) =>
    total > 0 ? Math.round((value / total) * 1000) / 10 : 0;
  return {
    month, incomeCents, expenseCents, investedCents,
    leftoverCents, deficitCents,
    sources: [
      ...incomeGroups.map((g) => ({ ...g, sharePct: share(g.totalCents, sourceTotal) })),
      ...redeemedGroups.map((g) => ({
        ...g, name: "Resgate de investimentos",
        sharePct: share(g.totalCents, sourceTotal),
      })),
      ...(deficitCents > 0 ? [{
        name: "Saldo de meses anteriores", color: "#64748B",
        totalCents: deficitCents, sharePct: share(deficitCents, sourceTotal),
      }] : []),
    ],
    destinations: [
      ...expenseGroups.map((g) => ({
        ...g, kind: "despesa" as const,
        sharePct: share(g.totalCents, destinationTotal),
      })),
      ...(investedCents > 0 ? [{
        name: "Guardado / investido", color: "#0284C7",
        totalCents: investedCents, kind: "guardado" as const,
        sharePct: share(investedCents, destinationTotal),
      }] : []),
      ...(leftoverCents > 0 ? [{
        name: "Sobrou no mês", color: "#0F766E",
        totalCents: leftoverCents, kind: "sobra" as const,
        sharePct: share(leftoverCents, destinationTotal),
      }] : []),
    ],
  };
}

/* ---------------- orçamento inteligente ---------------- */

export type BudgetSuggestion = {
  categoryId: number;
  name: string;
  color: string;
  currentBudgetCents: number | null;
  suggestedCents: number;
  historyCents: number[];
  medianCents: number;
  currentMonthCents: number;
  projectedMonthCents: number;
  confidence: "baixa" | "media" | "alta";
  reason: string;
};

const roundUpToTenReais = (cents: number): number =>
  Math.max(1000, Math.ceil(cents / 1000) * 1000);

export function budgetSuggestions(input: {
  today: string;
  rows: Phase3Tx[];
  categories: Phase3Category[];
}): BudgetSuggestion[] {
  const currentMonth = input.today.slice(0, 7);
  const completeMonths = [3, 2, 1].map((back) =>
    phase3ShiftMonth(currentMonth, -back));
  const dayOfMonth = Math.max(1, Number(input.today.slice(8, 10)) || 1);
  const daysInMonth = Number(phase3MonthEnd(currentMonth).slice(8, 10));
  const out: BudgetSuggestion[] = [];
  for (const cat of input.categories) {
    if (cat.type !== "despesa" || isInvestmentCategory(cat.name)) continue;
    const paidIn = (month: string) => input.rows
      .filter((r) => r.categoryId === cat.id && r.type === "despesa"
        && r.status === "pago" && r.date.startsWith(month))
      .reduce((s, r) => s + r.amountCents, 0);
    const historyCents = completeMonths.map(paidIn);
    const observed = historyCents.filter((v) => v > 0);
    const currentMonthCents = input.rows
      .filter((r) => r.categoryId === cat.id && r.type === "despesa"
        && r.date.startsWith(currentMonth))
      .reduce((s, r) => s + r.amountCents, 0);
    if (observed.length === 0 && currentMonthCents === 0 && cat.budgetCents === null) {
      continue;
    }
    const medianCents = median(observed);
    const projectedMonthCents = Math.round(
      (currentMonthCents / dayOfMonth) * daysInMonth,
    );
    // Sugestão ancorada no histórico; mês atual só puxa um pouco para
    // não transformar um gasto fora da curva em teto permanente.
    const base = medianCents > 0
      ? Math.round(medianCents * 0.8 + Math.min(projectedMonthCents, medianCents * 1.5) * 0.2)
      : projectedMonthCents;
    const suggestedCents = roundUpToTenReais(base);
    const confidence = observed.length >= 3 ? "alta"
      : observed.length === 2 ? "media" : "baixa";
    out.push({
      categoryId: cat.id, name: cat.name, color: cat.color,
      currentBudgetCents: cat.budgetCents,
      suggestedCents, historyCents, medianCents,
      currentMonthCents, projectedMonthCents, confidence,
      reason: observed.length > 0
        ? `Mediana dos últimos ${observed.length} ${observed.length === 1 ? "mês fechado" : "meses fechados"} com gasto, com folga arredondada.`
        : "Sem histórico fechado: estimativa pelo ritmo do mês atual.",
    });
  }
  return out.sort((a, b) => b.suggestedCents - a.suggestedCents);
}

/* ---------------- metas com marcos ---------------- */

export type GoalMilestone = {
  id: number;
  kind: "meta" | "caixinha";
  title: string;
  targetCents: number;
  currentCents: number;
  remainingCents: number;
  progressPct: number;
  deadline: string | null;
  monthsLeft: number | null;
  requiredMonthlyCents: number;
  status: "concluida" | "atrasada" | "apertada" | "em_dia" | "sem_prazo";
  milestones: { pct: number; amountCents: number; reached: boolean }[];
  nextMilestone: { pct: number; amountCents: number; missingCents: number } | null;
  celebration: string | null;
};

export function goalMilestones(
  goals: Phase3GoalInput[], today: string,
): GoalMilestone[] {
  return goals.filter((g) => g.targetCents > 0).map((g) => {
    const progressPct = Math.min(100,
      Math.round((g.currentCents / g.targetCents) * 1000) / 10);
    const remainingCents = Math.max(0, g.targetCents - g.currentCents);
    const milestones = [25, 50, 75, 100].map((pct) => {
      const amountCents = Math.ceil((g.targetCents * pct) / 100);
      return { pct, amountCents, reached: g.currentCents >= amountCents };
    });
    const next = milestones.find((m) => !m.reached) ?? null;
    let monthsLeft: number | null = null;
    let status: GoalMilestone["status"] = remainingCents === 0
      ? "concluida" : g.deadline ? "em_dia" : "sem_prazo";
    if (g.deadline && remainingCents > 0) {
      const daysLeft = phase3DiffDays(today, g.deadline);
      monthsLeft = Math.max(0, Math.ceil(daysLeft / 30.44));
      if (daysLeft < 0) status = "atrasada";
      else if (g.createdAt) {
        const created = g.createdAt.slice(0, 10);
        const totalDays = Math.max(1, phase3DiffDays(created, g.deadline));
        const elapsedPct = Math.min(100, Math.max(0,
          (phase3DiffDays(created, today) / totalDays) * 100));
        if (progressPct + 10 < elapsedPct) status = "atrasada";
        else if (progressPct + 3 < elapsedPct) status = "apertada";
      } else if (monthsLeft <= 1) status = "apertada";
    }
    const divisor = monthsLeft === null ? 12 : Math.max(1, monthsLeft);
    const reachedCount = milestones.filter((m) => m.reached).length;
    return {
      id: g.id, kind: g.kind, title: g.title,
      targetCents: g.targetCents, currentCents: g.currentCents,
      remainingCents, progressPct, deadline: g.deadline,
      monthsLeft,
      requiredMonthlyCents: remainingCents === 0 ? 0
        : Math.ceil(remainingCents / divisor),
      status, milestones,
      nextMilestone: next ? {
        pct: next.pct, amountCents: next.amountCents,
        missingCents: Math.max(0, next.amountCents - g.currentCents),
      } : null,
      celebration: remainingCents === 0
        ? "Meta concluída. Parabéns!"
        : reachedCount > 0
          ? `Marco de ${milestones[reachedCount - 1]?.pct}% alcançado.`
          : null,
    };
  }).sort((a, b) =>
    Number(a.status === "concluida") - Number(b.status === "concluida")
    || b.progressPct - a.progressPct);
}

/* ---------------- alertas proativos ---------------- */

export function proactiveAlerts(input: {
  today: string;
  rows: Phase3Tx[];
  categories: Phase3Category[];
  forecasts: BalanceForecast[];
  goals: GoalMilestone[];
  subscriptions: Phase3SubscriptionInput[];
  invoices: Phase3InvoiceInput[];
  monthlyIncomeCents: number;
}): Phase3Alert[] {
  const alerts: Phase3Alert[] = [];
  const currentMonth = input.today.slice(0, 7);
  const dayOfMonth = Math.max(1, Number(input.today.slice(8, 10)) || 1);
  const daysInMonth = Number(phase3MonthEnd(currentMonth).slice(8, 10));

  for (const cat of input.categories) {
    if (cat.type !== "despesa") continue;
    const spent = input.rows
      .filter((r) => r.categoryId === cat.id && r.type === "despesa"
        && r.date.startsWith(currentMonth))
      .reduce((s, r) => s + r.amountCents, 0);
    if (cat.budgetCents && cat.budgetCents > 0) {
      const pct = Math.round((spent / cat.budgetCents) * 100);
      if (spent > cat.budgetCents) {
        alerts.push({
          id: `fase3-orcamento-estourado-${cat.id}-${currentMonth}`,
          kind: "orcamento", severity: "danger",
          title: `Orçamento de ${cat.name} estourado`,
          detail: `${pct}% do teto do mês já foi usado.`,
          amountCents: spent - cat.budgetCents,
          action: "Revisar orçamento",
        });
      } else if (pct >= 80) {
        alerts.push({
          id: `fase3-orcamento-perto-${cat.id}-${currentMonth}`,
          kind: "orcamento", severity: "warn",
          title: `Orçamento de ${cat.name} perto do limite`,
          detail: `${pct}% do teto do mês já foi usado.`,
          amountCents: cat.budgetCents - spent,
          action: "Revisar orçamento",
        });
      }
    }
    const history = [3, 2, 1].map((back) => {
      const month = phase3ShiftMonth(currentMonth, -back);
      return input.rows
        .filter((r) => r.categoryId === cat.id && r.type === "despesa"
          && r.status === "pago" && r.date.startsWith(month))
        .reduce((s, r) => s + r.amountCents, 0);
    }).filter((v) => v > 0);
    const baseline = median(history);
    const projected = Math.round((spent / dayOfMonth) * daysInMonth);
    if (history.length >= 2 && baseline >= 10000
      && projected >= baseline * 1.5 && projected - baseline >= 10000) {
      alerts.push({
        id: `fase3-gasto-fora-padrao-${cat.id}-${currentMonth}`,
        kind: "gasto-fora-padrao", severity: "warn",
        title: `Gasto fora do padrão em ${cat.name}`,
        detail: `No ritmo atual, o mês fecha bem acima do seu padrão recente.`,
        amountCents: projected,
        action: "Ver comparador",
      });
    }
  }

  for (const tx of input.rows) {
    if (tx.status !== "pendente" || tx.type !== "despesa") continue;
    const days = phase3DiffDays(input.today, tx.date);
    if (days < 0) {
      alerts.push({
        id: `fase3-conta-vencida-${tx.id ?? tx.date}-${tx.date}`,
        kind: "a-pagar", severity: "danger",
        title: `Conta vencida: ${tx.description || tx.categoryName}`,
        detail: `Venceu há ${-days} ${days === -1 ? "dia" : "dias"}.`,
        amountCents: tx.amountCents, action: "Ver lançamentos",
      });
    } else if (days <= 7) {
      alerts.push({
        id: `fase3-conta-vencendo-${tx.id ?? tx.date}-${tx.date}`,
        kind: "a-pagar", severity: "warn",
        title: `Conta a pagar: ${tx.description || tx.categoryName}`,
        detail: days === 0 ? "Vence hoje." : `Vence em ${days} ${days === 1 ? "dia" : "dias"}.`,
        amountCents: tx.amountCents, action: "Ver lançamentos",
      });
    }
  }

  for (const inv of input.invoices) {
    const days = phase3DiffDays(input.today, inv.dueDate);
    if (inv.remainingCents > 0 && days >= 0 && days <= 7) {
      alerts.push({
        id: `fase3-fatura-${inv.cardId}-${inv.dueDate}`,
        kind: "fatura", severity: days <= 2 ? "danger" : "warn",
        title: `Fatura ${inv.cardName} perto do vencimento`,
        detail: days === 0 ? "Vence hoje." : `Vence em ${days} ${days === 1 ? "dia" : "dias"}.`,
        amountCents: inv.remainingCents, action: "Ver faturas",
      });
    }
  }

  const forecast30 = input.forecasts.find((f) => f.days === 30);
  if (forecast30 && forecast30.withRhythmBalanceCents < 0) {
    alerts.push({
      id: `fase3-saldo-negativo-${forecast30.until}`,
      kind: "saldo", severity: "danger",
      title: "Saldo pode ficar negativo em 30 dias",
      detail: "Mantendo os compromissos conhecidos e seu ritmo recente de gasto, a projeção fecha abaixo de zero.",
      amountCents: forecast30.withRhythmBalanceCents,
      action: "Ver previsão",
    });
  } else if (forecast30 && forecast30.withRhythmBalanceCents >= 0
    && forecast30.cashOutflowCents > forecast30.withRhythmBalanceCents
    && forecast30.cashOutflowCents > 0) {
    alerts.push({
      id: `fase3-saldo-baixo-${forecast30.until}`,
      kind: "saldo", severity: "warn",
      title: "Saldo projetado apertado em 30 dias",
      detail: "Os compromissos de caixa conhecidos passam do saldo projetado no ritmo atual.",
      amountCents: forecast30.withRhythmBalanceCents,
      action: "Ver previsão",
    });
  }

  for (const goal of input.goals) {
    if (goal.status === "atrasada" || goal.status === "apertada") {
      alerts.push({
        id: `fase3-meta-${goal.kind}-${goal.id}-${goal.deadline ?? "sem-prazo"}`,
        kind: "meta", severity: goal.status === "atrasada" ? "danger" : "warn",
        title: `Meta ${goal.title} ${goal.status === "atrasada" ? "atrasada" : "apertada"}`,
        detail: goal.deadline
          ? `Para chegar no prazo, guarde cerca do valor mensal indicado na central.`
          : "A meta precisa de um ritmo maior para não ficar para trás.",
        amountCents: goal.requiredMonthlyCents,
        action: "Ver metas",
      });
    }
  }

  const subsTotal = input.subscriptions.reduce((s, x) => s + x.amountCents, 0);
  for (const sub of input.subscriptions) {
    const days = phase3DiffDays(input.today, sub.nextExpectedDate);
    if (sub.priceIncreased) {
      alerts.push({
        id: `fase3-assinatura-subiu-${sub.key}-${sub.nextExpectedDate}`,
        kind: "assinatura", severity: "warn",
        title: `Assinatura ${sub.name} subiu de preço`,
        detail: sub.changePct !== null
          ? `A cobrança recente ficou ${Math.abs(sub.changePct).toLocaleString("pt-BR")}% acima do valor anterior detectado.`
          : "A cobrança recente ficou acima do valor anterior detectado.",
        amountCents: sub.amountCents, action: "Ver radar",
      });
    } else if (days >= 0 && days <= 7) {
      alerts.push({
        id: `fase3-assinatura-vencendo-${sub.key}-${sub.nextExpectedDate}`,
        kind: "assinatura", severity: "info",
        title: `Assinatura ${sub.name} cobra em breve`,
        detail: days === 0 ? "Cobrança estimada para hoje."
          : `Cobrança estimada em ${days} ${days === 1 ? "dia" : "dias"}.`,
        amountCents: sub.amountCents, action: "Ver radar",
      });
    }
  }
  if (input.monthlyIncomeCents > 0 && subsTotal > input.monthlyIncomeCents * 0.15) {
    alerts.push({
      id: `fase3-assinaturas-peso-${currentMonth}`,
      kind: "assinatura", severity: "warn",
      title: "Assinaturas pesando na renda",
      detail: "As recorrências detectadas passam de 15% da sua renda mensal de referência.",
      amountCents: subsTotal, action: "Ver radar",
    });
  }

  const rank = { danger: 0, warn: 1, info: 2 } as const;
  const unique = new Map(alerts.map((a) => [a.id, a]));
  return [...unique.values()]
    .sort((a, b) => rank[a.severity] - rank[b.severity]
      || a.title.localeCompare(b.title, "pt-BR"))
    .slice(0, 30);
}

/* ---------------- simuladores avançados ---------------- */

export function simulateInstallmentPurchase(input: {
  priceCents: number;
  downPaymentCents: number;
  installments: number;
  monthlyRatePct: number;
  cashDiscountPct: number;
}) {
  const financedCents = Math.max(0, input.priceCents - input.downPaymentCents);
  const n = Math.max(1, Math.floor(input.installments));
  const rate = Math.max(0, input.monthlyRatePct) / 100;
  const installmentCents = financedCents === 0 ? 0
    : rate === 0 ? Math.ceil(financedCents / n)
      : Math.ceil((financedCents * rate) / (1 - Math.pow(1 + rate, -n)));
  const totalInstallmentsCents = installmentCents * n;
  const totalCents = input.downPaymentCents + totalInstallmentsCents;
  const cashPriceCents = Math.round(
    input.priceCents * (1 - Math.min(100, Math.max(0, input.cashDiscountPct)) / 100),
  );
  return {
    financedCents, installmentCents, totalInstallmentsCents, totalCents,
    interestCents: Math.max(0, totalInstallmentsCents - financedCents),
    cashPriceCents,
    differenceVsCashCents: totalCents - cashPriceCents,
  };
}

export function simulateGoal(input: {
  targetCents: number;
  currentCents: number;
  monthlyCents: number;
  monthlyRatePct: number;
  deadlineMonths: number | null;
}) {
  const rate = Math.max(0, input.monthlyRatePct) / 100;
  const future = (months: number) => {
    if (months <= 0) return input.currentCents;
    if (rate === 0) return input.currentCents + input.monthlyCents * months;
    const factor = Math.pow(1 + rate, months);
    return input.currentCents * factor
      + input.monthlyCents * ((factor - 1) / rate);
  };
  let monthsNeeded: number | null = null;
  if (input.currentCents >= input.targetCents) monthsNeeded = 0;
  else {
    for (let m = 1; m <= 600; m++) {
      if (future(m) >= input.targetCents) { monthsNeeded = m; break; }
    }
  }
  const requiredMonthlyCents = input.deadlineMonths && input.deadlineMonths > 0
    ? (() => {
        const n = input.deadlineMonths;
        if (future(0) >= input.targetCents) return 0;
        if (rate === 0) {
          return Math.max(0, Math.ceil((input.targetCents - input.currentCents) / n));
        }
        const factor = Math.pow(1 + rate, n);
        const missing = input.targetCents - input.currentCents * factor;
        return missing <= 0 ? 0
          : Math.ceil((missing * rate) / (factor - 1));
      })()
    : null;
  return {
    remainingCents: Math.max(0, input.targetCents - input.currentCents),
    monthsNeeded,
    requiredMonthlyCents,
    projectedAtDeadlineCents: input.deadlineMonths
      ? Math.round(future(input.deadlineMonths)) : null,
  };
}

export function simulateDebtPayoff(input: {
  balanceCents: number;
  monthlyPaymentCents: number;
  monthlyRatePct: number;
  extraMonthlyCents: number;
}) {
  const run = (payment: number) => {
    let balance = Math.max(0, input.balanceCents);
    let months = 0;
    let interestCents = 0;
    let paidCents = 0;
    const rate = Math.max(0, input.monthlyRatePct) / 100;
    while (balance > 0 && months < 600) {
      const interest = Math.round(balance * rate);
      if (payment <= interest) return null;
      const due = balance + interest;
      const paid = Math.min(payment, due);
      interestCents += interest;
      paidCents += paid;
      balance = due - paid;
      months += 1;
    }
    return balance > 0 ? null : { months, interestCents, paidCents };
  };
  const base = run(Math.max(0, input.monthlyPaymentCents));
  const accelerated = run(
    Math.max(0, input.monthlyPaymentCents + input.extraMonthlyCents),
  );
  return {
    base, accelerated,
    monthsSaved: base && accelerated ? base.months - accelerated.months : null,
    interestSavedCents: base && accelerated
      ? base.interestCents - accelerated.interestCents : null,
  };
}

export function simulateBudgetImpact(input: {
  monthlyIncomeCents: number;
  monthlyExpenseCents: number;
  currentBalanceCents: number;
  purchaseCents: number;
  installments: number;
}) {
  const n = Math.max(1, Math.floor(input.installments));
  const monthlyPurchaseCents = Math.ceil(Math.max(0, input.purchaseCents) / n);
  const monthlyLeftoverBeforeCents =
    input.monthlyIncomeCents - input.monthlyExpenseCents;
  const monthlyLeftoverAfterCents =
    monthlyLeftoverBeforeCents - monthlyPurchaseCents;
  return {
    monthlyPurchaseCents,
    monthlyLeftoverBeforeCents,
    monthlyLeftoverAfterCents,
    incomeSharePct: input.monthlyIncomeCents > 0
      ? Math.round((monthlyPurchaseCents / input.monthlyIncomeCents) * 1000) / 10
      : null,
    balanceAfterCashCents: input.currentBalanceCents - input.purchaseCents,
    fitsMonthly: monthlyLeftoverAfterCents >= 0,
  };
}
