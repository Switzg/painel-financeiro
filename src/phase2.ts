/* Fase 2 das 45 melhorias: lógica pura (testável sem navegador) de
   busca global, dashboard personalizável, filtros salvos, extrato
   agrupado e calendário semanal. Layout, filtros salvos, primeiros
   passos e alertas dispensados ficam registrados NA CONTA
   (server/accountPrefs.ts), com cópia local separada por conta;
   tema/acessibilidade, olho de privacidade e modo foco continuam
   só no aparelho. */
import {
  normalizeSavedFilters, type AccountSavedFilter,
} from "../server/accountPrefs";

export type ThemeChoice = "auto" | "claro" | "escuro";
export type TextScale = "normal" | "grande" | "extra";
export type GroupMode = "data" | "categoria" | "pagamento" | "tipo" | "situacao";

export type SavedFilter = AccountSavedFilter;

export type DashboardLayout = {
  order: string[];
  hidden: string[];
};

export const normalizePhase2Search = (value: string): string =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Pontua um resultado da busca global: começo > palavra > contém. */
export function commandScore(query: string, ...fields: string[]): number {
  const q = normalizePhase2Search(query);
  if (!q) return 1;
  let best = 0;
  // Termos podem estar espalhados entre título/dica/palavras-chave.
  const combined = normalizePhase2Search(fields.join(" "));
  if (q.split(/\s+/).every((part) => combined.includes(part))) best = 25;
  for (const field of fields) {
    const f = normalizePhase2Search(field);
    if (!f) continue;
    if (f === q) best = Math.max(best, 100);
    else if (f.startsWith(q)) best = Math.max(best, 80);
    else if (f.split(/\s+/).some((word) => word.startsWith(q))) best = Math.max(best, 60);
    else if (f.includes(q)) best = Math.max(best, 40);
    else if (q.split(/\s+/).every((part) => f.includes(part))) best = Math.max(best, 25);
  }
  return best;
}

/** Mantém só blocos conhecidos, sem repetir, e completa os que faltam. */
export function normalizeLayout(
  raw: unknown,
  known: readonly string[],
): DashboardLayout {
  const source = raw && typeof raw === "object" ? raw as Partial<DashboardLayout> : {};
  const clean = (items: unknown): string[] => Array.isArray(items)
    ? [...new Set(items.filter((x): x is string =>
      typeof x === "string" && known.includes(x)))]
    : [];
  const order = clean(source.order);
  for (const key of known) if (!order.includes(key)) order.push(key);
  return { order, hidden: clean(source.hidden) };
}

export function moveLayoutItem(
  layout: DashboardLayout,
  key: string,
  direction: -1 | 1,
): DashboardLayout {
  const order = [...layout.order];
  const from = order.indexOf(key);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= order.length) return layout;
  [order[from], order[to]] = [order[to]!, order[from]!];
  return { ...layout, order };
}

export function reorderLayoutItem(
  layout: DashboardLayout,
  dragged: string,
  target: string,
): DashboardLayout {
  if (dragged === target) return layout;
  const order = layout.order.filter((key) => key !== dragged);
  const at = order.indexOf(target);
  if (at < 0 || !layout.order.includes(dragged)) return layout;
  order.splice(at, 0, dragged);
  return { ...layout, order };
}

/** Valida filtros salvos (conta ou cópia local); lixo vira lista vazia. */
export function parseSavedFilters(raw: unknown): SavedFilter[] {
  return normalizeSavedFilters(raw);
}

export type GroupableTx = {
  date: string;
  categoryName: string;
  paymentMethod: string | null;
  cardLabel: string | null;
  type: "receita" | "despesa";
  status: "pago" | "pendente";
  amountCents: number;
};

export function txGroupKey(tx: GroupableTx, mode: GroupMode): string {
  switch (mode) {
    case "categoria": return tx.categoryName || "Sem categoria";
    case "pagamento":
      return tx.paymentMethod
        ? tx.paymentMethod + (tx.cardLabel ? ` · ${tx.cardLabel}` : "")
        : "Sem forma informada";
    case "tipo": return tx.type === "receita" ? "Receitas" : "Despesas";
    case "situacao": return tx.status === "pago" ? "Pagos / recebidos" : "Pendentes";
    default: return tx.date;
  }
}

export function groupTransactions<T extends GroupableTx>(
  items: readonly T[],
  mode: GroupMode,
): { key: string; items: T[]; incomeCents: number; expenseCents: number }[] {
  const map = new Map<string, T[]>();
  for (const tx of items) {
    const key = txGroupKey(tx, mode);
    const arr = map.get(key) ?? [];
    arr.push(tx);
    map.set(key, arr);
  }
  return [...map.entries()].map(([key, grouped]) => ({
    key,
    items: grouped,
    incomeCents: grouped.filter((t) => t.type === "receita")
      .reduce((sum, t) => sum + t.amountCents, 0),
    expenseCents: grouped.filter((t) => t.type === "despesa")
      .reduce((sum, t) => sum + t.amountCents, 0),
  }));
}

/* Datas AAAA-MM-DD sem fuso: meio-dia UTC evita virar o dia. */
export function shiftDateKey(date: string, days: number): string {
  const [y = 1970, m = 1, d = 1] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12));
  return dt.toISOString().slice(0, 10);
}

/** Domingo a sábado da semana que contém a data. */
export function weekDateKeys(date: string): string[] {
  const [y = 1970, m = 1, d = 1] = date.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
  const sunday = shiftDateKey(date, -weekday);
  return Array.from({ length: 7 }, (_, i) => shiftDateKey(sunday, i));
}

export function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) as T : fallback;
  } catch {
    return fallback;
  }
}

export function writeLocalJson(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* sem storage */ }
}
