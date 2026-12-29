/* Extraído de App.tsx para code-splitting (React.lazy): só baixa
   quando a tela/diálogo é aberto pela primeira vez. O código é o
   mesmo de antes; helpers compartilhados vêm de ../App. */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { api } from "../api";
import { Dropdown, Modal, dateLabel, fmt, monthLabel, setPublicMaskFlag, todayStr, useAuth, usePrivacy } from "../App";

export function ReportDialog({ month, publicUserId, onClose }: {
  month: string; publicUserId?: number | null; onClose: () => void;
}) {
  const { token, user } = useAuth();
  usePrivacy();
  const [period, setPeriod] = useState<"mes" | "ano">("mes");
  const [year, setYear] = useState(() => Number(month.slice(0, 4)) || new Date().getFullYear());
  // Relatório da pessoa pública selecionada (não da primeira da
  // lista): publicUserId vai nas três consultas e nas chaves.
  const publicArgs = !token && publicUserId ? { publicUserId } : {};
  const scope = token ? "auth" : `publico-${publicUserId ?? "nenhum"}`;
  const dash = useQuery({
    queryKey: ["dashboard", scope, month],
    queryFn: () => api.getDashboard(
      token ? { token, month } : { month, ...publicArgs }),
  });
  const review = useQuery({
    queryKey: ["year-review", user?.id ?? scope, year],
    queryFn: () => api.getYearReview(
      token ? { token, year } : { year, ...publicArgs }),
    enabled: period === "ano",
  });
  const caixinhas = useQuery({
    queryKey: ["caixinhas", scope],
    queryFn: () => api.listCaixinhas(token ? { token } : { ...publicArgs }),
  });
  const [, setMaskTick] = useState(0);
  const maskedNow = Boolean(dash.data?.maskedValues
    || caixinhas.data?.maskedValues);
  useEffect(() => {
    if (setPublicMaskFlag(maskedNow)) setMaskTick((t) => t + 1);
  }, [maskedNow]);
  const loading = dash.isPending || caixinhas.isPending || (period === "ano" && review.isPending);
  const failed = dash.error || caixinhas.error || (period === "ano" && review.error);
  const periodLabel = period === "mes" ? monthLabel(month) : `Ano de ${year}`;
  const summary = period === "mes"
    ? (dash.data ? {
        receitas: dash.data.summary.receitas, despesas: dash.data.summary.despesas,
        saldo: dash.data.summary.saldo,
        invested: dash.data.monthSummary.investedCents,
      } : null)
    : (review.data ? {
        receitas: review.data.totals.receitas, despesas: review.data.totals.despesas,
        saldo: review.data.totals.saldo, invested: review.data.totals.investedCents,
      } : null);
  const expenseCats = period === "mes"
    ? (dash.data?.categoryTotals.filter((c) => c.type === "despesa") ?? [])
      .map((c) => ({ name: c.name, totalCents: c.totalCents, count: c.count }))
    : (review.data?.topExpenseCategories ?? []);
  const incomeCats = period === "mes"
    ? (dash.data?.categoryTotals.filter((c) => c.type === "receita") ?? [])
      .map((c) => ({ name: c.name, totalCents: c.totalCents, count: c.count }))
    : (review.data?.topIncomeCategories ?? []);
  const optionCls = (active: boolean) =>
    `flex-1 rounded-xl border px-3 py-3 text-left text-sm ${active ? "border-[var(--brand)] bg-[var(--surface-alt)]" : "border-[var(--border)]"}`;

  const table = (title: string, rows: { name: string; totalCents: number; count: number }[]) => (
    <div className="print-block">
      <h4>{title}</h4>
      {rows.length === 0 ? <p className="print-dim">Sem lançamentos no período.</p> : (
        <div className="overflow-x-auto overscroll-x-contain print:overflow-visible">
        <table className="min-w-[20rem] print:min-w-0">
          <thead><tr><th>Categoria</th><th>Lançamentos</th><th className="print-right">Total</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td><td>{r.count}</td>
                <td className="print-right print-num">{fmt(r.totalCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );

  return (
    <Modal title="Relatório para imprimir (PDF)" onClose={onClose} wide>
      <div className="print:hidden">
        <p className="text-sm text-[var(--dim)]">
          Resumo formatado do período, com categorias, caixinhas e faturas.
          Na impressão, escolha "Salvar como PDF" para guardar o arquivo.
        </p>
        <p className="mt-4 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Período</p>
        <div className="mt-1.5 flex flex-col gap-2 min-[420px]:flex-row">
          <button type="button" aria-pressed={period === "mes"} onClick={() => setPeriod("mes")} className={optionCls(period === "mes")}>
            <span className="font-black">{monthLabel(month)}</span>
            <span className="block text-xs text-[var(--dim)]">Só o mês aberto no painel</span>
          </button>
          <button type="button" aria-pressed={period === "ano"} onClick={() => setPeriod("ano")} className={optionCls(period === "ano")}>
            <span className="font-black">Ano inteiro</span>
            <span className="block text-xs text-[var(--dim)]">Fechamento do ano escolhido</span>
          </button>
        </div>
        {period === "ano" && (
          <label className="mt-3 inline-flex items-center gap-2 text-sm font-extrabold">
            Ano
            <Dropdown ariaLabel="Ano do relatório" value={year}
              onChange={(v) => setYear(Number(v))}
              wrapperClassName="inline-block"
              className="min-h-11 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-bold text-[var(--text)] outline-none"
              options={(review.data?.availableYears ?? [year]).map((y) => ({ value: String(y), label: String(y) }))} />
          </label>
        )}
      </div>

      {loading && <p className="py-10 text-center text-sm text-[var(--dim)] print:hidden">Montando o relatório…</p>}
      {failed && !loading && (
        <p role="alert" className="mt-4 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)] print:hidden">
          Não foi possível montar o relatório. Feche e tente de novo.
        </p>
      )}

      {!loading && !failed && summary && dash.data && caixinhas.data && (
        <>
          <article id="print-report" className="print-report mt-5">
            <header>
              <h3>Meryw — {periodLabel}</h3>
              <p className="print-dim">
                Finanças de {dash.data.ownerName} · gerado em {dateLabel(todayStr())}
              </p>
            </header>
            <div className="print-summary">
              <div><span>Entrou</span><strong className="print-num">{fmt(summary.receitas)}</strong></div>
              <div><span>Saiu</span><strong className="print-num">{fmt(summary.despesas)}</strong></div>
              <div><span>Saldo realizado</span><strong className="print-num">{fmt(summary.saldo)}</strong></div>
              <div><span>Investido líquido</span><strong className="print-num">{fmt(summary.invested)}</strong></div>
            </div>
            {period === "ano" && review.data && (
              <div className="print-block">
                <h4>Mês a mês</h4>
                <div className="overflow-x-auto overscroll-x-contain print:overflow-visible">
                <table className="min-w-[26rem] print:min-w-0">
                  <thead>
                    <tr><th>Mês</th><th className="print-right">Entrou</th>
                      <th className="print-right">Saiu</th><th className="print-right">Saldo</th></tr>
                  </thead>
                  <tbody>
                    {review.data.months.map((m) => (
                      <tr key={m.month}>
                        <td className="capitalize">{monthLabel(m.month)}</td>
                        <td className="print-right print-num">{fmt(m.receitas)}</td>
                        <td className="print-right print-num">{fmt(m.despesas)}</td>
                        <td className="print-right print-num">{fmt(m.saldo)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            )}
            {table("Despesas por categoria", expenseCats)}
            {table("Receitas por categoria", incomeCats)}
            <div className="print-block">
              <h4>Caixinhas (estimativa de hoje)</h4>
              {caixinhas.data.caixinhas.length === 0
                ? <p className="print-dim">Nenhuma caixinha cadastrada.</p>
                : (
                  <div className="overflow-x-auto overscroll-x-contain print:overflow-visible">
                  <table className="min-w-[26rem] print:min-w-0">
                    <thead>
                      <tr><th>Caixinha</th><th>Tipo</th>
                        <th className="print-right">Bruto estimado</th>
                        <th className="print-right">Líquido estimado</th></tr>
                    </thead>
                    <tbody>
                      {caixinhas.data.caixinhas.map((c) => (
                        <tr key={c.id}>
                          <td>{c.name}</td><td>{c.kind}</td>
                          <td className="print-right print-num">{c.grossKnown ? fmt(c.estimatedGrossCents) : "—"}</td>
                          <td className="print-right print-num">{fmt(c.estimatedNetCents)}</td>
                        </tr>
                      ))}
                      <tr>
                        <td><strong>Total</strong></td><td />
                        <td className="print-right print-num"><strong>{fmt(caixinhas.data.caixinhas
                          .filter((c) => c.grossKnown)
                          .reduce((sum, c) => sum + c.estimatedGrossCents, 0))}</strong></td>
                        <td className="print-right print-num"><strong>{fmt(caixinhas.data.totals.netCents)}</strong></td>
                      </tr>
                    </tbody>
                  </table>
                  </div>
                )}
              {caixinhas.data.caixinhas.some((c) => !c.grossKnown) && (
                <p className="print-dim">— = caixinha só com o líquido informado (sem bruto); o total bruto soma só as que têm bruto.</p>
              )}
            </div>
            <div className="print-block">
              <h4>Faturas dos cartões (valores aproximados)</h4>
              {dash.data.cardInvoices.length === 0
                ? <p className="print-dim">Nenhum cartão cadastrado.</p>
                : (
                  <div className="overflow-x-auto overscroll-x-contain print:overflow-visible">
                  <table className="min-w-[26rem] print:min-w-0">
                    <thead>
                      <tr><th>Cartão</th><th>Fecha</th><th>Vence</th>
                        <th className="print-right">A pagar (aprox.)</th></tr>
                    </thead>
                    <tbody>
                      {dash.data.cardInvoices.map((inv) => (
                        <tr key={inv.id}>
                          <td>{inv.name}</td>
                          <td>{dateLabel(inv.payableCycleEnd)}</td>
                          <td>{dateLabel(inv.payableDueDate)}</td>
                          <td className="print-right print-num">{fmt(inv.approxPayableCents)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
            </div>
            <footer>
              <p className="print-dim">
                Saldo acumulado do painel: {fmt(dash.data.totalBalance.saldo)} ·
                patrimônio (saldo do painel, com {fmt(dash.data.patrimony.caixinhasCents)} guardados em caixinhas): {fmt(dash.data.patrimony.totalCents)}.
                Valores de caixinha são estimativas pelo CDI; faturas são aproximadas.
              </p>
            </footer>
          </article>
          <button type="button" onClick={() => window.print()}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-sm font-black text-[var(--on-accent)] print:hidden">
            <Printer size={16} /> Imprimir / salvar em PDF
          </button>
        </>
      )}
    </Modal>
  );
}

/* Lançamento rápido por texto: digita a frase, o painel detecta valor,
   descrição, categoria, forma de pagamento, qual cartão/banco e até a
   caixinha — e abre o formulário normal já preenchido para revisar. */
