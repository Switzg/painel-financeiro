/* Preferências da CONTA (schema v36): escolhas do painel que valem
   em qualquer aparelho — ordem/blocos ocultos do painel e do resumo,
   filtros salvos do extrato, primeiros passos dispensados e alertas
   dispensados. Antes ficavam só no localStorage do aparelho (e os
   alertas dispensados nem eram separados por conta), então aparelho
   novo/navegação anônima voltava tudo ao padrão e outra conta no
   mesmo aparelho herdava as dispensas de alerta.

   Guardadas como JSON em users.account_prefs (NULL = conta ainda não
   migrou; o cliente sobe as cópias locais antigas no primeiro login).
   Tema/acessibilidade, olho de privacidade e modo foco NÃO entram:
   fazem sentido por aparelho/tela e continuam locais.

   Arquivo puro (sem dependências) para servidor e cliente usarem a
   mesma validação — lixo vira campo ausente, nunca quebra a conta. */

export type AccountLayout = {
  order: string[];
  hidden: string[];
};

export type AccountSavedFilter = {
  id: string;
  name: string;
  search: string;
  type: "todos" | "receita" | "despesa";
  status: "todos" | "pago" | "pendente";
  categoryId: number;
  sort: "data" | "maior" | "menor";
  group: "data" | "categoria" | "pagamento" | "tipo" | "situacao";
};

/* Todos os campos opcionais: campo ausente = ainda não definido na
   conta (o cliente pode migrar a cópia local antiga); campo presente
   (mesmo vazio/false) = escolha já registrada na conta e vale mais
   que qualquer cópia local. */
export type AccountPrefs = {
  panelLayout?: AccountLayout;
  resumoLayout?: AccountLayout;
  savedFilters?: AccountSavedFilter[];
  onboardingHidden?: boolean;
  dismissedAlerts?: string[];
};

const GROUP_MODES = ["data", "categoria", "pagamento", "tipo", "situacao"] as const;

function cleanStrings(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const value = item.slice(0, maxLen);
    if (!value || out.includes(value)) continue;
    out.push(value);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeLayout(raw: unknown): AccountLayout | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const source = raw as Partial<AccountLayout>;
  return {
    order: cleanStrings(source.order, 24, 48),
    hidden: cleanStrings(source.hidden, 24, 48),
  };
}

/** Valida filtros salvos; item inválido é descartado, resto fica. */
export function normalizeSavedFilters(raw: unknown): AccountSavedFilter[] {
  if (!Array.isArray(raw)) return [];
  const out: AccountSavedFilter[] = [];
  for (const item of raw.slice(0, 24)) {
    if (!item || typeof item !== "object") continue;
    const f = item as Partial<AccountSavedFilter>;
    if (typeof f.id !== "string" || !f.id || typeof f.name !== "string"
      || !f.name.trim()) continue;
    out.push({
      id: f.id.slice(0, 80),
      name: f.name.trim().slice(0, 48),
      search: typeof f.search === "string" ? f.search.slice(0, 120) : "",
      type: f.type === "receita" || f.type === "despesa" ? f.type : "todos",
      status: f.status === "pago" || f.status === "pendente" ? f.status : "todos",
      categoryId: Number.isSafeInteger(f.categoryId) && (f.categoryId ?? 0) > 0
        ? f.categoryId! : 0,
      sort: f.sort === "maior" || f.sort === "menor" ? f.sort : "data",
      group: (GROUP_MODES as readonly string[]).includes(f.group as string)
        ? f.group! : "data",
    });
  }
  return out;
}

/** Normaliza um objeto de preferências (parcial ou completo). Só os
    campos presentes E válidos entram; campo inválido é ignorado em
    vez de apagar o que já estava guardado. */
export function normalizeAccountPrefs(raw: unknown): AccountPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const out: AccountPrefs = {};
  if ("panelLayout" in source) {
    const layout = normalizeLayout(source.panelLayout);
    if (layout) out.panelLayout = layout;
  }
  if ("resumoLayout" in source) {
    const layout = normalizeLayout(source.resumoLayout);
    if (layout) out.resumoLayout = layout;
  }
  if ("savedFilters" in source && Array.isArray(source.savedFilters)) {
    out.savedFilters = normalizeSavedFilters(source.savedFilters);
  }
  if (typeof source.onboardingHidden === "boolean") {
    out.onboardingHidden = source.onboardingHidden;
  }
  if ("dismissedAlerts" in source && Array.isArray(source.dismissedAlerts)) {
    // Só os 100 mais recentes, como era no aparelho.
    out.dismissedAlerts = cleanStrings(source.dismissedAlerts, 500, 200).slice(-100);
  }
  return out;
}

/** Lê users.account_prefs: NULL/lixo = ainda não migrou (null);
    JSON válido = preferências da conta (pode ser {}). */
export function parseAccountPrefs(raw: unknown): AccountPrefs | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return normalizeAccountPrefs(parsed);
  } catch {
    return null;
  }
}
