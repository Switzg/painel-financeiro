/* Central financeira (fase 3 das 45 melhorias): resumo semanal e
   mensal, previsão de saldo, comparador de meses, mapa do dinheiro,
   orçamento inteligente, metas com marcos, radar de assinaturas e
   alertas proativos. Carrega sob demanda (React.lazy). */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownRight, ArrowUpRight, Bell, CalendarRange, Check, Crown,
  EyeOff, Gauge, Landmark, Lock, Repeat, Sparkles, Target,
  TrendingDown, TrendingUp, Trophy, Wallet,
} from "lucide-react";
import {
  api, type Phase3MonthOut, type Phase3Out, type Phase3PeriodOut,
} from "../api";
import { parseMoneyToCents } from "../importers";
import {
  Dropdown, Modal, PanelSkeleton, dateLabel, fmt, monthLabel, usePrivacy,
} from "../App";

const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold text-[var(--text)] outline-none focus:border-[var(--brand)]";
const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
const btnPrimary = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60";
const btnGhost = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold text-[var(--text)] hover:border-[var(--brand)] disabled:opacity-60";
const centsToInput = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
const pctLabel = (pct: number | null) => pct === null
  ? "sem base anterior"
  : `${pct > 0 ? "+" : ""}${pct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

function SectionTitle({ id, icon, children, hint }: {
  id: string; icon: React.ReactNode; children: React.ReactNode; hint?: string;
}) {
  return (
    <div id={id} className="scroll-mt-4">
      <h3 className="flex items-center gap-2 text-base font-black tracking-tight">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]" aria-hidden>{icon}</span>
        <span className="min-w-0">{children}</span>
      </h3>
      {hint && <p className="mt-1 text-sm font-semibold text-[var(--dim)]">{hint}</p>}
    </div>
  );
}

function Locked({ label, onOpenPlans }: {
  label: string; onOpenPlans?: () => void;
}) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--amber-soft)] p-4 text-center">
      <Lock size={22} className="mx-auto text-[var(--amber)]" aria-hidden />
      <p className="mt-2 text-sm font-black">{label} não está liberado no seu plano</p>
      <p className="mx-auto mt-1 max-w-sm text-sm font-semibold text-[var(--dim)]">
        O restante da central continua disponível. Para usar esta parte,
        veja os planos e ative com licença ou cupom.
      </p>
      {onOpenPlans && (
        <button type="button" className={`${btnPrimary} mt-3`} onClick={onOpenPlans}>
          <Crown size={16} /> Ver planos
        </button>
      )}
    </div>
  );
}

function PeriodCard({ title, period }: { title: string; period: Phase3PeriodOut }) {
  const expensePct = period.previous.expenseChangePct;
  return (
    <article className="min-w-0 rounded-2xl border border-[var(--border)] p-4">
      <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
        {title} · {dateLabel(period.start)} a {dateLabel(period.end)}
      </p>
      <p className={`num mt-2 break-words text-2xl font-black tracking-tight ${period.netCents < 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
        {period.netCents >= 0 ? "+" : ""}{fmt(period.netCents)}
      </p>
      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="inline-flex items-center gap-1 font-semibold text-[var(--dim)]">
            <ArrowUpRight size={14} className="text-[var(--income)]" /> Entrou
          </dt>
          <dd className="num shrink-0 text-right font-bold">{fmt(period.incomeCents)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="inline-flex items-center gap-1 font-semibold text-[var(--dim)]">
            <ArrowDownRight size={14} className="text-[var(--expense)]" /> Saiu
          </dt>
          <dd className="num shrink-0 text-right font-bold">{fmt(period.expenseCents)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="font-semibold text-[var(--dim)]">Média de gasto/dia</dt>
          <dd className="num shrink-0 text-right font-bold">{fmt(period.dailyExpenseCents)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="font-semibold text-[var(--dim)]">Despesas vs. anterior</dt>
          <dd className={`num font-bold ${expensePct !== null && expensePct > 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
            {pctLabel(expensePct)}
          </dd>
        </div>
      </dl>
      {(period.pendingIncomeCents > 0 || period.pendingExpenseCents > 0) && (
        <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
          Pendente no período: entra {fmt(period.pendingIncomeCents)} ·
          sai {fmt(period.pendingExpenseCents)}.
        </p>
      )}
      {period.biggestExpense && (
        <p className="mt-2 break-words text-xs font-semibold text-[var(--dim)]">
          Maior despesa: <strong className="text-[var(--text)]">
            {period.biggestExpense.description}
          </strong> · {fmt(period.biggestExpense.amountCents)} em {dateLabel(period.biggestExpense.date)}.
        </p>
      )}
      <ul className="mt-3 space-y-1 text-sm font-semibold">
        {period.highlights.map((h) => <li key={h}>• {h}</li>)}
      </ul>
    </article>
  );
}

function MonthSide({ side }: { side: Phase3MonthOut }) {
  return (
    <article className="min-w-0 rounded-2xl bg-[var(--surface-alt)] p-4">
      <p className="text-sm font-black capitalize">{monthLabel(side.month)}</p>
      <dl className="mt-2 space-y-1.5 text-sm">
        <div className="flex justify-between gap-2">
          <dt className="font-semibold text-[var(--dim)]">Entrou</dt>
          <dd className="num shrink-0 text-right font-bold text-[var(--income)]">{fmt(side.incomeCents)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="font-semibold text-[var(--dim)]">Saiu</dt>
          <dd className="num shrink-0 text-right font-bold text-[var(--expense)]">{fmt(side.expenseCents)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="font-semibold text-[var(--dim)]">Resultado</dt>
          <dd className={`num font-black ${side.netCents < 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
            {fmt(side.netCents)}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="font-semibold text-[var(--dim)]">Lançamentos pagos</dt>
          <dd className="num shrink-0 text-right font-bold">{side.count}</dd>
        </div>
        {(side.pendingIncomeCents > 0 || side.pendingExpenseCents > 0) && (
          <div className="flex justify-between gap-2">
            <dt className="font-semibold text-[var(--dim)]">Pendente</dt>
            <dd className="num text-right font-bold">
              +{fmt(side.pendingIncomeCents)} · −{fmt(side.pendingExpenseCents)}
            </dd>
          </div>
        )}
      </dl>
    </article>
  );
}

export function Phase3Dialog({ token, showNotice, onClose, onOpenPlans, onOpenSimulator, onNavigate, initialSection }: {
  token: string;
  showNotice?: (msg: string) => void;
  onClose: () => void;
  onOpenPlans?: () => void;
  onOpenSimulator?: () => void;
  /* Alertas de conta/fatura levam para fora da central: lançamentos ou
     resumo (onde ficam os cartões). Sem isto, fecha a central. */
  onNavigate?: (view: "lancamentos" | "resumo") => void;
  /* Seção para abrir já rolada (ex.: alerta "Ver comparador" do painel). */
  initialSection?: string;
}) {
  usePrivacy();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [budgetValues, setBudgetValues] = useState<Record<number, string>>({});
  const [cancelHelpKey, setCancelHelpKey] = useState<string | null>(null);
  const overview = useQuery({
    queryKey: ["phase3-overview"],
    queryFn: () => api.phase3Overview({ token }),
  });
  const data: Phase3Out | undefined = overview.data;
  const months = data?.months ?? [];
  const [monthA, setMonthA] = useState("");
  const [monthB, setMonthB] = useState("");
  const sideA = months.find((m) => m.month === monthA) ?? months.at(-1);
  const sideB = months.find((m) => m.month === monthB) ?? months.at(-2) ?? months.at(-1);
  const categoryDeltas = useMemo(() => {
    if (!sideA || !sideB) return [];
    const map = new Map<string, {
      name: string; color: string; type: "receita" | "despesa";
      a: number; b: number;
    }>();
    for (const c of sideA.categories) {
      map.set(`${c.type}:${c.categoryId}`, {
        name: c.name, color: c.color, type: c.type, a: c.totalCents, b: 0,
      });
    }
    for (const c of sideB.categories) {
      const item = map.get(`${c.type}:${c.categoryId}`) ?? {
        name: c.name, color: c.color, type: c.type, a: 0, b: 0,
      };
      item.b = c.totalCents;
      map.set(`${c.type}:${c.categoryId}`, item);
    }
    return [...map.values()]
      .map((item) => ({ ...item, delta: item.a - item.b }))
      .filter((item) => item.delta !== 0)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 8);
  }, [sideA, sideB]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["phase3-overview"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    void queryClient.invalidateQueries({ queryKey: ["subscriptions-detected"] });
  };
  const applyBudget = useMutation({
    mutationFn: async (items: { categoryId: number; amountCents: number }[]) => {
      for (const item of items) {
        await api.setBudget({ token, ...item });
      }
      return items.length;
    },
    onSuccess: (count) => {
      setError(""); refresh();
      showNotice?.(count === 1
        ? "Orçamento sugerido aplicado."
        : `${count} orçamentos sugeridos aplicados.`);
    },
    onError: (e) => setError(e instanceof Error
      ? e.message : "Não foi possível aplicar o orçamento."),
  });
  const dismissSubscription = useMutation({
    mutationFn: (key: string) => api.subscriptionDismiss({ token, key }),
    onSuccess: () => {
      setError(""); refresh();
      showNotice?.("Removido do radar de assinaturas.");
    },
    onError: (e) => setError(e instanceof Error
      ? e.message : "Não foi possível dispensar. Tente de novo."),
  });

  const budgetAmount = (categoryId: number, suggestedCents: number) => {
    const raw = budgetValues[categoryId];
    if (raw === undefined) return suggestedCents;
    const cents = parseMoneyToCents(raw);
    return cents !== null && cents > 0 ? cents : null;
  };
  const applyOneBudget = (categoryId: number, suggestedCents: number) => {
    const amountCents = budgetAmount(categoryId, suggestedCents);
    if (amountCents === null) {
      setError("Confira o valor do orçamento: use um valor maior que zero, por exemplo 800,00.");
      return;
    }
    applyBudget.mutate([{ categoryId, amountCents }]);
  };
  const applyAllBudgets = () => {
    const items = (data?.budgetSuggestions ?? []).flatMap((s) => {
      const amountCents = budgetAmount(s.categoryId, s.suggestedCents);
      return amountCents === null ? [] : [{ categoryId: s.categoryId, amountCents }];
    });
    if (items.length === 0) {
      setError("Nenhuma sugestão válida para aplicar.");
      return;
    }
    applyBudget.mutate(items);
  };

  const nav = [
    ["fase3-resumo", "Resumo"], ["fase3-previsao", "Previsão"],
    ["fase3-comparador", "Comparador"], ["fase3-mapa", "Mapa"],
    ["fase3-orcamento", "Orçamento"], ["fase3-metas", "Metas"],
    ["fase3-radar", "Radar"], ["fase3-alertas", "Alertas"],
  ] as const;

  const scrollToSection = (id: string) => {
    document.getElementById(id)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  useEffect(() => {
    if (!data || !initialSection) return;
    const timer = window.setTimeout(() => scrollToSection(initialSection), 60);
    return () => window.clearTimeout(timer);
    // Só na abertura com seção pedida; data muda a cada refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(data), initialSection]);

  /* O botão de cada alerta leva à seção que trata dele. Antes a ação
     era só um selo de texto (span), sem clique — por isso "Ver
     comparador" não fazia nada. */
  const openAlertAction = (alert: { kind: string; action: string }) => {
    const sectionByKind: Record<string, string> = {
      orcamento: "fase3-orcamento",
      "gasto-fora-padrao": "fase3-comparador",
      saldo: "fase3-previsao",
      meta: "fase3-metas",
      assinatura: "fase3-radar",
    };
    const section = sectionByKind[alert.kind];
    if (section) { scrollToSection(section); return; }
    if (alert.kind === "a-pagar") {
      if (onNavigate) onNavigate("lancamentos"); else onClose();
      return;
    }
    if (alert.kind === "fatura") {
      if (onNavigate) onNavigate("resumo"); else onClose();
      return;
    }
    scrollToSection("fase3-alertas");
  };

  return (
    <Modal title="Central financeira" onClose={onClose} widthClass="sm:max-w-5xl">
      <div className="space-y-8">
        <div className="hero-panel rounded-3xl p-5">
          <p className="eyebrow text-white/70">Sua semana e seu mês, sem conta de cabeça</p>
          <h3 className="mt-1 text-2xl font-black tracking-tight">
            Para onde o dinheiro está indo — e para onde ele vai
          </h3>
          <p className="mt-2 max-w-2xl text-sm font-semibold text-white/85">
            Resumo, previsão de saldo, comparação entre meses, mapa do
            dinheiro, orçamento sugerido pelo seu histórico, metas com
            marcos, radar de assinaturas e alertas antes do problema.
          </p>
          {data && (
            <div className="mt-4 flex flex-wrap gap-2 text-sm font-extrabold">
              <span className="rounded-full bg-white/15 px-3 py-1.5">
                Saldo atual {fmt(data.balanceCents)}
              </span>
              <span className="rounded-full bg-white/15 px-3 py-1.5">
                Renda de referência {fmt(data.monthlyIncomeCents)}/mês
              </span>
              <span className="rounded-full bg-white/15 px-3 py-1.5">
                {data.alerts.length} {data.alerts.length === 1 ? "alerta ativo" : "alertas ativos"}
              </span>
            </div>
          )}
        </div>

        <nav aria-label="Seções da central financeira"
          className="flex flex-wrap gap-1.5 pb-1 sm:flex-nowrap sm:overflow-x-auto">
          {nav.map(([id, label]) => (
            <button key={id} type="button"
              onClick={() => scrollToSection(id)}
              className="min-h-11 shrink-0 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold hover:border-[var(--brand)] lg:min-h-10">
              {label}
            </button>
          ))}
          {onOpenSimulator && (
            <button type="button" onClick={onOpenSimulator}
              className="min-h-11 shrink-0 rounded-full bg-[var(--accent)] px-3.5 py-2 text-xs font-black text-[var(--on-accent)] lg:min-h-10">
              Simuladores avançados
            </button>
          )}
        </nav>

        {overview.isPending && <PanelSkeleton label="Montando sua central financeira" />}
        {overview.isError && (
          <div className="space-y-3">
            <p role="alert" className="rounded-2xl bg-[var(--surface-alt)] p-4 text-sm font-bold text-[var(--expense)]">
              {overview.error instanceof Error
                ? overview.error.message
                : "Não foi possível montar a central financeira."}
            </p>
            <button type="button" className={btnGhost}
              onClick={() => void overview.refetch()}>Tentar de novo</button>
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-2xl bg-[var(--surface-alt)] p-4 text-sm font-bold text-[var(--expense)]">
            {error}
          </p>
        )}

        {data && (
          <>
            <section aria-label="Resumo semanal e mensal" className="space-y-3">
              <SectionTitle id="fase3-resumo" icon={<Sparkles size={16} />}
                hint="Últimos 7 dias e mês até hoje, comparados com o período anterior equivalente. Só lançamentos realizados entram no resultado; pendentes aparecem à parte.">
                Resumo automático
              </SectionTitle>
              <div className="grid gap-3 md:grid-cols-2">
                <PeriodCard title="Sua semana em dinheiro" period={data.weekly} />
                <PeriodCard title="Seu mês até agora" period={data.monthly} />
              </div>
            </section>

            <section aria-label="Previsão de saldo" className="space-y-3">
              <SectionTitle id="fase3-previsao" icon={<Gauge size={16} />}
                hint={`Compromissos conhecidos (pendentes, recorrências e parcelas) e, ao lado, o mesmo cenário mantendo seu ritmo recente de gasto variável de ${fmt(data.dailyRhythmCents)}/dia. A fatura aparece como saída de caixa, sem descontar de novo do saldo: as compras já entraram como despesa.`}>
                Previsão de saldo
              </SectionTitle>
              <div className="grid gap-3 md:grid-cols-3">
                {data.forecasts.map((f) => (
                  <article key={f.days}
                    className="min-w-0 rounded-2xl border border-[var(--border)] p-4">
                    <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
                      Em {f.days} dias · {dateLabel(f.until)}
                    </p>
                    <p className={`num mt-2 break-words text-2xl font-black tracking-tight ${f.withRhythmBalanceCents < 0 ? "text-[var(--expense)]" : ""}`}>
                      {fmt(f.withRhythmBalanceCents)}
                    </p>
                    <p className="text-xs font-semibold text-[var(--dim)]">
                      mantendo o ritmo atual
                    </p>
                    <dl className="mt-3 space-y-1.5 text-sm">
                      <div className="flex justify-between gap-2">
                        <dt className="font-semibold text-[var(--dim)]">Só compromissos conhecidos</dt>
                        <dd className="num shrink-0 text-right font-bold">{fmt(f.knownOnlyBalanceCents)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="font-semibold text-[var(--dim)]">Entradas conhecidas</dt>
                        <dd className="num shrink-0 text-right font-bold text-[var(--income)]">+{fmt(f.knownIncomeCents)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="font-semibold text-[var(--dim)]">Saídas conhecidas</dt>
                        <dd className="num shrink-0 text-right font-bold text-[var(--expense)]">−{fmt(f.knownExpenseCents)}</dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="font-semibold text-[var(--dim)]">Recorrências + parcelas</dt>
                        <dd className="num shrink-0 text-right font-bold">
                          {fmt(f.recurringExpenseCents + f.installmentExpenseCents)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="font-semibold text-[var(--dim)]">Gasto pelo ritmo</dt>
                        <dd className="num shrink-0 text-right font-bold">−{fmt(f.rhythmExpenseCents)}</dd>
                      </div>
                      <div className="flex justify-between gap-2 border-t border-[var(--border)] pt-1.5">
                        <dt className="font-semibold text-[var(--dim)]">Saída de caixa conhecida</dt>
                        <dd className="num shrink-0 text-right font-black">{fmt(f.cashOutflowCents)}</dd>
                      </div>
                      {f.invoiceDueCents > 0 && (
                        <p className="text-xs font-semibold text-[var(--dim)]">
                          Inclui {fmt(f.invoiceDueCents)} de fatura vencendo no período.
                        </p>
                      )}
                    </dl>
                  </article>
                ))}
              </div>
            </section>

            <section aria-label="Comparador de meses" className="space-y-3">
              <SectionTitle id="fase3-comparador" icon={<CalendarRange size={16} />}
                hint="Dois meses lado a lado, com as categorias que mais explicam a diferença.">
                Comparador de meses
              </SectionTitle>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={labelCls}>Mês principal
                  <Dropdown ariaLabel="Mês principal do comparador"
                    value={sideA?.month ?? ""}
                    onChange={setMonthA} className={`${inputCls} min-h-11`}
                    options={months.map((m) => ({
                      value: m.month, label: monthLabel(m.month),
                    }))} />
                </label>
                <label className={labelCls}>Comparar com
                  <Dropdown ariaLabel="Mês de comparação"
                    value={sideB?.month ?? ""}
                    onChange={setMonthB} className={`${inputCls} min-h-11`}
                    options={months.map((m) => ({
                      value: m.month, label: monthLabel(m.month),
                    }))} />
                </label>
              </div>
              {sideA && sideB && (
                <>
                  <div className="grid gap-3 md:grid-cols-2">
                    <MonthSide side={sideA} />
                    <MonthSide side={sideB} />
                  </div>
                  <div className="rounded-2xl border border-[var(--border)] p-4">
                    <p className="text-sm font-black">O que mudou</p>
                    <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                      Resultado {fmt(sideA.netCents - sideB.netCents)} de diferença ·
                      despesas {pctLabel(sideB.expenseCents === 0 ? null
                        : Math.round(((sideA.expenseCents - sideB.expenseCents)
                          / sideB.expenseCents) * 1000) / 10)} ·
                      receitas {pctLabel(sideB.incomeCents === 0 ? null
                        : Math.round(((sideA.incomeCents - sideB.incomeCents)
                          / sideB.incomeCents) * 1000) / 10)}.
                    </p>
                    {categoryDeltas.length === 0 ? (
                      <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
                        Nenhuma categoria mudou entre os dois meses.
                      </p>
                    ) : (
                      <ul className="mt-3 space-y-2">
                        {categoryDeltas.map((item) => (
                          <li key={`${item.type}-${item.name}`}
                            className="flex flex-wrap items-baseline gap-2 text-sm">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ background: item.color }} aria-hidden />
                            <span className="min-w-0 flex-1 font-bold">
                              {item.name}
                              <span className="block text-xs font-semibold text-[var(--dim)]">
                                {fmt(item.b)} → {fmt(item.a)}
                              </span>
                            </span>
                            <span className={`num font-black ${item.type === "despesa"
                              ? item.delta > 0 ? "text-[var(--expense)]" : "text-[var(--income)]"
                              : item.delta > 0 ? "text-[var(--income)]" : "text-[var(--expense)]"}`}>
                              {item.delta > 0 ? "+" : ""}{fmt(item.delta)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}
            </section>

            <section aria-label="Mapa do dinheiro" className="space-y-3">
              <SectionTitle id="fase3-mapa" icon={<Landmark size={16} />}
                hint={`Fluxo realizado de ${monthLabel(data.moneyMap.month).toLowerCase()}: de onde veio, para onde foi, quanto foi guardado e quanto sobrou.`}>
                Mapa do dinheiro
              </SectionTitle>
              <div className="grid items-stretch gap-3 lg:grid-cols-[1fr_auto_1fr]">
                <div className="rounded-2xl border border-[var(--border)] p-4">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Veio de</p>
                  <ul className="mt-3 space-y-3">
                    {data.moneyMap.sources.length === 0 && (
                      <li className="text-sm font-semibold text-[var(--dim)]">Nenhuma entrada realizada no mês.</li>
                    )}
                    {data.moneyMap.sources.map((source) => (
                      <li key={source.name}>
                        <span className="flex flex-wrap items-baseline gap-2 text-sm">
                          <span className="min-w-0 flex-1 font-bold">{source.name}</span>
                          <span className="num font-black">{fmt(source.totalCents)}</span>
                          <span className="num text-xs font-bold text-[var(--dim)]">
                            {source.sharePct.toLocaleString("pt-BR")}%
                          </span>
                        </span>
                        <span className="mt-1 block h-2 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                          <span className="block h-full rounded-full"
                            style={{ width: `${Math.min(100, source.sharePct)}%`, background: source.color }} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="hero-panel grid place-items-center rounded-2xl px-5 py-4 text-center">
                  <div>
                    <Wallet size={24} className="mx-auto" aria-hidden />
                    <p className="num mt-2 text-xl font-black">{fmt(data.moneyMap.incomeCents)}</p>
                    <p className="text-xs font-bold text-white/75">entrou no mês</p>
                    {data.moneyMap.deficitCents > 0 && (
                      <p className="mt-1 text-xs font-bold text-white/85">
                        + {fmt(data.moneyMap.deficitCents)} do saldo anterior
                      </p>
                    )}
                  </div>
                </div>
                <div className="rounded-2xl border border-[var(--border)] p-4">
                  <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Foi para</p>
                  <ul className="mt-3 space-y-3">
                    {data.moneyMap.destinations.length === 0 && (
                      <li className="text-sm font-semibold text-[var(--dim)]">Nenhuma saída realizada no mês.</li>
                    )}
                    {data.moneyMap.destinations.map((destination) => (
                      <li key={`${destination.kind}-${destination.name}`}>
                        <span className="flex flex-wrap items-baseline gap-2 text-sm">
                          <span className="min-w-0 flex-1 font-bold">{destination.name}</span>
                          <span className="num font-black">{fmt(destination.totalCents)}</span>
                          <span className="num text-xs font-bold text-[var(--dim)]">
                            {destination.sharePct.toLocaleString("pt-BR")}%
                          </span>
                        </span>
                        <span className="mt-1 block h-2 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                          <span className="block h-full rounded-full"
                            style={{ width: `${Math.min(100, destination.sharePct)}%`, background: destination.color }} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>

            <section aria-label="Orçamento inteligente" className="space-y-3">
              <SectionTitle id="fase3-orcamento" icon={<Target size={16} />}
                hint="Sugestão pela mediana dos meses fechados, com ajuste manual antes de aplicar. Nada muda sem você tocar em aplicar.">
                Orçamento inteligente
              </SectionTitle>
              {data.budgetSuggestions === null ? (
                <Locked label="Orçamento inteligente" onOpenPlans={onOpenPlans} />
              ) : data.budgetSuggestions.length === 0 ? (
                <p className="rounded-2xl border border-[var(--border)] p-4 text-sm font-semibold text-[var(--dim)]">
                  Ainda não há histórico suficiente para sugerir tetos por categoria.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className={btnPrimary}
                      disabled={applyBudget.isPending} onClick={applyAllBudgets}>
                      <Check size={16} /> Aplicar todas as sugestões
                    </button>
                    <span className="text-xs font-semibold text-[var(--dim)]">
                      Você pode editar cada valor antes.
                    </span>
                  </div>
                  <ul className="grid gap-3 md:grid-cols-2">
                    {data.budgetSuggestions.map((s) => (
                      <li key={s.categoryId}
                        className="min-w-0 rounded-2xl border border-[var(--border)] p-4">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                          <span className="h-2.5 w-2.5 rounded-full"
                            style={{ background: s.color }} aria-hidden />
                          <span className="min-w-0 flex-1">{s.name}</span>
                          <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
                            confiança {s.confidence}
                          </span>
                        </p>
                        <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">{s.reason}</p>
                        <dl className="mt-2 space-y-1 text-xs font-semibold text-[var(--dim)]">
                          <div className="flex justify-between gap-2">
                            <dt>Histórico fechado</dt>
                            <dd className="num text-right font-bold text-[var(--text)]">
                              {s.historyCents.map((v) => fmt(v)).join(" · ")}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-2">
                            <dt>Mês atual / projeção</dt>
                            <dd className="num font-bold text-[var(--text)]">
                              {fmt(s.currentMonthCents)} / {fmt(s.projectedMonthCents)}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-2">
                            <dt>Teto atual</dt>
                            <dd className="num font-bold text-[var(--text)]">
                              {s.currentBudgetCents === null ? "sem teto" : fmt(s.currentBudgetCents)}
                            </dd>
                          </div>
                        </dl>
                        <div className="mt-3 flex flex-wrap items-end gap-2">
                          <label className={`${labelCls} min-w-36 flex-1`}>
                            Teto sugerido (R$)
                            <input aria-label={`Teto sugerido para ${s.name}`}
                              inputMode="decimal"
                              value={budgetValues[s.categoryId] ?? centsToInput(s.suggestedCents)}
                              onChange={(e) => setBudgetValues((prev) => ({
                                ...prev, [s.categoryId]: e.target.value,
                              }))}
                              className={`${inputCls} num`} />
                          </label>
                          <button type="button" className={btnGhost}
                            disabled={applyBudget.isPending}
                            onClick={() => applyOneBudget(s.categoryId, s.suggestedCents)}>
                            Aplicar
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            <section aria-label="Metas com marcos" className="space-y-3">
              <SectionTitle id="fase3-metas" icon={<Trophy size={16} />}
                hint="Marcos de 25%, 50%, 75% e 100%, próximo marco e quanto guardar por mês para chegar no prazo.">
                Metas com marcos
              </SectionTitle>
              {data.goals === null ? (
                <Locked label="Metas com marcos" onOpenPlans={onOpenPlans} />
              ) : data.goals.length === 0 ? (
                <p className="rounded-2xl border border-[var(--border)] p-4 text-sm font-semibold text-[var(--dim)]">
                  Nenhuma meta pessoal ou caixinha com objetivo ainda. Crie uma meta em
                  Mais ações → Conquistas e metas, ou defina objetivo numa caixinha.
                </p>
              ) : (
                <ul className="grid gap-3 md:grid-cols-2">
                  {data.goals.map((goal) => (
                    <li key={`${goal.kind}-${goal.id}`}
                      className="min-w-0 rounded-2xl border border-[var(--border)] p-4">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                        <span className="min-w-0 flex-1 break-words">{goal.title}</span>
                        <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
                          {goal.kind === "caixinha" ? "caixinha" : "meta"}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${goal.status === "concluida"
                          ? "bg-[var(--brand-soft)] text-[var(--brand)]"
                          : goal.status === "atrasada"
                            ? "bg-[var(--surface-alt)] text-[var(--expense)]"
                            : goal.status === "apertada"
                              ? "bg-[var(--amber-soft)] text-[var(--warn)]"
                              : "bg-[var(--surface-alt)] text-[var(--dim)]"}`}>
                          {goal.status === "concluida" ? "concluída"
                            : goal.status === "atrasada" ? "atrasada"
                            : goal.status === "apertada" ? "apertada"
                            : goal.status === "em_dia" ? "em dia" : "sem prazo"}
                        </span>
                      </p>
                      <p className="num mt-2 text-sm font-bold">
                        {fmt(goal.currentCents)} de {fmt(goal.targetCents)} ·{" "}
                        {goal.progressPct.toLocaleString("pt-BR")}%
                      </p>
                      <div className="relative mt-2 h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]"
                        role="progressbar" aria-valuemin={0} aria-valuemax={100}
                        aria-valuenow={Math.round(goal.progressPct)}
                        aria-label={`Progresso de ${goal.title}`}>
                        <span className="block h-full rounded-full bg-gradient-to-r from-[var(--brand)] to-[var(--amber)]"
                          style={{ width: `${Math.min(100, goal.progressPct)}%` }} />
                      </div>
                      <ol className="mt-2 grid grid-cols-2 gap-1 text-center text-[11px] font-extrabold min-[480px]:grid-cols-4 md:grid-cols-2 xl:grid-cols-4">
                        {goal.milestones.map((m) => (
                          <li key={m.pct}
                            className={m.reached ? "text-[var(--brand)]" : "text-[var(--dim)]"}>
                            {m.reached ? "✓ " : ""}{m.pct}%
                            <span className="num block font-semibold">{fmt(m.amountCents)}</span>
                          </li>
                        ))}
                      </ol>
                      {goal.celebration && (
                        <p className="mt-2 rounded-xl bg-[var(--brand-soft)] px-3 py-2 text-sm font-extrabold text-[var(--brand)]">
                          {goal.celebration}
                        </p>
                      )}
                      <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
                        {goal.remainingCents === 0
                          ? "Nada mais a guardar para esta meta."
                          : <>Faltam {fmt(goal.remainingCents)}
                              {goal.nextMilestone && (
                                <> · próximo marco em {fmt(goal.nextMilestone.missingCents)}</>
                              )}
                              {" "}· guarde cerca de {fmt(goal.requiredMonthlyCents)}/mês
                              {goal.deadline
                                ? <> até {dateLabel(goal.deadline)}</>
                                : " para fechar em 12 meses"}.</>}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Radar de assinaturas" className="space-y-3">
              <SectionTitle id="fase3-radar" icon={<Repeat size={16} />}
                hint="Recorrências detectadas, aumento de preço, próximas cobranças e ajuda para cancelar ou lembrar.">
                Radar de assinaturas
              </SectionTitle>
              {data.subscriptions === null ? (
                <Locked label="Radar de assinaturas" onOpenPlans={onOpenPlans} />
              ) : (
                <>
                  <div className="hero-panel rounded-2xl p-4">
                    <p className="eyebrow text-white/70">Total recorrente detectado</p>
                    <p className="num mt-1 break-words text-3xl font-black tracking-tight">
                      {fmt(data.subscriptions.totalMonthlyCents)}
                      <span className="text-sm font-bold text-white/70">/mês</span>
                    </p>
                    <p className="mt-1 text-sm font-semibold text-white/85">
                      {data.subscriptions.items.length === 0
                        ? "Nenhuma assinatura detectada por enquanto."
                        : `${data.subscriptions.items.length} recorrências · ${fmt(data.subscriptions.totalAnnualCents)} por ano${data.monthlyIncomeCents > 0
                          ? ` · ${Math.round((data.subscriptions.totalMonthlyCents / data.monthlyIncomeCents) * 100)}% da renda de referência`
                          : ""}`}
                    </p>
                  </div>
                  {data.subscriptions.items.length === 0 ? (
                    <p className="rounded-2xl border border-[var(--border)] p-4 text-sm font-semibold text-[var(--dim)]">
                      Quando uma cobrança se repetir por alguns meses com valor
                      parecido, ela aparece aqui automaticamente.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {data.subscriptions.items.map((sub) => (
                        <li key={sub.key}
                          className="rounded-2xl border border-[var(--border)] p-4">
                          <div className="flex flex-wrap items-start gap-3">
                            <div className="min-w-0 flex-1 basis-56">
                              <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                                <span className="break-words">{sub.name}</span>
                                {sub.priceIncreased && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--warn)]">
                                    <TrendingUp size={12} /> subiu {pctLabel(sub.changePct)}
                                  </span>
                                )}
                                <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
                                  confiança {sub.confidence}
                                </span>
                              </p>
                              <p className="mt-1 text-[13px] font-semibold text-[var(--dim)]">
                                {sub.categoryName} · {sub.occurrences}x em {sub.months}{" "}
                                {sub.months === 1 ? "mês" : "meses"} · última em {dateLabel(sub.lastDate)}
                              </p>
                              <p className="mt-1 text-[13px] font-bold text-[var(--amber)]">
                                Próximas cobranças estimadas:{" "}
                                {sub.nextExpectedDates.map(dateLabel).join(" · ")}
                              </p>
                              {sub.previousAmountCents !== null && (
                                <p className="mt-1 text-[13px] font-semibold text-[var(--dim)]">
                                  Última cobrança {fmt(sub.latestAmountCents)} ·
                                  anterior {fmt(sub.previousAmountCents)}
                                  {sub.changeCents !== null && sub.changeCents !== 0 && (
                                    <> · diferença {sub.changeCents > 0 ? "+" : ""}{fmt(sub.changeCents)}</>
                                  )}
                                </p>
                              )}
                            </div>
                            <p className="num text-right text-base font-black">
                              {fmt(sub.amountCents)}
                              <span className="block text-xs font-bold text-[var(--dim)]">
                                /mês · {fmt(sub.annualCents)}/ano
                              </span>
                            </p>
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button type="button" className={`${btnGhost} flex-1 basis-40 sm:flex-none sm:basis-auto`}
                              aria-expanded={cancelHelpKey === sub.key}
                              onClick={() => setCancelHelpKey(
                                cancelHelpKey === sub.key ? null : sub.key)}>
                              Como cancelar / lembrar
                            </button>
                            <button type="button" className={`${btnGhost} flex-1 basis-40 sm:flex-none sm:basis-auto`}
                              disabled={dismissSubscription.isPending}
                              onClick={() => dismissSubscription.mutate(sub.key)}>
                              <EyeOff size={14} /> Não é assinatura
                            </button>
                          </div>
                          {cancelHelpKey === sub.key && (
                            <div className="mt-3 rounded-2xl bg-[var(--surface-alt)] p-4 text-sm font-semibold">
                              <p className="font-black">Para cancelar {sub.name}</p>
                              <ol className="mt-2 list-decimal space-y-1 pl-5">
                                <li>Abra o aplicativo ou site oficial do serviço e entre na sua conta.</li>
                                <li>Procure Conta, Assinatura, Plano ou Cobrança.</li>
                                <li>Escolha cancelar e confirme até aparecer a data final do acesso.</li>
                                <li>Guarde o e-mail ou print da confirmação.</li>
                              </ol>
                              <p className="mt-2 text-[var(--dim)]">
                                Lembrete: a próxima cobrança estimada é{" "}
                                {dateLabel(sub.nextExpectedDate)}. Se ela aparecer
                                de novo depois do cancelamento, confira a confirmação
                                e fale com o suporte do serviço. O Meryw não cancela
                                por você nem acessa sua conta no serviço.
                              </p>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>

            <section aria-label="Alertas proativos" className="space-y-3">
              <SectionTitle id="fase3-alertas" icon={<Bell size={16} />}
                hint="Fatura perto, gasto fora do padrão, orçamento no limite, saldo apertado, meta atrasada e assinatura subindo — antes de virar problema.">
                Alertas proativos
              </SectionTitle>
              {data.alerts.length === 0 ? (
                <p className="flex items-start gap-2 rounded-2xl border border-[var(--border)] p-4 text-sm font-semibold text-[var(--dim)]">
                  <Check size={16} className="mt-0.5 shrink-0 text-[var(--income)]" aria-hidden />
                  <span className="min-w-0">
                    Nenhum alerta ativo agora. Quando algo sair do padrão, aparece aqui e no painel.
                  </span>
                </p>
              ) : (
                <ul className="space-y-2">
                  {data.alerts.map((alert) => (
                    <li key={alert.id}
                      className={`flex flex-wrap items-start gap-3 rounded-2xl border bg-[var(--surface)] p-4 ${alert.severity === "danger"
                        ? "border-[var(--expense)]"
                        : alert.severity === "warn"
                          ? "border-[var(--amber)]" : "border-[var(--border)]"}`}>
                      {alert.severity === "danger"
                        ? <TrendingDown size={18} className="mt-0.5 shrink-0 text-[var(--expense)]" />
                        : <Bell size={18} className={`mt-0.5 shrink-0 ${alert.severity === "warn" ? "text-[var(--amber)]" : "text-[var(--dim)]"}`} />}
                      <div className="min-w-0 flex-1 basis-48">
                        <p className="break-words text-sm font-black">{alert.title}</p>
                        <p className="mt-0.5 text-sm font-semibold text-[var(--dim)]">
                          {alert.detail}
                          {alert.amountCents !== undefined && (
                            <> <span className="num font-extrabold text-[var(--text)]">
                              {fmt(alert.amountCents)}
                            </span></>
                          )}
                        </p>
                      </div>
                      <button type="button" onClick={() => openAlertAction(alert)}
                        className="ml-auto min-h-11 shrink-0 cursor-pointer rounded-full bg-[var(--surface-alt)] px-3.5 py-2 text-xs font-extrabold text-[var(--text)] hover:border hover:border-[var(--brand)] focus-visible:outline-2 focus-visible:outline-[var(--brand)] sm:ml-0 lg:min-h-10">
                        {alert.action}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </Modal>
  );
}
