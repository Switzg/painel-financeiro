// Cliente RPC tipado do Meryw.
// Cada chamada faz POST /api com { action, args } e devolve o resultado;
// erros do servidor chegam como { error: "mensagem" } e viram Error aqui,
// para a interface mostrar a mensagem em pt-BR.
//
// A sessão mora num cookie httpOnly (o JavaScript não lê o token).
// O campo token dos args é só compatibilidade: o valor sentinela
// "sessao" significa "logado pelo cookie" e é removido aqui antes de
// enviar; um token antigo de verdade (migração) vai uma vez e o
// servidor o transforma em cookie. O cabeçalho x-csrf-token repete o
// cookie pf_csrf (double-submit contra CSRF).

import type {
  ExpansionKind, ExpansionMeta, ExpansionRecord,
  annualRetrospective, carStats, challengesAndRoundups, expansionAlerts,
  houseBills, moodStats, shoppingAndPrices, spendingPatterns, taxAndMei,
  tripDailyBudget, walletAndDividends, wealthAndInflation,
} from "../server/phase5";
import type { AccountPrefs } from "../server/accountPrefs";

export type { AccountPrefs };

type TxType = "receita" | "despesa";
type TxStatus = "pago" | "pendente";
type Role = "admin" | "user";

export type PaymentMethod =
  | "Pix" | "Transferência bancária" | "Cartão de Crédito" | "Cartão de Débito" | "Dinheiro"
  | "Cartão Corp (VR)" | "Boleto" | "Outro";

export type SubscriptionStatus = "gratuita" | "paga" | "atrasada";

/** Recursos liberados por plano (entitlements). O servidor decide o
    que cada plano libera; o cliente só mostra check/x e bloqueia a
    tela quando featureAccess nega. */
export type EntitlementKey =
  | "exportacao" | "relatorios" | "caixinhas" | "faturas"
  | "gastos_publicos" | "dividir_conta" | "assinaturas"
  | "simulador" | "viagem" | "importar_foto" | "importar_extrato"
  | "termometro" | "cofre_quase" | "previsao_fatura" | "vazamentos"
  | "desafio_dois" | "capsula_tempo" | "modo_salario" | "dia_perfeito"
  | "horas_vida" | "arvore_patrimonio"
  | "orcamentos" | "metas" | "calendario" | "parcelamentos" | "perfil_publico"
  | "central_financeira" | "organizacao" | "expansao";

/** Item do catálogo de recursos (rótulo/descrição vindos do servidor). */
export type EntitlementCatalogItem = {
  key: EntitlementKey; label: string; description: string;
};

export type ProfileVisibility = "publico" | "privado";

/** Links sociais do perfil (todos opcionais; vazio apaga). */
export type SocialLinks = {
  instagram: string | null; whatsapp: string | null;
  youtube: string | null; discord: string | null;
  contactEmail: string | null; website: string | null;
};

export type NotificationOut = {
  id: number; type: string; title: string; message: string;
  linkKind: string | null; linkId: number | null;
  read: boolean; createdAt: string;
};

export type NewsOut = {
  id: number; title: string; summary: string; body: string;
  category: string; imageUrl: string | null;
  published: boolean; suspended: boolean; featured: boolean; views: number;
  authorId: number | null; authorName: string | null;
  createdAt: string; updatedAt: string;
};

export type MediaPurpose = "banner" | "aviso" | "geral";
export type LibraryImageOut = {
  id: string; url: string; name: string; purpose: MediaPurpose;
  contentType: string; byteSize: number; addedAt: number;
  inLibrary: boolean; builtin: boolean;
  usedNews: number; usedBanners: number;
};
export type BannerOut = {
  id: number; title: string; description: string;
  imageUrl: string | null; linkUrl: string | null;
  active: boolean; suspended: boolean; sort: number; views: number; clicks: number;
  endsOn: string | null;
  createdAt: string; updatedAt: string;
};

export type ReportStatus = "pendente" | "em_analise" | "resolvida" | "rejeitada";
export type ReportOut = {
  id: number;
  reporterId: number; reporterName: string | null;
  reporterUsername: string | null;
  reportedUserId: number; reportedName: string | null;
  reportedUsername: string | null;
  reason: string; detail: string | null;
  status: ReportStatus;
  assignedAdminId: number | null; assignedName: string | null;
  resolution: string | null;
  createdAt: string; updatedAt: string;
};

export type AchievementOut = {
  key: string; title: string; description: string;
  unlocked: boolean; progress: number; target: number;
};

export type GoalOut = {
  id: number; title: string;
  targetCents: number; currentCents: number;
  deadline: string | null; progressPercent: number;
  createdAt: string; updatedAt: string;
};

export type PreferencesOut = {
  notifyTickets: boolean; notifyNews: boolean; notifyBroadcast: boolean;
};

export type SubscriptionPaymentOut = {
  id: number; userId: number;
  userName: string | null; username: string | null;
  amountCents: number; method: string; note: string | null;
  months: number | null;
  recordedBy: number | null; recordedByName: string | null;
  createdAt: string;
};

export type UserOut = {
  id: number; name: string; username: string | null; email: string;
  role: Role; subscriptionStatus: SubscriptionStatus;
  planId: number | null; planExpiresAt: string | null;
  profileVisibility: ProfileVisibility; bio: string | null;
  /** Opt-in: gastos públicos na página inicial (somente leitura). */
  publicExpenses: boolean;
  /** Máscara própria: valores escondidos mesmo com gastos públicos. */
  publicExpensesMaskValues: boolean;
  verified: boolean; socialLinks: SocialLinks;
  followersCount: number; followingCount: number;
  memberSince: string;
  legalAcceptedAt: string | null;
  privacyPolicyVersion: string | null;
  cookiesPolicyVersion: string | null;
  /** Tour guiado já concluído/pulado nesta conta (null = ainda não). */
  tourSeenAt: string | null;
  /** Preferências da conta (layout, filtros salvos, primeiros passos
      e alertas dispensados); null = ainda não migradas do aparelho. */
  accountPrefs: AccountPrefs | null;
};
export type MemberProfileOut = {
  name: string; username: string | null; bio: string | null;
  planName: string | null; memberSince: string;
  role?: Role; visibility?: ProfileVisibility;
  isMe?: boolean; subscriptionStatus?: SubscriptionStatus | null;
  verified: boolean; socialLinks: SocialLinks;
  followersCount: number; followingCount: number;
  isFollowing: boolean;
};
/** Pessoa que optou por deixar os gastos públicos (página inicial). */
export type PublicProfileOut = {
  id: number; name: string; username: string | null; bio: string | null;
  role: Role; verified: boolean; memberSince: string;
  maskedValues: boolean;
};
export type SiteSettingsOut = {
  siteName: string; siteDescription: string; maintenanceMessage: string;
  supportNotice: string; maxOpenTickets: number;
};

export type PlanOut = {
  id: number; name: string; priceCents: number;
  features: string[]; active: boolean;
  supportPriority: TicketPriority;
  /** Recursos que este plano libera (check/x na tela de planos). */
  entitlements: Record<EntitlementKey, boolean>;
};

/** Resultado do campo único de código (cupom ou licença). Licença
    ativa o plano na hora; cupom de 100% também ativa; cupom menor
    só mostra o desconto (não consome o código nem ativa nada). */
export type RedeemCodeOut = {
  kind: "licenca" | "cupom";
  ok?: boolean;
  planName?: string;
  planExpiresAt?: string | null;
  code?: string;
  percent?: number;
  planId?: number | null;
  priceCents?: number | null;
  discountedPriceCents?: number | null;
  /** Cupom sem plano fixo: desconto já calculado p/ cada plano pago. */
  discounts?: { planId: number; planName: string; priceCents: number; discountedPriceCents: number }[];
  activated?: boolean;
};

/** Divisão de conta com outra pessoa do Meryw (@usuário). O
    lançamento só entra nos painéis quando quem recebe aceita. */
export type SplitStatus = "pendente" | "aceita" | "recusada" | "cancelada";
export type SplitOut = {
  id: number;
  creatorName: string; creatorUsername: string | null;
  targetName: string; targetUsername: string | null;
  description: string;
  totalCents: number; shareCents: number;
  date: string; categoryName: string;
  status: SplitStatus;
  createdAt: string; respondedAt: string | null;
};

/** Assinatura/recorrência detectada nos lançamentos (valor parecido
    repetindo mês a mês), com a próxima cobrança estimada. */
export type DetectedSubscriptionOut = {
  key: string; name: string; categoryName: string;
  amountCents: number; occurrences: number; months: number;
  lastDate: string; nextExpectedDate: string;
  /** Radar: faixa de valores, última cobrança e variação de preço. */
  minAmountCents: number; maxAmountCents: number;
  amountVariationPct: number;
  latestAmountCents: number;
  previousAmountCents: number | null;
  changeCents: number | null;
  changePct: number | null;
  priceIncreased: boolean;
  annualCents: number;
  nextExpectedDates: string[];
  confidence: "baixa" | "media" | "alta";
};

/** Viagem com orçamento: gasto/pendente/restante calculados dos
    lançamentos vinculados (tripId). */
export type TripOut = {
  id: number; name: string; destination: string;
  budgetCents: number; startDate: string; endDate: string;
  spentCents: number; pendingCents: number; remainingCents: number;
  txCount: number;
};



/** Organização avançada (fase 4). */
export type Phase4Category = { id: number; name: string; type: TxType; color: string };
export type Phase4Out = {
  locked: boolean; today: string;
  categories: Phase4Category[];
  trash: { id: number; label: string; amountCents: number;
    deletedAt: string; expiresAt: string; daysLeft: number }[];
  templates: { id: number; name: string; type: TxType;
    amountCents: number | null; categoryId: number; categoryName: string;
    description: string; paymentMethod: string | null;
    cardLabel: string | null; status: string }[];
  rules: { id: number; pattern: string; categoryId: number;
    categoryName: string; type: string; priority: number; active: boolean }[];
  attachments: { id: number; transactionId: number | null; filename: string;
    contentType: string; byteSize: number; createdAt: string;
    txDescription: string | null; txDate: string | null }[];
  attachmentBytes: number;
  reminders: { id: number; title: string; dueDate: string; kind: string;
    note: string | null; repeatKind: string; done: boolean; daysLeft: number }[];
  smartReminders: { id: string; title: string; detail: string;
    dueDate: string; daysLeft: number }[];
  family: {
    id: number; ownerId: number; name: string; kind: string;
    myRole: string; myStatus: string;
    members: { id: number; userId: number; role: string; status: string;
      name: string; username: string | null; isMe: boolean }[];
    entries: { id: number; createdBy: number; authorName: string;
      type: string; amountCents: number; description: string;
      categoryName: string | null; date: string; isMine: boolean }[];
    totals: { incomeCents: number; expenseCents: number; balanceCents: number };
  }[];
  groups: {
    id: number; ownerId: number; name: string; isOwner: boolean;
    members: { id: number; userId: number | null; name: string;
      balanceCents: number }[];
    expenses: { id: number; paidByMemberId: number; paidByName: string;
      description: string; amountCents: number; date: string }[];
    settlements: { id: number; fromMemberId: number; toMemberId: number;
      fromName: string; toName: string; amountCents: number; date: string }[];
    suggestions: { fromMemberId: number; toMemberId: number;
      fromName: string; toName: string; amountCents: number }[];
    totalCents: number;
  }[];
  sharedGoals: {
    id: number; creatorId: number; partnerId: number; title: string;
    targetCents: number; deadline: string | null; status: string;
    otherName: string; otherUsername: string | null; role: string;
    contributions: { id: number; userId: number; authorName: string;
      amountCents: number; note: string | null; date: string;
      isMine: boolean }[];
    myCents: number; otherCents: number; totalCents: number;
    progressPercent: number; done: boolean;
  }[];
  activity: { action: string; label: string; detail: string | null;
    createdAt: string }[];
  passkeyCount: number;
  recentTx: { id: number; label: string }[];
  updates: readonly { date: string; title: string;
    items: readonly string[] }[];
  help: readonly { id: string; screen: string; title: string; body: string }[];
};
export type PublicStatusOut = {
  ok: boolean; checkedAt: string; latencyMs: number; maintenance: boolean;
  services: { id: string; label: string; status: string }[];
};
export type Phase4ExportOut = {
  period: string; month: string; year: number; ownerName: string;
  generatedAt: string;
  summary: { incomeCents: number; expenseCents: number; netCents: number;
    count: number; pendingCents: number };
  categories: { name: string; totalCents: number }[];
  months: { month: string; incomeCents: number; expenseCents: number;
    netCents: number }[];
  rows: { date: string; type: TxType; categoryName: string;
    description: string; amountCents: number; status: string;
    paymentMethod: string | null; cardLabel: string | null;
    installmentCurrent: number | null; installmentTotal: number | null }[];
};

/** Expansão Meryw: sugestões aprovadas 1–15, 18–30, 33–47, 98–100. */
export type { ExpansionKind, ExpansionMeta, ExpansionRecord };
export type ExpansionOut = {
  locked: boolean; today: string; ownerName: string;
  records: ExpansionRecord[];
  categories: Phase4Category[];
  cards: { id: number; name: string; closingDay: number; dueDay: number;
    limitCents: number | null }[];
  caixinhas: { id: number; name: string; kind: string; netCents: number;
    grossKnown: boolean; goalCents: number | null;
    maturityDate: string | null }[];
  trips: { id: number; name: string; destination: string;
    budgetCents: number; startDate: string; endDate: string;
    spentCents: number; pendingCents: number; remainingCents: number;
    daily: ReturnType<typeof tripDailyBudget> }[];
  goals: GoalOut[];
  attachments: { id: number; filename: string; byteSize: number;
    createdAt: string }[];
  balanceCents: number; caixinhasCents: number;
  monthlyCardSpendCents: number;
  cardOffers: { id: number; title: string; annualFeeCents: number;
    cashbackCents: number; points: number; pointsValueCents: number;
    benefitsCents: number; grossBenefitCents: number;
    netBenefitCents: number; effectiveReturnPercent: number }[];
  miles: { id: number; title: string; quantity: number;
    dueDate: string | null; status: string; daysLeft: number | null;
    estimatedValueCents: number }[];
  shopping: ReturnType<typeof shoppingAndPrices>;
  car: ReturnType<typeof carStats>;
  house: ReturnType<typeof houseBills>;
  patterns: ReturnType<typeof spendingPatterns>;
  habits: ReturnType<typeof challengesAndRoundups>;
  wealth: ReturnType<typeof wealthAndInflation>;
  wallet: ReturnType<typeof walletAndDividends>;
  taxMei: ReturnType<typeof taxAndMei>;
  mood: ReturnType<typeof moodStats>;
  retrospectiveYears: string[];
  retrospective: ReturnType<typeof annualRetrospective>;
  alerts: ReturnType<typeof expansionAlerts>;
};
export type ExpansionReceiptOut = {
  number: string; issuer: string; payer: string; service: string;
  amountCents: number; date: string;
};

/** Central financeira (fase 3): resumos, previsão, comparador, mapa,
    orçamento sugerido, metas com marcos e alertas proativos. Tudo é
    cálculo sobre dados que a conta já tem; seções com trava de plano
    própria vêm null quando o plano não libera. */
export type Phase3PeriodOut = {
  start: string; end: string;
  incomeCents: number; expenseCents: number; netCents: number;
  count: number; pendingIncomeCents: number; pendingExpenseCents: number;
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
    incomeChangePct: number | null; expenseChangePct: number | null;
    netChangeCents: number;
  };
  highlights: string[];
};
export type Phase3ForecastOut = {
  days: number; until: string;
  knownIncomeCents: number; knownExpenseCents: number;
  recurringExpenseCents: number; installmentExpenseCents: number;
  rhythmExpenseCents: number;
  knownOnlyBalanceCents: number; withRhythmBalanceCents: number;
  cashOutflowCents: number; invoiceDueCents: number;
};
export type Phase3MonthOut = {
  month: string; incomeCents: number; expenseCents: number;
  netCents: number; count: number;
  pendingIncomeCents: number; pendingExpenseCents: number;
  categories: {
    categoryId: number; name: string; color: string;
    type: TxType; totalCents: number; count: number;
  }[];
};
export type Phase3Out = {
  today: string;
  balanceCents: number;
  monthlyIncomeCents: number;
  monthlyExpenseCents: number;
  access: {
    assinaturas: boolean; orcamentos: boolean;
    metas: boolean; simulador: boolean;
  };
  weekly: Phase3PeriodOut;
  monthly: Phase3PeriodOut;
  dailyRhythmCents: number;
  forecasts: Phase3ForecastOut[];
  months: Phase3MonthOut[];
  moneyMap: {
    month: string; incomeCents: number; expenseCents: number;
    investedCents: number; leftoverCents: number; deficitCents: number;
    sources: { name: string; color: string; totalCents: number; sharePct: number }[];
    destinations: {
      name: string; color: string; totalCents: number; sharePct: number;
      kind: "despesa" | "guardado" | "sobra";
    }[];
  };
  budgetSuggestions: {
    categoryId: number; name: string; color: string;
    currentBudgetCents: number | null; suggestedCents: number;
    historyCents: number[]; medianCents: number;
    currentMonthCents: number; projectedMonthCents: number;
    confidence: "baixa" | "media" | "alta"; reason: string;
  }[] | null;
  goals: {
    id: number; kind: "meta" | "caixinha"; title: string;
    targetCents: number; currentCents: number; remainingCents: number;
    progressPct: number; deadline: string | null;
    monthsLeft: number | null; requiredMonthlyCents: number;
    status: "concluida" | "atrasada" | "apertada" | "em_dia" | "sem_prazo";
    milestones: { pct: number; amountCents: number; reached: boolean }[];
    nextMilestone: { pct: number; amountCents: number; missingCents: number } | null;
    celebration: string | null;
  }[] | null;
  subscriptions: {
    items: DetectedSubscriptionOut[];
    totalMonthlyCents: number; totalAnnualCents: number;
  } | null;
  alerts: {
    id: string; kind: string;
    severity: "info" | "warn" | "danger";
    title: string; detail: string;
    amountCents?: number; action: string;
  }[];
};

export type InsightsOut = {
  balanceCents: number;
  termometro: {
    balanceCents: number; caixinhasCents: number;
    avgDailyExpenseCents: number; observedDays: number;
    freedomDays: number | null;
  } | null;
  vazamentos: { label: string; count: number; avgCents: number;
                monthlyCents: number }[] | null;
  previsaoFatura: {
    cardId: number; cardName: string; cycleStart: string;
    cycleEnd: string; dueDate: string; spentCents: number;
    projectedCents: number; daysElapsed: number; daysTotal: number;
  }[] | null;
  modoSalario: {
    salaryCents: number; salaryDate: string; contasCents: number;
    guardarCents: number; livreCents: number;
    avgMonthlyExpenseCents: number;
  } | null;
  horasVida: {
    monthlyIncomeCents: number | null;
    incomeSource: "salvo" | "salario" | "receitas" | null;
    hoursPerMonth: number;
    hourlyCents: number | null;
    monthExpenseCents: number;
    monthHours: number | null;
    recentExpenses: { description: string; amountCents: number;
                      date: string; hours: number | null }[];
  } | null;
  arvore: {
    totalCents: number; caixinhasCents: number; availableCents: number;
    monthNetCents: number; growth30Cents: number;
    health: "florindo" | "saudavel" | "murcha" | "seca";
    caixinhas: { id: number; name: string; netCents: number;
                 goalCents: number | null }[];
  } | null;
};
export type AlmostOut = {
  id: number; description: string; amountCents: number; createdAt: string;
};
export type CapsuleOut = {
  id: number; revealDate: string; createdAt: string; revealed: boolean;
  predictionCents: number | null; note: string | null;
  balanceCents: number | null; diffCents: number | null;
};
export type DuoOut = {
  id: number; creatorId: number; partnerId: number; title: string;
  targetCents: number; deadline: string | null; status: string;
  role: string; otherName: string; otherUsername: string | null;
  myCents: number; otherCents: number; totalCents: number;
  progressPercent: number; done: boolean; createdAt: string;
};
export type PerfectDayItemOut = {
  id: number; label: string; amountCents: number;
};
export type CouponOut = {
  id: number; code: string; percent: number;
  planId: number | null; planName: string | null;
  maxUses: number | null; usedCount: number;
  expiresAt: string | null; active: boolean; createdAt: string;
};
export type LicenseOut = {
  id: number; code: string; planId: number; planName: string;
  durationDays: number | null;
  status: "disponivel" | "resgatada" | "revogada";
  redeemedByName: string | null; redeemedByEmail: string | null;
  redeemedByUsername: string | null;
  redeemedAt: string | null; createdAt: string;
};
export type TicketCategory = string;
export type TicketPriority = "baixa" | "media" | "alta";
export type TicketStatus =
  | "aberto" | "em_atendimento" | "aguardando_usuario" | "fechado";
export type TicketCategoryOut = {
  id: number; slug: string; name: string; description: string;
  basePriority: TicketPriority; active: boolean; sort: number;
  derivedPriority?: TicketPriority;
};
export type TicketOut = {
  id: number; userId: number; subject: string;
  category: TicketCategory; categoryId: number | null;
  categoryName: string | null;
  priority: TicketPriority; prioritySource: string | null;
  resolution: string | null; status: TicketStatus;
  assignedAdminId: number | null; assignedName: string | null;
  ownerName: string | null; ownerEmail: string | null;
  ownerUsername: string | null;
  createdAt: string; updatedAt: string; closedAt: string | null;
};
export type TicketMessageOut = {
  id: number; authorUserId: number; authorName: string;
  authorUsername: string | null; authorRole: Role;
  isInternal: boolean;
  body: string; createdAt: string;
};

export type CategoryOut = {
  id: number; type: TxType; name: string; color: string;
  isDefault: boolean; budgetCents: number | null;
};

export type TxOut = {
  id: number; type: TxType; amountCents: number; date: string;
  categoryId: number; categoryName: string; categoryColor: string;
  description: string; recurring: boolean; seriesId: string | null;
  status: TxStatus; installmentCurrent: number | null; installmentTotal: number | null;
  paymentMethod: PaymentMethod | null; cardLabel: string | null;
  /** Caixinha vinculada (Investimentos: aporte/resgate ajusta o saldo). */
  caixinhaId: number | null;
  /** Caixinha do Pix: despesa saiu dela, receita entrou nela. */
  sourceCaixinhaId: number | null;
  /** Quanto mexeu na caixinha; null = valor inteiro. */
  sourceCaixinhaCents: number | null;
  /** Viagem vinculada (conta no orçamento da viagem), se houver. */
  tripId: number | null;
};

type MonthTotals = { month: string; receitas: number; despesas: number; saldo: number };

/** Fatura de um cartão de crédito: configuração + ciclo atual e
    anterior calculados dos lançamentos no crédito. */
export type CardInvoiceOut = {
  id: number; name: string;
  /** Texto que identifica o cartão no rótulo dos lançamentos;
      null = pega os que nenhum outro cartão identificou. */
  matchText: string | null;
  closingDay: number; dueDay: number;
  limitCents: number | null;
  /** Parcelas pendentes de faturas anteriores (manual, em centavos). */
  pendingPreviousCents: number;
  /** Compras no dia do fechamento vão para a próxima fatura. */
  closingDayNextInvoice: boolean;
  /** Data do fechamento do ciclo atual (dia configurado). */
  closingDate: string;
  cycleStart: string; cycleEnd: string;
  dueDate: string; daysToClose: number; daysToDue: number;
  nearClosing: boolean;
  cycleTotalCents: number; cycleCount: number;
  cyclePaidCents: number; cycleRemainingCents: number;
  prevCycleStart: string; prevCycleEnd: string;
  prevDueDate: string; daysToPrevDue: number;
  prevTotalCents: number; prevCount: number; prevPaidCents: number;
  nextCycleStart: string; nextCycleEnd: string; nextDueDate: string;
  nextTotalCents: number; nextCount: number; nextPaidCents: number;
  /** Fatura a pagar = a do próximo vencimento ainda não quitada:
      a anterior fechada aguardando vencimento, a atual aberta ou,
      pagas as anteriores, a do mês seguinte (payableKey). */
  payableKey: "anterior" | "atual" | "proxima";
  payableClosed: boolean;
  payableCycleStart: string; payableCycleEnd: string;
  payableDueDate: string; daysToPayableDue: number;
  payableTotalCents: number; payableCount: number;
  payablePaidCents: number; payableRemainingCents: number;
  /** Aproximado a pagar: restante da fatura a pagar + parcelas
      pendentes de faturas anteriores. */
  approxPayableCents: number;
  lastPayment: {
    id: number;
    amountCents: number; paidDate: string;
    cycleStart: string; cycleEnd: string; dueDate: string;
    sourceMethod: string | null; sourceLabel: string | null;
    /** Caixinha de onde saiu o dinheiro; null = não foi da caixinha. */
    caixinhaId: number | null; caixinhaCents: number | null;
    caixinhaName: string | null;
  } | null;
  nearDue: boolean;
  usagePct: number | null;
};

export type DashboardOut = {
  /** true quando é a visualização pública (sem login), só leitura. */
  readOnly: boolean;
  /** true quando os valores vêm mascarados (máscara geral ou da conta). */
  maskedValues?: boolean;
  ownerId: number;
  /** Nome do dono do painel exibido (sem e-mail nem outros dados da conta). */
  ownerName: string;
  ownerUsername: string | null;
  categories: CategoryOut[];
  transactions: TxOut[];
  summary: { receitas: number; despesas: number; saldo: number; count: number };
  pending: { aReceber: number; aPagar: number; count: number };
  projection: { saldoProjetado: number; receitasProjetadas: number; despesasProjetadas: number };
  previous: { month: string; receitas: number; despesas: number; saldo: number };
  upcoming: TxOut[];
  categoryTotals: {
    categoryId: number; name: string; color: string; type: TxType;
    totalCents: number; paidCents: number; count: number; budgetCents: number | null;
  }[];
  evolution: MonthTotals[];
  yearView: {
    year: number; months: MonthTotals[];
    receitas: number; despesas: number; saldo: number;
  };
  totalCount: number;
  /** Saldo acumulado de todos os meses (só realizados). */
  totalBalance: { receitas: number; despesas: number; saldo: number };
  /** Resumo do mês aberto: maior despesa, categoria que mais cresceu
      vs. mês anterior e total investido (aportes − resgates pagos). */
  monthSummary: {
    receitas: number; despesas: number; saldo: number;
    biggestExpense: {
      description: string; categoryName: string;
      amountCents: number; date: string;
    } | null;
    topGrowthCategory: {
      categoryId: number; name: string; color: string;
      currentCents: number; previousCents: number;
      deltaCents: number; deltaPct: number | null;
    } | null;
    aporteCents: number; resgateCents: number; investedCents: number;
  };
  /** Faturas dos cartões: ciclo atual (aberto) e anterior (fechado).
      A a pagar é a do próximo vencimento; valor aproximado: essa
      fatura + parcelas pendentes de faturas anteriores à mão. */
  cardInvoices: CardInvoiceOut[];
  /** Calendário financeiro do mês: totais por dia e eventos de
      fatura (fechamento/vencimento) que caem no mês. */
  calendar: {
    month: string;
    days: {
      date: string; incomeCents: number; expenseCents: number;
      pendingIncomeCents: number; pendingExpenseCents: number; count: number;
    }[];
    events: {
      date: string; kind: "fechamento" | "vencimento";
      cardId: number; cardName: string; amountCents: number;
    }[];
  };
  /** Patrimônio contado uma vez: total = saldo do painel (que já
      inclui o investido); caixinhas são a parte guardada dele e
      availableCents é o restante fora das caixinhas. */
  patrimony: {
    panelBalanceCents: number; caixinhasCents: number;
    availableCents: number; totalCents: number;
    evolution: {
      month: string; panelBalanceCents: number;
      caixinhasCents: number; totalCents: number;
    }[];
  };
  /** Alertas ativos (orçamento, vencimentos, contas a pagar, fatura). */
  alerts: {
    id: string; kind: string; severity: "info" | "warn" | "danger";
    title: string; detail: string;
    /** Valor aproximado (alertas de fatura); cliente formata/mascara. */
    amountCents?: number;
    action?: string;
  }[];
  /** Descrições conhecidas com categoria/forma mais usadas (sugestão
      automática no formulário de lançamento). */
  descriptionSuggestions: {
    description: string; type: TxType; categoryId: number;
    paymentMethod: PaymentMethod | null; cardLabel: string | null;
    count: number;
  }[];
  /** Visão por forma de pagamento: últimos 6 meses até o mês aberto,
      só realizados, mês a mês e no período, com % de cada forma. */
  paymentMethodView: {
    months: string[];
    totals: { incomeCents: number; expenseCents: number };
    methods: {
      method: PaymentMethod | null;
      label: string;
      incomeCents: number; expenseCents: number; count: number;
      shareIncomePct: number; shareExpensePct: number;
      months: { month: string; incomeCents: number; expenseCents: number }[];
    }[];
  };
  /** Parcelamentos abertos: compras parceladas em andamento (quitadas
      ficam de fora), comprometido nos próximos 12 meses e, em linha
      separada, as parcelas de faturas anteriores informadas à mão. */
  openInstallments: {
    purchases: {
      id: string;
      description: string;
      categoryId: number; categoryName: string; categoryColor: string;
      paymentMethod: PaymentMethod | null; cardLabel: string | null;
      cardName: string | null;
      totalCents: number; monthlyCents: number;
      paidCount: number; remainingCount: number; totalInstallments: number;
      recordedCount: number;
      paidCents: number; remainingCents: number;
      nextDueDate: string; nextInstallmentCurrent: number | null;
      lastInstallmentDate: string; firstInstallmentDate: string;
      overdueCount: number; overdueCents: number;
      progressPct: number;
    }[];
    summary: {
      openCount: number;
      totalCommittedCents: number;
      overdueCents: number;
      nextDueDate: string | null;
      months: { month: string; amountCents: number; count: number }[];
      beyond12MonthsCents: number;
      manualPendingPrevious: {
        cardId: number; cardName: string; amountCents: number;
      }[];
      manualPendingPreviousCents: number;
      grandTotalCommittedCents: number;
    };
  };
};


/** Ano em revista: fechamento do ano (totais, mês a mês, campeãs). */
export type YearReviewOut = {
  readOnly: boolean;
  maskedValues?: boolean;
  ownerId: number;
  ownerName: string;
  ownerUsername: string | null;
  year: number;
  availableYears: number[];
  totals: {
    receitas: number; despesas: number; saldo: number;
    aporteCents: number; resgateCents: number; investedCents: number;
    count: number; pendingReceitas: number; pendingDespesas: number;
  };
  months: {
    month: string; receitas: number; despesas: number; saldo: number;
    aporteCents: number; resgateCents: number; investedCents: number;
    count: number;
  }[];
  activeMonths: number;
  bestMonth: { month: string; saldo: number } | null;
  worstMonth: { month: string; saldo: number } | null;
  championExpenseCategory: {
    categoryId: number; name: string; color: string;
    totalCents: number; count: number; sharePct: number;
  } | null;
  championIncomeCategory: {
    categoryId: number; name: string; color: string;
    totalCents: number; count: number; sharePct: number;
  } | null;
  topExpenseCategories: {
    categoryId: number; name: string; color: string;
    totalCents: number; count: number; sharePct: number;
  }[];
  topIncomeCategories: {
    categoryId: number; name: string; color: string;
    totalCents: number; count: number; sharePct: number;
  }[];
  biggestExpense: {
    description: string; categoryName: string;
    amountCents: number; date: string; status: TxStatus;
  } | null;
  averages: {
    receitas: number; despesas: number; saldo: number; investedCents: number;
  };
};

/** Tipos de caixinha do Nubank (mesma lista validada no servidor). */
export type CaixinhaKind =
  | "Caixinha Turbo"
  | "RDB imediato (100% do CDI)"
  | "RDB Planejado"
  | "Caixinha de objetivo/meta"
  | "Outro";

export type CaixinhaOut = {
  id: number; name: string; kind: CaixinhaKind;
  cdiPercent: number | null;
  /** Valores informados pelo dono na última atualização (base da projeção).
      grossKnown=false: só o líquido foi informado (bruto opcional) —
      grossCents/estimatedGrossCents são só a base interna (= líquido)
      e a tela mostra apenas o líquido. */
  grossCents: number; grossKnown: boolean; netCents: number;
  /** Estimativa de hoje com o rendimento diário do CDI (dias úteis). */
  estimatedGrossCents: number; estimatedNetCents: number;
  /** Ganho aproximado por dia útil, em centavos (líquido quando só o
      líquido foi informado). */
  estimatedDailyGainCents: number;
  /** Dias úteis decorridos desde a data base da projeção. */
  businessDaysElapsed: number;
  /** Data base da projeção (AAAA-MM-DD, última atualização informada). */
  baseDate: string;
  /** Valor do objetivo/meta (caixinha de objetivo), quando informado. */
  goalCents: number | null;
  /** Vencimento exato AAAA-MM-DD (registros antigos podem ter só AAAA-MM). */
  maturityDate: string | null;
  updatedAt: string;
  /** Projeção só com rendimento do CDI, sem aportes novos. */
  projection: {
    months6Cents: number; months12Cents: number; months24Cents: number;
  };
  /** Plano da meta (só caixinha com objetivo): aporte mensal para
      12/24/36 meses e data estimada no ritmo atual de aportes. */
  goalPlan: {
    monthlyAporte12Cents: number; monthlyAporte24Cents: number;
    monthlyAporte36Cents: number; paceMonthlyCents: number | null;
    estimatedMonths: number | null; estimatedGoalDate: string | null;
  } | null;
  /** Rendimento real vs. IPCA de 12 meses; null sem % do CDI. */
  realYield: RealYieldOut | null;
};

/** Rendimento real estimado em 12 meses (líquido vs. IPCA). */
export type RealYieldOut = {
  /** Rendimento líquido anual estimado em % (IR de 22,5% sobre o ganho). */
  nominalNetPercent: number;
  /** Rendimento real anual em % (acima da inflação). */
  realPercent: number;
  nominalGain12Cents: number;
  realGain12Cents: number;
  inflationErosion12Cents: number;
};

/** IPCA acumulado de 12 meses usado no rendimento real. */
export type IpcaInfoOut = {
  rate12mPercent: number;
  /** Último mês da série no BCB (AAAA-MM) ou null no fallback. */
  sourceMonth: string | null;
  months: number;
  fallback: boolean;
};

/** Taxa do CDI usada na estimativa de rendimento das caixinhas. */
export type CdiInfoOut = {
  /** Taxa diária em % (ex.: 0,050788). */
  dailyRatePercent: number;
  /** Taxa anual aproximada em % (base 252 dias úteis). */
  annualRatePercent: number;
  /** Data de referência no Banco Central (AAAA-MM-DD) ou null no fallback. */
  sourceDate: string | null;
  /** true quando a API do BCB falhou e entrou a taxa reserva. */
  fallback: boolean;
  /** Hoje em São Paulo (AAAA-MM-DD). */
  today: string;
};

export type ExportRowOut = {
  date: string; type: TxType; categoryName: string; description: string;
  amountCents: number; recurring: boolean; status: TxStatus;
  installmentCurrent: number | null; installmentTotal: number | null;
  paymentMethod: PaymentMethod | null; cardLabel: string | null;
};

/** Um lançamento do arquivo JSON de importação. */
export type ImportEntry = {
  date: string; type: TxType; category: string; description: string;
  amountCents: number;
  paymentMethod?: PaymentMethod | null; cardLabel?: string | null;
};

/** Linha de fatura/extrato conciliada com o painel. */
export type StatementRowOut = {
  index: number;
  date: string; description: string; amountCents: number;
  type: TxType;
  /** Categoria sugerida (histórico ou palavra-chave), editável na prévia. */
  category: string;
  paymentMethod: PaymentMethod | null;
  cardLabel: string | null;
  status: "ja-lancado" | "falta";
  /** false = vem desmarcado (ex.: pagamento da fatura não é receita). */
  suggested: boolean;
  matched: { id: number; date: string; description: string; score: number } | null;
};

/** Status do backup automático no OneDrive (só admin enxerga). */
export type BackupStatusOut = {
  /** Credenciais do aplicativo Microsoft cadastradas no servidor. */
  clientConfigured: boolean;
  serverKeyConfigured: boolean;
  cronConfigured: boolean;
  redirectUri: string;
  connected: boolean;
  /** Token guardado não abriu (segredo do servidor ausente/trocado). */
  tokenUnreadable: boolean;
  accountName: string | null;
  connectedAt: string | null;
  passwordSet: boolean;
  passwordSetAt: string | null;
  lastBackupAt: string | null;
  lastBackupFile: string | null;
  lastBackupStatus: string | null;
  lastBackupError: string | null;
  retention: number;
};

/** Resultado da restauração: full = backup completo (site inteiro);
    sem full, é backup antigo (só finanças do administrador). */
export type BackupRestoreOut = {
  ok: boolean; full: boolean; users: number; transactions: number;
  categories: number; caixinhas: number; cards: number;
  tickets: number; news: number; media: number;
};

/** Mapa ação -> { args, result }, espelhando o servidor em api/index.ts. */
export interface Actions {
  getAuthState: {
    args: { token?: string };
    result: {
      user: UserOut | null; isFirstSetup: boolean; canRegister: boolean;
      publicViewEnabled: boolean; maintenanceEnabled: boolean;
      site: SiteSettingsOut;
    };
  };
  markTourSeen: {
    args: { token: string };
    result: { ok: boolean; tourSeenAt: string | null };
  };
  saveAccountPrefs: {
    args: { token: string; prefs: AccountPrefs };
    result: { ok: boolean; accountPrefs: AccountPrefs };
  };
  register: {
    args: {
      name: string; username: string; email: string; password: string;
      acceptedLegal: true;
      privacyPolicyVersion: string; cookiesPolicyVersion: string;
    };
    result: { user: UserOut };
  };
  login: {
    args: { email: string; password: string };
    result:
      | { requiresTotp: false; user: UserOut }
      | { requiresTotp: true; challengeToken: string };
  };
  loginTotp: {
    args: { challengeToken: string; code: string };
    result: { user: UserOut };
  };
  listSessions: {
    args: { token: string };
    result: {
      sessions: {
        id: number; current: boolean; deviceLabel: string;
        createdAt: string; lastSeenAt: string | null; expiresAt: string;
      }[];
    };
  };
  revokeSession: {
    args: { token: string; sessionId: number };
    result: { ok: boolean };
  };
  revokeOtherSessions: {
    args: { token: string };
    result: { ok: boolean; revoked: number };
  };
  loginAlerts: {
    args: { token: string };
    result: {
      alerts: {
        id: number; method: string; deviceLabel: string;
        trustedDeviceId: number | null; createdAt: string;
      }[];
    };
  };
  ackLoginAlerts: { args: { token: string }; result: { ok: boolean } };
  listTrustedDevices: {
    args: { token: string };
    result: {
      devices: {
        id: number; current: boolean; label: string;
        firstSeenAt: string; lastSeenAt: string;
        loginCount: number; activeSessions: number;
      }[];
    };
  };
  renameTrustedDevice: {
    args: { token: string; deviceId: number; label: string };
    result: { ok: boolean };
  };
  revokeTrustedDevice: {
    args: { token: string; deviceId: number };
    result: { ok: boolean; revokedSessions: number };
  };
  changePassword: {
    args: { token: string; currentPassword: string; newPassword: string };
    result: { ok: boolean };
  };
  updateProfile: {
    args: { token: string; name: string; username?: string;
      visibility: ProfileVisibility; bio?: string;
      socialLinks?: Partial<SocialLinks>;
      publicExpenses?: boolean; publicExpensesMaskValues?: boolean };
    result: { user: UserOut };
  };
  listPublicProfiles: {
    args: { token?: string };
    result: { publicViewEnabled: boolean; profiles: PublicProfileOut[] };
  };
  listPublicMembers: {
    args: { token: string; query?: string };
    result: { members: MemberProfileOut[] };
  };
  getMemberProfile: {
    args: { token: string; username: string };
    result: { profile: MemberProfileOut & { isMe: boolean; visibility: ProfileVisibility } };
  };
  accountRecoveryStatus: {
    args: { token: string };
    result: { codesRemaining: number };
  };
  generateAccountRecoveryCodes: {
    args: { token: string; password: string };
    result: { codes: string[] };
  };
  resetPasswordWithRecovery: {
    args: { email: string; code: string; newPassword: string; totpCode?: string };
    result: { ok: boolean };
  };
  passkeyList: {
    args: { token: string };
    result: {
      passkeys: {
        id: number; label: string; createdAt: string;
        lastUsedAt: string | null;
      }[];
    };
  };
  passkeyRegisterOptions: {
    // stepUpPassword: senha da conta confirmando a ação sensível
    // (ou confirmação recente na sessão, válida por 10 min).
    args: { token: string; stepUpPassword?: string };
    result: {
      challenge: string; rpId: string; userId: string;
      userName: string; userDisplayName: string;
      excludeCredentialIds: string[];
    };
  };
  passkeyRegister: {
    args: {
      token: string; credentialId: string; clientDataJSON: string;
      attestationObject: string; label?: string;
      stepUpPassword?: string;
    };
    result: { ok: boolean };
  };
  passkeyRemove: {
    args: { token: string; passkeyId: number; stepUpPassword?: string };
    result: { ok: boolean };
  };
  passkeyLoginOptions: {
    args: Record<string, never>;
    result: { challenge: string; rpId: string };
  };
  passkeyLogin: {
    args: {
      credentialId: string; clientDataJSON: string;
      authenticatorData: string; signature: string;
    };
    result:
      | { requiresTotp: false; user: UserOut }
      | { requiresTotp: true; challengeToken: string };
  };
  adminAuditLog: {
    args: { token: string; afterId?: number; limit?: number };
    result: {
      entries: {
        id: number; actorEmail: string | null; action: string;
        detail: string | null; createdAt: string;
      }[];
    };
  };
  adminSetPublicView: {
    args: { token: string; enabled: boolean };
    result: { ok: boolean; publicViewEnabled: boolean };
  };
  adminSetPublicMask: {
    args: { token: string; masked: boolean };
    result: { ok: boolean; publicMaskValues: boolean };
  };
  totpStatus: {
    args: { token: string };
    result: { enabled: boolean; enabledAt: string | null; recoveryCodesRemaining: number };
  };
  totpSetupStart: {
    args: { token: string; password: string };
    result: { secret: string; otpauthUrl: string; expiresAt: string };
  };
  totpSetupConfirm: {
    args: { token: string; code: string };
    result: { ok: boolean; recoveryCodes: string[] };
  };
  totpDisable: {
    args: { token: string; password: string; code: string };
    result: { ok: boolean };
  };
  logout: { args: { token: string }; result: { ok: boolean } };
  adminOverview: {
    args: { token: string };
    result: {
      users: {
        id: number; name: string; username: string | null; email: string;
        role: Role;
        suspended: boolean;
        suspendedReason: string | null;
        suspendedAt: string | null;
        suspendedUntil: string | null;
        createdAt: string; transactionCount: number;
        subscriptionStatus: SubscriptionStatus;
        subscriptionUpdatedAt: string | null;
        planId: number | null; planName: string | null;
        planExpiresAt: string | null;
        verified: boolean; socialLinks: SocialLinks;
        publicExpenses: boolean; publicExpensesMaskValues: boolean;
        followersCount: number; followingCount: number;
      }[];
      registrationOpen: boolean;
      maxUsers: number;
      publicMaskValues: boolean;
      publicViewEnabled: boolean;
      maintenanceEnabled: boolean;
      site: SiteSettingsOut;
    };
  };
  adminSiteSettingsSave: {
    args: { token: string } & SiteSettingsOut;
    result: { ok: boolean; site: SiteSettingsOut };
  };
  adminUpdateRegistration: {
    args: { token: string; registrationOpen: boolean; maxUsers: number };
    result: { ok: boolean };
  };
  adminSetUserRole: {
    args: { token: string; userId: number; role: Role };
    result: { ok: boolean };
  };
  adminSetUserSuspended: {
    args: {
      token: string; userId: number; suspended: boolean;
      // Ao suspender: motivo obrigatório (aparece no login da pessoa)
      // e prazo em dias; null/ausente = permanente.
      reason?: string; durationDays?: number | null;
    };
    result: { ok: boolean; suspendedUntil: string | null };
  };
  adminSetSubscription: {
    args: { token: string; userId: number; status: SubscriptionStatus };
    result: { ok: boolean };
  };
  adminSetUsername: {
    args: { token: string; userId: number; username: string | null };
    result: { ok: boolean; username: string | null };
  };
  adminSetMaintenance: {
    args: { token: string; enabled: boolean };
    result: { ok: boolean; maintenanceEnabled: boolean };
  };
  adminStats: {
    args: { token: string };
    result: {
      users: {
        total: number; admins: number; suspended: number;
        new7: number; new30: number; active7: number; active30: number;
      };
      transactions: { total: number; last7: number; last30: number };
      logins: { last24h: number; last7: number; last30: number };
      auditEvents7: number;
      subscriptions: { gratuita: number; paga: number; atrasada: number };
      tickets: { open: number; total: number };
      recentLogins: {
        name: string; username: string | null; email: string;
        method: string; deviceLabel: string; createdAt: string;
      }[];
      activity14: { date: string; logins: number; transactions: number }[];
    };
  };
  adminCommerce: {
    args: { token: string };
    result: {
      plans: (PlanOut & { userCount: number })[];
      coupons: CouponOut[];
      licenses: { disponivel: number; resgatada: number; revogada: number };
    };
  };
  adminPlanSave: {
    args: {
      token: string; id?: number | null; name: string;
      priceCents: number; features: string; active: boolean; supportPriority: TicketPriority;
      entitlements?: Partial<Record<EntitlementKey, boolean>>;
    };
    result: { ok: boolean; id: number };
  };
  adminPlanDelete: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  adminCouponSave: {
    args: {
      token: string; id?: number | null; code: string; percent: number;
      planId?: number | null; maxUses?: number | null;
      expiresAt?: string | null; active: boolean;
    };
    result: { ok: boolean; id: number };
  };
  adminCouponDelete: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  adminLicenseGenerate: {
    args: {
      token: string; planId: number;
      durationDays: 30 | 90 | 365 | null; quantity: number;
    };
    result: { codes: string[] };
  };
  adminLicenseList: {
    args: {
      token: string; query?: string;
      status?: "todas" | "disponivel" | "resgatada" | "revogada";
    };
    result: { licenses: LicenseOut[] };
  };
  adminLicenseRevoke: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  adminLicenseDelete: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  /** Planos da página pública, sem login: só vitrine (nome, preço,
      textos e recursos), nenhum dado de conta. */
  publicPlans: {
    args: Record<string, never>;
    result: {
      plans: {
        id: number; name: string; priceCents: number;
        features: string[];
        entitlements: Record<EntitlementKey, boolean>;
      }[];
      catalog: EntitlementCatalogItem[];
    };
  };
  myPlan: {
    args: { token: string };
    result: {
      subscriptionStatus: SubscriptionStatus;
      plan: PlanOut | null;
      planExpiresAt: string | null;
      planExpired: boolean;
      plans: PlanOut[];
      /** Recursos liberados para ESTA conta agora (plano vigente). */
      entitlements: Record<EntitlementKey, boolean>;
      /** Catálogo de recursos para a tela comparativa de planos. */
      catalog: EntitlementCatalogItem[];
    };
  };
  /** Campo único "cupom ou licença": o servidor descobre o tipo e o
      plano pelo código. planId só vem do botão Assinar (cupom genérico). */
  redeemCode: {
    args: { token: string; code: string; planId?: number | null };
    result: RedeemCodeOut;
  };
  /** O plano atual libera este recurso? (gate das telas novas) */
  featureAccess: {
    args: { token: string; feature: EntitlementKey };
    result: { allowed: boolean; feature: EntitlementKey };
  };
  splitCreate: {
    args: {
      token: string; username: string; description: string;
      totalCents: number; shareCents: number;
      date: string; categoryName: string;
    };
    result: { ok: boolean; id?: number };
  };
  splitList: {
    args: { token: string };
    result: { received: SplitOut[]; sent: SplitOut[] };
  };
  splitRespond: {
    args: { token: string; id: number; accept: boolean };
    result: { ok: boolean };
  };
  splitCancel: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  subscriptionsDetected: {
    args: { token: string };
    result: {
      subscriptions: DetectedSubscriptionOut[];
      totalMonthlyCents: number; totalAnnualCents: number;
    };
  };
  subscriptionDismiss: {
    args: { token: string; key: string; restore?: boolean };
    result: { ok: boolean };
  };
  tripsList: {
    args: { token: string };
    result: { trips: TripOut[] };
  };
  tripSave: {
    args: {
      token: string; id?: number | null; name: string;
      destination: string; budgetCents: number;
      startDate: string; endDate: string;
    };
    result: { ok: boolean; id?: number };
  };
  tripDelete: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  insightsOverview: {
    args: { token: string };
    result: InsightsOut;
  };
  phase3Overview: {
    args: { token: string };
    result: Phase3Out;
  };
  almostList: {
    args: { token: string };
    result: { items: AlmostOut[]; totalCents: number; monthTotalCents: number };
  };
  almostCreate: {
    args: { token: string; description: string; amountCents: number };
    result: { ok: boolean; id: number };
  };
  almostDelete: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  capsuleList: {
    args: { token: string };
    result: { capsules: CapsuleOut[]; balanceCents: number };
  };
  capsuleCreate: {
    args: { token: string; predictionCents: number; note: string | null;
            revealDate: string };
    result: { ok: boolean; id: number };
  };
  capsuleDelete: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  duoCreate: {
    args: { token: string; username: string; title: string;
            targetCents: number; deadline: string | null };
    result: { ok: boolean; id: number; status: string };
  };
  duoList: {
    args: { token: string };
    result: { challenges: DuoOut[] };
  };
  duoRespond: {
    args: { token: string; id: number; accept: boolean };
    result: { ok: boolean; status: string };
  };
  duoContribute: {
    args: { token: string; id: number; amountCents: number };
    result: { ok: boolean; totalCents: number; done: boolean };
  };
  duoCancel: {
    args: { token: string; id: number };
    result: { ok: boolean; status: string };
  };
  perfectDayList: {
    args: { token: string };
    result: { items: PerfectDayItemOut[]; totalCents: number };
  };
  workProfileSave: {
    args: { token: string; monthlyIncomeCents: number | null;
            hoursPerMonth: number };
    result: { ok: boolean };
  };
  perfectDaySave: {
    args: { token: string;
            items: { label: string; amountCents: number }[] };
    result: { ok: boolean; totalCents: number };
  };
  licenseRedeem: {
    args: { token: string; code: string };
    result: { ok: boolean; planName: string; planExpiresAt: string | null };
  };
  couponValidate: {
    args: { token: string; code: string; planId?: number | null };
    result: {
      code: string; percent: number; planName: string | null;
      priceCents: number | null; discountedPriceCents: number | null;
    };
  };
  ticketCategories: {
    args: { token: string };
    result: { categories: TicketCategoryOut[]; supportNotice: string };
  };
  ticketCreate: {
    args: {
      token: string; subject: string; categoryId?: number;
      category?: string; description: string;
    };
    result: { ok: boolean; id: number; priority: TicketPriority; prioritySource: string };
  };
  ticketListMine: {
    args: { token: string };
    result: { tickets: TicketOut[]; maxOpen: number };
  };
  ticketGet: {
    args: { token: string; ticketId: number };
    result: {
      ticket: TicketOut; messages: TicketMessageOut[];
      admins: { id: number; name: string; username: string | null }[];
      categories: TicketCategoryOut[];
    };
  };
  ticketReply: {
    args: {
      token: string; ticketId: number; body: string;
      asAdmin?: boolean; internal?: boolean;
    };
    result: { ok: boolean };
  };
  ticketClose: {
    args: {
      token: string; ticketId: number;
      resolution?: string; asAdmin?: boolean;
    };
    result: { ok: boolean };
  };
  ticketReopen: {
    args: {
      token: string; ticketId: number;
      message?: string; asAdmin?: boolean;
    };
    result: { ok: boolean };
  };
  adminTicketList: {
    args: {
      token: string;
      filter?: "todos" | "abertos" | "em_atendimento" | "aguardando_usuario" | "fechados" | "meus";
      query?: string; categoryId?: number; priority?: TicketPriority;
    };
    result: {
      tickets: TicketOut[];
      counts: {
        aberto: number; emAtendimento: number;
        aguardandoUsuario: number; fechado: number;
      };
      categories: TicketCategoryOut[];
    };
  };
  adminTicketClaim: {
    args: { token: string; ticketId: number };
    result: { ok: boolean };
  };
  adminTicketRelease: {
    args: { token: string; ticketId: number };
    result: { ok: boolean };
  };
  adminTicketTransfer: {
    args: {
      token: string; ticketId: number; toAdminId: number; reason?: string;
    };
    result: { ok: boolean };
  };
  adminTicketUpdate: {
    args: {
      token: string; ticketId: number;
      status?: TicketStatus; priority?: TicketPriority; categoryId?: number;
    };
    result: { ok: boolean };
  };
  adminTicketCategorySave: {
    args: {
      token: string; id?: number | null; name: string;
      description: string; basePriority: TicketPriority;
      active: boolean; sort?: number;
    };
    result: { ok: boolean; id: number };
  };
  adminTicketCategoryDelete: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  backupStatus: { args: { token: string }; result: BackupStatusOut };
  backupConnectStart: {
    args: { token: string; stepUpPassword?: string };
    result: { authorizeUrl: string };
  };
  backupDisconnect: {
    args: { token: string; stepUpPassword?: string };
    result: { ok: boolean };
  };
  backupSetPassword: {
    args: {
      token: string; password: string;
      currentPassword?: string; reset?: boolean;
      // Senha DA CONTA (step-up), separada da senha de backup.
      stepUpPassword?: string;
    };
    result: { ok: boolean; newKey: boolean };
  };
  backupNow: {
    args: { token: string; stepUpPassword?: string };
    result: { ok: boolean; fileName: string; sizeBytes: number; deletedOld: number };
  };
  backupDownload: {
    args: { token: string; stepUpPassword?: string };
    result: { fileName: string; content: string };
  };
  backupRestore: {
    args: {
      token: string; fileContent: string; password: string; confirm: true;
      stepUpPassword?: string;
    };
    result: BackupRestoreOut;
  };
  backupRestoreFromOneDrive: {
    args: {
      token: string; password: string; confirm: true;
      stepUpPassword?: string;
    };
    result: BackupRestoreOut & { fileName: string };
  };
  getDashboard: {
    args: { token?: string; month: string; publicUserId?: number };
    result: DashboardOut;
  };
  getYearReview: {
    args: { token?: string; year: number; publicUserId?: number };
    result: YearReviewOut;
  };
  addTransaction: {
    args: {
      token: string; type: TxType; amountCents: number; date: string;
      categoryId: number; description: string; recurring: boolean;
      status: TxStatus; installments: number;
      paymentMethod?: PaymentMethod | null; cardLabel?: string | null;
      /** Caixinha vinculada (só na categoria Investimentos). */
      caixinhaId?: number | null;
      /** Caixinha do Pix (fora de Investimentos). */
      sourceCaixinhaId?: number | null;
      /** Quanto mexeu nela; null/ausente = inteiro. */
      sourceCaixinhaCents?: number | null;
      /** Viagem vinculada (conta no orçamento da viagem). */
      tripId?: number | null;
    };
    result: { id: number; created: number };
  };
  updateTransaction: {
    args: {
      token: string; id: number; type: TxType; amountCents: number; date: string;
      categoryId: number; description: string; recurring: boolean; status: TxStatus;
      paymentMethod?: PaymentMethod | null; cardLabel?: string | null;
      /** Caixinha vinculada; null desvincula e desfaz o ajuste no saldo. */
      caixinhaId?: number | null;
      /** Caixinha do Pix; null = conta comum (desfaz o ajuste). */
      sourceCaixinhaId?: number | null;
      sourceCaixinhaCents?: number | null;
      /** Viagem vinculada; null desvincula do orçamento da viagem. */
      tripId?: number | null;
    };
    result: { ok: boolean };
  };
  setTransactionStatus: {
    args: { token: string; id: number; status: TxStatus };
    result: { ok: boolean };
  };
  deleteTransaction: {
    args: { token: string; id: number; mode: "um" | "futuros" };
    result: { deleted: number };
  };
  listBulkDeleteCandidates: {
    args: {
      token: string;
      categoryId?: number | null;
      type: "todos" | TxType;
      descriptionContains: string;
      startMonth?: string | null;
      endMonth?: string | null;
    };
    result: { rows: TxOut[]; totalMatched: number; truncated: boolean };
  };
  deleteTransactionsBulk: {
    args: { token: string; ids: number[] };
    result: { deleted: number };
  };
  setBudget: {
    args: { token: string; categoryId: number; amountCents: number | null };
    result: { ok: boolean };
  };
  addCategory: {
    args: { token: string; type: TxType; name: string; color: string };
    result: { id: number };
  };
  deleteCategory: { args: { token: string; id: number }; result: { ok: boolean } };
  exportTransactions: {
    args: { token: string; period: "mes" | "tudo"; month: string };
    result: { rows: ExportRowOut[] };
  };
  importTransactions: {
    args: {
      token: string; entries: ImportEntry[];
      source?: "extrato" | "foto" | "arquivo";
    };
    result: { imported: number; updated: number; skipped: number; categoriesCreated: number };
  };
  /** Lê fatura/extrato CSV e concilia com os lançamentos existentes.
      Não grava nada: importar o que falta é via importTransactions. */
  parseStatement: {
    args: {
      token: string; text: string;
      source?: "auto" | "nubank-fatura" | "nubank-extrato" | "itau-extrato" | "generico";
    };
    result: {
      source: "nubank-fatura" | "nubank-extrato" | "itau-extrato" | "generico";
      totalRows: number; matchedCount: number; missingCount: number;
      skippedRows: number;
      rows: StatementRowOut[];
    };
  };
  listCaixinhas: {
    args: { token?: string; publicUserId?: number };
    result: {
      readOnly: boolean;
      maskedValues?: boolean;
      ownerId: number;
      ownerName: string;
      ownerUsername: string | null;
      caixinhas: CaixinhaOut[];
      cdi: CdiInfoOut;
      /** Totais estimados de hoje (com rendimento diário). */
      totals: { grossCents: number; netCents: number; diffCents: number };
      /** Totais dos valores informados, sem projeção. */
      totalsInformed: { grossCents: number; netCents: number; diffCents: number };
      panelBalanceCents: number;
      ipca: IpcaInfoOut;
      /** Rendimento real do conjunto das caixinhas com % do CDI. */
      realYieldTotals: (RealYieldOut & { baseNetCents: number }) | null;
      /** Projeção do total das caixinhas só com rendimento. */
      projectionTotals: {
        /** Soma das bases projetadas (bruto de quem tem, líquido de quem não tem). */
        baseCents: number;
        months6Cents: number; months12Cents: number; months24Cents: number;
      };
    };
  };
  addCard: {
    args: {
      token: string; name: string; matchText?: string | null;
      closingDay: number; dueDay: number;
      limitCents?: number | null; pendingPreviousCents?: number;
      closingDayNextInvoice?: boolean;
    };
    result: { id: number };
  };
  updateCard: {
    args: {
      token: string; id: number; name: string; matchText?: string | null;
      closingDay: number; dueDay: number;
      limitCents?: number | null; pendingPreviousCents?: number;
      closingDayNextInvoice?: boolean;
    };
    result: { ok: boolean };
  };
  deleteCard: {
    args: { token: string; id: number };
    result: { deleted: number };
  };
  payCardInvoice: {
    args: {
      token: string; cardId: number; amountCents: number;
      paidDate: string; sourceMethod?: PaymentMethod | null;
      sourceLabel?: string | null;
      /** Caixinha de onde saiu o dinheiro; null = não foi da caixinha. */
      caixinhaId?: number | null;
      /** Quanto saiu dela; null/ausente = inteiro. */
      caixinhaCents?: number | null;
    };
    result: {
      ok: boolean; cardName: string;
      cycleStart: string; cycleEnd: string; dueDate: string;
      paidCents: number; remainingCents: number;
      settled: boolean; markedPaid: number;
      caixinhaId: number | null; caixinhaCents: number | null;
      caixinhaName: string | null;
    };
  };
  undoCardInvoicePayment: {
    args: { token: string; id: number };
    result: {
      ok: boolean; amountCents: number;
      caixinhaId: number | null; caixinhaName: string | null;
    };
  };
  addCaixinha: {
    args: {
      token: string; name: string; kind: CaixinhaKind;
      cdiPercent?: number | null;
      /** Bruto opcional: null/ausente = só o líquido informado. */
      grossCents?: number | null; netCents: number;
      goalCents?: number | null;
      maturityDate?: string | null;
    };
    result: { id: number };
  };
  updateCaixinha: {
    args: {
      token: string; id: number; name: string; kind: CaixinhaKind;
      cdiPercent?: number | null;
      /** Bruto opcional: null/ausente = só o líquido informado. */
      grossCents?: number | null; netCents: number;
      goalCents?: number | null;
      maturityDate?: string | null;
    };
    result: { ok: boolean };
  };
  deleteCaixinha: {
    args: { token: string; id: number };
    result: { deleted: number };
  };
  notificationsList: {
    args: { token: string; unreadOnly?: boolean };
    result: { notifications: NotificationOut[]; unreadCount: number };
  };
  notificationRead: {
    args: { token: string; id: number };
    result: { ok: boolean; unreadCount: number };
  };
  notificationsReadAll: {
    args: { token: string };
    result: { ok: boolean; updated: number; unreadCount: number };
  };
  notificationDelete: {
    args: { token: string; id: number };
    result: { ok: boolean; deleted: number; unreadCount: number };
  };
  notificationsDeleteAll: {
    args: { token: string };
    result: { ok: boolean; deleted: number; unreadCount: number };
  };
  adminBroadcast: {
    args: { token: string; title: string; message: string };
    result: { ok: boolean; sent: number };
  };
  newsList: {
    args: { token: string };
    result: { news: NewsOut[] };
  };
  newsRead: {
    args: { token: string; id: number };
    result: { item: NewsOut };
  };
  adminNewsList: {
    args: { token: string };
    result: { news: NewsOut[] };
  };
  adminNewsSave: {
    args: {
      token: string; id?: number | null; title: string; summary?: string;
      body: string; category?: string; imageUrl?: string | null;
      published: boolean; featured: boolean;
    };
    result: { ok: boolean; id: number; notified: number; imageWarning?: string | null };
  };
  adminNewsDelete: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  adminNewsSetSuspended: {
    args: { token: string; id: number; suspended: boolean };
    result: { ok: boolean; suspended: boolean };
  };
  bannersList: {
    args: { token: string };
    result: { banners: BannerOut[] };
  };
  bannerTrack: {
    args: { token: string; id: number; kind: "view" | "click" };
    result: { ok: boolean };
  };
  adminBannersList: {
    args: { token: string };
    result: { banners: BannerOut[] };
  };
  adminBannerSave: {
    args: {
      token: string; id?: number | null; title: string;
      description?: string; imageUrl?: string | null;
      linkUrl?: string | null; active: boolean; sort?: number;
      endsOn?: string | null;
    };
    result: { ok: boolean; id: number; imageWarning?: string | null };
  };
  adminBannerDelete: {
    args: { token: string; id: number };
    result: { ok: boolean };
  };
  adminBannerSetSuspended: {
    args: { token: string; id: number; suspended: boolean };
    result: { ok: boolean; suspended: boolean };
  };
  adminCopyImage: {
    args: { token: string; url: string };
    result: { ok: boolean; imageUrl: string | null; imageWarning?: string | null };
  };
  adminLocalizeImages: {
    args: { token: string };
    result: {
      ok: boolean; copied: number; failed: number;
      mediaRemoved?: number; mediaBytesRemoved?: number;
    };
  };
  adminMediaList: {
    args: { token: string };
    result: { images: LibraryImageOut[] };
  };
  adminMediaUpload: {
    args: { token: string; name: string; purpose: MediaPurpose; dataBase64: string };
    result: { ok: boolean; id: string; url: string };
  };
  adminMediaUpdate: {
    args: { token: string; id: string; name: string; purpose: MediaPurpose };
    result: { ok: boolean };
  };
  adminMediaDelete: {
    args: { token: string; id: string };
    result: { ok: boolean };
  };
  reportCreate: {
    args: { token: string; username: string; reason: string; detail?: string };
    result: { ok: boolean; id: number };
  };
  myReports: {
    args: { token: string };
    result: { reports: ReportOut[] };
  };
  adminReportsList: {
    args: { token: string; status?: ReportStatus };
    result: { reports: ReportOut[] };
  };
  adminReportUpdate: {
    args: {
      token: string; id: number; status?: ReportStatus;
      assign?: "me" | "none"; resolution?: string | null;
    };
    result: { ok: boolean; report: ReportOut | null };
  };
  followToggle: {
    args: { token: string; username: string };
    result: {
      ok: boolean; following: boolean; username: string | null;
      followersCount: number; followingCount: number;
    };
  };
  adminSetVerified: {
    args: { token: string; userId: number; verified: boolean };
    result: { ok: boolean; verified: boolean };
  };
  adminCreateUser: {
    args: {
      token: string; name: string; username?: string | null;
      email: string; password: string; role: Role;
      subscriptionStatus: SubscriptionStatus; planId?: number | null;
    };
    result: { ok: boolean; id: number; user: UserOut };
  };
  adminUpdateUser: {
    args: {
      token: string; userId: number; name: string; email: string;
      username?: string | null; role: Role;
      subscriptionStatus: SubscriptionStatus;
      planId?: number | null; suspended?: boolean;
    };
    result: { ok: boolean; user: UserOut | null; suspended: boolean };
  };
  adminDeleteUser: {
    args: { token: string; userId: number };
    result: { ok: boolean };
  };
  deleteMyAccount: {
    args: { token: string; password: string };
    result: { ok: boolean };
  };
  achievementsList: {
    args: { token: string };
    result: { achievements: AchievementOut[] };
  };
  goalsList: {
    args: { token: string };
    result: { goals: GoalOut[] };
  };
  goalSave: {
    args: {
      token: string; id?: number | null; title: string;
      targetCents: number; currentCents: number;
      deadline?: string | null;
    };
    result: { ok: boolean; id: number; goal: GoalOut | null };
  };
  goalDelete: {
    args: { token: string; id: number };
    result: { ok: boolean; deleted: number };
  };
  preferencesGet: {
    args: { token: string };
    result: { preferences: PreferencesOut };
  };
  preferencesSave: {
    args: { token: string } & PreferencesOut;
    result: { ok: boolean; preferences: PreferencesOut };
  };
  subscriptionPaymentsMine: {
    args: { token: string };
    result: { payments: SubscriptionPaymentOut[] };
  };
  adminRecordPayment: {
    args: {
      token: string; userId: number; amountCents: number;
      method: string; note?: string; months?: number | null; planId?: number | null;
    };
    result: { ok: boolean; id: number; planExpiresAt: string | null };
  };

  publicStatus: { args: Record<string, never>; result: PublicStatusOut };
  phase4Overview: { args: { token: string }; result: Phase4Out };
  trashRestore: { args: { token: string; id: number };
    result: { ok: boolean; id: number } };
  trashDeleteForever: { args: { token: string; id?: number | null };
    result: { ok: boolean } };
  templateSave: { args: { token: string; id?: number | null; name: string;
      type: TxType; amountCents?: number | null; categoryId: number;
      description: string; paymentMethod?: PaymentMethod | null;
      cardLabel?: string | null; status: TxStatus };
    result: { ok: boolean; id: number } };
  templateDelete: { args: { token: string; id: number };
    result: { ok: boolean } };
  templateApply: { args: { token: string; id: number;
      amountCents?: number | null; date?: string;
      sourceCaixinhaId?: number | null;
      sourceCaixinhaCents?: number | null; sourceAnswered: boolean };
    result: { ok: boolean; id: number } };
  ruleSave: { args: { token: string; id?: number | null; pattern: string;
      categoryId: number; priority: number; active: boolean };
    result: { ok: boolean; id: number } };
  ruleDelete: { args: { token: string; id: number };
    result: { ok: boolean } };
  ruleApplyExisting: { args: { token: string; id: number };
    result: { ok: boolean; updated: number; totalMatched: number } };
  attachmentUpload: { args: { token: string; filename: string;
      base64: string; transactionId?: number | null };
    result: { ok: boolean; id: number } };
  attachmentDownload: { args: { token: string; id: number };
    result: { filename: string; contentType: string; base64: string } };
  attachmentDelete: { args: { token: string; id: number };
    result: { ok: boolean } };
  reminderSave: { args: { token: string; id?: number | null; title: string;
      dueDate: string; kind: string; note?: string | null;
      repeatKind: string };
    result: { ok: boolean; id: number } };
  reminderComplete: { args: { token: string; id: number };
    result: { ok: boolean; nextDueDate: string | null } };
  reminderDelete: { args: { token: string; id: number };
    result: { ok: boolean } };
  familyCreate: { args: { token: string; name: string; kind: string };
    result: { ok: boolean; id: number } };
  familyInvite: { args: { token: string; spaceId: number;
      username: string; role: string }; result: { ok: boolean } };
  familyRespond: { args: { token: string; spaceId: number; accept: boolean };
    result: { ok: boolean; status: string } };
  familySetRole: { args: { token: string; spaceId: number;
      memberId: number; role: string }; result: { ok: boolean } };
  familyRemoveMember: { args: { token: string; spaceId: number;
      memberId: number }; result: { ok: boolean } };
  familyDelete: { args: { token: string; spaceId: number };
    result: { ok: boolean } };
  familyEntryCreate: { args: { token: string; spaceId: number;
      type: TxType; amountCents: number; description: string;
      categoryName?: string | null; date?: string };
    result: { ok: boolean; id: number } };
  familyEntryDelete: { args: { token: string; spaceId: number;
      entryId: number }; result: { ok: boolean } };
  splitGroupCreate: { args: { token: string; name: string;
      members: string[] }; result: { ok: boolean; id: number } };
  splitGroupAddMember: { args: { token: string; groupId: number;
      name: string }; result: { ok: boolean; id: number } };
  splitGroupExpenseCreate: { args: { token: string; groupId: number;
      paidByMemberId: number; description: string; amountCents: number;
      date?: string; memberIds?: number[] };
    result: { ok: boolean; id: number } };
  splitGroupSettle: { args: { token: string; groupId: number;
      fromMemberId: number; toMemberId: number; amountCents: number;
      date?: string }; result: { ok: boolean; id: number } };
  splitGroupDeleteExpense: { args: { token: string; groupId: number;
      expenseId: number }; result: { ok: boolean } };
  splitGroupDelete: { args: { token: string; groupId: number };
    result: { ok: boolean } };
  sharedGoalCreate: { args: { token: string; username: string;
      title: string; targetCents: number; deadline?: string | null };
    result: { ok: boolean; id: number; status: string } };
  sharedGoalRespond: { args: { token: string; id: number; accept: boolean };
    result: { ok: boolean; status: string } };
  sharedGoalContribute: { args: { token: string; id: number;
      amountCents: number; note?: string | null; date?: string };
    result: { ok: boolean; id: number; totalCents: number; done: boolean } };
  sharedGoalDeleteContribution: { args: { token: string;
      contributionId: number }; result: { ok: boolean } };
  sharedGoalCancel: { args: { token: string; id: number };
    result: { ok: boolean } };
  phase4Ask: { args: { token: string; question: string };
    result: { answer: string;
      facts: { label: string; value: string }[] } };
  phase4Export: { args: { token: string; period: string; month?: string;
      year?: number }; result: Phase4ExportOut };
  expansionOverview: { args: { token: string }; result: ExpansionOut };
  expansionSave: { args: { token: string; id?: number | null;
      kind: ExpansionKind; title?: string;
      amountCents?: number | null; secondaryCents?: number | null;
      quantity?: number | null; date?: string | null;
      dueDate?: string | null; status?: string | null;
      category?: string | null; note?: string | null;
      meta?: ExpansionMeta | null };
    result: { ok: boolean; id: number; record: ExpansionRecord | null } };
  expansionDelete: { args: { token: string; id: number };
    result: { ok: boolean } };
  expansionAction: { args: { token: string; id?: number | null;
      operation: "toggle" | "contribute" | "increment" | "apply_roundup"
        | "snapshot" | "receipt";
      amountCents?: number; person?: string; note?: string };
    result: { ok: boolean; id?: number; status?: string;
      amountCents?: number; totalCents?: number; updated?: boolean;
      receipt?: ExpansionReceiptOut } };
  expansionRetrospective: { args: { token: string; year: string };
    result: ReturnType<typeof annualRetrospective> };
  adminPaymentsList: {
    args: { token: string; userId?: number | null };
    result: { payments: SubscriptionPaymentOut[] };
  };
}

export type Api = {
  [K in keyof Actions]: (args: Actions[K]["args"]) => Promise<Actions[K]["result"]>;
};

export type ApiResponse<TApi, K extends keyof Actions> = Actions[K]["result"];
export type ApiRequest<TApi, K extends keyof Actions> = Actions[K]["args"];

/* Aparelho confiável: cópia local do identificador persistente
   (o cookie pf_device é httpOnly; esta cópia em localStorage vai no
   cabeçalho x-device-id e o servidor devolve o valor vigente em
   x-device-id para os dois ficarem iguais). Cada navegador/app tem
   o seu — celular e PC são fixados separadamente, uma vez cada. */
const DEVICE_STORAGE_KEY = "pf-device-id";
function storedDeviceId(): string {
  try {
    const v = window.localStorage.getItem(DEVICE_STORAGE_KEY) ?? "";
    return /^[A-Za-z0-9_-]{32,128}$/.test(v) ? v : "";
  } catch { return ""; }
}
function storeDeviceId(value: string | null) {
  if (!value || !/^[A-Za-z0-9_-]{32,128}$/.test(value)) return;
  try { window.localStorage.setItem(DEVICE_STORAGE_KEY, value); } catch { /* sem armazenamento */ }
}

function csrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)pf_csrf=([^;]*)/);
  return match?.[1] ? decodeURIComponent(match[1]) : "";
}

/* Erro de CSRF (403 antes de a ação rodar): acontece na corrida do
   login — pedido disparado antes de entrar chega ao servidor já com
   o cookie de sessão novo, mas com o cabeçalho CSRF velho/vazio.
   Como nada executou no servidor, repetir uma vez já com o cookie
   CSRF atualizado é seguro e cura a corrida em silêncio. */
class CsrfMismatchError extends Error {}

/* Aviso de sessão expirada no máximo uma vez a cada 5 s: vários
   pedidos em paralelo falhando juntos disparavam o evento em rajada,
   cada um limpando o cache e reiniciando a tela de carregamento. */
let lastSessionExpiredNoticeAt = 0;
function notifySessionExpired() {
  const now = Date.now();
  if (now - lastSessionExpiredNoticeAt < 5_000) return;
  lastSessionExpiredNoticeAt = now;
  try {
    window.dispatchEvent(new CustomEvent("pf-session-expired"));
  } catch { /* sem janela (teste) */ }
}

async function callOnce(action: string, args: unknown): Promise<unknown> {
  // "sessao" é o sentinela de "logado pelo cookie httpOnly": não vai
  // para o servidor. Token de verdade (migração) vai como está.
  let finalArgs = args;
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const obj = { ...(args as Record<string, unknown>) };
    if (obj.token === "sessao" || obj.token === "") delete obj.token;
    finalArgs = obj;
  }
  let res: Response;
  // Sem timeout, uma conexão pendurada deixa a tela "carregando" para
  // sempre. 30s cobre importações/backup lentos e ainda destrava a UI.
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 30_000);
  try {
    res = await fetch("/api", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-csrf-token": csrfToken(),
        ...(storedDeviceId() ? { "x-device-id": storedDeviceId() } : {}),
      },
      body: JSON.stringify({ action, args: finalArgs }),
      signal: controller.signal,
    });
  } catch (e) {
    window.clearTimeout(timer);
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new Error("O servidor demorou demais para responder. Tente de novo.");
    }
    throw new Error("Sem conexão com o servidor. Verifique sua internet e tente de novo.");
  }
  // O timer só desliga depois do corpo lido: travar no meio da
  // resposta também é timeout, não "algo deu errado".
  storeDeviceId(res.headers.get("x-device-id"));
  const data = (await res.json().catch((e: unknown) => {
    if (e instanceof DOMException && e.name === "AbortError") {
      throw new Error("O servidor demorou demais para responder. Tente de novo.");
    }
    return null;
  }).finally(() => window.clearTimeout(timer))) as
    | { result?: unknown; error?: string }
    | null;
  if (!res.ok || !data || typeof data.error === "string") {
    const message = data?.error ?? "Algo deu errado. Tente de novo.";
    // CSRF desencontrado (403 "...Recarregue a página...") NÃO é
    // sessão expirada: a sessão pode estar válida e só o cabeçalho
    // ficou velho na corrida do login. Tratar como expirada limpava
    // o cache, a autenticação voltava logada, os pedidos repetiam e
    // a tela ficava em carregamento infinito. Quem chama repete uma
    // vez com o CSRF fresco (ver call abaixo).
    if (res.status === 403 && /^Sessão expirada ou inválida\. Recarregue/.test(message)) {
      throw new CsrfMismatchError(message);
    }
    // Sessão encerrada de verdade (401 ou "...Entre novamente."):
    // avisa o app para limpar o cache na hora, em vez de seguir
    // mostrando dados da conta anterior até recarregar.
    if (res.status === 401 || /^Sessão expirada ou inválida\. Entre novamente/.test(message)) {
      notifySessionExpired();
    }
    throw new Error(message);
  }
  return data.result;
}

async function call(action: string, args: unknown): Promise<unknown> {
  try {
    return await callOnce(action, args);
  } catch (e) {
    if (!(e instanceof CsrfMismatchError)) throw e;
    // Espera curta para o cookie CSRF do login assentar e repete uma
    // única vez, relendo o cookie. Se desencontrar de novo, o erro
    // sobe para a tela (com "Tentar de novo") — nunca em loop.
    await new Promise((resolve) => window.setTimeout(resolve, 350));
    try {
      return await callOnce(action, args);
    } catch (retryError) {
      if (retryError instanceof CsrfMismatchError) {
        throw new Error("Sua sessão precisa ser confirmada. Recarregue a página e tente de novo.");
      }
      throw retryError;
    }
  }
}

export const api = new Proxy({} as Api, {
  get: (_target, prop) => (args: unknown) => call(String(prop), args ?? {}),
});

/** Mesmo cliente, nome usado nas telas novas (Features.tsx). */
export const apiX = api;
