// Lançamento rápido por texto: interpreta frases curtas como
// "99 food 45,90 pix", "mercado 230 cartão nubank",
// "salário 3500 transferência itaú" ou "aporte 500 caixinha sonho"
// e devolve os campos detectados para preencher o formulário normal,
// onde tudo continua editável antes de salvar. Nada é salvo aqui.

import type { PaymentMethod } from "./api";

export type QuickCategory = { id: number; type: "receita" | "despesa"; name: string };
export type QuickSuggestion = {
  description: string; type: "receita" | "despesa"; categoryId: number;
  paymentMethod: PaymentMethod | null; cardLabel: string | null; count: number;
};
export type QuickCaixinha = { id: number; name: string };

export type QuickEntryResult = {
  type: "receita" | "despesa";
  amountCents: number | null;
  description: string;
  categoryId: number | null;
  paymentMethod: PaymentMethod | null;
  cardLabel: string | null;
  caixinhaId: number | null;
  /** Pix comum pago/recebido com dinheiro da caixinha (origem). */
  sourceCaixinhaId: number | null;
  /** Data detectada (AAAA-MM-DD) ou null = hoje. */
  date: string | null;
  status: "pago" | "pendente";
  /** Parcelas detectadas ("12x") ou null = à vista. */
  installments: number | null;
  /** Rótulos do que foi detectado, para mostrar os selos na tela. */
  detected: string[];
};

/* Nome de caixinha é texto livre ("C++", "Sonho (2027)"): sem escapar,
   vira regex inválida e derruba a tela ao montar o padrão. */
const escapeRegExp = (v: string) =>
  v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const normalize = (v: string) =>
  v.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const titleCase = (v: string) =>
  v.split(/\s+/).filter(Boolean)
    .map((w) => (w.length <= 2 && !/^\d+$/.test(w)
      ? w.toLowerCase()
      : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");

const STOP_LABEL_WORDS = new Set([
  "pix", "boleto", "dinheiro", "hoje", "ontem", "amanha", "pendente",
  "a", "pagar", "receber", "vence", "vencimento", "caixinha", "aporte",
  "resgate", "cartao", "transferencia", "credito", "debito",
]);

/** Valor em centavos a partir de "1.234,56", "45,90", "230" ou "230.50". */
function amountTokenToCents(token: string): number | null {
  const t = token.replace(/^r\$\s*/i, "");
  let value: number;
  if (t.includes(",")) {
    value = Number(t.replace(/\./g, "").replace(",", "."));
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    value = Number(t.replace(/\./g, ""));
  } else {
    value = Number(t);
  }
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}

export function parseQuickEntry(
  rawText: string,
  ctx: {
    categories: QuickCategory[];
    suggestions: QuickSuggestion[];
    caixinhas: QuickCaixinha[];
    today: string; // AAAA-MM-DD
  },
): QuickEntryResult {
  const original = rawText.trim();
  const norm = normalize(original);
  const detected: string[] = [];
  let rest = ` ${original} `;
  let restNorm = ` ${norm} `;
  const cut = (start: number, length: number) => {
    rest = `${rest.slice(0, start)} ${rest.slice(start + length)}`;
    restNorm = `${restNorm.slice(0, start)} ${restNorm.slice(start + length)}`;
  };
  const cutMatch = (m: RegExpMatchArray) => {
    if (m.index !== undefined) cut(m.index, m[0].length);
  };

  /* ---------- data, parcelas e status (antes do valor) ---------- */
  // Data e parcelas saem do texto ANTES de procurar o valor, senão os
  // números delas viram o valor: em "boleto 150 vence 10/12" o último
  // número é o 12 da data; em "tv 100 12x" é o 12 das parcelas. O
  // status fica aqui embaixo, junto da data, como antes.
  let date: string | null = null;
  const shiftDay = (delta: number) => {
    const [y = 1970, m = 1, d = 1] = ctx.today.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    return dt.toISOString().slice(0, 10);
  };
  const dateMatch = restNorm.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (dateMatch) {
    const [yy] = ctx.today.split("-").map(Number);
    const year = dateMatch[3]
      ? (dateMatch[3].length === 2 ? 2000 + Number(dateMatch[3]) : Number(dateMatch[3]))
      : yy;
    const candidate = `${year}-${String(Number(dateMatch[2])).padStart(2, "0")}-${String(Number(dateMatch[1])).padStart(2, "0")}`;
    const dt = new Date(`${candidate}T12:00:00Z`);
    // Corta SEMPRE o trecho de data, mesmo inválida (31/02,
    // 29/02/2027): senão os números dela viram o valor do
    // lançamento. Data inválida só não preenche o campo.
    cutMatch(dateMatch);
    if (!Number.isNaN(dt.getTime())
      && dt.getUTCFullYear() === year
      && dt.getUTCMonth() === Number(dateMatch[2]) - 1
      && dt.getUTCDate() === Number(dateMatch[1])) {
      // Sem ano e muito no passado ("dia 05/01" em dezembro) é o
      // próximo ano, não janeiro passado.
      if (!dateMatch[3] && candidate < ctx.today) {
        const diffDays = (Date.parse(ctx.today) - Date.parse(candidate)) / 86400000;
        if (diffDays > 180) {
          date = `${year + 1}-${candidate.slice(5)}`;
        } else date = candidate;
      } else date = candidate;
      detected.push("data");
    } else {
      detected.push("data inválida ignorada");
    }
  } else if (/\bontem\b/.test(restNorm)) {
    date = shiftDay(-1);
    cutMatch(restNorm.match(/\bontem\b/)!);
    detected.push("data (ontem)");
  } else if (/\bamanha\b/.test(restNorm)) {
    date = shiftDay(1);
    cutMatch(restNorm.match(/\bamanha\b/)!);
    detected.push("data (amanhã)");
  } else if (/\bhoje\b/.test(restNorm)) {
    cutMatch(restNorm.match(/\bhoje\b/)!);
  }
  let status: "pago" | "pendente" = "pago";
  const pendingMatch = restNorm.match(/\b(pendente|a pagar|a receber)\b/);
  if (pendingMatch) {
    status = "pendente";
    cutMatch(pendingMatch);
    detected.push("pendente");
  }

  /* ---------- parcelas ("12x", "em 12x", "12 parcelas") ---------- */
  let installments: number | null = null;
  const installmentsMatch = restNorm.match(
    /\b(?:em\s+)?(\d{1,2})\s*(?:x|parcelas?)\b/);
  if (installmentsMatch) {
    const n = Number(installmentsMatch[1]);
    // Corta mesmo fora da faixa ("1x", "60x"): o número não é o valor.
    cutMatch(installmentsMatch);
    if (n >= 2 && n <= 48) {
      installments = n;
      detected.push(`${n}x`);
    }
  }

  /* ---------- valor ---------- */
  // Candidatos: com R$, com vírgula decimal, com milhar, decimal com
  // ponto ("45.9" = 45,90) ou inteiros. Prefere quem tem vírgula/R$;
  // senão o último número (assim o "99" de "99 food 45" não vira valor).
  const amountRe = /(r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+,\d{1,2}|\d+\.\d{1,2}|\d+)/gi;
  const candidates = [...restNorm.matchAll(amountRe)]
    .filter((m) => amountTokenToCents(m[0]) !== null);
  let amountCents: number | null = null;
  if (candidates.length > 0) {
    const withDecimal = candidates.filter((m) => m[0].includes(",") || m[1]);
    const chosen = (withDecimal.length ? withDecimal : candidates).at(-1)!;
    amountCents = amountTokenToCents(chosen[0]);
    cutMatch(chosen);
    if (amountCents !== null) detected.push("valor");
  }

  /* ---------- caixinha, aporte e resgate ---------- */
  let caixinhaId: number | null = null;
  let caixinhaName: string | null = null;
  const caixinhaWord = restNorm.match(/\bcaixinha\b/);
  // Casa pelo nome inteiro ou por palavra significativa do nome
  // ("caixinha sonho" casa com "Meu sonho de consumo").
  const nameWords = (name: string) =>
    normalize(name).split(/\s+/).filter((w) => w.length >= 3);
  let bestCaixinha: { c: QuickCaixinha; score: number } | null = null;
  for (const c of ctx.caixinhas) {
    const full = normalize(c.name);
    let score = 0;
    if (full.length >= 3 && restNorm.includes(full)) score = 100 + full.length;
    else {
      const hits = nameWords(c.name).filter((w) =>
        new RegExp(`\\b${escapeRegExp(w)}\\b`).test(restNorm));
      if (hits.length) score = hits.reduce((s, w) => s + w.length, 0);
    }
    if (score > 0 && (!bestCaixinha || score > bestCaixinha.score)) {
      bestCaixinha = { c, score };
    }
  }
  const isAporte = /\b(aporte|aportar|guardei|guardar|investi|investir)\b/.test(restNorm);
  const isResgate = /\b(resgate|resgatei|resgatar|retirei da caixinha|saquei da caixinha)\b/.test(restNorm);
  if (bestCaixinha && (caixinhaWord || isAporte || isResgate)) {
    caixinhaId = bestCaixinha.c.id;
    caixinhaName = bestCaixinha.c.name;
    detected.push(`caixinha ${caixinhaName}`);
    // Tira do texto o nome casado e a palavra "caixinha".
    const full = normalize(bestCaixinha.c.name);
    const fullIdx = restNorm.indexOf(full);
    if (fullIdx >= 0) cut(fullIdx, full.length);
    else {
      for (const w of nameWords(bestCaixinha.c.name)) {
        const m = restNorm.match(new RegExp(`\\b${escapeRegExp(w)}\\b`));
        if (m) cutMatch(m);
      }
    }
    const cw = restNorm.match(/\bcaixinha\b/);
    if (cw) cutMatch(cw);
  }

  /* ---------- tipo ---------- */
  const receitaWords = /\b(salario|recebi|recebido|receita|resgate|resgatei|freelance|vendi|venda|reembolso|entrou|ganhei|premio|juros recebidos)\b/;
  const despesaWords = /\b(aporte|aportar|paguei|compra|comprei|gastei|saiu)\b/;
  let type: "receita" | "despesa" = "despesa";
  let typeFromKeyword = false;
  if (isResgate || receitaWords.test(restNorm)) { type = "receita"; typeFromKeyword = true; }
  else if (isAporte || despesaWords.test(restNorm)) { type = "despesa"; typeFromKeyword = true; }
  if (typeFromKeyword) detected.push(type === "receita" ? "receita" : "despesa");

  /* ---------- forma de pagamento e qual cartão/banco ---------- */
  let paymentMethod: PaymentMethod | null = null;
  let cardLabel: string | null = null;
  const labelAfter = (match: RegExpMatchArray): string | null => {
    const after = rest.slice((match.index ?? 0) + match[0].length);
    const words = after.trim().split(/\s+/).filter(Boolean);
    const labelWords: string[] = [];
    for (const w of words) {
      const nw = normalize(w).replace(/[^a-z0-9]/g, "");
      if (!nw || STOP_LABEL_WORDS.has(nw)) {
        if (labelWords.length) break;
        continue;
      }
      labelWords.push(w.replace(/[,;]$/, ""));
      if (labelWords.length >= 4) break;
    }
    const label = labelWords.join(" ").trim();
    return label ? titleCase(label) : null;
  };
  const paymentPatterns: {
    re: RegExp; method: PaymentMethod; withLabel: boolean;
  }[] = [
    { re: /\b(cartao corp|vale refeicao|vale alimentacao|vr|va)\b/, method: "Cartão Corp (VR)", withLabel: false },
    { re: /\b(cartao de debito|debito|no debito)\b/, method: "Cartão de Débito", withLabel: true },
    { re: /\b(cartao de credito|credito|no cartao|cartao)\b/, method: "Cartão de Crédito", withLabel: true },
    { re: /\b(transferencia bancaria|transferencia|ted|doc)\b/, method: "Transferência bancária", withLabel: true },
    { re: /\bpix\b/, method: "Pix", withLabel: false },
    { re: /\b(boleto)\b/, method: "Boleto", withLabel: false },
    { re: /\b(dinheiro|especie|em maos)\b/, method: "Dinheiro", withLabel: false },
  ];
  for (const p of paymentPatterns) {
    const m = restNorm.match(p.re);
    if (!m) continue;
    paymentMethod = p.method;
    detected.push(p.method);
    if (p.withLabel) {
      cardLabel = labelAfter(m);
      if (cardLabel) {
        detected.push(p.method === "Transferência bancária"
          ? `banco ${cardLabel}` : `cartão ${cardLabel}`);
        // Remove o rótulo do texto restante.
        const labelNorm = normalize(cardLabel);
        const idx = restNorm.indexOf(labelNorm);
        if (idx >= 0) cut(idx, labelNorm.length);
      }
    }
    cutMatch(restNorm.match(p.re) ?? m);
    break;
  }

  /* ---------- descrição restante ---------- */
  let description = rest
    // "vence/vencimento" é a deixa da data, não parte da descrição
    // ("boleto 150 vence 10/12" -> descrição "boleto").
    .replace(/\b(vence|vencimento|vencer)(\s+(em|dia))?\b/gi, " ")
    .replace(/\b(aporte|aportar|resgate|resgatei|resgatar|paguei|comprei|recebi)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—:,. ]+|[-–—:,. ]+$/g, "");
  if (isAporte && !description) description = caixinhaName ? `Aporte ${caixinhaName}` : "Aporte";
  if (isResgate && !description) description = caixinhaName ? `Resgate ${caixinhaName}` : "Resgate";

  /* ---------- categoria: histórico, palavras-chave, caixinha ---------- */
  const categoryByName = (name: string, forType: "receita" | "despesa") =>
    ctx.categories.find((c) =>
      c.type === forType && normalize(c.name) === normalize(name)) ?? null;
  let categoryId: number | null = null;

  if (isAporte || isResgate) {
    categoryId = categoryByName("Investimentos", type)?.id ?? null;
    if (categoryId !== null) detected.push("categoria Investimentos");
  }

  const descNorm = normalize(description);
  if (categoryId === null && descNorm.length >= 3) {
    const matches = ctx.suggestions
      .map((sg) => ({ sg, key: normalize(sg.description) }))
      .filter(({ key }) => key === descNorm || key.startsWith(descNorm)
        || descNorm.startsWith(key) || key.includes(descNorm) || descNorm.includes(key))
      .sort((a, b) => {
        const score = (k: string) => (k === descNorm ? 3 : k.startsWith(descNorm) || descNorm.startsWith(k) ? 2 : 1);
        return score(b.key) - score(a.key) || b.sg.count - a.sg.count;
      });
    const best = matches[0]?.sg;
    if (best) {
      if (!typeFromKeyword) type = best.type;
      const cat = ctx.categories.find((c) => c.id === best.categoryId && c.type === type);
      if (cat) {
        categoryId = cat.id;
        detected.push(`categoria ${cat.name} (histórico)`);
      }
      if (paymentMethod === null && best.paymentMethod) {
        paymentMethod = best.paymentMethod;
        cardLabel = best.cardLabel;
        detected.push(`${best.paymentMethod} (histórico)`);
      }
    }
  }

  if (categoryId === null) {
    const keywordCategories: { re: RegExp; names: string[] }[] = [
      { re: /\b(salario|pagamento do trabalho)\b/, names: ["Salário"] },
      { re: /\b(ifood|99 ?food|delivery|rappi)\b/, names: ["App Delivery", "Lazer", "Mercado"] },
      { re: /\b(mercado|supermercado|feira|atacadao|assai|carrefour)\b/, names: ["Mercado"] },
      { re: /\b(uber|99|onibus|metro|gasolina|combustivel|estacionamento)\b/, names: ["Transporte"] },
      { re: /\b(farmacia|remedio|medico|dentista|exame)\b/, names: ["Saúde"] },
      { re: /\b(aluguel|condominio)\b/, names: ["Moradia"] },
      { re: /\b(luz|agua|internet|telefone|energia)\b/, names: ["Contas da casa"] },
      { re: /\b(netflix|spotify|assinatura|youtube|prime)\b/, names: ["Assinaturas"] },
      { re: /\b(curso|faculdade|escola|livro)\b/, names: ["Educação"] },
      { re: /\b(freelance|freela|extra)\b/, names: ["Freelance / extras"] },
      { re: /\b(aporte|resgate|investimento)\b/, names: ["Investimentos"] },
    ];
    for (const k of keywordCategories) {
      if (!k.re.test(norm)) continue;
      for (const name of k.names) {
        const cat = categoryByName(name, type);
        if (cat) {
          categoryId = cat.id;
          detected.push(`categoria ${cat.name}`);
          break;
        }
      }
      if (categoryId !== null) break;
    }
  }

  if (!description && paymentMethod) description = paymentMethod;
  return {
    type, amountCents, description, categoryId,
    paymentMethod, cardLabel,
    caixinhaId: isAporte || isResgate ? caixinhaId : null,
    sourceCaixinhaId: isAporte || isResgate ? null : caixinhaId,
    date, status, installments,
    detected,
  };
}
