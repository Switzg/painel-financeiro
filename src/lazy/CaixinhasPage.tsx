/* Extraído de App.tsx para code-splitting (React.lazy): só baixa
   quando a tela/diálogo é aberto pela primeira vez. O código é o
   mesmo de antes; helpers compartilhados vêm de ../App. */
import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, PiggyBank, Plus, Target, Trash2, TrendingUp, Wallet } from "lucide-react";
import { type CaixinhaKind, type CaixinhaOut, api } from "../api";
import { ErrorCard } from "../ErrorPage";
import { CAIXINHA_KINDS, Dropdown, FIELDS, Modal, PanelSkeleton, centsToInput, dateKeyLabel, fmt, monthLabel, parseMoneyAllowZero, todayStr, useAuth, usePrivacy } from "../App";

const todayKey = todayStr;
function parsePercent(raw: string): number | null | undefined {
  const s = raw.trim().replace(/%\s*$/, "").replace(",", ".");
  if (!s) return null;
  if (!/^\d+(\.\d+)?$/.test(s)) return undefined;
  const value = Number(s);
  if (!Number.isFinite(value) || value < 0 || value > 1000) return undefined;
  return value;
}
const fmtPercent = (v: number) =>
  `${v.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% do CDI`;
const fmtGoalPercent = (grossCents: number, goalCents: number) =>
  `${(goalCents > 0 ? (grossCents / goalCents) * 100 : 0)
    .toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** Barra de progresso da caixinha de objetivo/meta: quanto já tem do
    valor da meta (pelo bruto) e quanto ainda falta. */
function CaixinhaGoalProgress({ grossCents, goalCents }: {
  grossCents: number; goalCents: number;
}) {
  const pct = goalCents > 0 ? (grossCents / goalCents) * 100 : 0;
  const missingCents = goalCents - grossCents;
  return (
    <div className="mt-4 border-t border-[var(--border)] pt-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
          <Target size={13} className="text-[var(--brand)]" /> Objetivo/meta
        </p>
        <p className="num text-sm font-extrabold text-[var(--brand)]">
          {fmtGoalPercent(grossCents, goalCents)}
        </p>
      </div>
      <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]"
        role="progressbar" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(100, Math.max(0, pct)))}
        aria-label={`Progresso do objetivo: ${fmtGoalPercent(grossCents, goalCents)}`}>
        <div className="bar-fill h-full rounded-full bg-gradient-to-r from-[var(--income)] to-[#2dd4bf]"
          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </div>
      <p className="mt-2 text-sm font-semibold">
        <span className="num font-bold">{fmt(grossCents)}</span> de{" "}
        <span className="num font-bold">{fmt(goalCents)}</span>
        {missingCents > 0
          ? <> · faltam <span className="num font-bold">{fmt(missingCents)}</span></>
          : <> · meta atingida{missingCents < 0 && <> (sobram <span className="num font-bold">{fmt(-missingCents)}</span>)</>}</>}
      </p>
    </div>
  );
}
/** Vencimento da caixinha: data exata (dd/mm/aaaa + dias restantes) ou,
    em registros antigos só com mês, o nome do mês. */
function maturityLabel(value: string): { main: string; detail: string | null } {
  const parts = value.split("-").map(Number);
  if (parts.length === 2) return { main: monthLabel(value), detail: null };
  const [y = 1970, m = 1, d = 1] = parts;
  const main = `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const days = Math.round((new Date(y, m - 1, d).getTime() - startOfToday.getTime()) / 86_400_000);
  const detail = days === 0
    ? "vence hoje"
    : days > 0
      ? `faltam ${days} ${days === 1 ? "dia" : "dias"}`
      : `venceu há ${-days} ${days === -1 ? "dia" : "dias"}`;
  return { main, detail };
}
function updatedLabel(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `atualizado em ${d.toLocaleDateString("pt-BR")} às ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}
/** "2026-12-16" -> "16/12/2026". */
const fmtRate = (v: number, digits: number) =>
  `${v.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;

export function CaixinhasPage({ showNotice, publicUserId = null }: {
  showNotice: (msg: string) => void;
  /** Painel público escolhido na página inicial (deslogado). */
  publicUserId?: number | null;
}) {
  const { token, user, requireLogin } = useAuth();
  usePrivacy(); // idem: valores somem/aparecem com o olho
  const readOnly = !user;
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CaixinhaOut | null>(null);
  const [deleting, setDeleting] = useState<CaixinhaOut | null>(null);

  const query = useQuery({
    queryKey: ["caixinhas", user ? "auth" : `publico-${publicUserId ?? "nenhum"}`],
    queryFn: () => api.listCaixinhas(user
      ? { token }
      : { publicUserId: publicUserId ?? undefined }),
    enabled: Boolean(user) || publicUserId !== null,
  });
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["caixinhas"] });
    queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const openAdd = () => { if (readOnly) { requireLogin(); return; } setEditing(null); setFormOpen(true); };
  const openEdit = (c: CaixinhaOut) => { if (readOnly) { requireLogin(); return; } setEditing(c); setFormOpen(true); };
  const openDelete = (c: CaixinhaOut) => { if (readOnly) { requireLogin(); return; } setDeleting(c); };

  const data = query.data;
  // Alguma caixinha só com líquido: o total em destaque vira o líquido
  // (não existe total bruto honesto para mostrar).
  const anyGrossUnknown = (data?.caixinhas ?? []).some((c) => !c.grossKnown);

  return (
    <section aria-label="Caixinhas">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="inline-flex min-w-0 items-center gap-2 text-lg font-black sm:text-xl tracking-tight">
            <PiggyBank size={22} className="shrink-0 text-[var(--brand)]" /> Caixinhas
          </h2>
          <p className="text-sm text-[var(--dim)]">
            {readOnly
              ? `Dinheiro guardado nas caixinhas de ${data?.ownerName ?? "quem deixou os gastos públicos"}, com rendimento diário estimado pelo CDI · somente leitura`
              : "Lance o líquido de cada caixinha como aparece no banco (o bruto é opcional); o rendimento diário é estimado pelo CDI."}
          </p>
        </div>
        <button type="button" onClick={openAdd}
          className="ml-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-extrabold text-[var(--on-accent)] max-sm:w-full">
          <Plus size={16} /> {readOnly ? "Entrar para adicionar" : "Nova caixinha"}
        </button>
      </div>

      {!user && publicUserId === null ? (
        <p className="card mt-6 p-5 text-sm font-semibold text-[var(--dim)]">
          Entre na sua conta ou escolha um painel público para ver esta tela.
        </p>
      ) : query.isPending && <div className="mt-6"><PanelSkeleton label="Carregando suas caixinhas" /></div>}
      {query.error && (
        <ErrorCard title="Não foi possível carregar as caixinhas."
          onRetry={() => query.refetch()} />
      )}

      {data && (
        <>
          <div className="hero-panel mt-6 overflow-hidden rounded-[calc(var(--radius)+10px)]">
            <div className="px-5 py-7 sm:px-9 sm:py-9">
              <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
                <div>
                  <p className="eyebrow opacity-75">
                    {anyGrossUnknown
                      ? "Total líquido nas caixinhas · estimativa de hoje"
                      : "Total bruto nas caixinhas · estimativa de hoje"}
                  </p>
                  <p className="num mt-1 break-words text-4xl font-semibold leading-none min-[420px]:text-[2.6rem] sm:text-5xl">
                    {fmt(anyGrossUnknown ? data.totals.netCents : data.totals.grossCents)}
                  </p>
                  {anyGrossUnknown ? (
                    <p className="mt-2 text-sm font-semibold opacity-90">
                      caixinha sem bruto informado aparece só pelo líquido
                    </p>
                  ) : (
                    <p className="mt-2 text-sm font-semibold opacity-90">
                      líquido estimado {fmt(data.totals.netCents)}
                      {data.totals.diffCents !== 0 && <> · diferença de {fmt(data.totals.diffCents)} (impostos ao resgatar)</>}
                    </p>
                  )}
                  <p className="mt-1 text-xs font-semibold opacity-80">
                    {anyGrossUnknown
                      ? <>informado: {fmt(data.totalsInformed.netCents)} líquido</>
                      : <>informado: {fmt(data.totalsInformed.grossCents)} bruto · {fmt(data.totalsInformed.netCents)} líquido</>}
                  </p>
                </div>
                <div className="grid w-full grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:ml-auto lg:w-auto">
                  <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.07] px-4 py-3.5 backdrop-blur-sm">
                    <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide opacity-80">
                      <Wallet size={13} /> Saldo acumulado do painel
                    </p>
                    <p className="num mt-0.5 break-words text-xl font-semibold sm:text-2xl">{fmt(data.panelBalanceCents)}</p>
                    <p className="text-[11px] font-semibold opacity-80">todos os meses, só realizados</p>
                  </div>
                </div>
              </div>
              <p className="mt-2 text-xs font-semibold opacity-80">
                Rendimento diário estimado pelo CDI de {fmtRate(data.cdi.dailyRatePercent, 4)} ao dia
                {" "}(≈ {fmtRate(data.cdi.annualRatePercent, 2)} ao ano
                {data.cdi.fallback
                  ? ", taxa reserva — Banco Central indisponível no momento"
                  : data.cdi.sourceDate
                    ? `, Banco Central em ${dateKeyLabel(data.cdi.sourceDate)}`
                    : ", Banco Central"}
                ), só dias úteis, sem feriados; o líquido desconta um IR estimado de 22,5% sobre o rendimento novo.
                Confira no app e edite os valores de vez em quando para recalibrar a estimativa.
              </p>
            </div>
          </div>

          {data.caixinhas.length > 0 && (
            <section aria-label="Projeção das caixinhas" className="card mt-4 min-w-0 p-4 sm:p-5">
              <h3 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
                <TrendingUp size={17} className="text-[var(--brand)]" /> Projeção só com rendimento
              </h3>
              <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
                Sem aportes novos, mantendo o CDI de hoje e o percentual de cada caixinha.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-3 sm:gap-3">
                {([
                  ["Em 6 meses", data.projectionTotals.months6Cents],
                  ["Em 12 meses", data.projectionTotals.months12Cents],
                  ["Em 24 meses", data.projectionTotals.months24Cents],
                ] as const).map(([label, cents]) => (
                  <div key={label} className="min-w-0 rounded-2xl bg-[var(--surface-alt)] px-3 py-3 text-center">
                    <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">{label}</p>
                    <p className="num mt-1 break-words text-base font-semibold sm:text-xl">{fmt(cents)}</p>
                    <p className="num text-[11px] font-semibold text-[var(--income)]">
                      +{fmt(cents - data.projectionTotals.baseCents)}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {data.realYieldTotals && (
            <section aria-label="Rendimento real das caixinhas" className="card mt-4 min-w-0 p-4 sm:p-5">
              <h3 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
                <TrendingUp size={17} className="text-[var(--brand)]" /> Rendimento real (acima da inflação)
              </h3>
              <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
                IPCA acumulado de 12 meses: <span className="num font-bold text-[var(--text)]">{fmtRate(data.ipca.rate12mPercent, 2)}</span>
                {data.ipca.fallback
                  ? " (taxa reserva — Banco Central indisponível no momento)"
                  : data.ipca.sourceMonth
                    ? ` (Banco Central, até ${monthLabel(data.ipca.sourceMonth).toLowerCase()})`
                    : " (Banco Central)"}
                . Estimativa em 12 meses sobre o líquido atual das caixinhas com % do CDI,
                já descontando um IR estimado de 22,5% sobre o rendimento.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-3 sm:gap-3">
                <div className="min-w-0 rounded-2xl bg-[var(--surface-alt)] px-3 py-3 text-center">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">Rende líquido</p>
                  <p className="num mt-1 break-words text-base font-semibold sm:text-xl">
                    {fmtRate(data.realYieldTotals.nominalNetPercent, 2)} a.a.
                  </p>
                  <p className="num text-[11px] font-semibold text-[var(--income)]">
                    +{fmt(data.realYieldTotals.nominalGain12Cents)} em 12 meses
                  </p>
                </div>
                <div className="min-w-0 rounded-2xl bg-[var(--surface-alt)] px-3 py-3 text-center">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">Inflação corrói</p>
                  <p className="num mt-1 break-words text-base font-semibold sm:text-xl">
                    {fmtRate(data.ipca.rate12mPercent, 2)} a.a.
                  </p>
                  <p className="num text-[11px] font-semibold text-[var(--expense)]">
                    −{fmt(data.realYieldTotals.inflationErosion12Cents)} em 12 meses
                  </p>
                </div>
                <div className="min-w-0 rounded-2xl bg-[var(--brand-soft)] px-3 py-3 text-center">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">Ganho real</p>
                  <p className={`num mt-1 break-words text-base font-semibold sm:text-xl ${data.realYieldTotals.realPercent < 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
                    {data.realYieldTotals.realPercent >= 0 ? "+" : ""}{fmtRate(data.realYieldTotals.realPercent, 2)} a.a.
                  </p>
                  <p className="num text-[11px] font-semibold">
                    {data.realYieldTotals.realGain12Cents >= 0 ? "+" : ""}{fmt(data.realYieldTotals.realGain12Cents)} em 12 meses
                  </p>
                </div>
              </div>
              <p className="mt-2 text-[11px] font-semibold text-[var(--dim)]">
                {data.realYieldTotals.realPercent >= 0
                  ? "Suas caixinhas estão ganhando da inflação: o dinheiro guardado compra mais daqui a um ano."
                  : "No ritmo atual, a inflação está ganhando das caixinhas: o dinheiro guardado perde poder de compra."}
              </p>
            </section>
          )}

          {data.caixinhas.length === 0 ? (
            <div className="card mt-6 border-dashed p-8 text-center">
              <PiggyBank size={32} className="mx-auto text-[var(--brand)]" />
              <p className="mt-3 font-bold">Nenhuma caixinha ainda.</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-[var(--dim)]">
                {readOnly
                  ? "Quando o dono do painel cadastrar as caixinhas, elas aparecem aqui."
                  : "Adicione suas caixinhas do Nubank com o valor líquido (o bruto é opcional, se o app mostrar). Depois, lançamentos de Investimentos vinculados a uma caixinha ajustam o saldo dela sozinhos: aporte soma, resgate subtrai."}
              </p>
              <button type="button" onClick={openAdd}
                className="mt-4 inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-extrabold text-[var(--on-accent)]">
                <Plus size={16} /> {readOnly ? "Entrar para adicionar" : "Adicionar a primeira"}
              </button>
            </div>
          ) : (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data.caixinhas.map((c) => (
                <article key={c.id} className="card flex min-w-0 flex-col p-4 sm:p-5">
                  <div className="flex items-start gap-2">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[var(--brand-soft)] text-[var(--brand)]">
                      <PiggyBank size={20} />
                    </span>
                    <div className="min-w-0">
                      <h3 className="truncate font-black tracking-tight" title={c.name}>{c.name}</h3>
                      <p className="text-xs font-semibold text-[var(--dim)]">
                        {c.kind}{c.cdiPercent !== null ? ` · ${fmtPercent(c.cdiPercent)}` : ""}
                      </p>
                    </div>
                    <div className="ml-auto flex shrink-0 gap-1">
                      <button type="button" onClick={() => openEdit(c)} aria-label={`Editar caixinha ${c.name}`}
                        className="grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] hover:border-[var(--brand)] lg:h-10 lg:w-10">
                        <Pencil size={15} />
                      </button>
                      <button type="button" onClick={() => openDelete(c)} aria-label={`Excluir caixinha ${c.name}`}
                        className="grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] hover:border-[var(--expense)] hover:text-[var(--expense)] lg:h-10 lg:w-10">
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                  <p className="num mt-4 break-words text-[1.7rem] font-semibold leading-tight sm:text-3xl">
                    {fmt(c.grossKnown ? c.estimatedGrossCents : c.estimatedNetCents)}
                  </p>
                  <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
                    {c.grossKnown ? "valor bruto estimado hoje" : "valor líquido estimado hoje"}
                  </p>
                  <dl className="mt-4 space-y-1.5 border-t border-[var(--border)] pt-3 text-sm">
                    {c.grossKnown && (
                      <>
                        <div className="flex items-baseline justify-between gap-2">
                          <dt className="font-semibold text-[var(--dim)]">Líquido estimado</dt>
                          <dd className="num shrink-0 text-right font-bold">{fmt(c.estimatedNetCents)}</dd>
                        </div>
                        <div className="flex items-baseline justify-between gap-2">
                          <dt className="font-semibold text-[var(--dim)]">Diferença</dt>
                          <dd className="num shrink-0 text-right font-semibold">{fmt(c.estimatedGrossCents - c.estimatedNetCents)}</dd>
                        </div>
                      </>
                    )}
                    {c.estimatedDailyGainCents > 0 && (
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="font-semibold text-[var(--dim)]">Rendimento</dt>
                        <dd className="num shrink-0 text-right font-semibold text-[var(--income)]">
                          ≈ +{fmt(c.estimatedDailyGainCents)}/dia útil
                        </dd>
                      </div>
                    )}
                    {c.realYield && (
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="font-semibold text-[var(--dim)]">Rendimento real</dt>
                        <dd className={`num text-right font-semibold ${c.realYield.realPercent < 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
                          {c.realYield.realPercent >= 0 ? "+" : ""}{fmtRate(c.realYield.realPercent, 2)} a.a.
                          <span className="block text-[11px] font-semibold text-[var(--dim)]">
                            líquido {fmtRate(c.realYield.nominalNetPercent, 2)} − IPCA {fmtRate(data.ipca.rate12mPercent, 2)} ·{" "}
                            {c.realYield.realGain12Cents >= 0 ? "+" : ""}{fmt(c.realYield.realGain12Cents)} em 12 meses
                          </span>
                        </dd>
                      </div>
                    )}
                    <div className="flex items-baseline justify-between gap-2">
                      <dt className="font-semibold text-[var(--dim)]">
                        Informado em {dateKeyLabel(c.baseDate)}
                      </dt>
                      <dd className="num text-right font-semibold">
                        {c.grossKnown ? fmt(c.grossCents) : fmt(c.netCents)}
                        <span className="block text-[11px] font-semibold text-[var(--dim)]">
                          {c.grossKnown ? `líquido ${fmt(c.netCents)}` : "só líquido informado"}
                          {c.businessDaysElapsed > 0
                            ? ` · ${c.businessDaysElapsed} ${c.businessDaysElapsed === 1 ? "dia útil" : "dias úteis"} de rendimento estimado`
                            : " · sem dias úteis desde então"}
                        </span>
                      </dd>
                    </div>
                    {c.maturityDate && (
                      <div className="flex items-baseline justify-between gap-2">
                        <dt className="font-semibold text-[var(--dim)]">Vencimento</dt>
                        <dd className="text-right font-bold">
                          <span className="num">{maturityLabel(c.maturityDate).main}</span>
                          {maturityLabel(c.maturityDate).detail && (
                            <span className="block text-[11px] font-semibold text-[var(--dim)]">
                              {maturityLabel(c.maturityDate).detail}
                            </span>
                          )}
                        </dd>
                      </div>
                    )}
                  </dl>
                  {c.goalCents !== null && c.goalCents > 0 && (
                    <CaixinhaGoalProgress grossCents={c.estimatedGrossCents} goalCents={c.goalCents} />
                  )}
                  {c.goalPlan && c.goalCents !== null && c.estimatedGrossCents < c.goalCents && (
                    <div className="mt-3 rounded-2xl bg-[var(--surface-alt)] px-3.5 py-3 text-sm">
                      <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
                        Plano para bater a meta
                      </p>
                      <ul className="mt-1.5 space-y-1 font-semibold">
                        <li>Em 12 meses: guardar <span className="num font-extrabold">{fmt(c.goalPlan.monthlyAporte12Cents)}/mês</span></li>
                        <li>Em 24 meses: guardar <span className="num font-extrabold">{fmt(c.goalPlan.monthlyAporte24Cents)}/mês</span></li>
                        <li>Em 36 meses: guardar <span className="num font-extrabold">{fmt(c.goalPlan.monthlyAporte36Cents)}/mês</span></li>
                      </ul>
                      <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
                        Já contando o rendimento do CDI sobre o saldo e os aportes.
                        {c.goalPlan.paceMonthlyCents !== null && c.goalPlan.estimatedGoalDate
                          ? ` No seu ritmo atual de aportes (${fmt(c.goalPlan.paceMonthlyCents)}/mês nos últimos 6 meses), a meta chega por volta de ${monthLabel(c.goalPlan.estimatedGoalDate.slice(0, 7)).toLowerCase()}.`
                          : " Lance aportes vinculados a esta caixinha para ver a data estimada no seu ritmo."}
                      </p>
                    </div>
                  )}
                  <p className="mt-3 text-xs font-semibold text-[var(--dim)]">
                    Só rendendo: <span className="num font-bold text-[var(--text)]">{fmt(c.projection.months12Cents)}</span> em
                    12 meses · <span className="num font-bold text-[var(--text)]">{fmt(c.projection.months24Cents)}</span> em 24 meses.
                  </p>
                  <p className="mt-3 text-[11px] font-semibold text-[var(--dim)]">{updatedLabel(c.updatedAt)}</p>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {formOpen && (
        <CaixinhaForm editing={editing} onClose={() => setFormOpen(false)}
          onSaved={(msg) => { setFormOpen(false); invalidate(); showNotice(msg); }} />
      )}
      {deleting && (
        <CaixinhaDeleteConfirm caixinha={deleting} onClose={() => setDeleting(null)}
          onDone={(msg) => { setDeleting(null); invalidate(); showNotice(msg); }} />
      )}
    </section>
  );
}

function CaixinhaForm({ editing, onClose, onSaved }: {
  editing: CaixinhaOut | null; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const { token } = useAuth();
  const [name, setName] = useState(editing?.name ?? "");
  const [kind, setKind] = useState<CaixinhaKind>(editing?.kind ?? "Caixinha Turbo");
  const [cdi, setCdi] = useState(
    editing?.cdiPercent !== null && editing?.cdiPercent !== undefined
      ? String(editing.cdiPercent).replace(".", ",")
      : editing ? "" : "115",
  );
  // Bruto opcional: caixinha só com líquido abre o campo vazio.
  const [gross, setGross] = useState(
    editing && editing.grossKnown ? centsToInput(editing.grossCents) : "");
  const [net, setNet] = useState(editing ? centsToInput(editing.netCents) : "");
  const [goal, setGoal] = useState(
    editing?.goalCents !== null && editing?.goalCents !== undefined
      ? centsToInput(editing.goalCents) : "",
  );
  const [maturity, setMaturity] = useState(
    editing?.maturityDate
      ? editing.maturityDate.length === 7
        ? `${editing.maturityDate}-01` // registro antigo só com mês
        : editing.maturityDate
      : "",
  );
  const [error, setError] = useState("");

  const grossFilled = gross.trim() !== "";
  const grossCents = grossFilled ? parseMoneyAllowZero(gross) : null;
  const netCents = parseMoneyAllowZero(net);
  const isGoalKind = kind === "Caixinha de objetivo/meta";
  const goalCents = goal.trim() ? parseMoneyAllowZero(goal) : null;

  const save = useMutation({
    mutationFn: async () => {
      const cdiPercent = parsePercent(cdi);
      if (cdiPercent === undefined) throw new Error("Percentual do CDI inválido, por exemplo 115 ou 103,5.");
      if (grossFilled && grossCents === null) {
        throw new Error("Valor bruto inválido, por exemplo 4.012,56 — ou deixe o campo vazio.");
      }
      if (netCents === null) throw new Error("Informe o valor líquido, por exemplo 4.001,18.");
      if (grossCents !== null && netCents > grossCents) {
        throw new Error("O valor líquido não pode ser maior que o bruto. Se o app só mostra o líquido, apague o bruto e salve só com o líquido.");
      }
      if (maturity && maturity < todayKey()
        && maturity !== (editing?.maturityDate ?? "")) {
        throw new Error("A data de vencimento já passou. Confira a data ou deixe o campo vazio.");
      }
      if (isGoalKind && goal.trim() && (goalCents === null || goalCents <= 0)) {
        throw new Error("Informe um valor de objetivo maior que zero, por exemplo 50.000,00.");
      }
      const payload = {
        name: name.trim(), kind, cdiPercent, grossCents, netCents,
        // O objetivo só vale para a caixinha de objetivo/meta; nos outros
        // tipos o campo nem aparece e o valor vai limpo.
        goalCents: isGoalKind ? goalCents : null,
        // Vencimento antigo só com mês (AAAA-MM) não vira dia 1º
        // se a pessoa não tocou no campo.
        maturityDate: editing?.maturityDate?.length === 7
          && maturity === `${editing.maturityDate}-01`
          ? editing.maturityDate
          : maturity || null,
      };
      if (editing) {
        await api.updateCaixinha({ token, id: editing.id, ...payload });
        return "Caixinha atualizada.";
      }
      await api.addCaixinha({ token, ...payload });
      return "Caixinha adicionada.";
    },
    onSuccess: (msg) => onSaved(msg),
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar. Tente de novo."),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError("Dê um nome à caixinha."); return; }
    setError("");
    save.mutate();
  };

  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";

  return (
    <Modal title={editing ? "Editar caixinha" : "Nova caixinha"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <label className={labelCls}>
          Nome
          <input {...FIELDS.addCaixinha.name} aria-label="Nome da caixinha" value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Caixinha Turbo, Reserva, Viagem…" className={inputCls} />
        </label>
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
          <label className={labelCls}>
            Tipo
            <Dropdown ariaLabel="Tipo de caixinha" value={kind}
              onChange={(v) => {
                const next = v as CaixinhaKind;
                const prevSuggested = CAIXINHA_KINDS
                  .find((k) => k.kind === kind)?.suggestedCdi;
                const suggested = CAIXINHA_KINDS
                  .find((k) => k.kind === next)?.suggestedCdi;
                setKind(next);
                // Trocar o tipo atualiza o % do CDI para o sugerido
                // do novo tipo — a menos que a pessoa tenha digitado
                // um valor próprio (diferente do sugerido anterior).
                const current = cdi.trim().replace(",", ".");
                const isSuggested = !current
                  || (prevSuggested !== null && prevSuggested !== undefined
                    && Number(current) === prevSuggested);
                if (isSuggested) {
                  setCdi(suggested === null || suggested === undefined
                    ? "" : String(suggested));
                }
              }}
              className={inputCls}
              options={CAIXINHA_KINDS.map((k) => ({ value: k.kind, label: k.kind }))} />
          </label>
          <label className={labelCls}>
            % do CDI
            <input aria-label="Percentual do CDI" value={cdi} inputMode="decimal"
              onChange={(e) => setCdi(e.target.value)}
              placeholder="Ex.: 115" className={`${inputCls} num`} />
          </label>
        </div>
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
          <label className={labelCls}>
            Valor líquido (R$)
            <input aria-label="Valor líquido" value={net} inputMode="decimal"
              onChange={(e) => setNet(e.target.value)}
              placeholder="Ex.: 4.001,18" className={`${inputCls} num`} />
          </label>
          <label className={labelCls}>
            Valor bruto (R$) — opcional
            <input aria-label="Valor bruto (opcional)" value={gross} inputMode="decimal"
              onChange={(e) => setGross(e.target.value)}
              placeholder="Deixe vazio se não souber" className={`${inputCls} num`} />
          </label>
        </div>
        <p className="-mt-2 text-xs font-semibold text-[var(--dim)]">
          Informe o líquido como está hoje no app: ele vira a base da
          estimativa de rendimento diário pelo CDI. Se o app não mostra
          o bruto, deixe o campo vazio — a caixinha aparece só pelo líquido.
        </p>
        {grossCents !== null && netCents !== null ? (
          <p className="rounded-xl bg-[var(--surface-alt)] px-3.5 py-2.5 text-sm font-semibold" aria-live="polite">
            Diferença bruto − líquido: <span className="num font-extrabold">{fmt(grossCents - netCents)}</span>
            {netCents > grossCents && " — o líquido não pode ser maior que o bruto; corrija ou apague o bruto para salvar só com o líquido."}
          </p>
        ) : !grossFilled && netCents !== null && (
          <p className="rounded-xl bg-[var(--surface-alt)] px-3.5 py-2.5 text-sm font-semibold" aria-live="polite">
            Só líquido: a caixinha vai mostrar <span className="num font-extrabold">{fmt(netCents)}</span> e
            render sobre esse valor, já descontando o IR estimado do ganho novo.
          </p>
        )}
        {isGoalKind && (
          <div>
            <label className={labelCls}>
              Valor do objetivo/meta (R$)
              <input aria-label="Valor do objetivo/meta" value={goal} inputMode="decimal"
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Ex.: 50.000,00" className={`${inputCls} num`} />
            </label>
            {(grossCents ?? netCents) !== null && goalCents !== null && goalCents > 0 && (
              <p className="mt-2 rounded-xl bg-[var(--surface-alt)] px-3.5 py-2.5 text-sm font-semibold" aria-live="polite">
                Você já tem <span className="num font-extrabold">{fmtGoalPercent(grossCents ?? netCents ?? 0, goalCents)}</span> do objetivo
                {goalCents > (grossCents ?? netCents ?? 0)
                  ? <> · faltam <span className="num font-extrabold">{fmt(goalCents - (grossCents ?? netCents ?? 0))}</span></>
                  : " · meta atingida"}
              </p>
            )}
          </div>
        )}
        <div>
          <label className={labelCls}>
            Data de vencimento (opcional)
            <input type="date" aria-label="Data de vencimento" value={maturity}
              min={editing?.maturityDate && editing.maturityDate < todayKey()
                ? editing.maturityDate : todayKey()}
              onChange={(e) => setMaturity(e.target.value)} className={inputCls} />
          </label>
          <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
            Nem toda caixinha tem vencimento — deixe vazio se não tiver.
            No RDB Planejado, coloque o dia exato.
          </p>
        </div>
        {error && <p role="alert" className="rounded-xl bg-[var(--surface-alt)] px-3.5 py-2.5 text-sm font-semibold text-[var(--expense)]">{error}</p>}
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose}
            className="min-h-11 flex-1 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold lg:min-h-0">
            Cancelar
          </button>
          <button type="submit" disabled={save.isPending}
            className="min-h-11 flex-1 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-extrabold text-[var(--on-accent)] disabled:opacity-50 lg:min-h-0">
            {save.isPending ? "Salvando…" : editing ? "Salvar alterações" : "Adicionar caixinha"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CaixinhaDeleteConfirm({ caixinha, onClose, onDone }: {
  caixinha: CaixinhaOut; onClose: () => void; onDone: (msg: string) => void;
}) {
  const { token } = useAuth();
  const [error, setError] = useState("");
  const remove = useMutation({
    mutationFn: () => api.deleteCaixinha({ token, id: caixinha.id }),
    onSuccess: () => onDone("Caixinha excluída."),
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível excluir. Tente de novo."),
  });
  return (
    <Modal title="Excluir caixinha" onClose={onClose}>
      <p className="text-sm">
        Excluir <strong>{caixinha.name}</strong> ({caixinha.grossKnown
          ? `${fmt(caixinha.grossCents)} bruto`
          : `${fmt(caixinha.netCents)} líquido`}) do painel?
        Isso não mexe no dinheiro no banco, só remove o registro daqui.
      </p>
      {error && <p role="alert" className="mt-3 rounded-xl bg-[var(--surface-alt)] px-3.5 py-2.5 text-sm font-semibold text-[var(--expense)]">{error}</p>}
      <div className="mt-5 flex gap-2">
        <button type="button" onClick={onClose}
          className="min-h-11 flex-1 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold lg:min-h-0">
          Cancelar
        </button>
        <button type="button" disabled={remove.isPending} onClick={() => remove.mutate()}
          className="min-h-11 flex-1 rounded-full bg-[var(--expense)] px-4 py-2.5 text-sm font-extrabold text-[var(--on-expense)] disabled:opacity-50 lg:min-h-0">
          {remove.isPending ? "Excluindo…" : "Excluir"}
        </button>
      </div>
    </Modal>
  );
}

/* ---------------- Backup automático no OneDrive ----------------
   Só o administrador vê e usa. O arquivo semanal vai criptografado
   para a pasta do aplicativo no OneDrive (Apps > Painel Financeiro >
   backups), guardando os 12 mais recentes. A senha de backup é a que
   abre os arquivos na restauração: se esquecer, os backups antigos
   ficam ilegíveis. */
