/* Expansão Meryw: sugestões aprovadas 1–15, 18–30, 33–47 e
   98–100. Calculadoras no aparelho (lógica pura de server/phase5),
   registros da própria conta no servidor e análises sobre os
   lançamentos existentes. Nada movimenta dinheiro de verdade. */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3, Briefcase, Calculator, Car, Check, Copy, CreditCard,
  Download, Flame, Heart, Home, Landmark, Lock, Pencil, PiggyBank,
  Plane, Plus, Receipt, RotateCcw, Share2, ShoppingCart, Sparkles,
  Target, Trash2, TrendingUp, Wallet,
} from "lucide-react";
import {
  api, type ExpansionKind, type ExpansionMeta, type ExpansionOut,
  type ExpansionReceiptOut, type ExpansionRecord,
} from "../api";
import { parseMoneyToCents } from "../importers";
import {
  Dropdown, Modal, PanelSkeleton, dateLabel, downloadBlob, fmt,
  monthLabel, usePrivacy,
} from "../App";
import {
  compoundInterest, financing, incomeTaxCompare, passiveIncome,
  purchasingPower,
} from "../../server/phase5";

const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold text-[var(--text)] outline-none focus:border-[var(--brand)]";
const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
const btnPrimary = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60 max-sm:grow";
const btnGhost = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold text-[var(--text)] hover:border-[var(--brand)] disabled:opacity-60 max-sm:grow";
const btnSmall = "inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-extrabold hover:border-[var(--brand)] disabled:opacity-60 lg:min-h-9 lg:min-w-0";
const cardCls = "rounded-2xl border border-[var(--border)] p-4";

type Tab = "inicio" | "diaadia" | "habitos" | "patrimonio" | "trabalho" | "humor";
const TABS: { id: Tab; label: string; Icon: typeof Calculator }[] = [
  { id: "inicio", label: "Calculadoras, cartões e milhas", Icon: Calculator },
  { id: "diaadia", label: "Viagem, compras, carro e casa", Icon: ShoppingCart },
  { id: "habitos", label: "Hábitos e desafios", Icon: Flame },
  { id: "patrimonio", label: "Patrimônio e carteira", Icon: TrendingUp },
  { id: "trabalho", label: "IR, MEI e clientes", Icon: Briefcase },
  { id: "humor", label: "Humor e retrospectiva", Icon: Heart },
];

type MetaField = {
  key: string; label: string;
  type: "text" | "number" | "money" | "percent" | "select" | "checkbox"
    | "people" | "attachment" | "client" | "dream";
  options?: { value: string; label: string }[];
  hint?: string;
};
type KindConfig = {
  label: string;
  titleLabel?: string;
  amountLabel?: string;
  secondaryLabel?: string;
  quantityLabel?: string;
  categoryLabel?: string;
  dateLabel?: string;
  dueLabel?: string;
  statuses?: { value: string; label: string }[];
  meta?: MetaField[];
};

const MOODS = [
  { value: "feliz", label: "Feliz" },
  { value: "calmo", label: "Calmo" },
  { value: "animado", label: "Animado" },
  { value: "cansado", label: "Cansado" },
  { value: "ansioso", label: "Ansioso" },
  { value: "triste", label: "Triste" },
];

const KIND_CONFIG: Record<ExpansionKind, KindConfig> = {
  card_offer: {
    label: "cartão para comparar", titleLabel: "Nome do cartão",
    amountLabel: "Anuidade (R$)", categoryLabel: "Banco/bandeira",
    meta: [
      { key: "cashbackPercent", label: "Cashback (%)", type: "percent" },
      { key: "pointsPerReal", label: "Pontos por R$ 1", type: "number" },
      { key: "pointValueCents", label: "Valor de 1 ponto (centavos)", type: "number" },
      { key: "benefitsCents", label: "Benefícios por ano (R$)", type: "money" },
    ],
  },
  miles: {
    label: "milhas/pontos", titleLabel: "Programa",
    quantityLabel: "Quantidade de milhas/pontos",
    dueLabel: "Vencimento", categoryLabel: "Companhia/programa",
    statuses: [
      { value: "ativo", label: "Ativo" },
      { value: "usado", label: "Usado" },
      { value: "vencido", label: "Vencido" },
    ],
    meta: [
      { key: "valuePerThousandCents", label: "Valor estimado de 1.000 (R$)", type: "money" },
    ],
  },
  travel_pot: {
    label: "cofrinho de viagem", titleLabel: "Nome da viagem",
    amountLabel: "Meta total (R$)", dueLabel: "Data da viagem",
    categoryLabel: "Destino",
    statuses: [
      { value: "ativo", label: "Guardando" },
      { value: "concluido", label: "Concluído" },
    ],
    meta: [
      { key: "people", label: "Quem participa (separado por vírgula)", type: "people" },
    ],
  },
  shopping_item: {
    label: "item de compra", titleLabel: "Item",
    amountLabel: "Preço estimado por unidade (R$)",
    quantityLabel: "Quantidade", categoryLabel: "Categoria/loja",
    statuses: [
      { value: "pendente", label: "Falta comprar" },
      { value: "comprado", label: "Comprado" },
    ],
    meta: [
      { key: "priority", label: "Prioridade", type: "select", options: [
        { value: "essencial", label: "Essencial" },
        { value: "normal", label: "Normal" },
        { value: "desejo", label: "Desejo" },
      ] },
    ],
  },
  price_obs: {
    label: "preço anotado", titleLabel: "Produto",
    amountLabel: "Preço pago/anotado (R$)",
    quantityLabel: "Quantidade na embalagem (kg, L ou un.)",
    dateLabel: "Data do preço", categoryLabel: "Loja",
  },
  fuel: {
    label: "abastecimento", titleLabel: "Posto/veículo",
    amountLabel: "Total pago (R$)", quantityLabel: "Litros",
    dateLabel: "Data", categoryLabel: "Combustível",
    meta: [
      { key: "odometerKm", label: "Quilometragem no painel", type: "number" },
      { key: "fullTank", label: "Encheu o tanque", type: "checkbox" },
    ],
  },
  maintenance: {
    label: "manutenção do carro", titleLabel: "Serviço",
    amountLabel: "Custo estimado (R$)", dateLabel: "Última vez feita",
    dueLabel: "Vence em (data)", categoryLabel: "Veículo",
    statuses: [
      { value: "pendente", label: "Pendente" },
      { value: "feito", label: "Feito" },
    ],
    meta: [
      { key: "dueKm", label: "Vence com quantos km", type: "number" },
    ],
  },
  house_bill: {
    label: "conta da casa", titleLabel: "Conta",
    amountLabel: "Valor mensal (R$)", categoryLabel: "Categoria",
    statuses: [
      { value: "ativa", label: "Ativa" },
      { value: "pausada", label: "Pausada" },
    ],
    meta: [
      { key: "dueDay", label: "Dia do vencimento", type: "number" },
      { key: "people", label: "Quem divide (separado por vírgula)", type: "people" },
    ],
  },
  challenge: {
    label: "desafio", titleLabel: "Nome do desafio",
    amountLabel: "Meta em dinheiro (R$, opcional)",
    dateLabel: "Começou em", dueLabel: "Termina em",
    statuses: [
      { value: "ativo", label: "Ativo" },
      { value: "concluido", label: "Concluído" },
      { value: "pausado", label: "Pausado" },
    ],
    meta: [
      { key: "challengeKind", label: "Tipo", type: "select", options: [
        { value: "52_semanas", label: "52 semanas (R$ 1, R$ 2, R$ 3…)" },
        { value: "sem_delivery", label: "Sem delivery" },
        { value: "guardar_troco", label: "Guardar o troco" },
      ] },
      { key: "targetUnits", label: "Meta de dias/semanas (sem delivery/troco)", type: "number" },
      { key: "progressCents", label: "Já guardado (R$)", type: "money" },
      { key: "completedUnits", label: "Dias/semanas já feitos", type: "number" },
    ],
  },
  roundup_setting: {
    label: "arredondamento automático",
    meta: [
      { key: "enabled", label: "Ligado", type: "checkbox" },
      { key: "stepCents", label: "Arredondar para múltiplo de", type: "select", options: [
        { value: "100", label: "R$ 1" },
        { value: "500", label: "R$ 5" },
        { value: "1000", label: "R$ 10" },
        { value: "2000", label: "R$ 20" },
      ] },
      { key: "goalTitle", label: "Nome do cofre/meta", type: "text" },
      { key: "goalRecordId", label: "Somar numa meta de sonho (opcional)", type: "dream" },
    ],
  },
  roundup_entry: {
    label: "arredondamento aplicado", amountLabel: "Valor (R$)",
    dateLabel: "Data",
  },
  dream_goal: {
    label: "meta de sonho", titleLabel: "Sonho",
    amountLabel: "Valor do sonho (R$)", dueLabel: "Quero até",
    categoryLabel: "Categoria do sonho",
    statuses: [
      { value: "ativo", label: "Guardando" },
      { value: "concluido", label: "Realizado" },
      { value: "pausado", label: "Pausado" },
    ],
    meta: [
      { key: "currentCents", label: "Já guardado (R$)", type: "money" },
    ],
  },
  wealth_snapshot: {
    label: "foto do patrimônio", amountLabel: "Total (R$)",
    dateLabel: "Data da foto",
  },
  wallet_asset: {
    label: "investimento da carteira", titleLabel: "Nome do investimento",
    amountLabel: "Valor atual (R$)",
    secondaryLabel: "Total investido/aportado (R$)",
    quantityLabel: "Quantidade de cotas/ações (opcional)",
    categoryLabel: "Classe (ex.: Renda fixa, Ações, FIIs, Exterior)",
    meta: [
      { key: "targetPercent", label: "Alocação ideal desta linha (%)", type: "percent" },
      { key: "institution", label: "Onde está (banco/corretora)", type: "text" },
    ],
  },
  dividend: {
    label: "provento/dividendo", titleLabel: "Ativo/fonte",
    amountLabel: "Valor (R$)", dateLabel: "Data do recebimento",
    dueLabel: "Pagamento previsto", categoryLabel: "Tipo (dividendo, JCP, aluguel…)",
    statuses: [
      { value: "previsto", label: "Previsto" },
      { value: "recebido", label: "Recebido" },
    ],
  },
  ir_doc: {
    label: "documento do IR", titleLabel: "Documento",
    dateLabel: "Data guardado", categoryLabel: "Fonte (banco, empresa…)",
    statuses: [
      { value: "pendente", label: "Falta guardar" },
      { value: "guardado", label: "Guardado" },
    ],
    meta: [
      { key: "year", label: "Ano-base", type: "number" },
      { key: "attachmentId", label: "Comprovante privado ligado (opcional)", type: "attachment" },
    ],
  },
  ir_deduction: {
    label: "dedução do IR", titleLabel: "Descrição",
    amountLabel: "Valor dedutível (R$)", dateLabel: "Data do gasto",
    categoryLabel: "Tipo (saúde, educação, previdência…)",
    meta: [
      { key: "year", label: "Ano-base", type: "number" },
      { key: "hasReceipt", label: "Tenho o comprovante guardado", type: "checkbox" },
    ],
  },
  mei_profile: {
    label: "perfil MEI",
    meta: [
      { key: "activity", label: "Atividade/CNAE (texto livre)", type: "text" },
      { key: "annualLimitCents", label: "Limite anual que você quer acompanhar (R$)", type: "money",
        hint: "Editável: confira o limite oficial vigente antes de decidir." },
      { key: "dasCents", label: "DAS mensal (R$)", type: "money" },
      { key: "dasPaidMonths", label: "DAS pagos neste ano (meses)", type: "number" },
    ],
  },
  mei_revenue: {
    label: "faturamento MEI", titleLabel: "Descrição",
    amountLabel: "Valor faturado (R$)", dateLabel: "Data",
    categoryLabel: "Cliente/origem",
  },
  client: {
    label: "cliente", titleLabel: "Nome do cliente",
    categoryLabel: "Tipo/segmento",
    statuses: [
      { value: "ativo", label: "Ativo" },
      { value: "inativo", label: "Inativo" },
    ],
    meta: [
      { key: "contact", label: "Contato (e-mail/telefone, opcional)", type: "text" },
      { key: "document", label: "CPF/CNPJ (opcional)", type: "text" },
    ],
  },
  receivable: {
    label: "valor a receber", titleLabel: "Serviço/descrição",
    amountLabel: "Valor a receber (R$)", dateLabel: "Recebido em",
    dueLabel: "Vencimento", categoryLabel: "Cliente (texto)",
    statuses: [
      { value: "aberto", label: "Aberto" },
      { value: "recebido", label: "Recebido" },
      { value: "cancelado", label: "Cancelado" },
    ],
    meta: [
      { key: "clientId", label: "Cliente cadastrado (opcional)", type: "client" },
      { key: "clientName", label: "Nome no recibo", type: "text" },
    ],
  },
  receipt: {
    label: "recibo emitido", amountLabel: "Valor (R$)", dateLabel: "Data",
    categoryLabel: "Pagador",
  },
  mood_entry: {
    label: "gasto com humor", titleLabel: "O que foi",
    amountLabel: "Valor gasto (R$)", dateLabel: "Data",
    categoryLabel: "Categoria",
    meta: [
      { key: "mood", label: "Como você estava", type: "select", options: MOODS },
      { key: "hour", label: "Hora aproximada (0–23)", type: "number" },
      { key: "impulse", label: "Foi por impulso", type: "checkbox" },
    ],
  },
  mood_budget: {
    label: "orçamento por humor", amountLabel: "Teto mensal (R$)",
    meta: [
      { key: "mood", label: "Humor", type: "select", options: MOODS },
    ],
  },
};

function Section({ title, hint, children, action }: {
  title: string; hint?: string; children: ReactNode; action?: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <h3 className="text-base font-black tracking-tight">{title}</h3>
          {hint && <p className="mt-1 text-sm font-semibold text-[var(--dim)]">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, value, hint }: {
  label: string; value: string; hint?: string;
}) {
  return (
    <div className="rounded-2xl border border-[var(--border)] p-3">
      <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">{label}</p>
      <p className="num mt-1 break-words text-lg font-black">{value}</p>
      {hint && <p className="mt-0.5 text-xs font-semibold text-[var(--dim)]">{hint}</p>}
    </div>
  );
}

function Bars({ rows, format }: {
  rows: { label: string; value: number }[];
  format: (value: number) => string;
}) {
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));
  return (
    <div className="space-y-1.5" role="img"
      aria-label={rows.map((r) => `${r.label}: ${format(r.value)}`).join("; ")}>
      {rows.map((row) => (
        <div key={row.label} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-2 text-xs font-bold sm:grid-cols-[7rem_minmax(0,1fr)_auto]">
          <span className="truncate">{row.label}</span>
          <span className="h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]">
            <span className="block h-full rounded-full bg-[var(--brand)]"
              style={{ width: `${Math.max(2, Math.abs(row.value) / max * 100)}%` }} />
          </span>
          <span className="num shrink-0 text-right">{format(row.value)}</span>
        </div>
      ))}
    </div>
  );
}

const centsToInput = (cents: number) =>
  cents ? (cents / 100).toFixed(2).replace(".", ",") : "";
const numberToInput = (value: number) =>
  value ? String(value).replace(".", ",") : "";
const parseNumber = (raw: string) => {
  const n = Number(raw.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};
const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;")
  .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const rawBrl = (cents: number) => (cents / 100).toLocaleString("pt-BR", {
  style: "currency", currency: "BRL",
});

function receiptHtml(receipt: ExpansionReceiptOut): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<title>Recibo ${esc(receipt.number)}</title>
<style>body{font-family:system-ui,sans-serif;color:#0e2a47;margin:40px;max-width:720px}
h1{margin:0}.amber{color:#b97d0a}.box{border:1px solid #dbe4ef;border-radius:16px;padding:24px;margin-top:20px}
.big{font-size:28px;font-weight:900}@media print{button{display:none}}</style></head>
<body><p class="amber"><strong>MERYW</strong></p><h1>Recibo ${esc(receipt.number)}</h1>
<div class="box"><p>Recebi de <strong>${esc(receipt.payer)}</strong> a importância de</p>
<p class="big">${rawBrl(receipt.amountCents)}</p>
<p>Referente a: <strong>${esc(receipt.service)}</strong></p>
<p>Data: ${receipt.date.split("-").reverse().join("/")}</p>
<p>Emitente: <strong>${esc(receipt.issuer)}</strong></p></div>
<p>Recibo simples de organização pessoal, sem valor de nota fiscal.</p>
<button onclick="window.print()">Imprimir / salvar PDF</button></body></html>`;
}

type EditorState = {
  kind: ExpansionKind;
  id: number | null;
  originalMeta: ExpansionMeta;
  values: Record<string, string>;
  checks: Record<string, boolean>;
};

export function ExpansionDialog({ token, onClose, showNotice, onOpenPlans }: {
  token: string;
  onClose: () => void;
  showNotice?: (msg: string) => void;
  onOpenPlans?: () => void;
}) {
  usePrivacy();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("inicio");
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [contrib, setContrib] = useState<Record<number, string>>({});
  const [person, setPerson] = useState<Record<number, string>>({});
  const overview = useQuery({
    queryKey: ["expansion-overview"],
    queryFn: () => api.expansionOverview({ token }),
  });
  const data = overview.data;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["expansion-overview"] });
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
    after?: (result: unknown) => void, allowLocked = false) => {
    if (busyRef.current || act.isPending) return;
    if (data?.locked && !allowLocked) {
      setError("A Expansão Meryw não está liberada no seu plano. Você pode ver e apagar o que já existe; criar coisas novas precisa do recurso liberado.");
      return;
    }
    busyRef.current = true;
    act.mutate(async () => {
      try {
        const result = await fn();
        if (notice) showNotice?.(notice);
        after?.(result);
        return result;
      } finally {
        busyRef.current = false;
      }
    });
  };

  const recordsOf = (kind: ExpansionKind) =>
    (data?.records ?? []).filter((r) => r.kind === kind);

  const openEditor = (kind: ExpansionKind, record?: ExpansionRecord) => {
    if (data?.locked) {
      setError("A Expansão Meryw não está liberada no seu plano.");
      return;
    }
    const config = KIND_CONFIG[kind];
    const values: Record<string, string> = {
      title: record?.title ?? "",
      amount: centsToInput(record?.amountCents ?? 0),
      secondary: centsToInput(record?.secondaryCents ?? 0),
      quantity: numberToInput(record?.quantity ?? 0),
      date: record?.date ?? data?.today ?? "",
      dueDate: record?.dueDate ?? "",
      status: record?.status ?? config.statuses?.[0]?.value ?? "ativo",
      category: record?.category ?? "",
      note: record?.note ?? "",
    };
    const checks: Record<string, boolean> = {};
    for (const field of config.meta ?? []) {
      const raw = record?.meta[field.key];
      if (field.type === "checkbox") {
        checks[field.key] = raw === true
          || (kind === "roundup_setting" && field.key === "enabled" && !record);
      } else if (field.type === "money") {
        values[field.key] = centsToInput(
          typeof raw === "number" ? raw : 0);
      } else if (field.type === "people") {
        values[field.key] = Array.isArray(raw)
          ? raw.filter((p) => typeof p === "string").join(", ") : "";
      } else if (field.type === "select") {
        values[field.key] = typeof raw === "string" || typeof raw === "number"
          ? String(raw) : field.options?.[0]?.value ?? "";
      } else {
        values[field.key] = raw === null || raw === undefined
          ? "" : String(raw).replace(".", ",");
      }
    }
    if (kind === "challenge" && !record) {
      values.challengeKind = "52_semanas";
      values.targetUnits = "30";
    }
    if (kind === "roundup_setting" && !record) values.stepCents = "500";
    if ((kind === "ir_doc" || kind === "ir_deduction") && !values.year) {
      values.year = (data?.today ?? "2026").slice(0, 4);
    }
    if (kind === "mood_entry" && !record) {
      values.mood = "calmo";
      values.hour = String(new Date().getHours());
    }
    setEditor({
      kind, id: record?.id ?? null,
      originalMeta: record?.meta ?? {}, values, checks,
    });
    setError("");
  };

  const saveEditor = () => {
    if (!editor) return;
    const config = KIND_CONFIG[editor.kind];
    const meta: ExpansionMeta = { ...editor.originalMeta };
    for (const field of config.meta ?? []) {
      const raw = editor.values[field.key] ?? "";
      if (field.type === "checkbox") {
        meta[field.key] = editor.checks[field.key] === true;
      } else if (field.type === "money") {
        meta[field.key] = parseMoneyToCents(raw) ?? 0;
      } else if (field.type === "people") {
        meta[field.key] = raw.split(",").map((p) => p.trim())
          .filter(Boolean).slice(0, 30);
      } else if (field.type === "attachment"
        || field.type === "client" || field.type === "dream") {
        meta[field.key] = raw ? Number(raw) : null;
      } else if (field.type === "number" || field.type === "percent") {
        meta[field.key] = parseNumber(raw);
      } else if (field.key === "stepCents" || field.key === "year") {
        meta[field.key] = Math.round(parseNumber(raw));
      } else {
        meta[field.key] = raw.trim();
      }
    }
    if (editor.kind === "receivable" && meta.clientId) {
      const client = recordsOf("client")
        .find((r) => r.id === meta.clientId);
      if (client && !meta.clientName) meta.clientName = client.title;
    }
    run(() => api.expansionSave({
      token,
      id: editor.id,
      kind: editor.kind,
      title: editor.values.title,
      amountCents: config.amountLabel
        ? parseMoneyToCents(editor.values.amount ?? "") ?? 0 : 0,
      secondaryCents: config.secondaryLabel
        ? parseMoneyToCents(editor.values.secondary ?? "") ?? 0 : 0,
      quantity: config.quantityLabel
        ? parseNumber(editor.values.quantity ?? "") : 0,
      date: config.dateLabel ? editor.values.date || null : null,
      dueDate: config.dueLabel ? editor.values.dueDate || null : null,
      status: editor.values.status || "ativo",
      category: editor.values.category ?? "",
      note: editor.values.note ?? "",
      meta,
    }), editor.id ? "Registro atualizado." : "Registro salvo.",
    () => setEditor(null));
  };

  const deleteRecord = (record: ExpansionRecord) => {
    if (!window.confirm(`Apagar “${record.title}”?`)) return;
    run(() => api.expansionDelete({ token, id: record.id }),
      "Registro apagado.", undefined, true);
  };

  const toggleRecord = (record: ExpansionRecord) => {
    run(() => api.expansionAction({
      token, id: record.id, operation: "toggle",
    }), "Atualizado.");
  };

  const contribute = (record: ExpansionRecord) => {
    const amountCents = parseMoneyToCents(contrib[record.id] ?? "");
    if (!amountCents) {
      setError("Informe quanto entrou.");
      return;
    }
    run(() => api.expansionAction({
      token, id: record.id, operation: "contribute", amountCents,
      person: person[record.id],
    }), "Contribuição registrada.", () => {
      setContrib((old) => ({ ...old, [record.id]: "" }));
    });
  };

  const issueReceipt = (record: ExpansionRecord) => {
    run(() => api.expansionAction({
      token, id: record.id, operation: "receipt",
    }), "Recibo emitido.", (result) => {
      const receipt = (result as { receipt?: ExpansionReceiptOut }).receipt;
      if (receipt) {
        downloadBlob(receiptHtml(receipt),
          `meryw-recibo-${receipt.number}.html`, "text/html;charset=utf-8");
      }
    });
  };

  const recordSummary = (record: ExpansionRecord): string => {
    const parts: string[] = [];
    if (record.amountCents) parts.push(fmt(record.amountCents));
    if (record.secondaryCents) {
      parts.push(`investido ${fmt(record.secondaryCents)}`);
    }
    if (record.quantity) {
      parts.push(record.quantity.toLocaleString("pt-BR"));
    }
    if (record.category) parts.push(record.category);
    if (record.date) parts.push(dateLabel(record.date));
    if (record.dueDate) parts.push(`vence ${dateLabel(record.dueDate)}`);
    if (record.note) parts.push(record.note);
    return parts.join(" · ") || record.status;
  };

  // Função comum (não componente): componente definido dentro do
  // render remontaria os inputs de contribuição a cada tecla.
  const recordList = (
    kind: ExpansionKind, empty: string,
    actions?: (record: ExpansionRecord) => ReactNode,
  ) => {
    const rows = recordsOf(kind);
    if (!rows.length) {
      return <p className="text-sm font-semibold text-[var(--dim)]">{empty}</p>;
    }
    return (
      <ul className="space-y-2">
        {rows.map((record) => (
          <li key={record.id} className={cardCls}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1 basis-48">
                <p className="break-words font-black">{record.title}</p>
                <p className="mt-0.5 text-sm font-semibold text-[var(--dim)]">
                  {recordSummary(record)} · {record.status}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {actions?.(record)}
                <button type="button" className={btnSmall}
                  onClick={() => openEditor(kind, record)}>
                  <Pencil size={13} /> Editar
                </button>
                <button type="button" className={btnSmall}
                  onClick={() => deleteRecord(record)}>
                  <Trash2 size={13} /> Apagar
                </button>
              </div>
            </div>
            {(kind === "travel_pot" || kind === "dream_goal"
              || kind === "challenge") && (
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                {kind === "travel_pot" && (
                  <input className={`${inputCls} mt-0 sm:max-w-44`}
                    aria-label="Quem contribuiu" placeholder="Quem contribuiu"
                    value={person[record.id] ?? ""}
                    onChange={(e) => setPerson((old) => ({
                      ...old, [record.id]: e.target.value }))} />
                )}
                <input className={`${inputCls} mt-0 sm:max-w-44`}
                  aria-label="Quanto entrou" placeholder="Quanto entrou (R$)"
                  inputMode="decimal" value={contrib[record.id] ?? ""}
                  onChange={(e) => setContrib((old) => ({
                    ...old, [record.id]: e.target.value }))} />
                <button type="button" className={btnSmall}
                  onClick={() => contribute(record)}>
                  <Plus size={13} /> Registrar entrada
                </button>
                {kind === "challenge" && (
                  <button type="button" className={btnSmall}
                    onClick={() => run(() => api.expansionAction({
                      token, id: record.id, operation: "increment",
                    }), "Desafio avançou um passo.")}>
                    <Check size={13} /> Fiz hoje/esta semana
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    );
  };

  const addButton = (kind: ExpansionKind, label?: string) => (
    <button type="button" className={btnGhost}
      onClick={() => openEditor(kind)}>
      <Plus size={15} /> {label ?? `Novo ${KIND_CONFIG[kind].label}`}
    </button>
  );

  // Calculadoras (1, 2, 30, 33 e comparação de IR da aba trabalho)
  const [compound, setCompound] = useState({
    initial: "1.000", monthly: "300", rate: "10", years: "10",
  });
  const compoundResult = useMemo(() => {
    try {
      return compoundInterest({
        initialCents: parseMoneyToCents(compound.initial) ?? 0,
        monthlyCents: parseMoneyToCents(compound.monthly) ?? 0,
        annualRatePercent: parseNumber(compound.rate),
        months: Math.round(parseNumber(compound.years) * 12),
      });
    } catch { return null; }
  }, [compound]);
  const [fin, setFin] = useState({
    principal: "200.000", rate: "10", years: "20",
  });
  const financingResults = useMemo(() => {
    try {
      const base = {
        principalCents: parseMoneyToCents(fin.principal) ?? 0,
        annualRatePercent: parseNumber(fin.rate),
        months: Math.round(parseNumber(fin.years) * 12),
      };
      return {
        sac: financing({ ...base, system: "sac" }),
        price: financing({ ...base, system: "price" }),
      };
    } catch { return null; }
  }, [fin]);
  const [passive, setPassive] = useState({ monthly: "3.000", rate: "8" });
  const passiveResult = useMemo(() => {
    try {
      return passiveIncome({
        monthlyDesiredCents: parseMoneyToCents(passive.monthly) ?? 0,
        annualYieldPercent: parseNumber(passive.rate),
        currentCapitalCents: (data?.caixinhasCents ?? 0)
          + (data?.wallet.walletCents ?? 0),
      });
    } catch { return null; }
  }, [passive, data]);
  const [power, setPower] = useState({
    amount: "1.000", inflation: "5", years: "10",
  });
  const powerResult = useMemo(() => {
    try {
      return purchasingPower({
        amountCents: parseMoneyToCents(power.amount) ?? 0,
        annualInflationPercent: parseNumber(power.inflation),
        years: parseNumber(power.years),
      });
    } catch { return null; }
  }, [power]);
  const [irCalc, setIrCalc] = useState({
    income: "", discountPercent: "20", cap: "16.754,34", rate: "15",
  });
  const irResult = useMemo(() => {
    try {
      return incomeTaxCompare({
        taxableIncomeCents: parseMoneyToCents(irCalc.income)
          ?? data?.taxMei.incomeYearCents ?? 0,
        deductionsCents: data?.taxMei.deductionsCents ?? 0,
        simplifiedDiscountPercent: parseNumber(irCalc.discountPercent),
        simplifiedCapCents: parseMoneyToCents(irCalc.cap) ?? 0,
        effectiveRatePercent: parseNumber(irCalc.rate),
      });
    } catch { return null; }
  }, [irCalc, data]);
  const [walletContribution, setWalletContribution] = useState("");
  const [retroYear, setRetroYear] = useState("");
  const [retro, setRetro] = useState<ExpansionOut["retrospective"] | null>(null);
  const retrospective = retro ?? data?.retrospective ?? null;

  const loadRetrospective = (year: string) => {
    setRetroYear(year);
    run(() => api.expansionRetrospective({ token, year }),
      undefined,
      (result) => setRetro(result as ExpansionOut["retrospective"]),
      true);
  };

  const retrospectiveText = () => {
    if (!retrospective) return "";
    const top = retrospective.topCategories[0];
    return [
      `Minha retrospectiva ${retrospective.year} no Meryw`,
      `Entrou: ${rawBrl(retrospective.incomeCents)}`,
      `Saiu: ${rawBrl(retrospective.expenseCents)}`,
      `Resultado: ${rawBrl(retrospective.netCents)}`,
      top ? `Maior categoria: ${top.name} (${rawBrl(top.amountCents)})` : "",
      `Taxa de sobra: ${retrospective.savedRatePercent.toFixed(1).replace(".", ",")}%`,
    ].filter(Boolean).join("\n");
  };

  const editorConfig = editor ? KIND_CONFIG[editor.kind] : null;
  const setValue = (key: string, value: string) =>
    setEditor((old) => old
      ? { ...old, values: { ...old.values, [key]: value } } : old);

  return (
    <Modal title="Expansão Meryw" onClose={onClose} widthClass="sm:max-w-5xl">
      <div className="space-y-5">
        <nav aria-label="Seções da Expansão Meryw"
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
        {overview.isPending && <PanelSkeleton label="Carregando Expansão Meryw" />}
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
              A Expansão Meryw não está liberada no seu plano
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm font-semibold text-[var(--dim)]">
              Você continua vendo e podendo apagar o que já existe;
              criar coisas novas precisa do recurso liberado.
            </p>
            {onOpenPlans && (
              <button type="button" className={`${btnPrimary} mt-3`}
                onClick={onOpenPlans}>Ver planos</button>
            )}
          </div>
        )}

        {editor && editorConfig && (
          <form className="rounded-3xl border-2 border-[var(--brand)] p-4"
            onSubmit={(e) => { e.preventDefault(); saveEditor(); }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-black">
                {editor.id ? "Editar" : "Novo"} {editorConfig.label}
              </h3>
              <button type="button" className={btnSmall}
                onClick={() => setEditor(null)}>Fechar</button>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {editorConfig.titleLabel && (
                <label className={labelCls}>{editorConfig.titleLabel}
                  <input className={inputCls} required maxLength={140}
                    value={editor.values.title ?? ""}
                    onChange={(e) => setValue("title", e.target.value)} />
                </label>
              )}
              {editorConfig.amountLabel && (
                <label className={labelCls}>{editorConfig.amountLabel}
                  <input className={inputCls} required inputMode="decimal"
                    value={editor.values.amount ?? ""}
                    onChange={(e) => setValue("amount", e.target.value)} />
                </label>
              )}
              {editorConfig.secondaryLabel && (
                <label className={labelCls}>{editorConfig.secondaryLabel}
                  <input className={inputCls} inputMode="decimal"
                    value={editor.values.secondary ?? ""}
                    onChange={(e) => setValue("secondary", e.target.value)} />
                </label>
              )}
              {editorConfig.quantityLabel && (
                <label className={labelCls}>{editorConfig.quantityLabel}
                  <input className={inputCls} required inputMode="decimal"
                    value={editor.values.quantity ?? ""}
                    onChange={(e) => setValue("quantity", e.target.value)} />
                </label>
              )}
              {editorConfig.categoryLabel && (
                <label className={labelCls}>{editorConfig.categoryLabel}
                  <input className={inputCls} maxLength={80}
                    list="expansion-categories"
                    value={editor.values.category ?? ""}
                    onChange={(e) => setValue("category", e.target.value)} />
                  <datalist id="expansion-categories">
                    {(data?.categories ?? []).map((c) => (
                      <option key={c.id} value={c.name} />
                    ))}
                  </datalist>
                </label>
              )}
              {editorConfig.dateLabel && (
                <label className={labelCls}>{editorConfig.dateLabel}
                  <input className={inputCls} type="date"
                    value={editor.values.date ?? ""}
                    onChange={(e) => setValue("date", e.target.value)} />
                </label>
              )}
              {editorConfig.dueLabel && (
                <label className={labelCls}>{editorConfig.dueLabel}
                  <input className={inputCls} type="date"
                    value={editor.values.dueDate ?? ""}
                    onChange={(e) => setValue("dueDate", e.target.value)} />
                </label>
              )}
              {editorConfig.statuses && (
                <div>
                  <span className={labelCls}>Situação</span>
                  <Dropdown ariaLabel="Situação" className="mt-1 w-full"
                    value={editor.values.status ?? ""}
                    options={editorConfig.statuses}
                    onChange={(v) => setValue("status", v)} />
                </div>
              )}
              {(editorConfig.meta ?? []).map((field) => (
                <div key={field.key}>
                  {field.type === "checkbox" ? (
                    <label className="flex min-h-11 items-center gap-2 text-sm font-extrabold">
                      <input type="checkbox" className="h-5 w-5"
                        checked={editor.checks[field.key] === true}
                        onChange={(e) => setEditor((old) => old ? {
                          ...old,
                          checks: { ...old.checks, [field.key]: e.target.checked },
                        } : old)} />
                      {field.label}
                    </label>
                  ) : field.type === "select" ? (
                    <>
                      <span className={labelCls}>{field.label}</span>
                      <Dropdown ariaLabel={field.label} className="mt-1 w-full"
                        value={editor.values[field.key] ?? ""}
                        options={field.options ?? []}
                        onChange={(v) => setValue(field.key, v)} />
                    </>
                  ) : field.type === "attachment"
                    || field.type === "client" || field.type === "dream" ? (
                    <>
                      <span className={labelCls}>{field.label}</span>
                      <Dropdown ariaLabel={field.label} className="mt-1 w-full"
                        value={editor.values[field.key] ?? ""}
                        options={[
                          { value: "", label: "Nenhum" },
                          ...(field.type === "attachment"
                            ? (data?.attachments ?? []).map((a) => ({
                              value: String(a.id), label: a.filename }))
                            : field.type === "client"
                              ? recordsOf("client").map((r) => ({
                                value: String(r.id), label: r.title }))
                              : recordsOf("dream_goal").map((r) => ({
                                value: String(r.id), label: r.title }))),
                        ]}
                        onChange={(v) => setValue(field.key, v)} />
                    </>
                  ) : (
                    <label className={labelCls}>{field.label}
                      <input className={inputCls}
                        inputMode={field.type === "text" || field.type === "people"
                          ? "text" : "decimal"}
                        value={editor.values[field.key] ?? ""}
                        onChange={(e) => setValue(field.key, e.target.value)} />
                    </label>
                  )}
                  {field.hint && (
                    <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
                      {field.hint}
                    </p>
                  )}
                </div>
              ))}
              <label className={`${labelCls} sm:col-span-2`}>Observação
                <input className={inputCls} maxLength={500}
                  value={editor.values.note ?? ""}
                  onChange={(e) => setValue("note", e.target.value)} />
              </label>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="submit" className={btnPrimary}
                disabled={act.isPending}>
                <Check size={15} /> Salvar
              </button>
              <button type="button" className={btnGhost}
                onClick={() => setEditor(null)}>Cancelar</button>
            </div>
          </form>
        )}

        {data && tab === "inicio" && (
          <div className="space-y-6">
            {data.alerts.length > 0 && (
              <Section title="Alertas da expansão">
                <ul className="space-y-2">
                  {data.alerts.map((alert, index) => (
                    <li key={`${alert.kind}-${index}`}
                      className={`${cardCls} ${alert.severity === "urgente"
                        ? "border-[var(--amber)] bg-[var(--amber-soft)]" : ""}`}>
                      <strong>{alert.title}</strong>
                      <span className="block text-sm font-semibold text-[var(--dim)]">
                        {alert.detail}
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            <Section title="Juros compostos visual"
              hint="Veja a curva ano a ano: o que você colocou e o que o rendimento fez.">
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4">
                {([
                  ["initial", "Começo com (R$)"],
                  ["monthly", "Guardo por mês (R$)"],
                  ["rate", "Rendimento ao ano (%)"],
                  ["years", "Por quantos anos"],
                ] as const).map(([key, label]) => (
                  <label key={key} className={labelCls}>{label}
                    <input className={inputCls} inputMode="decimal"
                      value={compound[key]}
                      onChange={(e) => setCompound((old) => ({
                        ...old, [key]: e.target.value }))} />
                  </label>
                ))}
              </div>
              {compoundResult && (
                <>
                  <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                    <Stat label="No fim" value={fmt(compoundResult.finalCents)} />
                    <Stat label="Você colocou" value={fmt(compoundResult.contributedCents)} />
                    <Stat label="Rendimento" value={fmt(compoundResult.gainCents)} />
                  </div>
                  <Bars rows={compoundResult.series.map((row) => ({
                    label: row.month === 0 ? "Hoje" : `${row.month / 12} ano(s)`,
                    value: row.balanceCents,
                  }))} format={fmt} />
                </>
              )}
            </Section>

            <Section title="Financiamento SAC x Price"
              hint="SAC começa com parcela maior e cai; Price mantém a parcela. Compare o total de juros.">
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                {([
                  ["principal", "Valor financiado (R$)"],
                  ["rate", "Taxa ao ano (%)"],
                  ["years", "Prazo (anos)"],
                ] as const).map(([key, label]) => (
                  <label key={key} className={labelCls}>{label}
                    <input className={inputCls} inputMode="decimal"
                      value={fin[key]}
                      onChange={(e) => setFin((old) => ({
                        ...old, [key]: e.target.value }))} />
                  </label>
                ))}
              </div>
              {financingResults && (
                <div className="grid gap-3 sm:grid-cols-2">
                  {([["SAC", financingResults.sac],
                    ["Price", financingResults.price]] as const).map(([name, result]) => (
                    <div key={name} className={cardCls}>
                      <h4 className="font-black">{name}</h4>
                      <dl className="mt-2 space-y-1 text-sm font-semibold">
                        <div className="flex justify-between"><dt>Primeira parcela</dt><dd className="num font-black">{fmt(result.firstPaymentCents)}</dd></div>
                        <div className="flex justify-between"><dt>Última parcela</dt><dd className="num font-black">{fmt(result.lastPaymentCents)}</dd></div>
                        <div className="flex justify-between"><dt>Total pago</dt><dd className="num font-black">{fmt(result.totalPaidCents)}</dd></div>
                        <div className="flex justify-between"><dt>Juros no total</dt><dd className="num font-black">{fmt(result.totalInterestCents)}</dd></div>
                      </dl>
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <Section title="Comparador de cartões por benefício"
              hint={`Pelo seu gasto médio no crédito dos últimos 90 dias (${fmt(data.monthlyCardSpendCents)}/mês): cashback + pontos + benefícios − anuidade.`}
              action={addButton("card_offer", "Comparar outro cartão")}>
              {data.cards.length > 0 && (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Seus cartões cadastrados: {data.cards.map((c) => c.name).join(", ")}.
                  Cadastre os benefícios deles (e de ofertas) para comparar.
                </p>
              )}
              {data.cardOffers.length ? (
                <ul className="space-y-2">
                  {data.cardOffers.map((offer, index) => (
                    <li key={offer.id} className={cardCls}>
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{index === 0 ? "Melhor para você: " : ""}{offer.title}</strong>
                        <span className="num font-black">
                          {fmt(offer.netBenefitCents)}/ano líquido
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                        Cashback {fmt(offer.cashbackCents)} · pontos {offer.points.toLocaleString("pt-BR")}
                        {" "}({fmt(offer.pointsValueCents)}) · benefícios {fmt(offer.benefitsCents)}
                        {" "}· anuidade −{fmt(offer.annualFeeCents)} ·
                        retorno {offer.effectiveReturnPercent.toFixed(2).replace(".", ",")}% do gasto
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Nenhum cartão em comparação ainda.
                </p>
              )}
              {recordList("card_offer", "")}
            </Section>

            <Section title="Milhas e pontos"
              hint="Saldo, valor estimado e alerta antes de vencer (90 dias)."
              action={addButton("miles", "Adicionar programa")}>
              {data.miles.length > 0 && (
                <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                  <Stat label="Programas" value={String(data.miles.length)} />
                  <Stat label="Valor estimado"
                    value={fmt(data.miles.reduce((s, m) =>
                      s + m.estimatedValueCents, 0))} />
                  <Stat label="Vencendo em 90 dias"
                    value={String(data.miles.filter((m) =>
                      m.daysLeft !== null && m.daysLeft <= 90
                      && m.status === "ativo").length)} />
                </div>
              )}
              {recordList("miles", "Nenhum programa de milhas cadastrado.", (record) => (
                  <button type="button" className={btnSmall}
                    onClick={() => toggleRecord(record)}>
                    {record.status === "usado" ? "Reativar" : "Marcar usado"}
                  </button>
                ))}
            </Section>
          </div>
        )}

        {data && tab === "diaadia" && (
          <div className="space-y-6">
            <Section title="Viagem: orçamento por dia"
              hint="Das suas viagens do modo viagem: quanto pode gastar por dia sem estourar.">
              {data.trips.length ? (
                <ul className="space-y-2">
                  {data.trips.map((trip) => (
                    <li key={trip.id} className={cardCls}>
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{trip.name}{trip.destination ? ` · ${trip.destination}` : ""}</strong>
                        <span className="num font-black">
                          {fmt(trip.daily.safePerDayCents)}/dia seguro
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                        Orçamento {fmt(trip.budgetCents)} · gasto {fmt(trip.spentCents)}
                        {" "}· pendente {fmt(trip.pendingCents)} · resta {fmt(trip.remainingCents)}
                        {" "}· {trip.daily.totalDays} dia(s), orçamento de {fmt(trip.daily.budgetPerDayCents)}/dia
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Nenhuma viagem no modo viagem ainda. Crie uma em Mais ações → Modo viagem
                  ou guarde no cofrinho abaixo.
                </p>
              )}
            </Section>

            <Section title="Cofrinho de viagem compartilhado"
              hint="Meta da viagem com contribuições de cada pessoa registradas aqui — sem movimentar dinheiro de verdade."
              action={addButton("travel_pot", "Novo cofrinho")}>
              {recordList("travel_pot", "Nenhum cofrinho de viagem ainda.", (record) => {
                  const contributions = Array.isArray(record.meta.contributions)
                    ? record.meta.contributions : [];
                  const total = contributions.reduce<number>((s, item) => {
                    const row = item as { amountCents?: unknown };
                    return s + (typeof row.amountCents === "number"
                      ? row.amountCents : 0);
                  }, 0);
                  return (
                    <span className="num text-sm font-black">
                      {fmt(total)} de {fmt(record.amountCents)}
                    </span>
                  );
                })}
            </Section>

            <Section title="Lista de compras inteligente"
              hint={`Falta comprar: ${data.shopping.pendingCount} item(ns), ${fmt(data.shopping.pendingCents)} estimados. Já comprado: ${fmt(data.shopping.boughtCents)}.`}
              action={addButton("shopping_item", "Adicionar item")}>
              {recordList("shopping_item", "Lista vazia. Adicione o que falta em casa.", (record) => (
                  <button type="button" className={btnSmall}
                    onClick={() => toggleRecord(record)}>
                    {record.status === "comprado" ? "Voltar à lista" : "Comprei"}
                  </button>
                ))}
            </Section>

            <Section title="Preços anotados e histórico"
              hint="Anote o preço onde viu: o Meryw mostra a loja mais barata por unidade e quanto o produto subiu."
              action={addButton("price_obs", "Anotar preço")}>
              {data.shopping.products.length > 0 && (
                <ul className="space-y-2">
                  {data.shopping.products.map((product) => (
                    <li key={product.title} className={cardCls}>
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{product.title}</strong>
                        <span className="num font-black">
                          melhor {fmt(product.bestUnitCents)}/un.
                          {product.bestStore ? ` em ${product.bestStore}` : ""}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                        Último {fmt(product.latestCents)}
                        {product.latestStore ? ` em ${product.latestStore}` : ""}
                        {" "}· média {fmt(product.averageUnitCents)}/un. ·
                        variação {product.changePercent >= 0 ? "+" : ""}
                        {product.changePercent.toFixed(1).replace(".", ",")}%
                        {" "}em {product.observations} anotação(ões)
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {recordList("price_obs", "Nenhum preço anotado ainda.")}
            </Section>

            <Section title="Carro: combustível, custo por km e manutenção"
              hint="Consumo calculado entre tanques cheios; custo por km pelo total abastecido no período."
              action={(
                <span className="flex flex-wrap gap-2 max-sm:w-full">
                  {addButton("fuel", "Abasteci")}
                  {addButton("maintenance", "Nova manutenção")}
                </span>
              )}>
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4">
                <Stat label="Consumo"
                  value={data.car.consumptionKmPerLiter
                    ? `${data.car.consumptionKmPerLiter.toFixed(1).replace(".", ",")} km/L`
                    : "—"}
                  hint="entre tanques cheios" />
                <Stat label="Custo por km"
                  value={data.car.fuelCostPerKmCents !== null
                    ? fmt(Math.round(data.car.fuelCostPerKmCents)) : "—"} />
                <Stat label="Distância registrada"
                  value={`${Math.round(data.car.distanceKm).toLocaleString("pt-BR")} km`} />
                <Stat label="Combustível no período" value={fmt(data.car.fuelCents)} />
              </div>
              {data.car.maintenanceAlerts.length > 0 && (
                <ul className="space-y-2">
                  {data.car.maintenanceAlerts.map((item) => (
                    <li key={item.id}
                      className={`${cardCls} ${item.urgent ? "border-[var(--amber)] bg-[var(--amber-soft)]" : ""}`}>
                      <strong>{item.title}</strong>
                      <span className="block text-sm font-semibold text-[var(--dim)]">
                        {item.dueDate ? `Vence em ${dateLabel(item.dueDate)}` : "Sem data"}
                        {item.kmLeft !== null
                          ? ` · faltam ${Math.round(item.kmLeft).toLocaleString("pt-BR")} km` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {recordList("fuel", "Nenhum abastecimento registrado.")}
              {recordList("maintenance", "Nenhuma manutenção programada.", (record) => (
                  <button type="button" className={btnSmall}
                    onClick={() => toggleRecord(record)}>
                    {record.status === "feito" ? "Reabrir" : "Fiz"}
                  </button>
                ))}
            </Section>

            <Section title="Contas da casa e divisão automática"
              hint={`Total mensal ${fmt(data.house.monthlyCents)} (${fmt(data.house.annualCents)}/ano), dividido entre quem mora junto.`}
              action={addButton("house_bill", "Nova conta")}>
              {data.house.people.length > 0 && (
                <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                  {data.house.people.map((personRow) => (
                    <Stat key={personRow.name} label={personRow.name}
                      value={`${fmt(personRow.amountCents)}/mês`} />
                  ))}
                </div>
              )}
              {data.house.bills.length > 0 && (
                <ul className="space-y-2">
                  {data.house.bills.map((bill) => (
                    <li key={bill.id} className={cardCls}>
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{bill.title}</strong>
                        <span className="num font-black">{fmt(bill.amountCents)}/mês</span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                        Próximo vencimento {dateLabel(bill.nextDueDate)} ·{" "}
                        {bill.shares.map((share) =>
                          `${share.name} ${fmt(share.amountCents)}`).join(" · ")}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {recordList("house_bill", "Nenhuma conta da casa cadastrada.", (record) => (
                  <button type="button" className={btnSmall}
                    onClick={() => toggleRecord(record)}>
                    {record.status === "pausada" ? "Reativar" : "Pausar"}
                  </button>
                ))}
            </Section>
          </div>
        )}

        {data && tab === "habitos" && (
          <div className="space-y-6">
            <Section title="Gasto por dia da semana"
              hint={data.patterns.peakWeekday
                ? `Seu dia mais caro é ${data.patterns.peakWeekday.label.toLowerCase()}.`
                : undefined}>
              <Bars rows={data.patterns.weekdays.map((row) => ({
                label: row.label, value: row.totalCents,
              }))} format={fmt} />
            </Section>

            <Section title="Hora em que você mais gasta"
              hint="Pela hora em que o lançamento foi registrado no painel (fuso de São Paulo) e pelos gastos com humor anotados. Lançamento importado pode não refletir a hora da compra.">
              <Bars rows={data.patterns.hours
                .filter((row) => row.count > 0)
                .map((row) => ({
                  label: `${String(row.hour).padStart(2, "0")}h`,
                  value: row.totalCents,
                }))} format={fmt} />
              {data.patterns.peakHour && data.patterns.peakHour.count > 0 && (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Pico às {String(data.patterns.peakHour.hour).padStart(2, "0")}h
                  {" "}({fmt(data.patterns.peakHour.totalCents)} registrados).
                </p>
              )}
            </Section>

            <Section title="Detector de gastos impulsivos"
              hint={`Últimos 90 dias: compras bem acima da sua despesa típica (${fmt(data.patterns.medianExpenseCents)}), de noite, no fim de semana ou repetidas. É um sinal para olhar, não um julgamento.`}>
              {data.patterns.impulsive.length ? (
                <>
                  <p className="text-sm font-bold">
                    {data.patterns.impulsive.length} gasto(s) sinalizado(s),
                    somando {fmt(data.patterns.impulsiveCents)}.
                  </p>
                  <ul className="space-y-2">
                    {data.patterns.impulsive.map((tx) => (
                      <li key={tx.id} className={cardCls}>
                        <div className="flex flex-wrap justify-between gap-2">
                          <strong>{tx.description || tx.categoryName}</strong>
                          <span className="num font-black">{fmt(tx.amountCents)}</span>
                        </div>
                        <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                          {dateLabel(tx.date)} · {tx.categoryName} · {tx.reasons.join(", ")}
                        </p>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Nada sinalizado nos últimos 90 dias.
                </p>
              )}
            </Section>

            <Section title="Desafios"
              hint="52 semanas, sem delivery ou guardar o troco — avance um passo por vez."
              action={addButton("challenge", "Novo desafio")}>
              {data.habits.challenges.length > 0 && (
                <ul className="space-y-2">
                  {data.habits.challenges.map((challenge) => (
                    <li key={challenge.id} className={cardCls}>
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{challenge.title}</strong>
                        <span className="num font-black">
                          {challenge.progressPercent.toFixed(0)}%
                        </span>
                      </div>
                      <div className="mt-2 h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                        <div className="h-full rounded-full bg-[var(--brand)]"
                          style={{ width: `${challenge.progressPercent}%` }} />
                      </div>
                      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                        {challenge.completedUnits}/{challenge.targetUnits} passo(s)
                        {" "}· guardado {fmt(challenge.progressCents)}
                        {challenge.targetCents
                          ? ` de ${fmt(challenge.targetCents)}` : ""}
                        {challenge.nextAmountCents
                          ? ` · próxima semana ${fmt(challenge.nextAmountCents)}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {recordList("challenge", "Nenhum desafio ainda.")}
            </Section>

            <Section title="Arredondamento automático e cofre"
              hint="Cada compra do mês arredondada para cima: o troco vira economia no cofre. Aplicar só registra — não move dinheiro de verdade."
              action={(
                <span className="flex flex-wrap gap-2 max-sm:w-full">
                  {addButton("roundup_setting", "Configurar")}
                  <button type="button" className={btnPrimary}
                    disabled={act.isPending
                      || data.habits.roundup.appliedThisMonth
                      || data.habits.roundup.potentialCents <= 0}
                    onClick={() => run(() => api.expansionAction({
                      token, operation: "apply_roundup",
                    }), "Arredondamentos aplicados ao cofre.")}>
                    <PiggyBank size={15} /> Aplicar {fmt(data.habits.roundup.potentialCents)}
                  </button>
                </span>
              )}>
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                <Stat label="Troco deste mês"
                  value={fmt(data.habits.roundup.potentialCents)}
                  hint={`arredondando para ${fmt(data.habits.roundup.stepCents)}`} />
                <Stat label="Cofre de arredondamentos"
                  value={fmt(data.habits.roundup.vaultCents)} />
                <Stat label="Situação"
                  value={data.habits.roundup.appliedThisMonth
                    ? "Aplicado neste mês"
                    : data.habits.roundup.enabled ? "Ligado" : "Desligado"}
                  hint={data.habits.roundup.goalTitle || undefined} />
              </div>
              {recordList("roundup_entry", "Nenhum arredondamento aplicado ainda.")}
            </Section>

            <Section title="Metas por categoria de sonho"
              hint="Viagem, casa, carro, curso… cada sonho com quanto falta guardar por mês."
              action={addButton("dream_goal", "Novo sonho")}>
              {data.habits.dreams.length > 0 && (
                <ul className="space-y-2">
                  {data.habits.dreams.map((dream) => (
                    <li key={dream.id} className={cardCls}>
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{dream.title}
                          {dream.category ? ` · ${dream.category}` : ""}</strong>
                        <span className="num font-black">
                          {fmt(dream.currentCents)} de {fmt(dream.targetCents)}
                        </span>
                      </div>
                      <div className="mt-2 h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                        <div className="h-full rounded-full bg-[var(--accent)]"
                          style={{ width: `${dream.progressPercent}%` }} />
                      </div>
                      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                        Faltam {fmt(dream.remainingCents)}
                        {dream.dueDate
                          ? ` · guardar ${fmt(dream.monthlyNeededCents)}/mês até ${dateLabel(dream.dueDate)}`
                          : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {recordList("dream_goal", "Nenhum sonho cadastrado ainda.")}
            </Section>
          </div>
        )}

        {data && tab === "patrimonio" && (
          <div className="space-y-6">
            <Section title="Linha do tempo e foto mensal do patrimônio"
              hint="Saldo acumulado dos lançamentos mês a mês; a foto guarda saldo + caixinhas + carteira do dia."
              action={(
                <button type="button" className={btnPrimary}
                  disabled={act.isPending}
                  onClick={() => run(() => api.expansionAction({
                    token, operation: "snapshot",
                  }), "Foto do patrimônio guardada.")}>
                  <Target size={15} /> Tirar foto de hoje
                </button>
              )}>
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4">
                <Stat label="Saldo do painel" value={fmt(data.balanceCents)} />
                <Stat label="Caixinhas (informado)" value={fmt(data.caixinhasCents)} />
                <Stat label="Carteira manual" value={fmt(data.wallet.walletCents)} />
                <Stat label="Total acompanhado"
                  value={fmt(data.wealth.currentTotalCents)} />
              </div>
              {data.wealth.timeline.length > 0 && (
                <Bars rows={data.wealth.timeline.slice(-18).map((row) => ({
                  label: monthLabel(row.month), value: row.balanceCents,
                }))} format={fmt} />
              )}
              {data.wealth.snapshots.length > 0 && (
                <ul className="space-y-2">
                  {data.wealth.snapshots.slice().reverse().map((snapshot) => (
                    <li key={snapshot.id} className={cardCls}>
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{snapshot.title}</strong>
                        <span className="num font-black">{fmt(snapshot.totalCents)}</span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                        Saldo {fmt(snapshot.balanceCents)} · caixinhas {fmt(snapshot.caixinhasCents)}
                        {" "}· carteira {fmt(snapshot.walletCents)}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {recordList("wealth_snapshot", "Nenhuma foto guardada. Tire a primeira hoje.")}
            </Section>

            <Section title="Inflação pessoal e poder de compra"
              hint="Sua inflação vem dos preços que você anotou (mesmo produto, primeira x última anotação) — não é o IPCA oficial.">
              <div className="grid gap-3 sm:grid-cols-2">
                <Stat label="Sua cesta de preços"
                  value={data.wealth.personalInflationPercent === null
                    ? "—"
                    : `${data.wealth.personalInflationPercent >= 0 ? "+" : ""}${data.wealth.personalInflationPercent.toFixed(1).replace(".", ",")}%`}
                  hint={data.wealth.basket.length
                    ? `${data.wealth.basket.length} produto(s) comparados`
                    : "anote o mesmo produto duas vezes"} />
                <div className={cardCls}>
                  <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                    {([
                      ["amount", "Valor hoje (R$)"],
                      ["inflation", "Inflação ao ano (%)"],
                      ["years", "Anos"],
                    ] as const).map(([key, label]) => (
                      <label key={key} className={labelCls}>{label}
                        <input className={inputCls} inputMode="decimal"
                          value={power[key]}
                          onChange={(e) => setPower((old) => ({
                            ...old, [key]: e.target.value }))} />
                      </label>
                    ))}
                  </div>
                  {powerResult && (
                    <p className="mt-3 text-sm font-bold">
                      Para comprar o mesmo daqui a {powerResult.years} ano(s),
                      precisaria de {fmt(powerResult.futureNeededCents)}.
                      Guardado parado, esse valor compraria o equivalente a{" "}
                      {fmt(powerResult.futureAmountInTodayCents)} de hoje
                      (−{powerResult.lossPercent.toFixed(1).replace(".", ",")}%).
                    </p>
                  )}
                </div>
              </div>
              {data.wealth.basket.length > 0 && (
                <ul className="space-y-1 text-sm font-semibold">
                  {data.wealth.basket.map((item) => (
                    <li key={item.title} className="flex justify-between gap-2">
                      <span className="min-w-0">{item.title}</span>
                      <span className="num shrink-0 font-black">
                        {item.changePercent >= 0 ? "+" : ""}
                        {item.changePercent.toFixed(1).replace(".", ",")}%
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Renda passiva necessária"
              hint="Quanto capital renderia a renda mensal que você quer, sem gastar o principal.">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={labelCls}>Renda mensal desejada (R$)
                  <input className={inputCls} inputMode="decimal"
                    value={passive.monthly}
                    onChange={(e) => setPassive((old) => ({
                      ...old, monthly: e.target.value }))} />
                </label>
                <label className={labelCls}>Rendimento ao ano (%)
                  <input className={inputCls} inputMode="decimal"
                    value={passive.rate}
                    onChange={(e) => setPassive((old) => ({
                      ...old, rate: e.target.value }))} />
                </label>
              </div>
              {passiveResult && (
                <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                  <Stat label="Capital necessário"
                    value={fmt(passiveResult.requiredCapitalCents)} />
                  <Stat label="Você já tem (caixinhas + carteira)"
                    value={fmt(passiveResult.currentCapitalCents)}
                    hint={`${passiveResult.progressPercent.toFixed(1).replace(".", ",")}% do caminho`} />
                  <Stat label="Renda de hoje com esse capital"
                    value={`${fmt(passiveResult.currentMonthlyIncomeCents)}/mês`}
                    hint={`faltam ${fmt(passiveResult.missingCents)}`} />
                </div>
              )}
            </Section>

            <Section title="Carteira de investimentos manual"
              hint="Cadastre onde está cada investimento. Rentabilidade, alocação ideal x atual e rebalanceamento saem daqui."
              action={addButton("wallet_asset", "Adicionar investimento")}>
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4">
                <Stat label="Carteira" value={fmt(data.wallet.walletCents)} />
                <Stat label="Investido" value={fmt(data.wallet.investedCents)} />
                <Stat label="Ganho"
                  value={`${fmt(data.wallet.gainCents)} (${data.wallet.gainPercent.toFixed(1).replace(".", ",")}%)`} />
                <Stat label="Com caixinhas"
                  value={fmt(data.wallet.totalWithCaixinhasCents)} />
              </div>
              {data.caixinhas.length > 0 && (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Caixinhas: {data.caixinhas.map((c) =>
                    `${c.name} ${fmt(c.netCents)}`).join(" · ")}.
                  O rendimento estimado de cada uma fica na tela de Caixinhas.
                </p>
              )}
              <label className={`${labelCls} sm:max-w-xs`}>
                Aporte novo para rebalancear (R$, opcional)
                <input className={inputCls} inputMode="decimal"
                  value={walletContribution}
                  onChange={(e) => setWalletContribution(e.target.value)} />
              </label>
              {data.wallet.allocation.length > 0 && (
                <>
                  <p className="text-sm font-semibold text-[var(--dim)]">
                    Alocação ideal somada: {data.wallet.targetTotalPercent.toFixed(0)}%
                    {Math.abs(data.wallet.targetTotalPercent - 100) > 0.5
                      ? " — ajuste os percentuais das linhas para fechar 100%." : "."}
                    {" "}Rebalanceamento considera o aporte informado acima
                    ({fmt(parseMoneyToCents(walletContribution) ?? 0)}): positivo = comprar/aportar,
                    negativo = reduzir.
                  </p>
                  <ul className="space-y-2">
                    {data.wallet.allocation.map((row) => {
                      const contribution = parseMoneyToCents(walletContribution) ?? 0;
                      const targetCents = Math.round(
                        (data.wallet.totalWithCaixinhasCents + contribution)
                        * row.targetPercent / 100);
                      const rebalance = targetCents - row.currentCents;
                      return (
                        <li key={row.name} className={cardCls}>
                          <div className="flex flex-wrap justify-between gap-2">
                            <strong>{row.name}</strong>
                            <span className="num font-black">{fmt(row.currentCents)}</span>
                          </div>
                          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                            Atual {row.currentPercent.toFixed(1).replace(".", ",")}%
                            {" "}· ideal {row.targetPercent.toFixed(1).replace(".", ",")}%
                            {" "}· diferença {row.differencePercent >= 0 ? "+" : ""}
                            {row.differencePercent.toFixed(1).replace(".", ",")} p.p.
                            {" "}· rebalancear {rebalance >= 0 ? "+" : "−"}{fmt(Math.abs(rebalance))}
                            {row.investedCents > 0
                              ? ` · ganho ${fmt(row.gainCents)}` : ""}
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              {recordList("wallet_asset", "Carteira vazia. Adicione seu primeiro investimento.")}
            </Section>

            <Section title="Dividendos e proventos"
              hint="Agenda do que vai pingar e quanto já pingou no ano."
              action={addButton("dividend", "Novo provento")}>
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                <Stat label="Recebido no ano"
                  value={fmt(data.wallet.dividends.receivedYearCents)}
                  hint={`${data.wallet.dividends.yieldOnWalletPercent.toFixed(2).replace(".", ",")}% da carteira`} />
                <Stat label="A receber" value={fmt(data.wallet.dividends.upcomingCents)} />
                <Stat label="Recebido no total"
                  value={fmt(data.wallet.dividends.receivedTotalCents)} />
              </div>
              {data.wallet.dividends.upcoming.length > 0 && (
                <ul className="space-y-2">
                  {data.wallet.dividends.upcoming.map((item) => (
                    <li key={item.id} className={cardCls}>
                      <div className="flex flex-wrap justify-between gap-2">
                        <strong>{item.title}</strong>
                        <span className="num font-black">{fmt(item.amountCents)}</span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                        {item.date ? dateLabel(item.date) : "Sem data"}
                        {item.daysLeft !== null
                          ? ` · em ${item.daysLeft} dia(s)` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
              {recordList("dividend", "Nenhum provento registrado.", (record) => (
                  <button type="button" className={btnSmall}
                    onClick={() => toggleRecord(record)}>
                    {record.status === "recebido" ? "Voltar a previsto" : "Recebi"}
                  </button>
                ))}
            </Section>
          </div>
        )}

        {data && tab === "trabalho" && (
          <div className="space-y-6">
            <Section title={`Imposto de renda ${data.taxMei.year}: organizador`}
              hint="Documentos e deduções guardados durante o ano para não caçar papel na declaração. Estimativa de organização — confira as regras oficiais do ano."
              action={(
                <span className="flex flex-wrap gap-2 max-sm:w-full">
                  {addButton("ir_doc", "Documento/informe")}
                  {addButton("ir_deduction", "Dedução")}
                </span>
              )}>
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4">
                <Stat label="Receitas pagas no ano"
                  value={fmt(data.taxMei.incomeYearCents)} />
                <Stat label="Documentos guardados"
                  value={`${data.taxMei.documents.stored}/${data.taxMei.documents.total}`} />
                <Stat label="Faltando guardar"
                  value={String(data.taxMei.documents.pending)} />
                <Stat label="Deduções anotadas"
                  value={fmt(data.taxMei.deductionsCents)} />
              </div>
              {data.taxMei.deductionsByType.length > 0 && (
                <Bars rows={data.taxMei.deductionsByType.map((row) => ({
                  label: row.name, value: row.amountCents,
                }))} format={fmt} />
              )}
              {recordList("ir_doc", "Nenhum informe/documento anotado. Comece pelo informe de rendimentos.", (record) => (
                  <button type="button" className={btnSmall}
                    onClick={() => toggleRecord(record)}>
                    {record.status === "guardado" ? "Reabrir" : "Guardei"}
                  </button>
                ))}
              {recordList("ir_deduction", "Nenhuma dedução anotada (saúde, educação, previdência…).")}
            </Section>

            <Section title="IR: simplificado x completo"
              hint="Comparação com parâmetros editáveis: desconto simplificado (percentual e teto) contra suas deduções anotadas, com alíquota efetiva estimada. Não é apuração oficial.">
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4">
                <label className={labelCls}>Renda tributável no ano (R$)
                  <input className={inputCls} inputMode="decimal"
                    placeholder={centsToInput(data.taxMei.incomeYearCents)}
                    value={irCalc.income}
                    onChange={(e) => setIrCalc((old) => ({
                      ...old, income: e.target.value }))} />
                </label>
                <label className={labelCls}>Desconto simplificado (%)
                  <input className={inputCls} inputMode="decimal"
                    value={irCalc.discountPercent}
                    onChange={(e) => setIrCalc((old) => ({
                      ...old, discountPercent: e.target.value }))} />
                </label>
                <label className={labelCls}>Teto do desconto (R$)
                  <input className={inputCls} inputMode="decimal"
                    value={irCalc.cap}
                    onChange={(e) => setIrCalc((old) => ({
                      ...old, cap: e.target.value }))} />
                </label>
                <label className={labelCls}>Alíquota efetiva estimada (%)
                  <input className={inputCls} inputMode="decimal"
                    value={irCalc.rate}
                    onChange={(e) => setIrCalc((old) => ({
                      ...old, rate: e.target.value }))} />
                </label>
              </div>
              {irResult && (
                <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                  <Stat label="Simplificado"
                    value={fmt(irResult.simplifiedTaxCents)}
                    hint={`base ${fmt(irResult.simplifiedBaseCents)} · desconto ${fmt(irResult.simplifiedDiscountCents)}`} />
                  <Stat label="Completo"
                    value={fmt(irResult.completeTaxCents)}
                    hint={`base ${fmt(irResult.completeBaseCents)} · deduções ${fmt(data.taxMei.deductionsCents)}`} />
                  <Stat label="Melhor nesta estimativa"
                    value={irResult.best === "simplificado"
                      ? "Simplificado" : "Completo"}
                    hint={`economia estimada de ${fmt(irResult.savingCents)}`} />
                </div>
              )}
            </Section>

            <Section title="MEI: DAS, limite e faturamento"
              hint="Limite e DAS são editáveis por você — confira os valores oficiais vigentes. Faturamento soma os registros MEI e recebíveis recebidos."
              action={(
                <span className="flex flex-wrap gap-2 max-sm:w-full">
                  {addButton("mei_profile", "Configurar MEI")}
                  {addButton("mei_revenue", "Faturamento")}
                </span>
              )}>
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4">
                <Stat label="Faturado no ano" value={fmt(data.taxMei.mei.revenueCents)}
                  hint={data.taxMei.mei.activity || undefined} />
                <Stat label="Limite informado"
                  value={data.taxMei.mei.annualLimitCents
                    ? fmt(data.taxMei.mei.annualLimitCents) : "—"}
                  hint={`${data.taxMei.mei.usedPercent.toFixed(1).replace(".", ",")}% usado`} />
                <Stat label="Projeção do ano"
                  value={fmt(data.taxMei.mei.projectedCents)}
                  hint={`${data.taxMei.mei.projectedUsedPercent.toFixed(0)}% do limite`} />
                <Stat label="DAS restante no ano"
                  value={fmt(data.taxMei.mei.dasRemainingCents)}
                  hint={`${data.taxMei.mei.dasPaidMonths}/12 pagos · ${fmt(data.taxMei.mei.dasCents)}/mês`} />
              </div>
              {data.taxMei.mei.annualLimitCents > 0 && (
                <div className="h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]"
                  role="img"
                  aria-label={`Limite MEI ${data.taxMei.mei.usedPercent.toFixed(0)}% usado`}>
                  <div className={`h-full rounded-full ${
                    data.taxMei.mei.usedPercent >= 90
                      ? "bg-[var(--amber)]" : "bg-[var(--brand)]"}`}
                    style={{ width: `${Math.min(100, data.taxMei.mei.usedPercent)}%` }} />
                </div>
              )}
              {recordList("mei_revenue", "Nenhum faturamento MEI registrado neste ano.")}
            </Section>

            <Section title="Clientes e recebíveis"
              hint="Quem te deve, quanto e desde quando — com recibo simples em um toque."
              action={(
                <span className="flex flex-wrap gap-2 max-sm:w-full">
                  {addButton("client", "Novo cliente")}
                  {addButton("receivable", "Novo recebível")}
                </span>
              )}>
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4">
                <Stat label="Clientes ativos"
                  value={String(data.taxMei.clients.active)} />
                <Stat label="A receber"
                  value={fmt(data.taxMei.clients.openReceivablesCents)} />
                <Stat label="Vencido"
                  value={fmt(data.taxMei.clients.overdueCents)}
                  hint={`${data.taxMei.clients.overdueCount} valor(es)`} />
                <Stat label="Recebido no ano"
                  value={fmt(data.taxMei.clients.receivedYearCents)} />
              </div>
              {recordList("receivable", "Nenhum recebível ainda.", (record) => (
                  <>
                    <button type="button" className={btnSmall}
                      onClick={() => toggleRecord(record)}>
                      {record.status === "recebido" ? "Reabrir" : "Recebi"}
                    </button>
                    <button type="button" className={btnSmall}
                      onClick={() => issueReceipt(record)}>
                      <Receipt size={13} /> Recibo
                    </button>
                  </>
                ))}
              {recordList("client", "Nenhum cliente cadastrado.", (record) => (
                  <>
                    <button type="button" className={btnSmall}
                      onClick={() => toggleRecord(record)}>
                      {record.status === "inativo" ? "Reativar" : "Inativar"}
                    </button>
                    <button type="button" className={btnSmall}
                      onClick={() => {
                        const amount = parseMoneyToCents(
                          contrib[record.id] ?? "");
                        if (!amount) {
                          setError("Informe o valor no campo ao lado do cliente para emitir o recibo.");
                          return;
                        }
                        run(() => api.expansionAction({
                          token, id: record.id, operation: "receipt",
                          amountCents: amount,
                        }), "Recibo emitido.", (result) => {
                          const receipt = (result as {
                            receipt?: ExpansionReceiptOut }).receipt;
                          if (receipt) {
                            downloadBlob(receiptHtml(receipt),
                              `meryw-recibo-${receipt.number}.html`,
                              "text/html;charset=utf-8");
                          }
                        });
                      }}>
                      <Receipt size={13} /> Recibo
                    </button>
                    <input className={`${inputCls} mt-0 w-32`}
                      aria-label={`Valor do recibo para ${record.title}`}
                      placeholder="Valor (R$)" inputMode="decimal"
                      value={contrib[record.id] ?? ""}
                      onChange={(e) => setContrib((old) => ({
                        ...old, [record.id]: e.target.value }))} />
                  </>
                ))}
              {recordList("receipt", "Nenhum recibo emitido ainda.", (record) => (
                  <button type="button" className={btnSmall}
                    onClick={() => downloadBlob(receiptHtml({
                      number: typeof record.meta.number === "string"
                        ? record.meta.number : String(record.id),
                      issuer: typeof record.meta.issuer === "string"
                        ? record.meta.issuer : data.ownerName,
                      payer: typeof record.meta.payer === "string"
                        ? record.meta.payer : record.category,
                      service: typeof record.meta.service === "string"
                        ? record.meta.service : record.note,
                      amountCents: record.amountCents,
                      date: record.date ?? data.today,
                    }), `meryw-recibo-${String(record.meta.number ?? record.id)}.html`,
                    "text/html;charset=utf-8")}>
                    <Download size={13} /> Baixar de novo
                  </button>
                ))}
            </Section>
          </div>
        )}

        {data && tab === "humor" && (
          <div className="space-y-6">
            <Section title="Humor x gasto"
              hint="Anote como você estava quando gastou. Com o tempo, o padrão aparece: média por humor, impulso e hora."
              action={(
                <span className="flex flex-wrap gap-2 max-sm:w-full">
                  {addButton("mood_entry", "Anotar gasto")}
                  {addButton("mood_budget", "Teto por humor")}
                </span>
              )}>
              <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
                {data.mood.rows.filter((row) => row.count > 0
                  || row.budgetCents > 0).map((row) => (
                  <div key={row.mood} className={cardCls}>
                    <p className="font-black capitalize">{row.mood}</p>
                    <p className="num mt-1 text-lg font-black">
                      {fmt(row.averageCents)} <span className="text-xs font-bold text-[var(--dim)]">em média</span>
                    </p>
                    <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                      {row.count} gasto(s) · total {fmt(row.totalCents)}
                      {" "}· impulso {row.impulseCount}
                      {" "}· neste mês {fmt(row.monthCents)}
                      {row.budgetCents > 0
                        ? ` de ${fmt(row.budgetCents)} (${row.budgetUsedPercent.toFixed(0)}%)`
                        : ""}
                    </p>
                    {row.budgetCents > 0 && (
                      <div className="mt-2 h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                        <div className={`h-full rounded-full ${
                          row.budgetUsedPercent >= 90
                            ? "bg-[var(--amber)]" : "bg-[var(--brand)]"}`}
                          style={{ width: `${Math.min(100, row.budgetUsedPercent)}%` }} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {data.mood.entries === 0 && (
                <p className="text-sm font-semibold text-[var(--dim)]">
                  Nenhum gasto com humor anotado ainda.
                </p>
              )}
              {recordList("mood_entry", "")}
              {recordList("mood_budget", "")}
            </Section>

            <Section title="Retrospectiva anual compartilhável"
              hint="Resumo do ano para copiar, baixar ou compartilhar — só sai daqui se você tocar. Confira os valores antes de enviar para alguém.">
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <span className={labelCls}>Ano</span>
                  <Dropdown ariaLabel="Ano da retrospectiva" className="mt-1"
                    value={retroYear || data.today.slice(0, 4)}
                    options={data.retrospectiveYears.map((year) => ({
                      value: year, label: year }))}
                    onChange={loadRetrospective} />
                </div>
                <button type="button" className={btnGhost}
                  onClick={() => {
                    void navigator.clipboard?.writeText(retrospectiveText())
                      .then(() => showNotice?.("Retrospectiva copiada."))
                      .catch(() => setError("Não consegui copiar neste aparelho."));
                  }}>
                  <Copy size={15} /> Copiar resumo
                </button>
                <button type="button" className={btnGhost}
                  onClick={() => {
                    const text = retrospectiveText();
                    if (navigator.share) {
                      void navigator.share({
                        title: `Retrospectiva ${retrospective?.year ?? ""}`,
                        text,
                      }).catch(() => undefined);
                    } else {
                      downloadBlob(text,
                        `meryw-retrospectiva-${retrospective?.year ?? "ano"}.txt`,
                        "text/plain;charset=utf-8");
                    }
                  }}>
                  <Share2 size={15} /> Compartilhar
                </button>
                <button type="button" className={btnGhost}
                  onClick={() => downloadBlob(retrospectiveText(),
                    `meryw-retrospectiva-${retrospective?.year ?? "ano"}.txt`,
                    "text/plain;charset=utf-8")}>
                  <Download size={15} /> Baixar
                </button>
              </div>
              {retrospective && (
                <>
                  <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-4">
                    <Stat label="Entrou" value={fmt(retrospective.incomeCents)} />
                    <Stat label="Saiu" value={fmt(retrospective.expenseCents)} />
                    <Stat label="Resultado" value={fmt(retrospective.netCents)}
                      hint={`sobra de ${retrospective.savedRatePercent.toFixed(1).replace(".", ",")}%`} />
                    <Stat label="Lançamentos pagos"
                      value={String(retrospective.count)}
                      hint={`média ${fmt(retrospective.averageMonthlyExpenseCents)}/mês`} />
                  </div>
                  {retrospective.months.length > 0 && (
                    <Bars rows={retrospective.months.map((row) => ({
                      label: monthLabel(row.month), value: row.netCents,
                    }))} format={fmt} />
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className={cardCls}>
                      <h4 className="font-black">Categorias campeãs</h4>
                      <ul className="mt-2 space-y-1 text-sm font-semibold">
                        {retrospective.topCategories.map((row) => (
                          <li key={row.name} className="flex justify-between gap-2">
                            <span className="min-w-0">{row.name}</span>
                            <span className="num shrink-0 font-black">{fmt(row.amountCents)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className={cardCls}>
                      <h4 className="font-black">Destaques</h4>
                      <ul className="mt-2 space-y-1 text-sm font-semibold">
                        {retrospective.bestMonth && (
                          <li>Melhor mês: {monthLabel(retrospective.bestMonth.month)}
                            {" "}({fmt(retrospective.bestMonth.netCents)})</li>
                        )}
                        {retrospective.hardestMonth && (
                          <li>Mês mais apertado: {monthLabel(retrospective.hardestMonth.month)}
                            {" "}({fmt(retrospective.hardestMonth.netCents)})</li>
                        )}
                        {retrospective.biggestExpense && (
                          <li>Maior gasto: {retrospective.biggestExpense.description}
                            {" "}({fmt(retrospective.biggestExpense.amountCents)})</li>
                        )}
                        <li>Caixinhas hoje: {fmt(retrospective.caixinhasCents)}</li>
                        <li>Carteira manual: {fmt(retrospective.walletCents)}</li>
                      </ul>
                    </div>
                  </div>
                </>
              )}
            </Section>
          </div>
        )}
      </div>
    </Modal>
  );
}
