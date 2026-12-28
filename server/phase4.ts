/* Fase 4 das 45 melhorias: lógica pura (sem banco) da organização
   avançada — regras de categoria, acerto de grupo, assistente de
   perguntas sobre os próprios dados, novidades e ajuda. Fica fora
   de actions.ts para ser testável isolado e reusável na tela. */

export function normalizePhase4(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

export type CategoryRule = {
  id: number; pattern: string; categoryId: number;
  type: "receita" | "despesa"; priority: number; active: boolean;
};

/** Regra que casa com a descrição: maior prioridade, depois padrão
    mais longo (mais específico), depois a mais antiga. */
export function matchCategoryRule(
  rules: CategoryRule[], type: "receita" | "despesa", description: string,
): CategoryRule | null {
  const text = normalizePhase4(description);
  if (!text) return null;
  const hits = rules.filter((r) => r.active && r.type === type
    && normalizePhase4(r.pattern).length >= 2
    && text.includes(normalizePhase4(r.pattern)));
  hits.sort((a, b) => b.priority - a.priority
    || normalizePhase4(b.pattern).length - normalizePhase4(a.pattern).length
    || a.id - b.id);
  return hits[0] ?? null;
}

/** Divide um total em partes iguais somando exatamente o total. */
export function equalShares(totalCents: number, count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(totalCents / count);
  const rest = totalCents - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < rest ? 1 : 0));
}

export type GroupBalance = { memberId: number; balanceCents: number };
export type SettlementSuggestion = {
  fromMemberId: number; toMemberId: number; amountCents: number;
};

/** Acerto sugerido (guloso): quem deve mais paga quem tem mais a
    receber, até zerar — mínimo prático de transferências. */
export function suggestSettlements(balances: GroupBalance[]): SettlementSuggestion[] {
  const debtors = balances.filter((b) => b.balanceCents < 0)
    .map((b) => ({ id: b.memberId, left: -b.balanceCents }))
    .sort((a, b) => b.left - a.left);
  const creditors = balances.filter((b) => b.balanceCents > 0)
    .map((b) => ({ id: b.memberId, left: b.balanceCents }))
    .sort((a, b) => b.left - a.left);
  const out: SettlementSuggestion[] = [];
  let i = 0; let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const d = debtors[i]!; const c = creditors[j]!;
    const amount = Math.min(d.left, c.left);
    if (amount > 0) {
      out.push({ fromMemberId: d.id, toMemberId: c.id, amountCents: amount });
    }
    d.left -= amount; c.left -= amount;
    if (d.left === 0) i++;
    if (c.left === 0) j++;
  }
  return out;
}

export type AssistantTx = {
  type: "receita" | "despesa"; amountCents: number; date: string;
  categoryName: string; description: string; status: "pago" | "pendente";
  paymentMethod: string | null;
};
export type AssistantContext = {
  today: string;
  balanceCents: number;
  pendingExpenseCents: number;
  pendingIncomeCents: number;
  caixinhasCents: number;
  cardPayableCents: number;
  rows: AssistantTx[];
};

const MONTH_NAMES = [
  "janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho",
  "agosto", "setembro", "outubro", "novembro", "dezembro",
];
const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", {
  style: "currency", currency: "BRL",
});
function shiftMonthKey(month: string, delta: number): string {
  const [y = 0, m = 1] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** Assistente de perguntas: interpreta português simples e responde
    SÓ com os dados da própria conta passados pelo servidor. Sem IA
    externa, sem sair do servidor — regra clara e auditável. */
export function answerAssistantQuestion(
  question: string, ctx: AssistantContext,
): { answer: string; facts: { label: string; value: string }[] } {
  const q = normalizePhase4(question);
  const currentMonth = ctx.today.slice(0, 7);
  let month = currentMonth;
  let periodLabel = "este mês";
  if (/mes passado|mes anterior/.test(q)) {
    month = shiftMonthKey(currentMonth, -1); periodLabel = "mês passado";
  } else {
    const named = MONTH_NAMES.findIndex((name) => q.includes(name));
    if (named >= 0) {
      const year = Number(ctx.today.slice(0, 4));
      month = `${year}-${String(named + 1).padStart(2, "0")}`;
      periodLabel = MONTH_NAMES[named]!;
    }
  }
  const yearMode = /\bano\b|este ano|no ano/.test(q);
  const explicitYear = q.match(/\b(20\d\d)\b/)?.[1];
  const targetYear = explicitYear
    ?? (/ano passado/.test(q)
      ? String(Number(ctx.today.slice(0, 4)) - 1)
      : ctx.today.slice(0, 4));
  if (explicitYear && month.slice(0, 4) !== explicitYear) {
    month = `${explicitYear}-${month.slice(5, 7)}`;
  }
  const inPeriod = (r: AssistantTx) => yearMode
    ? r.date.startsWith(targetYear)
    : r.date.startsWith(month);
  const paid = ctx.rows.filter((r) => r.status === "pago" && inPeriod(r));
  const expenses = paid.filter((r) => r.type === "despesa");
  const incomes = paid.filter((r) => r.type === "receita");
  const sum = (rows: AssistantTx[]) =>
    rows.reduce((s, r) => s + r.amountCents, 0);

  if (/saldo|quanto tenho|sobrou/.test(q)) {
    return {
      answer: `Seu saldo acumulado é ${brl(ctx.balanceCents)}. `
        + `A pagar pendente: ${brl(ctx.pendingExpenseCents)}; `
        + `a receber pendente: ${brl(ctx.pendingIncomeCents)}.`,
      facts: [
        { label: "Saldo", value: brl(ctx.balanceCents) },
        { label: "Nas caixinhas", value: brl(ctx.caixinhasCents) },
        { label: "Faturas a pagar", value: brl(ctx.cardPayableCents) },
      ],
    };
  }
  if (/caixinha|guardado|reserva/.test(q)) {
    return {
      answer: `Você tem ${brl(ctx.caixinhasCents)} nas caixinhas.`,
      facts: [{ label: "Caixinhas", value: brl(ctx.caixinhasCents) }],
    };
  }
  if (/fatura|cartao/.test(q)) {
    return {
      answer: ctx.cardPayableCents > 0
        ? `Suas faturas a pagar somam ${brl(ctx.cardPayableCents)}.`
        : "Nenhuma fatura a pagar no momento.",
      facts: [{ label: "Faturas a pagar", value: brl(ctx.cardPayableCents) }],
    };
  }
  if (/pendente|a pagar|a receber|venc/.test(q)) {
    return {
      answer: `Pendentes: ${brl(ctx.pendingExpenseCents)} a pagar e `
        + `${brl(ctx.pendingIncomeCents)} a receber.`,
      facts: [
        { label: "A pagar", value: brl(ctx.pendingExpenseCents) },
        { label: "A receber", value: brl(ctx.pendingIncomeCents) },
      ],
    };
  }
  if (/maior (gasto|despesa|compra)/.test(q)) {
    const top = [...expenses].sort((a, b) => b.amountCents - a.amountCents)[0];
    return {
      answer: top
        ? `Sua maior despesa ${yearMode ? "do ano" : `de ${periodLabel}`} foi `
          + `${top.description || top.categoryName}, ${brl(top.amountCents)} `
          + `em ${top.date.split("-").reverse().join("/")}.`
        : `Nenhuma despesa paga ${yearMode ? "este ano" : `em ${periodLabel}`}.`,
      facts: top ? [
        { label: "Categoria", value: top.categoryName },
        { label: "Valor", value: brl(top.amountCents) },
      ] : [],
    };
  }
  if (/media/.test(q)) {
    const avg = expenses.length ? Math.round(sum(expenses) / expenses.length) : 0;
    return {
      answer: expenses.length
        ? `Sua despesa média ${yearMode ? "do ano" : `de ${periodLabel}`} é `
          + `${brl(avg)} em ${expenses.length} lançamentos pagos.`
        : `Sem despesas pagas ${yearMode ? "este ano" : `em ${periodLabel}`} para calcular a média.`,
      facts: [{ label: "Média por despesa", value: brl(avg) }],
    };
  }
  if (/quantos lancamentos|quantas compras/.test(q)) {
    return {
      answer: `${paid.length} lançamentos pagos `
        + `${yearMode ? "este ano" : `em ${periodLabel}`} `
        + `(${expenses.length} despesas e ${incomes.length} receitas).`,
      facts: [{ label: "Lançamentos pagos", value: String(paid.length) }],
    };
  }
  if (/recebi|entrou|ganhei|receita/.test(q)) {
    return {
      answer: `Entrou ${brl(sum(incomes))} `
        + `${yearMode ? "este ano" : `em ${periodLabel}`} `
        + `(${incomes.length} receitas pagas).`,
      facts: [{ label: "Receitas", value: brl(sum(incomes)) }],
    };
  }
  // Gasto por categoria/descrição: "quanto gastei com mercado?"
  const categories = [...new Set(expenses.map((r) => r.categoryName))];
  const hitCategory = categories.find((name) =>
    q.includes(normalizePhase4(name)));
  const rawTerm = q.match(/(?:com|em|no|na)\s+([a-z0-9 ]{2,40})\??$/)?.[1]?.trim();
  // "mercado este mes" -> "mercado": periodo nao faz parte do termo.
  const term = rawTerm
    ?.replace(/\b(este|esse|no|do|de)?\s*(mes passado|mes anterior|este mes|esse mes|mes|ano passado|este ano|ano|20\d\d)\b/g, " ")
    .replace(/\s+/g, " ").trim();
  let filtered = expenses;
  let subject = "no total";
  if (hitCategory) {
    filtered = expenses.filter((r) => r.categoryName === hitCategory);
    subject = `em ${hitCategory}`;
  } else if (term && !/^(total|tudo|mes|ano)$/.test(term)) {
    // Termo pedido e nao encontrado = R$ 0 naquele termo, nunca o total.
    filtered = expenses.filter((r) =>
      normalizePhase4(`${r.description} ${r.categoryName}`).includes(term));
    subject = `com “${term}”`;
  }
  if (/gastei|gasto|saiu|despesa|comprei/.test(q) || hitCategory) {
    return {
      answer: `Você gastou ${brl(sum(filtered))} ${subject} `
        + `${yearMode ? "este ano" : `em ${periodLabel}`} `
        + `(${filtered.length} despesas pagas).`,
      facts: [
        { label: "Total", value: brl(sum(filtered)) },
        { label: "Despesas", value: String(filtered.length) },
      ],
    };
  }
  return {
    answer: "Posso responder com os seus dados, por exemplo: "
      + "“quanto gastei com mercado este mês?”, “qual meu saldo?”, "
      + "“quanto tenho nas caixinhas?”, “maior gasto do mês passado?” "
      + "ou “quanto está pendente?”.",
    facts: [],
  };
}

export const PRODUCT_UPDATES = [
  {
    date: "2026-12-28", title: "Expansão Meryw",
    items: [
      "Calculadoras de juros compostos, financiamento SAC x Price, poder de compra e renda passiva.",
      "Comparador de cartões, milhas com alerta de vencimento, viagem por dia e cofrinho compartilhado.",
      "Lista de compras, preços anotados, carro (consumo, custo/km e manutenção) e contas da casa divididas.",
      "Padrões de gasto, detector de impulsos, desafios, arredondamento para meta e metas de sonho.",
      "Patrimônio, carteira manual com rebalanceamento, proventos, IR, MEI, clientes e recibos.",
      "Humor x gasto com teto por humor e retrospectiva anual compartilhável.",
    ],
  },
  {
    date: "2026-12-26", title: "Organização avançada",
    items: [
      "Lixeira de 30 dias para lançamentos excluídos, com restauração.",
      "Modelos de lançamento e regras automáticas de categoria.",
      "Comprovantes privados anexados aos lançamentos.",
      "Lembretes inteligentes, família/casal com permissões, grupos de divisão com acerto e objetivos a dois.",
      "Histórico de atividades, assistente de perguntas e exportação premium.",
    ],
  },
  {
    date: "2026-12-26", title: "Central financeira",
    items: [
      "Resumo semanal e mensal, previsão de saldo 30/60/90 dias e comparador de meses.",
      "Mapa do dinheiro, orçamento inteligente, metas com marcos, radar de assinaturas e alertas proativos.",
    ],
  },
  {
    date: "2026-12-26", title: "Caixinha no Pix e na fatura",
    items: [
      "Pix e pagamento de fatura perguntam se o dinheiro saiu da caixinha — sem resposta pré-marcada, com valor parcial e Pix recebido também.",
    ],
  },
] as const;

export const HELP_TOPICS = [
  { id: "lancar", screen: "painel", title: "Lançar um gasto ou receita",
    body: "Toque em Novo lançamento ou escreva por texto (“mercado 80 pix”). No Pix, o painel pergunta se o dinheiro saiu de alguma caixinha antes de salvar." },
  { id: "fatura", screen: "resumo", title: "Pagar a fatura do cartão",
    body: "Em Resumo, no cartão, toque em Pagar fatura. Pagar não cria despesa nova: as compras já entraram na data da compra. Dá para desfazer o último pagamento." },
  { id: "caixinha", screen: "caixinhas", title: "Caixinhas",
    body: "Cadastre nome, tipo e valores. Aporte e resgate pela categoria Investimentos ajustam o saldo; Pix e fatura também podem abater da caixinha." },
  { id: "lixeira", screen: "organizacao", title: "Recuperar lançamento excluído",
    body: "Em Mais ações → Organização avançada → Lixeira, restaure em até 30 dias. Depois disso a exclusão é definitiva." },
  { id: "regras", screen: "organizacao", title: "Regras automáticas",
    body: "Crie uma regra como “mercado → Mercado”: lançamentos e importações com esse texto entram na categoria certa sozinhos." },
  { id: "comprovante", screen: "organizacao", title: "Comprovantes privados",
    body: "Anexe foto ou PDF ao lançamento. O arquivo fica só na sua conta: sem link público, só você baixa depois de entrar." },
  { id: "dividir", screen: "organizacao", title: "Dividir em grupo e acertar",
    body: "Crie o grupo, lance quem pagou e o Meryw calcula quem deve para quem, com a menor quantidade de transferências." },
  { id: "familia", screen: "organizacao", title: "Família e casal",
    body: "Convide pelo @ com papel de leitor ou editor. O espaço compartilhado não mistura com o painel pessoal de ninguém." },
  { id: "seguranca", screen: "conta", title: "Passkey, 2FA e aparelhos",
    body: "Em Configurações da conta você registra passkey/biometria, liga o 2FA, guarda códigos de recuperação e esquece aparelhos." },
  { id: "exportar", screen: "organizacao", title: "Exportar bonito",
    body: "A exportação premium gera planilha formatada com resumo do período e relatório anual pronto para imprimir." },
  { id: "expansao", screen: "expansao", title: "Expansão Meryw",
    body: "Em Mais ações → Expansão Meryw ficam calculadoras, cartões e milhas, viagem, compras e preços, carro, casa, desafios, patrimônio, carteira, IR, MEI, clientes, humor e retrospectiva. Contribuir e aplicar arredondamento são registros de organização: não movimentam dinheiro de verdade." },
  { id: "suporte", screen: "geral", title: "Falar com o suporte",
    body: "Em Mais ações → Suporte você abre um ticket. A prioridade é automática, pela categoria e pelo plano — você não precisa escolher." },
] as const;
