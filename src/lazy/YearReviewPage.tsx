/* Extraído de App.tsx para code-splitting (React.lazy): só baixa
   quando a tela/diálogo é aberto pela primeira vez. O código é o
   mesmo de antes; helpers compartilhados vêm de ../App. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarRange, Receipt, Sparkles, Trophy } from "lucide-react";
import { type YearReviewOut, api } from "../api";
import { ErrorCard } from "../ErrorPage";
import { Dropdown, MESES_CURTOS, PanelSkeleton, dateLabel, fmt, fmtChartShort, fmtShort, monthLabel, useAuth, usePrivacy } from "../App";

/* ---------- Ano em revista, relatório imprimível e lançamento rápido ---------- */

export function YearReviewPage({ onPickMonth, publicUserId = null }: {
  onPickMonth: (month: string) => void;
  publicUserId?: number | null;
}) {
  const { token, user } = useAuth();
  usePrivacy();
  const [year, setYear] = useState(() => new Date().getFullYear());
  const query = useQuery({
    queryKey: ["year-review", user?.id ?? `publico-${publicUserId ?? "nenhum"}`, year],
    queryFn: () => api.getYearReview(user
      ? { token, year }
      : { year, publicUserId: publicUserId ?? undefined }),
    enabled: Boolean(user) || publicUserId !== null,
  });
  const data: YearReviewOut | undefined = query.data;
  const maxBar = Math.max(1, ...(data?.months.flatMap((m) => [m.receitas, m.despesas]) ?? [1]));
  const stat = (label: string, cents: number, cls = "") => (
    <div className="min-w-0 rounded-2xl bg-[var(--surface-alt)] px-3 py-3 sm:px-4">
      <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">{label}</p>
      <p className={`num mt-0.5 break-words text-lg font-semibold min-[420px]:text-xl sm:text-2xl ${cls}`}>{fmt(cents)}</p>
    </div>
  );
  const ranking = (
    title: string,
    items: YearReviewOut["topExpenseCategories"],
    cls: string,
  ) => (
    <section aria-label={title} className="card min-w-0 p-4 sm:p-5">
      <h3 className="text-base font-black tracking-tight">{title}</h3>
      {items.length === 0 ? (
        <p className="py-4 text-sm text-[var(--dim)]">Nada por aqui neste ano.</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {items.map((c) => (
            <li key={c.categoryId}>
              <span className="flex items-baseline gap-2 text-sm">
                <span className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-full" style={{ background: c.color }} aria-hidden />
                <span className="min-w-0 flex-1 truncate font-bold">{c.name}</span>
                <span className="num shrink-0 text-xs text-[var(--dim)]">{c.sharePct}% · {c.count}x</span>
                <span className={`num shrink-0 font-semibold ${cls}`}>{fmt(c.totalCents)}</span>
              </span>
              <span className="ml-[18px] mt-1 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                <span className="block h-full rounded-full"
                  style={{ width: `${items[0] ? (c.totalCents / items[0].totalCents) * 100 : 0}%`, background: c.color }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  return (
    <section aria-label="Ano em revista">
      <div className="flex flex-wrap items-center gap-3">
        <div>
          <h2 className="inline-flex min-w-0 items-center gap-2 text-lg font-black sm:text-xl tracking-tight">
            <CalendarRange size={22} className="text-[var(--brand)]" /> Ano em revista
          </h2>
          <p className="text-sm text-[var(--dim)]">
            {data?.readOnly
              ? `Fechamento do ano de ${data.ownerName} · gastos públicos, somente leitura`
              : "O fechamento do seu ano: ganho, gasto, investido e os destaques."}
          </p>
        </div>
        <label className="ml-auto inline-flex items-center gap-2 text-sm font-extrabold">
          Ano
          <Dropdown ariaLabel="Ano da revista" value={year}
            onChange={(v) => setYear(Number(v))}
            wrapperClassName="inline-block"
            className="min-h-11 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-bold text-[var(--text)] outline-none"
            options={(data?.availableYears ?? [year]).map((y) => ({ value: String(y), label: String(y) }))} />
        </label>
      </div>

      {!user && publicUserId === null ? (
        <p className="card mt-6 p-5 text-sm font-semibold text-[var(--dim)]">
          Entre na sua conta ou escolha um painel público para ver esta tela.
        </p>
      ) : query.isPending && <div className="mt-6"><PanelSkeleton label="Montando a revista do ano" /></div>}
      {query.error && (
        <ErrorCard title="Não foi possível carregar o ano em revista."
          onRetry={() => query.refetch()} />
      )}

      {data && (
        <>
          <div className="hero-panel mt-6 overflow-hidden rounded-[calc(var(--radius)+10px)]">
            <div className="px-5 py-7 sm:px-9 sm:py-9">
              <p className="eyebrow opacity-75">
                Saldo realizado de {data.year}
              </p>
              <p className="num mt-1 break-words text-4xl font-semibold leading-none min-[420px]:text-[2.6rem] sm:text-5xl">
                {fmt(data.totals.saldo)}
              </p>
              <p className="mt-2 text-sm font-semibold opacity-90">
                {data.totals.count} lançamentos em {data.activeMonths}{" "}
                {data.activeMonths === 1 ? "mês com movimento" : "meses com movimento"}
                {(data.totals.pendingReceitas > 0 || data.totals.pendingDespesas > 0) && (
                  <> · pendente: a receber {fmt(data.totals.pendingReceitas)} · a pagar {fmt(data.totals.pendingDespesas)}</>
                )}
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {stat("Entrou no ano", data.totals.receitas, "text-[var(--income)]")}
            {stat("Saiu no ano", data.totals.despesas, "text-[var(--expense)]")}
            {stat("Investido líquido", data.totals.investedCents)}
            {stat("Média de saldo/mês", data.averages.saldo,
              data.averages.saldo < 0 ? "text-[var(--expense)]" : "text-[var(--income)]")}
          </div>
          <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
            Médias por mês com movimento: entrou {fmt(data.averages.receitas)} ·
            saiu {fmt(data.averages.despesas)} · investido {fmt(data.averages.investedCents)}.
            Aportes {fmt(data.totals.aporteCents)} e resgates {fmt(data.totals.resgateCents)} no ano.
          </p>

          <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <section aria-label="Melhor e pior mês" className="card min-w-0 p-4 sm:p-5">
              <h3 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
                <Trophy size={17} className="text-[var(--brand)]" /> Melhor e pior mês
              </h3>
              {data.bestMonth && data.worstMonth ? (
                <div className="mt-3 space-y-3 text-sm">
                  <p>
                    <span className="font-extrabold capitalize">{monthLabel(data.bestMonth.month)}</span>
                    <span className="num block font-semibold text-[var(--income)]">{fmt(data.bestMonth.saldo)}</span>
                    <span className="text-xs font-semibold text-[var(--dim)]">maior saldo do ano</span>
                  </p>
                  <p>
                    <span className="font-extrabold capitalize">{monthLabel(data.worstMonth.month)}</span>
                    <span className={`num block font-semibold ${data.worstMonth.saldo < 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
                      {fmt(data.worstMonth.saldo)}
                    </span>
                    <span className="text-xs font-semibold text-[var(--dim)]">menor saldo do ano</span>
                  </p>
                </div>
              ) : <p className="py-4 text-sm text-[var(--dim)]">Sem movimento neste ano.</p>}
            </section>

            <section aria-label="Categorias campeãs" className="card min-w-0 p-4 sm:p-5">
              <h3 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
                <Sparkles size={17} className="text-[var(--brand)]" /> Categorias campeãs
              </h3>
              <div className="mt-3 space-y-3 text-sm">
                {data.championExpenseCategory && (
                  <p>
                    <span className="font-extrabold">{data.championExpenseCategory.name}</span>
                    <span className="num block font-semibold text-[var(--expense)]">
                      {fmt(data.championExpenseCategory.totalCents)}
                    </span>
                    <span className="text-xs font-semibold text-[var(--dim)]">
                      {data.championExpenseCategory.sharePct}% de tudo que saiu
                    </span>
                  </p>
                )}
                {data.championIncomeCategory && (
                  <p>
                    <span className="font-extrabold">{data.championIncomeCategory.name}</span>
                    <span className="num block font-semibold text-[var(--income)]">
                      {fmt(data.championIncomeCategory.totalCents)}
                    </span>
                    <span className="text-xs font-semibold text-[var(--dim)]">
                      {data.championIncomeCategory.sharePct}% de tudo que entrou
                    </span>
                  </p>
                )}
                {!data.championExpenseCategory && !data.championIncomeCategory && (
                  <p className="text-[var(--dim)]">Sem movimento neste ano.</p>
                )}
              </div>
            </section>

            <section aria-label="Maior despesa do ano" className="card min-w-0 p-4 sm:p-5 md:col-span-2 xl:col-span-2">
              <h3 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
                <Receipt size={17} className="text-[var(--brand)]" /> Maior despesa do ano
              </h3>
              {data.biggestExpense ? (
                <p className="mt-3 text-sm">
                  <span className="break-words font-extrabold">{data.biggestExpense.description}</span>
                  <span className="num block break-words text-2xl font-semibold text-[var(--expense)]">
                    {fmt(data.biggestExpense.amountCents)}
                  </span>
                  <span className="text-xs font-semibold text-[var(--dim)]">
                    {data.biggestExpense.categoryName} · {dateLabel(data.biggestExpense.date)}
                    {data.biggestExpense.status === "pendente" ? " · pendente" : ""}
                  </span>
                </p>
              ) : <p className="py-4 text-sm text-[var(--dim)]">Nenhuma despesa neste ano.</p>}
            </section>
          </div>

          <section aria-label="Mês a mês do ano" className="card mt-4 min-w-0 p-4 sm:p-5">
            <h3 className="text-base font-black tracking-tight">Mês a mês</h3>
            <div className="mt-1 flex gap-4 text-xs font-bold text-[var(--dim)]">
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[var(--income)]" /> Entrou</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[var(--expense)]" /> Saiu</span>
            </div>
            <div className="mt-4 grid grid-cols-12 items-end gap-1 sm:gap-2">
              {data.months.map((m) => {
                const [, mm = 1] = m.month.split("-").map(Number);
                return (
                  <button key={m.month} type="button" onClick={() => onPickMonth(m.month)}
                    aria-label={`${monthLabel(m.month)}: entrou ${fmt(m.receitas)}, saiu ${fmt(m.despesas)}, saldo ${fmt(m.saldo)}`}
                    className="flex min-w-0 flex-col items-center gap-1.5 rounded-lg px-0.5 pb-1 pt-2 hover:bg-[var(--surface-alt)]">
                    <span className="chart-track flex h-32 items-end gap-0.5 sm:gap-1">
                      <span className="chart-bar w-2 bg-[var(--income)] sm:w-3"
                        style={{ height: `${Math.max(2, (m.receitas / maxBar) * 128)}px` }} />
                      <span className="chart-bar w-2 bg-[var(--expense)] sm:w-3"
                        style={{ height: `${Math.max(2, (m.despesas / maxBar) * 128)}px` }} />
                    </span>
                    <span className="text-[11px] font-extrabold capitalize text-[var(--dim)]">
                      {MESES_CURTOS[mm - 1]}
                    </span>
                    <span className={`num hidden whitespace-nowrap text-center text-[10px] min-[560px]:block ${m.saldo < 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
                      {m.count === 0 ? "—" : (<><span className="sm:hidden">{fmtChartShort(m.saldo)}</span><span className="hidden sm:inline">{fmtShort(m.saldo)}</span></>)}
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[11px] text-[var(--dim)]">
              Toque num mês para abrir no painel. Valores realizados (pagos/recebidos).
            </p>
          </section>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {ranking("Para onde foi o dinheiro", data.topExpenseCategories, "text-[var(--expense)]")}
            {ranking("De onde veio o dinheiro", data.topIncomeCategories, "text-[var(--income)]")}
          </div>
        </>
      )}
    </section>
  );
}

/* Relatório formatado para imprimir / salvar em PDF pelo navegador.
   Junta resumo do período, categorias, caixinhas estimadas e faturas
   atuais. A prévia aparece no modal; ao imprimir, o CSS de impressão
   (theme.css) mostra só o relatório, em fundo claro. Valores respeitam
   o olho de privacidade, como no resto da tela. */
