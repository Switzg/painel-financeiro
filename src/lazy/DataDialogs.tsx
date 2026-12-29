/* Extraído de App.tsx para code-splitting (React.lazy): só baixa
   quando a tela/diálogo é aberto pela primeira vez. O código é o
   mesmo de antes; helpers compartilhados vêm de ../App. */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, Download, Search, Trash2, Upload } from "lucide-react";
import { type ApiResponse, type ImportEntry, type PaymentMethod, api } from "../api";
import { type Category, Dropdown, Modal, PAYMENT_METHODS, type Tx, type TxType, downloadBlob, fmt, fmtSigned, isCardPayment, monthLabel, monthShortLabel, paymentLabel, useAuth } from "../App";

type ExportRow = ApiResponse<typeof api, "exportTransactions">["rows"][number];


// Além das aspas, neutraliza fórmula de planilha: célula começando com
// =, +, -, @ (ou tab/CR) ganha um apóstrofo, para o Excel não executar
// descrição/categoria importada como fórmula.
const csvEscape = (s: string) => {
  const safe = /^[=+\-@\t\r]/.test(s.trimStart()) ? `'${s}` : s;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/* Além de escapar <>&", remove controles inválidos no XML 1.0
   (\u0000-\u0008, \u000B, \u000C, \u000E-\u001F, \uFFFE/\uFFFF):
   um só deles numa descrição faz o Excel recusar a planilha inteira. */
const xmlEscape = (s: string) => s
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const decimalComma = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
const dateBR = (date: string) => {
  const [y = "", m = "", d = ""] = date.split("-");
  return `${d}/${m}/${y}`;
};
const statusLabel = (r: ExportRow) => r.status === "pago"
  ? (r.type === "receita" ? "Recebido" : "Pago")
  : (r.type === "receita" ? "A receber" : "A pagar");
const parcelaLabel = (r: ExportRow) =>
  r.installmentTotal !== null && r.installmentCurrent !== null ? `${r.installmentCurrent}/${r.installmentTotal}` : "";

function exportTotals(rows: ExportRow[]) {
  const receitas = rows.filter((r) => r.type === "receita" && r.status === "pago").reduce((s, r) => s + r.amountCents, 0);
  const despesas = rows.filter((r) => r.type === "despesa" && r.status === "pago").reduce((s, r) => s + r.amountCents, 0);
  const aReceber = rows.filter((r) => r.type === "receita" && r.status === "pendente").reduce((s, r) => s + r.amountCents, 0);
  const aPagar = rows.filter((r) => r.type === "despesa" && r.status === "pendente").reduce((s, r) => s + r.amountCents, 0);
  return { receitas, despesas, aReceber, aPagar };
}

function buildCsv(rows: ExportRow[], periodLabel: string) {
  const t = exportTotals(rows);
  const lines = [
    `Meryw — Finanças pessoais — ${periodLabel}`,
    "",
    "Data;Tipo;Categoria;Descrição;Status;Parcela;Recorrente;Forma de pagamento;Cartão;Valor (R$)",
    ...rows.map((r) => [
      dateBR(r.date), r.type === "receita" ? "Receita" : "Despesa", csvEscape(r.categoryName),
      csvEscape(r.description), statusLabel(r), parcelaLabel(r), r.recurring ? "Sim" : "Não",
      csvEscape(r.paymentMethod ?? ""), csvEscape(r.cardLabel ?? ""),
      decimalComma(r.type === "receita" ? r.amountCents : -r.amountCents),
    ].join(";")),
    "",
    `Total de receitas (recebido);;;;;;;;;${decimalComma(t.receitas)}`,
    `Total de despesas (pago);;;;;;;;;${decimalComma(-t.despesas)}`,
    `Saldo realizado;;;;;;;;;${decimalComma(t.receitas - t.despesas)}`,
    `A receber (pendente);;;;;;;;;${decimalComma(t.aReceber)}`,
    `A pagar (pendente);;;;;;;;;${decimalComma(-t.aPagar)}`,
    `Saldo projetado;;;;;;;;;${decimalComma(t.receitas - t.despesas + t.aReceber - t.aPagar)}`,
  ];
  return "\uFEFF" + lines.join("\r\n");
}

function buildExcelXml(rows: ExportRow[], periodLabel: string) {
  const t = exportTotals(rows);
  const cell = (value: string, style = "") => `<Cell${style ? ` ss:StyleID="${style}"` : ""}><Data ss:Type="String">${xmlEscape(value)}</Data></Cell>`;
  const money = (cents: number, style = "money") =>
    `<Cell ss:StyleID="${style}"><Data ss:Type="Number">${(cents / 100).toFixed(2)}</Data></Cell>`;
  const empty = "<Cell/>".repeat(8);
  const body = rows.map((r) => `<Row>
    ${cell(dateBR(r.date))}${cell(r.type === "receita" ? "Receita" : "Despesa")}${cell(r.categoryName)}${cell(r.description)}${cell(statusLabel(r))}${cell(parcelaLabel(r))}${cell(r.recurring ? "Sim" : "Não")}${cell(r.paymentMethod ?? "")}${cell(r.cardLabel ?? "")}${money(r.type === "receita" ? r.amountCents : -r.amountCents, r.type === "receita" ? "moneyIn" : "moneyOut")}
  </Row>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
  <Style ss:ID="title"><Font ss:Bold="1" ss:Size="14" ss:Color="#0B2340"/></Style>
  <Style ss:ID="head"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0B2340" ss:Pattern="Solid"/></Style>
  <Style ss:ID="money"><NumberFormat ss:Format="R$ #,##0.00"/></Style>
  <Style ss:ID="moneyIn"><NumberFormat ss:Format="R$ #,##0.00"/><Font ss:Color="#0B7A6B"/></Style>
  <Style ss:ID="moneyOut"><NumberFormat ss:Format="R$ #,##0.00"/><Font ss:Color="#BC3F0E"/></Style>
  <Style ss:ID="total"><Font ss:Bold="1"/><NumberFormat ss:Format="R$ #,##0.00"/></Style>
  <Style ss:ID="totalLabel"><Font ss:Bold="1"/></Style>
</Styles>
<Worksheet ss:Name="Finanças pessoais">
<Table>
  <Column ss:Width="90"/><Column ss:Width="80"/><Column ss:Width="160"/><Column ss:Width="260"/><Column ss:Width="100"/><Column ss:Width="70"/><Column ss:Width="90"/><Column ss:Width="150"/><Column ss:Width="160"/><Column ss:Width="120"/>
  <Row>${cell(`Meryw — Finanças pessoais — ${periodLabel}`, "title")}</Row>
  <Row/>
  <Row>${cell("Data", "head")}${cell("Tipo", "head")}${cell("Categoria", "head")}${cell("Descrição", "head")}${cell("Status", "head")}${cell("Parcela", "head")}${cell("Recorrente", "head")}${cell("Forma de pagamento", "head")}${cell("Cartão", "head")}${cell("Valor (R$)", "head")}</Row>
  ${body}
  <Row/>
  <Row>${cell("Total de receitas (recebido)", "totalLabel")}${empty}${money(t.receitas, "total")}</Row>
  <Row>${cell("Total de despesas (pago)", "totalLabel")}${empty}${money(-t.despesas, "total")}</Row>
  <Row>${cell("Saldo realizado", "totalLabel")}${empty}${money(t.receitas - t.despesas, "total")}</Row>
  <Row>${cell("A receber (pendente)", "totalLabel")}${empty}${money(t.aReceber, "total")}</Row>
  <Row>${cell("A pagar (pendente)", "totalLabel")}${empty}${money(-t.aPagar, "total")}</Row>
  <Row>${cell("Saldo projetado", "totalLabel")}${empty}${money(t.receitas - t.despesas + t.aReceber - t.aPagar, "total")}</Row>
</Table>
</Worksheet>
</Workbook>`;
}

export function ExportDialog({ month, onClose, showNotice }: {
  month: string; onClose: () => void; showNotice: (m: string) => void;
}) {
  const { token } = useAuth();
  const [period, setPeriod] = useState<"mes" | "tudo">("mes");
  const [format, setFormat] = useState<"excel" | "csv">("excel");
  const [error, setError] = useState("");

  const run = useMutation({
    mutationFn: () => api.exportTransactions({ token, period, month }),
    onSuccess: ({ rows }) => {
      if (rows.length === 0) {
        setError(period === "mes"
          ? `Não há lançamentos em ${monthLabel(month)} para exportar.`
          : "Ainda não há lançamentos para exportar.");
        return;
      }
      const periodLabel = period === "mes" ? monthLabel(month) : "todo o histórico";
      const base = `painel-financeiro-${period === "mes" ? month : "historico"}`;
      if (format === "csv") downloadBlob(buildCsv(rows, periodLabel), `${base}.csv`, "text/csv;charset=utf-8");
      else downloadBlob(buildExcelXml(rows, periodLabel), `${base}.xls`, "application/vnd.ms-excel");
      onClose();
      showNotice(`Planilha exportada com ${rows.length} lançamento${rows.length === 1 ? "" : "s"}.`);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível exportar."),
  });

  const optionCls = (active: boolean) =>
    `flex-1 rounded-xl border px-3 py-3 text-left text-sm ${active ? "border-[var(--brand)] bg-[var(--surface-alt)]" : "border-[var(--border)]"}`;

  return (
    <Modal title="Exportar planilha" onClose={onClose}>
      <p className="text-sm text-[var(--dim)]">
        Suas finanças pessoais, com status (pago/pendente), parcelas e totais realizado e projetado.
      </p>

      <p className="mt-4 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Período</p>
      <div className="mt-1.5 flex flex-col gap-2 min-[420px]:flex-row">
        <button type="button" aria-pressed={period === "mes"} onClick={() => setPeriod("mes")} className={optionCls(period === "mes")}>
          <span className="font-black">{monthLabel(month)}</span>
          <span className="block text-xs text-[var(--dim)]">Só o mês aberto no painel</span>
        </button>
        <button type="button" aria-pressed={period === "tudo"} onClick={() => setPeriod("tudo")} className={optionCls(period === "tudo")}>
          <span className="font-black">Todo o histórico</span>
          <span className="block text-xs text-[var(--dim)]">Todos os meses lançados</span>
        </button>
      </div>

      <p className="mt-4 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Formato</p>
      <div className="mt-1.5 flex flex-col gap-2 min-[420px]:flex-row">
        <button type="button" aria-pressed={format === "excel"} onClick={() => setFormat("excel")} className={optionCls(format === "excel")}>
          <span className="font-black">Excel (.xls)</span>
          <span className="block text-xs text-[var(--dim)]">Formatada, com totais e saldo</span>
        </button>
        <button type="button" aria-pressed={format === "csv"} onClick={() => setFormat("csv")} className={optionCls(format === "csv")}>
          <span className="font-black">CSV</span>
          <span className="block text-xs text-[var(--dim)]">Abre em qualquer planilha</span>
        </button>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}

      <button type="button" disabled={run.isPending} onClick={() => { setError(""); run.mutate(); }}
        className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
        <Download size={16} /> {run.isPending ? "Gerando…" : "Baixar planilha"}
      </button>
      <p className="mt-2 text-center text-[11px] text-[var(--dim)]">Mês aberto: {monthShortLabel(month)}</p>
    </Modal>
  );
}

/* ---------------- Importação de lançamentos (JSON) ----------------
   O arquivo é lido e conferido aqui no navegador; nada é enviado
   antes da confirmação com o resumo. O servidor valida de novo,
   cria categorias que faltam e pula duplicados (importar o mesmo
   arquivo outra vez não duplica nada). */

const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
const IMPORT_MAX_ENTRIES = 5000;

type ImportPreview = {
  entries: ImportEntry[];
  fileName: string;
  receitas: number;
  despesas: number;
  firstDate: string;
  lastDate: string;
  categories: number;
};

/** Aceita uma lista de lançamentos ou um objeto com a lista dentro
    (entries, lancamentos ou transactions). Lança Error em pt-BR. */
function parseImportFile(text: string, fileName: string): ImportPreview {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Esse arquivo não é um JSON válido. Confira se escolheu o arquivo certo e tente de novo.");
  }
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? (["entries", "lancamentos", "transactions"] as const)
          .map((k) => (raw as Record<string, unknown>)[k])
          .find((v) => Array.isArray(v))
      : undefined;
  if (!Array.isArray(list)) {
    throw new Error("Não encontrei a lista de lançamentos nesse arquivo. Ele precisa ser um JSON com uma lista de lançamentos.");
  }
  if (list.length === 0) throw new Error("O arquivo não tem nenhum lançamento para importar.");
  if (list.length > IMPORT_MAX_ENTRIES) {
    throw new Error(`O arquivo tem ${list.length} lançamentos; o máximo por importação é ${IMPORT_MAX_ENTRIES}. Divida em arquivos menores.`);
  }

  const invalid = (i: number, what: string) =>
    new Error(`Lançamento ${i + 1} do arquivo está inválido (${what}). Corrija o arquivo e tente de novo.`);
  const dateOk = (d: string) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d)) return false;
    const [y = 0, m = 0, day = 0] = d.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, day));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === day;
  };

  const entries: ImportEntry[] = list.map((item, i) => {
    if (!item || typeof item !== "object") throw invalid(i, "não é um lançamento");
    const e = item as Record<string, unknown>;
    if (typeof e.date !== "string" || !dateOk(e.date)) throw invalid(i, "data fora do formato AAAA-MM-DD");
    if (e.type !== "receita" && e.type !== "despesa") throw invalid(i, "tipo precisa ser receita ou despesa");
    if (typeof e.category !== "string" || !e.category.trim() || e.category.trim().length > 60) {
      throw invalid(i, "categoria vazia ou longa demais");
    }
    const description = e.description === undefined || e.description === null ? "" : e.description;
    if (typeof description !== "string" || description.trim().length > 200) {
      throw invalid(i, "descrição longa demais");
    }
    if (typeof e.amountCents !== "number" || !Number.isInteger(e.amountCents) || e.amountCents <= 0) {
      throw invalid(i, "valor precisa ser um número inteiro de centavos maior que zero");
    }
    const paymentMethod = e.paymentMethod === undefined ? null : e.paymentMethod;
    if (paymentMethod !== null && !PAYMENT_METHODS.includes(paymentMethod as PaymentMethod)) {
      throw invalid(i, "forma de pagamento desconhecida");
    }
    const cardLabel = e.cardLabel === undefined ? null : e.cardLabel;
    if (cardLabel !== null && (typeof cardLabel !== "string" || cardLabel.trim().length > 60)) {
      throw invalid(i, "nome do cartão longo demais");
    }
    return {
      date: e.date, type: e.type, category: e.category.trim(),
      description: description.trim(), amountCents: e.amountCents,
      paymentMethod: paymentMethod as PaymentMethod | null,
      cardLabel: typeof cardLabel === "string" && cardLabel.trim() ? cardLabel.trim() : null,
    };
  });

  const dates = entries.map((e) => e.date).sort();
  return {
    entries, fileName,
    receitas: entries.filter((e) => e.type === "receita").reduce((s, e) => s + e.amountCents, 0),
    despesas: entries.filter((e) => e.type === "despesa").reduce((s, e) => s + e.amountCents, 0),
    firstDate: dates[0] ?? "", lastDate: dates[dates.length - 1] ?? "",
    categories: new Set(entries.map((e) => `${e.type}:${e.category.toLowerCase()}`)).size,
  };
}

export function ImportDialog({ onClose, onImported }: {
  onClose: () => void; onImported: (msg: string) => void;
}) {
  const { token } = useAuth();
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState("");

  const run = useMutation({
    mutationFn: (entries: ImportEntry[]) => api.importTransactions({ token, entries }),
    onSuccess: (r) => {
      const parts = [
        r.imported > 0
          ? `${r.imported} lançamento${r.imported === 1 ? "" : "s"} importado${r.imported === 1 ? "" : "s"}`
          : "Nenhum lançamento novo",
      ];
      if (r.updated > 0) parts.push(`${r.updated} atualizado${r.updated === 1 ? "" : "s"}`);
      if (r.skipped > 0) parts.push(`${r.skipped} já igual${r.skipped === 1 ? "" : "is"} pulado${r.skipped === 1 ? "" : "s"}`);
      if (r.categoriesCreated > 0) {
        parts.push(`${r.categoriesCreated} categoria${r.categoriesCreated === 1 ? "" : "s"} criada${r.categoriesCreated === 1 ? "" : "s"}`);
      }
      onImported(`${parts.join(" · ")}.`);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível importar. Tente de novo."),
  });

  const onFile = async (file: File | undefined) => {
    setError("");
    setPreview(null);
    if (!file) return;
    if (file.size > IMPORT_MAX_BYTES) {
      setError("Esse arquivo passa de 5 MB. Divida em arquivos menores e tente de novo.");
      return;
    }
    try {
      setPreview(parseImportFile(await file.text(), file.name));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível ler esse arquivo.");
    }
  };

  return (
    <Modal title="Importar lançamentos" onClose={onClose}>
      <p className="text-sm text-[var(--dim)]">
        Escolha um arquivo <strong>.json</strong> com a lista de lançamentos. Eles entram na sua conta
        como pagos e categorias que faltam são criadas. Reimportar um arquivo atualizado não duplica:
        lançamentos iguais têm categoria, forma de pagamento e cartão atualizados.
      </p>

      <label className="mt-4 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] px-4 py-5 text-sm font-extrabold hover:border-[var(--brand)]">
        <Upload size={17} />
        {preview ? "Escolher outro arquivo" : "Escolher arquivo .json"}
        <input type="file" accept=".json,application/json" className="sr-only"
          aria-label="Arquivo JSON de lançamentos"
          onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
      </label>

      {preview && (
        <div className="mt-4 rounded-xl bg-[var(--surface-alt)] p-4 text-sm" aria-live="polite">
          <p className="break-all font-black">{preview.fileName}</p>
          <ul className="mt-2 space-y-1 text-[var(--dim)]">
            <li><strong className="num text-[var(--text)]">{preview.entries.length}</strong> lançamento{preview.entries.length === 1 ? "" : "s"} · {preview.categories} categoria{preview.categories === 1 ? "" : "s"}</li>
            <li>Período: <span className="num">{dateBR(preview.firstDate)}</span> a <span className="num">{dateBR(preview.lastDate)}</span></li>
            <li>Receitas: <span className="num font-semibold text-[var(--income)]">{fmt(preview.receitas)}</span></li>
            <li>Despesas: <span className="num font-semibold text-[var(--expense)]">{fmt(preview.despesas)}</span></li>
          </ul>
          <p className="mt-2 text-xs">Confira o resumo e confirme para importar para a sua conta.</p>
        </div>
      )}

      {error && <p role="alert" className="mt-4 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}

      <button type="button" disabled={!preview || run.isPending}
        onClick={() => { if (preview) { setError(""); run.mutate(preview.entries); } }}
        className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
        <Upload size={16} />
        {run.isPending
          ? "Importando…"
          : preview ? `Importar ${preview.entries.length} lançamento${preview.entries.length === 1 ? "" : "s"}` : "Importar"}
      </button>
      <button type="button" onClick={onClose} className="mt-2 w-full rounded-full py-2.5 text-sm font-bold text-[var(--dim)]">Cancelar</button>
    </Modal>
  );
}

/* ---------------- Importar fatura/extrato (CSV) ----------------
   Sobe o CSV da fatura do Nubank ou do extrato (Nubank/Itaú) ou cola o
   texto; o servidor concilia com os lançamentos existentes e a prévia
   mostra o que já está lançado e o que falta, com categoria e forma de
   pagamento editáveis. Importar manda só as linhas marcadas para a
   mesma importação de sempre (sem duplicar ao reimportar). */

type StatementSourceChoice = "auto" | "nubank-fatura" | "nubank-extrato" | "itau-extrato" | "generico";
type StatementResult = ApiResponse<typeof api, "parseStatement">;
type StatementDraft = {
  checked: boolean;
  category: string;
  paymentMethod: PaymentMethod | "";
  cardLabel: string;
};

const STATEMENT_SOURCE_LABELS: Record<StatementResult["source"], string> = {
  "nubank-fatura": "fatura do Nubank",
  "nubank-extrato": "extrato do Nubank",
  "itau-extrato": "extrato do Itaú",
  "generico": "CSV genérico",
};

export function StatementImportDialog({ categories, onClose, onImported }: {
  categories: Category[]; onClose: () => void; onImported: (msg: string) => void;
}) {
  const { token } = useAuth();
  const [source, setSource] = useState<StatementSourceChoice>("auto");
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<StatementResult | null>(null);
  const [drafts, setDrafts] = useState<Record<number, StatementDraft>>({});
  const [error, setError] = useState("");
  const [page, setPage] = useState(0);

  const parse = useMutation({
    mutationFn: () => api.parseStatement({ token, text, source }),
    onSuccess: (r) => {
      setResult(r);
      setPage(0);
      setDrafts(Object.fromEntries(r.rows.map((row) => [row.index, {
        checked: row.status === "falta" && row.suggested,
        category: row.category,
        paymentMethod: row.paymentMethod ?? "",
        cardLabel: row.cardLabel ?? "",
      }])));
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível ler esse CSV. Tente de novo."),
  });

  const selected = result
    ? result.rows.filter((row) => drafts[row.index]?.checked)
    : [];
  const selectedTotal = selected.reduce(
    (sum, row) => sum + (row.type === "receita" ? row.amountCents : -row.amountCents), 0,
  );

  const runImport = useMutation({
    mutationFn: async () => {
      const entries = selected.map((row) => {
        const draft = drafts[row.index];
        return {
          date: row.date,
          type: row.type,
          category: draft?.category || row.category,
          description: row.description,
          amountCents: row.amountCents,
          paymentMethod: draft?.paymentMethod ? draft.paymentMethod : null,
          cardLabel: draft?.cardLabel.trim() ? draft.cardLabel.trim() : null,
        };
      });
      const total = { imported: 0, updated: 0, skipped: 0, categoriesCreated: 0 };
      for (let i = 0; i < entries.length; i += 500) {
        const r = await api.importTransactions({
          token, entries: entries.slice(i, i + 500),
        });
        total.imported += r.imported;
        total.updated += r.updated;
        total.skipped += r.skipped;
        total.categoriesCreated += r.categoriesCreated;
      }
      return total;
    },
    onSuccess: (r) => {
      const parts = [
        r.imported > 0
          ? `${r.imported} lançamento${r.imported === 1 ? "" : "s"} importado${r.imported === 1 ? "" : "s"} da fatura/extrato`
          : "Nenhum lançamento novo",
      ];
      if (r.updated > 0) parts.push(`${r.updated} atualizado${r.updated === 1 ? "" : "s"}`);
      if (r.skipped > 0) parts.push(`${r.skipped} já igual${r.skipped === 1 ? "" : "is"} pulado${r.skipped === 1 ? "" : "s"}`);
      onImported(`${parts.join(" · ")}.`);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível importar. Tente de novo."),
  });

  const onFile = async (file: File | undefined) => {
    setError("");
    setResult(null);
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError("Esse arquivo passa de 2 MB. Divida em arquivos menores e tente de novo.");
      return;
    }
    setFileName(file.name);
    setText(await file.text());
  };

  const setDraft = (index: number, patch: Partial<StatementDraft>) =>
    setDrafts((prev) => {
      const current = prev[index];
      if (!current) return prev;
      return { ...prev, [index]: { ...current, ...patch } };
    });

  const inputCls = "min-h-11 min-w-0 rounded-lg lg:min-h-10 border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-xs font-bold outline-none focus:border-[var(--brand)]";

  return (
    <Modal title="Importar fatura/extrato (CSV)" onClose={onClose} wide>
      <p className="text-sm text-[var(--dim)]">
        Escolha o CSV da <strong>fatura do Nubank</strong> ou do <strong>extrato (Nubank/Itaú)</strong>,
        ou cole o conteúdo abaixo. O painel confere o que <strong>já está lançado</strong> e mostra
        só o que falta, com categoria e forma de pagamento editáveis antes de importar.
      </p>

      <div className="mt-4 grid gap-3 min-[480px]:grid-cols-2">
        <label className="block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
          Tipo de arquivo
          <Dropdown ariaLabel="Tipo de arquivo" value={source}
            onChange={(v) => { setSource(v as StatementSourceChoice); setResult(null); setDrafts({}); }}
            className="mt-1 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm font-semibold normal-case tracking-normal text-[var(--text)] outline-none focus:border-[var(--brand)]"
            options={[{ value: "auto", label: "Detectar automaticamente" },
              { value: "nubank-fatura", label: "Fatura do Nubank (CSV)" },
              { value: "nubank-extrato", label: "Extrato do Nubank (CSV)" },
              { value: "itau-extrato", label: "Extrato do Itaú (CSV)" },
              { value: "generico", label: "Outro CSV (data, descrição, valor)" }]} />
        </label>
        <label className="flex cursor-pointer items-center justify-center gap-2 self-end rounded-xl border border-dashed border-[var(--border)] px-4 py-3 text-sm font-extrabold hover:border-[var(--brand)]">
          <Upload size={16} />
          {fileName ? "Escolher outro arquivo" : "Escolher arquivo .csv"}
          <input type="file" accept=".csv,.txt,text/csv,text/plain" className="sr-only"
            aria-label="Arquivo CSV da fatura ou extrato"
            onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>
      {fileName && <p className="mt-2 break-all text-xs font-bold text-[var(--dim)]">{fileName}</p>}

      <label className="mt-3 block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
        Ou cole o conteúdo do CSV
        <textarea aria-label="Conteúdo do CSV" value={text} maxLength={2_000_000}
          onChange={(e) => { setText(e.target.value); setResult(null); }}
          rows={5} spellCheck={false}
          placeholder={"date,category,title,amount\n2026-12-10,alimentação,IFOOD,45.90"}
          className="num mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-xs font-semibold normal-case tracking-normal text-[var(--text)] outline-none focus:border-[var(--brand)]" />
      </label>
      {text.length > 1_800_000 && (
        <p role="status" className="mt-1.5 text-xs font-bold text-[var(--amber)]">
          Texto perto do limite de 2 MB ({text.length.toLocaleString("pt-BR")} de
          2.000.000 caracteres). Se passar, divida em partes menores.
        </p>
      )}

      <button type="button" disabled={!text.trim() || parse.isPending}
        onClick={() => { setError(""); parse.mutate(); }}
        className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-full border border-[var(--brand)] bg-[var(--brand-soft)] py-3 text-sm font-black disabled:opacity-60">
        <Search size={16} />
        {parse.isPending ? "Conferindo…" : "Conferir e conciliar"}
      </button>

      {result && (
        <div className="mt-4" aria-live="polite">
          <p className="text-sm font-semibold">
            Lido como <strong>{STATEMENT_SOURCE_LABELS[result.source]}</strong>:{" "}
            <span className="num font-extrabold">{result.totalRows}</span> lançamento{result.totalRows === 1 ? "" : "s"} ·{" "}
            <span className="num font-extrabold text-[var(--income)]">{result.matchedCount} já lançado{result.matchedCount === 1 ? "" : "s"}</span> ·{" "}
            <span className="num font-extrabold text-[var(--amber)]">{result.missingCount} faltando</span>
            {result.skippedRows > 0 && (
              <span className="text-[var(--dim)]"> · {result.skippedRows} linha{result.skippedRows === 1 ? "" : "s"} ignorada{result.skippedRows === 1 ? "" : "s"} (saldo/total/sem valor)</span>
            )}
          </p>
          <ul className="mt-3 max-h-[24rem] space-y-2 overflow-y-auto overscroll-contain pr-1">
            {result.rows.slice(
              Math.min(page, Math.max(0, Math.ceil(result.rows.length / 100) - 1)) * 100,
              Math.min(page, Math.max(0, Math.ceil(result.rows.length / 100) - 1)) * 100 + 100,
            ).map((row) => {
              const draft = drafts[row.index];
              const already = row.status === "ja-lancado";
              const catsOfType = categories.filter((c) => c.type === row.type);
              return (
                <li key={row.index}
                  className={`rounded-xl border border-[var(--border)] px-3 py-2.5 ${already ? "opacity-60" : "bg-[var(--surface-alt)]"}`}>
                  <div className="flex items-start gap-2.5">
                    <input type="checkbox" disabled={already}
                      checked={draft?.checked ?? false}
                      onChange={(e) => setDraft(row.index, { checked: e.target.checked })}
                      aria-label={`Importar ${row.description || "lançamento"} de ${dateBR(row.date)}`}
                      className="mt-1 h-5 w-5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span className="num text-xs font-bold text-[var(--dim)]">{dateBR(row.date)}</span>
                        <span className="min-w-0 flex-1 truncate font-bold" title={row.description}>
                          {row.description || "(sem descrição)"}
                        </span>
                        <span className={`num font-extrabold ${row.type === "receita" ? "text-[var(--income)]" : "text-[var(--expense)]"}`}>
                          {row.type === "receita" ? "+" : "−"} {fmt(row.amountCents)}
                        </span>
                      </p>
                      {already ? (
                        <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-bold text-[var(--income)]">
                          <Check size={13} /> Já lançado
                          {row.matched && (
                            <span className="font-semibold text-[var(--dim)]">
                              · {dateBR(row.matched.date)} · {row.matched.description || "sem descrição"}
                            </span>
                          )}
                        </p>
                      ) : (
                        <>
                          {!row.suggested && (
                            <p className="mt-0.5 text-xs font-bold text-[var(--dim)]">
                              Pagamento da fatura: vem desmarcado para não virar receita duplicada.
                            </p>
                          )}
                          <div className="mt-2 flex flex-wrap gap-2">
                            <Dropdown ariaLabel={`Categoria de ${row.description || "lançamento"}`}
                              value={draft?.category ?? row.category}
                              onChange={(v) => setDraft(row.index, { category: v })}
                              wrapperClassName="min-w-0 max-w-full flex-1 basis-40"
                              className={`${inputCls} w-full`}
                              options={[
                                ...(!catsOfType.some((c) => c.name === (draft?.category ?? row.category))
                                  ? [{ value: draft?.category ?? row.category, label: `${draft?.category ?? row.category} (nova)` }]
                                  : []),
                                ...catsOfType.map((c) => ({ value: c.name, label: c.name })),
                              ]} />
                            <Dropdown ariaLabel={`Forma de pagamento de ${row.description || "lançamento"}`}
                              value={draft?.paymentMethod ?? ""}
                              onChange={(v) => setDraft(row.index, {
                                paymentMethod: v as PaymentMethod | "",
                              })}
                              wrapperClassName="min-w-0 max-w-full flex-1 basis-40"
                              className={`${inputCls} w-full`}
                              options={[{ value: "", label: "Sem forma informada" },
                                ...PAYMENT_METHODS.map((m) => ({ value: m, label: m }))]} />
                            {isCardPayment(draft?.paymentMethod) && (
                              <input aria-label={`Qual cartão ou banco de ${row.description || "lançamento"}`}
                                value={draft?.cardLabel ?? ""}
                                onChange={(e) => setDraft(row.index, { cardLabel: e.target.value })}
                                placeholder="Qual cartão/banco?"
                                className={`${inputCls} max-w-full flex-1 basis-40`} />
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          {result.rows.length > 100 && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 basis-48 text-xs font-semibold text-[var(--dim)]">
                Página {Math.min(page, Math.ceil(result.rows.length / 100) - 1) + 1} de{" "}
                {Math.ceil(result.rows.length / 100)} — dá para revisar todos
                os {result.rows.length} lançamentos; os marcados de todas as
                páginas são importados.
              </p>
              <button type="button" disabled={page <= 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="rounded-full border border-[var(--border)] px-4 py-2.5 text-xs font-extrabold disabled:opacity-50">
                Anterior
              </button>
              <button type="button"
                disabled={page >= Math.ceil(result.rows.length / 100) - 1}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-full border border-[var(--border)] px-4 py-2.5 text-xs font-extrabold disabled:opacity-50">
                Próxima
              </button>
            </div>
          )}
        </div>
      )}

      {error && <p role="alert" className="mt-4 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}

      <button type="button" disabled={!result || selected.length === 0 || runImport.isPending}
        onClick={() => { setError(""); runImport.mutate(); }}
        className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
        <Upload size={16} />
        {runImport.isPending
          ? "Importando…"
          : result
            ? `Importar ${selected.length} que falta${selected.length === 1 ? "" : "m"} · saldo ${fmt(selectedTotal)}`
            : "Importar os que faltam"}
      </button>
      <button type="button" onClick={onClose} className="mt-2 w-full rounded-full py-2.5 text-sm font-bold text-[var(--dim)]">Cancelar</button>
    </Modal>
  );
}

/* ---------------- Exclusão em massa ----------------
   Filtros em todos os meses, prévia com caixas de seleção (tudo marcado
   por padrão; desmarque o que quer manter) e confirmação final com
   quantidade e total. Exige login: sem sessão, o botão abre a entrada. */

export function BulkDeleteDialog({ categories, onClose, onDone }: {
  categories: Category[]; onClose: () => void; onDone: (msg: string) => void;
}) {
  const { token } = useAuth();
  const [categoryId, setCategoryId] = useState<number | 0>(0);
  const [type, setType] = useState<"todos" | TxType>("todos");
  const [description, setDescription] = useState("");
  const [startMonth, setStartMonth] = useState("");
  const [endMonth, setEndMonth] = useState("");
  const [candidates, setCandidates] = useState<Tx[] | null>(null);
  const [totalMatched, setTotalMatched] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");

  // Mexer nos filtros invalida a prévia: precisa buscar de novo.
  const resetPreview = () => { setCandidates(null); setSelected(new Set()); setConfirming(false); };

  const search = useMutation({
    mutationFn: () => api.listBulkDeleteCandidates({
      token,
      categoryId: categoryId === 0 ? null : categoryId,
      type,
      descriptionContains: description.trim(),
      startMonth: startMonth || null,
      endMonth: endMonth || null,
    }),
    onSuccess: (r) => {
      setCandidates(r.rows);
      setTotalMatched(r.totalMatched);
      setTruncated(r.truncated);
      setSelected(new Set(r.rows.map((t) => t.id)));
      setConfirming(false);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível buscar. Tente de novo."),
  });

  const selectedRows = (candidates ?? []).filter((t) => selected.has(t.id));
  const selectedReceitas = selectedRows.filter((t) => t.type === "receita")
    .reduce((s, t) => s + t.amountCents, 0);
  const selectedDespesas = selectedRows.filter((t) => t.type === "despesa")
    .reduce((s, t) => s + t.amountCents, 0);
  const selectedNet = selectedReceitas - selectedDespesas;

  const remove = useMutation({
    mutationFn: () => api.deleteTransactionsBulk({ token, ids: selectedRows.map((t) => t.id) }),
    onSuccess: (r) => onDone(r.deleted === 1
      ? "1 lançamento excluído."
      : `${r.deleted} lançamentos excluídos.`),
    onError: (e) => {
      setConfirming(false);
      setError(e instanceof Error ? e.message : "Não foi possível excluir. Tente de novo.");
    },
  });

  const toggle = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";

  return (
    <Modal title="Excluir em massa" onClose={onClose} wide>
      <p className="text-sm text-[var(--dim)]">
        Filtre lançamentos de <strong>todos os meses</strong>, confira a prévia e desmarque
        o que você quer manter. Os excluídos vão para a lixeira por 30 dias (Organização avançada → Lixeira) e só alcançam os seus lançamentos.
      </p>

      <div className="mt-4 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
        <label className={labelCls}>
          Categoria
          <Dropdown ariaLabel="Categoria" value={categoryId}
            onChange={(v) => { setCategoryId(Number(v)); resetPreview(); }}
            className={inputCls}
            options={[{ value: "0", label: "Todas as categorias" },
              ...categories.map((c) => ({
                value: String(c.id),
                label: `${c.name} (${c.type === "receita" ? "receita" : "despesa"})`,
              }))]} />
        </label>
        <label className={labelCls}>
          Tipo
          <Dropdown ariaLabel="Tipo" value={type}
            onChange={(v) => { setType(v as typeof type); resetPreview(); }}
            className={inputCls}
            options={[{ value: "todos", label: "Receitas e despesas" },
              { value: "receita", label: "Só receitas" },
              { value: "despesa", label: "Só despesas" }]} />
        </label>
        <label className={`${labelCls} min-[480px]:col-span-2`}>
          Descrição contém
          <input aria-label="Descrição contém" value={description} maxLength={140}
            onChange={(e) => { setDescription(e.target.value); resetPreview(); }}
            placeholder="Ex.: VT" className={inputCls} />
        </label>
        <label className={labelCls}>
          Do mês
          <input aria-label="Mês inicial" type="month" value={startMonth}
            onChange={(e) => { setStartMonth(e.target.value); resetPreview(); }}
            className={inputCls} />
        </label>
        <label className={labelCls}>
          Até o mês
          <input aria-label="Mês final" type="month" value={endMonth}
            onChange={(e) => { setEndMonth(e.target.value); resetPreview(); }}
            className={inputCls} />
        </label>
      </div>

      <button type="button" disabled={search.isPending}
        onClick={() => { setError(""); search.mutate(); }}
        className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-full border border-[var(--brand)] bg-[var(--brand-soft)] py-3 text-sm font-black disabled:opacity-60">
        <Search size={16} /> {search.isPending ? "Buscando…" : "Buscar lançamentos"}
      </button>

      {candidates !== null && (
        <div className="mt-4" aria-live="polite">
          {candidates.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--border)] p-5 text-center text-sm text-[var(--dim)]">
              Nenhum lançamento combina com esses filtros.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <p>
                  <strong className="num">{totalMatched}</strong> encontrado{totalMatched === 1 ? "" : "s"} ·{" "}
                  <strong className="num">{selectedRows.length}</strong> selecionado{selectedRows.length === 1 ? "" : "s"} ·{" "}
                  total <strong className="num">{fmt(selectedNet)}</strong>
                  {selectedReceitas > 0 && selectedDespesas > 0 && (
                    <span className="text-[var(--dim)]">
                      {" "}(receitas {fmt(selectedReceitas)} · despesas {fmt(selectedDespesas)})
                    </span>
                  )}
                </p>
                <span className="ml-auto flex flex-wrap gap-1 text-xs font-extrabold">
                  <button type="button" className="inline-flex min-h-11 items-center px-2 text-[var(--brand)] lg:min-h-0"
                    onClick={() => setSelected(new Set(candidates.map((t) => t.id)))}>
                    Marcar todos
                  </button>
                  <button type="button" className="inline-flex min-h-11 items-center px-2 text-[var(--dim)] lg:min-h-0"
                    onClick={() => setSelected(new Set())}>
                    Desmarcar todos
                  </button>
                </span>
              </div>
              {truncated && (
                <p className="mt-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-xs font-bold">
                  Mostrando os primeiros 1.000 de {totalMatched}. Refine os filtros para excluir o restante depois.
                </p>
              )}
              <ul aria-label="Lançamentos encontrados"
                className="history-scroll mt-3 max-h-[22rem] divide-y divide-[var(--border)] overflow-y-auto overscroll-contain rounded-xl border border-[var(--border)]">
                {candidates.map((t) => (
                  <li key={t.id}>
                    <label className={`flex min-h-12 cursor-pointer flex-wrap items-center gap-2 px-3 py-2.5 text-sm min-[420px]:gap-3 ${selected.has(t.id) ? "" : "opacity-45"}`}>
                      <input type="checkbox" checked={selected.has(t.id)}
                        onChange={() => toggle(t.id)}
                        aria-label={`Selecionar ${t.description || t.categoryName} de ${dateBR(t.date)}`}
                        className="h-5 w-5 shrink-0 accent-[#BC3F0E]" />
                      <span className="num shrink-0 text-xs font-semibold text-[var(--dim)] min-[420px]:w-[5.5rem]">{dateBR(t.date)}</span>
                      <span className="min-w-0 flex-1 basis-28">
                        <span className="block truncate font-bold">{t.description || t.categoryName}</span>
                        <span className="block truncate text-xs text-[var(--dim)]">
                          {t.categoryName}{paymentLabel(t) ? ` · ${paymentLabel(t)}` : ""}
                          {t.status === "pendente" ? " · pendente" : ""}
                        </span>
                      </span>
                      <span className={`num ml-auto shrink-0 font-black ${t.type === "receita" ? "text-[var(--income)]" : "text-[var(--expense)]"}`}>
                        {fmtSigned(t)}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {error && <p role="alert" className="mt-4 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}

      {confirming ? (
        <div className="mt-5 rounded-xl border border-[var(--expense)] bg-[var(--surface-alt)] p-4" role="alertdialog" aria-label="Confirmar exclusão em massa">
          <p className="text-sm font-bold">
            Excluir {selectedRows.length} lançamento{selectedRows.length === 1 ? "" : "s"},
            no total de <span className="num">{fmt(selectedNet)}</span>? Não dá para desfazer.
          </p>
          <div className="mt-3 flex flex-col gap-2 min-[420px]:flex-row">
            <button type="button" disabled={remove.isPending}
              onClick={() => { setError(""); remove.mutate(); }}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-[var(--expense)] py-3 text-sm font-black text-[var(--on-expense)] disabled:opacity-60">
              <Trash2 size={16} /> {remove.isPending ? "Excluindo…" : "Excluir (vai para a lixeira)"}
            </button>
            <button type="button" disabled={remove.isPending} onClick={() => setConfirming(false)}
              className="rounded-full border border-[var(--border)] px-5 py-3 text-sm font-bold">
              Voltar
            </button>
          </div>
        </div>
      ) : (
        <>
          <button type="button" disabled={selectedRows.length === 0}
            onClick={() => setConfirming(true)}
            className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--expense)] py-3.5 text-sm font-black text-[var(--on-expense)] disabled:opacity-50">
            <Trash2 size={16} />
            {selectedRows.length > 0
              ? `Excluir ${selectedRows.length} lançamento${selectedRows.length === 1 ? "" : "s"} selecionado${selectedRows.length === 1 ? "" : "s"}`
              : "Excluir selecionados"}
          </button>
          <button type="button" onClick={onClose} className="mt-2 w-full rounded-full py-2.5 text-sm font-bold text-[var(--dim)]">Cancelar</button>
        </>
      )}
    </Modal>
  );
}

/* ---------------- Entrada: login e registro ----------------
   A página inicial é o painel em visualização pública somente leitura;
   o login só é pedido ao lançar, editar, excluir ou exportar. O
   primeiro registro vira o admin; depois, registros só com liberação
   dele. Na primeira configuração (nenhuma conta), a tela cheia de
   criação do admin continua sendo a entrada. */
