// Cliente RPC tipado do Painel Financeiro.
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

type TxType = "receita" | "despesa";
type TxStatus = "pago" | "pendente";
type Role = "admin" | "user";

export type PaymentMethod =
  | "Pix" | "Transferência bancária" | "Cartão de Crédito" | "Cartão de Débito" | "Dinheiro"
  | "Cartão Corp (VR)" | "Boleto" | "Outro";

export type UserOut = { id: number; name: string; email: string; role: Role };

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
  prevCycleStart: string; prevCycleEnd: string;
  prevDueDate: string; daysToPrevDue: number;
  prevTotalCents: number; prevCount: number;
  /** Fatura a pagar = a do próximo vencimento: a anterior fechada
      enquanto aguarda o vencimento (payableClosed), senão a atual
      aberta (a anterior, já vencida, é presumida paga). */
  payableClosed: boolean;
  payableCycleStart: string; payableCycleEnd: string;
  payableDueDate: string; daysToPayableDue: number;
  payableTotalCents: number; payableCount: number;
  /** Aproximado a pagar: fatura do próximo vencimento + parcelas
      pendentes de faturas anteriores. */
  approxPayableCents: number;
  nearDue: boolean;
  usagePct: number | null;
};

export type DashboardOut = {
  /** true quando é a visualização pública (sem login), só leitura. */
  readOnly: boolean;
  /** true quando o admin ligou a máscara de valores da visão pública. */
  maskedValues?: boolean;
  /** Nome do dono do painel exibido (sem e-mail nem outros dados da conta). */
  ownerName: string;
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
  ownerName: string;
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
  /** Valores informados pelo dono na última atualização (base da projeção). */
  grossCents: number; netCents: number;
  /** Estimativa de hoje com o rendimento diário do CDI (dias úteis). */
  estimatedGrossCents: number; estimatedNetCents: number;
  /** Ganho bruto aproximado por dia útil, em centavos. */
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

/** Mapa ação -> { args, result }, espelhando o servidor em api/index.ts. */
export interface Actions {
  getAuthState: {
    args: { token?: string };
    result: { user: UserOut | null; isFirstSetup: boolean; canRegister: boolean; publicViewEnabled: boolean };
  };
  register: {
    args: { name: string; email: string; password: string };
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
        id: number; method: string; deviceLabel: string; createdAt: string;
      }[];
    };
  };
  ackLoginAlerts: { args: { token: string }; result: { ok: boolean } };
  changePassword: {
    args: { token: string; currentPassword: string; newPassword: string };
    result: { ok: boolean };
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
    args: { token: string };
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
    };
    result: { ok: boolean };
  };
  passkeyRemove: {
    args: { token: string; passkeyId: number };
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
    args: { token: string };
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
        id: number; name: string; email: string; role: Role;
        suspended: boolean; createdAt: string; transactionCount: number;
      }[];
      registrationOpen: boolean;
      maxUsers: number;
      publicMaskValues: boolean;
      publicViewEnabled: boolean;
    };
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
    args: { token: string; userId: number; suspended: boolean };
    result: { ok: boolean };
  };
  backupStatus: { args: { token: string }; result: BackupStatusOut };
  backupConnectStart: {
    args: { token: string };
    result: { authorizeUrl: string };
  };
  backupDisconnect: { args: { token: string }; result: { ok: boolean } };
  backupSetPassword: {
    args: {
      token: string; password: string;
      currentPassword?: string; reset?: boolean;
    };
    result: { ok: boolean; newKey: boolean };
  };
  backupNow: {
    args: { token: string };
    result: { ok: boolean; fileName: string; sizeBytes: number; deletedOld: number };
  };
  backupDownload: {
    args: { token: string };
    result: { fileName: string; content: string };
  };
  backupRestore: {
    args: { token: string; fileContent: string; password: string; confirm: true };
    result: {
      ok: boolean; transactions: number; categories: number;
      caixinhas: number; cards: number;
    };
  };
  getDashboard: { args: { token?: string; month: string }; result: DashboardOut };
  getYearReview: { args: { token?: string; year: number }; result: YearReviewOut };
  addTransaction: {
    args: {
      token: string; type: TxType; amountCents: number; date: string;
      categoryId: number; description: string; recurring: boolean;
      status: TxStatus; installments: number;
      paymentMethod?: PaymentMethod | null; cardLabel?: string | null;
      /** Caixinha vinculada (só na categoria Investimentos). */
      caixinhaId?: number | null;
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
    args: { token: string; entries: ImportEntry[] };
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
    args: { token?: string };
    result: {
      readOnly: boolean;
      maskedValues?: boolean;
      ownerName: string;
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
  addCaixinha: {
    args: {
      token: string; name: string; kind: CaixinhaKind;
      cdiPercent?: number | null; grossCents: number; netCents: number;
      goalCents?: number | null;
      maturityDate?: string | null;
    };
    result: { id: number };
  };
  updateCaixinha: {
    args: {
      token: string; id: number; name: string; kind: CaixinhaKind;
      cdiPercent?: number | null; grossCents: number; netCents: number;
      goalCents?: number | null;
      maturityDate?: string | null;
    };
    result: { ok: boolean };
  };
  deleteCaixinha: {
    args: { token: string; id: number };
    result: { deleted: number };
  };
}

export type Api = {
  [K in keyof Actions]: (args: Actions[K]["args"]) => Promise<Actions[K]["result"]>;
};

export type ApiResponse<TApi, K extends keyof Actions> = Actions[K]["result"];
export type ApiRequest<TApi, K extends keyof Actions> = Actions[K]["args"];

function csrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)pf_csrf=([^;]*)/);
  return match?.[1] ? decodeURIComponent(match[1]) : "";
}

async function call(action: string, args: unknown): Promise<unknown> {
  // "sessao" é o sentinela de "logado pelo cookie httpOnly": não vai
  // para o servidor. Token de verdade (migração) vai como está.
  let finalArgs = args;
  if (args && typeof args === "object" && !Array.isArray(args)) {
    const obj = { ...(args as Record<string, unknown>) };
    if (obj.token === "sessao" || obj.token === "") delete obj.token;
    finalArgs = obj;
  }
  let res: Response;
  try {
    res = await fetch("/api", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-csrf-token": csrfToken(),
      },
      body: JSON.stringify({ action, args: finalArgs }),
    });
  } catch {
    throw new Error("Sem conexão com o servidor. Verifique sua internet e tente de novo.");
  }
  const data = (await res.json().catch(() => null)) as
    | { result?: unknown; error?: string }
    | null;
  if (!res.ok || !data || typeof data.error === "string") {
    throw new Error(data?.error ?? "Algo deu errado. Tente de novo.");
  }
  return data.result;
}

export const api = new Proxy({} as Api, {
  get: (_target, prop) => (args: unknown) => call(String(prop), args ?? {}),
});
