/* Sanitização do texto rico dos Avisos (editor profissional estilo
   Quill do veja.zip, sem copiar código). Allowlist estrita: só tags de
   formatação, links/imagens https e estilos seguros (alinhamento e
   cores). Qualquer script, evento, iframe ou URL perigosa é removido.
   Usado no servidor ao salvar E no cliente ao renderizar (defesa em
   profundidade) — por isso é um módulo puro, sem dependências. */

const ALLOWED_TAGS = new Set([
  "p", "br", "strong", "b", "em", "i", "u", "s", "strike", "del",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "ul", "ol", "li", "blockquote", "pre", "code",
  "a", "span", "div", "sub", "sup", "img", "hr", "font", "mark",
]);

// Tags cujo conteúdo inteiro some junto (não só a tag).
const DROP_CONTENT_TAGS = new Set([
  "script", "style", "iframe", "object", "embed", "form", "button",
  "textarea", "select", "svg", "math", "video", "audio", "source",
  "link", "meta", "title", "head", "noscript", "template",
]);

const VOID_TAGS = new Set(["br", "img", "hr"]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_m, n: string) => {
      const code = Number(n);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => {
      const code = parseInt(n, 16);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/gi, "&");
}

/** URL segura para link/imagem: só https (e http, que o navegador
    trata igual); javascript:, data:text/html etc. são recusados. */
export function safeRichUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = decodeEntities(String(raw)).trim();
  if (!trimmed || /[\u0000-\u0020]/.test(trimmed.replace(/^https?:\/\//i, ""))) {
    // Espaço/controle no meio costuma ser tentativa de disfarçar esquema.
    if (/^(javascript|data|vbscript):/i.test(trimmed.replace(/[\u0000-\u0020]/g, ""))) {
      return null;
    }
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    // userinfo (https://site.com@malicioso/) disfarça o destino real
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/* Fontes que o editor oferece (allowlist exata, sem aspas/espaços). */
const SAFE_FONT_FAMILIES = new Map([
  ["georgia,timesnewroman,serif", "Georgia, 'Times New Roman', serif"],
  ["verdana,tahoma,sans-serif", "Verdana, Tahoma, sans-serif"],
  ["ui-monospace,couriernew,monospace", "ui-monospace, 'Courier New', monospace"],
  ["georgia", "Georgia, 'Times New Roman', serif"],
  ["verdana", "Verdana, Tahoma, sans-serif"],
  ["couriernew", "ui-monospace, 'Courier New', monospace"],
]);

function safeColor(value: string): boolean {
  return /^#[0-9a-f]{3,8}$/.test(value) ||
    /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\)$/.test(value) ||
    /^[a-z]{3,20}$/.test(value);
}

function safeStyle(raw: string): string {
  const kept: string[] = [];
  for (const part of raw.split(";")) {
    const [propRaw, ...rest] = part.split(":");
    const prop = (propRaw ?? "").trim().toLowerCase();
    const value = rest.join(":").trim().toLowerCase();
    if (!prop || !value) continue;
    if (prop === "text-align" && ["left", "center", "right", "justify"].includes(value)) {
      kept.push(`text-align:${value}`);
    } else if (
      (prop === "color" || prop === "background-color") && safeColor(value)
    ) {
      kept.push(`${prop}:${value}`);
    } else if (
      prop === "font-size" &&
      (/^(0\.75|0\.875|1|1\.125|1\.25|1\.5|1\.75|2)(em|rem)$/.test(value) ||
        ["x-small", "small", "medium", "large", "x-large", "xx-large"].includes(value))
    ) {
      /* Palavras-chave são o que o execCommand fontSize gera. */
      kept.push(`font-size:${value}`);
    } else if (prop === "font-family") {
      const family = SAFE_FONT_FAMILIES.get(value.replace(/["'\s]/g, ""));
      if (family) kept.push(`font-family:${family}`);
    } else if (prop === "margin-left" && /^\d{1,3}px$/.test(value) && parseInt(value) <= 200) {
      /* Recuo (indent) do editor. */
      kept.push(`margin-left:${value}`);
    }
  }
  return kept.join(";");
}

/** Classes de alinhamento do Quill (ql-align-center etc.) viram style. */
function alignFromClass(raw: string): string {
  const m = raw.match(/ql-align-(center|right|justify)/);
  return m ? `text-align:${m[1]}` : "";
}

type Attr = { name: string; value: string };

function parseAttrs(raw: string): Attr[] {
  const attrs: Attr[] = [];
  const re = /([a-zA-Z-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    attrs.push({
      name: m[1].toLowerCase(),
      value: m[2] ?? m[3] ?? m[4] ?? "",
    });
  }
  return attrs;
}

/**
 * Sanitiza HTML de aviso. Texto puro (avisos antigos, sem tags) é
 * devolvido escapado com quebras de parágrafo, então a renderização
 * pode usar sempre o resultado como HTML seguro.
 */
export function sanitizeRichHtml(input: string): string {
  const source = String(input ?? "");
  if (!/<[a-z][\s\S]*>/i.test(source)) {
    return source
      .split(/\n{2,}/)
      .map((para) => para.trim())
      .filter(Boolean)
      .map((para) => `<p>${escapeHtml(para).replace(/\n/g, "<br>")}</p>`)
      .join("");
  }
  let out = "";
  const open: string[] = [];
  let dropDepth = 0;
  const tokenRe = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)\s*\/?>|[^<]+|</g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(source)) !== null) {
    const token = m[0];
    if (token.startsWith("<!--")) continue;
    if (!m[1]) {
      if (dropDepth === 0) out += escapeHtml(decodeEntities(token));
      continue;
    }
    const tag = m[1].toLowerCase();
    const closing = token.startsWith("</");
    if (DROP_CONTENT_TAGS.has(tag)) {
      if (!closing && !token.endsWith("/>")) dropDepth++;
      else if (closing && dropDepth > 0) dropDepth--;
      continue;
    }
    if (dropDepth > 0) continue;
    if (!ALLOWED_TAGS.has(tag)) continue; // tag some, texto fica
    if (closing) {
      const idx = open.lastIndexOf(tag);
      if (idx === -1) continue;
      while (open.length > idx) out += `</${open.pop()}>`;
      continue;
    }
    const attrs = parseAttrs(m[2] ?? "");
    const get = (name: string) => attrs.find((a) => a.name === name)?.value ?? "";
    let attrHtml = "";
    if (tag === "a") {
      const href = safeRichUrl(get("href"));
      if (!href) continue; // link inseguro: mantém só o texto
      attrHtml = ` href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"`;
    } else if (tag === "img") {
      const rawSrc = decodeEntities(get("src")).trim();
      const src = /^\/api\/media\?t=[A-Za-z0-9_-]{43,64}$/.test(rawSrc)
        ? rawSrc : safeRichUrl(rawSrc);
      if (!src) continue;
      const alt = escapeHtml(decodeEntities(get("alt")).slice(0, 200));
      attrHtml = ` src="${escapeHtml(src)}" alt="${alt}" loading="lazy"`;
    }
    /* <font color/face> (execCommand sem CSS em navegador antigo)
       vira style seguro; qualquer outro atributo some. */
    const fontStyle: string[] = [];
    if (tag === "font") {
      const color = get("color").trim().toLowerCase();
      if (safeColor(color)) fontStyle.push(`color:${color}`);
      const family = SAFE_FONT_FAMILIES.get(
        get("face").trim().toLowerCase().replace(/["'\s]/g, ""));
      if (family) fontStyle.push(`font-family:${family}`);
    }
    const style = [safeStyle(get("style")), alignFromClass(get("class")), ...fontStyle]
      .filter(Boolean)
      .join(";");
    if (style && tag !== "a" && tag !== "img") {
      attrHtml += ` style="${escapeHtml(style)}"`;
    }
    out += `<${tag}${attrHtml}>`;
    if (!VOID_TAGS.has(tag) && !token.endsWith("/>")) open.push(tag);
    else if (!VOID_TAGS.has(tag)) out += `</${tag}>`;
  }
  while (open.length) out += `</${open.pop()}>`;
  return out;
}

/** Texto puro (para resumo/busca/validação de vazio). */
export function richTextPlain(input: string): string {
  return decodeEntities(
    String(input ?? "")
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}
