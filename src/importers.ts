/* Importação genérica (qualquer banco), 100% no aparelho:
   CSV/TSV/TXT, OFX, XLSX e PDF com texto são lidos e interpretados
   aqui no navegador — o arquivo nunca sobe para o servidor. Só os
   lançamentos revisados pela pessoa vão para importTransactions
   (que protege contra duplicados no servidor).

   Funções puras e testáveis: texto/buffer entra, linhas saem.
   Erros sempre em pt-BR, dizendo o que fazer. */

export type ImportTxType = "receita" | "despesa";

export type ImportRow = {
  /** AAAA-MM-DD */
  date: string;
  description: string;
  /** Sempre positivo; o sinal mora no type. */
  amountCents: number;
  type: ImportTxType;
  /** "" quando o arquivo não traz categoria (a tela sugere uma). */
  category: string;
  paymentMethod: string | null;
};

/** Índice da coluna de cada campo; -1 = coluna não identificada. */
export type ColumnMapping = {
  date: number;
  description: number;
  amount: number;
  credit: number;
  debit: number;
  type: number;
  category: number;
};

export const EMPTY_MAPPING: ColumnMapping = {
  date: -1, description: -1, amount: -1, credit: -1, debit: -1,
  type: -1, category: -1,
};

export type ImportParseResult = {
  rows: ImportRow[];
  /** Cabeçalhos detectados (vazio em OFX/PDF). */
  columns: string[];
  mapping: ColumnMapping;
  /** true = a tela precisa pedir o mapeamento de colunas. */
  needsMapping: boolean;
  /** Rótulo amigável da origem ("CSV", "OFX", "Planilha XLSX", "PDF"). */
  sourceLabel: string;
  /** Linhas cruas (sem cabeçalho) para reaplicar o mapeamento. */
  table: string[][];
  /** true = fatura de cartão (positivo é compra, negativo é pagamento). */
  invoice?: boolean;
};

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

const norm = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/\s+/g, " ").trim();

/* ------------------------------------------------------------------ */
/* Valor e data                                                        */
/* ------------------------------------------------------------------ */

/**
 * Valor em centavos (com sinal) a partir de texto pt-BR ou en:
 * "1.234,56", "1,234.56", "-45,90", "(45,90)", "R$ 45,90",
 * "45,90 D" (débito), "45,90 C" (crédito), "45.90".
 * null quando não é um valor reconhecível.
 */
export function parseMoneyToCents(raw: string): number | null {
  if (typeof raw !== "string") return null;
  let s = raw.trim().replace(/\u00A0/g, " ");
  if (!s) return null;
  let sign = 1;
  // "(1.234,56)" = negativo (contabilidade).
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1).trim(); }
  // Sufixo D/C de extrato (Itaú e outros): D = débito, C = crédito.
  const dc = s.match(/^(.*?)[\s]*([DC])$/i);
  if (dc && /\d/.test(dc[1] ?? "")) {
    sign = (dc[2] ?? "").toUpperCase() === "D" ? -1 : 1;
    s = (dc[1] ?? "").trim();
  }
  s = s.replace(/R\$/gi, "").replace(/\s/g, "");
  if (s.endsWith("-")) { sign = -1; s = s.slice(0, -1); }
  if (s.startsWith("+")) s = s.slice(1);
  if (s.startsWith("-")) { sign = -1; s = s.slice(1); }
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;

  let normalized: string;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // O último separador é o decimal; o outro é milhar.
    normalized = lastComma > lastDot
      ? s.replace(/\./g, "").replace(",", ".")
      : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    // "1,234" com 3 casas e sem outra vírgula pode ser milhar en,
    // mas em extrato brasileiro é R$ 1,234 — trata como decimal.
    normalized = s.replace(",", ".");
    if ((normalized.match(/\./g) ?? []).length > 1) return null;
  } else if (lastDot >= 0) {
    // "1.234" / "1.234.567" sem vírgula = milhar pt-BR;
    // "45.9" / "45.90" = decimal.
    normalized = /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s;
    if ((normalized.match(/\./g) ?? []).length > 1) return null;
  } else {
    normalized = s;
  }
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return sign * Math.round(value * 100);
}

const MESES_PT: Record<string, number> = {
  jan: 1, janeiro: 1, fev: 2, fevereiro: 2, mar: 3, marco: 3,
  abr: 4, abril: 4, mai: 5, maio: 5, jun: 6, junho: 6,
  jul: 7, julho: 7, ago: 8, agosto: 8, set: 9, setembro: 9,
  out: 10, outubro: 10, nov: 11, novembro: 11, dez: 12, dezembro: 12,
};

const isoDate = (y: number, m: number, d: number): string | null => {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1
    || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/** Serial do Excel (dias desde 1899-12-30) -> AAAA-MM-DD. */
export function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000;
  const dt = new Date(ms);
  return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Data -> AAAA-MM-DD. Aceita dd/mm/aaaa, dd-mm-aa, aaaa-mm-dd,
 * dd.mm.aaaa, "12 de janeiro de 2026", "12 jan 2026" e serial Excel.
 */
export function parseDateToIso(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  // Serial Excel puro (planilha sem formatação de data).
  if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToIso(Number(s));
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return isoDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/);
  if (m) {
    let y = Number(m[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    return isoDate(y, Number(m[2]), Number(m[1]));
  }
  const n = norm(s).replace(/\bde\b/g, " ").replace(/\s+/g, " ").trim();
  m = n.match(/^(\d{1,2}) ([a-z]+) (\d{4})/);
  if (m && MESES_PT[m[2] ?? ""]) {
    return isoDate(Number(m[3]), MESES_PT[m[2] ?? ""] ?? 0, Number(m[1]));
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* CSV / TSV / TXT                                                     */
/* ------------------------------------------------------------------ */

function countOutsideQuotes(line: string, delim: string): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (ch === delim && !inQuotes) count++;
  }
  return count;
}

/** Delimitador mais provável entre ; , tab e | (extrato BR usa ;). */
export function detectDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
  let best = ";";
  let bestScore = -1;
  for (const delim of [";", "\t", ",", "|"]) {
    const counts = sample.map((l) => countOutsideQuotes(l, delim));
    const withDelim = counts.filter((c) => c > 0).length;
    if (withDelim === 0) continue;
    // Consistência entre linhas vale mais que quantidade bruta:
    // vírgula decimal aparece em toda linha de CSV com ponto-e-vírgula.
    const mode = counts.sort((a, b) => a - b)[Math.floor(counts.length / 2)] ?? 0;
    const consistent = counts.filter((c) => c === mode && c > 0).length;
    const score = consistent * 100 + mode;
    if (score > bestScore) { bestScore = score; best = delim; }
  }
  return best;
}

/** CSV -> tabela de textos (aspas, "" escapado, CRLF, BOM). */
export function parseCsvText(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const delim = detectDelimiter(clean);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const pushCell = () => { row.push(cell.trim()); cell = ""; };
  const pushRow = () => {
    pushCell();
    if (row.some((c) => c !== "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"' && cell.trim() === "") {
      inQuotes = true;
      cell = "";
    } else if (ch === delim) {
      pushCell();
    } else if (ch === "\n") {
      pushRow();
    } else if (ch !== "\r") {
      cell += ch;
    }
    if (rows.length > MAX_IMPORT_ROWS + 100) break;
  }
  if (cell !== "" || row.length > 0) pushRow();
  return rows;
}

/* ------------------------------------------------------------------ */
/* Colunas: sinônimos de qualquer banco (pt/en)                        */
/* ------------------------------------------------------------------ */

const SYNONYMS: Record<keyof ColumnMapping, string[]> = {
  date: ["data", "date", "dia", "dt", "data lancamento", "data do lancamento",
    "data movimento", "data da transacao", "transaction date", "posting date",
    "vencimento", "data compra", "data operacao"],
  description: ["descricao", "historico", "lancamento", "title", "memo",
    "description", "detalhe", "detalhes", "estabelecimento", "beneficiario",
    "favorecido", "nome", "name", "transacao", "movimentacao", "operacao",
    "identificacao", "complemento", "observacao", "payee", "details"],
  amount: ["valor", "amount", "valor r$", "valor (r$)", "montante", "quantia",
    "valor lancamento", "valor da transacao", "total"],
  credit: ["credito", "credit", "entradas", "entrada", "valor credito",
    "creditos", "recebido", "a receber"],
  debit: ["debito", "debit", "saidas", "saida", "valor debito", "debitos",
    "pago", "a pagar"],
  type: ["tipo", "type", "natureza", "d/c", "dc", "tipo lancamento",
    "tipo de lancamento", "sentido"],
  category: ["categoria", "category", "classificacao", "grupo"],
};

/** Colunas que nunca são valor (saldo acumulado engana a importação). */
const NEVER_AMOUNT = ["saldo", "balance", "limite", "disponivel"];

function headerScore(header: string, synonyms: string[]): number {
  const h = norm(header).replace(/[()]/g, "").replace(/\s+/g, " ").trim();
  if (!h) return 0;
  let best = 0;
  for (const syn of synonyms) {
    const s = norm(syn).replace(/[()]/g, "").trim();
    if (h === s) best = Math.max(best, 100);
    else if (h.startsWith(`${s} `) || h.endsWith(` ${s}`)) best = Math.max(best, 70);
    else if (h.includes(s)) best = Math.max(best, 40);
  }
  return best;
}

/**
 * Identifica as colunas pelos cabeçalhos. Campos específicos primeiro
 * (crédito/débito antes de valor; data antes de descrição) para um
 * cabeçalho como "Data do lançamento" não virar descrição.
 */
export function detectColumns(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = { ...EMPTY_MAPPING };
  const used = new Set<number>();
  const order: (keyof ColumnMapping)[] = [
    "date", "credit", "debit", "type", "category", "amount", "description",
  ];
  for (const field of order) {
    let bestIdx = -1;
    let bestScore = 0;
    headers.forEach((header, idx) => {
      if (used.has(idx)) return;
      const h = norm(header);
      if ((field === "amount" || field === "credit" || field === "debit")
        && NEVER_AMOUNT.some((w) => h.includes(w))) return;
      let score = headerScore(header, SYNONYMS[field]);
      // "Descrição" vence "Histórico" no empate (Inter traz os dois:
      // histórico é o tipo, descrição é quem recebeu).
      if (field === "description"
        && ["descricao", "description", "title"].includes(h)) score += 5;
      if (score > bestScore) { bestScore = score; bestIdx = idx; }
    });
    if (bestIdx >= 0 && bestScore >= 40) {
      mapping[field] = bestIdx;
      used.add(bestIdx);
    }
  }
  return mapping;
}

export function isMappingComplete(m: ColumnMapping): boolean {
  return m.date >= 0 && m.description >= 0
    && (m.amount >= 0 || m.credit >= 0 || m.debit >= 0);
}

/** Acha a linha de cabeçalho (extrato costuma ter preâmbulo antes). */
function findHeaderRow(table: string[][]): number {
  let bestIdx = -1;
  let bestScore = 0;
  const limit = Math.min(table.length, 20);
  for (let i = 0; i < limit; i++) {
    const row = table[i] ?? [];
    if (row.length < 2) continue;
    const mapping = detectColumns(row);
    const fields = Object.values(mapping).filter((v) => v >= 0).length;
    // Cabeçalho de verdade tem data + valor/crédito/débito.
    const score = fields * 10
      + (mapping.date >= 0 ? 5 : 0)
      + (mapping.amount >= 0 || mapping.credit >= 0 || mapping.debit >= 0 ? 5 : 0);
    if (score > bestScore) { bestScore = score; bestIdx = i; }
  }
  return bestScore >= 25 ? bestIdx : -1;
}

const typeFromText = (raw: string): ImportTxType | null => {
  const t = norm(raw);
  if (!t) return null;
  // Só receita/despesa explícito manda. "Crédito/Débito" em CSV de
  // cartão é a FORMA de pagamento da compra, não o sentido do valor;
  // quem decide é o sinal (ou a detecção de fatura).
  if (/^(receita|entrada|recebido)/.test(t) || t === "c") return "receita";
  if (/^(despesa|saida|pago)/.test(t) || t === "d") return "despesa";
  return null;
};

/** Tabela + mapeamento -> lançamentos (linhas inválidas são puladas). */
export function rowsFromTable(table: string[][], mapping: ColumnMapping, invoice = false): ImportRow[] {
  const rows: ImportRow[] = [];
  const cell = (row: string[], idx: number): string =>
    idx >= 0 ? (row[idx] ?? "").trim() : "";
  for (const row of table) {
    if (rows.length >= MAX_IMPORT_ROWS) break;
    if (!row.some((c) => c.trim() !== "")) continue;
    const date = parseDateToIso(cell(row, mapping.date));
    if (!date) continue;
    let amountCents: number | null = null;
    let type: ImportTxType | null = null;
    if (mapping.credit >= 0 || mapping.debit >= 0) {
      const credit = parseMoneyToCents(cell(row, mapping.credit));
      const debit = parseMoneyToCents(cell(row, mapping.debit));
      if (credit !== null && credit !== 0) {
        amountCents = Math.abs(credit); type = "receita";
      } else if (debit !== null && debit !== 0) {
        amountCents = Math.abs(debit); type = "despesa";
      }
    }
    if (amountCents === null && mapping.amount >= 0) {
      const signed = parseMoneyToCents(cell(row, mapping.amount));
      if (signed !== null && signed !== 0) {
        amountCents = Math.abs(signed);
        // Fatura de cartão: positivo é compra (despesa), negativo é
        // pagamento/estorno (receita). Extrato é o contrário.
        type = invoice
          ? (signed < 0 ? "receita" : "despesa")
          : (signed < 0 ? "despesa" : "receita");
      }
    }
    if (amountCents === null || amountCents === 0) continue;
    // Coluna de tipo manda no sinal quando existe.
    const declared = typeFromText(cell(row, mapping.type));
    if (declared) type = declared;
    const description = cell(row, mapping.description)
      .replace(/\s+/g, " ").slice(0, 140) || "Lançamento importado";
    rows.push({
      date,
      description,
      amountCents,
      type: type ?? "despesa",
      category: cell(row, mapping.category).slice(0, 40),
      paymentMethod: null,
    });
  }
  return rows;
}

/** Reaplica um mapeamento escolhido na tela sobre a tabela crua. */
export function applyMapping(
  table: string[][], mapping: ColumnMapping, invoice = false,
): ImportRow[] {
  return rowsFromTable(table, mapping, invoice);
}

/** Cabeçalho de fatura (Nubank: date,category,title,amount). */
function looksLikeInvoice(columns: string[]): boolean {
  const heads = columns.map((c) => norm(c));
  return heads.includes("title") && heads.includes("amount")
    && (heads.includes("date") || heads.includes("data"));
}

function tableToResult(table: string[][], sourceLabel: string): ImportParseResult {
  const headerIdx = findHeaderRow(table);
  if (headerIdx < 0) {
    const width = Math.max(0, ...table.map((r) => r.length));
    return {
      rows: [],
      columns: Array.from({ length: width }, (_, i) => `Coluna ${i + 1}`),
      mapping: { ...EMPTY_MAPPING },
      needsMapping: true,
      sourceLabel,
      table,
    };
  }
  const columns = (table[headerIdx] ?? []).map((h, i) => h.trim() || `Coluna ${i + 1}`);
  const data = table.slice(headerIdx + 1);
  const mapping = detectColumns(columns);
  const invoice = looksLikeInvoice(columns);
  return {
    rows: rowsFromTable(data, mapping, invoice),
    invoice,
    columns,
    mapping,
    needsMapping: !isMappingComplete(mapping),
    sourceLabel,
    table: data,
  };
}

/* ------------------------------------------------------------------ */
/* OFX (extrato que quase todo banco exporta)                          */
/* ------------------------------------------------------------------ */

function ofxTag(block: string, tag: string): string {
  // OFX clássico não fecha tag (<NAME>texto); OFX XML fecha.
  const m = block.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, "i"));
  return (m?.[1] ?? "").trim()
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">");
}

/** OFX -> lançamentos (STMTTRN: DTPOSTED, TRNAMT, NAME/MEMO, TRNTYPE). */
export function parseOfxText(text: string): ImportRow[] {
  const rows: ImportRow[] = [];
  const blocks = text.split(/<STMTTRN>/i).slice(1);
  for (const rawBlock of blocks) {
    if (rows.length >= MAX_IMPORT_ROWS) break;
    const block = rawBlock.split(/<\/STMTTRN>/i)[0] ?? "";
    const dt = ofxTag(block, "DTPOSTED").replace(/\D/g, "");
    if (dt.length < 8) continue;
    const date = isoDate(
      Number(dt.slice(0, 4)), Number(dt.slice(4, 6)), Number(dt.slice(6, 8)),
    );
    if (!date) continue;
    // TRNAMT vem em formato variado por banco: -1234.56, -1.234,56
    // e -1,234.56 — o mesmo parser de valores do resto da importação.
    const signed = parseMoneyToCents(ofxTag(block, "TRNAMT"));
    if (signed === null || signed === 0) continue;
    const trnType = ofxTag(block, "TRNTYPE").toUpperCase();
    let type: ImportTxType = signed < 0 ? "despesa" : "receita";
    if (trnType === "DEBIT" || trnType === "PAYMENT" || trnType === "FEE") type = "despesa";
    if (trnType === "CREDIT" || trnType === "DEP" || trnType === "INT") type = "receita";
    const name = ofxTag(block, "NAME");
    const memo = ofxTag(block, "MEMO");
    const description = (name && memo && norm(name) !== norm(memo)
      ? `${name} — ${memo}` : name || memo || "Lançamento importado")
      .replace(/\s+/g, " ").slice(0, 140);
    rows.push({
      date,
      description,
      amountCents: Math.abs(signed),
      type,
      category: "",
      paymentMethod: null,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* XLSX (ZIP + XML, sem biblioteca: DecompressionStream do navegador)  */
/* ------------------------------------------------------------------ */

/** Teto do conteúdo descomprimido (zip/PDF bomb): arquivo pequeno
    que expande sem fim é recusado em pt-BR, sem travar a aba. */
export const MAX_DECOMPRESSED_BYTES = 25 * 1024 * 1024;
const TOO_BIG_MESSAGE =
  "Este arquivo expande para um tamanho grande demais ao abrir (mais de 25 MB). Exporte um período menor, salve como CSV e tente de novo.";
async function inflate(data: Uint8Array, format: "deflate-raw" | "deflate"): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Este navegador não consegue abrir planilhas XLSX. Salve como CSV e tente de novo.");
  }
  const stream = new Blob([data as BlobPart]).stream()
    .pipeThrough(new DecompressionStream(format));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.length;
      if (total > MAX_DECOMPRESSED_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(TOO_BIG_MESSAGE);
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof Error && err.message === TOO_BIG_MESSAGE) throw err;
    throw new Error(
      "Não consegui descomprimir este arquivo — ele pode estar corrompido. Exporte de novo ou salve como CSV e tente outra vez.",
    );
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

type ZipEntry = { name: string; method: number; compressedSize: number; localOffset: number };

/** Lê o diretório central do ZIP (a lista de arquivos dentro do XLSX). */
function readZipDirectory(view: DataView, bytes: Uint8Array): ZipEntry[] {
  // EOCD: assinatura 0x06054b50 nos últimos 64 KB.
  let eocd = -1;
  const start = Math.max(0, bytes.length - 65_557);
  for (let i = bytes.length - 22; i >= start; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) {
    throw new Error("Este arquivo não parece uma planilha XLSX válida. Se for .xls antigo, abra no Excel/LibreOffice e salve como .xlsx ou .csv.");
  }
  const count = view.getUint16(eocd + 10, true);
  if (count > 2000) {
    throw new Error("Planilha com arquivos internos demais. Salve como CSV e tente de novo.");
  }
  let offset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder("utf-8");
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    if (uncompressedSize > MAX_DECOMPRESSED_BYTES) {
      throw new Error(TOO_BIG_MESSAGE);
    }
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    if (compressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error("Planilha grande demais para importar aqui (ZIP64). Salve como CSV e tente de novo.");
    }
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
    entries.push({ name, method, compressedSize, localOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function readZipEntry(
  view: DataView, bytes: Uint8Array, entry: ZipEntry,
): Promise<Uint8Array> {
  const o = entry.localOffset;
  if (o + 30 > bytes.length || view.getUint32(o, true) !== 0x04034b50) {
    throw new Error("Planilha XLSX corrompida. Salve de novo como .xlsx ou .csv e tente outra vez.");
  }
  const nameLen = view.getUint16(o + 26, true);
  const extraLen = view.getUint16(o + 28, true);
  const dataStart = o + 30 + nameLen + extraLen;
  const data = bytes.subarray(dataStart, dataStart + entry.compressedSize);
  if (data.length > MAX_DECOMPRESSED_BYTES) throw new Error(TOO_BIG_MESSAGE);
  if (entry.method === 0) return data;
  if (entry.method === 8) return inflate(data, "deflate-raw");
  throw new Error("Planilha XLSX com compressão não suportada. Salve como CSV e tente de novo.");
}

const xmlUnescape = (s: string): string => s
  .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&amp;/g, "&");

/** Textos compartilhados (sharedStrings.xml): um <si> por texto. */
function parseSharedStrings(xml: string): string[] {
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    return [...doc.getElementsByTagName("si")].map((si) =>
      [...si.getElementsByTagName("t")].map((t) => t.textContent ?? "").join(""));
  }
  // Sem DOMParser (teste em Node): extração por regex equivalente.
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    [...(m[1] ?? "").matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
      .map((t) => xmlUnescape(t[1] ?? "")).join(""));
}

const columnIndex = (ref: string): number => {
  const letters = ref.match(/^[A-Z]+/i)?.[0] ?? "";
  let idx = 0;
  for (const ch of letters.toUpperCase()) idx = idx * 26 + (ch.charCodeAt(0) - 64);
  return idx - 1;
};

/** Primeira planilha (sheet XML) -> tabela de textos. */
function parseSheetXml(xml: string, shared: string[]): string[][] {
  const table: string[][] = [];
  const put = (rowIdx: number, colIdx: number, value: string) => {
    // Célula absurda (A99999999, ZZZZZZ1) não pode fazer a aba
    // montar uma tabela gigante: teto de linha/coluna com erro claro.
    if (!Number.isInteger(rowIdx) || !Number.isInteger(colIdx)
      || rowIdx < 0 || colIdx < 0
      || rowIdx > MAX_IMPORT_ROWS + 1000 || colIdx > 255) {
      throw new Error(
        "Esta planilha tem dados longe demais (linha ou coluna muito distante) para importar aqui. Copie os lançamentos para uma planilha nova, salve como CSV e tente de novo.",
      );
    }
    while (table.length <= rowIdx) table.push([]);
    const row = table[rowIdx] ?? [];
    while (row.length <= colIdx) row.push("");
    row[colIdx] = value.trim();
  };
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    [...doc.getElementsByTagName("row")].forEach((rowEl, r) => {
      const rowIdx = Number(rowEl.getAttribute("r") ?? r + 1) - 1;
      [...rowEl.getElementsByTagName("c")].forEach((c, ci) => {
        const ref = c.getAttribute("r") ?? "";
        const colIdx = ref ? columnIndex(ref) : ci;
        const type = c.getAttribute("t") ?? "";
        let value = "";
        if (type === "inlineStr") {
          value = [...c.getElementsByTagName("t")]
            .map((t) => t.textContent ?? "").join("");
        } else {
          const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
          value = type === "s" ? (shared[Number(v)] ?? "") : v;
        }
        if (value !== "") put(rowIdx, colIdx, value);
      });
    });
  } else {
    for (const rowMatch of xml.matchAll(/<row[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)) {
      const rowIdx = Number(rowMatch[1]) - 1;
      for (const c of (rowMatch[2] ?? "").matchAll(/<c\s+([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = c[1] ?? "";
        const ref = attrs.match(/\br="([A-Z]+\d+)"/i)?.[1] ?? "";
        const type = attrs.match(/\bt="([^"]+)"/)?.[1] ?? "";
        const inner = c[2] ?? "";
        let value = "";
        if (type === "inlineStr") {
          value = [...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
            .map((t) => xmlUnescape(t[1] ?? "")).join("");
        } else {
          const v = xmlUnescape(inner.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "");
          value = type === "s" ? (shared[Number(v)] ?? "") : v;
        }
        if (value !== "" && ref) put(rowIdx, columnIndex(ref), value);
      }
    }
  }
  return table.filter((r) => r.some((c) => c !== ""))
    .slice(0, MAX_IMPORT_ROWS + 100);
}

/** XLSX -> tabela da primeira planilha (datas seriais viram data depois). */
export async function parseXlsxBuffer(buffer: ArrayBuffer): Promise<string[][]> {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("Este arquivo não é uma planilha XLSX. Se for .xls antigo, abra no Excel/LibreOffice e salve como .xlsx ou .csv.");
  }
  const view = new DataView(buffer);
  const entries = readZipDirectory(view, bytes);
  const byName = new Map(entries.map((e) => [e.name.replace(/\\/g, "/"), e]));
  const decoder = new TextDecoder("utf-8");
  let shared: string[] = [];
  const sharedEntry = byName.get("xl/sharedStrings.xml");
  if (sharedEntry) {
    shared = parseSharedStrings(
      decoder.decode(await readZipEntry(view, bytes, sharedEntry)));
  }
  const sheetNames = [...byName.keys()]
    .filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (sheetNames.length === 0) {
    throw new Error("Não achei nenhuma planilha dentro do arquivo XLSX. Confira o arquivo e tente de novo.");
  }
  // Nem sempre a primeira aba é a dos dados (pode ser "Instruções"):
  // lê todas e fica com a que tem cabeçalho reconhecível; sem
  // cabeçalho em nenhuma, a com mais linhas.
  let best: string[][] = [];
  let bestScore = -1;
  for (const name of sheetNames.slice(0, 20)) {
    const entry = byName.get(name);
    if (!entry) continue;
    const xml = decoder.decode(await readZipEntry(view, bytes, entry));
    let table: string[][];
    try { table = parseSheetXml(xml, shared); } catch { continue; }
    const headerIdx = findHeaderRow(table);
    const score = (headerIdx >= 0 ? 1_000_000 : 0) + table.length;
    if (score > bestScore) { bestScore = score; best = table; }
    if (headerIdx >= 0 && table.length > 1) break;
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* PDF com texto (extrato/fatura gerado pelo banco)                    */
/* ------------------------------------------------------------------ */

/** String literal de PDF "(...)" com escapes -> texto. */
function pdfLiteral(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i] ?? "";
    if (ch !== "\\") { out += ch; continue; }
    const next = raw[++i] ?? "";
    if (next === "n") out += "\n";
    else if (next === "r" || next === "t") out += " ";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (/[0-7]/.test(next)) {
      let oct = next;
      while (oct.length < 3 && /[0-7]/.test(raw[i + 1] ?? "")) oct += raw[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else out += next;
  }
  // Texto em WinAnsi: bytes altos viram latin1 legível.
  return out;
}

/** String hex de PDF "<...>" (UTF-16BE quando tem BOM ou pares 00xx). */
function pdfHex(raw: string): string {
  const hex = raw.replace(/\s/g, "");
  const bytes: number[] = [];
  for (let i = 0; i + 1 < hex.length; i += 2) {
    bytes.push(parseInt(hex.slice(i, i + 2), 16));
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
    }
    return out;
  }
  return bytes.map((b) => String.fromCharCode(b)).join("");
}

/** Operadores de texto Tj/TJ/'/" de um content stream -> texto. */
function pdfStreamText(content: string): string {
  let out = "";
  // Tokens: literal (...), hex <...>, número, operador.
  const tokenRe = /\((?:\\.|[^()\\])*\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)|(\[|\]|Tj|TJ|Td|TD|Tm|T\*|ET|'|")/g;
  let pending: string[] = [];
  let inArray = false;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(content)) !== null) {
    const tok = m[0];
    if (tok.startsWith("(")) {
      pending.push(pdfLiteral(tok.slice(1, -1)));
    } else if (m[1] !== undefined) {
      pending.push(pdfHex(m[1]));
    } else if (m[2] !== undefined) {
      // Espaçamento grande no TJ separa palavras.
      if (inArray && Number(m[2]) < -120 && pending.length > 0) pending.push(" ");
    } else if (tok === "[") {
      inArray = true;
    } else if (tok === "]") {
      inArray = false;
    } else if (tok === "Tj" || tok === "TJ" || tok === "'" || tok === '"') {
      // Fragmentos em Tj separados são colunas/palavras distintas:
      // sem espaço, "10/12/2026MERCADO-45,90" não casa com nada.
      const frag = pending.join("");
      if (frag && out && !/[\s\n]$/.test(out) && !/^\s/.test(frag)) out += " ";
      out += frag;
      pending = [];
      if (tok === "'" || tok === '"') out += "\n";
    } else if (tok === "Td" || tok === "TD" || tok === "Tm" || tok === "T*" || tok === "ET") {
      if (out && !out.endsWith("\n")) out += "\n";
      pending = [];
    }
  }
  return out;
}

/**
 * Texto de um PDF: descomprime os streams FlateDecode e lê os
 * operadores de texto. PDF escaneado (só imagem) -> erro claro.
 */
export async function extractPdfText(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  if (!head.includes("%PDF")) {
    throw new Error("Este arquivo não parece um PDF válido.");
  }
  const latin = new TextDecoder("latin1").decode(bytes);
  const parts: string[] = [];
  let partsChars = 0;
  let streamCount = 0;
  let searchFrom = 0;
  for (;;) {
    if (++streamCount > 2000) throw new Error(TOO_BIG_MESSAGE);
    const streamIdx = latin.indexOf("stream", searchFrom);
    if (streamIdx < 0) break;
    let dataStart = streamIdx + "stream".length;
    if (latin[dataStart] === "\r") dataStart++;
    if (latin[dataStart] === "\n") dataStart++;
    const endIdx = latin.indexOf("endstream", dataStart);
    if (endIdx < 0) break;
    searchFrom = endIdx + "endstream".length;
    let dataEnd = endIdx;
    if (latin[dataEnd - 1] === "\n") dataEnd--;
    if (latin[dataEnd - 1] === "\r") dataEnd--;
    const dict = latin.slice(Math.max(0, streamIdx - 400), streamIdx);
    const raw = bytes.subarray(dataStart, dataEnd);
    let content: string | null = null;
    if (/FlateDecode/.test(dict)) {
      try {
        content = new TextDecoder("latin1").decode(await inflate(raw, "deflate"));
      } catch (err) {
        if (err instanceof Error && err.message === TOO_BIG_MESSAGE) throw err;
        try {
          content = new TextDecoder("latin1").decode(await inflate(raw, "deflate-raw"));
        } catch (err2) {
          if (err2 instanceof Error && err2.message === TOO_BIG_MESSAGE) throw err2;
          content = null;
        }
      }
    } else if (/Tj|TJ/.test(latin.slice(dataStart, dataEnd))) {
      content = latin.slice(dataStart, dataEnd);
    }
    if (content && /(Tj|TJ)/.test(content)) {
      const text = pdfStreamText(content);
      partsChars += text.length;
      if (partsChars > MAX_DECOMPRESSED_BYTES) {
        throw new Error(TOO_BIG_MESSAGE);
      }
      parts.push(text);
    }
  }
  const text = parts.join("\n")
    .replace(/[ \t]+/g, " ")
    .split("\n").map((l) => l.trim()).filter(Boolean).join("\n")
    .trim();
  if (text.replace(/\s/g, "").length < 20) {
    throw new Error("Não consegui ler texto deste PDF — ele provavelmente é escaneado (só imagem). Exporte o extrato em CSV/OFX no aplicativo do banco, ou lance manualmente.");
  }
  return text;
}

/**
 * Linhas de extrato em texto (PDF) -> lançamentos: procura
 * "dd/mm/aaaa descrição valor" (valor no fim da linha, com sinal
 * ou D/C). Linhas de saldo/total são ignoradas.
 */
export function parseStatementLines(text: string): ImportRow[] {
  const rows: ImportRow[] = [];
  // Dois valores no fim (lançamento + saldo, comum em extrato PDF):
  // o PRIMEIRO é o lançamento (com D/C dele), o segundo é o saldo
  // depois dele e é ignorado. Com um valor só, ele é o lançamento.
  const money = String.raw`(?:R\$\s*)?-?\(?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?\)?\s*[DC]?|(?:R\$\s*)?-?\d+\.\d{2}\s*[DC]?`;
  const lineRe = new RegExp(
    String.raw`(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{1,2}\s+(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-z]*(?:\s+de)?\s+\d{4})\s+(.+?)\s+(${money})(?:\s+(?:${money}))?\s*$`,
    "i",
  );
  for (const line of text.split("\n")) {
    if (rows.length >= MAX_IMPORT_ROWS) break;
    const m = line.trim().match(lineRe);
    if (!m) continue;
    const date = parseDateToIso(m[1] ?? "");
    const signed = parseMoneyToCents(m[3] ?? "");
    const description = (m[2] ?? "").replace(/\s+/g, " ").trim();
    if (!date || signed === null || signed === 0 || !description) continue;
    if (/^(saldo|total|limite)/i.test(norm(description))) continue;
    rows.push({
      date,
      description: description.slice(0, 140),
      amountCents: Math.abs(signed),
      type: signed < 0 ? "despesa" : "receita",
      category: "",
      paymentMethod: null,
    });
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* Comprovante (foto/OCR): heurísticas de qualquer banco               */
/* ------------------------------------------------------------------ */

export type ReceiptParse = {
  amountCents: number | null;
  /** AAAA-MM-DD */
  date: string | null;
  description: string;
  /** Forma de pagamento no vocabulário do Meryw, se reconhecida. */
  paymentMethod: string | null;
  type: ImportTxType;
};

const MONEY_RE = /R\$\s*(-?\(?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?\)?|-?\(?\d{1,3}(?:\.\d{3})*,\d{1,2}\)?|-?\d+(?:[.,]\d{1,2})?)/g;

function receiptAmount(lines: string[]): number | null {
  const amountsIn = (line: string): number[] => {
    const out: number[] = [];
    for (const m of line.matchAll(MONEY_RE)) {
      const cents = parseMoneyToCents(m[1] ?? "");
      if (cents !== null && cents > 0) out.push(cents);
    }
    if (out.length === 0) {
      const m = line.match(/(\d{1,3}(?:\.\d{3})*,\d{2})\s*$/);
      const cents = m ? parseMoneyToCents(m[1] ?? "") : null;
      if (cents !== null && cents > 0) out.push(cents);
    }
    return out;
  };
  // 1) Rótulo forte (pago/transferido/recebido/total a pagar) manda,
  //    mesmo que exista "valor original/disponível" maior no papel.
  const strongRe = /(valor pago|total pago|valor transferido|valor enviado|valor recebido|total a pagar|valor da compra|valor do documento|valor total)/;
  const ignoreRe = /(troco|desconto|juros|multa|taxa|saldo|limite|disponivel|original)/;
  for (const line of lines) {
    const n = norm(line);
    if (!strongRe.test(n) || ignoreRe.test(n)) continue;
    const found = amountsIn(line);
    if (found.length) return found[0] ?? null;
  }
  // 2) Rótulo genérico "valor/total" (sem original/disponível).
  for (const line of lines) {
    const n = norm(line);
    if (!/(\bvalor\b|\btotal\b|amount)/.test(n) || ignoreRe.test(n)) continue;
    const found = amountsIn(line);
    if (found.length) return found[0] ?? null;
  }
  // 3) Senão, o maior valor em R$ (itens são menores que o total).
  let best: number | null = null;
  for (const line of lines) {
    if (/(troco|saldo|limite|cnpj|cpf|disponivel|original)/.test(norm(line))) continue;
    for (const cents of amountsIn(line)) best = Math.max(best ?? 0, cents);
  }
  return best;
}

function receiptDate(text: string): string | null {
  // A data do pagamento manda: "pago em", "data/hora", "data do
  // pagamento" etc. Vencimento, nascimento e validade NÃO são a
  // data do lançamento, mesmo aparecendo antes no comprovante.
  const dateIn = (line: string): string | null => {
    const m = line.match(/(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})/);
    if (m) return parseDateToIso(m[0]);
    const iso = line.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return parseDateToIso(iso[0]);
    const extenso = norm(line).match(/(\d{1,2}) de ([a-z]+) de (\d{4})/);
    if (extenso) return parseDateToIso(extenso[0]);
    return null;
  };
  const lines = text.split(/\r?\n/);
  const ignoreRe = /(vencimento|vence em|nascimento|validade|valido ate|expira)/;
  const preferRe = /(pago em|pagamento em|data do pagamento|data\/hora|data e hora|realizado em|transacao em|emitido em|^data\b|\bdata\s*:|\bhora\s*:)/;
  for (const line of lines) {
    const n = norm(line);
    if (ignoreRe.test(n) || !preferRe.test(n)) continue;
    const found = dateIn(line);
    if (found) return found;
  }
  for (const line of lines) {
    if (ignoreRe.test(norm(line))) continue;
    const found = dateIn(line);
    if (found) return found;
  }
  return null;
}

function receiptPaymentMethod(text: string): string | null {
  const t = norm(text);
  if (/\bpix\b/.test(t)) return "Pix";
  if (/boleto/.test(t)) return "Boleto";
  if (/cartao de credito|credito a vista|parcelado/.test(t)) return "Cartão de Crédito";
  if (/cartao de debito|debito a vista/.test(t)) return "Cartão de Débito";
  if (/transferencia|\bted\b|\bdoc\b/.test(t)) return "Transferência bancária";
  if (/dinheiro|especie/.test(t)) return "Dinheiro";
  return null;
}

function receiptDescription(lines: string[]): string {
  // Quem recebeu: recebedor/beneficiário/favorecido/estabelecimento.
  const labelRe = /^(recebedor|beneficiario|favorecido|estabelecimento|loja|pagador|destinatario|para)\b[:\s-]*(.*)$/i;
  for (let i = 0; i < lines.length; i++) {
    const m = norm(lines[i] ?? "").match(labelRe);
    if (!m) continue;
    const inline = (lines[i] ?? "").replace(/^[^:]*:\s*/, "").trim();
    const candidate = (m[2] ?? "").trim().length >= 3 && inline.length >= 3
      && norm(inline) !== norm(lines[i] ?? "")
      ? inline
      : (lines[i + 1] ?? "").trim();
    if (candidate.length >= 3 && !/R\$|\d{2}\/\d{2}/.test(candidate)) {
      return candidate.replace(/\s+/g, " ").slice(0, 140);
    }
  }
  // Senão, primeira linha "de nome": sem comprovante/banco/valor/data.
  const skip = /(comprovante|banco|valor|total|data|hora|cnpj|cpf|agencia|conta|autenticacao|transacao|pagamento|transferencia|pix|boleto|recibo|cupom|nota|via|cliente|terminal)/i;
  for (const line of lines) {
    const clean = line.trim();
    if (clean.length < 4 || clean.length > 80) continue;
    if (skip.test(norm(clean))) continue;
    if (/R\$|\d{2}[/\-.]\d{2}/.test(clean)) continue;
    if (/^[\d\s.,/-]+$/.test(clean)) continue;
    return clean.replace(/\s+/g, " ").slice(0, 140);
  }
  return "";
}

/**
 * Texto de comprovante (OCR da foto ou colado) -> campos do
 * lançamento. É heurística: a tela sempre mostra para revisão.
 */
export function parseReceiptText(text: string): ReceiptParse {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const t = norm(text);
  const type: ImportTxType =
    /(valor recebido|pix recebido|credito em conta|deposito recebido|voce recebeu)/.test(t)
      ? "receita" : "despesa";
  return {
    amountCents: receiptAmount(lines),
    date: receiptDate(text),
    description: receiptDescription(lines),
    paymentMethod: receiptPaymentMethod(text),
    type,
  };
}

/* ------------------------------------------------------------------ */
/* Arquivo -> resultado (dispatch por extensão)                        */
/* ------------------------------------------------------------------ */

function decodeText(buffer: ArrayBuffer): string {
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  // Extrato antigo em windows-1252: muitos � denunciam a codificação.
  const broken = (utf8.match(/\uFFFD/g) ?? []).length;
  if (broken > 3) {
    try {
      return new TextDecoder("windows-1252").decode(buffer);
    } catch { return utf8; }
  }
  return utf8;
}

/**
 * Lê o arquivo no aparelho e devolve lançamentos + mapeamento.
 * Aceita .csv .tsv .txt .ofx .xlsx .xls .pdf (até 10 MB).
 */
export async function parseImportFile(file: File): Promise<ImportParseResult> {
  try {
    return await parseImportFileInner(file);
  } catch (err) {
    // Erro nosso já é pt-BR acionável; erro cru do navegador
    // (stack, inglês) nunca chega à tela.
    if (err instanceof Error
      && /^(Este|Esta|Não|Arquivo|Planilha|A planilha|Li o|Formato|O arquivo)/.test(err.message)) {
      throw err;
    }
    throw new Error(
      "Não consegui ler este arquivo. Confira se ele não está corrompido, exporte de novo (CSV/OFX costuma funcionar melhor) e tente outra vez.",
    );
  }
}

async function parseImportFileInner(file: File): Promise<ImportParseResult> {
  if (file.size === 0) throw new Error("O arquivo está vazio.");
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error("Arquivo maior que 10 MB. Exporte um período menor (por exemplo, um mês) e tente de novo.");
  }
  const name = file.name.toLowerCase();
  let ext = name.match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  const buffer = await file.arrayBuffer();
  // Fareja o conteúdo: arquivo renomeado (OFX como .csv etc.) ainda abre.
  const head = new TextDecoder("latin1")
    .decode(new Uint8Array(buffer).subarray(0, 4096));
  if (head.includes("%PDF")) ext = "pdf";
  else if (/<OFX>|<STMTTRN>|OFXHEADER/i.test(head)) ext = "ofx";
  else if (head.startsWith("PK\u0003\u0004")) ext = "xlsx";

  if (ext === "ofx" || ext === "qfx") {
    const rows = parseOfxText(decodeText(buffer));
    if (rows.length === 0) {
      throw new Error("Não achei lançamentos neste OFX. Confira se é o extrato/fatura certo e tente de novo.");
    }
    return {
      rows, columns: [], mapping: { ...EMPTY_MAPPING },
      needsMapping: false, sourceLabel: "OFX", table: [],
    };
  }
  if (ext === "xlsx" || ext === "xls") {
    const table = await parseXlsxBuffer(buffer);
    if (table.length === 0) {
      throw new Error("A planilha está vazia (primeira aba sem dados).");
    }
    return tableToResult(table, "Planilha XLSX");
  }
  if (ext === "pdf") {
    const text = await extractPdfText(buffer);
    const rows = parseStatementLines(text);
    if (rows.length === 0) {
      throw new Error("Li o texto do PDF, mas não reconheci lançamentos no formato data + descrição + valor. Exporte o extrato em CSV/OFX no aplicativo do banco para importar com mais segurança.");
    }
    return {
      rows, columns: [], mapping: { ...EMPTY_MAPPING },
      needsMapping: false, sourceLabel: "PDF", table: [],
    };
  }
  if (["csv", "tsv", "txt", ""].includes(ext)) {
    const table = parseCsvText(decodeText(buffer));
    if (table.length === 0) {
      throw new Error("Não achei linhas neste arquivo. Confira se é o extrato certo (CSV) e tente de novo.");
    }
    return tableToResult(table, ext === "tsv" ? "TSV" : "CSV");
  }
  throw new Error("Formato não suportado. Use CSV, TSV, TXT, OFX, XLSX ou PDF exportado pelo banco.");
}
