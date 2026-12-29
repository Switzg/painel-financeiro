/* Organização avançada (fase 4 das 45 melhorias): lixeira, modelos,
   regras, comprovantes privados, lembretes, família/casal, grupos
   com acerto, objetivos a dois, histórico, assistente, passkey,
   status, novidades, ajuda e exportação premium. Sob demanda. */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell, Bot, Check, Download, FileText, Fingerprint, Heart,
  HelpCircle, History, Layers, Lock, Newspaper, Paperclip, Plus,
  RotateCcw, Search, Sparkles, Target, Trash2, Users, Wand2, X,
} from "lucide-react";
import { api, type PaymentMethod, type Phase4ExportOut } from "../api";
import { parseMoneyToCents } from "../importers";
import {
  Dropdown, Modal, PanelSkeleton, dateLabel, downloadBlob, fmt,
  monthLabel, normalizeSearch, usePrivacy,
} from "../App";

const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold text-[var(--text)] outline-none focus:border-[var(--brand)]";
const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
const btnPrimary = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60 max-sm:grow";
const btnGhost = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold text-[var(--text)] hover:border-[var(--brand)] disabled:opacity-60 max-sm:grow";
const btnSmall = "inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-extrabold hover:border-[var(--brand)] disabled:opacity-60 lg:min-h-9 lg:min-w-0";
const cardCls = "rounded-2xl border border-[var(--border)] p-4";
const PAYMENTS = ["Pix", "Transferência bancária", "Cartão de Crédito",
  "Cartão de Débito", "Dinheiro", "Cartão Corp (VR)", "Boleto", "Outro"];

type Tab = "inicio" | "lixeira" | "modelos" | "comprovantes" | "familia"
  | "grupos" | "objetivos" | "historico" | "mais";
const TABS: { id: Tab; label: string; Icon: typeof Bell }[] = [
  { id: "inicio", label: "Assistente e lembretes", Icon: Bot },
  { id: "lixeira", label: "Lixeira", Icon: Trash2 },
  { id: "modelos", label: "Modelos e regras", Icon: Layers },
  { id: "comprovantes", label: "Comprovantes", Icon: Paperclip },
  { id: "familia", label: "Família e casal", Icon: Heart },
  { id: "grupos", label: "Grupos e acerto", Icon: Users },
  { id: "objetivos", label: "Objetivos a dois", Icon: Target },
  { id: "historico", label: "Histórico", Icon: History },
  { id: "mais", label: "Ajuda, status e exportar", Icon: HelpCircle },
];

function Section({ title, hint, children }: {
  title: string; hint?: string; children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="text-base font-black tracking-tight">{title}</h3>
        {hint && <p className="mt-1 text-sm font-semibold text-[var(--dim)]">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const moneyCell = (cents: number) => (cents / 100).toFixed(2);

function buildPremiumExcel(data: Phase4ExportOut): string {
  const period = data.period === "mes" ? monthLabel(data.month)
    : data.period === "ano" ? `Ano de ${data.year}` : "Todo o histórico";
  const row = (cells: (string | number)[], style = "") =>
    `<Row>${cells.map((c) => typeof c === "number"
      ? `<Cell${style}><Data ss:Type="Number">${c}</Data></Cell>`
      : `<Cell${style}><Data ss:Type="String">${esc(String(c))}</Data></Cell>`).join("")}</Row>`;
  const head = ' ss:StyleID="head"';
  const money = ' ss:StyleID="money"';
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
<Style ss:ID="head"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0E2A47" ss:Pattern="Solid"/></Style>
<Style ss:ID="title"><Font ss:Bold="1" ss:Size="16" ss:Color="#0E2A47"/></Style>
<Style ss:ID="money"><NumberFormat ss:Format="&quot;R$&quot; #,##0.00"/></Style>
</Styles>
<Worksheet ss:Name="Resumo"><Table>
${row([`Meryw — ${period}`], ' ss:StyleID="title"')}
${row([`Exportado por ${data.ownerName} em ${new Date(data.generatedAt).toLocaleString("pt-BR")}`])}
${row(["Entrou (pago)", Number(moneyCell(data.summary.incomeCents))], money)}
${row(["Saiu (pago)", Number(moneyCell(data.summary.expenseCents))], money)}
${row(["Resultado", Number(moneyCell(data.summary.netCents))], money)}
${row(["Lançamentos", data.summary.count])}
${row([])}
${row(["Despesas por categoria", "Total"], head)}
${data.categories.map((c) => row([c.name, Number(moneyCell(c.totalCents))], money)).join("\n")}
${row([])}
${row(["Mês", "Entrou", "Saiu", "Resultado"], head)}
${data.months.map((m) => row([monthLabel(m.month),
  Number(moneyCell(m.incomeCents)), Number(moneyCell(m.expenseCents)),
  Number(moneyCell(m.netCents))], money)).join("\n")}
</Table></Worksheet>
<Worksheet ss:Name="Lançamentos"><Table>
${row(["Data", "Tipo", "Categoria", "Descrição", "Valor", "Situação", "Forma", "Cartão", "Parcela"], head)}
${data.rows.map((r) => row([
  r.date.split("-").reverse().join("/"), r.type, r.categoryName,
  r.description, Number(moneyCell(r.amountCents)), r.status,
  r.paymentMethod ?? "", r.cardLabel ?? "",
  r.installmentCurrent && r.installmentTotal
    ? `${r.installmentCurrent}/${r.installmentTotal}` : "",
], money)).join("\n")}
</Table></Worksheet>
</Workbook>`;
}
function buildAnnualReport(data: Phase4ExportOut): string {
  const period = data.period === "mes" ? monthLabel(data.month)
    : data.period === "ano" ? `Ano de ${data.year}` : "Todo o histórico";
  const brl = (c: number) => (c / 100).toLocaleString("pt-BR",
    { style: "currency", currency: "BRL" });
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Meryw — ${esc(period)}</title>
<style>body{font-family:system-ui,sans-serif;color:#0e2a47;margin:40px}
h1{margin:0}.amber{color:#b97d0a}table{border-collapse:collapse;width:100%;margin:16px 0}
td,th{border-bottom:1px solid #dbe4ef;padding:8px;text-align:left}
.num{text-align:right}.cards{display:flex;gap:16px;flex-wrap:wrap}
.card{border:1px solid #dbe4ef;border-radius:16px;padding:16px;min-width:180px}
.big{font-size:24px;font-weight:900}@media print{button{display:none}}</style></head>
<body><p class="amber"><strong>MERYW</strong></p><h1>${esc(period)}</h1>
<p>Relatório de ${esc(data.ownerName)} · gerado em ${new Date(data.generatedAt).toLocaleString("pt-BR")}</p>
<div class="cards">
<div class="card">Entrou<div class="big">${brl(data.summary.incomeCents)}</div></div>
<div class="card">Saiu<div class="big">${brl(data.summary.expenseCents)}</div></div>
<div class="card">Resultado<div class="big">${brl(data.summary.netCents)}</div></div>
</div>
<h2>Mês a mês</h2><table><tr><th>Mês</th><th class="num">Entrou</th><th class="num">Saiu</th><th class="num">Resultado</th></tr>
${data.months.map((m) => `<tr><td>${esc(monthLabel(m.month))}</td><td class="num">${brl(m.incomeCents)}</td><td class="num">${brl(m.expenseCents)}</td><td class="num">${brl(m.netCents)}</td></tr>`).join("")}
</table>
<h2>Despesas por categoria</h2><table><tr><th>Categoria</th><th class="num">Total</th></tr>
${data.categories.map((c) => `<tr><td>${esc(c.name)}</td><td class="num">${brl(c.totalCents)}</td></tr>`).join("")}
</table>
<button onclick="window.print()">Imprimir / salvar PDF</button>
</body></html>`;
}

export function Phase4Dialog({ token, onClose, showNotice, onOpenPlans,
  onOpenAccount, onOpenTickets, initialTab = "inicio" }: {
  token: string; onClose: () => void;
  showNotice?: (msg: string) => void;
  onOpenPlans?: () => void; onOpenAccount?: () => void;
  onOpenTickets?: () => void; initialTab?: Tab;
}) {
  usePrivacy();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [error, setError] = useState("");
  const overview = useQuery({
    queryKey: ["phase4-overview"],
    queryFn: () => api.phase4Overview({ token }),
  });
  const status = useQuery({
    queryKey: ["public-status"],
    queryFn: () => api.publicStatus({}),
    staleTime: 30_000,
  });
  const caixinhas = useQuery({
    queryKey: ["caixinhas"],
    queryFn: () => api.listCaixinhas({ token }),
  });
  const data = overview.data;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["phase4-overview"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    void queryClient.invalidateQueries({ queryKey: ["caixinhas"] });
  };
  const act = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { setError(""); refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message
      : "Não foi possível concluir. Tente de novo."),
  });
  const busyRef = useRef(false);
  const run = (fn: () => Promise<unknown>, notice?: string,
    after?: () => void, allowLocked = false) => {
    if (busyRef.current || act.isPending) return;
    if (data?.locked && !allowLocked) {
      setError("Organização avançada não está liberada no seu plano. Você pode ver e apagar o que já existe; criar coisas novas precisa do recurso liberado.");
      return;
    }
    busyRef.current = true;
    act.mutate(async () => {
      try {
        const r = await fn();
        if (notice) showNotice?.(notice);
        after?.();
        return r;
      } finally {
        busyRef.current = false;
      }
    });
  };
  const money = (raw: string) => parseMoneyToCents(raw);

  // Assistente
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ answer: string;
    facts: { label: string; value: string }[] } | null>(null);
  const ask = useMutation({
    mutationFn: (q: string) => api.phase4Ask({ token, question: q }),
    onSuccess: (r) => { setAnswer(r); setError(""); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não consegui responder."),
  });

  // Lembrete
  const [remTitle, setRemTitle] = useState("");
  const [remDate, setRemDate] = useState("");
  const [remKind, setRemKind] = useState("geral");
  const [remRepeat, setRemRepeat] = useState("nenhum");

  // Modelo / regra
  const [tplName, setTplName] = useState("");
  const [tplType, setTplType] = useState<"receita" | "despesa">("despesa");
  const [tplAmount, setTplAmount] = useState("");
  const [tplCategory, setTplCategory] = useState("");
  const [tplDescription, setTplDescription] = useState("");
  const [tplPayment, setTplPayment] = useState("");
  const [applyAmount, setApplyAmount] = useState<Record<number, string>>({});
  const [applySource, setApplySource] = useState<Record<number, string>>({});
  const [rulePattern, setRulePattern] = useState("");
  const [ruleCategory, setRuleCategory] = useState("");

  // Comprovante
  const [attachSearch, setAttachSearch] = useState("");
  const [attachTx, setAttachTx] = useState("");
  const attachments = useMemo(() => {
    const needle = normalizeSearch(attachSearch.trim());
    return (data?.attachments ?? []).filter((a) => !needle
      || normalizeSearch(`${a.filename} ${a.txDescription ?? ""}`).includes(needle));
  }, [data, attachSearch]);

  // Família / grupos / objetivos
  const [familyName, setFamilyName] = useState("");
  const [familyKind, setFamilyKind] = useState("familia");
  const [invite, setInvite] = useState<Record<number, string>>({});
  const [inviteRole, setInviteRole] = useState<Record<number, string>>({});
  const [entryDesc, setEntryDesc] = useState<Record<number, string>>({});
  const [entryAmount, setEntryAmount] = useState<Record<number, string>>({});
  const [entryType, setEntryType] = useState<Record<number, string>>({});
  const [groupName, setGroupName] = useState("");
  const [groupMembers, setGroupMembers] = useState("");
  const [groupExpense, setGroupExpense] = useState<Record<number, string>>({});
  const [groupAmount, setGroupAmount] = useState<Record<number, string>>({});
  const [groupPayer, setGroupPayer] = useState<Record<number, string>>({});
  const [groupNewMember, setGroupNewMember] = useState<Record<number, string>>({});
  const [goalUser, setGoalUser] = useState("");
  const [goalTitle, setGoalTitle] = useState("");
  const [goalTarget, setGoalTarget] = useState("");
  const [goalDeadline, setGoalDeadline] = useState("");
  const [contrib, setContrib] = useState<Record<number, string>>({});

  // Ajuda / exportação
  const [helpSearch, setHelpSearch] = useState("");
  const [exportPeriod, setExportPeriod] = useState("ano");
  const helpTopics = useMemo(() => {
    const needle = normalizeSearch(helpSearch.trim());
    return (data?.help ?? []).filter((h) => !needle
      || normalizeSearch(`${h.title} ${h.body}`).includes(needle));
  }, [data, helpSearch]);

  const categoriesOf = (type: string) =>
    (data?.categories ?? []).filter((c) => c.type === type);
  const categoryOptions = (type: string) => categoriesOf(type)
    .map((c) => ({ value: String(c.id), label: c.name }));

  const uploadAttachment = async (file: File | null) => {
    if (!file) return;
    if (data?.locked) {
      setError("Organização avançada não está liberada no seu plano para enviar comprovantes.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError("Comprovante grande demais (máximo de 2 MB).");
      return;
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 8192) {
      bin += String.fromCharCode(...buf.subarray(i, i + 8192));
    }
    run(() => api.attachmentUpload({
      token, filename: file.name, base64: btoa(bin),
      transactionId: attachTx ? Number(attachTx) : null,
    }), "Comprovante guardado, só na sua conta.");
  };
  const downloadAttachment = (id: number) => {
    if (busyRef.current || act.isPending) return;
    busyRef.current = true;
    act.mutate(async () => {
      try {
      const r = await api.attachmentDownload({ token, id });
      const bin = atob(r.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(
        new Blob([bytes], { type: r.contentType }));
      const a = document.createElement("a");
      a.href = url; a.download = r.filename;
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      return r;
      } finally { busyRef.current = false; }
    });
  };
  const doExport = (kind: "excel" | "relatorio") => {
    if (data?.locked) {
      setError("A exportação premium faz parte da Organização avançada, que não está liberada no seu plano.");
      return;
    }
    if (busyRef.current || act.isPending) return;
    busyRef.current = true;
    act.mutate(async () => {
      try {
      const r = await api.phase4Export({
        token, period: exportPeriod,
        month: data?.today.slice(0, 7),
        year: Number(data?.today.slice(0, 4) ?? new Date().getFullYear()),
      });
      if (kind === "excel") {
        downloadBlob(buildPremiumExcel(r),
          `meryw-premium-${exportPeriod}.xls`, "application/vnd.ms-excel");
      } else {
        downloadBlob(buildAnnualReport(r),
          `meryw-relatorio-${exportPeriod}.html`, "text/html;charset=utf-8");
      }
      showNotice?.("Exportação premium gerada.");
      return r;
      } finally { busyRef.current = false; }
    });
  };

  return (
    <Modal title="Organização avançada" onClose={onClose}
      widthClass="sm:max-w-4xl">
      <div className="space-y-5">
        <nav aria-label="Seções da organização avançada"
          className="flex flex-wrap gap-2 pb-1 sm:flex-nowrap sm:overflow-x-auto">
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} type="button" onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-extrabold lg:min-h-10 ${
                tab === id
                  ? "bg-[var(--brand)] text-white"
                  : "border border-[var(--border)] hover:border-[var(--brand)]"}`}>
              <Icon size={15} aria-hidden /> {label}
            </button>
          ))}
        </nav>
        {error && (
          <p role="alert" className="sticky top-2 z-20 rounded-2xl bg-[var(--amber-soft)] p-3 text-sm font-bold shadow-lg">
            {error}
          </p>
        )}
        {overview.isPending && <PanelSkeleton label="Carregando" />}
        {overview.isError && (
          <div className={cardCls}>
            <p className="font-black">Não foi possível carregar agora.</p>
            <button type="button" className={`${btnGhost} mt-3`}
              onClick={() => void overview.refetch()}>
              <RotateCcw size={15} /> Tentar de novo
            </button>
          </div>
        )}
        {data?.locked && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--amber-soft)] p-4 text-center">
            <Lock size={22} className="mx-auto text-[var(--amber)]" aria-hidden />
            <p className="mt-2 text-sm font-black">
              Organização avançada não está liberada no seu plano
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm font-semibold text-[var(--dim)]">
              Você continua vendo o que já existe; criar coisas novas
              precisa do recurso liberado.
            </p>
            {onOpenPlans && (
              <button type="button" className={`${btnPrimary} mt-3`}
                onClick={onOpenPlans}>Ver planos</button>
            )}
          </div>
        )}

        {data && tab === "inicio" && (
          <div className="space-y-6">
            <Section title="Assistente de perguntas"
              hint="Responde só com os dados da sua conta, sem enviar nada para fora.">
              <form className="flex flex-col gap-2 sm:flex-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (data?.locked) { setError("O assistente faz parte da Organização avançada, que não está liberada no seu plano."); return; } if (question.trim() && !ask.isPending) ask.mutate(question.trim());
                }}>
                <label className="sr-only" htmlFor="phase4-q">Sua pergunta</label>
                <input id="phase4-q" className={`${inputCls} mt-0 flex-1`}
                  value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Quanto gastei com mercado este mês?" />
                <button type="submit" className={btnPrimary}
                  disabled={ask.isPending}>
                  <Sparkles size={16} /> Perguntar
                </button>
              </form>
              <div className="flex flex-wrap gap-2">
                {["Qual meu saldo?", "Quanto gastei este mês?",
                  "Quanto tenho nas caixinhas?", "Maior gasto do mês passado?",
                  "Quanto está pendente?"].map((q) => (
                  <button key={q} type="button" className={btnSmall}
                    disabled={ask.isPending} onClick={() => { if (data?.locked) { setError("O assistente faz parte da Organização avançada, que não está liberada no seu plano."); return; } setQuestion(q); if (!ask.isPending) ask.mutate(q); }}>
                    {q}
                  </button>
                ))}
              </div>
              {answer && (
                <div className={cardCls} aria-live="polite">
                  <p className="font-bold">{answer.answer}</p>
                  {answer.facts.length > 0 && (
                    <dl className="mt-3 grid gap-2 sm:grid-cols-3">
                      {answer.facts.map((f) => (
                        <div key={f.label} className="rounded-xl bg-[var(--surface-alt)] p-3">
                          <dt className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">{f.label}</dt>
                          <dd className="num mt-1 break-words font-black">{f.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              )}
            </Section>

            <Section title="Lembretes inteligentes"
              hint="Vencimentos próximos aparecem sozinhos; crie os seus para fatura, meta ou revisão semanal — sem spam.">
              {data.smartReminders.length > 0 && (
                <ul className="space-y-2">
                  {data.smartReminders.map((r) => (
                    <li key={r.id} className={`${cardCls} flex flex-wrap items-center justify-between gap-2`}>
                      <span>
                        <strong>{r.title}</strong>
                        <span className="block text-sm font-semibold text-[var(--dim)]">{r.detail}</span>
                      </span>
                      <span className="text-sm font-extrabold">
                        {dateLabel(r.dueDate)}
                        {r.daysLeft < 0 ? " · vencido"
                          : r.daysLeft === 0 ? " · hoje"
                          : ` · em ${r.daysLeft} dia(s)`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <form className="grid gap-3 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(() => api.reminderSave({
                    token, title: remTitle, dueDate: remDate,
                    kind: remKind, repeatKind: remRepeat,
                  }), "Lembrete criado.", () => setRemTitle(""));
                }}>
                <label className={labelCls}>Título
                  <input className={inputCls} value={remTitle} maxLength={120}
                    onChange={(e) => setRemTitle(e.target.value)}
                    placeholder="Revisar a fatura" required />
                </label>
                <label className={labelCls}>Data
                  <input className={inputCls} type="date" value={remDate}
                    onChange={(e) => setRemDate(e.target.value)} required />
                </label>
                <div>
                  <span className={labelCls}>Tipo</span>
                  <Dropdown ariaLabel="Tipo do lembrete" value={remKind}
                    onChange={setRemKind} className="mt-1 w-full"
                    options={[
                      { value: "geral", label: "Geral" },
                      { value: "fatura", label: "Fatura" },
                      { value: "meta", label: "Meta" },
                      { value: "revisao", label: "Revisão semanal" },
                      { value: "conta", label: "Conta" },
                    ]} />
                </div>
                <div>
                  <span className={labelCls}>Repetir</span>
                  <Dropdown ariaLabel="Repetição do lembrete" value={remRepeat}
                    onChange={setRemRepeat} className="mt-1 w-full"
                    options={[
                      { value: "nenhum", label: "Não repetir" },
                      { value: "semanal", label: "Toda semana" },
                      { value: "mensal", label: "Todo mês" },
                    ]} />
                </div>
                <button type="submit" className={btnPrimary}
                  disabled={act.isPending}>
                  <Bell size={16} /> Criar lembrete
                </button>
              </form>
              <ul className="space-y-2">
                {data.reminders.map((r) => (
                  <li key={r.id} className={`${cardCls} flex flex-wrap items-center justify-between gap-2 ${r.done ? "opacity-60" : ""}`}>
                    <span>
                      <strong className={r.done ? "line-through" : ""}>{r.title}</strong>
                      <span className="block text-sm font-semibold text-[var(--dim)]">
                        {dateLabel(r.dueDate)}
                        {r.repeatKind !== "nenhum" ? ` · repete ${r.repeatKind}` : ""}
                        {!r.done && r.daysLeft < 0 ? " · vencido" : ""}
                      </span>
                    </span>
                    <span className="flex gap-2">
                      {!r.done && (
                        <button type="button" disabled={act.isPending} className={btnSmall}
                          onClick={() => run(() => api.reminderComplete({ token, id: r.id }),
                            r.repeatKind !== "nenhum"
                              ? "Feito — próximo lembrete agendado." : "Lembrete concluído.", undefined, true)}>
                          <Check size={14} /> Feito
                        </button>
                      )}
                      <button type="button" disabled={act.isPending} className={btnSmall}
                        aria-label={`Excluir lembrete ${r.title}`}
                        onClick={() => run(() => api.reminderDelete({ token, id: r.id }), undefined, undefined, true)}>
                        <Trash2 size={14} />
                      </button>
                    </span>
                  </li>
                ))}
                {data.reminders.length === 0 && (
                  <p className="text-sm font-semibold text-[var(--dim)]">
                    Nenhum lembrete seu ainda.
                  </p>
                )}
              </ul>
            </Section>
          </div>
        )}

        {data && tab === "lixeira" && (
          <Section title="Lixeira (30 dias)"
            hint="Lançamento excluído fica aqui por 30 dias. Restaurar devolve valor, categoria e ajuste de caixinha.">
            {data.trash.length > 0 && (
              <button type="button" disabled={act.isPending} className={btnGhost}
                onClick={() => {
                  if (window.confirm("Esvaziar a lixeira? Isso apaga de vez, sem volta.")) {
                    run(() => api.trashDeleteForever({ token }),
                      "Lixeira esvaziada.", undefined, true);
                  }
                }}>
                <Trash2 size={15} /> Esvaziar lixeira
              </button>
            )}
            <ul className="space-y-2">
              {data.trash.map((item) => (
                <li key={item.id} className={`${cardCls} flex flex-wrap items-center justify-between gap-2`}>
                  <span>
                    <strong>{item.label}</strong>
                    <span className="block text-sm font-semibold text-[var(--dim)]">
                      {fmt(item.amountCents)} · excluído em{" "}
                      {new Date(item.deletedAt).toLocaleDateString("pt-BR")} ·
                      {" "}some em {item.daysLeft} dia(s)
                    </span>
                  </span>
                  <span className="flex gap-2">
                    <button type="button" disabled={act.isPending} className={btnSmall}
                      onClick={() => run(() => api.trashRestore({ token, id: item.id }),
                        "Lançamento restaurado.", undefined, true)}>
                      <RotateCcw size={14} /> Restaurar
                    </button>
                    <button type="button" disabled={act.isPending} className={btnSmall}
                      aria-label={`Excluir de vez ${item.label}`}
                      onClick={() => run(() => api.trashDeleteForever({ token, id: item.id }), undefined, undefined, true)}>
                      <X size={14} /> De vez
                    </button>
                  </span>
                </li>
              ))}
              {data.trash.length === 0 && (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Lixeira vazia. Nada excluído nos últimos 30 dias.
                </p>
              )}
            </ul>
          </Section>
        )}

        {data && tab === "modelos" && (
          <div className="space-y-6">
            <Section title="Modelos de lançamento"
              hint="Padrão salvo tipo “mercado no Pix”: um toque lança. Modelo no Pix continua perguntando a caixinha.">
              <form className="grid gap-3 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const categoryId = Number(tplCategory
                    || categoriesOf(tplType)[0]?.id || 0);
                  if (!categoryId) { setError("Escolha uma categoria."); return; }
                  run(() => api.templateSave({
                    token, name: tplName, type: tplType,
                    amountCents: tplAmount ? money(tplAmount) : null,
                    categoryId, description: tplDescription,
                    paymentMethod: (tplPayment || null) as PaymentMethod | null,
                    status: "pago",
                  }), "Modelo criado.", () => { setTplName(""); setTplAmount(""); setTplDescription(""); });
                }}>
                <label className={labelCls}>Nome do modelo
                  <input className={inputCls} value={tplName} maxLength={60}
                    onChange={(e) => setTplName(e.target.value)}
                    placeholder="Mercado no Pix" required />
                </label>
                <div>
                  <span className={labelCls}>Tipo</span>
                  <Dropdown ariaLabel="Tipo do modelo" value={tplType}
                    onChange={(v) => { setTplType(v as "receita" | "despesa"); setTplCategory(""); }}
                    className="mt-1 w-full"
                    options={[{ value: "despesa", label: "Despesa" },
                      { value: "receita", label: "Receita" }]} />
                </div>
                <label className={labelCls}>Valor fixo (opcional)
                  <input className={inputCls} value={tplAmount}
                    onChange={(e) => setTplAmount(e.target.value)}
                    placeholder="80,00" inputMode="decimal" />
                </label>
                <div>
                  <span className={labelCls}>Categoria</span>
                  <Dropdown ariaLabel="Categoria do modelo"
                    value={tplCategory || String(categoriesOf(tplType)[0]?.id ?? "")}
                    onChange={setTplCategory} className="mt-1 w-full"
                    options={categoryOptions(tplType)} />
                </div>
                <label className={labelCls}>Descrição
                  <input className={inputCls} value={tplDescription} maxLength={140}
                    onChange={(e) => setTplDescription(e.target.value)}
                    placeholder="Mercado" />
                </label>
                <div>
                  <span className={labelCls}>Forma de pagamento</span>
                  <Dropdown ariaLabel="Forma de pagamento do modelo"
                    value={tplPayment} onChange={setTplPayment}
                    className="mt-1 w-full"
                    options={[{ value: "", label: "Sem forma fixa" },
                      ...PAYMENTS.map((p) => ({ value: p, label: p }))]} />
                </div>
                <button type="submit" className={btnPrimary} disabled={act.isPending}>
                  <Plus size={16} /> Criar modelo
                </button>
              </form>
              <ul className="space-y-2">
                {data.templates.map((tpl) => (
                  <li key={tpl.id} className={cardCls}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>{tpl.name}</strong>
                        <span className="block text-sm font-semibold text-[var(--dim)]">
                          {tpl.categoryName}
                          {tpl.amountCents ? ` · ${fmt(tpl.amountCents)}` : " · valor na hora"}
                          {tpl.paymentMethod ? ` · ${tpl.paymentMethod}` : ""}
                        </span>
                      </span>
                      <button type="button" disabled={act.isPending} className={btnSmall}
                        aria-label={`Excluir modelo ${tpl.name}`}
                        onClick={() => run(() => api.templateDelete({ token, id: tpl.id }), undefined, undefined, true)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
                      {!tpl.amountCents && (
                        <label className={labelCls}>Valor
                          <input className={inputCls} inputMode="decimal"
                            placeholder="80,00"
                            value={applyAmount[tpl.id] ?? ""}
                            onChange={(e) => setApplyAmount({
                              ...applyAmount, [tpl.id]: e.target.value })} />
                        </label>
                      )}
                      {tpl.paymentMethod === "Pix" && (
                        <div>
                          <span className={labelCls}>{tpl.type === "receita" ? "Foi para alguma caixinha?" : "Saiu de alguma caixinha?"}</span>
                          <Dropdown ariaLabel="Caixinha do modelo"
                            value={applySource[tpl.id] ?? ""}
                            onChange={(v) => setApplySource({
                              ...applySource, [tpl.id]: v })}
                            className="mt-1 w-full"
                            options={[
                              { value: "", label: "Escolha uma resposta…" },
                              { value: "nao", label: "Não — conta comum" },
                              ...(caixinhas.data?.caixinhas ?? []).map((c) => ({
                                value: String(c.id),
                                label: `Sim — ${c.name}`,
                              })),
                            ]} />
                        </div>
                      )}
                      <button type="button" className={btnPrimary}
                        disabled={act.isPending}
                        onClick={() => {
                          const amount = tpl.amountCents
                            ?? money(applyAmount[tpl.id] ?? "");
                          if (!amount) { setError("Informe o valor do lançamento."); return; }
                          const source = applySource[tpl.id] ?? "";
                          if (tpl.paymentMethod === "Pix" && !source) {
                            setError("Responda se o dinheiro saiu de alguma caixinha.");
                            return;
                          }
                          run(() => api.templateApply({
                            token, id: tpl.id, amountCents: amount,
                            sourceAnswered: tpl.paymentMethod === "Pix",
                            sourceCaixinhaId: source && source !== "nao"
                              ? Number(source) : null,
                          }), "Lançamento criado pelo modelo.");
                        }}>
                        <Wand2 size={15} /> Lançar agora
                      </button>
                    </div>
                  </li>
                ))}
                {data.templates.length === 0 && (
                  <p className="text-sm font-semibold text-[var(--dim)]">
                    Nenhum modelo ainda.
                  </p>
                )}
              </ul>
            </Section>

            <Section title="Regras automáticas de categoria"
              hint="“toda compra com esse nome vai para Mercado” — vale ao lançar e ao importar.">
              <form className="grid gap-3 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const categoryId = Number(ruleCategory
                    || data.categories[0]?.id || 0);
                  if (!categoryId) { setError("Escolha uma categoria."); return; }
                  run(() => api.ruleSave({
                    token, pattern: rulePattern, categoryId,
                    priority: 0, active: true,
                  }), "Regra criada.", () => setRulePattern(""));
                }}>
                <label className={labelCls}>Quando a descrição tiver
                  <input className={inputCls} value={rulePattern} maxLength={80}
                    onChange={(e) => setRulePattern(e.target.value)}
                    placeholder="mercado" required />
                </label>
                <div>
                  <span className={labelCls}>Vai para a categoria</span>
                  <Dropdown ariaLabel="Categoria da regra"
                    value={ruleCategory || String(data.categories[0]?.id ?? "")}
                    onChange={setRuleCategory} className="mt-1 w-full"
                    options={data.categories.map((c) => ({
                      value: String(c.id),
                      label: `${c.name} (${c.type})`,
                    }))} />
                </div>
                <button type="submit" className={btnPrimary} disabled={act.isPending}>
                  <Plus size={16} /> Criar regra
                </button>
              </form>
              <ul className="space-y-2">
                {data.rules.map((rule) => (
                  <li key={rule.id} className={`${cardCls} flex flex-wrap items-center justify-between gap-2`}>
                    <span>
                      <strong>“{rule.pattern}” → {rule.categoryName}</strong>
                      <span className="block text-sm font-semibold text-[var(--dim)]">
                        {rule.type} · {rule.active ? "ativa" : "pausada"}
                      </span>
                    </span>
                    <span className="flex gap-2">
                      <button type="button" className={btnSmall}
                        disabled={act.isPending}
                        onClick={() => {
                          if (data?.locked) { setError("Organização avançada não está liberada no seu plano para aplicar regras."); return; }
                          if (busyRef.current || act.isPending) return;
                          busyRef.current = true;
                          act.mutate(async () => {
                          try {
                          const r = await api.ruleApplyExisting({ token, id: rule.id });
                          showNotice?.(r.updated
                            ? `${r.updated} lançamento(s) recategorizado(s).`
                            : "Nenhum lançamento antigo precisava mudar.");
                          return r;
                          } finally { busyRef.current = false; }
                        }); }}>
                        Aplicar aos antigos
                      </button>
                      <button type="button" disabled={act.isPending} className={btnSmall}
                        aria-label={`Excluir regra ${rule.pattern}`}
                        onClick={() => run(() => api.ruleDelete({ token, id: rule.id }), undefined, undefined, true)}>
                        <Trash2 size={14} />
                      </button>
                    </span>
                  </li>
                ))}
                {data.rules.length === 0 && (
                  <p className="text-sm font-semibold text-[var(--dim)]">
                    Nenhuma regra ainda.
                  </p>
                )}
              </ul>
            </Section>
          </div>
        )}

        {data && tab === "comprovantes" && (
          <Section title="Comprovantes privados"
            hint="Foto ou PDF de até 2 MB, guardado só na sua conta. Sem link público: só você baixa, depois de entrar.">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <span className={labelCls}>Vincular a um lançamento (opcional)</span>
                <Dropdown ariaLabel="Lançamento do comprovante"
                  value={attachTx} onChange={setAttachTx}
                  className="mt-1 w-full"
                  options={[{ value: "", label: "Sem vínculo" },
                    ...data.recentTx.map((t) => ({
                      value: String(t.id), label: t.label }))]} />
              </div>
              <label className={labelCls}>Enviar foto ou PDF
                <input className={inputCls} type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
                  onChange={(e) => void uploadAttachment(e.target.files?.[0] ?? null)} />
              </label>
            </div>
            <p className="text-sm font-semibold text-[var(--dim)]">
              {data.attachments.length} comprovante(s) ·{" "}
              {(data.attachmentBytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB de 50 MB
            </p>
            <label className={labelCls}>Buscar comprovante
              <span className="relative mt-1 block">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" aria-hidden />
                <input className={`${inputCls} mt-0 pl-9`} value={attachSearch} maxLength={160}
                  onChange={(e) => setAttachSearch(e.target.value)}
                  placeholder="nome do arquivo ou descrição" />
              </span>
            </label>
            <ul className="space-y-2">
              {attachments.map((a) => (
                <li key={a.id} className={`${cardCls} flex flex-wrap items-center justify-between gap-2`}>
                  <span className="min-w-0">
                    <strong className="break-words">{a.filename}</strong>
                    <span className="block text-sm font-semibold text-[var(--dim)]">
                      {a.contentType === "application/pdf" ? "PDF" : "Foto"} ·{" "}
                      {Math.max(1, Math.round(a.byteSize / 1024))} KB
                      {a.txDescription ? ` · ${a.txDescription}` : ""}
                      {a.txDate ? ` · ${dateLabel(a.txDate)}` : ""}
                    </span>
                  </span>
                  <span className="flex gap-2">
                    <button type="button" disabled={act.isPending} className={btnSmall}
                      onClick={() => downloadAttachment(a.id)}>
                      <Download size={14} /> Baixar
                    </button>
                    <button type="button" disabled={act.isPending} className={btnSmall}
                      aria-label={`Excluir comprovante ${a.filename}`}
                      onClick={() => run(() => api.attachmentDelete({ token, id: a.id }), undefined, undefined, true)}>
                      <Trash2 size={14} />
                    </button>
                  </span>
                </li>
              ))}
              {attachments.length === 0 && (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Nenhum comprovante encontrado.
                </p>
              )}
            </ul>
          </Section>
        )}

        {data && tab === "familia" && (
          <div className="space-y-6">
            <Section title="Família e casal"
              hint="Espaço compartilhado com papéis: leitor vê, editor lança, dono gerencia. Não mistura com o painel pessoal.">
              <form className="grid gap-3 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  run(() => api.familyCreate({
                    token, name: familyName, kind: familyKind,
                  }), "Espaço criado.", () => setFamilyName(""));
                }}>
                <label className={labelCls}>Nome do espaço
                  <input className={inputCls} value={familyName} maxLength={60}
                    onChange={(e) => setFamilyName(e.target.value)}
                    placeholder="Casa" required />
                </label>
                <div>
                  <span className={labelCls}>Tipo</span>
                  <Dropdown ariaLabel="Tipo do espaço" value={familyKind}
                    onChange={setFamilyKind} className="mt-1 w-full"
                    options={[{ value: "familia", label: "Família" },
                      { value: "casal", label: "Casal" }]} />
                </div>
                <button type="submit" className={btnPrimary} disabled={act.isPending}>
                  <Plus size={16} /> Criar espaço
                </button>
              </form>
            </Section>
            {data.family.map((space) => (
              <article key={space.id} className={`${cardCls} space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-black">
                    {space.name}
                    <span className="ml-2 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
                      {space.kind} · você é {space.myRole}
                    </span>
                  </h4>
                  {space.myStatus === "ativo" && (
                    <p className="num text-sm font-extrabold">
                      Saldo do espaço: {fmt(space.totals.balanceCents)}
                    </p>
                  )}
                </div>
                {space.myStatus === "pendente" ? (
                  <div className="flex flex-wrap gap-2">
                    <p className="w-full text-sm font-semibold">
                      Você foi convidado como {space.myRole}.
                    </p>
                    <button type="button" disabled={act.isPending} className={btnPrimary}
                      onClick={() => run(() => api.familyRespond({
                        token, spaceId: space.id, accept: true,
                      }), "Você entrou no espaço.", undefined, true)}>
                      Aceitar
                    </button>
                    <button type="button" disabled={act.isPending} className={btnGhost}
                      onClick={() => run(() => api.familyRespond({
                        token, spaceId: space.id, accept: false,
                      }), undefined, undefined, true)}>
                      Recusar
                    </button>
                  </div>
                ) : (
                  <>
                    <ul className="space-y-1.5 text-sm font-semibold">
                      {space.members.map((m) => (
                        <li key={m.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {m.name}{m.username ? ` (@${m.username})` : ""}
                            {" · "}{m.role}
                            {m.status === "pendente" ? " · aguardando" : ""}
                          </span>
                          {space.myRole === "dono" && !m.isMe && (
                            <span className="flex gap-2">
                              <button type="button" disabled={act.isPending} className={btnSmall}
                                onClick={() => run(() => api.familySetRole({
                                  token, spaceId: space.id, memberId: m.id,
                                  role: m.role === "editor" ? "leitor" : "editor",
                                }), undefined, undefined, true)}>
                                Virar {m.role === "editor" ? "leitor" : "editor"}
                              </button>
                              <button type="button" disabled={act.isPending} className={btnSmall}
                                onClick={() => run(() => api.familyRemoveMember({
                                  token, spaceId: space.id, memberId: m.id,
                                }), undefined, undefined, true)}>
                                Remover
                              </button>
                            </span>
                          )}
                          {m.isMe && space.myRole !== "dono" && (
                            <button type="button" disabled={act.isPending} className={btnSmall}
                              onClick={() => run(() => api.familyRemoveMember({
                                token, spaceId: space.id, memberId: m.id,
                              }), "Você saiu do espaço.", undefined, true)}>
                              Sair do espaço
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                    {space.myRole === "dono" && (
                      <form className="flex flex-col gap-2 sm:flex-row"
                        onSubmit={(e) => {
                          e.preventDefault();
                          run(() => api.familyInvite({
                            token, spaceId: space.id,
                            username: invite[space.id] ?? "",
                            role: inviteRole[space.id] ?? "leitor",
                          }), "Convite enviado.", () => setInvite((cur) => ({ ...cur, [space.id]: "" })));
                        }}>
                        <label className="sr-only" htmlFor={`invite-${space.id}`}>
                          @ da pessoa
                        </label>
                        <input id={`invite-${space.id}`}
                          className={`${inputCls} mt-0 flex-1`}
                          value={invite[space.id] ?? ""} maxLength={32}
                          onChange={(e) => setInvite({
                            ...invite, [space.id]: e.target.value })}
                          placeholder="@ da pessoa" required />
                        <Dropdown ariaLabel="Papel do convite"
                          value={inviteRole[space.id] ?? "leitor"}
                          onChange={(v) => setInviteRole({
                            ...inviteRole, [space.id]: v })}
                          options={[{ value: "leitor", label: "Leitor" },
                            { value: "editor", label: "Editor" }]} />
                        <button type="submit" disabled={act.isPending} className={btnGhost}>
                          Convidar
                        </button>
                      </form>
                    )}
                    {(space.myRole === "dono" || space.myRole === "editor") && (
                      <form className="grid gap-2 sm:grid-cols-4"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const amount = money(entryAmount[space.id] ?? "");
                          if (!amount) { setError("Informe o valor."); return; }
                          run(() => api.familyEntryCreate({
                            token, spaceId: space.id,
                            type: (entryType[space.id] ?? "despesa") as "receita" | "despesa",
                            amountCents: amount,
                            description: entryDesc[space.id] ?? "",
                          }), "Lançamento do espaço criado.", () => {
                            setEntryDesc((cur) => ({ ...cur, [space.id]: "" }));
                            setEntryAmount((cur) => ({ ...cur, [space.id]: "" }));
                          });
                        }}>
                        <Dropdown ariaLabel="Tipo do lançamento do espaço"
                          value={entryType[space.id] ?? "despesa"}
                          onChange={(v) => setEntryType({
                            ...entryType, [space.id]: v })}
                          options={[{ value: "despesa", label: "Despesa" },
                            { value: "receita", label: "Receita" }]} />
                        <input className={`${inputCls} mt-0`}
                          placeholder="Descrição" aria-label="Descrição"
                          value={entryDesc[space.id] ?? ""} maxLength={140}
                          onChange={(e) => setEntryDesc({
                            ...entryDesc, [space.id]: e.target.value })} />
                        <input className={`${inputCls} mt-0`}
                          placeholder="Valor" aria-label="Valor"
                          inputMode="decimal"
                          value={entryAmount[space.id] ?? ""}
                          onChange={(e) => setEntryAmount({
                            ...entryAmount, [space.id]: e.target.value })} />
                        <button type="submit" disabled={act.isPending} className={btnPrimary}>
                          Lançar no espaço
                        </button>
                      </form>
                    )}
                    <ul className="space-y-1.5 text-sm font-semibold">
                      {space.entries.map((entry) => (
                        <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {entry.type === "receita" ? "+" : "−"}{" "}
                            {fmt(entry.amountCents)} ·{" "}
                            {entry.description || "Sem descrição"}
                            <span className="block text-xs text-[var(--dim)]">
                              {entry.authorName} · {dateLabel(entry.date)}
                            </span>
                          </span>
                          {(space.myRole === "dono" || entry.isMine) && (
                            <button type="button" disabled={act.isPending} className={btnSmall}
                              aria-label="Excluir lançamento do espaço"
                              onClick={() => run(() => api.familyEntryDelete({
                                token, spaceId: space.id, entryId: entry.id,
                              }), undefined, undefined, true)}>
                              <Trash2 size={14} />
                            </button>
                          )}
                        </li>
                      ))}
                      {space.entries.length === 0 && (
                        <li className="text-[var(--dim)]">
                          Nenhum lançamento no espaço ainda.
                        </li>
                      )}
                    </ul>
                    {space.myRole === "dono" && (
                      <button type="button" disabled={act.isPending} className={btnGhost}
                        onClick={() => {
                          if (window.confirm("Excluir este espaço e os lançamentos dele?")) {
                            run(() => api.familyDelete({ token, spaceId: space.id }),
                              "Espaço excluído.", undefined, true);
                          }
                        }}>
                        Excluir espaço
                      </button>
                    )}
                  </>
                )}
              </article>
            ))}
            {data.family.length === 0 && (
              <p className="text-sm font-semibold text-[var(--dim)]">
                Nenhum espaço compartilhado ainda.
              </p>
            )}
          </div>
        )}

        {data && tab === "grupos" && (
          <div className="space-y-6">
            <Section title="Grupos de divisão com acerto"
              hint="Viagem, casa, churrasco: lance quem pagou e o Meryw calcula quem deve para quem.">
              <form className="grid gap-3 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const members = groupMembers.split(/[,\n]/)
                    .map((m) => m.trim()).filter(Boolean);
                  run(() => api.splitGroupCreate({
                    token, name: groupName, members,
                  }), "Grupo criado.", () => { setGroupName(""); setGroupMembers(""); });
                }}>
                <label className={labelCls}>Nome do grupo
                  <input className={inputCls} value={groupName} maxLength={60}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="Viagem para a praia" required />
                </label>
                <label className={labelCls}>Pessoas (nome ou @, separadas por vírgula)
                  <input className={inputCls} value={groupMembers} maxLength={1900}
                    onChange={(e) => setGroupMembers(e.target.value)}
                    placeholder="Ana, @bruno, Carla" required />
                </label>
                <button type="submit" className={btnPrimary} disabled={act.isPending}>
                  <Plus size={16} /> Criar grupo
                </button>
              </form>
            </Section>
            {data.groups.map((group) => (
              <article key={group.id} className={`${cardCls} space-y-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-black">{group.name}</h4>
                  <p className="num text-sm font-extrabold">
                    Total dividido: {fmt(group.totalCents)}
                  </p>
                </div>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {group.members.map((m) => (
                    <li key={m.id} className="rounded-xl bg-[var(--surface-alt)] p-3 text-sm font-bold">
                      {m.name}
                      <span className={`num block ${m.balanceCents > 0
                        ? "text-[var(--income)]"
                        : m.balanceCents < 0 ? "text-[var(--expense)]" : ""}`}>
                        {m.balanceCents > 0
                          ? `tem ${fmt(m.balanceCents)} a receber`
                          : m.balanceCents < 0
                            ? `deve ${fmt(-m.balanceCents)}`
                            : "tudo acertado"}
                      </span>
                    </li>
                  ))}
                </ul>
                {group.isOwner && (
                  <form className="flex flex-col gap-2 sm:flex-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const name = (groupNewMember[group.id] ?? "").trim();
                      if (!name) { setError("Informe o nome ou @ de quem entra no grupo."); return; }
                      run(() => api.splitGroupAddMember({
                        token, groupId: group.id, name,
                      }), "Pessoa adicionada ao grupo.", () =>
                        setGroupNewMember((cur) => ({ ...cur, [group.id]: "" })));
                    }}>
                    <label className="sr-only" htmlFor={`group-member-${group.id}`}>
                      Nome ou @ de quem entra no grupo
                    </label>
                    <input id={`group-member-${group.id}`}
                      className={`${inputCls} mt-0 flex-1`} maxLength={60}
                      value={groupNewMember[group.id] ?? ""}
                      onChange={(e) => setGroupNewMember({
                        ...groupNewMember, [group.id]: e.target.value })}
                      placeholder="Adicionar pessoa (nome ou @)" required />
                    <button type="submit" className={btnGhost} disabled={act.isPending}>
                      <Plus size={15} /> Adicionar pessoa
                    </button>
                  </form>
                )}
                {group.suggestions.length > 0 && (
                  <div>
                    <p className="text-sm font-black">Acerto sugerido</p>
                    <ul className="mt-2 space-y-2">
                      {group.suggestions.map((s, i) => (
                        <li key={i} className="flex flex-wrap items-center justify-between gap-2 text-sm font-semibold">
                          <span>
                            {s.fromName} paga {fmt(s.amountCents)} para {s.toName}
                          </span>
                          <button type="button" disabled={act.isPending} className={btnSmall}
                            onClick={() => run(() => api.splitGroupSettle({
                              token, groupId: group.id,
                              fromMemberId: s.fromMemberId,
                              toMemberId: s.toMemberId,
                              amountCents: s.amountCents,
                            }), "Acerto registrado.")}>
                            <Check size={14} /> Registrar acerto
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <form className="grid gap-2 sm:grid-cols-4"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const amount = money(groupAmount[group.id] ?? "");
                    if (!amount) { setError("Informe o valor da despesa."); return; }
                    run(() => api.splitGroupExpenseCreate({
                      token, groupId: group.id,
                      paidByMemberId: Number(groupPayer[group.id]
                        || group.members[0]?.id || 0),
                      description: groupExpense[group.id] ?? "",
                      amountCents: amount,
                    }), "Despesa dividida no grupo.", () => {
                      setGroupExpense((cur) => ({ ...cur, [group.id]: "" }));
                      setGroupAmount((cur) => ({ ...cur, [group.id]: "" }));
                    });
                  }}>
                  <Dropdown ariaLabel="Quem pagou"
                    value={groupPayer[group.id] || String(group.members[0]?.id ?? "")}
                    onChange={(v) => setGroupPayer({ ...groupPayer, [group.id]: v })}
                    options={group.members.map((m) => ({
                      value: String(m.id), label: `${m.name} pagou` }))} />
                  <input className={`${inputCls} mt-0`} placeholder="Despesa"
                    aria-label="Descrição da despesa" required
                    value={groupExpense[group.id] ?? ""} maxLength={140}
                    onChange={(e) => setGroupExpense({
                      ...groupExpense, [group.id]: e.target.value })} />
                  <input className={`${inputCls} mt-0`} placeholder="Valor"
                    aria-label="Valor da despesa" inputMode="decimal" required
                    value={groupAmount[group.id] ?? ""}
                    onChange={(e) => setGroupAmount({
                      ...groupAmount, [group.id]: e.target.value })} />
                  <button type="submit" disabled={act.isPending} className={btnPrimary}>
                    Dividir igualmente
                  </button>
                </form>
                <ul className="space-y-1.5 text-sm font-semibold">
                  {group.expenses.map((expense) => (
                    <li key={expense.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {expense.description} · {fmt(expense.amountCents)}
                        <span className="block text-xs text-[var(--dim)]">
                          {expense.paidByName} pagou · {dateLabel(expense.date)}
                        </span>
                      </span>
                      {group.isOwner && (
                        <button type="button" disabled={act.isPending} className={btnSmall}
                          aria-label={`Excluir despesa ${expense.description}`}
                          onClick={() => run(() => api.splitGroupDeleteExpense({
                            token, groupId: group.id, expenseId: expense.id,
                          }), undefined, undefined, true)}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {group.settlements.length > 0 && (
                  <p className="text-xs font-semibold text-[var(--dim)]">
                    Acertos registrados: {group.settlements.map((s) =>
                      `${s.fromName} → ${s.toName} ${fmt(s.amountCents)}`).join(" · ")}
                  </p>
                )}
                {group.isOwner && (
                  <button type="button" disabled={act.isPending} className={btnGhost}
                    onClick={() => {
                      if (window.confirm("Excluir este grupo e as despesas dele?")) {
                        run(() => api.splitGroupDelete({ token, groupId: group.id }),
                          "Grupo excluído.", undefined, true);
                      }
                    }}>
                    Excluir grupo
                  </button>
                )}
              </article>
            ))}
            {data.groups.length === 0 && (
              <p className="text-sm font-semibold text-[var(--dim)]">
                Nenhum grupo ainda.
              </p>
            )}
          </div>
        )}

        {data && tab === "objetivos" && (
          <div className="space-y-6">
            <Section title="Objetivos a dois"
              hint="Meta comum com contribuições separadas: cada lado vê quanto o outro já guardou. Não movimenta dinheiro.">
              <form className="grid gap-3 sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const target = money(goalTarget);
                  if (!target) { setError("Informe a meta."); return; }
                  run(() => api.sharedGoalCreate({
                    token, username: goalUser, title: goalTitle,
                    targetCents: target,
                    deadline: goalDeadline || null,
                  }), "Convite de objetivo enviado.", () => { setGoalUser(""); setGoalTitle(""); setGoalTarget(""); });
                }}>
                <label className={labelCls}>@ da outra pessoa
                  <input className={inputCls} value={goalUser} maxLength={32}
                    onChange={(e) => setGoalUser(e.target.value)}
                    placeholder="@fulano" required />
                </label>
                <label className={labelCls}>Objetivo
                  <input className={inputCls} value={goalTitle} maxLength={120}
                    onChange={(e) => setGoalTitle(e.target.value)}
                    placeholder="Viagem de fim de ano" required />
                </label>
                <label className={labelCls}>Meta
                  <input className={inputCls} value={goalTarget}
                    onChange={(e) => setGoalTarget(e.target.value)}
                    placeholder="5.000,00" inputMode="decimal" required />
                </label>
                <label className={labelCls}>Prazo (opcional)
                  <input className={inputCls} type="date" value={goalDeadline}
                    onChange={(e) => setGoalDeadline(e.target.value)} />
                </label>
                <button type="submit" className={btnPrimary} disabled={act.isPending}>
                  <Target size={16} /> Convidar para o objetivo
                </button>
              </form>
            </Section>
            {data.sharedGoals.map((goal) => (
              <article key={goal.id} className={`${cardCls} space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-black">
                    {goal.title}
                    <span className="ml-2 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
                      com {goal.otherName}
                      {goal.otherUsername ? ` (@${goal.otherUsername})` : ""}
                    </span>
                  </h4>
                  <p className="num text-sm font-extrabold">
                    {fmt(goal.totalCents)} de {fmt(goal.targetCents)}
                  </p>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]"
                  role="progressbar" aria-valuenow={goal.progressPercent}
                  aria-valuemin={0} aria-valuemax={100}
                  aria-label={`Progresso de ${goal.title}`}>
                  <div className="h-full rounded-full bg-[var(--accent)]"
                    style={{ width: `${goal.progressPercent}%` }} />
                </div>
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Você: {fmt(goal.myCents)} · {goal.otherName}: {fmt(goal.otherCents)}
                  {goal.deadline ? ` · prazo ${dateLabel(goal.deadline)}` : ""}
                  {goal.done ? " · objetivo atingido!" : ""}
                </p>
                {goal.status === "pendente" && goal.role === "partner" && (
                  <div className="flex gap-2">
                    <button type="button" disabled={act.isPending} className={btnPrimary}
                      onClick={() => run(() => api.sharedGoalRespond({
                        token, id: goal.id, accept: true,
                      }), "Objetivo aceito. Bora guardar!", undefined, true)}>
                      Aceitar
                    </button>
                    <button type="button" disabled={act.isPending} className={btnGhost}
                      onClick={() => run(() => api.sharedGoalRespond({
                        token, id: goal.id, accept: false,
                      }), undefined, undefined, true)}>
                      Recusar
                    </button>
                  </div>
                )}
                {goal.status === "pendente" && goal.role === "creator" && (
                  <p className="text-sm font-semibold text-[var(--dim)]">
                    Aguardando {goal.otherName} aceitar.
                  </p>
                )}
                {goal.status === "ativo" && (
                  <form className="flex flex-col gap-2 sm:flex-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const amount = money(contrib[goal.id] ?? "");
                      if (!amount) { setError("Informe o valor da contribuição."); return; }
                      run(() => api.sharedGoalContribute({
                        token, id: goal.id, amountCents: amount,
                      }), "Contribuição registrada.", () => setContrib((cur) => ({ ...cur, [goal.id]: "" })));
                    }}>
                    <label className="sr-only" htmlFor={`contrib-${goal.id}`}>
                      Valor da sua contribuição
                    </label>
                    <input id={`contrib-${goal.id}`}
                      className={`${inputCls} mt-0 flex-1`}
                      placeholder="Quanto você guardou?"
                      inputMode="decimal"
                      value={contrib[goal.id] ?? ""}
                      onChange={(e) => setContrib({
                        ...contrib, [goal.id]: e.target.value })} />
                    <button type="submit" disabled={act.isPending} className={btnPrimary}>
                      Contribuir
                    </button>
                  </form>
                )}
                <ul className="space-y-1.5 text-sm font-semibold">
                  {goal.contributions.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {c.authorName}: {fmt(c.amountCents)}
                        <span className="block text-xs text-[var(--dim)]">
                          {dateLabel(c.date)}{c.note ? ` · ${c.note}` : ""}
                        </span>
                      </span>
                      {c.isMine && (
                        <button type="button" disabled={act.isPending} className={btnSmall}
                          aria-label="Excluir minha contribuição"
                          onClick={() => run(() => api.sharedGoalDeleteContribution({
                            token, contributionId: c.id,
                          }), undefined, undefined, true)}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                <button type="button" disabled={act.isPending} className={btnGhost}
                  onClick={() => {
                    if (window.confirm("Cancelar este objetivo?")) {
                      run(() => api.sharedGoalCancel({ token, id: goal.id }),
                        "Objetivo cancelado.", undefined, true);
                    }
                  }}>
                  Cancelar objetivo
                </button>
              </article>
            ))}
            {data.sharedGoals.length === 0 && (
              <p className="text-sm font-semibold text-[var(--dim)]">
                Nenhum objetivo a dois ainda.
              </p>
            )}
          </div>
        )}

        {data && tab === "historico" && (
          <Section title="Histórico de atividades"
            hint="Entradas e ações relevantes da sua conta, com aparelho e horário.">
            <ul className="space-y-2">
              {data.activity.map((item, i) => (
                <li key={`${item.createdAt}-${i}`}
                  className={`${cardCls} flex flex-wrap items-center justify-between gap-2`}>
                  <span>
                    <strong>{item.label}</strong>
                    {item.detail && (
                      <span className="block text-sm font-semibold text-[var(--dim)]">
                        {item.detail}
                      </span>
                    )}
                  </span>
                  <time className="text-sm font-bold text-[var(--dim)]">
                    {new Date(item.createdAt).toLocaleString("pt-BR")}
                  </time>
                </li>
              ))}
              {data.activity.length === 0 && (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Nenhuma atividade registrada ainda.
                </p>
              )}
            </ul>
          </Section>
        )}

        {data && tab === "mais" && (
          <div className="space-y-6">
            <Section title="Entrar com passkey (biometria)"
              hint={data.passkeyCount > 0
                ? `Você já tem ${data.passkeyCount} passkey(s) registrada(s). Na tela de entrada, o botão de passkey entra sem digitar senha.`
                : "Registre uma passkey e entre com biometria ou PIN do aparelho, sem digitar senha. A senha e o 2FA continuam valendo."}>
              <div className={cardCls}>
                <p className="flex items-center gap-2 font-black">
                  <Fingerprint size={20} className="text-[var(--brand)]" aria-hidden />
                  {data.passkeyCount > 0
                    ? "Passkey ativa neste cadastro"
                    : "Ainda sem passkey"}
                </p>
                <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                  O registro pede a senha da conta uma vez e a
                  biometria/PIN do aparelho. A chave privada nunca sai
                  do seu aparelho.
                </p>
                {onOpenAccount && (
                  <button type="button" className={`${btnPrimary} mt-3`}
                    onClick={onOpenAccount}>
                    <Fingerprint size={16} />
                    {data.passkeyCount > 0
                      ? "Gerenciar passkeys" : "Registrar passkey"}
                  </button>
                )}
              </div>
            </Section>

            <Section title="Status do Meryw"
              hint="Conferido agora, direto no servidor.">
              {status.isPending && <PanelSkeleton label="Carregando" />}
              {status.data && (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {status.data.services.map((service) => (
                    <li key={service.id} className={`${cardCls} flex flex-wrap items-center justify-between gap-2`}>
                      <strong className="min-w-0">{service.label}</strong>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-black ${
                        service.status === "operacional"
                          ? "bg-[var(--income-soft,var(--surface-alt))] text-[var(--income)]"
                          : "bg-[var(--amber-soft)] text-[var(--amber)]"}`}>
                        {service.status === "operacional" ? "Operacional"
                          : service.status === "manutencao" ? "Em manutenção"
                          : service.status === "atencao" ? "Atenção"
                          : "Indisponível"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {status.data && (
                <p className="text-xs font-semibold text-[var(--dim)]">
                  Checado em {new Date(status.data.checkedAt).toLocaleString("pt-BR")}
                  {" "}· resposta em {status.data.latencyMs} ms
                </p>
              )}
            </Section>

            <Section title="Exportação premium"
              hint="Planilha formatada com resumo, categorias e mês a mês — ou relatório anual pronto para imprimir/PDF.">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <span className={labelCls}>Período</span>
                  <Dropdown ariaLabel="Período da exportação"
                    value={exportPeriod} onChange={setExportPeriod}
                    className="mt-1 w-full"
                    options={[
                      { value: "mes", label: "Este mês" },
                      { value: "ano", label: "Este ano" },
                      { value: "tudo", label: "Todo o histórico" },
                    ]} />
                </div>
                <button type="button" className={btnPrimary}
                  disabled={act.isPending}
                  onClick={() => doExport("excel")}>
                  <Download size={16} /> Excel formatado
                </button>
                <button type="button" className={btnGhost}
                  disabled={act.isPending}
                  onClick={() => doExport("relatorio")}>
                  <FileText size={16} /> Relatório anual (imprimir/PDF)
                </button>
              </div>
            </Section>

            <Section title="Novidades do Meryw"
              hint="O que mudou no produto, sem letra miúda.">
              <div className="space-y-3">
                {data.updates.map((update) => (
                  <article key={update.title} className={cardCls}>
                    <h4 className="flex flex-wrap items-center gap-2 font-black">
                      <Newspaper size={16} className="shrink-0 text-[var(--brand)]" aria-hidden />
                      {update.title}
                      <span className="num shrink-0 text-xs font-bold text-[var(--dim)]">
                        {update.date.split("-").reverse().join("/")}
                      </span>
                    </h4>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm font-semibold">
                      {update.items.map((item) => <li key={item}>{item}</li>)}
                    </ul>
                  </article>
                ))}
              </div>
            </Section>

            <Section title="Ajuda"
              hint="Guias curtos por tela. Não achou? O suporte responde pelo ticket.">
              <label className={labelCls}>Buscar na ajuda
                <span className="relative mt-1 block">
                  <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" aria-hidden />
                  <input className={`${inputCls} mt-0 pl-9`} value={helpSearch} maxLength={120}
                    onChange={(e) => setHelpSearch(e.target.value)}
                    placeholder="fatura, caixinha, lixeira…" />
                </span>
              </label>
              <div className="space-y-2">
                {helpTopics.map((topic) => (
                  <details key={topic.id} className={cardCls}>
                    <summary className="cursor-pointer font-black">
                      {topic.title}
                    </summary>
                    <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
                      {topic.body}
                    </p>
                  </details>
                ))}
                {helpTopics.length === 0 && (
                  <p className="text-sm font-semibold text-[var(--dim)]">
                    Nada com esse termo. Tente outra palavra ou abra um ticket.
                  </p>
                )}
              </div>
              {onOpenTickets && (
                <button type="button" disabled={act.isPending} className={btnGhost}
                  onClick={onOpenTickets}>
                  Abrir ticket de suporte
                </button>
              )}
            </Section>
          </div>
        )}
      </div>
    </Modal>
  );
}
