import { Suspense, createContext, lazy, useContext, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, Bell, CalendarClock, CalendarRange, Check, ChevronDown, ChevronLeft, ChevronRight, Cloud, Copy, CreditCard, Download, Eye, EyeOff, FileText, Gauge, Landmark, Lock, LogOut, Pencil, PiggyBank, Fingerprint, KeyRound, Layers, MonitorSmartphone, Plus, Receipt, Repeat, Search, Sparkles, Trophy, Zap, LayoutGrid, ShieldCheck, Camera, Plane, SlidersHorizontal, Target, Trash2, TrendingDown, TrendingUp, Upload, UserPlus, Users, Wallet, X, ArrowLeft, BadgeCheck, BarChart3, Crown, ExternalLink, Flag, Image as ImageIcon, Megaphone, MoreHorizontal, Newspaper, Pause, Play, RefreshCw, Send, Star, Tag, Terminal, Ticket, Wrench, AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Code2, Italic, Link2, List, ListOrdered, Quote, RemoveFormatting, Strikethrough, Underline, Undo2, Redo2, Highlighter, IndentDecrease, IndentIncrease, SeparatorHorizontal, Subscript, Superscript, Accessibility, ArrowDown, ArrowUp, Bookmark, CalendarDays, Command, Contrast, Focus, GripVertical, Keyboard, Moon, RotateCcw, Sun } from "lucide-react";
import { api, type AccountPrefs, type ApiResponse, type EntitlementKey, type CaixinhaKind, type CardInvoiceOut, type PaymentMethod, type PublicProfileOut, type SubscriptionStatus, type SiteSettingsOut, type TicketOut, type TicketPriority } from "./api";
import type { QuickEntryResult } from "./quickEntry";
import { ErrorCard, ErrorScreen, isKnownPath } from "./ErrorPage";
import { LegalFooter, legalPageFromPath } from "./LegalFooter";
import { BrandLogo, BrandName } from "./Brand";
import {
  COOKIES_POLICY_VERSION, PRIVACY_POLICY_VERSION,
} from "../server/legal";
import { richTextPlain, sanitizeRichHtml } from "../server/richText";
import { goalMilestones } from "../server/phase3";
import {
  commandScore, groupTransactions, moveLayoutItem, normalizeLayout,
  parseSavedFilters, readLocalJson, reorderLayoutItem, shiftDateKey,
  weekDateKeys, writeLocalJson,
  type DashboardLayout, type GroupMode, type SavedFilter,
  type TextScale, type ThemeChoice,
} from "./phase2";

/* Code-splitting: telas e diálogos secundários ficam em src/lazy/ e só
   são baixados quando abertos pela primeira vez (o painel inicial não
   carrega caixinhas, ano em revista, relatório, importação/exportação
   nem as páginas legais). preloadLazy aquece o chunk ao abrir "Mais
   ações" ou passar o mouse/foco nas abas, para o clique não esperar. */
const CaixinhasPage = lazy(() => import("./lazy/CaixinhasPage").then((m) => ({ default: m.CaixinhasPage })));
const YearReviewPage = lazy(() => import("./lazy/YearReviewPage").then((m) => ({ default: m.YearReviewPage })));
const ReportDialog = lazy(() => import("./lazy/ReportDialog").then((m) => ({ default: m.ReportDialog })));
const QuickEntryDialog = lazy(() => import("./lazy/QuickEntryDialog").then((m) => ({ default: m.QuickEntryDialog })));
const ExportDialog = lazy(() => import("./lazy/DataDialogs").then((m) => ({ default: m.ExportDialog })));
const ImportDialog = lazy(() => import("./lazy/DataDialogs").then((m) => ({ default: m.ImportDialog })));
const StatementImportDialog = lazy(() => import("./lazy/DataDialogs").then((m) => ({ default: m.StatementImportDialog })));
const BulkDeleteDialog = lazy(() => import("./lazy/DataDialogs").then((m) => ({ default: m.BulkDeleteDialog })));
const LegalPage = lazy(() => import("./LegalPages").then((m) => ({ default: m.LegalPage })));
const PlansDialog = lazy(() => import("./Features").then((m) => ({ default: m.PlansDialog })));
const SplitDialog = lazy(() => import("./Features").then((m) => ({ default: m.SplitDialog })));
const SubscriptionsDialog = lazy(() => import("./Features").then((m) => ({ default: m.SubscriptionsDialog })));
const SimulatorDialog = lazy(() => import("./Features").then((m) => ({ default: m.SimulatorDialog })));
const TripsDialog = lazy(() => import("./Features").then((m) => ({ default: m.TripsDialog })));
const GenericImportDialog = lazy(() => import("./Features").then((m) => ({ default: m.ImportDialog })));
const InsightsDialog = lazy(() => import("./Features").then((m) => ({ default: m.InsightsDialog })));
const Phase3Dialog = lazy(() => import("./lazy/Phase3Dialog").then((m) => ({ default: m.Phase3Dialog })));
const Phase4Dialog = lazy(() => import("./lazy/Phase4Dialog").then((m) => ({ default: m.Phase4Dialog })));
const ExpansionDialog = lazy(() => import("./lazy/ExpansionDialog").then((m) => ({ default: m.ExpansionDialog })));
const PublicSite = lazy(() => import("./PublicSite").then((m) => ({ default: m.PublicSite })));
const preloadLazy = {
  caixinhas: () => { void import("./lazy/CaixinhasPage"); },
  ano: () => { void import("./lazy/YearReviewPage"); },
  acoes: () => {
    void import("./Features");
    void import("./lazy/DataDialogs");
    void import("./lazy/QuickEntryDialog");
    void import("./lazy/ReportDialog");
    void import("./lazy/Phase4Dialog");
    void import("./lazy/Phase3Dialog");
    void import("./lazy/ExpansionDialog");
  },
};

function LazyFallback() {
  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/50 p-4" role="status" aria-label="Carregando">
      <div className="rounded-3xl bg-[var(--surface)] px-6 py-5 text-sm font-black shadow-2xl">
        Carregando…
      </div>
    </div>
  );
}

// Limites dos campos, espelhando a validação do servidor (api/index.ts).
export const FIELDS = {
  addCategory: { name: { maxLength: 40 } },
  addTransaction: {
    description: { maxLength: 140 },
    cardLabel: { maxLength: 60 },
    installments: { type: "number", min: 2, max: 48, inputMode: "numeric" as const },
  },
  register: {
    name: { maxLength: 80 },
    username: { maxLength: 32 },
    email: { maxLength: 160 },
    password: { minLength: 10, maxLength: 200 },
  },
  login: {
    email: { maxLength: 160 },
    password: { maxLength: 200 },
  },
  adminUpdateRegistration: {
    maxUsers: { type: "number", min: 1, max: 1000, inputMode: "numeric" as const },
  },
  addCaixinha: { name: { maxLength: 60 } },
};

type AuthUser = ApiResponse<typeof api, "getAuthState">["user"];
/* Sessão pode estar vazia: visitante sem login vê os painéis de
   quem optou por gastos públicos, somente leitura, e só entra ao tentar lançar,
   editar, excluir ou exportar (requireLogin abre a tela de entrada). */
type Session = {
  token: string;
  user: AuthUser;
  canRegister: boolean;
  site: SiteSettingsOut;
  logout: () => void;
  requireLogin: () => void;
};
const AuthContext = createContext<Session | null>(null);
export function useAuth(): Session {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("Sessão não encontrada.");
  return ctx;
}

/* Gate por plano das telas principais (caixinhas, ano em revista,
   cartões/faturas, exportar): pergunta ao servidor antes de mostrar
   a tela, para não parecer que a função existe mas não funciona.
   Visitante sem login passa direto: vê só o painel público, em
   leitura, e o login é pedido ao tentar mexer. Leitura do que já
   existe continua no servidor; aqui só evitamos a tela morta. */
function PlanGate({ feature, label, onOpenPlans, overlay = false, children }: {
  feature: EntitlementKey; label: string;
  onOpenPlans?: () => void; overlay?: boolean; children: ReactNode;
}) {
  const { token, user } = useAuth();
  const gate = useQuery({
    queryKey: ["feature-access", feature],
    queryFn: () => api.featureAccess({ token, feature }),
    enabled: Boolean(user && token),
    staleTime: 60_000,
  });
  if (!user) return <>{children}</>;
  const box = (inner: ReactNode) => overlay ? (
    <div className="fixed inset-0 z-[70] grid place-items-center bg-black/50 p-4"
      role="dialog" aria-modal="true" aria-label={label}>
      <div className="w-full max-w-md rounded-3xl bg-[var(--surface)] p-5 shadow-2xl">
        {inner}
      </div>
    </div>
  ) : (
    <section aria-label={label}
      className="card min-w-0 p-5 text-center sm:p-6">{inner}</section>
  );
  if (gate.isPending) {
    return box(<p role="status" className="text-sm font-black">
      Conferindo seu plano…</p>);
  }
  if (gate.isError) {
    return box(<>
      <p role="alert" className="text-sm font-black text-[var(--expense)]">
        Não foi possível conferir seu plano agora.
      </p>
      <button type="button" onClick={() => void gate.refetch()}
        className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--border)] px-5 py-2 text-sm font-extrabold hover:border-[var(--brand)]">
        <RefreshCw size={15} /> Tentar de novo
      </button>
    </>);
  }
  if (!gate.data.allowed) {
    return box(<>
      <Lock size={26} className="mx-auto text-[var(--amber)]" aria-hidden />
      <p className="mt-2 text-base font-black">
        {label} não está liberado no seu plano atual
      </p>
      <p className="mx-auto mt-1 max-w-sm text-sm font-semibold text-[var(--dim)]">
        A tela existe, mas o seu plano não libera este recurso — por
        isso ela não abre para mexer. Veja os planos e ative com uma
        licença ou cupom para usar.
      </p>
      {onOpenPlans && (
        <button type="button" onClick={onOpenPlans}
          className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-black text-[var(--on-accent)]">
          <Crown size={16} /> Ver planos
        </button>
      )}
    </>);
  }
  return <>{children}</>;
}

/* Remove um parâmetro já processado da barra de endereço sem criar
   entrada nova no histórico e sem apagar o estado atual (pfNav do
   botão voltar) nem os demais parâmetros/hash da URL. */
function removeUrlParam(name: string) {
  const params = new URLSearchParams(window.location.search);
  if (!params.has(name)) return;
  params.delete(name);
  const query = params.toString();
  window.history.replaceState(
    window.history.state, "",
    `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
  );
}

export type TxType = "receita" | "despesa";
type TxStatus = "pago" | "pendente";
export type Dashboard = ApiResponse<typeof api, "getDashboard">;
export type Tx = Dashboard["transactions"][number];
export type Category = Dashboard["categories"][number];

/* Dropdown próprio (substitui o select nativo, com cara de sistema):
   botão e lista com a identidade marinho/âmbar do painel. A lista é
   fixa na tela via portal no body (sem ancestral com transform/
   animação deslocando as coordenadas), posição calculada do botão,
   virando para cima perto do rodapé, para não ser cortada por
   modal/cartão com rolagem, e fica
   sempre dentro da largura da tela no celular. Fecha ao clicar fora,
   Esc ou Tab; setas/Home/End navegam, Enter/Espaço escolhe e digitar
   a primeira letra pula para a opção. Valores e handlers iguais aos
   do select: onChange recebe o value (string) da opção escolhida. */
type DropdownOption = { value: string; label: ReactNode };
/* Posição da lista em coordenadas da janela (viewport): colada abaixo
   do botão, ou acima se faltar espaço; nunca sai da tela. */
export function dropdownPosition(rect: { left: number; right: number; top: number; bottom: number; width: number }, vw: number, vh: number) {
  const spaceBelow = vh - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const up = spaceBelow < 220 && spaceAbove > spaceBelow;
  const width = Math.min(Math.max(rect.width, 180), vw - 16);
  return {
    ...(up ? { bottom: vh - rect.top + 6 } : { top: rect.bottom + 6 }),
    left: Math.min(Math.max(8, rect.left), Math.max(8, vw - width - 8)),
    width,
    maxHeight: Math.max(120, Math.min(320, up ? spaceAbove : spaceBelow)),
  };
}
export function Dropdown({ ariaLabel, value, options, onChange, className = "", wrapperClassName = "", disabled = false }: {
  ariaLabel: string;
  value: string | number;
  options: DropdownOption[];
  onChange: (value: string) => void;
  className?: string;
  wrapperClassName?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const valueStr = String(value);
  const selectedIndex = options.findIndex((o) => o.value === valueStr);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const openMenu = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPos(dropdownPosition(rect, window.innerWidth, window.innerHeight));
    setActive(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  };
  const close = () => setOpen(false);
  const choose = (v: string) => { onChange(v); close(); buttonRef.current?.focus(); };

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node) && !listRef.current?.contains(e.target as Node)) close();
    };
    const onScroll = (e: Event) => {
      if (listRef.current?.contains(e.target as Node)) return;
      close();
    };
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (options.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) openMenu();
      else setActive((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    } else if (e.key === "Home" && open) { e.preventDefault(); setActive(0); }
    else if (e.key === "End" && open) { e.preventDefault(); setActive(options.length - 1); }
    else if ((e.key === "Enter" || e.key === " ") && open) {
      e.preventDefault();
      if (options[active]) choose(options[active].value);
    } else if (e.key === "Escape" && open) { e.preventDefault(); close(); }
    else if (e.key === "Tab" && open) close();
    else if (open && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const i = options.findIndex((o) => typeof o.label === "string" &&
        o.label.toLocaleLowerCase("pt-BR").startsWith(e.key.toLocaleLowerCase("pt-BR")));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <div ref={rootRef} className={`relative min-w-0 ${wrapperClassName}`}>
      <button ref={buttonRef} type="button" aria-label={ariaLabel} aria-haspopup="listbox"
        aria-expanded={open} aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        disabled={disabled} onKeyDown={onKeyDown}
        onClick={() => (open ? close() : openMenu())}
        style={open ? { borderColor: "var(--amber)", boxShadow: "0 0 0 3px color-mix(in srgb, var(--amber) 25%, transparent)" } : undefined}
        className={`${className} flex cursor-pointer items-center justify-between gap-2 text-left normal-case tracking-normal transition-colors hover:border-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-60`}>
        <span className="min-w-0 flex-1 truncate">{selected?.label ?? valueStr}</span>
        <ChevronDown size={16} aria-hidden
          className={`shrink-0 text-[var(--amber)] transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && pos && createPortal(
        <div ref={listRef} id={listId} role="listbox" aria-label={ariaLabel}
          className="dropdown-pop fixed z-[70] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl shadow-black/25"
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}>
          {options.map((o, i) => {
            const isSelected = o.value === valueStr;
            return (
              <div key={`${o.value}-${i}`} id={`${listId}-${i}`} role="option" aria-selected={isSelected}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(o.value)}
                className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm ${
                  isSelected
                    ? "bg-[var(--amber-soft)] font-extrabold text-[var(--text)]"
                    : i === active
                      ? "bg-[var(--brand-soft)] font-semibold text-[var(--text)]"
                      : "font-semibold text-[var(--dim)]"}`}>
                <span className="min-w-0 flex-1">{o.label}</span>
                {isSelected && <Check size={16} aria-hidden className="shrink-0 text-[var(--amber)]" />}
              </div>
            );
          })}
        </div>, document.body)}
    </div>
  );
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const CORES = ["#0E2A47", "#D97706", "#0F766E", "#7C3AED", "#DB2777", "#0891B2", "#4D7C0F", "#B91C1C", "#EA580C", "#64748B"];

// Formas de pagamento (mesma lista validada no servidor). Só as de
// cartão pedem "qual cartão?".
export const PAYMENT_METHODS: PaymentMethod[] = [
  "Pix", "Transferência bancária", "Cartão de Crédito", "Cartão de Débito", "Dinheiro",
  "Cartão Corp (VR)", "Boleto", "Outro",
];
export const isCardPayment = (m: PaymentMethod | "" | null | undefined) =>
  m === "Cartão de Crédito" || m === "Cartão de Débito" || m === "Cartão Corp (VR)" || m === "Transferência bancária";
export const paymentLabel = (tx: { paymentMethod: PaymentMethod | null; cardLabel: string | null }) =>
  tx.paymentMethod ? tx.paymentMethod + (tx.cardLabel ? ` · ${tx.cardLabel}` : "") : "";

// Tipos de caixinha do Nubank, com o percentual do CDI sugerido ao criar
// (editável no formulário — o rendimento real varia por caixinha).
export const CAIXINHA_KINDS: { kind: CaixinhaKind; suggestedCdi: number | null }[] = [
  { kind: "Caixinha Turbo", suggestedCdi: 115 },
  { kind: "RDB imediato (100% do CDI)", suggestedCdi: 100 },
  { kind: "RDB Planejado", suggestedCdi: 103 },
  { kind: "Caixinha de objetivo/meta", suggestedCdi: 100 },
  { kind: "Outro", suggestedCdi: null },
];

// Histórico principal: nunca mais de 200 itens exibidos por vez.
// Começa com 50, "mostrar mais" sobe de 50 em 50 até 200 e, passando
// disso, a navegação vira paginação (páginas de até 200).
const HISTORY_MAX = 200;
const HISTORY_STEP = 50;

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
/* Olho de privacidade: esconde todos os valores monetários da tela
   (persistido no navegador). fmt/fmtShort consultam esta flag; o
   provedor abaixo mantém flag e estado em sincronia e força a
   re-renderização da árvore ao alternar. Exportação não usa fmt. */
let hideValuesFlag = false;
try { hideValuesFlag = localStorage.getItem("pf-hide-values") === "1"; } catch { /* sem storage */ }
/* Máscara da visão pública (opção do admin): visitante vê ••• mesmo
   com o olho aberto. O servidor já manda os valores zerados. */
let publicMaskFlag = false;
/** Sincroniza a máscara pública fora do render (efeitos). */
export function setPublicMaskFlag(value: boolean): boolean {
  if (publicMaskFlag === value) return false;
  publicMaskFlag = value;
  return true;
}
const PrivacyContext = createContext<{ hidden: boolean; toggle: () => void }>({
  hidden: false, toggle: () => undefined,
});
export function usePrivacy() { return useContext(PrivacyContext); }
export const fmt = (cents: number) => (hideValuesFlag || publicMaskFlag ? "R$ •••••" : brl.format(cents / 100));
export const fmtShort = (cents: number) => {
  if (hideValuesFlag || publicMaskFlag) return "R$ •••";
  const v = cents / 100;
  if (Math.abs(v) >= 1000) return `${v < 0 ? "−" : ""}R$ ${(Math.abs(v) / 1000).toFixed(1).replace(".", ",")} mil`;
  return fmt(cents);
};
/* Rótulo de gráfico no celular: valor arredondado sem centavos
   ("R$ 512"), para caber na coluna sem sobrepor o vizinho. O valor
   exato continua no title/cartões; olho de privacidade é respeitado. */
export const fmtChartShort = (cents: number) => {
  if (hideValuesFlag || publicMaskFlag) return "R$ •••";
  const v = cents / 100;
  if (Math.abs(v) >= 1000) return fmtShort(cents);
  return `${v < 0 ? "−" : ""}R$ ${Math.round(Math.abs(v)).toLocaleString("pt-BR")}`;
};
export const fmtSigned = (tx: { type: TxType; amountCents: number }) =>
  `${tx.type === "receita" ? "+" : "−"} ${fmt(tx.amountCents)}`;

function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function shiftMonth(month: string, delta: number) {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function monthLabel(month: string) {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const nome = MESES[m - 1] ?? "";
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${y}`;
}
export function monthShortLabel(month: string) {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  return `${MESES_CURTOS[m - 1] ?? ""}/${String(y).slice(2)}`;
}
export function dateLabel(date: string) {
  const [y = 1970, m = 1, d = 1] = date.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  const weekday = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][dt.getDay()] ?? "";
  return `${String(d).padStart(2, "0")} ${MESES_CURTOS[m - 1] ?? ""} · ${weekday}`;
}
function dueLabel(date: string) {
  const today = todayStr();
  if (date === today) return "vence hoje";
  const diff = Math.round((new Date(`${date}T12:00:00`).getTime() - new Date(`${today}T12:00:00`).getTime()) / 86400000);
  if (diff === 1) return "vence amanhã";
  if (diff > 1) return `em ${diff} dias`;
  if (diff === -1) return "venceu ontem";
  return `venceu há ${-diff} dias`;
}
/** Busca sem acento nem maiúscula: "cartao" acha "Cartão". */
export const normalizeSearch = (v: string): string =>
  v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function parseAmountToCents(raw: string): number | null {
  const s = raw.trim().replace(/[R$\s]/g, "");
  if (!s) return null;
  // Só valor comum: "1e3" e "0x10" não viram R$ 1.000/R$ 16.
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+\.\d{1,2}$/.test(s)) {
    return null;
  }
  // "1.000" sem vírgula é milhar (R$ 1.000), não R$ 1 — mesmo critério
  // do lançamento rápido. "45.9"/"45.90" seguem decimal com ponto.
  const normalized = s.includes(",")
    ? s.replace(/\./g, "").replace(",", ".")
    : /^\d{1,3}(\.\d{3})+$/.test(s) ? s.replace(/\./g, "") : s;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}
export function centsToInput(cents: number) {
  return (cents / 100).toFixed(2).replace(".", ",");
}
function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

/* Skeleton de carregamento: blocos no formato do conteúdo, em vez
   de tela vazia enquanto os dados chegam. */
export function PanelSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="view-enter">
      <div className="skeleton h-44 sm:h-52" aria-hidden />
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden>
        <div className="skeleton h-24" /><div className="skeleton h-24" />
        <div className="skeleton h-24" /><div className="skeleton h-24" />
      </div>
      <div className="skeleton mt-4 h-64" aria-hidden />
      <span className="sr-only">{label}</span>
    </div>
  );
}

/* Tela inicial enquanto a autenticação responde. Se passar de 10 s
   (rede pendurada, servidor frio), mostra o que está acontecendo e
   um botão para tentar de novo — nunca um carregamento sem fim e
   sem saída. */
function AuthLoading({ onRetry }: { onRetry: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 10_000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <div className="mx-auto w-full max-w-[88rem] px-3 pt-8 sm:px-6">
        <PanelSkeleton label="Carregando o painel" />
        {slow && (
          <div role="status" className="mx-auto mt-6 max-w-md text-center">
            <p className="text-sm font-semibold text-[var(--dim)]">
              Está demorando mais que o normal para entrar. Confira sua
              conexão e tente de novo — seus dados continuam salvos.
            </p>
            <button type="button" onClick={onRetry}
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-extrabold text-[var(--on-accent)]">
              Tentar de novo
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* Menu próprio da administração: na view admin, o cabeçalho e as abas
   do site somem e entra esta navegação de seções, com volta clara ao
   site. Cada seção mostra só o seu bloco (menos poluição). */
type AdminSection = "visao" | "usuarios" | "financeiro" | "comercio" | "tickets" | "conteudo" | "denuncias" | "console" | "configuracoes";
/* Seções com subconteúdos ganham dropdown próprio no menu: cada
   subitem é uma tela separada (nada de empilhar 3 conteúdos numa
   tela só). Seção sem subs continua botão direto. */
type AdminSubItem = { value: string; label: string; hint: string; Icon: typeof Gauge };
type AdminMenuItem = {
  value: AdminSection; label: string; shortLabel?: string; Icon: typeof Gauge; subs?: AdminSubItem[];
  /* Nome sempre visível e botão direto, sem dropdown (Visão geral,
     como era antes, a pedido do Gustavo). */
  alwaysLabel?: boolean;
};
const ADMIN_SECTIONS: AdminMenuItem[] = [
  { value: "visao", Icon: Gauge, label: "Visão geral", alwaysLabel: true },
  { value: "usuarios", Icon: Users, label: "Usuários" },
  { value: "financeiro", Icon: Wallet, label: "Financeiro", subs: [
    { value: "assinaturas", label: "Assinaturas", hint: "Paga, atrasada ou gratuita", Icon: Crown },
    { value: "pagamentos", label: "Pagamentos", hint: "Histórico de pagamentos registrados", Icon: CreditCard },
  ] },
  { value: "comercio", Icon: Crown, label: "Planos e licenças", shortLabel: "Planos", subs: [
    { value: "planos", label: "Planos", hint: "Preços, recursos e prioridade", Icon: Crown },
    { value: "cupons", label: "Cupons", hint: "Descontos e validade", Icon: Tag },
    { value: "licencas", label: "Licenças VIP", hint: "Gerar, buscar e revogar chaves", Icon: KeyRound },
  ] },
  { value: "tickets", Icon: Ticket, label: "Tickets", subs: [
    { value: "fila", label: "Fila de tickets", hint: "Assumir, responder e fechar", Icon: Ticket },
    { value: "categorias", label: "Categorias", hint: "Categorias e prioridade base", Icon: ListOrdered },
  ] },
  { value: "conteudo", Icon: Newspaper, label: "Avisos e banners", shortLabel: "Avisos", subs: [
    { value: "avisos", label: "Avisos", hint: "Novidades para os membros", Icon: Newspaper },
    { value: "banners", label: "Banners", hint: "Faixa no topo do painel", Icon: ImageIcon },
    { value: "imagens", label: "Biblioteca de imagens", hint: "Imagens guardadas no site", Icon: Layers },
  ] },
  { value: "denuncias", Icon: Flag, label: "Denúncias" },
  { value: "console", Icon: Terminal, label: "Console" },
  /* Configurações do SITE (não da conta: senha, 2FA, sessões e
     passkey ficam em Configurações da conta, para todos, sem
     duplicar aqui). Botão direto, sem dropdown: página única com
     Geral, Registros, Manutenção, Visão pública e Backup juntos. */
  { value: "configuracoes", Icon: SlidersHorizontal, label: "Configurações do site", shortLabel: "Configurações" },
];
const adminDefaultSub = (section: AdminSection): string =>
  ADMIN_SECTIONS.find((i) => i.value === section)?.subs?.[0]?.value ?? "";

/* Item do menu admin: só o ícone, para nenhuma seção ficar
   escondida/cortada (ex.: "Configurações do site" no fim da fila).
   O nome aparece expandido no item selecionado e como tooltip
   suave ao passar o mouse/focar nos demais. Com subs, o clique
   abre dropdown próprio (portal no body, ancorado ao botão,
   navy/âmbar) para escolher a tela; sem subs, navega direto. No
   celular os ícones dividem a largura (todos cabem) e o
   selecionado ganha espaço extra para mostrar o nome. */
function AdminMenuButton({ item, section, sub, onSection }: {
  item: AdminMenuItem; section: AdminSection; sub: string;
  onSection: (s: AdminSection, sub?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tip, setTip] = useState<{ top: number; left: number } | null>(null);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const active = section === item.value;
  const close = () => setOpen(false);
  const showTip = () => {
    if (active || open || item.alwaysLabel) return;
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const estWidth = item.label.length * 7.5 + 28;
    setTip({ top: rect.bottom + 8,
      left: Math.min(Math.max(rect.left + rect.width / 2 - estWidth / 2, 8),
        Math.max(8, window.innerWidth - estWidth - 8)) });
  };
  const hideTip = () => setTip(null);
  useEffect(() => {
    if (!tip) return;
    window.addEventListener("resize", hideTip);
    window.addEventListener("scroll", hideTip, true);
    return () => {
      window.removeEventListener("resize", hideTip);
      window.removeEventListener("scroll", hideTip, true);
    };
  }, [tip]);
  const toggle = () => {
    hideTip();
    if (!item.subs) { onSection(item.value); return; }
    if (open) { close(); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const base = dropdownPosition(rect, window.innerWidth, window.innerHeight);
    const width = Math.min(Math.max(base.width, 264), window.innerWidth - 16);
    setPos({ ...base, width,
      left: Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8)) });
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node) && !listRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
    const onScroll = (e: Event) => { if (!listRef.current?.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);
  const { Icon } = item;
  const currentSub = active ? item.subs?.find((x) => x.value === sub) : undefined;
  const expanded = active || open || !!item.alwaysLabel;
  return (
    <div ref={rootRef}
      className={`relative min-w-0 transition-[flex-grow] duration-300 ease-out ${item.alwaysLabel ? "flex-[1.6_1_7rem] sm:flex-none" : expanded ? "flex-[1.8_1_7.5rem] sm:flex-none" : "flex-[1_1_3.25rem] sm:flex-none"}`}>
      <button ref={buttonRef} type="button" onClick={toggle} aria-pressed={active}
        aria-haspopup={item.subs ? "menu" : undefined}
        aria-expanded={item.subs ? open : undefined}
        aria-controls={item.subs ? listId : undefined}
        aria-label={currentSub ? `${item.label} · ${currentSub.label}` : item.label}
        onPointerEnter={(e) => { if (e.pointerType === "mouse") showTip(); }}
        onPointerLeave={hideTip}
        onFocus={showTip} onBlur={hideTip}
        className={`relative flex h-11 w-full items-center justify-center rounded-full border px-1 text-[13px] transition-[background-color,border-color,color,padding] duration-300 sm:text-sm ${expanded ? "sm:w-auto sm:px-3.5" : "sm:w-11 sm:px-0"} ${active ? "border-transparent bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:border-[var(--brand)] hover:text-[var(--text)]"}`}>
        <Icon size={18} aria-hidden className="h-4 w-4 shrink-0 sm:h-[18px] sm:w-[18px]" />
        <span aria-hidden
          className={`overflow-hidden text-ellipsis whitespace-nowrap transition-[max-width,opacity,margin] duration-300 ease-out ${expanded ? "ml-1.5 max-w-[11rem] opacity-100 sm:max-w-[16rem]" : "ml-0 max-w-0 opacity-0"}`}>
          <span className="sm:hidden">{item.shortLabel ?? item.label}</span>
          <span className="hidden sm:inline">{item.label}</span>
          {currentSub && (
            <span className="hidden font-extrabold opacity-80 sm:inline"> · {currentSub.label}</span>
          )}
        </span>
        {item.subs && expanded && (
          <ChevronDown size={14} aria-hidden
            className={`ml-1 hidden shrink-0 transition-transform duration-200 sm:block ${open ? "rotate-180" : ""}`} />
        )}
        {item.subs && !expanded && (
          <span aria-hidden className="absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-current opacity-50" />
        )}
      </button>
      {tip && !expanded && createPortal(
        <div role="tooltip"
          className="dropdown-pop pointer-events-none fixed z-[70] whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-extrabold text-[var(--text)] shadow-2xl shadow-black/25"
          style={{ top: tip.top, left: tip.left }}>
          {item.label}
        </div>, document.body)}
      {open && pos && item.subs && createPortal(
        <div ref={listRef} id={listId} role="menu" aria-label={`Subitens de ${item.label}`}
          className="dropdown-pop fixed z-[70] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl shadow-black/25"
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}>
          {item.subs.map(({ value, label, hint, Icon: SubIcon }) => {
            const current = active && sub === value;
            return (
              <button key={value} type="button" role="menuitem" aria-current={current || undefined}
                onClick={() => { close(); onSection(item.value, value); }}
                className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[var(--brand-soft)] ${current ? "bg-[var(--brand-soft)]" : ""}`}>
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--amber-soft)] text-[var(--amber)]">
                  <SubIcon size={16} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-extrabold text-[var(--text)]">{label}</span>
                  <span className="block text-xs font-semibold text-[var(--dim)]">{hint}</span>
                </span>
                {current && <Check size={16} className="shrink-0 text-[var(--brand)]" aria-hidden />}
              </button>
            );
          })}
        </div>, document.body)}
    </div>
  );
}

function AdminHeader({ section, sub, onSection, onExit, userName, bell }: {
  section: AdminSection; sub: string;
  onSection: (s: AdminSection, sub?: string) => void;
  onExit: () => void; userName?: string; bell?: ReactNode;
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/92 backdrop-blur pt-safe">
      <div className="mx-auto max-w-[88rem] px-3 pt-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <BrandLogo size={44} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-base font-black leading-tight tracking-tight sm:text-lg">Painel admin</p>
            <p className="truncate text-[11px] font-semibold text-[var(--dim)]">
              {userName ? `${userName} · administração do Meryw` : "Administração do Meryw"}
            </p>
          </div>
          {bell}
          <button type="button" onClick={onExit}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-gradient-to-b from-[#f6c453] to-[#e8a317] px-3 py-2 text-sm font-extrabold text-[#231600] shadow-[0_10px_22px_-10px_rgb(232_163_23/0.8)] sm:px-4">
            <ArrowLeft size={16} aria-hidden /> Voltar<span className="hidden min-[480px]:inline"> ao site</span>
          </button>
        </div>
        <nav aria-label="Seções da administração"
          className="mt-3 flex flex-wrap gap-1 pb-3 text-sm font-bold sm:gap-1.5">
          {ADMIN_SECTIONS.map((item) => (
            <AdminMenuButton key={item.value} item={item}
              section={section} sub={sub} onSection={onSection} />
          ))}
        </nav>
      </div>
    </header>
  );
}

/* Página inicial deslogada: quem optou por deixar os gastos
   públicos. Clicar numa pessoa mostra o painel dela (somente
   leitura) abaixo; sem clique, a seleção alterna sozinha entre
   os perfis (ver Panel). Sem e-mail nem valores nesta lista. */
function PublicProfilesStrip({ profiles, selectedId, onSelect }: {
  profiles: PublicProfileOut[];
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  return (
    <section aria-label="Gastos públicos" className="mb-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="inline-flex items-center gap-2 text-lg font-black tracking-tight">
          <Users size={19} className="text-[var(--brand)]" /> Gastos públicos
        </h2>
        <p className="text-sm font-semibold text-[var(--dim)]">
          {profiles.length === 1
            ? "1 pessoa deixou os gastos públicos. Toque para ver o painel dela."
            : `${profiles.length} pessoas deixaram os gastos públicos. Toque numa pessoa para ver o painel dela.`}
        </p>
      </div>
      <div className="mt-3 flex snap-x snap-proximity gap-3 overflow-x-auto pb-1" role="list">
        {profiles.map((p) => {
          const selected = p.id === selectedId;
          const initials = p.name.trim().split(/\s+/).slice(0, 2)
            .map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
          return (
            <button key={p.id} type="button" role="listitem"
              onClick={() => onSelect(p.id)} aria-pressed={selected}
              aria-label={`Ver gastos públicos de ${p.name}`}
              className={`min-w-[13rem] max-w-[min(17rem,85vw)] shrink-0 snap-start rounded-2xl border p-4 text-left transition ${
                selected
                  ? "border-[var(--accent)] bg-[var(--brand-soft)] shadow-[0_10px_24px_-14px_rgb(232_163_23/0.9)]"
                  : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--brand)]"}`}>
              <span className="flex items-center gap-3">
                <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--brand)] text-sm font-black text-[var(--on-brand)]">
                  {initials}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1 truncate text-sm font-black">
                    <span className="truncate">{p.name}</span>
                    {p.verified && <BadgeCheck size={14} className="shrink-0 text-[var(--brand)]" aria-label="verificado" />}
                  </span>
                  <span className="block truncate text-xs font-semibold text-[var(--dim)]">
                    {p.username ? `@${p.username}` : "membro do Meryw"}
                    {p.role === "admin" ? " · administrador" : ""}
                  </span>
                </span>
              </span>
              {p.bio && (
                <span className="mt-2 line-clamp-2 block text-xs font-semibold text-[var(--dim)]">{p.bio}</span>
              )}
              <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-[11px] font-extrabold text-[var(--dim)]">
                <Eye size={12} aria-hidden />
                {p.maskedValues ? "valores mascarados" : "somente leitura"}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/* ---------------- Fase 2 das 45 melhorias ----------------
   Busca global, ações rápidas, tour, primeiros passos, dashboard
   personalizável, modo foco e tema/acessibilidade. Layout, filtros
   salvos, primeiros passos e alertas dispensados ficam na conta
   (schema v36); tema/acessibilidade, olho de privacidade e modo
   foco ficam só neste aparelho. */
type PanelView = "painel" | "lancamentos" | "resumo" | "caixinhas" | "ano" | "admin";

type AppearancePrefs = {
  theme: ThemeChoice;
  textScale: TextScale;
  contrast: boolean;
  reduceMotion: boolean;
};
const APPEARANCE_KEY = "pf-appearance";
const DEFAULT_APPEARANCE: AppearancePrefs = {
  theme: "auto", textScale: "normal", contrast: false, reduceMotion: false,
};
function loadAppearance(): AppearancePrefs {
  const raw = readLocalJson<Partial<AppearancePrefs>>(APPEARANCE_KEY, {});
  return {
    theme: raw.theme === "claro" || raw.theme === "escuro" ? raw.theme : "auto",
    textScale: raw.textScale === "grande" || raw.textScale === "extra"
      ? raw.textScale : "normal",
    contrast: raw.contrast === true,
    reduceMotion: raw.reduceMotion === true,
  };
}
function applyAppearance(prefs: AppearancePrefs) {
  const root = document.documentElement;
  if (prefs.theme === "auto") delete root.dataset.theme;
  else root.dataset.theme = prefs.theme;
  if (prefs.textScale === "normal") delete root.dataset.textScale;
  else root.dataset.textScale = prefs.textScale;
  if (prefs.contrast) root.dataset.contrast = "alto";
  else delete root.dataset.contrast;
  if (prefs.reduceMotion) root.dataset.motion = "reduzido";
  else delete root.dataset.motion;
  writeLocalJson(APPEARANCE_KEY, prefs);
}

function AppearanceButton({ className = "" }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<AppearancePrefs>(() => loadAppearance());
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog"
        className={className || "inline-flex min-h-11 items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-extrabold hover:border-[var(--brand)]"}>
        <Accessibility size={16} aria-hidden /> Tema e acessibilidade
      </button>
      {open && (
        <AppearanceModal prefs={prefs}
          onChange={(next) => { setPrefs(next); applyAppearance(next); }}
          onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function AppearanceModal({ prefs, onChange, onClose }: {
  prefs: AppearancePrefs;
  onChange: (prefs: AppearancePrefs) => void;
  onClose: () => void;
}) {
  const option = (active: boolean) =>
    `min-h-11 rounded-2xl border px-2 py-2 text-sm font-extrabold sm:px-3 ${
      active
        ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
        : "border-[var(--border)] text-[var(--dim)] hover:border-[var(--brand)] hover:text-[var(--text)]"}`;
  const toggle = (active: boolean, label: string, hint: string, run: () => void) => (
    <button type="button" role="switch" aria-checked={active} onClick={run}
      className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-[var(--border)] px-4 py-3 text-left hover:border-[var(--brand)]">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-extrabold">{label}</span>
        <span className="block text-xs font-semibold text-[var(--dim)]">{hint}</span>
      </span>
      <span aria-hidden className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${active ? "bg-[var(--accent)]" : "bg-[var(--surface-alt)]"}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${active ? "left-6" : "left-1"}`} />
      </span>
    </button>
  );
  return (
    <Modal title="Tema e acessibilidade" onClose={onClose}>
      <div className="space-y-5">
        <fieldset>
          <legend className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Tema</legend>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {([
              ["auto", "Automático", MonitorSmartphone],
              ["claro", "Claro", Sun],
              ["escuro", "Escuro", Moon],
            ] as const).map(([value, label, Icon]) => (
              <button key={value} type="button" aria-pressed={prefs.theme === value}
                onClick={() => onChange({ ...prefs, theme: value })} className={option(prefs.theme === value)}>
                <Icon size={16} className="mx-auto mb-1" aria-hidden /> {label}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
            Automático acompanha o tema do aparelho.
          </p>
        </fieldset>
        <fieldset>
          <legend className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Tamanho do texto</legend>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {([
              ["normal", "Normal"],
              ["grande", "Grande"],
              ["extra", "Extra grande"],
            ] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={prefs.textScale === value}
                onClick={() => onChange({ ...prefs, textScale: value })} className={option(prefs.textScale === value)}>
                {label}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="space-y-2">
          {toggle(prefs.contrast, "Contraste alto",
            "Bordas e textos secundários mais fortes, foco do teclado bem visível.",
            () => onChange({ ...prefs, contrast: !prefs.contrast }))}
          {toggle(prefs.reduceMotion, "Reduzir animações",
            "Quase sem movimento ao trocar de tela, abrir menus ou carregar.",
            () => onChange({ ...prefs, reduceMotion: !prefs.reduceMotion }))}
        </div>
        <section aria-label="Atalhos de teclado" className="rounded-2xl bg-[var(--surface-alt)] p-4">
          <h3 className="inline-flex items-center gap-2 text-sm font-black">
            <Keyboard size={16} className="text-[var(--brand)]" /> Teclado
          </h3>
          <ul className="mt-2 space-y-1.5 text-sm font-semibold text-[var(--dim)]">
            <li><span className="kbd">Ctrl</span> + <span className="kbd">K</span> busca global</li>
            <li><span className="kbd">Ctrl</span> + <span className="kbd">Shift</span> + <span className="kbd">A</span> ações rápidas</li>
            <li><span className="kbd">Tab</span> percorre os controles · <span className="kbd">Esc</span> fecha</li>
            <li><span className="kbd">↑</span> <span className="kbd">↓</span> e <span className="kbd">Enter</span> escolhem na busca</li>
          </ul>
        </section>
        <p className="text-xs font-semibold text-[var(--dim)]">
          Essas escolhas ficam guardadas só neste aparelho.
        </p>
      </div>
    </Modal>
  );
}

type CommandItem = {
  id: string;
  group: string;
  title: string;
  hint: string;
  keywords: string;
  run: () => void;
};
function CommandPalette({ items, onClose }: {
  items: CommandItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const results = useMemo(() => items
    .map((item) => ({ item, score: commandScore(query, item.title, item.hint, item.keywords, item.group) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title, "pt-BR"))
    .slice(0, 40)
    .map((r) => r.item), [items, query]);
  useEffect(() => { setActive(0); }, [query]);
  const choose = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };
  return (
    <Modal title="Buscar no Meryw" onClose={onClose} widthClass="sm:max-w-2xl">
      <label className="flex items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-3.5">
        <Search size={18} className="shrink-0 text-[var(--dim)]" aria-hidden />
        <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
          aria-label="Buscar lançamento, caixinha, cartão, tela ou ação"
          aria-controls="command-results"
          aria-activedescendant={results[active] ? `command-${results[active].id}` : undefined}
          placeholder="Lançamento, caixinha, cartão, tela ou ação…"
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
            else if (e.key === "Enter") { e.preventDefault(); choose(results[active]); }
          }}
          className="w-full bg-transparent py-3 text-base font-semibold outline-none" />
        <span className="kbd hidden shrink-0 sm:inline-flex">Esc</span>
      </label>
      <p className="mt-2 text-xs font-semibold text-[var(--dim)]" aria-live="polite">
        {results.length === 0
          ? "Nada encontrado com esse texto."
          : `${results.length} resultado${results.length === 1 ? "" : "s"} — setas e Enter escolhem.`}
      </p>
      <div id="command-results" role="listbox" aria-label="Resultados da busca"
        className="history-scroll mt-2 max-h-[55dvh] overflow-y-auto overscroll-contain pr-1">
        {results.map((item, index) => (
          <button key={item.id} id={`command-${item.id}`} type="button" role="option"
            aria-selected={index === active}
            onMouseEnter={() => setActive(index)}
            onClick={() => choose(item)}
            className={`flex min-h-12 w-full items-center gap-3 rounded-2xl px-3.5 py-2.5 text-left ${
              index === active ? "bg-[var(--brand-soft)]" : "hover:bg-[var(--surface-alt)]"}`}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-extrabold">{item.title}</span>
              <span className="block truncate text-xs font-semibold text-[var(--dim)]">{item.hint}</span>
            </span>
            <span className="shrink-0 rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
              {item.group}
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

type QuickAction = {
  id: string;
  title: string;
  hint: string;
  Icon: typeof Zap;
  run: () => void;
};
function QuickActionsModal({ actions, onClose }: {
  actions: QuickAction[];
  onClose: () => void;
}) {
  return (
    <Modal title="Ações rápidas" onClose={onClose} widthClass="sm:max-w-2xl">
      <p className="text-sm font-semibold text-[var(--dim)]">
        O que você mais usa, num toque só. No teclado: <span className="kbd">Ctrl</span> + <span className="kbd">Shift</span> + <span className="kbd">A</span>.
      </p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {actions.map(({ id, title, hint, Icon, run }) => (
          <button key={id} type="button"
            onClick={() => { onClose(); run(); }}
            className="flex min-h-14 items-center gap-3 rounded-2xl border border-[var(--border)] px-4 py-3 text-left hover:border-[var(--brand)]">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--amber-soft)] text-[var(--amber)]">
              <Icon size={18} aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-extrabold">{title}</span>
              <span className="block text-xs font-semibold text-[var(--dim)]">{hint}</span>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

type TourStep = {
  title: string;
  body: string;
  view: PanelView;
  target: string;
};
const TOUR_STEPS: TourStep[] = [
  { title: "Seu mês num olhar", view: "painel", target: "hero",
    body: "Saldo do mês, saldo total, projeção e o que ainda entra ou sai ficam aqui no topo." },
  { title: "Buscar qualquer coisa", view: "painel", target: "busca-global",
    body: "A lupa — ou Ctrl+K — acha lançamento, caixinha, cartão, tela e ação sem caçar em menus." },
  { title: "Calendário do dinheiro", view: "painel", target: "calendario",
    body: "Veja entradas, saídas, fechamento e vencimento por dia. Dá para ver a semana e arrastar um lançamento para remarcar." },
  { title: "Extrato que trabalha por você", view: "lancamentos", target: "extrato",
    body: "Filtre, salve o filtro, agrupe por categoria ou forma de pagamento e selecione vários para agir em massa." },
  { title: "Resumo completo", view: "resumo", target: "resumo",
    body: "Patrimônio contado uma vez, faturas, parcelamentos, gráficos e categorias — na ordem que você escolher." },
  { title: "Caixinhas que rendem", view: "caixinhas", target: "abas",
    body: "Suas reservas com rendimento estimado, metas e vencimento, separadas do dinheiro do dia a dia." },
  { title: "Do seu jeito", view: "painel", target: "acoes-rapidas",
    body: "Nas ações rápidas você personaliza o painel, liga o modo foco e ajusta tema, texto e contraste." },
];
function TourModal({ step, onStep, onClose, onFinish }: {
  step: number;
  onStep: (step: number) => void;
  onClose: () => void;
  onFinish: () => void;
}) {
  const current = TOUR_STEPS[step] ?? TOUR_STEPS[0]!;
  const last = step >= TOUR_STEPS.length - 1;
  return (
    <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] z-50 px-3 sm:bottom-0 sm:left-auto sm:right-5 sm:max-w-md sm:p-0 sm:pb-5"
      role="dialog" aria-modal="false" aria-label={`Tour do Meryw, passo ${step + 1} de ${TOUR_STEPS.length}`}>
      <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl shadow-black/30">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[var(--amber-soft)] text-[var(--amber)]">
            <Sparkles size={18} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
              Tour · {step + 1} de {TOUR_STEPS.length}
            </p>
            <h2 className="text-lg font-black tracking-tight">{current.title}</h2>
          </div>
          <button type="button" aria-label="Fechar o tour" onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--surface-alt)] sm:h-10 sm:w-10">
            <X size={16} />
          </button>
        </div>
        <p className="mt-2 text-sm font-semibold leading-relaxed text-[var(--dim)]">{current.body}</p>
        <div className="mt-4 flex items-center gap-1.5" aria-hidden>
          {TOUR_STEPS.map((s, i) => (
            <span key={s.title} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-[var(--amber)]" : "bg-[var(--surface-alt)]"}`} />
          ))}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={onClose}
            className="min-h-11 rounded-full px-3 py-2 text-sm font-extrabold text-[var(--dim)]">
            Pular tour
          </button>
          {step > 0 && (
            <button type="button" onClick={() => onStep(step - 1)}
              className="min-h-11 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-extrabold">
              Voltar
            </button>
          )}
          <button type="button" autoFocus
            onClick={() => (last ? onFinish() : onStep(step + 1))}
            className="ml-auto min-h-11 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-extrabold text-[var(--on-accent)]">
            {last ? "Terminar" : "Próximo"}
          </button>
        </div>
      </section>
    </div>
  );
}

type OnboardingStep = {
  id: string;
  title: string;
  hint: string;
  done: boolean;
  run: () => void;
};
function OnboardingCard({ steps, onDismiss }: {
  steps: OnboardingStep[];
  onDismiss: () => void;
}) {
  const doneCount = steps.filter((s) => s.done).length;
  const pct = steps.length ? Math.round((doneCount / steps.length) * 100) : 100;
  return (
    <section aria-label="Primeiros passos no Meryw" className="card mt-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[var(--amber-soft)] text-[var(--amber)]">
          <Sparkles size={19} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-black tracking-tight">Primeiros passos</h2>
          <p className="text-sm font-semibold text-[var(--dim)]">
            {doneCount} de {steps.length} prontos — o painel fica completo conforme você usa.
          </p>
        </div>
        <button type="button" onClick={onDismiss}
          className="min-h-11 rounded-full px-3 py-2 text-xs font-extrabold text-[var(--dim)] hover:text-[var(--text)]">
          Esconder
        </button>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--surface-alt)]" role="img"
        aria-label={`Primeiros passos: ${pct}% concluído`}>
        <div className="bar-fill h-full rounded-full bg-[var(--amber)]" style={{ width: `${pct}%` }} />
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {steps.map((step) => (
          <li key={step.id}>
            <button type="button" disabled={step.done} onClick={step.run}
              aria-label={step.done ? `${step.title}: pronto` : step.title}
              className={`flex min-h-14 w-full items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-left ${
                step.done
                  ? "border-[var(--border)] bg-[var(--surface-alt)] opacity-75"
                  : "border-[var(--border)] hover:border-[var(--brand)]"}`}>
              <span aria-hidden className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${
                step.done ? "bg-[var(--income)] text-[var(--on-income)]" : "border-2 border-[var(--amber)] text-[var(--warn)]"}`}>
                {step.done ? <Check size={15} strokeWidth={3} /> : <ChevronRight size={15} />}
              </span>
              <span className="min-w-0">
                <span className={`block text-sm font-extrabold ${step.done ? "line-through" : ""}`}>{step.title}</span>
                <span className="block text-xs font-semibold text-[var(--dim)]">{step.hint}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

type DashboardBlockDef = { key: string; label: string; node: ReactNode };
function DashboardBlocks({ blocks, layout, editing, onLayout }: {
  blocks: DashboardBlockDef[];
  layout: DashboardLayout;
  editing: boolean;
  onLayout: (layout: DashboardLayout) => void;
}) {
  const [dragged, setDragged] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const byKey = new Map(blocks.map((b) => [b.key, b]));
  const ordered = layout.order
    .map((key) => byKey.get(key))
    .filter((b): b is DashboardBlockDef => Boolean(b));
  const visible = editing ? ordered : ordered.filter((b) => !layout.hidden.includes(b.key));
  return (
    <div className="space-y-4 sm:space-y-6">
      {visible.map((block) => {
        const hidden = layout.hidden.includes(block.key);
        const index = layout.order.indexOf(block.key);
        return (
          <div key={block.key} className="dashboard-block"
            data-dragging={dragged === block.key || undefined}
            data-drop-target={target === block.key && dragged !== block.key || undefined}
            onDragOver={editing ? (e) => { e.preventDefault(); setTarget(block.key); } : undefined}
            onDragLeave={editing ? () => setTarget((t) => (t === block.key ? null : t)) : undefined}
            onDrop={editing ? (e) => {
              e.preventDefault();
              const key = e.dataTransfer.getData("text/plain") || dragged;
              if (key) onLayout(reorderLayoutItem(layout, key, block.key));
              setDragged(null); setTarget(null);
            } : undefined}>
            {editing && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-2xl border border-dashed border-[var(--amber)] bg-[var(--amber-soft)] px-3 py-2">
                <span draggable
                  onDragStart={(e) => {
                    setDragged(block.key);
                    e.dataTransfer.setData("text/plain", block.key);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => { setDragged(null); setTarget(null); }}
                  className="inline-flex min-h-11 cursor-grab items-center gap-1.5 rounded-full bg-[var(--surface)] px-3 py-2 text-xs font-extrabold active:cursor-grabbing"
                  aria-label={`Arrastar ${block.label} para reorganizar`}>
                  <GripVertical size={14} aria-hidden /> {block.label}
                </span>
                {hidden && (
                  <span className="rounded-full bg-[var(--surface)] px-2 py-1 text-[11px] font-extrabold text-[var(--dim)]">
                    escondido
                  </span>
                )}
                <span className="ml-auto flex gap-1">
                  <button type="button" disabled={index <= 0}
                    aria-label={`Mover ${block.label} para cima`}
                    onClick={() => onLayout(moveLayoutItem(layout, block.key, -1))}
                    className="grid h-11 w-11 place-items-center rounded-full bg-[var(--surface)] disabled:opacity-40">
                    <ArrowUp size={15} />
                  </button>
                  <button type="button" disabled={index >= layout.order.length - 1}
                    aria-label={`Mover ${block.label} para baixo`}
                    onClick={() => onLayout(moveLayoutItem(layout, block.key, 1))}
                    className="grid h-11 w-11 place-items-center rounded-full bg-[var(--surface)] disabled:opacity-40">
                    <ArrowDown size={15} />
                  </button>
                  <button type="button"
                    aria-label={hidden ? `Mostrar ${block.label}` : `Esconder ${block.label}`}
                    aria-pressed={!hidden}
                    onClick={() => onLayout({
                      ...layout,
                      hidden: hidden
                        ? layout.hidden.filter((k) => k !== block.key)
                        : [...layout.hidden, block.key],
                    })}
                    className="grid h-11 w-11 place-items-center rounded-full bg-[var(--surface)]">
                    {hidden ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </span>
              </div>
            )}
            <div className={editing && hidden ? "opacity-45 saturate-50" : undefined}
              aria-hidden={editing && hidden || undefined}>
              {block.node}
            </div>
          </div>
        );
      })}
      {visible.length === 0 && (
        <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] p-6 text-center text-sm font-semibold text-[var(--dim)]">
          Todos os blocos estão escondidos. Toque em “Personalizar” para mostrar de novo.
        </p>
      )}
    </div>
  );
}

function FocusMode({ data, caixinhas, month, onExit, onAdd, onOpenCalendar }: {
  data: Dashboard;
  caixinhas: { id: number; name: string; netCents: number; goalCents: number | null }[];
  month: string;
  onExit: () => void;
  onAdd: () => void;
  onOpenCalendar: () => void;
}) {
  const today = todayStr();
  const nextTx = [...data.upcoming]
    .sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
  const nextCard = [...data.cardInvoices]
    .filter((c) => c.approxPayableCents > 0)
    .sort((a, b) => a.payableDueDate.localeCompare(b.payableDueDate))[0] ?? null;
  const goals = caixinhas
    .filter((c) => c.goalCents !== null && c.goalCents > 0)
    .map((c) => ({ ...c, pct: Math.min(100, Math.round((c.netCents / (c.goalCents ?? 1)) * 100)) }))
    .sort((a, b) => b.pct - a.pct);
  const mainGoal = goals[0] ?? null;
  return (
    <section aria-label="Modo foco financeiro" className="space-y-4">
      <div className="hero-panel overflow-hidden rounded-[calc(var(--radius)+10px)] px-4 py-7 text-center sm:px-9 sm:py-12">
        <p className="eyebrow inline-flex items-center gap-2 opacity-80">
          <Focus size={14} aria-hidden /> Modo foco · {monthLabel(month)}
        </p>
        <p className="num mt-3 break-words text-[clamp(2.4rem,12vw,4.5rem)] font-semibold leading-none tracking-tight">
          {fmt(data.totalBalance.saldo)}
        </p>
        <p className="mt-2 text-sm font-semibold opacity-85">
          saldo total · {fmt(data.summary.saldo)} neste mês ·{" "}
          {fmt(data.pending.aPagar)} a pagar · {fmt(data.pending.aReceber)} a receber
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={onAdd}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#f2a81d] px-5 py-2.5 text-sm font-extrabold text-[#1d1304]">
            <Plus size={16} /> Novo lançamento
          </button>
          <button type="button" onClick={onExit}
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-white/35 px-5 py-2.5 text-sm font-extrabold text-white">
            Sair do foco
          </button>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label="Próximos vencimentos" className="card p-5">
          <h2 className="inline-flex items-center gap-2 text-base font-black tracking-tight">
            <CalendarClock size={17} className="text-[var(--brand)]" /> Próximo vencimento
          </h2>
          {nextTx || nextCard ? (
            <ul className="mt-3 space-y-3 text-sm">
              {nextCard && (
                <li className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    <strong className="block truncate">Fatura {nextCard.name}</strong>
                    <span className="text-xs font-semibold text-[var(--dim)]">
                      {dateLabel(nextCard.payableDueDate)} · {dueLabel(nextCard.payableDueDate)}
                    </span>
                  </span>
                  <span className="num shrink-0 font-semibold text-[var(--expense)]">
                    {fmt(nextCard.approxPayableCents)}
                  </span>
                </li>
              )}
              {nextTx && (
                <li className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    <strong className="block truncate">{nextTx.description || nextTx.categoryName}</strong>
                    <span className={`text-xs font-semibold ${nextTx.date < today ? "text-[var(--expense)]" : "text-[var(--dim)]"}`}>
                      {dateLabel(nextTx.date)} · {dueLabel(nextTx.date)}
                    </span>
                  </span>
                  <span className={`num shrink-0 font-semibold ${nextTx.type === "receita" ? "text-[var(--income)]" : "text-[var(--expense)]"}`}>
                    {fmtSigned(nextTx)}
                  </span>
                </li>
              )}
            </ul>
          ) : (
            <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
              Nada vencendo por agora. Respira.
            </p>
          )}
          <button type="button" onClick={onOpenCalendar}
            className="mt-4 min-h-11 rounded-full border border-[var(--border)] px-4 py-2 text-sm font-extrabold hover:border-[var(--brand)]">
            Ver no calendário
          </button>
        </section>
        <section aria-label="Meta principal" className="card p-5">
          <h2 className="inline-flex items-center gap-2 text-base font-black tracking-tight">
            <Target size={17} className="text-[var(--brand)]" /> Meta principal
          </h2>
          {mainGoal ? (
            <>
              <p className="mt-3 truncate text-sm font-extrabold">{mainGoal.name}</p>
              <p className="num mt-1 text-2xl font-semibold">
                {fmt(mainGoal.netCents)}
                <span className="text-sm font-semibold text-[var(--dim)]"> de {fmt(mainGoal.goalCents ?? 0)} · {mainGoal.pct}%</span>
              </p>
              <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]" role="img"
                aria-label={`Meta ${mainGoal.name}: ${mainGoal.pct}% alcançado`}>
                <div className="bar-fill h-full rounded-full bg-[var(--amber)]" style={{ width: `${mainGoal.pct}%` }} />
              </div>
              <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
                Faltam {fmt(Math.max(0, (mainGoal.goalCents ?? 0) - mainGoal.netCents))}.
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
              Nenhuma caixinha com meta ainda. Defina uma meta e ela aparece aqui, sem distração.
            </p>
          )}
        </section>
      </div>
    </section>
  );
}

function DashboardToolbar({ editing, onToggle, onReset, focusMode, onFocus }: {
  editing: boolean;
  onToggle: () => void;
  onReset: () => void;
  focusMode?: boolean;
  onFocus?: () => void;
}) {
  const btn = "inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-extrabold hover:border-[var(--brand)]";
  return (
    <div className="mb-4 flex flex-wrap items-center justify-end gap-2 sm:justify-start">
      <p className="w-full min-w-0 text-xs font-semibold text-[var(--dim)] sm:w-auto sm:flex-1">
        {editing
          ? "Arraste pela alça ou use as setas. O olho esconde o bloco; tudo fica salvo na sua conta."
          : "Painel do seu jeito: ordem e blocos visíveis ficam salvos na sua conta."}
      </p>
      {onFocus && (
        <button type="button" onClick={onFocus} aria-pressed={focusMode} className={btn}>
          <Focus size={14} aria-hidden /> {focusMode ? "Sair do foco" : "Modo foco"}
        </button>
      )}
      {editing && (
        <button type="button" onClick={onReset} className={btn}>
          <RotateCcw size={14} aria-hidden /> Restaurar padrão
        </button>
      )}
      <button type="button" onClick={onToggle} aria-pressed={editing}
        className={`${btn} ${editing ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : ""}`}>
        <LayoutGrid size={14} aria-hidden /> {editing ? "Concluir" : "Personalizar"}
      </button>
    </div>
  );
}

function Panel({ adminViewRequested = false }: { adminViewRequested?: boolean }) {
  const { token, user, canRegister, logout, requireLogin, site } = useAuth();
  usePrivacy(); // re-renderiza a árvore quando o olho alterna (fmt lê a flag)
  const readOnly = !user;
  // ?view=admin já foi limpo da URL na raiz; a intenção vem por prop e
  // só vira tela admin para quem realmente é admin (conta comum nem
  // chega aqui com o pedido: a raiz mostra o 404 antes).
  const [view, setView] = useState<"painel" | "lancamentos" | "resumo" | "caixinhas" | "ano" | "admin">(
    () => adminViewRequested && user?.role === "admin" ? "admin" : "painel");
  const [adminSection, setAdminSection] = useState<AdminSection>("visao");
  // Subitem escolhido por seção (dropdown do menu admin): cada
  // subitem é uma tela própria e a escolha fica lembrada na seção.
  const [adminSubs, setAdminSubs] = useState<Partial<Record<AdminSection, string>>>({});
  const adminSub = adminSubs[adminSection] ?? adminDefaultSub(adminSection);
  const goAdmin = (section: AdminSection, sub?: string) => {
    setAdminSection(section);
    if (sub) setAdminSubs((prev) => ({ ...prev, [section]: sub }));
  };
  const isAdminView = view === "admin" && user?.role === "admin";
  const queryClient = useQueryClient();
  const [month, setMonth] = useState(currentMonth());
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Tx | null>(null);
  const [deleting, setDeleting] = useState<Tx | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [statementOpen, setStatementOpen] = useState(false);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [formInitial, setFormInitial] = useState<QuickEntryResult | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [ticketsOpen, setTicketsOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const [newsInitialId, setNewsInitialId] = useState<number | null>(null);
  const [achievementsOpen, setAchievementsOpen] = useState(false);
  const [featureOpen, setFeatureOpen] = useState<null | "split" | "subscriptions" | "simulator" | "trips" | "genericImport" | "insights" | "central" | "organizacao" | "expansao">(null);
  const [centralSection, setCentralSection] = useState<string | undefined>(undefined);
  const [ticketsInitialId, setTicketsInitialId] = useState<number | null>(null);
  const [adminTicketId, setAdminTicketId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"todos" | TxType>("todos");
  const [statusFilter, setStatusFilter] = useState<"todos" | TxStatus>("todos");
  const [categoryFilter, setCategoryFilter] = useState<number | 0>(0);
  const [sort, setSort] = useState<"data" | "maior" | "menor">("data");
  const [historyPage, setHistoryPage] = useState(0);
  const [historyVisible, setHistoryVisible] = useState(HISTORY_STEP);
  const historyScrollRef = useRef<HTMLDivElement>(null);
  /* Fase 2: busca global, ações rápidas, tour/onboarding, layout,
     foco, aparência e extrato avançado. Layout, filtros salvos,
     primeiros passos e alertas dispensados ficam NA CONTA (schema
     v36), com cópia local separada por id; visitante usa só a chave
     pública local. Foco e aparência continuam no aparelho. */
  const accountKey = user ? `u${user.id}` : "publico";
  const phase2Key = (name: string) => `pf-phase2-${accountKey}-${name}`;
  const PANEL_BLOCKS = ["hero", "alertas", "calendario"] as const;
  const RESUMO_BLOCKS = ["central", "indicadores", "cartoes-resumo", "parcelamentos", "graficos", "pagamentos", "categorias"] as const;
  const [commandOpen, setCommandOpen] = useState(false);
  const [quickActionsOpen, setQuickActionsOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [appearance, setAppearance] = useState<AppearancePrefs>(() => loadAppearance());
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [panelLayout, setPanelLayout] = useState<DashboardLayout>(() =>
    normalizeLayout(null, PANEL_BLOCKS));
  const [resumoLayout, setResumoLayout] = useState<DashboardLayout>(() =>
    normalizeLayout(null, RESUMO_BLOCKS));
  const [onboardingHidden, setOnboardingHidden] = useState(false);
  const [groupMode, setGroupMode] = useState<GroupMode>("data");
  const [savedFilters, setSavedFilters] = useState<SavedFilter[]>([]);
  const [dismissedAlerts, setDismissedAlerts] = useState<string[]>([]);
  const [filterName, setFilterName] = useState("");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkCategoryId, setBulkCategoryId] = useState(0);
  const [bulkConfirmDelete, setBulkConfirmDelete] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const phase2LoadedFor = useRef("");
  /* Tour guiado: concluir/pular registra NA CONTA (servidor), não só
     neste aparelho — aparelho novo/navegação anônima não mostra de
     novo. A cópia local continua como cache rápido e, em conta que
     já tinha o registro local de antes desta correção, ele é
     migrado para o servidor no primeiro login (sem mostrar o tour).
     Se a chamada falhar, a cópia local segura neste aparelho e a
     migração tenta de novo no próximo login. */
  const tourHandledForRef = useRef<number | null>(null);
  const tourStepRef = useRef<number | null>(null);
  useEffect(() => { tourStepRef.current = tourStep; }, [tourStep]);
  const markTourSeen = () => {
    writeLocalJson(phase2Key("tour-visto"), true);
    if (!user) return;
    tourHandledForRef.current = user.id;
    void api.markTourSeen({ token }).catch(() => { /* tenta no próximo login */ });
  };
  // O popstate (botão voltar) é registrado uma vez só, com a conta do
  // primeiro render; o ref entrega sempre a versão atual da função.
  const markTourSeenRef = useRef(markTourSeen);
  markTourSeenRef.current = markTourSeen;
  useEffect(() => { applyAppearance(appearance); }, [appearance]);

  /* Preferências da conta (schema v36): grava no servidor (parcial,
     só os campos que mudaram) com cópia local separada por conta.
     Se a chamada falhar, o campo fica em "prefs-pendentes" neste
     aparelho e é reenviado na próxima mudança/login — sem perder a
     escolha nem misturar com outra conta. Envios são agrupados
     (400 ms) para arrastar blocos não virar uma fila de chamadas. */
  const accountKeyRef = useRef(accountKey);
  accountKeyRef.current = accountKey;
  const prefsTimerRef = useRef<number | null>(null);
  const persistAccountPrefs = (patch: AccountPrefs) => {
    if (!user || Object.keys(patch).length === 0) return;
    const pendingKey = phase2Key("prefs-pendentes");
    const pending: AccountPrefs = {
      ...readLocalJson<AccountPrefs>(pendingKey, {}), ...patch,
    };
    writeLocalJson(pendingKey, pending);
    if (prefsTimerRef.current !== null) {
      window.clearTimeout(prefsTimerRef.current);
    }
    const scheduledFor = accountKey;
    prefsTimerRef.current = window.setTimeout(() => {
      prefsTimerRef.current = null;
      // Conta trocou antes do envio: não grava na conta errada; o
      // pendente fica guardado e sobe no próximo login dela.
      if (accountKeyRef.current !== scheduledFor) return;
      const toSend = readLocalJson<AccountPrefs>(pendingKey, {});
      if (Object.keys(toSend).length === 0) return;
      void api.saveAccountPrefs({ token, prefs: toSend }).then(() => {
        const current = readLocalJson<AccountPrefs>(pendingKey, {});
        const rest: AccountPrefs = { ...current };
        for (const key of Object.keys(toSend) as (keyof AccountPrefs)[]) {
          if (JSON.stringify(rest[key]) === JSON.stringify(toSend[key])) {
            delete rest[key];
          }
        }
        writeLocalJson(pendingKey, rest);
      }).catch(() => { /* fica pendente; tenta de novo depois */ });
    }, 400);
  };

  useEffect(() => {
    if (phase2LoadedFor.current === accountKey) return;
    phase2LoadedFor.current = accountKey;
    setFocusMode(readLocalJson<boolean>(phase2Key("foco"), false) === true);
    setSelectedIds([]);
    setCustomizing(false);

    /* Cópias locais antigas (antes da v36 eram a única fonte).
       null = nunca existiu neste aparelho; não migrar padrão, para
       aparelho novo não bloquear a migração do aparelho antigo. */
    const localPanel = readLocalJson<unknown>(phase2Key("layout-painel"), null);
    const localResumo = readLocalJson<unknown>(phase2Key("layout-resumo"), null);
    const localFilters = readLocalJson<unknown>(phase2Key("filtros"), null);
    const localOnboarding = readLocalJson<unknown>(
      phase2Key("onboarding-escondido"), null);
    let localAlerts = readLocalJson<unknown>(
      phase2Key("alertas-dispensados"), null);

    if (!user) {
      // Visitante (gastos públicos): só cópia local pública, sem
      // tocar na chave antiga global de alertas.
      setPanelLayout(normalizeLayout(localPanel, PANEL_BLOCKS));
      setResumoLayout(normalizeLayout(localResumo, RESUMO_BLOCKS));
      setSavedFilters(parseSavedFilters(localFilters ?? []));
      setOnboardingHidden(localOnboarding === true);
      setDismissedAlerts(Array.isArray(localAlerts)
        ? localAlerts.filter((x): x is string => typeof x === "string")
        : []);
      return;
    }

    /* Alertas dispensados antigos ficavam numa chave global, sem
       separar por conta. Na primeira conta que entra neste aparelho
       ela migra para essa conta e a chave global é apagada, para
       nenhuma outra conta herdar as dispensas. */
    const legacyAlerts = readLocalJson<unknown>("pf-alerts-dismissed", null);
    if (legacyAlerts !== null) {
      try { localStorage.removeItem("pf-alerts-dismissed"); } catch { /* ok */ }
      if (localAlerts === null
        && user.accountPrefs?.dismissedAlerts === undefined) {
        localAlerts = legacyAlerts;
      }
    }

    const server: AccountPrefs = user.accountPrefs ?? {};
    const pending = readLocalJson<AccountPrefs>(
      phase2Key("prefs-pendentes"), {});
    // Prioridade: pendente (escolha nova ainda não confirmada) >
    // conta (servidor) > cópia local antiga deste aparelho.
    const panel = pending.panelLayout ?? server.panelLayout ?? localPanel;
    const resumo = pending.resumoLayout ?? server.resumoLayout ?? localResumo;
    const filters = pending.savedFilters ?? server.savedFilters ?? localFilters;
    const onboarding = pending.onboardingHidden ?? server.onboardingHidden
      ?? (localOnboarding === null ? undefined : localOnboarding === true);
    const alerts = pending.dismissedAlerts ?? server.dismissedAlerts
      ?? (Array.isArray(localAlerts)
        ? [...new Set(localAlerts.filter(
            (x): x is string => typeof x === "string"))].slice(-100)
        : undefined);

    const appliedPanel = normalizeLayout(panel, PANEL_BLOCKS);
    const appliedResumo = normalizeLayout(resumo, RESUMO_BLOCKS);
    const appliedFilters = parseSavedFilters(filters ?? []);
    const appliedOnboarding = onboarding === true;
    const appliedAlerts = alerts ?? [];
    setPanelLayout(appliedPanel);
    setResumoLayout(appliedResumo);
    setSavedFilters(appliedFilters);
    setOnboardingHidden(appliedOnboarding);
    setDismissedAlerts(appliedAlerts);
    /* Cópia local alinhada (cache rápido) só do que veio de alguma
       fonte real: gravar o padrão aqui criaria uma "escolha local"
       falsa que, no próximo login, migraria e bloquearia a migração
       verdadeira do aparelho antigo. */
    if (panel != null) writeLocalJson(phase2Key("layout-painel"), appliedPanel);
    if (resumo != null) writeLocalJson(phase2Key("layout-resumo"), appliedResumo);
    if (filters != null) writeLocalJson(phase2Key("filtros"), appliedFilters);
    if (onboarding !== undefined) {
      writeLocalJson(phase2Key("onboarding-escondido"), appliedOnboarding);
    }
    if (alerts !== undefined) {
      writeLocalJson(phase2Key("alertas-dispensados"), appliedAlerts);
    }

    /* Migração: campo que a conta ainda não tem sobe da cópia local
       antiga (se existia) ou do pendente. Campo já registrado na
       conta não é sobrescrito pela cópia velha de outro aparelho. */
    const patch: AccountPrefs = {};
    if (server.panelLayout === undefined
      && (pending.panelLayout !== undefined || localPanel !== null)) {
      patch.panelLayout = appliedPanel;
    }
    if (server.resumoLayout === undefined
      && (pending.resumoLayout !== undefined || localResumo !== null)) {
      patch.resumoLayout = appliedResumo;
    }
    if (server.savedFilters === undefined
      && (pending.savedFilters !== undefined || localFilters !== null)) {
      patch.savedFilters = appliedFilters;
    }
    if (server.onboardingHidden === undefined
      && (pending.onboardingHidden !== undefined || localOnboarding !== null)) {
      patch.onboardingHidden = appliedOnboarding;
    }
    if (server.dismissedAlerts === undefined
      && (pending.dismissedAlerts !== undefined || localAlerts !== null)) {
      patch.dismissedAlerts = appliedAlerts;
    }
    // Pendente de campo que a conta já tem também precisa subir.
    for (const key of Object.keys(pending) as (keyof AccountPrefs)[]) {
      if (patch[key] === undefined) {
        (patch as Record<string, unknown>)[key] = pending[key];
      }
    }
    persistAccountPrefs(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountKey]);
  const savePanelLayout = (layout: DashboardLayout) => {
    setPanelLayout(layout);
    writeLocalJson(phase2Key("layout-painel"), layout);
    persistAccountPrefs({ panelLayout: layout });
  };
  const saveResumoLayout = (layout: DashboardLayout) => {
    setResumoLayout(layout);
    writeLocalJson(phase2Key("layout-resumo"), layout);
    persistAccountPrefs({ resumoLayout: layout });
  };
  const dismissAlert = (id: string) => {
    const next = [...dismissedAlerts, id].slice(-100);
    setDismissedAlerts(next);
    writeLocalJson(phase2Key("alertas-dispensados"), next);
    persistAccountPrefs({ dismissedAlerts: next });
  };
  const saveFocusMode = (value: boolean) => {
    setFocusMode(value);
    writeLocalJson(phase2Key("foco"), value);
    if (value) setView("painel");
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "k") { e.preventDefault(); setCommandOpen(true); }
      else if (key === "a" && e.shiftKey) { e.preventDefault(); setQuickActionsOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* Botão voltar do Android/celular: cada tela/modal aberto empilha um
     estado no histórico do navegador; voltar fecha o modal ou retorna à
     tela anterior dentro do site, e só sai na tela inicial sem nada aberto.
     Fechar pelo X/botão consome a entrada (history.back), sem reabrir depois. */
  const navSnapshot = {
    view, adminSection, adminSubs, formOpen, deleting, exportOpen, importOpen,
    statementOpen, bulkDeleteOpen, quickOpen, reportOpen, actionsOpen,
    ticketsOpen, planOpen, profileOpen, accountOpen, newsOpen, achievementsOpen, featureOpen,
    commandOpen, quickActionsOpen, appearanceOpen, tourStep, focusMode, customizing,
  };
  type NavSnapshot = typeof navSnapshot;
  const navStackRef = useRef<NavSnapshot[]>([]);
  const navIndexRef = useRef(0);
  const applyingHistoryRef = useRef(false);
  useEffect(() => {
    const key = JSON.stringify(navSnapshot);
    const stack = navStackRef.current;
    if (stack.length === 0) {
      stack.push(navSnapshot);
      navIndexRef.current = 0;
      window.history.replaceState({ pfNav: navSnapshot }, "", window.location.href);
      return;
    }
    if (applyingHistoryRef.current) { applyingHistoryRef.current = false; return; }
    if (JSON.stringify(stack[navIndexRef.current]) === key) return;
    // Fechou uma cadeia (Mais ações -> item -> fechar = estado inicial):
    // volta no histórico até esse estado em vez de empilhar de novo,
    // senão o botão voltar ressuscita o modal fechado.
    for (let j = navIndexRef.current - 1; j >= 0; j--) {
      if (JSON.stringify(stack[j]) === key) {
        const delta = j - navIndexRef.current;
        navIndexRef.current = j;
        window.history.go(delta);
        return;
      }
    }
    stack.length = navIndexRef.current + 1;
    stack.push(navSnapshot);
    navIndexRef.current += 1;
    window.history.pushState({ pfNav: navSnapshot }, "", window.location.href);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(navSnapshot)]);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const target = (e.state as { pfNav?: NavSnapshot } | null)?.pfNav;
      if (!target) return;
      const stack = navStackRef.current;
      const key = JSON.stringify(target);
      if (JSON.stringify(stack[navIndexRef.current]) === key) return; // já aplicado (fecho pela interface)
      if (JSON.stringify(stack[navIndexRef.current - 1]) === key) navIndexRef.current -= 1;
      else if (JSON.stringify(stack[navIndexRef.current + 1]) === key) navIndexRef.current += 1;
      else { stack.length = 0; stack.push(target); navIndexRef.current = 0; }
      applyingHistoryRef.current = true;
      setView(target.view); setAdminSection(target.adminSection);
      setAdminSubs(target.adminSubs ?? {});
      setFormOpen(target.formOpen); setDeleting(target.deleting);
      setExportOpen(target.exportOpen); setImportOpen(target.importOpen);
      setStatementOpen(target.statementOpen); setBulkDeleteOpen(target.bulkDeleteOpen);
      setQuickOpen(target.quickOpen); setReportOpen(target.reportOpen);
      setActionsOpen(target.actionsOpen); setTicketsOpen(target.ticketsOpen);
      setPlanOpen(target.planOpen); setProfileOpen(target.profileOpen);
      setAccountOpen(target.accountOpen); setNewsOpen(target.newsOpen);
      setAchievementsOpen(target.achievementsOpen); setFeatureOpen(target.featureOpen ?? null);
      setCommandOpen(target.commandOpen ?? false);
      setQuickActionsOpen(target.quickActionsOpen ?? false);
      setAppearanceOpen(target.appearanceOpen ?? false);
      // Voltar fechando o tour = pulou: registra na conta igual ao
      // botão "Pular tour", senão ele reaparece no próximo login.
      if (tourStepRef.current !== null && (target.tourStep ?? null) === null) {
        markTourSeenRef.current();
      }
      setTourStep(target.tourStep ?? null);
      setFocusMode(target.focusMode ?? false);
      setCustomizing(target.customizing ?? false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Mais ações" aberto: aquece os chunks dos diálogos que ele oferece.
  useEffect(() => { if (actionsOpen) preloadLazy.acoes(); }, [actionsOpen]);

  // Sem login (ou após sair), a visão admin não existe: volta ao painel.
  useEffect(() => {
    if (!user && view === "admin") setView("painel");
  }, [user, view]);

  // Intenção do ?view=admin (segunda aba do desktop) quando o login
  // acontece depois de o painel abrir: admin entra no admin. Conta
  // comum com esse pedido é barrada na raiz com o 404, sem revelar
  // que existe admin. Quem já estava logado ao abrir foi resolvido
  // na tela inicial acima.
  const adminIntentHandled = useRef(Boolean(user));
  useEffect(() => {
    if (adminIntentHandled.current || !adminViewRequested || !user) return;
    adminIntentHandled.current = true;
    if (user.role === "admin") setView("admin");
  }, [adminViewRequested, user]);

  // Botão do cabeçalho: desktop abre o admin em segunda aba; celular, mesma aba.
  /* Gastos públicos (deslogado): lista de quem optou, seleção que
     alterna sozinha a cada 15 s até a pessoa clicar num perfil. */
  const [publicSelectedId, setPublicSelectedId] = useState<number | null>(null);
  const [publicManual, setPublicManual] = useState(false);
  const publicProfiles = useQuery({
    queryKey: ["public-profiles"],
    queryFn: () => api.listPublicProfiles({}),
    enabled: !user,
  });
  const profiles = publicProfiles.data?.profiles ?? [];
  const publicUserId = !user
    ? (profiles.some((p) => p.id === publicSelectedId)
        ? publicSelectedId : profiles[0]?.id ?? null)
    : null;
  useEffect(() => {
    if (user || publicManual || profiles.length < 2) return;
    const timer = window.setInterval(() => {
      setPublicSelectedId((current) => {
        const idx = profiles.findIndex((p) => p.id === current);
        return profiles[(idx + 1) % profiles.length]?.id ?? current;
      });
    }, 15_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, publicManual, profiles.map((p) => p.id).join(",")]);

  const openAdmin = () => {
    if (window.matchMedia("(min-width: 640px)").matches) {
      // Sem "noopener" nas features: com ele o navegador devolve null
      // mesmo tendo aberto a aba, e o fallback abaixo abria o admin
      // TAMBÉM nesta aba (duplicado). Abrindo sem, dá para distinguir
      // aba aberta de popup bloqueado; o opener é cortado em seguida.
      const opened = window.open(`${window.location.pathname}?view=admin`, "_blank");
      if (opened) opened.opener = null;
      else setView("admin"); // popup bloqueado: mesma aba, sem duplicar
    } else {
      setView("admin");
    }
  };

  const dash = useQuery({
    queryKey: ["dashboard", user ? "auth" : `publico-${publicUserId ?? "nenhum"}`, month],
    queryFn: () => api.getDashboard(user
      ? { token, month }
      : { month, publicUserId: publicUserId ?? undefined }),
    enabled: view !== "admin" && (Boolean(user) || publicUserId !== null),
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  const noticeTimerRef = useRef<number | null>(null);
  const showNotice = (msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(""), 4200);
  };

  // Retorno da autorização do OneDrive (?onedrive=conectado|erro):
  // avisa, abre o painel admin e limpa o parâmetro da URL.
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("onedrive");
    if (!param) return;
    removeUrlParam("onedrive");
    if (param === "conectado") {
      showNotice("OneDrive conectado. Defina a senha de backup para ativar.");
      if (user?.role === "admin") { goAdmin("configuracoes"); setView("admin"); }
    } else {
      showNotice("Não foi possível conectar o OneDrive. Tente de novo no painel admin.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);


  const toggleStatus = useMutation({
    mutationFn: (tx: Tx) => api.setTransactionStatus({ token, id: tx.id, status: tx.status === "pago" ? "pendente" : "pago" }),
    onSuccess: (_r, tx) => {
      invalidate();
      showNotice(tx.status === "pago"
        ? "Voltou para pendente."
        : tx.type === "receita" ? "Marcado como recebido." : "Marcado como pago.");
    },
    onError: (e) => showNotice(e instanceof Error ? e.message : "Não foi possível atualizar."),
  });

  const data = dash.data;
  /* Caixinhas para busca global, modo foco e primeiros passos: mesma
     consulta da aba Caixinhas (cache compartilhado), sem pedido novo
     quando ela já foi aberta. */
  const phase2Caixinhas = useQuery({
    queryKey: ["caixinhas", user ? "auth" : `publico-${publicUserId ?? "nenhum"}`],
    queryFn: () => api.listCaixinhas(user
      ? { token }
      : { publicUserId: publicUserId ?? undefined }),
    enabled: view !== "admin" && (Boolean(user) || publicUserId !== null),
  });
  const caixinhaSummaries = (phase2Caixinhas.data?.caixinhas ?? []).map((c) => ({
    id: c.id, name: c.name, netCents: c.estimatedNetCents, goalCents: c.goalCents,
  }));
  // Máscara pública sincronizada em efeito (nunca durante o render):
  // o servidor já manda valores zerados/omitidos, então o primeiro
  // quadro não vaza nada; o efeito liga o ••• e força re-render.
  const maskedNow = Boolean(data?.maskedValues);
  const [, setMaskTick] = useState(0);
  useEffect(() => {
    if (setPublicMaskFlag(maskedNow)) setMaskTick((t) => t + 1);
  }, [maskedNow]);
  useEffect(() => () => { setPublicMaskFlag(false); }, []);
  const filteredTx = useMemo(() => {
    if (!data) return [];
    const q = normalizeSearch(search.trim());
    const list = data.transactions.filter((t) =>
      (typeFilter === "todos" || t.type === typeFilter) &&
      (statusFilter === "todos" || t.status === statusFilter) &&
      (categoryFilter === 0 || t.categoryId === categoryFilter) &&
      (!q || normalizeSearch(t.description).includes(q)
        || normalizeSearch(t.categoryName).includes(q)
        || normalizeSearch(paymentLabel(t)).includes(q)),
    );
    if (sort === "maior") return [...list].sort((a, b) => b.amountCents - a.amountCents);
    if (sort === "menor") return [...list].sort((a, b) => a.amountCents - b.amountCents);
    return list;
  }, [data, search, typeFilter, statusFilter, categoryFilter, sort]);

  // Janela do histórico: página de até HISTORY_MAX itens, mostrando
  // historyVisible deles (50 → 100 → 150 → 200 via "mostrar mais").
  const historyPageCount = Math.max(1, Math.ceil(filteredTx.length / HISTORY_MAX));
  const safeHistoryPage = Math.min(historyPage, historyPageCount - 1);
  const historyStart = safeHistoryPage * HISTORY_MAX;
  const historyPageItems = filteredTx.slice(historyStart, historyStart + HISTORY_MAX);
  const visibleTx = historyPageItems.slice(0, historyVisible);

  const grouped = useMemo(
    () => groupTransactions(visibleTx, groupMode),
    [visibleTx, groupMode]);

  const resetHistory = () => { setHistoryPage(0); setHistoryVisible(HISTORY_STEP); };
  const changeMonth = (m: string) => { setMonth(m); setSelectedIds([]); resetHistory(); };
  const scrollHistoryTop = () => historyScrollRef.current?.scrollTo({ top: 0 });
  const goHistoryPage = (page: number) => {
    setHistoryPage(page);
    setHistoryVisible(HISTORY_STEP);
    scrollHistoryTop();
  };

  const hasFilters = search.trim() !== "" || typeFilter !== "todos" || statusFilter !== "todos" || categoryFilter !== 0;
  const clearFilters = () => { setSearch(""); setTypeFilter("todos"); setStatusFilter("todos"); setCategoryFilter(0); setGroupMode("data"); setSelectedIds([]); resetHistory(); };

  // Escrita exige login: visitante que tenta lançar/editar/excluir/
  // baixar/exportar cai na tela de entrada, sem perder o painel de vista.
  const needData = (): boolean => {
    if (data) return true;
    showNotice(dash.isError
      ? "Não foi possível carregar o painel. Tentando de novo…"
      : "Carregando o painel… tente de novo em instantes.");
    void dash.refetch();
    return false;
  };
  const openAdd = () => { if (readOnly) { requireLogin(); return; } if (!needData()) return; setEditing(null); setFormInitial(null); setFormOpen(true); };
  const openQuick = () => { if (readOnly) { requireLogin(); return; } if (!needData()) return; setQuickOpen(true); };
  const openEdit = (tx: Tx) => { if (readOnly) { requireLogin(); return; } setEditing(tx); setFormOpen(true); };
  const openDelete = (tx: Tx) => { if (readOnly) { requireLogin(); return; } setDeleting(tx); };
  const openExport = () => { if (readOnly) { requireLogin(); return; } setExportOpen(true); };
  const openImport = () => { if (readOnly) { requireLogin(); return; } setImportOpen(true); };
  const openStatement = () => { if (readOnly) { requireLogin(); return; } if (!needData()) return; setStatementOpen(true); };
  const openBulkDelete = () => { if (readOnly) { requireLogin(); return; } if (!needData()) return; setBulkDeleteOpen(true); };
  const toggleTx = (tx: Tx) => { if (readOnly) { requireLogin(); return; } toggleStatus.mutate(tx); };

  /* ---- Fase 2: ações, busca, tour, onboarding e massa ---- */
  const openPix = () => {
    if (readOnly) { requireLogin(); return; }
    if (!needData()) return;
    setEditing(null);
    setFormInitial({
      type: "despesa", amountCents: null, description: "", categoryId: null,
      paymentMethod: "Pix", cardLabel: null, caixinhaId: null, sourceCaixinhaId: null, date: null,
      status: "pago", installments: null, detected: ["Pix"],
    });
    setFormOpen(true);
  };
  const goView = (next: PanelView) => {
    if (next === "caixinhas") preloadLazy.caixinhas();
    if (next === "ano") preloadLazy.ano();
    setView(next);
    window.scrollTo({ top: 0, behavior: appearance.reduceMotion ? "auto" : "smooth" });
  };
  const startTour = () => {
    setFocusMode(false);
    setTourStep(0);
    goView(TOUR_STEPS[0]!.view);
  };
  const closeTour = (finished = false) => {
    markTourSeen();
    setTourStep(null);
    if (finished) showNotice("Tour concluído. Você pode rever nas ações rápidas.");
  };
  const goTourStep = (step: number) => {
    const target = TOUR_STEPS[step];
    if (!target) return;
    setTourStep(step);
    goView(target.view);
  };
  useEffect(() => {
    document.querySelectorAll("[data-tour-active]").forEach((el) =>
      el.removeAttribute("data-tour-active"));
    if (tourStep === null) return;
    const targetName = TOUR_STEPS[tourStep]?.target;
    const timer = window.setTimeout(() => {
      const el = document.querySelector(`[data-tour="${targetName}"]`);
      if (el instanceof HTMLElement) {
        el.dataset.tourActive = "true";
        el.scrollIntoView({
          block: "center",
          behavior: appearance.reduceMotion ? "auto" : "smooth",
        });
      }
    }, 180);
    return () => {
      window.clearTimeout(timer);
      document.querySelectorAll("[data-tour-active]").forEach((el) =>
        el.removeAttribute("data-tour-active"));
    };
  }, [tourStep, view, data, appearance.reduceMotion]);
  useEffect(() => {
    if (!user || !data || isAdminView) return;
    if (tourHandledForRef.current === user.id) return;
    if (user.tourSeenAt) {
      // Conta já fez/pulou (em qualquer aparelho): não abre e deixa
      // a cópia local alinhada para os primeiros passos.
      tourHandledForRef.current = user.id;
      writeLocalJson(phase2Key("tour-visto"), true);
      return;
    }
    if (readLocalJson<boolean>(phase2Key("tour-visto"), false) === true) {
      // Já fez/pulou neste aparelho antes do registro na conta:
      // migra para o servidor em silêncio, sem mostrar de novo.
      markTourSeen();
      return;
    }
    const timer = window.setTimeout(() => {
      if (tourStepRef.current === null
        && !formOpen && !actionsOpen && !commandOpen) startTour();
    }, 900);
    return () => window.clearTimeout(timer);
    // Só na primeira entrada da conta; fechar/pular grava na conta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.tourSeenAt, Boolean(data)]);

  const rescheduleTx = async (tx: Tx, date: string) => {
    if (readOnly) { requireLogin(); return; }
    if (!date || date === tx.date) return;
    try {
      await api.updateTransaction({
        token, id: tx.id, type: tx.type, amountCents: tx.amountCents, date,
        categoryId: tx.categoryId, description: tx.description,
        recurring: tx.recurring, status: tx.status,
        paymentMethod: tx.paymentMethod, cardLabel: tx.cardLabel,
        caixinhaId: tx.caixinhaId, sourceCaixinhaId: tx.sourceCaixinhaId,
        sourceCaixinhaCents: tx.sourceCaixinhaCents, tripId: tx.tripId,
      });
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["caixinhas"] });
      const targetMonth = date.slice(0, 7);
      if (targetMonth !== month) changeMonth(targetMonth);
      showNotice(`“${tx.description || tx.categoryName}” remarcado para ${dateLabel(date)}.`);
    } catch (e) {
      showNotice(e instanceof Error ? e.message : "Não foi possível remarcar.");
    }
  };

  const selectedTx = filteredTx.filter((tx) => selectedIds.includes(tx.id));
  const toggleSelected = (id: number) => setSelectedIds((ids) =>
    ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const bulkCategories = data && selectedTx.length > 0
    && selectedTx.every((tx) => tx.type === selectedTx[0]!.type)
    ? data.categories.filter((c) => c.type === selectedTx[0]!.type)
    : [];
  const runBulk = async (kind: "pago" | "pendente" | "categoria" | "excluir") => {
    if (readOnly) { requireLogin(); return; }
    if (selectedTx.length === 0 || bulkBusy) return;
    if (kind === "categoria" && bulkCategoryId === 0) {
      showNotice("Escolha a nova categoria dos selecionados.");
      return;
    }
    setBulkBusy(true);
    try {
      if (kind === "excluir") {
        const r = await api.deleteTransactionsBulk({
          token, ids: selectedTx.map((tx) => tx.id),
        });
        showNotice(`${r.deleted} lançamento${r.deleted === 1 ? "" : "s"} excluído${r.deleted === 1 ? "" : "s"}.`);
      } else if (kind === "categoria") {
        for (const tx of selectedTx) {
          await api.updateTransaction({
            token, id: tx.id, type: tx.type, amountCents: tx.amountCents,
            date: tx.date, categoryId: bulkCategoryId,
            description: tx.description, recurring: tx.recurring,
            status: tx.status, paymentMethod: tx.paymentMethod,
            cardLabel: tx.cardLabel, caixinhaId: tx.caixinhaId,
            sourceCaixinhaId: tx.sourceCaixinhaId,
            sourceCaixinhaCents: tx.sourceCaixinhaCents, tripId: tx.tripId,
          });
        }
        showNotice(`Categoria de ${selectedTx.length} lançamento${selectedTx.length === 1 ? "" : "s"} atualizada.`);
      } else {
        for (const tx of selectedTx) {
          if (tx.status !== kind) {
            await api.setTransactionStatus({ token, id: tx.id, status: kind });
          }
        }
        showNotice(kind === "pago"
          ? `${selectedTx.length} lançamento${selectedTx.length === 1 ? "" : "s"} baixado${selectedTx.length === 1 ? "" : "s"}.`
          : `${selectedTx.length} lançamento${selectedTx.length === 1 ? "" : "s"} voltou para pendente.`);
      }
      setSelectedIds([]);
      setBulkCategoryId(0);
      setBulkConfirmDelete(false);
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["caixinhas"] });
    } catch (e) {
      showNotice(e instanceof Error ? e.message : "Não foi possível concluir a ação em massa.");
      invalidate();
    } finally {
      setBulkBusy(false);
    }
  };
  const applySavedFilter = (filter: SavedFilter) => {
    setSearch(filter.search);
    setTypeFilter(filter.type);
    setStatusFilter(filter.status);
    setCategoryFilter(filter.categoryId);
    setSort(filter.sort);
    setGroupMode(filter.group);
    setSelectedIds([]);
    resetHistory();
    goView("lancamentos");
    showNotice(`Filtro “${filter.name}” aplicado.`);
  };
  const saveCurrentFilter = () => {
    const name = filterName.trim().slice(0, 48);
    if (!name) { showNotice("Dê um nome ao filtro antes de salvar."); return; }
    const filter: SavedFilter = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name, search, type: typeFilter, status: statusFilter,
      categoryId: categoryFilter, sort, group: groupMode,
    };
    const next = [filter, ...savedFilters.filter((f) =>
      normalizeSearch(f.name) !== normalizeSearch(name))].slice(0, 24);
    setSavedFilters(next);
    writeLocalJson(phase2Key("filtros"), next);
    persistAccountPrefs({ savedFilters: next });
    setFilterName("");
    showNotice(user
      ? `Filtro “${name}” salvo na sua conta.`
      : `Filtro “${name}” salvo neste aparelho.`);
  };
  const removeSavedFilter = (id: string) => {
    const next = savedFilters.filter((f) => f.id !== id);
    setSavedFilters(next);
    writeLocalJson(phase2Key("filtros"), next);
    persistAccountPrefs({ savedFilters: next });
  };

  const quickActions: QuickAction[] = [
    { id: "novo", title: "Novo lançamento", hint: "Despesa ou receita completa", Icon: Plus, run: openAdd },
    { id: "pix", title: "Pix", hint: "Já abre com Pix e pergunta a caixinha", Icon: Zap, run: openPix },
    { id: "rapido", title: "Lançamento por texto", hint: "“mercado 230 pix” e o painel preenche", Icon: Sparkles, run: openQuick },
    { id: "fatura", title: "Pagar fatura", hint: "Vai ao resumo, onde ficam os cartões", Icon: CreditCard,
      run: () => { goView("resumo"); showNotice("Escolha o cartão e toque em Pagar fatura."); } },
    { id: "dividir", title: "Dividir conta", hint: "Com outra pessoa pelo @", Icon: Users,
      run: () => { if (!user) requireLogin(); else setFeatureOpen("split"); } },
    { id: "importar", title: "Importar", hint: "Foto, extrato, planilha ou arquivo", Icon: Upload,
      run: () => { if (!user) requireLogin(); else setFeatureOpen("genericImport"); } },
    { id: "central", title: "Central financeira", hint: "Resumo, previsão, comparador, mapa, orçamento, metas e radar", Icon: Gauge,
      run: () => { if (!user) requireLogin(); else setFeatureOpen("central"); } },
    { id: "organizacao", title: "Organização avançada", hint: "Lixeira, modelos, regras, comprovantes, lembretes, família, grupos e objetivos", Icon: Layers,
      run: () => { if (!user) requireLogin(); else setFeatureOpen("organizacao"); } },
    { id: "expansao", title: "Expansão Meryw", hint: "Calculadoras, milhas, carro, casa, desafios, carteira, IR, MEI e humor", Icon: Sparkles,
      run: () => { if (!user) requireLogin(); else setFeatureOpen("expansao"); } },
    { id: "simular", title: "Simuladores avançados", hint: "Guardar, compra parcelada, objetivo, dívida e impacto", Icon: TrendingUp,
      run: () => { if (!user) requireLogin(); else setFeatureOpen("simulator"); } },
    { id: "extrato", title: "Extrato", hint: "Filtros salvos, grupos e ações em massa", Icon: Receipt, run: () => goView("lancamentos") },
    { id: "foco", title: focusMode ? "Sair do modo foco" : "Modo foco", hint: "Saldo, vencimento e meta principal", Icon: Focus,
      run: () => saveFocusMode(!focusMode) },
    { id: "personalizar", title: "Personalizar painel", hint: "Arrastar, esconder e reordenar blocos", Icon: LayoutGrid,
      run: () => { saveFocusMode(false); setCustomizing(true); if (view !== "painel" && view !== "resumo") goView("painel"); } },
    { id: "tour", title: "Ver o tour", hint: "Passeio guiado pelas telas principais", Icon: Play, run: startTour },
    { id: "aparencia", title: "Tema e acessibilidade", hint: "Claro, escuro, texto, contraste e movimento", Icon: Accessibility,
      run: () => setAppearanceOpen(true) },
  ];

  const commandItems: CommandItem[] = [
    ...quickActions.map((action) => ({
      id: `acao-${action.id}`, group: "Ação", title: action.title,
      hint: action.hint, keywords: action.id, run: action.run,
    })),
    { id: "tela-painel", group: "Tela", title: "Painel do mês", hint: "Saldo, alertas e calendário", keywords: "inicio home", run: () => goView("painel") },
    { id: "tela-lancamentos", group: "Tela", title: "Lançamentos / extrato", hint: "Buscar, filtrar, agrupar e selecionar", keywords: "extrato historico", run: () => goView("lancamentos") },
    { id: "tela-resumo", group: "Tela", title: "Resumo", hint: "Patrimônio, faturas e gráficos", keywords: "graficos fatura cartao", run: () => goView("resumo") },
    { id: "tela-central", group: "Tela", title: "Central financeira", hint: "Previsão, comparador, mapa, orçamento inteligente, metas, radar e alertas", keywords: "resumo semanal previsao saldo comparador mapa dinheiro orcamento inteligente metas marcos radar assinaturas alertas", run: () => { if (!user) requireLogin(); else setFeatureOpen("central"); } },
    { id: "tela-organizacao", group: "Tela", title: "Organização avançada", hint: "Lixeira, modelos, regras, comprovantes, lembretes, família, grupos, objetivos, histórico, ajuda e status", keywords: "lixeira modelo regra comprovante lembrete familia casal grupo acerto objetivo historico assistente ajuda status novidades exportar", run: () => { if (!user) requireLogin(); else setFeatureOpen("organizacao"); } },
    { id: "tela-expansao", group: "Tela", title: "Expansão Meryw", hint: "Juros compostos, SAC Price, cartões, milhas, viagem, compras, preços, carro, casa, desafios, arredondamento, patrimônio, carteira, dividendos, IR, MEI, clientes, humor e retrospectiva", keywords: "juros compostos financiamento sac price cartao milhas viagem compras precos combustivel manutencao contas casa desafio arredondamento patrimonio carteira dividendos imposto renda mei cliente recebivel recibo humor retrospectiva", run: () => { if (!user) requireLogin(); else setFeatureOpen("expansao"); } },
    { id: "tela-caixinhas", group: "Tela", title: "Caixinhas", hint: "Reservas, rendimento e metas", keywords: "guardado investimento reserva", run: () => goView("caixinhas") },
    { id: "tela-ano", group: "Tela", title: "Ano em revista", hint: "Fechamento do ano mês a mês", keywords: "anual retrospectiva", run: () => goView("ano") },
    { id: "tela-conta", group: "Tela", title: "Configurações da conta", hint: "Senha, 2FA, sessões, passkey e perfil", keywords: "seguranca senha perfil", run: () => { if (!user) requireLogin(); else setAccountOpen(true); } },
    { id: "tela-plano", group: "Tela", title: "Meu plano", hint: "Planos, cupom e licença", keywords: "assinatura cupom licenca", run: () => { if (!user) requireLogin(); else setPlanOpen(true); } },
    ...(data?.transactions ?? []).map((tx) => ({
      id: `tx-${tx.id}`, group: "Lançamento",
      title: tx.description || tx.categoryName,
      hint: `${dateLabel(tx.date)} · ${tx.categoryName} · ${fmtSigned(tx)}${tx.paymentMethod ? ` · ${paymentLabel(tx)}` : ""}`,
      keywords: `${tx.categoryName} ${paymentLabel(tx)} ${tx.status}`,
      run: () => openEdit(tx),
    })),
    ...(data?.upcoming ?? []).filter((tx) =>
      !(data?.transactions ?? []).some((t) => t.id === tx.id)).map((tx) => ({
      id: `tx-${tx.id}`, group: "A vencer",
      title: tx.description || tx.categoryName,
      hint: `${dateLabel(tx.date)} · ${dueLabel(tx.date)} · ${fmtSigned(tx)}`,
      keywords: `${tx.categoryName} ${paymentLabel(tx)} pendente`,
      run: () => openEdit(tx),
    })),
    ...(data?.categories ?? []).map((cat) => ({
      id: `cat-${cat.id}`, group: "Categoria", title: cat.name,
      hint: cat.type === "receita" ? "Receitas desta categoria" : "Despesas desta categoria",
      keywords: cat.type,
      run: () => { setSearch(""); setTypeFilter("todos"); setStatusFilter("todos"); setCategoryFilter(cat.id); resetHistory(); goView("lancamentos"); },
    })),
    ...(data?.cardInvoices ?? []).map((card) => ({
      id: `card-${card.id}`, group: "Cartão", title: `Fatura ${card.name}`,
      hint: `${fmt(card.approxPayableCents)} a pagar · vence ${dateLabel(card.payableDueDate)}`,
      keywords: "cartao credito fatura pagar",
      run: () => goView("resumo"),
    })),
    ...caixinhaSummaries.map((box) => ({
      id: `box-${box.id}`, group: "Caixinha", title: box.name,
      hint: `${fmt(box.netCents)} guardados${box.goalCents ? ` · meta ${fmt(box.goalCents)}` : ""}`,
      keywords: "caixinha reserva guardado meta",
      run: () => goView("caixinhas"),
    })),
    ...savedFilters.map((filter) => ({
      id: `filter-${filter.id}`, group: "Filtro salvo", title: filter.name,
      hint: "Aplicar no extrato", keywords: filter.search,
      run: () => applySavedFilter(filter),
    })),
  ];

  /* Ação de um alerta do painel (Ver comparador, Ver previsão…):
     mesma rota na faixa do painel e no sino de notificações. */
  const openAlertAction = (kind: string) => {
    if (kind === "a-pagar") { setView("lancamentos"); return; }
    if (kind === "fatura") { setView("resumo"); return; }
    const section: Record<string, string> = {
      orcamento: "fase3-orcamento",
      "gasto-fora-padrao": "fase3-comparador",
      saldo: "fase3-previsao", meta: "fase3-metas",
      assinatura: "fase3-radar",
    };
    setCentralSection(section[kind] ?? "fase3-alertas");
    if (!user) requireLogin();
    else { setView("painel"); setFeatureOpen("central"); }
  };

  const onboardingSteps: OnboardingStep[] = data ? [
    { id: "primeiro", title: "Lançar a primeira movimentação",
      hint: "Salário, mercado, Pix — leva segundos",
      done: data.totalCount > 0, run: openAdd },
    { id: "cartao", title: "Cadastrar um cartão",
      hint: "Fechamento, vencimento e fatura acompanhados",
      done: data.cardInvoices.length > 0, run: () => goView("resumo") },
    { id: "caixinha", title: "Criar uma caixinha",
      hint: "Reserva separada, com rendimento e meta",
      done: caixinhaSummaries.length > 0, run: () => goView("caixinhas") },
    { id: "orcamento", title: "Definir um orçamento",
      hint: "Meta mensal numa categoria de despesa",
      done: data.categories.some((c) => c.budgetCents !== null),
      run: () => goView("lancamentos") },
    { id: "tour", title: "Fazer o tour guiado",
      hint: "Conhecer busca, calendário, extrato e foco",
      done: Boolean(user?.tourSeenAt)
        || readLocalJson<boolean>(phase2Key("tour-visto"), false) === true,
      run: startTour },
  ] : [];
  const showOnboarding = Boolean(user && data && phase2Caixinhas.isSuccess && !onboardingHidden
    && onboardingSteps.some((s) => !s.done));

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <a href="#conteudo-principal" className="skip-link">Pular para o conteúdo</a>
      {isAdminView ? (
        <AdminHeader section={adminSection} sub={adminSub} onSection={goAdmin}
          onExit={() => setView("painel")} userName={user?.name}
          bell={user ? (
            <NotificationsBell showNotice={showNotice} month={month}
              dismissedAlerts={dismissedAlerts} onDismissAlert={dismissAlert}
              onOpenAlert={openAlertAction}
              onOpenTicket={(id) => { setAdminTicketId(id ?? null); goAdmin("tickets", "fila"); }}
              onOpenNews={(id) => { setNewsInitialId(id); setNewsOpen(true); }}
              onOpenSplit={() => { setView("painel"); setFeatureOpen("split"); }}
              onOpenDuo={() => { setView("painel"); setFeatureOpen("insights"); }} />
          ) : undefined} />
      ) : (
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg)]/92 backdrop-blur pt-safe">
        <div className="mx-auto flex max-w-[88rem] flex-wrap items-center gap-2 px-3 py-2.5 sm:px-6 sm:py-3">
          <BrandName size={40} name={site?.siteName ?? "Meryw"} className="shrink-0" />
          <div className="flex w-full flex-wrap items-center gap-1.5 sm:ml-auto sm:w-auto sm:justify-end sm:gap-2">
            {!user && (
              <button type="button" onClick={requireLogin}
                className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-[var(--brand)] bg-[var(--brand-soft)] px-3 py-2 text-sm font-extrabold sm:flex-none sm:px-4">
                <Lock size={16} /> Entrar
              </button>
            )}
            {user && (
              <NotificationsBell showNotice={showNotice} month={month}
                dismissedAlerts={dismissedAlerts} onDismissAlert={dismissAlert}
                onOpenAlert={openAlertAction}
                onOpenTicket={(id) => { setTicketsInitialId(id); setTicketsOpen(true); }} onOpenSplit={() => setFeatureOpen("split")} onOpenDuo={() => setFeatureOpen("insights")}
                onOpenNews={(id) => { setNewsInitialId(id); setNewsOpen(true); }} />
            )}
            {user?.role === "admin" && (
              <button type="button" onClick={openAdmin} aria-label="Painel admin"
                className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full border border-[var(--brand)] bg-[var(--brand-soft)] px-2.5 py-2 text-sm font-extrabold hover:border-[var(--accent)] min-[480px]:px-4 sm:px-4">
                <ShieldCheck size={16} className="text-[var(--brand)]" />
                <span className="hidden min-[480px]:inline">Painel admin</span>
              </button>
            )}
            <button type="button" data-tour="busca-global"
              onClick={() => setCommandOpen(true)} aria-haspopup="dialog"
              aria-label="Buscar no Meryw (Ctrl+K)" title="Buscar no Meryw (Ctrl+K)"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--brand)]">
              <Search size={17} aria-hidden />
            </button>
            <button type="button" data-tour="acoes-rapidas"
              onClick={() => setQuickActionsOpen(true)} aria-haspopup="dialog"
              aria-label="Ações rápidas" title="Ações rápidas (Ctrl+Shift+A)"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--brand)]">
              <Zap size={17} aria-hidden />
            </button>
            <PrivacyEyeButton />
            <button type="button" onClick={() => setActionsOpen(true)} aria-haspopup="dialog"
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold hover:border-[var(--brand)] sm:flex-none sm:px-4">
              <LayoutGrid size={16} className="shrink-0" /> <span className="sm:hidden">Mais</span><span className="hidden sm:inline">Mais ações</span>
            </button>
            <button type="button" onClick={openAdd}
              className="hidden min-h-11 items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-extrabold text-[var(--on-accent)] sm:inline-flex">
              <Plus size={16} /> Novo lançamento
            </button>
          </div>
        </div>
      </header>
      )}

      <main id="conteudo-principal" tabIndex={-1} className={`mx-auto w-full max-w-[88rem] px-3 pt-4 sm:px-6 sm:pb-12 sm:pt-5 ${isAdminView ? "pb-[calc(env(safe-area-inset-bottom)+2rem)]" : "pb-[calc(env(safe-area-inset-bottom)+7.5rem)]"}`}>
        {/* Página pública profissional para quem chega sem login.
            Os gastos públicos opt-in continuam logo abaixo, no
            painel somente leitura de sempre — nada muda para quem
            optou nem para quem não optou. Logado não vê a vitrine. */}
        {!user && !isAdminView && (
          <div className="mb-10">
            <Suspense fallback={<PanelSkeleton label="Carregando a página inicial" />}>
              <PublicSite embedded siteName={site?.siteName ?? "Meryw"}
                siteDescription={site?.siteDescription ?? ""}
                canRegister={canRegister} onLogin={requireLogin} />
            </Suspense>
          </div>
        )}
        {!user && !isAdminView && profiles.length > 0 && (
          <div id="gastos-publicos" className="scroll-mt-28">
            <PublicProfilesStrip profiles={profiles} selectedId={publicUserId}
              onSelect={(id) => { setPublicSelectedId(id); setPublicManual(true); }} />
          </div>
        )}
        {!user && !isAdminView && publicProfiles.isSuccess && profiles.length === 0 && (
          <section id="gastos-publicos" aria-label="Gastos públicos" className="card mb-5 scroll-mt-28 p-5 text-center">
            <Users size={22} className="mx-auto text-[var(--brand)]" aria-hidden />
            <h2 className="mt-2 text-lg font-black tracking-tight">Ninguém deixou os gastos públicos ainda</h2>
            <p className="mx-auto mt-1 max-w-md text-sm font-semibold text-[var(--dim)]">
              Quando alguém marcar essa opção nas configurações da conta,
              o painel público dela aparece aqui, somente leitura.
            </p>
            <button type="button" onClick={requireLogin}
              className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-extrabold text-[var(--on-accent)]">
              <Lock size={16} /> Entrar
            </button>
          </section>
        )}
        {/* Abas principais: painel do mês e caixinhas guardadas no banco. */}
        {!isAdminView && (
        <div className="mb-4 flex flex-wrap items-center gap-2 sm:mb-5 sm:gap-3">
        <nav data-tour="abas" aria-label="Seções do painel" className="hidden w-max max-w-full gap-0 overflow-x-auto rounded-full border border-[var(--border)] bg-[var(--surface)] p-1 text-sm font-bold sm:flex">
          {([
            ["painel", Wallet, "Painel"],
            ["lancamentos", Receipt, "Lançamentos"],
            ["resumo", Gauge, "Resumo"],
            ["caixinhas", PiggyBank, "Caixinhas"],
            ["ano", CalendarRange, "Ano em revista"],
          ] as const).map(([v, Icon, label]) => (
            <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
              onMouseEnter={() => { if (v === "caixinhas") preloadLazy.caixinhas(); if (v === "ano") preloadLazy.ano(); }}
              onFocus={() => { if (v === "caixinhas") preloadLazy.caixinhas(); if (v === "ano") preloadLazy.ano(); }}
              className={`inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 sm:flex-none sm:px-4 ${view === v ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
              <Icon size={16} /> {label}
            </button>
          ))}
        </nav>
        {/* Seletor de mês fora do cabeçalho: no topo fica só marca +
            ações; o mês vive junto das abas, como barra do conteúdo.
            No celular ocupa a largura toda; no PC, à direita das abas. */}
        <div className="flex w-full items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1 sm:ml-auto sm:w-auto" role="group" aria-label="Navegação de mês">
          <button type="button" aria-label="Mês anterior" onClick={() => changeMonth(shiftMonth(month, -1))}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--brand-soft)] hover:text-[var(--text)]">
            <ChevronLeft size={18} aria-hidden />
          </button>
          <p aria-live="polite" className="min-w-0 flex-1 truncate text-center text-base font-black capitalize leading-tight tracking-tight sm:min-w-[10rem] sm:flex-none">
            {monthLabel(month)}
          </p>
          <button type="button" aria-label="Próximo mês" onClick={() => changeMonth(shiftMonth(month, 1))}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--brand-soft)] hover:text-[var(--text)]">
            <ChevronRight size={18} aria-hidden />
          </button>
          {month !== currentMonth() && (
            <button type="button" onClick={() => changeMonth(currentMonth())}
              className="min-h-11 shrink-0 rounded-full border border-[var(--brand)] px-3 py-2 text-xs font-bold text-[var(--brand)]">
              Hoje
            </button>
          )}
        </div>
        {readOnly && (
          <p className="w-full text-xs font-semibold text-[var(--dim)]">
            {data?.ownerName
              ? `Finanças de ${data.ownerName}${data.ownerUsername ? ` (@${data.ownerUsername})` : ""} · gastos públicos, somente leitura`
              : "Gastos públicos · somente leitura"}
          </p>
        )}
        </div>
        )}
        <div key={isAdminView ? `admin-${adminSection}-${adminSub}` : view} className="view-enter">
        {user && <LoginAlertBanner showNotice={showNotice} />}
        {user && !isAdminView && view === "painel" && <BannersStrip />}
        {isAdminView && <AdminPanel section={adminSection} sub={adminSub}
          onSub={(sub) => goAdmin(adminSection, sub)}
          showNotice={showNotice} initialTicketId={adminTicketId} />}
        {view === "caixinhas" && (
          <PlanGate feature="caixinhas" label="Caixinhas"
            onOpenPlans={() => setPlanOpen(true)}>
            <Suspense fallback={<PanelSkeleton label="Carregando suas caixinhas" />}>
              <CaixinhasPage showNotice={showNotice} publicUserId={publicUserId} />
            </Suspense>
          </PlanGate>
        )}
        {view === "ano" && (
          <PlanGate feature="relatorios" label="Ano em revista"
            onOpenPlans={() => setPlanOpen(true)}>
            <Suspense fallback={<PanelSkeleton label="Montando a revista do ano" />}>
              <YearReviewPage publicUserId={publicUserId}
                onPickMonth={(m) => { changeMonth(m); setView("painel"); }} />
            </Suspense>
          </PlanGate>
        )}
        {(view === "painel" || view === "lancamentos" || view === "resumo") && dash.isPending && <PanelSkeleton label="Carregando seu painel" />}
        {(view === "painel" || view === "lancamentos" || view === "resumo") && dash.error && (
          <ErrorCard title="Não foi possível carregar o painel."
            onRetry={() => dash.refetch()} onHome={() => setView("painel")} />
        )}

        {(view === "painel" || view === "lancamentos" || view === "resumo") && data && (
          <>
            {view === "painel" && (focusMode ? (
              <FocusMode data={data} caixinhas={caixinhaSummaries} month={month}
                onExit={() => saveFocusMode(false)} onAdd={openAdd}
                onOpenCalendar={() => saveFocusMode(false)} />
            ) : (
              <>
                {showOnboarding && (
                  <div className="mb-4">
                    <OnboardingCard steps={onboardingSteps}
                      onDismiss={() => {
                        setOnboardingHidden(true);
                        writeLocalJson(phase2Key("onboarding-escondido"), true);
                        persistAccountPrefs({ onboardingHidden: true });
                      }} />
                  </div>
                )}
                <DashboardToolbar editing={customizing}
                  onToggle={() => setCustomizing((v) => !v)}
                  onReset={() => savePanelLayout(normalizeLayout(null, PANEL_BLOCKS))}
                  focusMode={focusMode} onFocus={() => saveFocusMode(true)} />
                <DashboardBlocks editing={customizing} layout={panelLayout}
                  onLayout={savePanelLayout}
                  blocks={[
                    { key: "hero", label: "Resumo do mês", node: (
                      <div data-tour="hero">
                        <SummaryHero data={data} month={month} onAdd={openAdd} readOnly={readOnly} />
                      </div>) },
                    { key: "alertas", label: "Alertas", node: <AlertsStrip data={data}
                      dismissed={dismissedAlerts} onDismiss={dismissAlert}
                      onAction={openAlertAction} /> },
                    { key: "calendario", label: "Calendário", node: (
                      <FinancialCalendar data={data} month={month}
                        onEdit={openEdit} onDelete={openDelete} onToggle={toggleTx}
                        onReschedule={rescheduleTx}
                        onMonthChange={changeMonth} readOnly={readOnly} />) },
                  ]} />
              </>
            ))}
            {view === "resumo" && (
              <div data-tour="resumo">
                <DashboardToolbar editing={customizing}
                  onToggle={() => setCustomizing((v) => !v)}
                  onReset={() => saveResumoLayout(normalizeLayout(null, RESUMO_BLOCKS))} />
                <DashboardBlocks editing={customizing} layout={resumoLayout}
                  onLayout={saveResumoLayout}
                  blocks={[
                    { key: "central", label: "Central financeira", node: (
                      <Phase3SummaryCard onOpen={() => {
                        if (!user) requireLogin(); else setFeatureOpen("central");
                      }} />) },
                    { key: "indicadores", label: "Indicadores", node: <InsightsStrip data={data} month={month} /> },
                    { key: "cartoes-resumo", label: "Resumo, patrimônio e faturas", node: (
                      <div className="grid min-w-0 items-stretch gap-4 sm:gap-6 md:grid-cols-2 xl:grid-cols-3">
                        <MonthSummaryCard data={data} month={month} />
                        <PatrimonyCard data={data} />
                        <PlanGate feature="faturas" label="Cartões e faturas"
                          onOpenPlans={() => setPlanOpen(true)}>
                          <CardsCard data={data} onChanged={invalidate} showNotice={showNotice} />
                        </PlanGate>
                      </div>) },
                    { key: "parcelamentos", label: "Parcelamentos abertos", node: <OpenInstallmentsCard data={data} /> },
                    { key: "graficos", label: "Gráficos do resumo", node: (
                      <div className="grid min-w-0 items-stretch gap-4 sm:gap-6 md:grid-cols-2 lg:grid-cols-3">
                        <CategoryChart data={data} onPickCategory={(id) => { setSearch(""); setTypeFilter("todos"); setStatusFilter("todos"); setCategoryFilter(id); resetHistory(); setView("lancamentos"); }} />
                        <EvolutionChart data={data} month={month} onPickMonth={changeMonth} />
                        <YearView data={data} month={month} onPickMonth={changeMonth} />
                      </div>) },
                    { key: "pagamentos", label: "Formas de pagamento", node: <PaymentMethodCard data={data} month={month} /> },
                    { key: "categorias", label: "Categorias", node: (
                      <CategoriesPanel categories={data.categories} onChanged={invalidate} showNotice={showNotice} />) },
                  ]} />
              </div>
            )}

            {view === "lancamentos" && (
            <div className="grid min-w-0 items-start gap-4 sm:gap-6 lg:grid-cols-12">
              <section data-tour="extrato" className="card-list min-w-0 p-3.5 sm:p-5 lg:col-span-7" aria-label="Lançamentos do mês">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-black tracking-tight">Lançamentos</h2>
                  <span className="num text-xs text-[var(--dim)]">
                    {filteredTx.length}{hasFilters ? ` de ${data.summary.count}` : ""} no mês
                  </span>
                  <div className="seg ml-auto flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs font-bold">
                    {(["todos", "receita", "despesa"] as const).map((f) => (
                      <button key={f} type="button" onClick={() => { setTypeFilter(f); resetHistory(); }} aria-pressed={typeFilter === f}
                        className={`min-h-11 rounded-full px-2.5 py-1.5 sm:px-3 ${typeFilter === f ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
                        {f === "todos" ? "Todos" : f === "receita" ? "Receitas" : "Despesas"}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="mt-3 flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--bg)] px-3.5">
                  <Search size={16} className="shrink-0 text-[var(--dim)]" />
                  <input aria-label="Buscar lançamento" value={search}
                    onChange={(e) => { setSearch(e.target.value); resetHistory(); }}
                    placeholder="Buscar por descrição ou categoria…" className="w-full bg-transparent py-2.5 text-sm outline-none" />
                  {search && (
                    <button type="button" aria-label="Limpar busca" onClick={() => { setSearch(""); resetHistory(); }}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-alt)] hover:text-[var(--text)] sm:h-9 sm:w-9">
                      <X size={16} aria-hidden />
                    </button>
                  )}
                </label>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[var(--dim)]">
                    <SlidersHorizontal size={13} /> Filtrar
                  </span>
                  <div className="seg flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs font-bold">
                    {([["todos", "Pagos e pendentes"], ["pago", "Pagos"], ["pendente", "Pendentes"]] as const).map(([f, label]) => (
                      <button key={f} type="button" onClick={() => { setStatusFilter(f); resetHistory(); }} aria-pressed={statusFilter === f}
                        className={`min-h-11 rounded-full px-2.5 py-1.5 ${statusFilter === f ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
                        {label === "Pagos e pendentes"
                          ? <><span className="sm:hidden">Ambos</span><span className="hidden sm:inline">{label}</span></>
                          : label}
                      </button>
                    ))}
                  </div>
                  <Dropdown ariaLabel="Filtrar por categoria" value={categoryFilter}
                    onChange={(v) => { setCategoryFilter(Number(v)); resetHistory(); }}
                    wrapperClassName="flex-1 min-[480px]:flex-none"
                    className="min-h-11 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text)] outline-none"
                    options={[{ value: "0", label: "Todas as categorias" },
                      ...data.categories.map((c) => ({ value: String(c.id), label: c.name }))]} />
                  <Dropdown ariaLabel="Ordenar lançamentos" value={sort}
                    onChange={(v) => { setSort(v as typeof sort); resetHistory(); }}
                    wrapperClassName="flex-1 min-[480px]:flex-none"
                    className="min-h-11 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text)] outline-none"
                    options={[{ value: "data", label: "Mais recentes" },
                      { value: "maior", label: "Maior valor" },
                      { value: "menor", label: "Menor valor" }]} />
                  {hasFilters && (
                    <button type="button" onClick={clearFilters} className="min-h-11 px-2 text-xs font-extrabold text-[var(--brand)]">
                      Limpar filtros
                    </button>
                  )}
                </div>


                <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--dim)]">
                      <Bookmark size={13} aria-hidden /> Agrupar e filtros salvos
                    </span>
                    <Dropdown ariaLabel="Agrupar lançamentos" value={groupMode}
                      onChange={(v) => setGroupMode(v as GroupMode)}
                      wrapperClassName="flex-1 min-[480px]:flex-none"
                      className="min-h-11 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text)] outline-none"
                      options={[
                        { value: "data", label: "Agrupar por data" },
                        { value: "categoria", label: "Agrupar por categoria" },
                        { value: "pagamento", label: "Agrupar por forma de pagamento" },
                        { value: "tipo", label: "Agrupar por receita/despesa" },
                        { value: "situacao", label: "Agrupar por pago/pendente" },
                      ]} />
                  </div>
                  {savedFilters.length > 0 && (
                    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Filtros salvos">
                      {savedFilters.map((filter) => (
                        <li key={filter.id} className="inline-flex overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface)]">
                          <button type="button" onClick={() => applySavedFilter(filter)}
                            className="min-h-11 px-3 py-2 text-xs font-extrabold hover:text-[var(--brand)]">
                            {filter.name}
                          </button>
                          <button type="button" onClick={() => removeSavedFilter(filter.id)}
                            aria-label={`Apagar filtro salvo ${filter.name}`}
                            className="grid min-h-11 w-9 place-items-center text-[var(--dim)] hover:text-[var(--expense)]">
                            <X size={13} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <form className="mt-2 flex flex-wrap gap-2"
                    onSubmit={(e) => { e.preventDefault(); saveCurrentFilter(); }}>
                    <label className="min-w-[9.5rem] flex-1">
                      <span className="sr-only">Nome do filtro atual</span>
                      <input value={filterName} maxLength={48}
                        onChange={(e) => setFilterName(e.target.value)}
                        placeholder="Nome para salvar este filtro — ex.: Mercado no Pix"
                        className="min-h-11 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-semibold outline-none focus:border-[var(--brand)]" />
                    </label>
                    <button type="submit"
                      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--brand)] px-3 py-2 text-xs font-extrabold text-[var(--brand)] sm:px-4">
                      <Bookmark size={13} aria-hidden /> Salvar filtro
                    </button>
                  </form>
                  <p className="mt-1.5 text-[11px] font-semibold text-[var(--dim)]">
                    {user
                      ? "Filtros salvos ficam na sua conta e valem em qualquer aparelho."
                      : "Filtros salvos ficam só neste aparelho."}
                  </p>
                </div>

                {!readOnly && filteredTx.length > 0 && (
                  <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-3"
                    aria-label="Ações em massa">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-extrabold" aria-live="polite">
                        {selectedTx.length === 0
                          ? "Selecione lançamentos para agir em massa"
                          : `${selectedTx.length} selecionado${selectedTx.length === 1 ? "" : "s"} · ${fmt(selectedTx.reduce((sum, tx) => sum + (tx.type === "receita" ? tx.amountCents : -tx.amountCents), 0))} líquido`}
                      </p>
                      <span className="ml-auto flex flex-wrap gap-1.5">
                        <button type="button"
                          onClick={() => setSelectedIds(visibleTx.map((tx) => tx.id))}
                          className="min-h-11 rounded-full bg-[var(--surface)] px-3 py-2 text-xs font-extrabold">
                          Selecionar visíveis
                        </button>
                        {selectedIds.length > 0 && (
                          <button type="button" onClick={() => { setSelectedIds([]); setBulkConfirmDelete(false); }}
                            className="min-h-11 rounded-full bg-[var(--surface)] px-3 py-2 text-xs font-extrabold">
                            Limpar seleção
                          </button>
                        )}
                      </span>
                    </div>
                    {selectedTx.length > 0 && (
                      <>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button type="button" disabled={bulkBusy}
                            onClick={() => void runBulk("pago")}
                            className="min-h-11 rounded-full bg-[var(--income)] px-4 py-2 text-xs font-extrabold text-[var(--on-income)] disabled:opacity-50">
                            Marcar baixados
                          </button>
                          <button type="button" disabled={bulkBusy}
                            onClick={() => void runBulk("pendente")}
                            className="min-h-11 rounded-full bg-[var(--amber)] px-4 py-2 text-xs font-extrabold text-[var(--on-amber)] disabled:opacity-50">
                            Voltar a pendente
                          </button>
                          {bulkCategories.length > 0 ? (
                            <>
                              <Dropdown ariaLabel="Nova categoria dos selecionados"
                                value={bulkCategoryId}
                                onChange={(v) => setBulkCategoryId(Number(v))}
                                wrapperClassName="flex-1 min-[480px]:flex-none"
                                className="min-h-11 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-bold text-[var(--text)] outline-none"
                                options={[{ value: "0", label: "Nova categoria…" },
                                  ...bulkCategories.map((c) => ({ value: String(c.id), label: c.name }))]} />
                              <button type="button" disabled={bulkBusy || bulkCategoryId === 0}
                                onClick={() => void runBulk("categoria")}
                                className="min-h-11 rounded-full border border-[var(--brand)] px-4 py-2 text-xs font-extrabold text-[var(--brand)] disabled:opacity-50">
                                Trocar categoria
                              </button>
                            </>
                          ) : (
                            <span className="text-xs font-semibold text-[var(--dim)]">
                              Para trocar categoria, selecione só receitas ou só despesas.
                            </span>
                          )}
                          {!bulkConfirmDelete ? (
                            <button type="button" disabled={bulkBusy}
                              onClick={() => setBulkConfirmDelete(true)}
                              className="min-h-11 rounded-full border border-[var(--expense)] px-4 py-2 text-xs font-extrabold text-[var(--expense)] disabled:opacity-50">
                              Excluir selecionados
                            </button>
                          ) : (
                            <span className="inline-flex flex-wrap items-center gap-2 rounded-full bg-[var(--surface)] px-3 py-1.5">
                              <span className="text-xs font-extrabold text-[var(--expense)]">
                                Excluir {selectedTx.length} sem volta?
                              </span>
                              <button type="button" disabled={bulkBusy}
                                onClick={() => void runBulk("excluir")}
                                className="min-h-11 rounded-full bg-[var(--expense)] px-3 py-2 text-xs font-extrabold text-[var(--on-expense)] disabled:opacity-50">
                                {bulkBusy ? "Excluindo…" : "Excluir"}
                              </button>
                              <button type="button" disabled={bulkBusy}
                                onClick={() => setBulkConfirmDelete(false)}
                                className="min-h-11 rounded-full px-3 py-2 text-xs font-extrabold">
                                Cancelar
                              </button>
                            </span>
                          )}
                        </div>
                        {bulkBusy && (
                          <p role="status" className="mt-2 text-xs font-bold text-[var(--dim)]">
                            Aplicando nos selecionados…
                          </p>
                        )}
                      </>
                    )}
                  </div>
                )}

                {data.transactions.length === 0 ? (
                  <EmptyMonth month={month} totalCount={data.totalCount} onAdd={openAdd} readOnly={readOnly} />
                ) : filteredTx.length === 0 ? (
                  <p className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] p-6 text-center text-sm text-[var(--dim)]">
                    Nenhum lançamento combina com esses filtros.
                  </p>
                ) : (
                  <>
                    {/* Área rolável contida: o histórico rola aqui dentro,
                        sem empurrar o resto da página para baixo. */}
                    <div ref={historyScrollRef} tabIndex={0}
                      aria-label={`Histórico de lançamentos, mostrando ${visibleTx.length} de ${filteredTx.length}`}
                      className="history-scroll mt-4 max-h-[30rem] overflow-y-auto overscroll-contain pr-1 sm:max-h-[34rem] lg:max-h-[37rem]">
                      <div className="space-y-4 pb-1">
                        {grouped.map((group) => (
                          <div key={group.key}>
                            <p className="sticky top-0 z-10 flex flex-wrap items-baseline gap-x-2 bg-[var(--surface)] py-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--dim)]">
                              <span className="num">{groupMode === "data" ? dateLabel(group.key) : group.key}</span>
                              <span className="num normal-case tracking-normal">
                                {group.items.length} lançamento{group.items.length === 1 ? "" : "s"}
                                {group.incomeCents > 0 && <> · entrou {fmt(group.incomeCents)}</>}
                                {group.expenseCents > 0 && <> · saiu {fmt(group.expenseCents)}</>}
                              </span>
                            </p>
                            <TxList flat items={group.items} showDate={groupMode !== "data"}
                              onEdit={openEdit} onDelete={openDelete} onToggle={toggleTx}
                              selectedIds={readOnly ? undefined : selectedIds}
                              onSelect={readOnly ? undefined : toggleSelected} />
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
                      <p className="num text-xs font-semibold text-[var(--dim)]" aria-live="polite">
                        Mostrando {historyStart + 1}–{historyStart + visibleTx.length} de {filteredTx.length}
                        {hasFilters ? " filtrados" : " no mês"} · até {HISTORY_MAX} por vez
                        {historyPageCount > 1 && ` · página ${safeHistoryPage + 1} de ${historyPageCount}`}
                      </p>
                      <div className="ml-auto flex flex-wrap items-center gap-2">
                        {historyVisible > HISTORY_STEP && (
                          <button type="button"
                            onClick={() => { setHistoryVisible(HISTORY_STEP); scrollHistoryTop(); }}
                            className="min-h-11 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold text-[var(--dim)] hover:border-[var(--brand)] hover:text-[var(--text)]">
                            Recolher
                          </button>
                        )}
                        {visibleTx.length < historyPageItems.length && (
                          <button type="button"
                            onClick={() => setHistoryVisible((v) => Math.min(HISTORY_MAX, v + HISTORY_STEP))}
                            className="min-h-11 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-extrabold text-[var(--on-accent)]">
                            Mostrar mais {Math.min(HISTORY_STEP, historyPageItems.length - visibleTx.length)}
                          </button>
                        )}
                        {historyPageCount > 1 && (
                          <>
                            <button type="button" disabled={safeHistoryPage === 0}
                              onClick={() => goHistoryPage(safeHistoryPage - 1)}
                              aria-label="Página anterior do histórico"
                              className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold disabled:opacity-40">
                              <ChevronLeft size={14} /> Anterior
                            </button>
                            <button type="button" disabled={safeHistoryPage >= historyPageCount - 1}
                              onClick={() => goHistoryPage(safeHistoryPage + 1)}
                              aria-label="Próxima página do histórico"
                              className="inline-flex min-h-11 max-w-full items-center gap-1 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold disabled:opacity-40">
                              Próximos {HISTORY_MAX} <ChevronRight size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </section>

              <aside className="min-w-0 space-y-6 lg:col-span-5">
                <UpcomingPanel data={data} onEdit={openEdit} onToggle={toggleTx} />
                <BudgetPanel data={data} onChanged={invalidate} showNotice={showNotice} />
              </aside>
            </div>
            )}

          </>
        )}
        </div>
        <LegalFooter className="mt-10" />
      </main>

      {/* Navegação inferior do celular: seções principais e botão
          central de lançar; no desktop valem as abas do topo. */}
      {!isAdminView && (
      <nav aria-label="Navegação principal"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/95 pb-safe backdrop-blur sm:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5 items-end px-2 pb-1.5 pt-1">
          {([
            ["painel", Wallet, "Painel"],
            ["lancamentos", Receipt, "Lançamentos"],
          ] as const).map(([v, Icon, label]) => (
            <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
              className={`flex min-h-12 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-2xl px-0.5 py-1 text-[10px] font-extrabold ${view === v ? "text-[var(--text)]" : "text-[var(--dim)]"}`}>
              <Icon size={20} aria-hidden /> {label}
            </button>
          ))}
          <div className="flex justify-center">
            <button type="button" onClick={openAdd} aria-label="Novo lançamento"
              className="-mt-7 grid h-14 w-14 place-items-center rounded-full bg-gradient-to-b from-[#f6c453] to-[#e8a317] text-[#231600] shadow-[0_12px_26px_-8px_rgb(232_163_23/0.65)] ring-4 ring-[var(--bg)]">
              <Plus size={26} strokeWidth={2.75} aria-hidden />
            </button>
          </div>
          <button type="button" onClick={() => setView("caixinhas")} aria-pressed={view === "caixinhas"}
            onTouchStart={() => preloadLazy.caixinhas()}
            className={`flex min-h-12 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-2xl px-0.5 py-1 text-[10px] font-extrabold ${view === "caixinhas" ? "text-[var(--text)]" : "text-[var(--dim)]"}`}>
            <PiggyBank size={20} aria-hidden /> Caixinhas
          </button>
          <button type="button" onClick={() => setActionsOpen(true)} aria-haspopup="dialog"
            aria-pressed={view === "resumo" || view === "ano" || view === "admin"}
            className={`flex min-h-12 flex-col items-center justify-center gap-0.5 whitespace-nowrap rounded-2xl px-0.5 py-1 text-[10px] font-extrabold ${view === "resumo" || view === "ano" || view === "admin" ? "text-[var(--text)]" : "text-[var(--dim)]"}`}>
            <LayoutGrid size={20} aria-hidden /> Mais
          </button>
        </div>
      </nav>
      )}

      {notice && (
        <p role="status" className={`fixed ${isAdminView ? "bottom-[calc(env(safe-area-inset-bottom)+1.5rem)]" : "bottom-[calc(env(safe-area-inset-bottom)+6.5rem)]"} left-1/2 z-50 w-max max-w-[92vw] -translate-x-1/2 rounded-2xl bg-[var(--text)] px-4 py-2.5 text-center text-sm font-semibold text-[var(--bg)] shadow-lg sm:bottom-6`}>
          {notice}
        </p>
      )}

      {commandOpen && (
        <CommandPalette items={commandItems} onClose={() => setCommandOpen(false)} />
      )}
      {quickActionsOpen && (
        <QuickActionsModal actions={quickActions} onClose={() => setQuickActionsOpen(false)} />
      )}
      {appearanceOpen && (
        <AppearanceModal prefs={appearance} onChange={setAppearance}
          onClose={() => setAppearanceOpen(false)} />
      )}
      {tourStep !== null && (
        <TourModal step={tourStep} onStep={goTourStep}
          onClose={() => closeTour(false)} onFinish={() => closeTour(true)} />
      )}

      {formOpen && data && (
        <TransactionForm
          month={month} categories={data.categories} editing={editing}
          initial={editing ? null : formInitial}
          suggestions={data.descriptionSuggestions}
          onClose={() => setFormOpen(false)}
          onSaved={(msg) => { setFormOpen(false); invalidate(); showNotice(msg); }}
        />
      )}
      {deleting && (
        <DeleteConfirm tx={deleting} onClose={() => setDeleting(null)}
          onDone={(msg) => { setDeleting(null); invalidate(); showNotice(msg); }} />
      )}
      {exportOpen && (
        <PlanGate feature="exportacao" label="Exportar planilha" overlay
          onOpenPlans={() => { setExportOpen(false); setPlanOpen(true); }}>
          <Suspense fallback={<LazyFallback />}>
            <ExportDialog month={month} onClose={() => setExportOpen(false)} showNotice={showNotice} />
          </Suspense>
        </PlanGate>
      )}
      {importOpen && (
        <Suspense fallback={<LazyFallback />}>
          <ImportDialog onClose={() => setImportOpen(false)}
            onImported={(msg) => { setImportOpen(false); invalidate(); showNotice(msg); }} />
        </Suspense>
      )}
      {statementOpen && data && (
        <Suspense fallback={<LazyFallback />}>
          <StatementImportDialog categories={data.categories}
            onClose={() => setStatementOpen(false)}
            onImported={(msg) => { setStatementOpen(false); invalidate(); showNotice(msg); }} />
        </Suspense>
      )}
      {actionsOpen && (
        <ActionsModal
          user={user} view={view}
          onClose={() => setActionsOpen(false)}
          onNavigate={(v) => { setActionsOpen(false); setView(v); }}
          onQuick={() => { setActionsOpen(false); openQuick(); }}
          onReport={() => { setActionsOpen(false); setReportOpen(true); }}
          onImport={() => { setActionsOpen(false); openImport(); }}
          onStatement={() => { setActionsOpen(false); openStatement(); }}
          onBulkDelete={() => { setActionsOpen(false); openBulkDelete(); }}
          onExport={() => { setActionsOpen(false); openExport(); }}
          onAdmin={() => { setActionsOpen(false); setView(view === "admin" ? "painel" : "admin"); }}
          onTickets={() => { setActionsOpen(false); setTicketsOpen(true); }}
          onPlan={() => { setActionsOpen(false); setPlanOpen(true); }}
          onProfile={() => { setActionsOpen(false); setProfileOpen(true); }}
          onNews={() => { setActionsOpen(false); setNewsInitialId(null); setNewsOpen(true); }}
          onAchievements={() => { setActionsOpen(false); setAchievementsOpen(true); }}
          onAccount={() => { setActionsOpen(false); setAccountOpen(true); }}
          onLogout={() => { setActionsOpen(false); logout(); }}
          onFeature={(f) => { setActionsOpen(false); if (!user) { requireLogin(); return; } setFeatureOpen(f); }}
          onCommand={() => { setActionsOpen(false); setCommandOpen(true); }}
          onQuickActions={() => { setActionsOpen(false); setQuickActionsOpen(true); }}
          onTour={() => { setActionsOpen(false); startTour(); }}
          onAppearance={() => { setActionsOpen(false); setAppearanceOpen(true); }}
          onFocus={() => { setActionsOpen(false); saveFocusMode(!focusMode); }}
          focusMode={focusMode}
          onCustomize={() => { setActionsOpen(false); saveFocusMode(false); setCustomizing(true); if (view !== "painel" && view !== "resumo") goView("painel"); }}
        />
      )}
      {quickOpen && data && (
        <Suspense fallback={<LazyFallback />}>
          <QuickEntryDialog
            categories={data.categories} suggestions={data.descriptionSuggestions}
            onClose={() => setQuickOpen(false)}
            onReview={(parsed) => {
              setQuickOpen(false);
              setEditing(null);
              setFormInitial(parsed);
              setFormOpen(true);
            }}
          />
        </Suspense>
      )}
      {reportOpen && (
        <Suspense fallback={<LazyFallback />}>
          <ReportDialog month={month} publicUserId={publicUserId}
            onClose={() => setReportOpen(false)} />
        </Suspense>
      )}
      {ticketsOpen && user && (
        <TicketsModal initialTicketId={ticketsInitialId}
          onClose={() => { setTicketsOpen(false); setTicketsInitialId(null); }}
          showNotice={showNotice} />
      )}
      {newsOpen && user && (
        <NewsModal initialId={newsInitialId}
          onClose={() => { setNewsOpen(false); setNewsInitialId(null); }} />
      )}
      {achievementsOpen && user && (
        <AchievementsGoalsModal onClose={() => setAchievementsOpen(false)}
          showNotice={showNotice} />
      )}
      {planOpen && user && (
        <Suspense fallback={<LazyFallback />}>
          <PlansDialog token={token} onClose={() => setPlanOpen(false)} showNotice={showNotice} />
        </Suspense>
      )}
      {featureOpen && user && (
        <Suspense fallback={<LazyFallback />}>
          {featureOpen === "split" && <SplitDialog token={token} categories={data?.categories} onClose={() => setFeatureOpen(null)} showNotice={showNotice} onOpenPlans={() => { setFeatureOpen(null); setPlanOpen(true); }} />}
          {featureOpen === "subscriptions" && <SubscriptionsDialog token={token} onClose={() => setFeatureOpen(null)} showNotice={showNotice} onOpenPlans={() => { setFeatureOpen(null); setPlanOpen(true); }} />}
          {featureOpen === "simulator" && <SimulatorDialog token={token} onClose={() => setFeatureOpen(null)} showNotice={showNotice} onOpenPlans={() => { setFeatureOpen(null); setPlanOpen(true); }} />}
          {featureOpen === "trips" && <TripsDialog token={token} onClose={() => setFeatureOpen(null)} showNotice={showNotice} onOpenPlans={() => { setFeatureOpen(null); setPlanOpen(true); }} />}
          {featureOpen === "insights" && <InsightsDialog token={token} onClose={() => setFeatureOpen(null)} showNotice={showNotice} onOpenPlans={() => { setFeatureOpen(null); setPlanOpen(true); }} />}
          {featureOpen === "central" && <Phase3Dialog token={token} initialSection={centralSection} onClose={() => { setFeatureOpen(null); setCentralSection(undefined); }} showNotice={showNotice} onOpenPlans={() => { setFeatureOpen(null); setCentralSection(undefined); setPlanOpen(true); }} onOpenSimulator={() => { setCentralSection(undefined); setFeatureOpen("simulator"); }} onNavigate={(v) => { setFeatureOpen(null); setCentralSection(undefined); setView(v); }} />}
          {featureOpen === "organizacao" && <Phase4Dialog token={token} onClose={() => setFeatureOpen(null)} showNotice={showNotice} onOpenPlans={() => { setFeatureOpen(null); setPlanOpen(true); }} onOpenAccount={() => { setFeatureOpen(null); setAccountOpen(true); }} onOpenTickets={() => { setFeatureOpen(null); setTicketsOpen(true); }} />}
          {featureOpen === "expansao" && <ExpansionDialog token={token} onClose={() => setFeatureOpen(null)} showNotice={showNotice} onOpenPlans={() => { setFeatureOpen(null); setPlanOpen(true); }} />}
          {featureOpen === "genericImport" && <GenericImportDialog token={token} categories={data?.categories} onClose={() => setFeatureOpen(null)} showNotice={showNotice} onImported={() => invalidate()} onOpenPlans={() => { setFeatureOpen(null); setPlanOpen(true); }} />}
        </Suspense>
      )}
      {profileOpen && user && (
        <ProfileModal onClose={() => setProfileOpen(false)} showNotice={showNotice}
          onEditAccount={() => { setProfileOpen(false); setAccountOpen(true); }} />
      )}
      {accountOpen && user && (
        <AccountSettingsModal onClose={() => setAccountOpen(false)} showNotice={showNotice} />
      )}
      {bulkDeleteOpen && data && (
        <Suspense fallback={<LazyFallback />}>
          <BulkDeleteDialog categories={data.categories} onClose={() => setBulkDeleteOpen(false)}
            onDone={(msg) => { setBulkDeleteOpen(false); invalidate(); showNotice(msg); }} />
        </Suspense>
      )}
    </div>
  );
}


function PrivacyEyeButton() {
  const { hidden, toggle } = usePrivacy();
  return (
    <button type="button" onClick={toggle} aria-pressed={hidden}
      aria-label={hidden ? "Mostrar valores" : "Esconder valores"}
      title={hidden ? "Mostrar valores" : "Esconder valores"}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--brand)]">
      {hidden ? <EyeOff size={17} /> : <Eye size={17} />}
    </button>
  );
}

/* Cartão da central no Resumo: prévia da semana, previsão em 30 dias
   e alertas; a central completa abre em diálogo preguiçoso. */
function Phase3SummaryCard({ onOpen }: { onOpen: () => void }) {
  const { token, user } = useAuth();
  const overview = useQuery({
    queryKey: ["phase3-overview"],
    queryFn: () => api.phase3Overview({ token }),
    enabled: Boolean(user),
    retry: false,
  });
  const data = overview.data;
  const forecast30 = data?.forecasts.find((f) => f.days === 30);
  return (
    <section aria-label="Central financeira" className="hero-panel min-w-0 rounded-3xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="eyebrow text-white/70">Central financeira</p>
          <h2 className="mt-1 text-xl font-black tracking-tight">
            Sua semana, sua previsão e seus alertas
          </h2>
          <p className="mt-1 max-w-2xl text-sm font-semibold text-white/85">
            Resumo automático, saldo em 30/60/90 dias, comparador de meses,
            mapa do dinheiro, orçamento inteligente, metas com marcos e
            radar de assinaturas.
          </p>
        </div>
        <button type="button" onClick={onOpen}
          className="inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-1.5 rounded-full bg-white px-5 py-2.5 text-sm font-black text-[var(--brand)] sm:w-auto">
          <Gauge size={16} /> Abrir central
        </button>
      </div>
      {!user ? (
        <p className="mt-4 text-sm font-semibold text-white/85">
          Entre na sua conta para ver a central com os seus dados.
        </p>
      ) : overview.isPending ? (
        <p className="mt-4 text-sm font-semibold text-white/85">Montando o resumo…</p>
      ) : overview.isError ? (
        <p className="mt-4 text-sm font-semibold text-white/85">
          Não foi possível montar a prévia agora. Toque em Abrir central para tentar de novo.
        </p>
      ) : data && (
        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          <div className="rounded-2xl bg-white/12 p-3.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-white/70">Últimos 7 dias</p>
            <p className="num mt-1 text-lg font-black">{fmt(data.weekly.netCents)}</p>
            <p className="text-xs font-semibold text-white/80">
              entrou {fmt(data.weekly.incomeCents)} · saiu {fmt(data.weekly.expenseCents)}
            </p>
          </div>
          <div className="rounded-2xl bg-white/12 p-3.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-white/70">Saldo em 30 dias</p>
            <p className="num mt-1 text-lg font-black">
              {forecast30 ? fmt(forecast30.withRhythmBalanceCents) : "—"}
            </p>
            <p className="text-xs font-semibold text-white/80">mantendo seu ritmo atual</p>
          </div>
          <div className="rounded-2xl bg-white/12 p-3.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-white/70">Alertas proativos</p>
            <p className="num mt-1 text-lg font-black">{data.alerts.length}</p>
            <p className="text-xs font-semibold text-white/80">
              {data.alerts[0]?.title ?? "nenhum alerta ativo agora"}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

/* Alertas ativos do servidor (orçamento, vencimento de RDB, contas a
   pagar, fatura fechando), dispensáveis um a um — a dispensa fica
   registrada na conta (schema v36; visitante, só no aparelho) e vale
   para aquele alerta específico, sem vazar entre contas. */
function AlertsStrip({ data, onAction, dismissed, onDismiss }: {
  data: Dashboard; onAction?: (kind: string) => void;
  dismissed: string[]; onDismiss: (id: string) => void;
}) {
  const visible = data.alerts.filter((a) => !dismissed.includes(a.id));
  if (visible.length === 0) return null;
  const dismiss = onDismiss;
  const styles = {
    danger: "border-[var(--expense)] text-[var(--expense)]",
    warn: "border-[var(--amber)] text-[var(--warn)]",
    info: "border-[var(--border)] text-[var(--dim)]",
  } as const;
  return (
    <section aria-label="Alertas" className="mt-4 space-y-2">
      {visible.map((a) => (
        <div key={a.id} role="alert"
          className={`flex flex-wrap items-start gap-2.5 rounded-2xl border bg-[var(--surface)] px-3.5 py-2.5 ${styles[a.severity]}`}>
          <Bell size={16} className="mt-0.5 shrink-0" />
          <p className="min-w-[9rem] flex-1 text-sm">
            <span className="font-extrabold text-[var(--text)]">{a.title}</span>
            <span className="block text-xs font-semibold">
              {a.detail}
              {a.amountCents !== undefined && (
                <> <span className="num font-extrabold">{fmt(a.amountCents)}</span></>
              )}
            </span>
          </p>
          {a.action && onAction && (
            <button type="button" onClick={() => onAction(a.kind)}
              className="mt-0.5 min-h-11 shrink-0 cursor-pointer rounded-full bg-[var(--surface-alt)] px-3.5 py-2 text-xs font-extrabold text-[var(--text)] sm:min-h-10 hover:border hover:border-[var(--brand)] focus-visible:outline-2 focus-visible:outline-[var(--brand)]">
              {a.action}
            </button>
          )}
          <button type="button" onClick={() => dismiss(a.id)}
            aria-label={`Dispensar alerta: ${a.title}`}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-alt)] sm:h-9 sm:w-9">
            <X size={15} />
          </button>
        </div>
      ))}
    </section>
  );
}

/* Resumo do mês: entrou/saiu, maior despesa, categoria que mais
   cresceu vs. mês anterior e total investido no mês. */
function MonthSummaryCard({ data, month }: { data: Dashboard; month: string }) {
  const s = data.monthSummary;
  const row = "flex items-baseline justify-between gap-2 py-1.5";
  return (
    <section aria-label="Resumo do mês" className="card min-w-0 p-4 sm:p-5">
      <h2 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
        <Sparkles size={17} className="text-[var(--brand)]" /> Resumo de {monthLabel(month).toLowerCase()}
      </h2>
      <dl className="mt-2 divide-y divide-[var(--border)] text-sm">
        <div className={row}>
          <dt className="font-semibold text-[var(--dim)]">Entrou / saiu</dt>
          <dd className="num min-w-0 break-words text-right font-bold">
            <span className="text-[var(--income)]">{fmt(s.receitas)}</span>
            {" · "}
            <span className="text-[var(--expense)]">{fmt(s.despesas)}</span>
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-[var(--dim)]">Maior despesa</dt>
          <dd className="min-w-0 text-right">
            {s.biggestExpense ? (
              <>
                <span className="num font-bold">{fmt(s.biggestExpense.amountCents)}</span>
                <span className="block truncate text-xs font-semibold text-[var(--dim)]">
                  {s.biggestExpense.description} · {s.biggestExpense.categoryName}
                </span>
              </>
            ) : <span className="font-semibold text-[var(--dim)]">nenhuma</span>}
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-[var(--dim)]">Categoria que mais cresceu</dt>
          <dd className="min-w-0 text-right">
            {s.topGrowthCategory ? (
              <>
                <span className="font-bold">{s.topGrowthCategory.name}</span>
                <span className="num block text-xs font-semibold text-[var(--expense)]">
                  +{fmt(s.topGrowthCategory.deltaCents)}
                  {s.topGrowthCategory.deltaPct !== null
                    ? ` (+${s.topGrowthCategory.deltaPct}%)` : " (nova no mês)"}
                </span>
              </>
            ) : <span className="font-semibold text-[var(--dim)]">nenhuma cresceu</span>}
          </dd>
        </div>
        <div className={row}>
          <dt className="font-semibold text-[var(--dim)]">Investido no mês</dt>
          <dd className="text-right">
            <span className={`num font-bold ${s.investedCents < 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
              {fmt(s.investedCents)}
            </span>
            <span className="block text-xs font-semibold text-[var(--dim)]">
              aportes {fmt(s.aporteCents)}
              {s.resgateCents > 0 ? ` · resgates ${fmt(s.resgateCents)}` : ""}
            </span>
          </dd>
        </div>
      </dl>
    </section>
  );
}

/* Patrimônio contado UMA vez: o total é o saldo acumulado do painel,
   que já inclui o dinheiro investido. As caixinhas mostram onde parte
   desse saldo está guardada (composição), sem somar de novo — saldo
   R$ 11.950,81 com caixinhas de R$ 11.950,81 é o mesmo dinheiro. */
function PatrimonyCard({ data }: { data: Dashboard }) {
  const p = data.patrimony;
  const max = Math.max(1, ...p.evolution.map((e) => Math.abs(e.totalCents)));
  const investedPct = p.totalCents > 0
    ? Math.min(100, Math.max(0, Math.round((p.caixinhasCents / p.totalCents) * 100))) : 0;
  return (
    <section aria-label="Patrimônio total" className="card min-w-0 p-4 sm:p-5">
      <h2 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
        <Landmark size={17} className="text-[var(--brand)]" /> Patrimônio total
      </h2>
      <p className={`num mt-3 break-words text-[clamp(1.6rem,9vw,2.25rem)] font-semibold leading-none tracking-tight ${p.totalCents < 0 ? "text-[var(--expense)]" : ""}`}>
        {fmt(p.totalCents)}
      </p>
      <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
        saldo acumulado do painel, contado uma vez só — o investido já
        está dentro dele.
      </p>
      <div className="mt-3" role="img"
        aria-label={`Composição: ${fmt(p.caixinhasCents)} guardados em caixinhas e ${fmt(p.availableCents)} fora delas`}>
        <div className="flex h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]">
          <span className="bar-fill h-full bg-gradient-to-r from-[var(--income)] to-[#2dd4bf]" style={{ width: `${investedPct}%` }} />
          <span className="bar-fill h-full bg-[var(--brand)] opacity-35" style={{ width: `${100 - investedPct}%` }} />
        </div>
        <dl className="mt-2 space-y-1 text-xs font-semibold">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[var(--dim)]">Guardado nas caixinhas</dt>
            <dd className="num font-bold">{fmt(p.caixinhasCents)}{p.totalCents > 0 ? ` (${investedPct}%)` : ""}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[var(--dim)]">Fora das caixinhas</dt>
            <dd className="num font-bold">{fmt(p.availableCents)}</dd>
          </div>
        </dl>
      </div>
      <div className="mt-4 grid grid-cols-6 items-end gap-1 sm:gap-1.5" role="img"
        aria-label="Evolução do patrimônio nos últimos 6 meses">
        {p.evolution.map((e, i) => {
          const [, m = 1] = e.month.split("-").map(Number);
          const h = Math.max(3, (Math.abs(e.totalCents) / max) * 64);
          return (
            <div key={e.month} className="flex flex-col items-center gap-1"
              title={`${monthLabel(e.month)}: ${fmt(e.totalCents)}`}>
              <span className="chart-track flex h-16 items-end">
                <span className={`chart-bar w-3 sm:w-4 ${e.totalCents < 0
                  ? "bg-[var(--expense)]"
                  : i === p.evolution.length - 1
                    ? "bg-gradient-to-b from-[#f6c453] to-[#d9930d]"
                    : "bg-[var(--brand)] opacity-30"}`}
                  style={{ height: `${h}px` }} />
              </span>
              <span className="text-[10px] font-extrabold capitalize text-[var(--dim)]">
                {(MESES_CURTOS[m - 1] ?? "").slice(0, 1)}
              </span>
              <span className="num whitespace-nowrap text-center text-[10px] font-semibold text-[var(--dim)]">{fmtShort(e.totalCents)}</span>
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] text-[var(--dim)]">
        Saldo acumulado do painel no fim de cada mês, sem duplicar as caixinhas.
      </p>
    </section>
  );
}

/* Calendário financeiro do mês: grade com entrou (verde-azulado),
   saiu (laranja), fechamento de fatura (roxo) e vencimento (âmbar).
   Clicar num dia lista os lançamentos dele abaixo da grade. */
function FinancialCalendar({ data, month, onEdit, onDelete, onToggle, onReschedule, onMonthChange, readOnly = false }: {
  data: Dashboard; month: string;
  onEdit: (tx: Tx) => void; onDelete: (tx: Tx) => void; onToggle: (tx: Tx) => void;
  onReschedule: (tx: Tx, date: string) => void | Promise<void>;
  onMonthChange: (month: string) => void;
  readOnly?: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<"mes" | "semana">("mes");
  const [anchor, setAnchor] = useState(() =>
    currentMonth() === month ? todayStr() : `${month}-01`);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [rescheduleId, setRescheduleId] = useState(0);
  const [rescheduleDate, setRescheduleDate] = useState("");
  useEffect(() => {
    if (anchor.slice(0, 7) !== month) {
      setAnchor(month === currentMonth() ? todayStr() : `${month}-01`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);
  const cal = data.calendar;
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const firstWeekday = new Date(y, m - 1, 1).getDay();
  const today = todayStr();
  const eventsByDate = useMemo(() => {
    const map = new Map<string, typeof cal.events>();
    for (const e of cal.events) {
      const arr = map.get(e.date) ?? [];
      arr.push(e);
      map.set(e.date, arr);
    }
    return map;
  }, [cal.events]);
  const maxMovement = Math.max(1, ...cal.days.map((d) => d.incomeCents + d.expenseCents));
  const selectedDay = cal.days.find((d) => d.date === selected) ?? null;
  const selectedTx = selected
    ? data.transactions.filter((t) => t.date === selected) : [];
  const selectedEvents = selected ? (eventsByDate.get(selected) ?? []) : [];
  const visibleDays = mode === "mes" ? cal.days : weekDateKeys(anchor).map((date) =>
    cal.days.find((d) => d.date === date) ?? {
      date, incomeCents: 0, expenseCents: 0,
      pendingIncomeCents: 0, pendingExpenseCents: 0, count: 0,
    });
  const moveWeek = (days: number) => {
    const next = shiftDateKey(anchor, days);
    setAnchor(next);
    setSelected(next);
    if (next.slice(0, 7) !== month) onMonthChange(next.slice(0, 7));
  };
  const pickDay = (date: string) => {
    setAnchor(date);
    setSelected(selected === date ? null : date);
    if (date.slice(0, 7) !== month) onMonthChange(date.slice(0, 7));
  };
  const dropTx = (date: string, rawId: string) => {
    const tx = data.transactions.find((t) => t.id === Number(rawId))
      ?? data.upcoming.find((t) => t.id === Number(rawId));
    setDropTarget(null);
    if (tx && !readOnly) void onReschedule(tx, date);
  };
  const tag = "block truncate rounded-md px-0.5 py-0.5 text-[9px] font-extrabold leading-tight sm:px-1 sm:text-[10px]";
  return (
    <section data-tour="calendario" aria-label={`Calendário financeiro de ${monthLabel(month)}`}
      className="card min-w-0 p-3.5 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
          <CalendarRange size={17} className="text-[var(--brand)]" />
          Calendário de {monthLabel(month).toLowerCase()}
        </h2>
        <ul className="flex w-full flex-wrap gap-x-3 gap-y-1 text-[11px] font-bold text-[var(--dim)] sm:ml-auto sm:w-auto"
          aria-label="Legenda do calendário">
          {([["var(--income)", "entrou"], ["var(--expense)", "saiu"],
             ["var(--closing)", "fechamento"], ["var(--amber)", "vencimento"]] as const).map(([color, label]) => (
            <li key={label} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
              {label}
            </li>
          ))}
        </ul>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="seg flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs font-bold" role="group" aria-label="Visão do calendário">
          {([["mes", "Mês"], ["semana", "Semana"]] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={mode === value}
              onClick={() => setMode(value)}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 py-2 ${mode === value ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
              <CalendarDays size={14} aria-hidden /> {label}
            </button>
          ))}
        </div>
        {mode === "semana" && (
          <>
            <button type="button" onClick={() => moveWeek(-7)} aria-label="Semana anterior"
              className="grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)]">
              <ChevronLeft size={17} />
            </button>
            <p className="num text-xs font-extrabold text-[var(--dim)]" aria-live="polite">
              {dateLabel(weekDateKeys(anchor)[0]!)} — {dateLabel(weekDateKeys(anchor)[6]!)}
            </p>
            <button type="button" onClick={() => moveWeek(7)} aria-label="Próxima semana"
              className="grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)]">
              <ChevronRight size={17} />
            </button>
            <button type="button"
              onClick={() => { const t = todayStr(); setAnchor(t); setSelected(t); if (t.slice(0, 7) !== month) onMonthChange(t.slice(0, 7)); }}
              className="min-h-11 rounded-full border border-[var(--brand)] px-3.5 py-2 text-xs font-extrabold text-[var(--brand)]">
              Hoje
            </button>
          </>
        )}
        {!readOnly && (
          <p className="ml-auto hidden text-[11px] font-semibold text-[var(--dim)] sm:block">
            Arraste um lançamento para outro dia para remarcar.
          </p>
        )}
      </div>
      <div className="mt-3 grid grid-cols-7 gap-0.5 sm:gap-1.5" role="grid"
        aria-label={mode === "mes" ? "Dias do mês" : "Dias da semana"}>
        {["dom", "seg", "ter", "qua", "qui", "sex", "sáb"].map((d) => (
          <p key={d} className="pb-1 text-center text-[11px] font-extrabold text-[var(--dim)]">{d}</p>
        ))}
        {mode === "mes" && Array.from({ length: firstWeekday }, (_, i) => (
          <span key={`vazio-${i}`} aria-hidden />
        ))}
        {visibleDays.map((day) => {
          const dayNum = Number(day.date.slice(8, 10));
          const events = eventsByDate.get(day.date) ?? [];
          const isToday = day.date === today;
          const isSelected = day.date === selected;
          const labelParts = [
            dateLabel(day.date),
            isToday ? "hoje" : "",
            day.incomeCents > 0 ? `entrou ${fmt(day.incomeCents)}` : "",
            day.expenseCents > 0 ? `saiu ${fmt(day.expenseCents)}` : "",
            ...events.map((e) => e.kind === "fechamento"
              ? `fecha fatura ${e.cardName}` : `vence fatura ${e.cardName}`),
          ].filter(Boolean).join(", ");
          // Mapa de calor: quanto maior o movimento do dia, mais
          // saturado o fundo — verde-azulado se entrou mais, laranja
          // se saiu mais. Etiquetas de fatura mantêm as cores próprias.
          const movement = day.incomeCents + day.expenseCents;
          const heat = movement > 0 ? Math.round(10 + (movement / maxMovement) * 34) : 0;
          const heatColor = day.incomeCents >= day.expenseCents ? "var(--income)" : "var(--expense)";
          return (
            <button key={day.date} type="button"
              onClick={() => pickDay(day.date)}
              onDragOver={!readOnly ? (e) => { e.preventDefault(); setDropTarget(day.date); } : undefined}
              onDragLeave={!readOnly ? () => setDropTarget((t) => (t === day.date ? null : t)) : undefined}
              onDrop={!readOnly ? (e) => {
                e.preventDefault();
                dropTx(day.date, e.dataTransfer.getData("application/x-meryw-tx")
                  || e.dataTransfer.getData("text/plain"));
              } : undefined}
              data-drop-target={dropTarget === day.date || undefined}
              aria-pressed={isSelected} aria-label={labelParts}
              style={isSelected ? undefined : {
                background: heat > 0
                  ? `color-mix(in srgb, ${heatColor} ${heat}%, var(--surface-alt))`
                  : "var(--surface-alt)",
              }}
              className={`calendar-drop min-h-[3.6rem] min-w-0 rounded-xl border px-0.5 py-1 text-left align-top transition-colors ${mode === "semana" ? "sm:min-h-[8rem]" : "sm:min-h-[4.6rem]"} sm:p-1.5 ${day.date.slice(0, 7) !== month ? "opacity-55" : ""} ${
                isSelected
                  ? "border-[var(--brand)] bg-[var(--brand-soft)]"
                  : "border-[var(--border)] hover:border-[var(--brand)]"
              } ${isToday ? "outline outline-2 outline-[var(--amber)]" : ""}`}>
              <span className={`num flex items-center gap-1 text-xs font-black ${isToday ? "text-[var(--amber)]" : ""}`}>
                {dayNum}
                {isToday && (
                  <>
                    <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--amber)] sm:hidden" />
                    <span className="hidden sm:inline">· hoje</span>
                  </>
                )}
              </span>
              <span className="mt-0.5 block space-y-0.5">
                {day.incomeCents > 0 && (
                  <span className={`${tag} bg-[#0e4d3f] text-[#5eead4]`}>
                    +{fmtShort(day.incomeCents)}
                  </span>
                )}
                {day.expenseCents > 0 && (
                  <span className={`${tag} bg-[#5b2a1e] text-[#fdba74]`}>
                    −{fmtShort(day.expenseCents)}
                  </span>
                )}
                {(day.pendingIncomeCents > 0 || day.pendingExpenseCents > 0) && (
                  <span className={`${tag} bg-[var(--surface)] text-[var(--dim)]`}>
                    pendente {fmtShort(day.pendingIncomeCents + day.pendingExpenseCents)}
                  </span>
                )}
                {events.map((e) => (
                  <span key={`${e.kind}-${e.cardId}`}
                    className={`${tag} ${e.kind === "fechamento"
                      ? "bg-[#3b2d6b] text-[#c4b5fd]"
                      : "bg-[#6b4e00] text-[#fcd34d]"}`}>
                    {e.kind === "fechamento" ? "Fecha" : "Vence"} {e.cardName}
                    {e.amountCents > 0 ? ` ≈ ${fmtShort(e.amountCents)}` : ""}
                  </span>
                ))}
                {mode === "semana" && data.transactions
                  .filter((tx) => tx.date === day.date).slice(0, 4).map((tx) => (
                    <span key={tx.id}
                      draggable={!readOnly || undefined}
                      onDragStart={!readOnly ? (e) => {
                        e.stopPropagation();
                        e.dataTransfer.setData("application/x-meryw-tx", String(tx.id));
                        e.dataTransfer.setData("text/plain", String(tx.id));
                        e.dataTransfer.effectAllowed = "move";
                      } : undefined}
                      title={!readOnly ? "Arraste para outro dia para remarcar" : undefined}
                      className={`${tag} bg-[var(--surface)] text-[var(--text)] ${!readOnly ? "cursor-grab active:cursor-grabbing" : ""}`}>
                      {tx.type === "receita" ? "+" : "−"} {tx.description || tx.categoryName}
                    </span>
                  ))}
              </span>
            </button>
          );
        })}
      </div>
      {selected && selectedDay && (
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <h3 className="text-sm font-black capitalize">{dateLabel(selected)}</h3>
          <p className="num mt-0.5 text-xs font-semibold text-[var(--dim)]">
            {selectedDay.incomeCents > 0 && <>entrou {fmt(selectedDay.incomeCents)} </>}
            {selectedDay.expenseCents > 0 && <>· saiu {fmt(selectedDay.expenseCents)} </>}
            {selectedEvents.map((e) => (
              <span key={`${e.kind}-${e.cardId}`}>
                · {e.kind === "fechamento" ? "fecha" : "vence"} fatura {e.cardName}
                {e.amountCents > 0 ? ` ≈ ${fmt(e.amountCents)}` : ""}
              </span>
            ))}
          </p>
          {selectedTx.length > 0 ? (
            <>
              <TxList flat items={selectedTx} onEdit={onEdit} onDelete={onDelete}
                onToggle={onToggle} draggable={!readOnly} />
              {!readOnly && (
                <form className="mt-3 flex flex-wrap items-end gap-2 rounded-2xl bg-[var(--surface-alt)] p-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const tx = selectedTx.find((t) => t.id === rescheduleId) ?? selectedTx[0];
                    if (tx && rescheduleDate) void onReschedule(tx, rescheduleDate);
                  }}>
                  <label className="min-w-[10rem] flex-1 text-xs font-extrabold text-[var(--dim)]">
                    Remarcar lançamento
                    <Dropdown ariaLabel="Lançamento para remarcar"
                      value={rescheduleId || selectedTx[0]!.id}
                      onChange={(v) => setRescheduleId(Number(v))}
                      className="mt-1 min-h-11 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold text-[var(--text)] outline-none"
                      options={selectedTx.map((tx) => ({
                        value: String(tx.id),
                        label: `${tx.description || tx.categoryName} · ${fmtSigned(tx)}`,
                      }))} />
                  </label>
                  <label className="min-w-[9rem] flex-1 text-xs font-extrabold text-[var(--dim)] sm:flex-none">
                    Nova data
                    <input type="date" required value={rescheduleDate}
                      onChange={(e) => setRescheduleDate(e.target.value)}
                      aria-label="Nova data do lançamento"
                      className="num mt-1 block min-h-11 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-bold text-[var(--text)] outline-none focus:border-[var(--brand)] sm:w-auto" />
                  </label>
                  <button type="submit"
                    className="min-h-11 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-extrabold text-[var(--on-accent)]">
                    Remarcar
                  </button>
                </form>
              )}
            </>
          ) : (
            <p className="mt-2 text-sm text-[var(--dim)]">Nenhum lançamento neste dia.</p>
          )}
        </div>
      )}
      {!selected && (
        <p className="mt-3 text-[11px] font-semibold text-[var(--dim)]">
          Toque num dia para ver os lançamentos dele. Na semana, arraste um lançamento para remarcar.
        </p>
      )}
    </section>
  );
}

/* Faturas dos cartões de crédito: vários cartões, cada um com ciclo,
   fechamento/vencimento próprios e valor aproximado a pagar da
   fatura do próximo vencimento (a fechada aguardando vencimento ou
   a atual aberta, se a anterior já venceu e é presumida paga) +
   parcelas pendentes de faturas anteriores informadas à mão.
   Cadastro/edição/exclusão só logado; visitante só vê. */
function CardsCard({ data, onChanged, showNotice }: {
  data: Dashboard; onChanged: () => void; showNotice: (m: string) => void;
}) {
  const { token, user, requireLogin } = useAuth();
  const cards = data.cardInvoices;
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CardInvoiceOut | null>(null);
  const [deleting, setDeleting] = useState<CardInvoiceOut | null>(null);
  const [paying, setPaying] = useState<CardInvoiceOut | null>(null);
  const [undoing, setUndoing] = useState<CardInvoiceOut | null>(null);

  const undoPayment = useMutation({
    mutationFn: (id: number) => api.undoCardInvoicePayment({ token, id }),
    onSuccess: (r) => {
      setUndoing(null); onChanged();
      showNotice(r.caixinhaName
        ? `Pagamento desfeito — ${fmt(r.amountCents)} voltaram para a caixinha ${r.caixinhaName} e a fatura voltou a ficar a pagar.`
        : "Pagamento desfeito — a fatura voltou a ficar a pagar.");
    },
    onError: (e) => showNotice(e instanceof Error ? e.message : "Não foi possível desfazer."),
  });

  const remove = useMutation({
    mutationFn: (id: number) => api.deleteCard({ token, id }),
    onSuccess: () => { setDeleting(null); onChanged(); showNotice("Cartão excluído."); },
    onError: (e) => showNotice(e instanceof Error ? e.message : "Não foi possível excluir."),
  });

  const openForm = (card: CardInvoiceOut | null) => {
    if (!user) { requireLogin(); return; }
    setEditing(card);
    setFormOpen(true);
  };

  return (
    <section aria-label="Faturas dos cartões" className="card min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Receipt size={17} className="text-[var(--brand)]" />
        <h2 className="text-base font-black tracking-tight">Faturas dos cartões</h2>
        <button type="button" onClick={() => openForm(null)}
          className="ml-auto inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-extrabold hover:border-[var(--brand)] sm:min-h-9">
          <Plus size={12} /> Adicionar<span className="hidden min-[420px]:inline"> cartão</span>
        </button>
      </div>

      {cards.length === 0 && (
        <p className="mt-2 text-sm text-[var(--dim)]">
          Cadastre seus cartões (Nubank, Itaú…) com dia de fechamento e
          vencimento para acompanhar cada fatura aqui, com alerta perto
          do vencimento e valor aproximado a pagar
          {user ? "." : " — é só entrar para cadastrar."}
        </p>
      )}

      {cards.map((inv) => (
        <article key={inv.id} aria-label={`Fatura ${inv.name}`}
          className="mt-3 border-t border-[var(--border)] pt-3 first:border-t-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-[6rem] truncate text-sm font-black tracking-tight">{inv.name}</h3>
            <span className="max-w-full rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--dim)]">
              {inv.matchText ? `lançamentos “${inv.matchText}”` : "demais lançamentos"}
            </span>
            {inv.closingDayNextInvoice && (
              <span className="max-w-full rounded-full bg-[var(--closing-soft)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--closing)]">
                dia do fechamento → próxima fatura
              </span>
            )}
            <span className="ml-auto flex shrink-0 gap-1">
              <button type="button" onClick={() => openForm(inv)}
                aria-label={`Editar cartão ${inv.name}`}
                className="grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] hover:border-[var(--brand)] sm:h-9 sm:w-9">
                <Pencil size={13} />
              </button>
              <button type="button"
                onClick={() => { if (!user) { requireLogin(); return; } setDeleting(inv); }}
                aria-label={`Excluir cartão ${inv.name}`}
                className="grid h-11 w-11 place-items-center rounded-full border border-[var(--border)] hover:border-[var(--expense)] sm:h-9 sm:w-9">
                <Trash2 size={13} />
              </button>
            </span>
          </div>

          <p className="eyebrow mt-2 text-[var(--warn)]">
            A pagar (aproximado)
          </p>
          <p className="num mt-1 break-words text-[clamp(1.45rem,8vw,2rem)] font-semibold leading-none tracking-tight">{fmt(inv.approxPayableCents)}</p>
          <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
            {inv.payableKey === "anterior" ? "fatura fechada"
              : inv.payableKey === "proxima" ? "próxima fatura" : "fatura atual"}{" "}
            {fmt(inv.payableRemainingCents)}
            {inv.pendingPreviousCents > 0
              ? ` + parcelas anteriores ${fmt(inv.pendingPreviousCents)}` : ""}
            {inv.payablePaidCents > 0
              ? ` · já pago ${fmt(inv.payablePaidCents)} de ${fmt(inv.payableTotalCents)}` : ""}
            {` · ${inv.payableCount} compra${inv.payableCount === 1 ? "" : "s"} no crédito`}
          </p>
          {inv.lastPayment && (
            <p className="mt-1 text-xs font-semibold text-[var(--income)]">
              Último pagamento: {fmt(inv.lastPayment.amountCents)} em{" "}
              {dateKeyLabel(inv.lastPayment.paidDate)}
              {inv.lastPayment.sourceMethod
                ? ` · ${inv.lastPayment.sourceMethod}${inv.lastPayment.sourceLabel ? ` · ${inv.lastPayment.sourceLabel}` : ""}`
                : ""}
              {inv.lastPayment.caixinhaName
                ? ` · ${fmt(inv.lastPayment.caixinhaCents ?? inv.lastPayment.amountCents)} saiu da caixinha ${inv.lastPayment.caixinhaName}` : ""}
              {user && (
                <button type="button" onClick={() => setUndoing(inv)}
                  className="ml-2 inline-flex min-h-11 items-center px-1 font-extrabold underline underline-offset-2">
                  Desfazer
                </button>
              )}
            </p>
          )}
          <dl className="mt-3 space-y-1.5 border-t border-[var(--border)] pt-3 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="font-semibold text-[var(--dim)]">Vence</dt>
              <dd className="num text-right font-bold">
                {dateKeyLabel(inv.payableDueDate)}
                <span className={`block text-[11px] font-extrabold ${inv.nearDue ? "text-[var(--warn)]" : "text-[var(--dim)]"}`}>
                  {dueLabel(inv.payableDueDate)}
                </span>
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="font-semibold text-[var(--dim)]">Fatura atual</dt>
              <dd className="num text-right font-bold">
                {fmt(inv.cycleRemainingCents)}
                {inv.cyclePaidCents > 0 && (
                  <span className="block text-[11px] font-semibold text-[var(--income)]">
                    já pago {fmt(inv.cyclePaidCents)} de {fmt(inv.cycleTotalCents)}
                  </span>
                )}
                <span className="block text-[11px] font-semibold text-[var(--dim)]">
                  fecha {dateKeyLabel(inv.closingDate)}
                  {inv.daysToClose === 0 ? " (hoje)" : ` (em ${inv.daysToClose} ${inv.daysToClose === 1 ? "dia" : "dias"})`}
                  {` · vence ${dateKeyLabel(inv.dueDate)}`}
                </span>
              </dd>
            </div>
            {inv.limitCents !== null && (
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt className="font-semibold text-[var(--dim)]">Limite usado</dt>
                  <dd className="num font-bold">{inv.usagePct ?? 0}% de {fmt(inv.limitCents)}</dd>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--surface-alt)]"
                  role="img" aria-label={`Limite do cartão ${inv.name}: ${inv.usagePct ?? 0}% usado`}>
                  <div className="bar-fill h-full rounded-full"
                    style={{
                      width: `${Math.min(100, inv.usagePct ?? 0)}%`,
                      background: (inv.usagePct ?? 0) >= 90
                        ? "var(--expense)"
                        : (inv.usagePct ?? 0) >= 70 ? "var(--amber)" : "var(--income)",
                    }} />
                </div>
              </div>
            )}
          </dl>
          {user && inv.approxPayableCents > 0 && (
            <button type="button" onClick={() => setPaying(inv)}
              className="mt-3 w-full rounded-full bg-[var(--accent)] py-2.5 text-sm font-extrabold text-[var(--on-accent)]">
              Pagar fatura · {fmt(inv.approxPayableCents)}
            </button>
          )}
          {inv.nearClosing && inv.cycleRemainingCents > 0 && (
            <p className="mt-3 rounded-xl bg-[var(--closing-soft)] px-3 py-2 text-xs font-extrabold text-[var(--closing)]">
              A fatura {inv.name} está perto de fechar — {inv.closingDayNextInvoice ? "compras no dia do fechamento já vão para a próxima" : "compras de agora já caem nela"}
              {inv.daysToClose > 0
                ? ` (fecha em ${inv.daysToClose} ${inv.daysToClose === 1 ? "dia" : "dias"})` : ""}.
            </p>
          )}
        </article>
      ))}

      {undoing?.lastPayment && (
        <Modal title={`Desfazer pagamento da fatura ${undoing.name}?`}
          onClose={() => setUndoing(null)}>
          <p className="text-sm text-[var(--dim)]">
            O pagamento de {fmt(undoing.lastPayment.amountCents)} de{" "}
            {dateKeyLabel(undoing.lastPayment.paidDate)} é apagado e a
            fatura volta a ficar a pagar
            {undoing.lastPayment.caixinhaName
              ? `, com o valor devolvido à caixinha ${undoing.lastPayment.caixinhaName}`
              : ""}.
            As compras que ele baixou voltam a ficar pendentes.
          </p>
          <div className="mt-4 flex gap-2">
            <button type="button" disabled={undoPayment.isPending}
              onClick={() => undoing.lastPayment && undoPayment.mutate(undoing.lastPayment.id)}
              className="flex-1 rounded-full bg-[var(--expense)] py-2.5 text-sm font-extrabold text-[var(--on-expense)] disabled:opacity-60">
              {undoPayment.isPending ? "Desfazendo…" : "Desfazer pagamento"}
            </button>
            <button type="button" onClick={() => setUndoing(null)}
              className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold">
              Cancelar
            </button>
          </div>
        </Modal>
      )}
      {paying && (
        <PayInvoiceModal inv={paying} onClose={() => setPaying(null)}
          onPaid={(msg) => { setPaying(null); onChanged(); showNotice(msg); }} />
      )}
      {formOpen && (
        <CardFormModal editing={editing} onClose={() => setFormOpen(false)}
          onSaved={(msg) => { setFormOpen(false); onChanged(); showNotice(msg); }} />
      )}
      {deleting && (
        <Modal title={`Excluir cartão ${deleting.name}?`} onClose={() => setDeleting(null)}>
          <p className="text-sm text-[var(--dim)]">
            A fatura deste cartão sai do painel. Os lançamentos no crédito
            continuam no histórico normalmente.
          </p>
          <div className="mt-4 flex gap-2">
            <button type="button" disabled={remove.isPending}
              onClick={() => remove.mutate(deleting.id)}
              className="flex-1 rounded-full bg-[var(--expense)] py-2.5 text-sm font-extrabold text-[var(--on-expense)] disabled:opacity-60">
              {remove.isPending ? "Excluindo…" : "Excluir cartão"}
            </button>
            <button type="button" onClick={() => setDeleting(null)}
              className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold">
              Cancelar
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

/* Pagar fatura: confirma valor, data e conta de origem. Não cria
   lançamento novo (as compras já são despesa desde a compra); o
   pagamento zera o ciclo e a fatura do mês seguinte assume. Valor
   menor que o restante é pagamento parcial. */
function PayInvoiceModal({ inv, onClose, onPaid }: {
  inv: CardInvoiceOut; onClose: () => void; onPaid: (msg: string) => void;
}) {
  const { token } = useAuth();
  const [amount, setAmount] = useState(centsToInput(inv.approxPayableCents));
  const [paidDate, setPaidDate] = useState(todayStr());
  const [sourceMethod, setSourceMethod] = useState<PaymentMethod | "">("Pix");
  const [sourceLabel, setSourceLabel] = useState("");
  // Pergunta obrigatória, sem pré-marcação: "unanswered" até responder.
  const [caixinhaAnswer, setCaixinhaAnswer] = useState<"unanswered" | "nao" | number>("unanswered");
  const [caixinhaPartial, setCaixinhaPartial] = useState("");
  const caixinhaId = typeof caixinhaAnswer === "number" ? caixinhaAnswer : null;
  const [error, setError] = useState("");
  const caixinhasQuery = useQuery({
    queryKey: ["caixinhas", token ? "auth" : "publico"],
    queryFn: () => api.listCaixinhas({ token }),
    enabled: !!token,
  });
  const caixinhaOptions = caixinhasQuery.data?.caixinhas ?? [];

  const pay = useMutation({
    mutationFn: () => api.payCardInvoice({
      token, cardId: inv.id,
      amountCents: parseAmountToCents(amount) ?? 0,
      paidDate,
      sourceMethod: sourceMethod || null,
      sourceLabel: sourceLabel.trim() || null,
      caixinhaId,
      caixinhaCents: caixinhaId !== null && caixinhaPartial.trim()
        ? parseAmountToCents(caixinhaPartial) : null,
    }),
    onSuccess: (r) => onPaid(
      (r.settled
        ? `Fatura ${inv.name} paga — zerada. A do mês seguinte já é a próxima a pagar.`
        : `Pagamento registrado na fatura ${inv.name}. Restam ${fmt(r.remainingCents)}.`)
      + (r.caixinhaName
        ? ` ${fmt(r.caixinhaCents ?? r.paidCents)} saíram da caixinha ${r.caixinhaName} (saldo dela abatido, sem duplicar a saída).`
        : "")),
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível registrar o pagamento."),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseAmountToCents(amount);
    if (cents === null) { setError("Informe o valor pago, por exemplo 850,00."); return; }
    if (cents > inv.approxPayableCents) {
      setError(`O valor passa do restante da fatura (${fmt(inv.approxPayableCents)}).`);
      return;
    }
    if (!caixinhasQuery.isSuccess) {
      setError(caixinhasQuery.isError
        ? "Não foi possível carregar suas caixinhas para responder a pergunta. Tente de novo."
        : "Carregando suas caixinhas… aguarde para responder se saiu de alguma.");
      if (caixinhasQuery.isError) void caixinhasQuery.refetch();
      return;
    }
    if (caixinhaOptions.length > 0 && caixinhaAnswer === "unanswered") {
      setError("Responda se esse dinheiro saiu de alguma caixinha.");
      return;
    }
    if (caixinhaId !== null && caixinhaPartial.trim()) {
      const partial = parseAmountToCents(caixinhaPartial);
      if (partial === null || partial > cents) {
        setError("Quanto saiu da caixinha precisa ser maior que zero e no máximo o valor pago — ou deixe vazio para o valor inteiro.");
        return;
      }
    }
    if (!paidDate) { setError("Informe a data do pagamento."); return; }
    if (paidDate > todayStr()) { setError("A data do pagamento não pode ser no futuro."); return; }
    setError("");
    pay.mutate();
  };
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
  const cycleLabel = inv.payableKey === "anterior" ? "fatura fechada"
    : inv.payableKey === "proxima" ? "próxima fatura" : "fatura atual";

  return (
    <Modal title={`Pagar fatura ${inv.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="rounded-xl bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-semibold text-[var(--dim)]">
          {cycleLabel} de {dateKeyLabel(inv.payableCycleStart)} a{" "}
          {dateKeyLabel(inv.payableCycleEnd)}, vence {dateKeyLabel(inv.payableDueDate)}.
          Restante: <strong className="text-[var(--text)]">{fmt(inv.approxPayableCents)}</strong>
          {inv.pendingPreviousCents > 0
            ? ` (inclui parcelas anteriores de ${fmt(inv.pendingPreviousCents)})` : ""}.
          Pagando tudo, ela zera e a fatura do mês seguinte assume.
          Nenhum lançamento novo é criado — as compras já estão contadas.
        </p>
        <div className="grid grid-cols-2 items-end gap-3">
          <label className={labelCls}>
            Valor pago (R$)
            <input aria-label="Valor pago da fatura" inputMode="decimal" value={amount}
              onChange={(e) => setAmount(e.target.value)} className={`${inputCls} num`} />
          </label>
          <label className={labelCls}>
            Data do pagamento
            <input aria-label="Data do pagamento da fatura" type="date" value={paidDate}
              max={todayStr()} onChange={(e) => setPaidDate(e.target.value)}
              className={`${inputCls} num`} />
          </label>
        </div>
        <div>
          <span className={labelCls}>Conta de origem</span>
          <div className="mt-1 grid grid-cols-2 items-end gap-3">
            <Dropdown ariaLabel="Forma de pagamento da fatura" value={sourceMethod}
              onChange={(v) => setSourceMethod(v as PaymentMethod | "")}
              options={[
                { value: "", label: "Não informar" },
                ...PAYMENT_METHODS
                  .filter((m) => m !== "Cartão de Crédito")
                  .map((m) => ({ value: m, label: m })),
              ]} />
            <input aria-label="Conta de origem do pagamento" maxLength={60}
              value={sourceLabel} onChange={(e) => setSourceLabel(e.target.value)}
              placeholder="Ex.: Itaú, Nubank…" className={`${inputCls} mt-0`} />
          </div>
        </div>
        {caixinhaOptions.length > 0 && (
          <div>
            <label className={labelCls}>
              Esse dinheiro saiu de alguma caixinha?
              <Dropdown ariaLabel="Caixinha de origem do pagamento da fatura"
                value={caixinhaAnswer === "unanswered" ? "unanswered"
                  : caixinhaAnswer === "nao" ? "" : String(caixinhaAnswer)}
                onChange={(v) => setCaixinhaAnswer(
                  v === "unanswered" ? "unanswered" : v === "" ? "nao" : Number(v))}
                className={inputCls}
                options={[{ value: "unanswered", label: "Escolha uma resposta…" },
                  { value: "", label: "Não — foi da conta comum" },
                  ...caixinhaOptions.map((c) => ({
                    value: String(c.id),
                    label: `Sim — ${c.name} · ${fmt(c.estimatedGrossCents)}`,
                  }))]} />
            </label>
            <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
              {caixinhaAnswer === "unanswered"
                ? "Resposta obrigatória: se o dinheiro estava guardado numa caixinha, escolha qual para abater o saldo dela."
                : caixinhaId === null
                  ? "Conta comum: nenhuma caixinha é abatida."
                  : "Ao confirmar, o valor abate do saldo da caixinha escolhida. O saldo total não cai de novo — as compras já estão contadas."}
            </p>
            {caixinhaId !== null && (
              <label className={`${labelCls} mt-2`}>
                Quanto saiu da caixinha (R$, vazio = valor inteiro)
                <input aria-label="Quanto saiu da caixinha no pagamento da fatura"
                  inputMode="decimal" value={caixinhaPartial}
                  onChange={(e) => setCaixinhaPartial(e.target.value)}
                  placeholder={amount} className={`${inputCls} num`} />
              </label>
            )}
          </div>
        )}
        {error && <p role="alert" className="text-xs font-bold text-[var(--expense)]">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={pay.isPending}
            className="flex-1 rounded-full bg-[var(--accent)] py-2.5 text-sm font-extrabold text-[var(--on-accent)] disabled:opacity-60">
            {pay.isPending ? "Registrando…" : "Confirmar pagamento"}
          </button>
          <button type="button" onClick={onClose}
            className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold">
            Cancelar
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CardFormModal({ editing, onClose, onSaved }: {
  editing: CardInvoiceOut | null; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const { token } = useAuth();
  const [name, setName] = useState(editing?.name ?? "");
  const [matchText, setMatchText] = useState(editing?.matchText ?? "");
  // String até o submit: como número, apagar o campo voltava para 1
  // na hora e não dava para digitar outro dia por cima.
  const [closingDay, setClosingDay] = useState(String(editing?.closingDay ?? 1));
  const [dueDay, setDueDay] = useState(String(editing?.dueDay ?? 10));
  const [limit, setLimit] = useState(
    editing?.limitCents != null ? centsToInput(editing.limitCents) : "",
  );
  const [pendingPrevious, setPendingPrevious] = useState(
    editing && editing.pendingPreviousCents > 0
      ? centsToInput(editing.pendingPreviousCents) : "",
  );
  const [closingDayNextInvoice, setClosingDayNextInvoice] = useState(
    editing?.closingDayNextInvoice ?? false,
  );
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const args = {
        token, name: name.trim(),
        matchText: matchText.trim() ? matchText.trim() : null,
        closingDay: Number(closingDay), dueDay: Number(dueDay),
        limitCents: limit.trim() ? parseAmountToCents(limit) : null,
        pendingPreviousCents: pendingPrevious.trim()
          ? (parseAmountToCents(pendingPrevious) ?? 0) : 0,
        closingDayNextInvoice,
      };
      if (editing) await api.updateCard({ ...args, id: editing.id });
      else await api.addCard(args);
    },
    onSuccess: () => onSaved(editing ? "Cartão atualizado." : "Cartão adicionado."),
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar."),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError("Dê um nome ao cartão, por exemplo Nubank."); return; }
    const dayOk = (v: string) => /^\d{1,2}$/.test(v.trim())
      && Number(v) >= 1 && Number(v) <= 31;
    if (!dayOk(closingDay) || !dayOk(dueDay)) {
      setError("Informe o dia de fechamento e o de vencimento, de 1 a 31.");
      return;
    }
    if (limit.trim() && parseAmountToCents(limit) === null) {
      setError("Informe um limite válido, por exemplo 5.000,00 — ou deixe vazio.");
      return;
    }
    if (pendingPrevious.trim() && parseAmountToCents(pendingPrevious) === null
      && !/^0([.,]0{1,2})?$/.test(pendingPrevious.trim())) {
      setError("Informe as parcelas pendentes com um valor válido, por exemplo 350,00 — ou deixe vazio.");
      return;
    }
    setError("");
    save.mutate();
  };
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";

  return (
    <Modal title={editing ? `Editar cartão ${editing.name}` : "Adicionar cartão"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <label className={labelCls}>
          Nome do cartão
          <input aria-label="Nome do cartão" maxLength={60} value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Nubank" className={inputCls} />
        </label>
        <label className={labelCls}>
          Texto nos lançamentos (opcional)
          <input aria-label="Texto de identificação nos lançamentos" maxLength={60}
            value={matchText} onChange={(e) => setMatchText(e.target.value)}
            placeholder="Ex.: Nubank" className={inputCls} />
          <span className="mt-1 block text-[11px] font-semibold normal-case tracking-normal">
            Lançamentos no crédito cujo cartão contém esse texto entram
            nesta fatura. Deixe vazio para este cartão pegar os
            lançamentos que nenhum outro cartão identificou.
          </span>
        </label>
        <div className="grid grid-cols-2 items-end gap-3">
          <label className={labelCls}>
            Dia de fechamento
            <input aria-label="Dia de fechamento da fatura" type="number" min={1} max={31}
              inputMode="numeric" value={closingDay}
              onChange={(e) => setClosingDay(e.target.value)}
              className={`${inputCls} num`} />
          </label>
          <label className={labelCls}>
            Dia de vencimento
            <input aria-label="Dia de vencimento da fatura" type="number" min={1} max={31}
              inputMode="numeric" value={dueDay}
              onChange={(e) => setDueDay(e.target.value)}
              className={`${inputCls} num`} />
          </label>
        </div>
        <label className={labelCls}>
          Limite do cartão (R$, opcional)
          <input aria-label="Limite do cartão" inputMode="decimal" value={limit}
            onChange={(e) => setLimit(e.target.value)}
            placeholder="Ex.: 5.000,00" className={`${inputCls} num`} />
        </label>
        <label className={labelCls}>
          Parcelas pendentes de faturas anteriores (R$, opcional)
          <input aria-label="Parcelas pendentes de faturas anteriores" inputMode="decimal"
            value={pendingPrevious} onChange={(e) => setPendingPrevious(e.target.value)}
            placeholder="Ex.: 350,00" className={`${inputCls} num`} />
          <span className="mt-1 block text-[11px] font-semibold normal-case tracking-normal">
            Parcelamentos antigos que não estão nos lançamentos: somam no
            valor aproximado a pagar.
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
          <input type="checkbox" checked={closingDayNextInvoice}
            onChange={(e) => setClosingDayNextInvoice(e.target.checked)}
            aria-label="Compras no dia do fechamento vão para a próxima fatura"
            className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="text-sm font-bold">
            Compras no dia do fechamento vão para a próxima fatura
            <span className="block text-[11px] font-semibold text-[var(--dim)]">
              Para banco que fecha de manhã: com fechamento dia {closingDay || "…"},
              o ciclo vai de {closingDay || "…"} do mês anterior até a véspera do
              fechamento. Desligado, a compra do dia {closingDay || "…"} entra na
              fatura que fecha nesse dia.
            </span>
          </span>
        </label>
        {error && <p role="alert" className="text-xs font-bold text-[var(--expense)]">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={save.isPending}
            className="flex-1 rounded-full bg-[var(--accent)] py-2.5 text-sm font-extrabold text-[var(--on-accent)] disabled:opacity-60">
            {save.isPending ? "Salvando…" : editing ? "Salvar cartão" : "Adicionar cartão"}
          </button>
          <button type="button" onClick={onClose}
            className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-bold">
            Cancelar
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeltaChip({ current, previous, invert = false }: { current: number; previous: number; invert?: boolean }) {
  const pct = pctChange(current, previous);
  if (pct === null) return <span className="text-[11px] font-semibold opacity-70">sem base no mês anterior</span>;
  const good = invert ? pct <= 0 : pct >= 0;
  const Icon = pct >= 0 ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-extrabold ${good ? "text-[#5eead4]" : "text-[#fdba74]"}`}>
      <Icon size={12} /> {pct >= 0 ? "+" : ""}{pct}% vs. mês anterior
    </span>
  );
}

function SummaryHero({ data, month, onAdd, readOnly = false }: { data: Dashboard; month: string; onAdd: () => void; readOnly?: boolean }) {
  const { receitas, despesas, saldo } = data.summary;
  const { pending, projection, previous } = data;
  const comprometido = projection.receitasProjetadas > 0
    ? Math.min(100, Math.round((projection.despesasProjetadas / projection.receitasProjetadas) * 100)) : null;
  return (
    <section aria-label="Resumo do mês" className="hero-panel overflow-hidden rounded-[calc(var(--radius)+10px)]">
      <div className="px-4 py-6 sm:px-9 sm:py-9">
        <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
          <div className="min-w-0">
            <p className="eyebrow opacity-75">Saldo realizado · {monthLabel(month)}</p>
            <p className={`num mt-2 break-words text-[clamp(1.9rem,11vw,2.75rem)] font-semibold leading-none tracking-tight min-[420px]:text-5xl sm:text-[4.25rem] ${saldo < 0 ? "text-[#fdba74]" : ""}`}>
              {fmt(saldo)}
            </p>
            <p className="mt-3"><DeltaChip current={saldo} previous={previous.saldo} /></p>
          </div>
          <div className="grid w-full grid-cols-2 gap-2.5 sm:gap-3 lg:ml-auto lg:w-auto">
          <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.07] px-3 py-3 backdrop-blur-sm sm:px-4 sm:py-3.5">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide opacity-80">
              <Wallet size={13} className="shrink-0" /> Saldo total<span className="hidden sm:inline"> · todos os meses</span>
            </p>
            <p className={`num mt-0.5 break-words text-lg font-semibold min-[420px]:text-xl sm:text-2xl ${data.totalBalance.saldo < 0 ? "text-[#fdba74]" : ""}`}>
              {fmt(data.totalBalance.saldo)}
            </p>
            <p className="text-[11px] font-semibold opacity-80">
              entrou {fmt(data.totalBalance.receitas)} · saiu {fmt(data.totalBalance.despesas)}
            </p>
          </div>
          <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.07] px-3 py-3 backdrop-blur-sm sm:px-4 sm:py-3.5">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide opacity-80">
              <Gauge size={13} className="shrink-0" /> Projeção<span className="hidden sm:inline"> de fechamento</span>
            </p>
            <p className={`num mt-0.5 break-words text-lg font-semibold min-[420px]:text-xl sm:text-2xl ${projection.saldoProjetado < 0 ? "text-[#fdba74]" : ""}`}>
              {fmt(projection.saldoProjetado)}
            </p>
            <p className="text-[11px] font-semibold opacity-80">
              {pending.count > 0
                ? `contando ${fmt(pending.aReceber)} a receber e ${fmt(pending.aPagar)} a pagar`
                : "sem pendências neste mês"}
            </p>
          </div>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-x-3 gap-y-4 border-t border-white/15 pt-4 sm:mt-7 sm:grid-cols-4 sm:gap-5 sm:pt-5">
          <div>
            <p className="inline-flex items-center gap-1 text-xs font-extrabold uppercase tracking-wide opacity-80">
              <ArrowUpRight size={14} className="text-[#2dd4bf]" /> Entrou
            </p>
            <p className="num mt-1 break-words text-lg font-semibold min-[420px]:text-xl sm:text-2xl">{fmt(receitas)}</p>
            <DeltaChip current={receitas} previous={previous.receitas} />
          </div>
          <div>
            <p className="inline-flex items-center gap-1 text-xs font-extrabold uppercase tracking-wide opacity-80">
              <ArrowDownRight size={14} className="text-[#fb923c]" /> Saiu
            </p>
            <p className="num mt-1 break-words text-lg font-semibold min-[420px]:text-xl sm:text-2xl">{fmt(despesas)}</p>
            <DeltaChip current={despesas} previous={previous.despesas} invert />
          </div>
          <div>
            <p className="eyebrow opacity-80">A receber</p>
            <p className="num mt-1 break-words text-lg font-semibold min-[420px]:text-xl sm:text-2xl">{fmt(pending.aReceber)}</p>
            <p className="text-[11px] font-semibold opacity-70">pendente no mês</p>
          </div>
          <div>
            <p className="eyebrow text-[#fcd34d]">A pagar</p>
            <p className="num mt-1 break-words text-lg font-semibold min-[420px]:text-xl sm:text-2xl">{fmt(pending.aPagar)}</p>
            <p className="text-[11px] font-semibold opacity-70">pendente no mês</p>
          </div>
        </div>

        {comprometido !== null && (
          <div className="mt-5">
            <div className="h-2 overflow-hidden rounded-full bg-white/15" role="img"
              aria-label={`Despesas projetadas comprometem ${comprometido}% da renda projetada`}>
              <div className="h-full rounded-full bar-fill bg-gradient-to-r from-[#fb923c] to-[var(--expense)]"
                style={{ width: `${comprometido}%` }} />
            </div>
            <p className="mt-2 text-xs font-semibold opacity-90">
              {comprometido >= 100
                ? "Atenção: as despesas projetadas passam da renda projetada do mês."
                : `As despesas projetadas comprometem ${comprometido}% da renda projetada.`}
            </p>
          </div>
        )}

        {data.totalCount === 0 && (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <p className="text-sm opacity-90">{readOnly ? "Nenhum lançamento ainda." : "Nenhum lançamento ainda. Comece pelo primeiro — leva segundos."}</p>
            <button type="button" onClick={onAdd}
              className="inline-flex items-center gap-2 rounded-full bg-[#f2a81d] px-4 py-2 text-sm font-extrabold text-[#1d1304]">
              <Plus size={16} /> {readOnly ? "Entrar para lançar" : "Lançar o primeiro"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function InsightsStrip({ data, month }: { data: Dashboard; month: string }) {
  const despesasCat = data.categoryTotals.filter((c) => c.type === "despesa");
  const maior = despesasCat[0];
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const isCurrent = month === currentMonth();
  const dayNow = isCurrent ? new Date().getDate() : daysInMonth;
  const mediaDiaria = dayNow > 0 ? Math.round(data.summary.despesas / dayNow) : 0;
  const ritmo = isCurrent && dayNow > 0 ? Math.round((data.summary.despesas / dayNow) * daysInMonth) : null;
  const budgetCats = data.categories.filter((c) => c.type === "despesa" && c.budgetCents !== null);
  const budgetTotal = budgetCats.reduce((s, c) => s + (c.budgetCents ?? 0), 0);
  const budgetUsed = despesasCat
    .filter((c) => c.budgetCents !== null)
    .reduce((s, c) => s + c.totalCents, 0);

  const cards: { label: string; value: string; hint: string }[] = [
    {
      label: "Maior despesa do mês",
      value: maior ? fmt(maior.totalCents) : "—",
      hint: maior ? maior.name : "nada lançado ainda",
    },
    {
      label: "Média de gasto por dia",
      value: data.summary.despesas > 0 ? fmt(mediaDiaria) : "—",
      hint: isCurrent ? `nos ${dayNow} dias decorridos` : `em ${daysInMonth} dias do mês`,
    },
    {
      label: "No ritmo atual, fecharia em",
      value: ritmo !== null && data.summary.despesas > 0 ? fmt(ritmo) : "—",
      hint: isCurrent ? "de despesas no mês inteiro" : "vale para o mês corrente",
    },
    {
      label: "Orçamento do mês",
      value: budgetTotal > 0 ? `${Math.round((budgetUsed / budgetTotal) * 100)}% usado` : "Sem metas",
      hint: budgetTotal > 0 ? `${fmt(budgetUsed)} de ${fmt(budgetTotal)}` : "defina metas no painel de orçamento",
    },
  ];
  return (
    <div className="mt-4 grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
      {cards.map((c) => (
        <div key={c.label} className="card min-w-0 px-3.5 py-3.5 sm:px-4">
          <p className="min-h-8 text-[11px] font-extrabold uppercase leading-tight tracking-wide text-[var(--dim)] sm:min-h-0">{c.label}</p>
          <p className="num mt-1 break-words text-lg font-semibold leading-tight sm:text-xl">{c.value}</p>
          <p className="line-clamp-2 text-xs text-[var(--dim)]">{c.hint}</p>
        </div>
      ))}
    </div>
  );
}

function TxBadges({ tx }: { tx: Tx }) {
  return (
    <>
      {tx.status === "pendente" && (
        <span className="inline-flex max-w-full items-center gap-1 break-words rounded-full [&>svg]:shrink-0 bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--warn)]">
          <CalendarClock size={11} /> {tx.type === "receita" ? "a receber" : "a pagar"} · {dueLabel(tx.date)}
        </span>
      )}
      {tx.installmentTotal !== null && tx.installmentCurrent !== null && (
        <span className="inline-flex max-w-full items-center gap-1 break-words rounded-full [&>svg]:shrink-0 bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
          <CreditCard size={11} /> parcela {tx.installmentCurrent}/{tx.installmentTotal}
        </span>
      )}
      {tx.recurring && (
        <span className="inline-flex max-w-full items-center gap-1 break-words rounded-full [&>svg]:shrink-0 bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
          <Repeat size={11} /> recorrente
        </span>
      )}
      {tx.paymentMethod && (
        <span className="inline-flex max-w-full items-center gap-1 break-words rounded-full [&>svg]:shrink-0 bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
          {isCardPayment(tx.paymentMethod) ? <CreditCard size={11} /> : <Wallet size={11} />}
          {paymentLabel(tx)}
        </span>
      )}
      {tx.sourceCaixinhaId !== null && (
        <span className="inline-flex max-w-full items-center gap-1 break-words rounded-full [&>svg]:shrink-0 bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
          <Wallet size={11} /> {tx.type === "receita" ? "foi para a caixinha" : "saiu da caixinha"}{tx.sourceCaixinhaCents !== null && tx.sourceCaixinhaCents !== tx.amountCents ? ` · ${fmt(tx.sourceCaixinhaCents)}` : ""}
        </span>
      )}
    </>
  );
}

function TxList({ items, showDate = false, flat = false, onEdit, onDelete, onToggle, selectedIds, onSelect, draggable = false }: {
  items: Tx[]; showDate?: boolean; flat?: boolean;
  onEdit: (tx: Tx) => void; onDelete: (tx: Tx) => void; onToggle: (tx: Tx) => void;
  selectedIds?: number[]; onSelect?: (id: number) => void;
  draggable?: boolean;
}) {
  return (
    <ul className={`${flat
      ? "rounded-[var(--radius)] border border-[var(--border)]"
      : "card mt-4"} divide-y divide-[var(--border)] overflow-hidden`}>
      {items.map((tx) => (
        <li key={tx.id}
          draggable={draggable || undefined}
          onDragStart={draggable ? (e) => {
            e.dataTransfer.setData("application/x-meryw-tx", String(tx.id));
            e.dataTransfer.setData("text/plain", String(tx.id));
            e.dataTransfer.effectAllowed = "move";
          } : undefined}
          title={draggable ? "Arraste para outro dia para remarcar" : undefined}
          className={`grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1 px-3 py-3 min-[560px]:grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[auto_auto_minmax(0,1fr)_auto] sm:gap-x-3 sm:px-4 ${tx.status === "pendente" ? "opacity-90" : ""} ${selectedIds?.includes(tx.id) ? "bg-[var(--brand-soft)]" : ""} ${draggable ? "cursor-grab active:cursor-grabbing" : ""}`}>
          <button type="button" onClick={() => onToggle(tx)}
            aria-label={tx.status === "pago"
              ? `Marcar ${tx.description || tx.categoryName} como pendente`
              : `Marcar ${tx.description || tx.categoryName} como ${tx.type === "receita" ? "recebido" : "pago"}`}
            title={tx.status === "pago" ? "Pago — toque para voltar a pendente" : "Pendente — toque para baixar"}
            className={`grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 transition sm:h-10 sm:w-10 ${
              tx.status === "pago"
                ? "border-[var(--income)] bg-[var(--income)] text-[var(--on-income)]"
                : "border-[var(--amber)] bg-[var(--amber-soft)] text-transparent hover:text-[var(--warn)]"
            }`}>
            <Check size={15} strokeWidth={3} />
          </button>
          <span className="hidden h-2.5 w-2.5 shrink-0 rounded-full sm:block" style={{ background: tx.categoryColor }} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold leading-snug">
              {onSelect && (
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-[11px] font-extrabold text-[var(--dim)]">
                  <input type="checkbox" checked={selectedIds?.includes(tx.id) ?? false}
                    onChange={() => onSelect(tx.id)}
                    aria-label={`Selecionar ${tx.description || tx.categoryName}`}
                    className="h-4 w-4" />
                  selecionar
                </label>
              )}
              <span className="min-w-0 break-words">{tx.description || tx.categoryName}</span>
              <TxBadges tx={tx} />
            </p>
            <p className="text-xs text-[var(--dim)]">
              {tx.categoryName}{showDate ? ` · ${dateLabel(tx.date)}` : ""}
            </p>
          </div>
          <div className="col-start-2 flex items-center justify-between gap-2 min-[560px]:col-start-auto min-[560px]:justify-end">
          <span className={`num shrink-0 text-sm font-semibold ${tx.type === "receita" ? "text-[var(--income)]" : "text-[var(--expense)]"}`}>
            {fmtSigned(tx)}
          </span>
          <span className="flex shrink-0 items-center">
          <button type="button" aria-label={`Editar ${tx.description || tx.categoryName}`} onClick={() => onEdit(tx)}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-alt)] sm:h-10 sm:w-10">
            <Pencil size={15} />
          </button>
          <button type="button" aria-label={`Excluir ${tx.description || tx.categoryName}`} onClick={() => onDelete(tx)}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-alt)] hover:text-[var(--expense)] sm:h-10 sm:w-10">
            <Trash2 size={15} />
          </button>
          </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function EmptyMonth({ month, totalCount, onAdd, readOnly = false }: { month: string; totalCount: number; onAdd: () => void; readOnly?: boolean }) {
  return (
    <div className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--border)] px-6 py-10 text-center">
      <Wallet className="mx-auto text-[var(--brand)]" size={34} />
      <p className="mt-3 font-black">
        {totalCount === 0 ? "Nada lançado ainda" : `Nenhum lançamento em ${monthLabel(month)}`}
      </p>
      <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
        {readOnly
          ? "Quando houver lançamentos, eles aparecem aqui — a visualização é pública, sem precisar entrar."
          : "Lance seu salário, o mercado, o aluguel, aquela compra parcelada… O painel soma tudo, projeta o fechamento e avisa o que vence."}
      </p>
      <button type="button" onClick={onAdd}
        className="mt-4 inline-flex items-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-extrabold text-[var(--on-accent)]">
        <Plus size={16} /> {readOnly ? "Entrar para lançar" : "Novo lançamento"}
      </button>
    </div>
  );
}

function UpcomingPanel({ data, onEdit, onToggle }: {
  data: Dashboard; onEdit: (tx: Tx) => void; onToggle: (tx: Tx) => void;
}) {
  const today = todayStr();
  const items = data.upcoming.slice(0, 8);
  const overdue = data.upcoming.filter((t) => t.date < today);
  return (
    <section aria-label="Contas a pagar e receber" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2.5">
        <CalendarClock size={18} className="text-[var(--brand)]" />
        <h2 className="text-base font-black tracking-tight">A pagar e a receber</h2>
        {overdue.length > 0 && (
          <span className="ml-auto rounded-full bg-[var(--expense)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--on-expense)]">
            {overdue.length} vencida{overdue.length === 1 ? "" : "s"}
          </span>
        )}
      </div>
      {items.length === 0 ? (
        <p className="py-5 text-center text-sm text-[var(--dim)]">
          Nada pendente. Lance uma conta com status “pendente” e ela aparece aqui até você baixar.
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {items.map((tx) => (
            <li key={tx.id} className="flex items-center gap-2.5 py-2.5">
              <button type="button" onClick={() => onToggle(tx)}
                aria-label={`Baixar ${tx.description || tx.categoryName}`}
                title={tx.type === "receita" ? "Marcar como recebido" : "Marcar como pago"}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full border-2 border-[var(--amber)] bg-[var(--amber-soft)] text-[var(--warn)] sm:h-10 sm:w-10">
                <Check size={15} strokeWidth={3} />
              </button>
              <button type="button" onClick={() => onEdit(tx)} className="min-w-0 flex-1 text-left"
                aria-label={`Editar ${tx.description || tx.categoryName}`}>
                <span className="block truncate text-sm font-bold">{tx.description || tx.categoryName}</span>
                <span className={`block text-xs font-semibold ${tx.date < today ? "text-[var(--expense)]" : "text-[var(--dim)]"}`}>
                  {dateLabel(tx.date)} · {dueLabel(tx.date)}
                  {tx.installmentTotal !== null ? ` · parcela ${tx.installmentCurrent}/${tx.installmentTotal}` : ""}
                  {tx.paymentMethod ? ` · ${paymentLabel(tx)}` : ""}
                </span>
              </button>
              <span className={`num shrink-0 text-sm font-semibold ${tx.type === "receita" ? "text-[var(--income)]" : "text-[var(--expense)]"}`}>
                {fmtSigned(tx)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {data.upcoming.length > items.length && (
        <p className="mt-2 text-[11px] text-[var(--dim)]">
          e mais {data.upcoming.length - items.length} pendência{data.upcoming.length - items.length === 1 ? "" : "s"} nos próximos meses.
        </p>
      )}
    </section>
  );
}

function BudgetPanel({ data, onChanged, showNotice }: {
  data: Dashboard; onChanged: () => void; showNotice: (m: string) => void;
}) {
  const { token, user, requireLogin } = useAuth();
  const [editingId, setEditingId] = useState<number | null>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");

  const setBudget = useMutation({
    mutationFn: (args: { categoryId: number; amountCents: number | null }) => api.setBudget({ token, ...args }),
    onSuccess: (_r, args) => {
      setEditingId(null); setError(""); onChanged();
      showNotice(args.amountCents === null ? "Meta removida." : "Meta mensal salva.");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar a meta."),
  });

  const spentByCat = new Map(data.categoryTotals.map((c) => [c.categoryId, c.totalCents]));
  const expenseCats = data.categories.filter((c) => c.type === "despesa");
  const withBudget = expenseCats.filter((c) => c.budgetCents !== null);
  const withoutBudget = expenseCats.filter((c) => c.budgetCents === null);

  const startEdit = (cat: Category) => {
    if (!user) { requireLogin(); return; }
    setEditingId(cat.id);
    setValue(cat.budgetCents !== null ? centsToInput(cat.budgetCents) : "");
    setError("");
  };
  const submit = (e: FormEvent, cat: Category) => {
    e.preventDefault();
    const cents = parseAmountToCents(value);
    if (cents === null) { setError("Informe um valor válido, por exemplo 800,00."); return; }
    setBudget.mutate({ categoryId: cat.id, amountCents: cents });
  };

  const editor = (cat: Category) => (
    <form onSubmit={(e) => submit(e, cat)} className="mt-2 rounded-xl bg-[var(--surface-alt)] p-3">
      <label className="block text-xs font-extrabold text-[var(--dim)]">
        Meta mensal para {cat.name} (R$)
        <input aria-label={`Meta mensal para ${cat.name}`} inputMode="decimal" value={value} autoFocus
          onChange={(e) => setValue(e.target.value)} placeholder="0,00"
          className="num mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base font-semibold text-[var(--text)] outline-none focus:border-[var(--brand)]" />
      </label>
      {error && <p role="alert" className="mt-1.5 text-xs font-bold text-[var(--expense)]">{error}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="submit" disabled={setBudget.isPending}
          className="rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-extrabold text-[var(--on-accent)] disabled:opacity-60">
          Salvar meta
        </button>
        {cat.budgetCents !== null && (
          <button type="button" disabled={setBudget.isPending}
            onClick={() => setBudget.mutate({ categoryId: cat.id, amountCents: null })}
            className="rounded-full border border-[var(--expense)] px-4 py-2 text-xs font-extrabold text-[var(--expense)]">
            Remover meta
          </button>
        )}
        <button type="button" onClick={() => setEditingId(null)}
          className="rounded-full px-3 py-2 text-xs font-extrabold text-[var(--dim)]">
          Cancelar
        </button>
      </div>
    </form>
  );

  return (
    <section aria-label="Orçamento por categoria" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <Target size={18} className="text-[var(--brand)]" />
        <h2 className="text-base font-black tracking-tight">Orçamento por categoria</h2>
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        Meta mensal por categoria, contando o que já foi pago e o que ainda vai vencer no mês.
      </p>

      {withBudget.length === 0 && (
        <p className="py-4 text-center text-sm text-[var(--dim)]">Nenhuma meta definida ainda. Toque em “definir meta” numa categoria abaixo.</p>
      )}
      <ul className="history-scroll mt-3 max-h-[24rem] space-y-4 overflow-y-auto overscroll-contain pr-1">
        {withBudget.map((cat) => {
          const spent = spentByCat.get(cat.id) ?? 0;
          const budget = cat.budgetCents ?? 0;
          const pct = budget > 0 ? Math.round((spent / budget) * 100) : 0;
          const over = spent > budget;
          return (
            <li key={cat.id}>
              <div className="flex items-baseline gap-2 text-sm">
                <span className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-full" style={{ background: cat.color }} aria-hidden />
                <span className="min-w-0 flex-1 truncate font-bold">{cat.name}</span>
                <span className={`num shrink-0 text-xs font-semibold ${over ? "text-[var(--expense)]" : "text-[var(--dim)]"}`}>
                  {fmt(spent)} de {fmt(budget)} · {pct}%
                </span>
                <button type="button" aria-label={`Editar meta de ${cat.name}`} onClick={() => startEdit(cat)}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-alt)] sm:h-8 sm:w-8">
                  <Pencil size={13} />
                </button>
              </div>
              <div className="ml-[18px] mt-1.5 h-2 overflow-hidden rounded-full bg-[var(--surface-alt)]"
                role="img" aria-label={`${cat.name}: ${pct}% da meta usada`}>
                <div className="bar-fill h-full rounded-full"
                  style={{ width: `${Math.min(100, pct)}%`, background: over ? "var(--expense)" : pct >= 80 ? "var(--amber)" : cat.color }} />
              </div>
              <p className={`ml-[18px] mt-1 text-[11px] font-semibold ${over ? "text-[var(--expense)]" : "text-[var(--dim)]"}`}>
                {over ? `Estourou a meta em ${fmt(spent - budget)}.` : `Ainda restam ${fmt(budget - spent)} neste mês.`}
              </p>
              {editingId === cat.id && editor(cat)}
            </li>
          );
        })}
      </ul>

      {withoutBudget.length > 0 && (
        <div className="mt-4 border-t border-[var(--border)] pt-3">
          <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Sem meta</p>
          <ul className="history-scroll mt-2 flex max-h-[10rem] flex-wrap gap-1.5 overflow-y-auto overscroll-contain pr-1">
            {withoutBudget.map((cat) => (
              <li key={cat.id} className={editingId === cat.id ? "w-full" : undefined}>
                <button type="button" onClick={() => startEdit(cat)} aria-label={`Definir meta para ${cat.name}`}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-dashed border-[var(--border)] px-2.5 py-1.5 text-xs font-bold text-[var(--dim)] hover:border-[var(--brand)] hover:text-[var(--text)]">
                  <span className="h-2 w-2 rounded-full" style={{ background: cat.color }} aria-hidden />
                  {cat.name} · definir meta
                </button>
                {editingId === cat.id && <div className="w-full">{editor(cat)}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function CategoryChart({ data, onPickCategory }: { data: Dashboard; onPickCategory: (id: number) => void }) {
  const [kind, setKind] = useState<TxType>("despesa");
  const items = data.categoryTotals.filter((c) => c.type === kind);
  const total = items.reduce((s, c) => s + c.totalCents, 0);
  const max = Math.max(1, ...items.map((c) => c.totalCents));

  let acc = 0;
  const segments = items.map((c) => {
    const start = total > 0 ? (acc / total) * 360 : 0;
    acc += c.totalCents;
    const end = total > 0 ? (acc / total) * 360 : 0;
    return `${c.color} ${start}deg ${end}deg`;
  });
  const donut = segments.length > 0 ? `conic-gradient(${segments.join(", ")})` : "var(--surface-alt)";

  return (
    <section aria-label="Totais por categoria" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-black tracking-tight">Por categoria</h2>
        <div className="seg ml-auto flex rounded-full border border-[var(--border)] p-0.5 text-xs font-bold">
          {(["despesa", "receita"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
              className={`min-h-11 rounded-full px-3 py-1.5 ${kind === k ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
              {k === "despesa" ? "Saiu" : "Entrou"}
            </button>
          ))}
        </div>
      </div>
      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-[var(--dim)]">
          Nenhuma {kind === "despesa" ? "despesa" : "receita"} neste mês.
        </p>
      ) : (
        <div className="mt-4 flex flex-col items-start gap-4 min-[480px]:flex-row lg:flex-col xl:flex-row">
          <div className="relative mx-auto h-28 w-28 shrink-0 rounded-full min-[480px]:mx-0 lg:mx-auto xl:mx-0" style={{ background: donut }}
            role="img" aria-label={`Distribuição de ${kind === "despesa" ? "despesas" : "receitas"} por categoria, total ${fmt(total)}`}>
            <div className="absolute inset-[18%] grid place-items-center rounded-full bg-[var(--surface)] text-center">
              <div>
                <p className="num text-sm font-semibold leading-tight">{fmtShort(total)}</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-[var(--dim)]">no mês</p>
              </div>
            </div>
          </div>
          <ul className="min-w-0 flex-1 space-y-2.5">
            {items.slice(0, 6).map((c) => (
              <li key={c.categoryId}>
                <button type="button" onClick={() => onPickCategory(c.categoryId)}
                  aria-label={`Filtrar lançamentos de ${c.name}`}
                  className="min-h-11 w-full py-1 text-left">
                  <span className="flex items-baseline gap-2 text-sm">
                    <span className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-full" style={{ background: c.color }} aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-bold">{c.name}</span>
                    <span className="num text-xs text-[var(--dim)]">{total > 0 ? `${Math.round((c.totalCents / total) * 100)}%` : ""}</span>
                    <span className="num font-semibold">{fmt(c.totalCents)}</span>
                  </span>
                  <span className="ml-[18px] mt-1 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                    <span className="bar-fill block h-full rounded-full" style={{ width: `${(c.totalCents / max) * 100}%`, background: c.color }} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {items.length > 0 && <p className="mt-3 text-[11px] text-[var(--dim)]">Toque numa categoria para filtrar os lançamentos. Valores incluem pendentes do mês.</p>}
    </section>
  );
}

function EvolutionChart({ data, month, onPickMonth }: { data: Dashboard; month: string; onPickMonth: (m: string) => void }) {
  const max = Math.max(1, ...data.evolution.flatMap((e) => [e.receitas, e.despesas]));
  const hasAny = data.evolution.some((e) => e.receitas > 0 || e.despesas > 0);
  return (
    <section aria-label="Evolução dos últimos 6 meses" className="card min-w-0 p-4 sm:p-5">
      <h2 className="text-base font-black tracking-tight">Últimos 6 meses</h2>
      <div className="mt-1 flex gap-4 text-xs font-bold text-[var(--dim)]">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[var(--income)]" /> Entrou</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[var(--expense)]" /> Saiu</span>
      </div>
      {!hasAny ? (
        <p className="py-8 text-center text-sm text-[var(--dim)]">O gráfico aparece conforme você lança.</p>
      ) : (
        <div className="mt-4 grid grid-cols-6 items-end gap-1 sm:gap-2" key={month}>
          {data.evolution.map((e) => {
            const [, m = 1] = e.month.split("-").map(Number);
            const selected = e.month === month;
            return (
              <button key={e.month} type="button" onClick={() => onPickMonth(e.month)}
                aria-label={`${monthLabel(e.month)}: entrou ${fmt(e.receitas)}, saiu ${fmt(e.despesas)}, saldo ${fmt(e.saldo)}`}
                className={`flex flex-col items-center gap-1.5 rounded-lg px-1 pb-1 pt-2 ${selected ? "bg-[var(--surface-alt)]" : ""}`}>
                <span className="chart-track flex h-28 items-end gap-1">
                  <span className={`chart-bar w-2.5 bg-[var(--income)] sm:w-3 ${selected ? "" : "opacity-40"}`} style={{ height: `${Math.max(2, (e.receitas / max) * 112)}px` }} />
                  <span className={`chart-bar w-2.5 bg-[var(--expense)] sm:w-3 ${selected ? "" : "opacity-40"}`} style={{ height: `${Math.max(2, (e.despesas / max) * 112)}px` }} />
                </span>
                <span className={`text-[11px] font-extrabold capitalize ${selected ? "text-[var(--text)]" : "text-[var(--dim)]"}`}>
                  {MESES_CURTOS[m - 1]}
                </span>
                <span className={`num whitespace-nowrap text-center text-[10px] ${e.saldo < 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
                  {e.receitas === 0 && e.despesas === 0 ? "—" : (
                    <>
                      <span className="sm:hidden">{fmtChartShort(e.saldo)}</span>
                      <span className="hidden sm:inline">{fmtShort(e.saldo)}</span>
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <p className="mt-2 text-[11px] text-[var(--dim)]">Toque num mês para abrir. O número embaixo é o saldo realizado.</p>
    </section>
  );
}

function YearView({ data, month, onPickMonth }: { data: Dashboard; month: string; onPickMonth: (m: string) => void }) {
  const { yearView } = data;
  const maxAbs = Math.max(1, ...yearView.months.map((m) => Math.abs(m.saldo)));
  const hasAny = yearView.receitas > 0 || yearView.despesas > 0;
  return (
    <section aria-label={`Visão anual de ${yearView.year}`} className="card min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-base font-black tracking-tight">Ano de {yearView.year}</h2>
        <span className={`num ml-auto text-sm font-semibold ${yearView.saldo < 0 ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
          saldo {fmt(yearView.saldo)}
        </span>
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        Entrou <span className="num font-semibold text-[var(--income)]">{fmt(yearView.receitas)}</span> ·
        saiu <span className="num font-semibold text-[var(--expense)]">{fmt(yearView.despesas)}</span> no ano (realizado).
      </p>
      {!hasAny ? (
        <p className="py-6 text-center text-sm text-[var(--dim)]">A visão do ano aparece conforme você lança.</p>
      ) : (
        <div className="mt-4 grid grid-cols-12 items-end gap-0.5 sm:gap-1">
          {yearView.months.map((m) => {
            const [, mm = 1] = m.month.split("-").map(Number);
            const selected = m.month === month;
            const h = Math.max(3, (Math.abs(m.saldo) / maxAbs) * 84);
            return (
              <button key={m.month} type="button" onClick={() => onPickMonth(m.month)}
                aria-label={`${monthLabel(m.month)}: saldo ${fmt(m.saldo)}`}
                className={`flex flex-col items-center gap-1 rounded-md px-0 pb-1 pt-1.5 ${selected ? "bg-[var(--surface-alt)]" : ""}`}>
                <span className="chart-track flex h-[84px] items-end">
                  <span className={`chart-bar w-2.5 sm:w-3.5 ${selected
                    ? "bg-gradient-to-b from-[#f6c453] to-[#d9930d]"
                    : m.saldo < 0 ? "bg-[var(--expense)] opacity-45" : "bg-[var(--income)] opacity-45"}`}
                    style={{ height: `${h}px` }} />
                </span>
                <span className={`text-[10px] font-extrabold capitalize ${selected ? "text-[var(--text)]" : "text-[var(--dim)]"}`}>
                  {(MESES_CURTOS[mm - 1] ?? "").slice(0, 1)}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <p className="mt-2 text-[11px] text-[var(--dim)]">Saldo realizado de cada mês. Toque para abrir o mês.</p>
    </section>
  );
}

/* Visão por forma de pagamento (Resumo): últimos 6 meses até o mês
   aberto, só realizados — quanto entrou/saiu em cada forma, a fatia
   de cada uma no período e o mês a mês em mini-barras. */
const PAYMENT_COLORS: Record<string, string> = {
  "Pix": "#0F766E",
  "Transferência bancária": "#0284C7",
  "Cartão de Crédito": "#9333EA",
  "Cartão de Débito": "#7C3AED",
  "Dinheiro": "#65A30D",
  "Cartão Corp (VR)": "#D97706",
  "Boleto": "#B91C1C",
  "Outro": "#EA580C",
  "Sem forma informada": "#64748B",
};

function PaymentMethodCard({ data, month }: { data: Dashboard; month: string }) {
  const [kind, setKind] = useState<TxType>("despesa");
  const view = data.paymentMethodView;
  const total = kind === "despesa" ? view.totals.expenseCents : view.totals.incomeCents;
  const valueOf = (m: (typeof view.methods)[number]) =>
    kind === "despesa" ? m.expenseCents : m.incomeCents;
  const shareOf = (m: (typeof view.methods)[number]) =>
    kind === "despesa" ? m.shareExpensePct : m.shareIncomePct;
  const items = view.methods.filter((m) => valueOf(m) > 0)
    .sort((a, b) => valueOf(b) - valueOf(a));
  const max = Math.max(1, ...items.map(valueOf));
  const firstMonth = view.months[0] ?? month;
  const lastMonth = view.months[view.months.length - 1] ?? month;

  return (
    <section aria-label="Visão por forma de pagamento" className="card min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
          <Wallet size={17} className="text-[var(--brand)]" /> Por forma de pagamento
        </h2>
        <div className="seg ml-auto flex rounded-full border border-[var(--border)] p-0.5 text-xs font-bold">
          {(["despesa", "receita"] as const).map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k}
              className={`min-h-11 rounded-full px-3 py-1.5 ${kind === k ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
              {k === "despesa" ? "Saiu" : "Entrou"}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
        Últimos 6 meses ({monthShortLabel(firstMonth)} a {monthShortLabel(lastMonth)}), só realizados ·{" "}
        {kind === "despesa" ? "saiu" : "entrou"} <span className="num font-bold text-[var(--text)]">{fmt(total)}</span> no período.
      </p>
      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-[var(--dim)]">
          Nenhuma {kind === "despesa" ? "despesa realizada" : "receita realizada"} no período.
        </p>
      ) : (
        <ul className="mt-4 space-y-3.5">
          {items.map((m) => {
            const color = PAYMENT_COLORS[m.label] ?? "#64748B";
            const monthMax = Math.max(
              1,
              ...m.months.map((c) => kind === "despesa" ? c.expenseCents : c.incomeCents),
            );
            return (
              <li key={m.label} className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
                  <span className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-full" style={{ background: color }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-bold">{m.label}</span>
                  <span className="num text-xs text-[var(--dim)]">
                    {shareOf(m).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% · {m.count} lançamento{m.count === 1 ? "" : "s"}
                  </span>
                  <span className="num font-semibold">{fmt(valueOf(m))}</span>
                </div>
                <span className="ml-[18px] mt-1 block h-1.5 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                  <span className="bar-fill block h-full rounded-full"
                    style={{ width: `${(valueOf(m) / max) * 100}%`, background: color }} />
                </span>
                <div className="ml-[18px] mt-1.5 flex items-end gap-1.5" aria-label={`Mês a mês de ${m.label}`}>
                  {m.months.map((c) => {
                    const v = kind === "despesa" ? c.expenseCents : c.incomeCents;
                    return (
                      <span key={c.month} className="flex flex-col items-center gap-0.5"
                        title={`${monthLabel(c.month)}: ${fmt(v)}`}>
                        <span className="chart-track flex h-8 items-end">
                          <span className="chart-bar w-3 sm:w-4"
                            style={{
                              height: `${Math.max(2, (v / monthMax) * 32)}px`,
                              background: v > 0 ? color : "var(--surface-alt)",
                              opacity: c.month === lastMonth || v === 0 ? 1 : 0.4,
                            }} />
                        </span>
                        <span className="text-[9px] font-extrabold capitalize text-[var(--dim)]">
                          {(MESES_CURTOS[Number(c.month.slice(5, 7)) - 1] ?? "").slice(0, 1)}
                        </span>
                      </span>
                    );
                  })}
                  <span className="num ml-1 text-[11px] font-semibold text-[var(--dim)]">
                    mês a mês
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* Parcelamentos abertos (Resumo): compras parceladas em andamento —
   quantas parcelas já foram, quantas faltam, quando termina e quanto
   já está comprometido nos próximos meses. As parcelas de faturas
   anteriores informadas à mão no cartão aparecem em linha separada,
   porque não estão nos lançamentos. Valores via fmt (olho de
   privacidade) e cores semânticas: laranja = sai/comprometido,
   verde-azulado = já pago, âmbar = atenção (vencida/manual). */
function OpenInstallmentsCard({ data }: { data: Dashboard }) {
  const { purchases, summary } = data.openInstallments;
  const monthMax = Math.max(1, ...summary.months.map((m) => m.amountCents));
  const hasManual = summary.manualPendingPreviousCents > 0;

  return (
    <section aria-label="Parcelamentos abertos" className="card min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="inline-flex min-w-0 items-center gap-2 text-base font-black tracking-tight">
          <Layers size={17} className="text-[var(--brand)]" /> Parcelamentos abertos
        </h2>
        {summary.openCount > 0 && (
          <span className="num rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-[11px] font-extrabold text-[var(--dim)]">
            {summary.openCount} compra{summary.openCount === 1 ? "" : "s"} em andamento
          </span>
        )}
      </div>

      {purchases.length === 0 && !hasManual ? (
        <div className="py-7 text-center">
          <Check size={22} className="mx-auto text-[var(--income)]" aria-hidden />
          <p className="mt-2 text-sm font-bold">Nenhum parcelamento em aberto</p>
          <p className="mx-auto mt-1 max-w-sm text-xs font-semibold text-[var(--dim)]">
            Quando você lançar uma compra parcelada, ela aparece aqui com
            quantas parcelas faltam e quando termina.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-[var(--radius)] bg-[var(--surface-alt)] p-3.5">
              <p className="eyebrow text-[var(--dim)]">Comprometido</p>
              <p className="num mt-1 text-xl font-semibold text-[var(--expense)]">
                {fmt(summary.totalCommittedCents)}
              </p>
              <p className="mt-0.5 text-[11px] font-semibold text-[var(--dim)]">
                em parcelas que ainda faltam
              </p>
            </div>
            <div className="rounded-[var(--radius)] bg-[var(--surface-alt)] p-3.5">
              <p className="eyebrow text-[var(--dim)]">Próxima parcela</p>
              <p className="num mt-1 text-xl font-semibold">
                {summary.nextDueDate ? dateKeyLabel(summary.nextDueDate) : "—"}
              </p>
              <p className="mt-0.5 text-[11px] font-semibold text-[var(--dim)]">
                {summary.nextDueDate ? dueLabel(summary.nextDueDate) : "sem vencimento"}
              </p>
            </div>
            <div className="rounded-[var(--radius)] bg-[var(--surface-alt)] p-3.5">
              <p className="eyebrow text-[var(--dim)]">Neste mês</p>
              <p className="num mt-1 text-xl font-semibold">
                {fmt(summary.months[0]?.amountCents ?? 0)}
              </p>
              <p className="mt-0.5 text-[11px] font-semibold text-[var(--dim)]">
                {summary.months[0]?.count ?? 0} parcela{(summary.months[0]?.count ?? 0) === 1 ? "" : "s"} comprometida{(summary.months[0]?.count ?? 0) === 1 ? "" : "s"}
              </p>
            </div>
            <div className="rounded-[var(--radius)] bg-[var(--surface-alt)] p-3.5">
              <p className="eyebrow text-[var(--dim)]">Vencidas</p>
              <p className={`num mt-1 text-xl font-semibold ${summary.overdueCents > 0 ? "text-[var(--warn)]" : ""}`}>
                {fmt(summary.overdueCents)}
              </p>
              <p className="mt-0.5 text-[11px] font-semibold text-[var(--dim)]">
                parcelas pendentes já vencidas
              </p>
            </div>
          </div>

          {purchases.length > 0 && (
            <div className="mt-5">
              <p className="eyebrow text-[var(--dim)]">Comprometido mês a mês · próximos 12 meses</p>
              {/* Celular: 12 meses numa fileira só espreme cada coluna a
                  ~27px e os rótulos de valor/mês se sobrepõem (print do
                  Gustavo, 01/01/2027). Duas fileiras de 6 dão ~48px por
                  mês e o valor vai arredondado no rótulo (exato no
                  title e nos cartões); do sm para cima volta a fileira
                  única de 12 com o valor completo. */}
              <div className="mt-2 pb-1">
                <div className="grid grid-cols-6 items-end gap-x-2 gap-y-4 sm:flex sm:gap-2" aria-label="Parcelas comprometidas por mês">
                  {summary.months.map((m, i) => (
                    <div key={m.month} className="flex min-w-0 flex-col items-center gap-1 sm:flex-1"
                      title={`${monthLabel(m.month)}: ${fmt(m.amountCents)}${m.count ? ` · ${m.count} parcela${m.count === 1 ? "" : "s"}` : ""}`}>
                      <span className="num whitespace-nowrap text-[10px] font-bold text-[var(--dim)]">
                        {m.amountCents > 0 ? (
                          <>
                            <span className="sm:hidden">{fmtChartShort(m.amountCents)}</span>
                            <span className="hidden sm:inline">{fmtShort(m.amountCents)}</span>
                          </>
                        ) : "—"}
                      </span>
                      <span className="chart-track flex h-16 w-full items-end justify-center">
                        <span className="chart-bar w-full max-w-9"
                          style={{
                            height: `${Math.max(3, (m.amountCents / monthMax) * 64)}px`,
                            background: m.amountCents > 0 ? "var(--expense)" : "var(--surface-alt)",
                            opacity: i === 0 || m.amountCents === 0 ? 1 : 0.45,
                          }} />
                      </span>
                      <span className={`whitespace-nowrap text-[10px] font-extrabold capitalize ${i === 0 ? "text-[var(--text)]" : "text-[var(--dim)]"}`}>
                        {monthShortLabel(m.month)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              {summary.beyond12MonthsCents > 0 && (
                <p className="num mt-1 text-[11px] font-semibold text-[var(--dim)]">
                  Depois desses 12 meses ainda restam {fmt(summary.beyond12MonthsCents)} em parcelas.
                </p>
              )}
            </div>
          )}

          {purchases.length > 0 ? (
            <ul className="mt-5 grid min-w-0 gap-3 xl:grid-cols-2">
              {purchases.map((buy) => (
                <li key={buy.id} className="min-w-0 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                    <span className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-full"
                      style={{ background: buy.categoryColor }} aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-extrabold">{buy.description}</span>
                    <span className="num text-sm font-semibold">{fmt(buy.totalCents)}</span>
                  </div>
                  <p className="mt-1 truncate text-xs font-semibold text-[var(--dim)]">
                    {buy.categoryName}
                    {buy.paymentMethod ? ` · ${buy.paymentMethod}` : ""}
                    {buy.cardLabel ? ` · ${buy.cardLabel}` : buy.cardName ? ` · ${buy.cardName}` : ""}
                  </p>

                  <div className="mt-3 flex items-baseline justify-between gap-2 text-xs font-bold">
                    <span className="num">
                      {buy.paidCount} de {buy.totalInstallments} pagas
                      <span className="text-[var(--dim)]"> · faltam {buy.remainingCount}</span>
                    </span>
                    <span className="num text-[var(--dim)]">
                      {buy.progressPct.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%
                    </span>
                  </div>
                  <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-[var(--surface-alt)]"
                    role="progressbar" aria-valuenow={Math.round(buy.progressPct)}
                    aria-valuemin={0} aria-valuemax={100}
                    aria-label={`${buy.description}: ${buy.paidCount} de ${buy.totalInstallments} parcelas pagas`}>
                    <span className="bar-fill block h-full rounded-full bg-[var(--income)]"
                      style={{ width: `${Math.min(100, buy.progressPct)}%` }} />
                  </span>

                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs sm:grid-cols-4">
                    <div>
                      <dt className="font-extrabold uppercase tracking-wide text-[var(--dim)]">Parcela</dt>
                      <dd className="num mt-0.5 font-semibold">{fmt(buy.monthlyCents)}/mês</dd>
                    </div>
                    <div>
                      <dt className="font-extrabold uppercase tracking-wide text-[var(--dim)]">Falta pagar</dt>
                      <dd className="num mt-0.5 font-semibold text-[var(--expense)]">{fmt(buy.remainingCents)}</dd>
                    </div>
                    <div>
                      <dt className="font-extrabold uppercase tracking-wide text-[var(--dim)]">Próxima</dt>
                      <dd className="num mt-0.5 font-semibold">
                        {dateKeyLabel(buy.nextDueDate)}
                        <span className={buy.overdueCount > 0 ? "text-[var(--warn)]" : "text-[var(--dim)]"}>
                          {" "}({dueLabel(buy.nextDueDate)})
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt className="font-extrabold uppercase tracking-wide text-[var(--dim)]">Termina em</dt>
                      <dd className="num mt-0.5 font-semibold">{dateKeyLabel(buy.lastInstallmentDate)}</dd>
                    </div>
                  </dl>
                  {buy.overdueCount > 0 && (
                    <p className="num mt-2.5 rounded-lg bg-[var(--amber-soft)] px-2.5 py-1.5 text-[11px] font-bold text-[var(--warn)]">
                      {buy.overdueCount} parcela{buy.overdueCount === 1 ? "" : "s"} vencida{buy.overdueCount === 1 ? "" : "s"} · {fmt(buy.overdueCents)}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-center text-sm font-semibold text-[var(--dim)]">
              Nenhuma compra parcelada lançada no painel em andamento.
            </p>
          )}

          {hasManual && (
            <div className="mt-4 rounded-[var(--radius)] border border-dashed border-[var(--amber)] bg-[var(--amber-soft)] p-4">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <p className="flex-1 text-sm font-extrabold text-[var(--warn)]">
                  Parcelas antigas fora do painel
                </p>
                <p className="num text-sm font-semibold">{fmt(summary.manualPendingPreviousCents)}</p>
              </div>
              <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
                Valor informado à mão nos cartões (faturas anteriores, sem
                lançamento no painel) — não entra no comprometido acima.
                Somando tudo: <span className="num font-bold text-[var(--text)]">{fmt(summary.grandTotalCommittedCents)}</span>.
              </p>
              <ul className="mt-2 space-y-1 text-xs font-bold">
                {summary.manualPendingPrevious.map((c) => (
                  <li key={c.cardId} className="flex items-baseline justify-between gap-2">
                    <span className="truncate">{c.cardName}</span>
                    <span className="num">{fmt(c.amountCents)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CategoriesPanel({ categories, onChanged, showNotice }: {
  categories: Category[]; onChanged: () => void; showNotice: (m: string) => void;
}) {
  const { token, user, requireLogin } = useAuth();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<TxType>("despesa");
  const [color, setColor] = useState(CORES[1] ?? "#D97706");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<Category | null>(null);

  const add = useMutation({
    mutationFn: () => api.addCategory({ token, type, name: name.trim(), color }),
    onSuccess: () => { setName(""); setError(""); onChanged(); showNotice("Categoria criada."); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível criar a categoria."),
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteCategory({ token, id }),
    onSuccess: () => { setConfirmDelete(null); onChanged(); showNotice("Categoria excluída."); },
    onError: (e) => showNotice(e instanceof Error ? e.message : "Não foi possível excluir."),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError("Dê um nome à categoria."); return; }
    add.mutate();
  };

  return (
    <section aria-label="Categorias" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-black tracking-tight">Categorias</h2>
        <button type="button" onClick={() => { if (!user) { requireLogin(); return; } setOpen(!open); }} aria-expanded={open}
          className="ml-auto inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-[var(--border)] px-3 py-1.5 text-xs font-extrabold sm:min-h-9">
          <Plus size={13} /> Nova categoria
        </button>
      </div>

      {open && (
        <form onSubmit={submit} className="mt-4 space-y-3 rounded-[var(--radius)] bg-[var(--surface-alt)] p-3.5 sm:p-4">
          <div className="flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs font-bold">
            {(["despesa", "receita"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setType(t)} aria-pressed={type === t}
                className={`min-h-11 flex-1 rounded-full px-3 py-1.5 capitalize ${type === t ? "bg-[var(--accent)] text-[var(--on-accent)]" : "text-[var(--dim)]"}`}>
                {t === "despesa" ? "Despesa" : "Receita"}
              </button>
            ))}
          </div>
          <label className="block text-xs font-extrabold text-[var(--dim)]">
            Nome
            <input {...FIELDS.addCategory.name} aria-label="Nome da categoria" value={name} onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Streaming, Academia…"
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm font-semibold text-[var(--text)] outline-none focus:border-[var(--brand)]" />
          </label>
          <div>
            <p className="text-xs font-extrabold text-[var(--dim)]">Cor</p>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {CORES.map((c) => (
                <button key={c} type="button" aria-label={`Cor ${c}`} aria-pressed={color === c} onClick={() => setColor(c)}
                  className={`grid h-11 min-h-11 w-11 place-items-center rounded-full ${color === c ? "ring-2 ring-[var(--text)] ring-offset-2 ring-offset-[var(--surface-alt)]" : ""}`}
                  style={{ background: c }} />
              ))}
            </div>
          </div>
          {error && <p role="alert" className="text-xs font-bold text-[var(--expense)]">{error}</p>}
          <button type="submit" disabled={add.isPending}
            className="w-full rounded-full bg-[var(--accent)] py-2.5 text-sm font-extrabold text-[var(--on-accent)] disabled:opacity-60">
            {add.isPending ? "Criando…" : "Criar categoria"}
          </button>
        </form>
      )}

      <div className="mt-4 grid gap-5 sm:grid-cols-2">
      {(["receita", "despesa"] as const).map((t) => (
        <div key={t}>
          <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">{t === "receita" ? "Receitas" : "Despesas"}</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {categories.filter((c) => c.type === t).map((c) => (
              <li key={c.id} className="inline-flex max-w-full items-center gap-1.5 break-words rounded-full border border-[var(--border)] py-1 pl-2.5 pr-1.5 text-xs font-bold">
                <span className="h-2 w-2 rounded-full" style={{ background: c.color }} aria-hidden />
                {c.name}
                {!c.isDefault && (
                  <button type="button" aria-label={`Excluir categoria ${c.name}`}
                    onClick={() => { if (!user) { requireLogin(); return; } setConfirmDelete(c); }}
                    className="grid h-11 min-h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:text-[var(--expense)] sm:h-10 sm:min-h-10 sm:w-10">
                    <X size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      </div>
      {confirmDelete && (
        <Modal title="Excluir categoria" onClose={() => setConfirmDelete(null)}>
          <p className="text-sm">
            Excluir a categoria <strong>{confirmDelete.name}</strong>?
            Se ela tiver lançamentos, o servidor não deixa excluir —
            mova ou exclua os lançamentos antes.
          </p>
          <div className="mt-5 flex gap-2">
            <button type="button" onClick={() => setConfirmDelete(null)}
              className="flex-1 rounded-full border border-[var(--border)] px-4 py-3 text-sm font-bold">
              Cancelar
            </button>
            <button type="button" disabled={remove.isPending}
              onClick={() => remove.mutate(confirmDelete.id)}
              className="flex-1 rounded-full bg-[var(--expense)] px-4 py-3 text-sm font-extrabold text-[var(--on-expense)] disabled:opacity-50">
              {remove.isPending ? "Excluindo…" : "Excluir categoria"}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

/* Ações secundárias fora do cabeçalho: só os botões principais ficam
   visíveis (Novo lançamento, abas e Entrar); o resto vive aqui, agrupado.
   Permissões iguais às de antes — visitante que tenta escrever cai no
   login pelas mesmas funções openImport/openBulkDelete/openExport. */

/* App Android conforme o contexto: dentro do APK, "Verificar
   atualização do app" pergunta ao PRÓPRIO SITE qual é a versão mais
   recente (apk-N, versionCode = N) e compara com a versão instalada
   via plugin App do Capacitor. Fora do APK, só o navegador de um
   celular Android mostra "Baixar o aplicativo (APK)", baixando de
   /baixar-apk, no domínio do site; no PC (e em outros aparelhos)
   nenhum dos dois itens aparece. Quem busca o arquivo lá fora é o
   servidor — o aparelho de quem baixa nunca sai do site, o que
   passa mais confiança para quem não conhece o serviço onde o
   arquivo fica guardado. A consulta/download só acontece ao tocar. */

/* Detecção do app nativo (Capacitor): a ponte nativa é injetada pelo
   APK antes da página carregar. Sinais, do mais confiável ao reserva:
   isNativePlatform(), getPlatform() android/ios e o plugin App.
   No navegador nenhum deles existe (getPlatform seria "web"). */
type CapacitorBridge = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: { App?: { getInfo?: () => Promise<{ version?: string; build?: string }> } };
};
function capacitorBridge(): CapacitorBridge | undefined {
  return (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
}
function isNativeApp(): boolean {
  const cap = capacitorBridge();
  if (!cap) return false;
  try {
    if (cap.isNativePlatform?.()) return true;
    const platform = cap.getPlatform?.();
    if (platform === "android" || platform === "ios") return true;
  } catch { /* ponte parcial: cai para o plugin */ }
  return typeof cap.Plugins?.App?.getInfo === "function";
}
/* Navegador de celular Android (fora do APK): userAgentData quando
   existe (platform + mobile); senão, o user agent clássico precisa
   dizer Android E Mobile — assim PC, tablet e iPhone ficam fora. */
function isAndroidMobileBrowser(): boolean {
  const uaData = (navigator as Navigator & {
    userAgentData?: { mobile?: boolean; platform?: string };
  }).userAgentData;
  if (uaData?.platform && typeof uaData.mobile === "boolean") {
    return /^android$/i.test(uaData.platform) && uaData.mobile;
  }
  const ua = navigator.userAgent ?? "";
  return /Android/i.test(ua) && /Mobile/i.test(ua);
}
/* Confirma na montagem (com algumas retentativas curtas, caso a
   ponte injete um instante depois). O estado inicial já lê a ponte:
   dentro do APK o item certo aparece de cara, sem piscar o download;
   no navegador, quem decide é isAndroidMobileBrowser(). */
function useIsNativeApp(): boolean {
  const [native, setNative] = useState(() => isNativeApp());
  useEffect(() => {
    if (isNativeApp()) { setNative(true); return; }
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (isNativeApp()) { setNative(true); window.clearInterval(timer); }
      else if (tries >= 10) window.clearInterval(timer);
    }, 300);
    return () => window.clearInterval(timer);
  }, []);
  return native;
}
type AppUpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "error"; message: string }
  | { kind: "done"; latest: number; downloadUrl: string | null; installed: number | null; installedName: string | null };

function AppUpdateItem({ itemClass, hintClass }: { itemClass: string; hintClass: string }) {
  const native = useIsNativeApp();
  const [state, setState] = useState<AppUpdateState>({ kind: "idle" });
  if (!native) {
    if (!isAndroidMobileBrowser()) return null;
    return (
      <a href="/baixar-apk"
        className={itemClass}>
        <Download size={18} className="shrink-0 text-[var(--brand)]" />
        <span>Baixar o aplicativo (APK)<span className={hintClass}>Última versão publicada; depois abra o arquivo e confirme a instalação</span></span>
      </a>
    );
  }
  const check = async () => {
    setState({ kind: "checking" });
    try {
      let installed: number | null = null;
      let installedName: string | null = null;
      const cap = capacitorBridge();
      if (cap?.Plugins?.App?.getInfo) {
        try {
          const info = await cap.Plugins.App.getInfo();
          const build = Number.parseInt(info.build ?? "", 10);
          if (Number.isFinite(build)) installed = build;
          installedName = info.version ?? null;
        } catch { /* fora do app ou plugin ausente: segue sem versão instalada */ }
      }
      const res = await fetch("/api/apk?info=1", {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new Error(`o site respondeu ${res.status}`);
      const info = (await res.json()) as { latest?: number; downloadPath?: string };
      if (!Number.isSafeInteger(info.latest) || (info.latest ?? 0) <= 0) {
        throw new Error("versão mais recente não reconhecida");
      }
      setState({ kind: "done", latest: info.latest as number, downloadUrl: info.downloadPath ?? "/baixar-apk", installed, installedName });
    } catch (e) {
      setState({ kind: "error", message: e instanceof Error ? e.message : "Falha ao consultar o site" });
    }
  };
  const hint = state.kind === "checking" ? "Consultando a última versão…"
    : state.kind === "error" ? `Não consegui verificar agora (${state.message}). Toque para tentar de novo.`
    : state.kind === "done"
      ? state.installed === null
        ? `Versão mais recente do app: 1.${state.latest} (APK ${state.latest}).`
        : state.latest > state.installed
          ? `Tem atualização: você está na 1.${state.installed} e a mais recente é a 1.${state.latest}. Baixe e instale por cima — seus dados ficam no servidor.`
          : `Você já está na versão mais recente do app (1.${state.installed}).`
      : "Compara a versão instalada com a última publicada e oferece o download";
  return (
    <div className="space-y-2">
      <button type="button" onClick={check} disabled={state.kind === "checking"} className={itemClass}>
        <RefreshCw size={18} className={`shrink-0 text-[var(--brand)] ${state.kind === "checking" ? "animate-spin" : ""}`} />
        <span>Verificar atualização do app<span className={hintClass}>{hint}</span></span>
      </button>
      {state.kind === "done" && state.downloadUrl && (state.installed === null || state.latest > state.installed) && (
        <a href={state.downloadUrl} target="_blank" rel="noopener noreferrer"
          className="flex min-h-12 w-full items-center gap-3 rounded-2xl bg-[var(--brand)] px-4 py-3 text-left text-sm font-extrabold text-[var(--on-brand)]">
          <Download size={18} className="shrink-0" />
          <span>Baixar o Meryw 1.{state.latest} (APK)<span className="block text-xs font-semibold opacity-80">Abre o download; depois é só abrir o arquivo e confirmar a instalação</span></span>
        </a>
      )}
    </div>
  );
}

function ActionsModal({ user, view, onClose, onNavigate, onQuick, onReport, onImport, onStatement, onBulkDelete, onExport, onAdmin, onTickets, onPlan, onProfile, onAccount, onNews, onAchievements, onLogout, onFeature, onCommand, onQuickActions, onTour, onAppearance, onFocus, focusMode, onCustomize }: {
  user: AuthUser; view: string; onClose: () => void;
  onNavigate: (v: "resumo" | "ano") => void;
  onQuick: () => void; onReport: () => void;
  onImport: () => void; onStatement: () => void; onBulkDelete: () => void; onExport: () => void;
  onAdmin: () => void; onTickets: () => void; onPlan: () => void;
  onProfile: () => void; onAccount: () => void;
  onNews: () => void; onAchievements: () => void; onLogout: () => void;
  onFeature: (f: "split" | "subscriptions" | "simulator" | "trips" | "genericImport" | "insights" | "central" | "organizacao" | "expansao") => void;
  onCommand: () => void; onQuickActions: () => void; onTour: () => void;
  onAppearance: () => void; onFocus: () => void; focusMode: boolean;
  onCustomize: () => void;
}) {
  const item = "flex h-full min-h-12 w-full items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 text-left text-sm font-extrabold hover:border-[var(--brand)] sm:px-4 [&>span]:min-w-0";
  const hint = "block text-xs font-semibold text-[var(--dim)]";
  const group = "text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]";
  return (
    <Modal title="Mais ações" onClose={onClose} widthClass="sm:max-w-3xl lg:max-w-4xl">
      <div className="space-y-5">
        <div className="space-y-2 sm:hidden">
          <p className={group}>Seções</p>
          <button type="button" onClick={() => onNavigate("resumo")} className={item} aria-pressed={view === "resumo"}>
            <Gauge size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Resumo<span className={hint}>Indicadores, patrimônio, faturas, parcelamentos e gráficos</span></span>
          </button>
          <button type="button" onClick={() => onNavigate("ano")} className={item} aria-pressed={view === "ano"}>
            <CalendarRange size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Ano em revista<span className={hint}>O fechamento do ano, mês a mês</span></span>
          </button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <p className={`${group} sm:col-span-2`}>Lançamentos</p>
          <button type="button" onClick={onQuick} className={item}>
            <Zap size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Lançamento rápido por texto<span className={hint}>Digite “99 food 45,90 pix” e o painel preenche o formulário</span></span>
          </button>
          <button type="button" onClick={onReport} className={item}>
            <FileText size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Relatório para imprimir (PDF)<span className={hint}>Resumo do mês ou do ano, categorias, caixinhas e faturas</span></span>
          </button>
          <button type="button" onClick={onImport} className={item}>
            <Upload size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Importar lançamentos<span className={hint}>Arquivo JSON com seu histórico; reimportar atualiza sem duplicar</span></span>
          </button>
          <button type="button" onClick={onStatement} className={item}>
            <Receipt size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Importar fatura/extrato (CSV)<span className={hint}>Nubank ou Itaú: confere o que já está lançado e importa só o que falta</span></span>
          </button>
          <button type="button" onClick={() => onFeature("genericImport")} className={item}>
            <Camera size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Importar foto, extrato ou planilha<span className={hint}>Comprovante de qualquer banco, CSV, OFX, XLSX ou PDF — lido no aparelho, com revisão</span></span>
          </button>
          <button type="button" onClick={() => onFeature("split")} className={item}>
            <Users size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Dividir conta<span className={hint}>Divida com outra pessoa pelo @; ela aceita ou recusa pela notificação</span></span>
          </button>
          <button type="button" onClick={() => onFeature("central")} className={item}>
            <Gauge size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Central financeira<span className={hint}>Resumo semanal/mensal, previsão de saldo, comparador, mapa do dinheiro, orçamento inteligente, metas com marcos, radar e alertas</span></span>
          </button>
          <button type="button" onClick={() => onFeature("organizacao")} className={item}>
            <Layers size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Organização avançada<span className={hint}>Lixeira de 30 dias, modelos, regras automáticas, comprovantes privados, lembretes, família/casal, grupos com acerto, objetivos a dois, histórico, assistente, ajuda, status e exportação premium</span></span>
          </button>
          <button type="button" onClick={() => onFeature("expansao")} className={item}>
            <Sparkles size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Expansão Meryw<span className={hint}>Calculadoras, cartões e milhas, viagem, compras e preços, carro, casa, desafios, patrimônio, carteira e proventos, IR, MEI, clientes, humor e retrospectiva</span></span>
          </button>
          <button type="button" onClick={() => onFeature("subscriptions")} className={item}>
            <Repeat size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Radar de assinaturas<span className={hint}>Recorrências, aumento de preço, próximas cobranças e ajuda para cancelar</span></span>
          </button>
          <button type="button" onClick={() => onFeature("simulator")} className={item}>
            <TrendingUp size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Simuladores avançados<span className={hint}>Guardar, compra parcelada, objetivo, quitar dívida e impacto no orçamento</span></span>
          </button>
          <button type="button" onClick={() => onFeature("insights")} className={item}>
            <Sparkles size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Novidades para você<span className={hint}>Termômetro de liberdade, cofre do quase comprei, previsão de fatura, vazamentos, desafio a dois, cápsula do tempo, modo salário, dia perfeito, preço em horas de vida e árvore do patrimônio</span></span>
          </button>
          <button type="button" onClick={() => onFeature("trips")} className={item}>
            <Plane size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Modo viagem<span className={hint}>Orçamento da viagem separado, com gasto e restante</span></span>
          </button>
          <button type="button" onClick={onExport} className={item}>
            <Download size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Exportar planilha<span className={hint}>Excel ou CSV do mês aberto ou de todo o histórico</span></span>
          </button>
          <button type="button" onClick={onBulkDelete} className={`${item} hover:border-[var(--expense)] hover:text-[var(--expense)]`}>
            <Trash2 size={18} className="shrink-0 text-[var(--expense)]" />
            <span>Excluir em massa<span className={hint}>Filtrar e apagar vários lançamentos de uma vez, com prévia</span></span>
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <p className={`${group} sm:col-span-2`}>Seu painel, do seu jeito</p>
          <button type="button" onClick={onCommand} className={item}>
            <Command size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Buscar no Meryw<span className={hint}>Lançamento, caixinha, cartão, tela ou ação · Ctrl+K</span></span>
          </button>
          <button type="button" onClick={onQuickActions} className={item}>
            <Zap size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Ações rápidas<span className={hint}>Pix, fatura, dividir, importar e simular num toque</span></span>
          </button>
          <button type="button" onClick={onCustomize} className={item}>
            <LayoutGrid size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Personalizar painel<span className={hint}>Arrastar, esconder e reordenar os blocos</span></span>
          </button>
          <button type="button" onClick={onFocus} className={item} aria-pressed={focusMode}>
            <Focus size={18} className="shrink-0 text-[var(--brand)]" />
            <span>{focusMode ? "Sair do modo foco" : "Modo foco"}<span className={hint}>Só saldo, próximo vencimento e meta principal</span></span>
          </button>
          <button type="button" onClick={onAppearance} className={item}>
            <Accessibility size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Tema e acessibilidade<span className={hint}>Claro, escuro, texto maior, contraste e menos animação</span></span>
          </button>
          <button type="button" onClick={onTour} className={item}>
            <Play size={18} className="shrink-0 text-[var(--brand)]" />
            <span>Ver o tour<span className={hint}>Passeio guiado pelas telas principais, pulável</span></span>
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <p className={`${group} sm:col-span-2`}>Conta</p>
          {user ? (
            <>
              <p className="rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm sm:col-span-2">
                <span className="flex flex-wrap items-center gap-2 font-black">
                  <span>{user.name}{user.username ? ` (@${user.username})` : ""}{user.role === "admin" ? " · admin" : ""}</span>
                  {(user as typeof user & ProfileExtras).verified && <VerifiedBadge />}
                </span>
                <span className="block break-words text-xs font-semibold text-[var(--dim)]">{user.email}</span>
              </p>
              <button type="button" onClick={onProfile} className={item}>
                <Users size={18} className="shrink-0 text-[var(--brand)]" />
                <span>Meu perfil e membros<span className={hint}>Seu perfil de membro e os perfis públicos de outros membros</span></span>
              </button>
              <button type="button" onClick={onAccount} className={item}>
                <Wrench size={18} className="shrink-0 text-[var(--brand)]" />
                <span>Configurações da conta<span className={hint}>Nome, @, visibilidade do perfil, senha, 2FA, sessões e passkey</span></span>
              </button>
              <button type="button" onClick={onTickets} className={item}>
                <Ticket size={18} className="shrink-0 text-[var(--brand)]" />
                <span>Suporte · tickets<span className={hint}>Abrir chamado, conversar com o admin e acompanhar</span></span>
              </button>
              <button type="button" onClick={onPlan} className={item}>
                <Crown size={18} className="shrink-0 text-[var(--brand)]" />
                <span>Meu plano<span className={hint}>Comparar planos e aplicar cupom ou licença num campo só</span></span>
              </button>
              <button type="button" onClick={onNews} className={item}>
                <Newspaper size={18} className="shrink-0 text-[var(--brand)]" />
                <span>Avisos<span className={hint}>Novidades e comunicados da administração</span></span>
              </button>
              <button type="button" onClick={onAchievements} className={item}>
                <Trophy size={18} className="shrink-0 text-[var(--brand)]" />
                <span>Conquistas e metas<span className={hint}>Seu progresso, conquistas desbloqueadas e metas de economia</span></span>
              </button>
              {user.role === "admin" && (
                <button type="button" onClick={onAdmin} className={item} aria-pressed={view === "admin"}>
                  <ShieldCheck size={18} className="shrink-0 text-[var(--brand)]" />
                  <span>{view === "admin" ? "Voltar ao painel" : "Painel admin"}
                    <span className={hint}>{view === "admin" ? "Sair da administração de contas" : "Registros, limite de contas e usuários"}</span>
                  </span>
                </button>
              )}
              <AppUpdateItem itemClass={item} hintClass={hint} />
              <button type="button" onClick={onLogout} className={item}>
                <LogOut size={18} className="shrink-0 text-[var(--brand)]" />
                <span>Sair<span className={hint}>Encerra a sessão neste aparelho</span></span>
              </button>
            </>
          ) : (
            <>
              <p className="rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm font-semibold text-[var(--dim)] sm:col-span-2">
                Você não está logado. Importar, exportar e excluir pedem login — é só tocar numa ação acima.
              </p>
              <AppUpdateItem itemClass={item} hintClass={hint} />
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* Pilha de modais abertos: só o do topo responde a Escape/Tab.
   Cada entrada chama o onClose MAIS RECENTE (ref), não o da montagem.
   O overflow do body é guardado uma vez, pelo primeiro modal, e
   restaurado pelo último a fechar — fechar fora de ordem (pai antes
   do filho) não deixa a página travada sem rolagem. */
const modalStack: Array<{ close: () => void }> = [];
let modalSavedOverflow: string | null = null;
export function Modal({ title, onClose, wide = false, widthClass, children }: { title: string; onClose: () => void; wide?: boolean; widthClass?: string; children: ReactNode }) {
  // Portal no body: um ancestral com backdrop-filter/transform/animação
  // (ex.: cabeçalho com backdrop-blur, .view-enter) vira o bloco contentor
  // do fixed e o modal fica preso/deslocado na caixa desse ancestral.
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const entry = { close: () => onCloseRef.current() };
    modalStack.push(entry);
    if (modalSavedOverflow === null) {
      modalSavedOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement : null;
    const panel = panelRef.current;
    // Foco entra no modal (sem roubar de um campo com autoFocus).
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== entry) return;
      if (e.key === "Escape") {
        // Dropdown aberto já tratou o Escape (preventDefault): só ele fecha.
        if (!e.defaultPrevented) entry.close();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const focusables = [...panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])',
      )].filter((el) => el.getClientRects().length > 0);
      if (focusables.length === 0) {
        e.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panel || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      const i = modalStack.indexOf(entry);
      if (i >= 0) modalStack.splice(i, 1);
      if (modalStack.length === 0 && modalSavedOverflow !== null) {
        document.body.style.overflow = modalSavedOverflow;
        modalSavedOverflow = null;
      }
      window.removeEventListener("keydown", onKey);
      // Devolve o foco a quem abriu (se ainda estiver na tela).
      if (previouslyFocused && previouslyFocused !== document.body
        && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panelRef} tabIndex={-1} className={`modal-panel flex max-h-[94dvh] w-full ${widthClass ?? (wide ? "max-w-2xl" : "max-w-md")} flex-col overflow-hidden rounded-t-3xl bg-[var(--surface)] sm:rounded-3xl`}>
        <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3 sm:px-5">
          <h2 className="min-w-0 flex-1 break-words text-lg font-black leading-tight tracking-tight">{title}</h2>
          <button type="button" aria-label="Fechar" onClick={onClose} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--surface-alt)]">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-2 sm:px-5 sm:pb-5">
          {children}
        </div>
      </div>
    </div>, document.body);
}

/* Step-up na interface: ação sensível (passkey/backup) pede a senha
   da conta num modal antes de executar. A confirmação vale 10
   minutos no servidor (mesma sessão), então a tela lembra o prazo
   localmente e não pede de novo dentro da janela; se o servidor
   disser que a confirmação venceu (relógio diferente, outra aba),
   o modal reabre e a ação é tentada de novo com a senha digitada.
   Senha errada mantém o modal aberto com o erro, sem executar nada. */
const STEP_UP_WINDOW_MS = 10 * 60 * 1000;
const STEP_UP_REQUIRED_TEXT = "Confirme a senha da sua conta";

export function useStepUp() {
  const [validUntil, setValidUntil] = useState(0);
  const [pending, setPending] = useState<{
    title: string;
    description: string;
    run: (stepUpPassword?: string) => Promise<unknown>;
  } | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const request = (
    title: string, description: string,
    run: (stepUpPassword?: string) => Promise<unknown>,
  ) => {
    setError("");
    if (Date.now() < validUntil) {
      // Dentro da janela: executa sem pedir; se o servidor recusar
      // por confirmação vencida, reabre o modal para tentar de novo.
      run(undefined).catch((e: unknown) => {
        if (e instanceof Error && e.message.startsWith(STEP_UP_REQUIRED_TEXT)) {
          setValidUntil(0);
          setPassword("");
          setPending({ title, description, run });
        }
        // Outros erros já foram mostrados pela própria ação (onError).
      });
      return;
    }
    setPassword("");
    setPending({ title, description, run });
  };

  const confirm = async () => {
    if (!pending || !password || busy) return;
    setBusy(true);
    setError("");
    try {
      await pending.run(password);
      setValidUntil(Date.now() + STEP_UP_WINDOW_MS);
      setPending(null);
      setPassword("");
    } catch (e) {
      setError(e instanceof Error
        ? e.message : "Não foi possível concluir. Tente de novo.");
    } finally {
      setBusy(false);
    }
  };

  const element = pending ? (
    <Modal title={pending.title} onClose={() => { if (!busy) setPending(null); }}>
      <form onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
        <p className="text-sm font-semibold text-[var(--dim)]">
          {pending.description}
        </p>
        <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
          Para proteger a conta, confirme a sua senha. A confirmação
          vale por 10 minutos nesta sessão.
        </p>
        <label className="mt-4 block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
          Senha da sua conta
          <input aria-label="Senha da sua conta" type="password"
            autoComplete="current-password" autoFocus
            value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder="Sua senha"
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 text-base font-semibold outline-none focus:border-[var(--brand)]" />
        </label>
        {error && (
          <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">
            {error}
          </p>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="submit" disabled={busy || !password}
            className="rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
            {busy ? "Confirmando…" : "Confirmar e continuar"}
          </button>
          <button type="button" disabled={busy}
            onClick={() => setPending(null)}
            className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold disabled:opacity-60">
            Cancelar
          </button>
        </div>
      </form>
    </Modal>
  ) : null;

  return { request, element };
}

function TransactionForm({ month, categories, editing, initial = null, suggestions, onClose, onSaved }: {
  month: string; categories: Category[]; editing: Tx | null;
  /** Pré-preenchimento do lançamento rápido por texto (editável). */
  initial?: QuickEntryResult | null;
  suggestions: Dashboard["descriptionSuggestions"];
  onClose: () => void; onSaved: (msg: string) => void;
}) {
  const { token } = useAuth();
  const [type, setType] = useState<TxType>(editing?.type ?? initial?.type ?? "despesa");
  const [amount, setAmount] = useState(
    editing ? centsToInput(editing.amountCents)
      : initial?.amountCents ? centsToInput(initial.amountCents) : "");
  const [date, setDate] = useState(editing?.date ?? initial?.date
    ?? (month === currentMonth() ? todayStr() : `${month}-01`));
  const [categoryId, setCategoryId] = useState<number | null>(
    editing?.categoryId ?? initial?.categoryId ?? null);
  const [description, setDescription] = useState(editing?.description ?? initial?.description ?? "");
  const [recurring, setRecurring] = useState(editing?.recurring ?? false);
  const [status, setStatus] = useState<TxStatus>(editing?.status ?? initial?.status ?? "pago");
  const [parcelado, setParcelado] = useState(
    !editing && (initial?.installments ?? 1) > 1);
  // String até o submit: como número, apagar voltava para 2 na hora.
  const [installments, setInstallments] = useState(
    String(initial?.installments ?? 2));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | "">(
    editing?.paymentMethod ?? initial?.paymentMethod ?? "");
  const [cardLabel, setCardLabel] = useState(editing?.cardLabel ?? initial?.cardLabel ?? "");
  const [caixinhaId, setCaixinhaId] = useState<number | null>(
    editing?.caixinhaId ?? initial?.caixinhaId ?? null);
  // Pergunta obrigatória sem pré-marcação; editando um lançamento que
  // já tinha caixinha, a resposta dele vem escolhida.
  const [sourceAnswer, setSourceAnswer] = useState<"unanswered" | "nao" | number>(
    editing?.sourceCaixinhaId ?? initial?.sourceCaixinhaId ?? "unanswered");
  const [sourcePartial, setSourcePartial] = useState(
    editing?.sourceCaixinhaCents != null
      ? centsToInput(editing.sourceCaixinhaCents) : "");
  const sourceCaixinhaId = typeof sourceAnswer === "number" ? sourceAnswer : null;
  const [tripId, setTripId] = useState<number | null>(editing?.tripId ?? null);
  const tripsQuery = useQuery({
    queryKey: ["trips"], queryFn: () => api.tripsList({ token }), enabled: !!token,
  });
  const [error, setError] = useState("");
  // Sugestão automática: ao digitar uma descrição conhecida, categoria e
  // forma de pagamento mais usadas são preenchidas — sem sobrescrever o
  // que a pessoa já escolheu na mão neste formulário.
  const [categoryTouched, setCategoryTouched] = useState(editing !== null || initial !== null);
  const [paymentTouched, setPaymentTouched] = useState(editing !== null || initial !== null);
  const [suggestionHint, setSuggestionHint] = useState(
    initial && initial.detected.length
      ? `Detectado do texto: ${initial.detected.join(" · ")}. Confira e ajuste se precisar.`
      : "");
  const normalizeDesc = (v: string) =>
    v.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const applySuggestion = (rawDescription: string, forType: TxType) => {
    const needle = normalizeDesc(rawDescription);
    if (needle.length < 3) { setSuggestionHint(""); return; }
    const candidates = suggestions
      .filter((sg) => sg.type === forType)
      .map((sg) => ({ sg, key: normalizeDesc(sg.description) }))
      .filter(({ key }) => key === needle || key.startsWith(needle) || needle.startsWith(key)
        || key.includes(needle) || needle.includes(key))
      .sort((a, b) => {
        const score = (k: string) => (k === needle ? 3 : k.startsWith(needle) || needle.startsWith(k) ? 2 : 1);
        return score(b.key) - score(a.key) || b.sg.count - a.sg.count;
      });
    const best = candidates[0]?.sg;
    if (!best) { setSuggestionHint(""); return; }
    const cat = categories.find((c) => c.id === best.categoryId && c.type === forType);
    let applied = false;
    if (cat && !categoryTouched) { setCategoryId(cat.id); applied = true; }
    if (best.paymentMethod && !paymentTouched) {
      setPaymentMethod(best.paymentMethod);
      setCardLabel(best.cardLabel ?? "");
      applied = true;
    }
    setSuggestionHint(applied && cat
      ? `Sugerido pelo seu histórico: ${cat.name}${best.paymentMethod ? ` · ${best.paymentMethod}${best.cardLabel ? ` (${best.cardLabel})` : ""}` : ""}.`
      : "");
  };
  const queryClient = useQueryClient();

  const options = categories.filter((c) => c.type === type);
  const selectedCategory = categoryId !== null && options.some((c) => c.id === categoryId)
    ? categoryId : (options[0]?.id ?? null);
  // Investimentos vinculado a uma caixinha: despesa é aporte (soma no
  // saldo dela) e receita é resgate (subtrai), automaticamente ao salvar.
  const isInvestimentos = options.find((c) => c.id === selectedCategory)
    ?.name.trim().toLowerCase() === "investimentos";
  // Pix pago com dinheiro da caixinha: pergunta a origem (fora de
  // Investimentos, onde o vínculo já é aporte/resgate).
  const isPixFromCaixinha = paymentMethod === "Pix" && !isInvestimentos;
  const caixinhasQuery = useQuery({
    queryKey: ["caixinhas", token ? "auth" : "publico"],
    queryFn: () => api.listCaixinhas({ token }),
    enabled: (isInvestimentos || isPixFromCaixinha) && !!token,
  });
  const caixinhaOptions = caixinhasQuery.data?.caixinhas ?? [];
  const amountCents = parseAmountToCents(amount);
  const installmentsNum = /^\d{1,2}$/.test(installments.trim())
    ? Number(installments) : NaN;
  // Distribuição real das parcelas (igual ao servidor): o resto de
  // centavos vai nas primeiras — 100/3 é 33,34 + 33,33 + 33,33,
  // não "3x de 33,33" (que somaria 99,99).
  const installmentLabel = parcelado && amountCents !== null
    && installmentsNum >= 2
    ? (() => {
        const base = Math.floor(amountCents / installmentsNum);
        const remainder = amountCents - base * installmentsNum;
        return remainder === 0
          ? `${installmentsNum}x de ${fmt(base)}`
          : `${remainder}x de ${fmt(base + 1)} + ${installmentsNum - remainder}x de ${fmt(base)}`;
      })()
    : null;

  const save = useMutation({
    mutationFn: async (cents: number) => {
      if (selectedCategory === null) throw new Error("Escolha uma categoria.");
      const payment = {
        paymentMethod: paymentMethod === "" ? null : paymentMethod,
        cardLabel: isCardPayment(paymentMethod) && cardLabel.trim() ? cardLabel.trim() : null,
        caixinhaId: isInvestimentos ? caixinhaId : null,
        sourceCaixinhaId: isPixFromCaixinha ? sourceCaixinhaId : null,
        sourceCaixinhaCents: isPixFromCaixinha && sourceCaixinhaId !== null
          && sourcePartial.trim() ? parseAmountToCents(sourcePartial) : null,
        tripId,
      };
      if (editing) {
        await api.updateTransaction({
          token, id: editing.id, type, amountCents: cents, date,
          categoryId: selectedCategory, description: description.trim(), recurring, status,
          ...payment,
        });
        return "Lançamento atualizado.";
      }
      const r = await api.addTransaction({
        token, type, amountCents: cents, date, categoryId: selectedCategory,
        description: description.trim(), recurring: parcelado ? false : recurring,
        status, installments: parcelado ? installmentsNum : 1,
        ...payment,
      });
      if (parcelado && r.created > 1) return `Compra parcelada em ${r.created}x criada — as parcelas entram como pendentes nos próximos meses.`;
      if (recurring && r.created > 1) return `Recorrência criada para os próximos ${r.created} meses (os seguintes ficam pendentes até você baixar).`;
      return status === "pendente" ? "Conta lançada como pendente." : "Lançamento salvo.";
    },
    onSuccess: (msg) => {
      queryClient.invalidateQueries({ queryKey: ["caixinhas"] });
      onSaved(msg);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar. Tente de novo."),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseAmountToCents(amount);
    if (cents === null) { setError("Informe um valor válido, por exemplo 250,00."); return; }
    if (!date) { setError("Escolha a data do lançamento."); return; }
    if (selectedCategory === null) { setError("Escolha uma categoria."); return; }
    if (isPixFromCaixinha && !caixinhasQuery.isSuccess) {
      setError(caixinhasQuery.isError
        ? "Não foi possível carregar suas caixinhas para responder a pergunta. Tente de novo."
        : "Carregando suas caixinhas… aguarde para responder a pergunta.");
      if (caixinhasQuery.isError) void caixinhasQuery.refetch();
      return;
    }
    if (isPixFromCaixinha && caixinhaOptions.length > 0
      && sourceAnswer === "unanswered") {
      setError(type === "despesa"
        ? "Responda se esse Pix saiu de alguma caixinha."
        : "Responda se esse Pix recebido foi para alguma caixinha.");
      return;
    }
    if (isPixFromCaixinha && sourceCaixinhaId !== null && sourcePartial.trim()) {
      const partial = parseAmountToCents(sourcePartial);
      if (partial === null || partial > cents) {
        setError(type === "despesa"
          ? "Quanto saiu da caixinha precisa ser maior que zero e no máximo o valor do Pix — ou deixe vazio para o valor inteiro."
          : "Quanto foi para a caixinha precisa ser maior que zero e no máximo o valor do Pix — ou deixe vazio para o valor inteiro.");
        return;
      }
    }
    if (parcelado && !(installmentsNum >= 2 && installmentsNum <= 48)) {
      setError("Informe o número de parcelas, de 2 a 48.");
      return;
    }
    setError("");
    save.mutate(cents);
  };

  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";

  return (
    <Modal title={editing ? "Editar lançamento" : "Novo lançamento"} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de lançamento">
          <button type="button" aria-pressed={type === "despesa"} onClick={() => setType("despesa")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-sm font-black ${type === "despesa" ? "border-[var(--expense)] bg-[var(--expense)] text-[var(--on-expense)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
            <ArrowDownRight size={16} /> Despesa
          </button>
          <button type="button" aria-pressed={type === "receita"} onClick={() => setType("receita")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-sm font-black ${type === "receita" ? "border-[var(--income)] bg-[var(--income)] text-[var(--on-income)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
            <ArrowUpRight size={16} /> Receita
          </button>
        </div>

        <label className={labelCls}>
          {parcelado && !editing ? "Valor total da compra (R$)" : "Valor (R$)"}
          <input aria-label="Valor em reais" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
            placeholder="0,00" autoFocus={!editing}
            className={`${inputCls} num text-2xl font-semibold`} />
        </label>

        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Status do lançamento">
          <button type="button" aria-pressed={status === "pago"} onClick={() => setStatus("pago")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-extrabold ${status === "pago" ? "border-[var(--income)] bg-[var(--income)] text-[var(--on-income)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
            <Check size={15} /> {type === "receita" ? "Já recebi" : "Já paguei"}
          </button>
          <button type="button" aria-pressed={status === "pendente"} onClick={() => setStatus("pendente")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-extrabold ${status === "pendente" ? "border-[var(--amber)] bg-[var(--amber)] text-[var(--on-amber)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
            <CalendarClock size={15} /> {type === "receita" ? "A receber" : "A pagar"}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
          <label className={labelCls}>
            {status === "pendente" ? "Vencimento" : "Data"}
            <input aria-label={status === "pendente" ? "Data de vencimento" : "Data do lançamento"} type="date"
              value={date} onChange={(e) => setDate(e.target.value)} className={`${inputCls} num`} />
          </label>
          <label className={labelCls}>
            Categoria
            <Dropdown ariaLabel="Categoria" value={selectedCategory ?? ""}
              onChange={(v) => { setCategoryId(Number(v)); setCategoryTouched(true); }} className={inputCls}
              options={options.map((c) => ({ value: String(c.id), label: c.name }))} />
          </label>
        </div>

        {(tripsQuery.data?.trips.length ?? 0) > 0 && (
          <label className={labelCls}>
            Viagem (opcional)
            <Dropdown ariaLabel="Viagem vinculada" value={tripId ?? ""}
              onChange={(v) => setTripId(v === "" ? null : Number(v))}
              className={inputCls}
              options={[{ value: "", label: "Nenhuma viagem" },
                ...(tripsQuery.data?.trips ?? []).map((t) => ({
                  value: String(t.id), label: t.destination ? `${t.name} · ${t.destination}` : t.name,
                }))]} />
          </label>
        )}

        {isInvestimentos && (
          <div>
            <label className={labelCls}>
              Caixinha (opcional)
              <Dropdown ariaLabel="Caixinha vinculada" value={caixinhaId ?? ""}
                onChange={(v) => setCaixinhaId(v === "" ? null : Number(v))}
                className={inputCls}
                options={[{ value: "", label: "Nenhuma — não mexer em caixinha" },
                  ...caixinhaOptions.map((c) => ({
                    value: String(c.id), label: `${c.name} · ${fmt(c.estimatedGrossCents)}`,
                  }))]} />
            </label>
            <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
              {caixinhasQuery.isPending
                ? "Carregando suas caixinhas…"
                : caixinhaOptions.length === 0
                  ? "Você ainda não tem caixinhas — cadastre na aba Caixinhas para vincular aqui."
                  : type === "despesa"
                    ? "Aporte: ao salvar, o valor soma no saldo da caixinha escolhida."
                    : "Resgate: ao salvar, o valor sai do saldo da caixinha escolhida."}
              {status === "pendente" && caixinhaOptions.length > 0
                ? " Como está pendente, o saldo só ajusta quando você baixar."
                : ""}
            </p>
          </div>
        )}

        <label className={labelCls}>
          Descrição (opcional)
          <input {...FIELDS.addTransaction.description} aria-label="Descrição" value={description}
            onChange={(e) => { setDescription(e.target.value); applySuggestion(e.target.value, type); }}
            placeholder={type === "despesa" ? "Ex.: Conta de luz, fatura do cartão…" : "Ex.: Salário, reembolso…"}
            className={inputCls} />
        </label>
        {suggestionHint && (
          <p className="-mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-[var(--brand)]" aria-live="polite">
            <Sparkles size={13} /> {suggestionHint}
          </p>
        )}

        <div className={isCardPayment(paymentMethod) ? "grid grid-cols-2 gap-3 [&>*]:min-w-0" : undefined}>
          <label className={labelCls}>
            Forma de pagamento
            <Dropdown ariaLabel="Forma de pagamento" value={paymentMethod}
              onChange={(v) => { setPaymentMethod(v as PaymentMethod | ""); setPaymentTouched(true); }}
              className={inputCls}
              options={[{ value: "", label: "Não informado" },
                ...PAYMENT_METHODS.map((m) => ({ value: m, label: m }))]} />
          </label>
          {isCardPayment(paymentMethod) && (
            <label className={labelCls}>
              {paymentMethod === "Transferência bancária" ? "Qual banco/conta?" : "Qual cartão?"}
              <input {...FIELDS.addTransaction.cardLabel} aria-label="Detalhe da forma de pagamento" value={cardLabel}
                onChange={(e) => setCardLabel(e.target.value)}
                placeholder={paymentMethod === "Transferência bancária" ? "Ex.: Itaú" : "Ex.: Nubank final 1234"}
                className={inputCls} />
            </label>
          )}
        </div>

        {isPixFromCaixinha && caixinhaOptions.length > 0 && (
          <div>
            <label className={labelCls}>
              {type === "despesa"
                ? "Esse Pix saiu de alguma caixinha?"
                : "Esse Pix recebido foi para alguma caixinha?"}
              <Dropdown ariaLabel="Caixinha do Pix"
                value={sourceAnswer === "unanswered" ? "unanswered"
                  : sourceAnswer === "nao" ? "" : String(sourceAnswer)}
                onChange={(v) => setSourceAnswer(
                  v === "unanswered" ? "unanswered" : v === "" ? "nao" : Number(v))}
                className={inputCls}
                options={[{ value: "unanswered", label: "Escolha uma resposta…" },
                  { value: "", label: "Não — foi da conta comum" },
                  ...caixinhaOptions.map((c) => ({
                    value: String(c.id),
                    label: `Sim — ${c.name} · ${fmt(c.estimatedGrossCents)}`,
                  }))]} />
            </label>
            <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
              {sourceAnswer === "unanswered"
                ? "Resposta obrigatória para salvar este Pix."
                : sourceCaixinhaId === null
                  ? "Conta comum: nenhuma caixinha é mexida."
                  : status === "pendente"
                    ? "Como está pendente, o saldo da caixinha só ajusta quando você baixar. O saldo total mexe uma vez só, pelo lançamento."
                    : type === "despesa"
                      ? "Ao salvar, o valor abate do saldo da caixinha escolhida. O saldo total cai uma vez só, pelo lançamento — sem duplicar a saída."
                      : "Ao salvar, o valor soma no saldo da caixinha escolhida. O saldo total sobe uma vez só, pelo lançamento — sem duplicar a entrada."}
            </p>
            {sourceCaixinhaId !== null && (
              <label className={`${labelCls} mt-2`}>
                {type === "despesa"
                  ? "Quanto saiu da caixinha (R$, vazio = valor inteiro)"
                  : "Quanto foi para a caixinha (R$, vazio = valor inteiro)"}
                <input aria-label="Quanto mexeu na caixinha neste Pix"
                  inputMode="decimal" value={sourcePartial}
                  onChange={(e) => setSourcePartial(e.target.value)}
                  placeholder={amount} className={`${inputCls} num`} />
                {parcelado && !editing && sourcePartial.trim() && (
                  <span className="mt-1 block text-[11px] font-semibold normal-case tracking-normal">
                    Esse valor é o total: ele divide entre as parcelas.
                  </span>
                )}
              </label>
            )}
          </div>
        )}
        {!editing && (
          <div className="space-y-2">
            <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-[var(--surface-alt)] p-3.5">
              <input type="checkbox" checked={parcelado}
                onChange={(e) => { setParcelado(e.target.checked); if (e.target.checked) setRecurring(false); }}
                aria-label="Compra parcelada" className="mt-0.5 h-5 w-5 accent-[#D97706]" />
              <span className="text-sm">
                <span className="inline-flex items-center gap-1.5 font-black"><CreditCard size={15} /> Parcelado</span>
                <span className="block text-xs text-[var(--dim)]">
                  Divide o valor total em parcelas mensais; as próximas entram como pendentes.
                </span>
              </span>
            </label>
            {parcelado && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border)] p-3.5">
                <label className="flex items-center gap-2 text-sm font-extrabold">
                  Parcelas
                  <input {...FIELDS.addTransaction.installments} aria-label="Número de parcelas" value={installments}
                    onChange={(e) => setInstallments(e.target.value)}
                    className="num w-20 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-base font-semibold outline-none focus:border-[var(--brand)]" />
                </label>
                <p className="num text-sm font-semibold text-[var(--dim)]">
                  {installmentLabel ?? "informe o valor total e as parcelas"}
                </p>
              </div>
            )}
            <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-[var(--surface-alt)] p-3.5">
              <input type="checkbox" checked={recurring}
                onChange={(e) => { setRecurring(e.target.checked); if (e.target.checked) setParcelado(false); }}
                aria-label="Lançamento recorrente mensal" className="mt-0.5 h-5 w-5 accent-[#D97706]" />
              <span className="text-sm">
                <span className="inline-flex items-center gap-1.5 font-black"><Repeat size={15} /> Recorrente todo mês</span>
                <span className="block text-xs text-[var(--dim)]">
                  Cria o mesmo lançamento nos próximos 12 meses (aluguel, salário, assinaturas…)
                  e continua renovando sozinho ao abrir o painel, sempre com
                  cerca de 12 meses à frente. Os meses seguintes ficam
                  pendentes até você baixar. Para encerrar, exclua um
                  lançamento escolhendo "este e os próximos".
                </span>
              </span>
            </label>
          </div>
        )}
        {editing && (
          <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-[var(--surface-alt)] p-3.5">
            <input type="checkbox" checked={recurring} onChange={(e) => setRecurring(e.target.checked)}
              aria-label="Lançamento recorrente mensal" className="mt-0.5 h-5 w-5 accent-[#D97706]" />
            <span className="text-sm">
              <span className="font-black">Recorrente todo mês</span>
              <span className="block text-xs text-[var(--dim)]">Marca este lançamento como recorrente.</span>
            </span>
          </label>
        )}

        {error && <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}

        <button type="submit" disabled={save.isPending}
          className="w-full rounded-full bg-[var(--accent)] py-3.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
          {save.isPending ? "Salvando…" : editing ? "Salvar alterações" : "Salvar lançamento"}
        </button>
      </form>
    </Modal>
  );
}

function DeleteConfirm({ tx, onClose, onDone }: { tx: Tx; onClose: () => void; onDone: (msg: string) => void }) {
  const { token } = useAuth();
  const [error, setError] = useState("");
  const del = useMutation({
    mutationFn: (mode: "um" | "futuros") => api.deleteTransaction({ token, id: tx.id, mode }),
    onSuccess: (r) => onDone(r.deleted > 1 ? `${r.deleted} lançamentos excluídos.` : "Lançamento excluído."),
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível excluir."),
  });
  const isParcel = tx.installmentTotal !== null;
  return (
    <Modal title="Excluir lançamento" onClose={onClose}>
      <p className="text-sm">
        <span className="font-bold">{tx.description || tx.categoryName}</span> · {dateLabel(tx.date)} ·{" "}
        <span className={`num font-semibold ${tx.type === "receita" ? "text-[var(--income)]" : "text-[var(--expense)]"}`}>{fmtSigned(tx)}</span>
        {isParcel ? ` · parcela ${tx.installmentCurrent}/${tx.installmentTotal}` : ""}
      </p>
      {(tx.caixinhaId !== null || tx.sourceCaixinhaId !== null) && (
        <p className="mt-2 text-sm text-[var(--dim)]">
          Este lançamento mexeu numa caixinha: excluir desfaz o ajuste no saldo dela.
        </p>
      )}
      {tx.seriesId ? (
        <>
          <p className="mt-2 text-sm text-[var(--dim)]">
            Este lançamento faz parte de {isParcel ? "um parcelamento" : "uma recorrência mensal"}. O que você quer excluir?
          </p>
          <div className="mt-4 space-y-2">
            <button type="button" disabled={del.isPending} onClick={() => del.mutate("um")}
              className="w-full rounded-full border border-[var(--expense)] py-3 text-sm font-black text-[var(--expense)] disabled:opacity-60">
              {isParcel ? "Só esta parcela" : "Só este mês"}
            </button>
            <button type="button" disabled={del.isPending} onClick={() => del.mutate("futuros")}
              className="w-full rounded-full bg-[var(--expense)] py-3 text-sm font-black text-[var(--on-expense)] disabled:opacity-60">
              {isParcel ? "Esta e as parcelas seguintes" : "Este e os próximos meses"}
            </button>
          </div>
        </>
      ) : (
        <button type="button" disabled={del.isPending} onClick={() => del.mutate("um")}
          className="mt-4 w-full rounded-full bg-[var(--expense)] py-3 text-sm font-black text-[var(--on-expense)] disabled:opacity-60">
          {del.isPending ? "Excluindo…" : "Excluir"}
        </button>
      )}
      {error && <p role="alert" className="mt-3 text-sm font-bold text-[var(--expense)]">{error}</p>}
      <button type="button" onClick={onClose} className="mt-2 w-full rounded-full py-2.5 text-sm font-bold text-[var(--dim)]">Cancelar</button>
    </Modal>
  );
}

export function downloadBlob(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* Copia texto com plano B: a Clipboard API moderna pode falhar ou nem
   existir (contexto não seguro, permissão negada, navegador antigo) —
   nesse caso seleciona um textarea temporário e usa execCommand.
   Retorna se copiou, para a tela mostrar sucesso ou falha (nunca
   falha em silêncio). */
async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Cai para o método antigo abaixo.
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand("copy");
    textarea.remove();
    return copied;
  } catch {
    return false;
  }
}
const TOKEN_KEY = "painel-financeiro-token";
/* Passkey no navegador (WebAuthn): converte base64url <-> bytes e
   chama navigator.credentials. A chave privada nunca sai do aparelho. */
function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (const b of arr) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const passkeySupported = () =>
  typeof window !== "undefined" && "PublicKeyCredential" in window
  && Boolean(navigator.credentials?.create);

/* Cancelar o prompt da passkey rejeita com NotAllowedError (mensagem
   do navegador em inglês): traduz para pt-BR antes de mostrar. */
const passkeyError = (e: unknown, fallback: string, cancelled: string): Error => {
  if (e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError")) {
    return new Error(cancelled);
  }
  return e instanceof Error && e.message ? e : new Error(fallback);
};

async function loginWithPasskey(): Promise<
  { requiresTotp: false } | { requiresTotp: true; challengeToken: string }
> {
  const opts = await api.passkeyLoginOptions({});
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: b64urlToBytes(opts.challenge).buffer as ArrayBuffer,
      rpId: opts.rpId,
      userVerification: "required",
      timeout: 120_000,
    },
  }) as PublicKeyCredential | null;
  if (!cred) throw new Error("Passkey cancelada.");
  const resp = cred.response as AuthenticatorAssertionResponse;
  const r = await api.passkeyLogin({
    credentialId: bytesToB64url(cred.rawId),
    clientDataJSON: bytesToB64url(resp.clientDataJSON),
    authenticatorData: bytesToB64url(resp.authenticatorData),
    signature: bytesToB64url(resp.signature),
  });
  return r.requiresTotp
    ? { requiresTotp: true, challengeToken: r.challengeToken }
    : { requiresTotp: false };
}


function AuthForm({ isFirstSetup, canRegister, onAuthed, intro }: {
  isFirstSetup: boolean; canRegister: boolean; onAuthed: () => void; intro?: string;
}) {
  const [mode, setMode] = useState<"login" | "register" | "recover">(isFirstSetup ? "register" : "login");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [recoveryTotp, setRecoveryTotp] = useState("");
  const [recovered, setRecovered] = useState(false);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [error, setError] = useState("");
  // Segunda etapa do 2FA: desafio devolvido após e-mail+senha certos.
  const [challengeToken, setChallengeToken] = useState("");
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);

  const submit = useMutation({
    mutationFn: async (): Promise<boolean> => {
      if (challengeToken) {
        await api.loginTotp({ challengeToken, code: code.trim() });
        return true;
      }
      if (mode === "recover") {
        await api.resetPasswordWithRecovery({
          email: email.trim(), code: recoveryCode.trim(),
          newPassword, totpCode: recoveryTotp.trim() || undefined,
        });
        setRecovered(true);
        setMode("login");
        setPassword("");
        return false;
      }
      if (mode === "register") {
        if (!name.trim()) throw new Error("Informe seu nome.");
        if (!username.trim()) throw new Error("Escolha um nickname (@).");
        if (!acceptedLegal) {
          throw new Error(
            "Para criar a conta, aceite a Política de Privacidade e a Política de Cookies.");
        }
        await api.register({
          name: name.trim(), username: username.trim(),
          email: email.trim(), password,
          acceptedLegal: true,
          privacyPolicyVersion: PRIVACY_POLICY_VERSION,
          cookiesPolicyVersion: COOKIES_POLICY_VERSION,
        });
        return true;
      }
      const r = await api.login({ email: email.trim(), password });
      if (r.requiresTotp) {
        setChallengeToken(r.challengeToken);
        setCode("");
        return false;
      }
      return true;
    },
    onSuccess: (done) => { if (done) onAuthed(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível continuar. Tente de novo."),
  });

  const passkey = useMutation({
    mutationFn: loginWithPasskey,
    onSuccess: (r) => {
      if (r.requiresTotp) { setChallengeToken(r.challengeToken); setCode(""); }
      else onAuthed();
    },
    onError: (e) => setError(passkeyError(e,
      "Não foi possível entrar com a passkey. Use e-mail e senha.",
      "Passkey cancelada. Tente de novo ou entre com e-mail e senha.").message),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (challengeToken) {
      if (!code.trim()) { setError(useRecovery ? "Informe um código de recuperação." : "Informe o código de 6 dígitos."); return; }
      setError("");
      submit.mutate();
      return;
    }
    if (!email.trim()) { setError(mode === "login" ? "Informe seu e-mail ou nickname." : "Informe seu e-mail."); return; }
    if (mode !== "recover" && !password) { setError("Informe a senha."); return; }
    if (mode === "recover") {
      if (!recoveryCode.trim()) { setError("Informe o código de recuperação da conta."); return; }
      if (newPassword.length < 10) {
        setError("A nova senha precisa de pelo menos 10 caracteres.");
        return;
      }
      setError("");
      submit.mutate();
      return;
    }
    if (mode === "register" && password.length < 10) {
      setError("A senha precisa de pelo menos 10 caracteres.");
      return;
    }
    if (mode === "register" && !acceptedLegal) {
      setError("Para criar a conta, aceite a Política de Privacidade e a Política de Cookies.");
      return;
    }
    setError("");
    submit.mutate();
  };

  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 text-base font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";

  return (
    <section aria-label={mode === "register" ? "Criar conta" : "Entrar"}>
      {intro && <p className="mb-4 text-sm text-[var(--dim)]">{intro}</p>}
        {canRegister && !isFirstSetup && !challengeToken && (
          <div className="mb-4 grid grid-cols-2 gap-2" role="group" aria-label="Entrar ou criar conta">
            <button type="button" aria-pressed={mode === "login"} onClick={() => { setMode("login"); setError(""); }}
              className={`rounded-xl border px-3 py-2.5 text-sm font-black ${mode === "login" ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
              Entrar
            </button>
            <button type="button" aria-pressed={mode === "register"} onClick={() => { setMode("register"); setError(""); }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-sm font-black ${mode === "register" ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
              <UserPlus size={15} /> Criar conta
            </button>
          </div>
        )}

        <form onSubmit={onSubmit} className="space-y-4">
          {challengeToken ? (
            <>
              <p className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-sm font-bold text-[var(--warn)]">
                Verificação em duas etapas: {useRecovery
                  ? "informe um dos códigos de recuperação guardados na ativação. Cada código vale uma única vez."
                  : "informe o código de 6 dígitos do seu aplicativo autenticador."}
              </p>
              <label className={labelCls}>
                {useRecovery ? "Código de recuperação" : "Código do autenticador"}
                <input aria-label={useRecovery ? "Código de recuperação" : "Código do autenticador"}
                  autoComplete="one-time-code" autoFocus
                  inputMode={useRecovery ? "text" : "numeric"}
                  maxLength={useRecovery ? 20 : 6}
                  value={code}
                  onChange={(e) => setCode(useRecovery ? e.target.value.toUpperCase() : e.target.value.replace(/\D/g, ""))}
                  placeholder={useRecovery ? "XXXX-XXXX-XXXX" : "000000"}
                  className={`${inputCls} num text-center text-xl tracking-[0.3em]`} />
              </label>
              <button type="button"
                onClick={() => { setUseRecovery((v) => !v); setCode(""); setError(""); }}
                className="inline-flex min-h-11 items-center text-sm font-extrabold text-[var(--brand)] underline underline-offset-2">
                {useRecovery ? "Usar o código do autenticador" : "Perdi o celular: usar código de recuperação"}
              </button>
            </>
          ) : (<>
          {mode === "register" && (<>
            <label className={labelCls}>
              Nome
              <input {...FIELDS.register.name} aria-label="Nome" autoComplete="name" value={name}
                onChange={(e) => setName(e.target.value)} placeholder="Seu nome" className={inputCls} />
            </label>
            <label className={labelCls}>
              Nickname (@)
              <input {...FIELDS.register.username} aria-label="Nickname" autoComplete="username" value={username}
                onChange={(e) => setUsername(e.target.value.replace(/^@+/, "").toLowerCase())}
                placeholder="@seunickname" className={inputCls} />
              <span className="mt-1 block text-xs font-semibold normal-case tracking-normal text-[var(--dim)]">
                Único, só letras minúsculas, números, ponto, hífen ou underline.
                Você entra com ele ou com o e-mail.
              </span>
            </label>
          </>)}
          <label className={labelCls}>
            {mode === "login" ? "E-mail ou nickname" : "E-mail"}
            {mode === "register" || mode === "recover" ? (
              <input {...FIELDS.register.email} aria-label="E-mail" type="email" autoComplete="email" value={email}
                onChange={(e) => setEmail(e.target.value)} placeholder="voce@exemplo.com" className={inputCls} />
            ) : (
              <input {...FIELDS.login.email} aria-label="E-mail ou nickname" type="text" autoComplete="username" value={email}
                onChange={(e) => setEmail(e.target.value)} placeholder="voce@exemplo.com ou @nickname" className={inputCls} />
            )}
          </label>
          {mode === "recover" ? (<>
            <p className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-sm font-bold text-[var(--warn)]">
              Use um código de recuperação da conta, gerado antes em
              Mais ações → Segurança da conta. Cada código vale uma vez.
              Sem código, não há recuperação por e-mail — fale com o administrador.
            </p>
            <label className={labelCls}>
              Código de recuperação da conta
              <input aria-label="Código de recuperação da conta" autoComplete="one-time-code"
                maxLength={20} value={recoveryCode}
                onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX-XXXX" className={`${inputCls} num text-center tracking-widest`} />
            </label>
            <label className={labelCls}>
              Nova senha
              <input aria-label="Nova senha" type="password" autoComplete="new-password"
                value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mínimo de 10 caracteres" className={inputCls} />
            </label>
            <label className={labelCls}>
              Código do autenticador (só se o 2FA estiver ativo)
              <input aria-label="Código do autenticador para recuperação" autoComplete="one-time-code"
                maxLength={20} value={recoveryTotp}
                onChange={(e) => setRecoveryTotp(e.target.value.toUpperCase())}
                placeholder="000000" className={`${inputCls} num text-center tracking-widest`} />
            </label>
          </>) : (
          <label className={labelCls}>
            Senha
            {mode === "register" ? (
              <input {...FIELDS.register.password} aria-label="Senha" type="password" autoComplete="new-password"
                value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo de 10 caracteres" className={inputCls} />
            ) : (
              <input {...FIELDS.login.password} aria-label="Senha" type="password" autoComplete="current-password"
                value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="Sua senha" className={inputCls} />
            )}
          </label>
          )}
          </>)}

          {mode === "register" && !challengeToken && (
            <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3 text-sm font-semibold leading-relaxed">
              <input type="checkbox" checked={acceptedLegal} required
                onChange={(e) => setAcceptedLegal(e.target.checked)}
                aria-label="Aceitar a Política de Privacidade e a Política de Cookies"
                className="mt-0.5 h-5 w-5 shrink-0 accent-[#D97706]" />
              <span>
                Li e aceito a{" "}
                <a href="/privacidade" target="_blank" rel="noopener noreferrer"
                  className="font-extrabold text-[var(--brand)] underline underline-offset-2">
                  Política de Privacidade
                </a>{" "}
                e a{" "}
                <a href="/cookies" target="_blank" rel="noopener noreferrer"
                  className="font-extrabold text-[var(--brand)] underline underline-offset-2">
                  Política de Cookies
                </a>
                .
              </span>
            </label>
          )}

          {recovered && mode === "login" && !challengeToken && (
            <p role="status" className="rounded-lg bg-[var(--brand-soft)] px-3 py-2.5 text-sm font-bold text-[var(--brand)]">
              Senha redefinida. Entre com a nova senha.
            </p>
          )}
          {error && <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}

          <button type="submit" disabled={submit.isPending}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
            <Lock size={15} />
            {submit.isPending
              ? "Aguarde…"
              : challengeToken
                ? "Confirmar código e entrar"
                : mode === "recover"
                  ? "Redefinir senha com o código"
                  : mode === "register"
                    ? isFirstSetup ? "Criar conta do administrador" : "Criar minha conta"
                    : "Entrar"}
          </button>
          {challengeToken && (
            <button type="button"
              onClick={() => { setChallengeToken(""); setCode(""); setUseRecovery(false); setError(""); }}
              className="min-h-11 w-full text-center text-sm font-extrabold text-[var(--dim)] underline underline-offset-2">
              Voltar e entrar com outra conta
            </button>
          )}
        </form>

        {!challengeToken && mode === "login" && !isFirstSetup && (
          <div className="mt-4 space-y-3">
            {passkeySupported() && (
              <>
              <button type="button" disabled={passkey.isPending}
                onClick={() => { setError(""); passkey.mutate(); }}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--brand)] py-3.5 text-sm font-black text-white shadow-[0_14px_28px_-14px_rgb(11_35_64/0.8)] disabled:opacity-60">
                <Fingerprint size={18} />
                {passkey.isPending ? "Aguardando o aparelho…" : "Entrar com passkey (biometria)"}
              </button>
              <p className="-mt-1 text-center text-xs font-semibold text-[var(--dim)]">
                Jeito mais rápido e seguro: biometria ou PIN do
                aparelho, sem digitar senha. Ainda não tem? Registre
                em Configurações da conta depois de entrar.
              </p>
              </>
            )}
            <button type="button"
              onClick={() => { setMode("recover"); setError(""); setRecovered(false); }}
              className="min-h-11 w-full text-center text-sm font-extrabold text-[var(--dim)] underline underline-offset-2">
              Esqueci a senha (usar código de recuperação da conta)
            </button>
          </div>
        )}
        {!challengeToken && mode === "recover" && (
          <button type="button"
            onClick={() => { setMode("login"); setError(""); }}
            className="mt-4 min-h-11 w-full text-center text-sm font-extrabold text-[var(--dim)] underline underline-offset-2">
            Voltar para entrar
          </button>
        )}

        {!canRegister && !isFirstSetup && !challengeToken && (
          <p className="mt-4 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-center text-xs font-bold text-[var(--warn)]">
            Registros fechados: só entra quem já tem conta, a menos que o administrador libere novos acessos.
          </p>
        )}
        {isFirstSetup && (
          <p className="mt-4 text-center text-xs font-semibold text-[var(--dim)]">
            Depois desta conta, novos registros ficam bloqueados até você liberar no painel admin.
          </p>
        )}
    </section>
  );
}

/* Tela cheia de entrada: só na primeira configuração (criar o admin).
   Depois disso, a página inicial é o painel público somente leitura e
   o login aparece como modal ao tentar lançar/editar/exportar. */
function AuthScreen({ isFirstSetup, canRegister, onAuthed, maintenance = false, site }: {
  isFirstSetup: boolean; canRegister: boolean; onAuthed: () => void;
  maintenance?: boolean; site?: SiteSettingsOut;
}) {
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-3 py-6 sm:px-4 sm:py-10">
        <section className="hero-panel overflow-hidden rounded-[calc(var(--radius)+8px)] px-5 py-6 shadow-lg sm:px-6 sm:py-7">
          <BrandName size={52} name={site?.siteName ?? "Meryw"} />
          <h1 className="mt-2 break-words text-[1.7rem] font-black leading-tight tracking-tight sm:text-3xl">
            {site?.siteDescription || "Suas finanças, só suas."}
          </h1>
          <p className="mt-2 text-sm opacity-90">
            {isFirstSetup
              ? "Primeira configuração: crie a conta do administrador. Os lançamentos que já existem passam para ela."
              : "Entre para ver e lançar. Sem login, ninguém vê seus dados."}
          </p>
        </section>

        {maintenance && (
          <p role="status" className="mt-4 flex items-start gap-2 rounded-2xl bg-[var(--amber-soft)] px-4 py-3 text-sm font-bold text-[var(--warn)]">
            <Wrench size={16} className="mt-0.5 shrink-0" aria-hidden />
            {site?.maintenanceMessage
              || "O painel está em manutenção. Só o administrador consegue entrar agora."}
          </p>
        )}
        <section className="card mt-4 p-4 sm:p-5">
          <AuthForm isFirstSetup={isFirstSetup} canRegister={canRegister} onAuthed={onAuthed} />
        </section>
        <div className="mt-4 text-center">
          <AppearanceButton />
        </div>
        <LegalFooter className="mt-6" />
      </main>
    </div>
  );
}

function LoginModal({ canRegister, onAuthed, onClose }: {
  canRegister: boolean; onAuthed: () => void; onClose: () => void;
}) {
  return (
    <Modal title="Entrar" onClose={onClose}>
      <AuthForm
        isFirstSetup={false}
        canRegister={canRegister}
        onAuthed={onAuthed}
        intro="Entre para ver e lançar. Sem login, ninguém vê seus dados — gastos públicos só aparecem se a pessoa optar por isso na conta dela."
      />
      <div className="mt-4 border-t border-[var(--border)] pt-4 text-center">
        <AppearanceButton />
      </div>
    </Modal>
  );
}

/* ---------------- Painel admin ---------------- */

/* ---------------- Caixinhas ----------------
   Dinheiro guardado nas caixinhas do banco (ex.: Nubank), lançado à mão
   com valor líquido (bruto opcional). Como as caixinhas rendem todo dia útil, o
   servidor projeta uma estimativa de hoje pelo CDI (Banco Central) desde
   a última atualização informada; totais, meta e a comparação com o
   saldo acumulado do painel usam a estimativa, sempre rotulada. Editar
   os valores recalibra a projeção. Visitante vê as do administrador,
   somente leitura. */

export function parseMoneyAllowZero(raw: string): number | null {
  const s = raw.trim().replace(/[R$\s]/g, "");
  if (!s) return null;
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$|^\d+\.\d{1,2}$/.test(s)) {
    return null;
  }
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}
export function dateKeyLabel(key: string) {
  const [y = "", m = "", d = ""] = key.split("-");
  return `${d}/${m}/${y}`;
}
function BackupSection({ showNotice }: { showNotice: (m: string) => void }) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [restorePassword, setRestorePassword] = useState("");
  const [restoreFile, setRestoreFile] = useState<{ name: string; content: string } | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  // Step-up: conectar/desconectar, senha de backup, backup manual,
  // download e restauração pedem a senha da conta (10 min de janela).
  const stepUp = useStepUp();

  const status = useQuery({
    queryKey: ["backup", user?.id],
    queryFn: () => api.backupStatus({ token }),
  });
  const data = status.data;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["backup"] });
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Não foi possível concluir.");
  const done = (msg: string) => { setError(""); refresh(); showNotice(msg); };

  const connect = useMutation({
    mutationFn: (stepUpPassword?: string) =>
      api.backupConnectStart({ token, stepUpPassword }),
    onSuccess: (r) => { window.location.href = r.authorizeUrl; },
    onError: fail,
  });
  const disconnect = useMutation({
    mutationFn: (stepUpPassword?: string) =>
      api.backupDisconnect({ token, stepUpPassword }),
    onSuccess: () => done("OneDrive desconectado."),
    onError: fail,
  });
  const setPasswordMutation = useMutation({
    mutationFn: (vars: { reset: boolean; stepUpPassword?: string }) =>
      api.backupSetPassword({
        token, password,
        currentPassword: currentPassword || undefined,
        reset: vars.reset || undefined,
        stepUpPassword: vars.stepUpPassword,
      }),
    onSuccess: () => {
      setPassword(""); setCurrentPassword("");
      done("Senha de backup salva. Guarde-a bem: sem ela, os arquivos não abrem.");
    },
    onError: fail,
  });
  const backupNow = useMutation({
    mutationFn: (stepUpPassword?: string) =>
      api.backupNow({ token, stepUpPassword }),
    onSuccess: (r) => done(`Backup enviado ao OneDrive: ${r.fileName}`),
    onError: fail,
  });
  const download = useMutation({
    mutationFn: (stepUpPassword?: string) =>
      api.backupDownload({ token, stepUpPassword }),
    onSuccess: (r) => {
      const blob = new Blob([r.content], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = r.fileName; a.click();
      URL.revokeObjectURL(url);
      done("Arquivo de backup baixado (criptografado).");
    },
    onError: fail,
  });
  const restoreDone = (r: {
    full: boolean; users: number; transactions: number; categories: number;
    caixinhas: number; cards: number; tickets: number; news: number; media: number;
  }) => {
    setRestoreFile(null); setRestorePassword(""); setConfirmRestore(false);
    queryClient.invalidateQueries();
    done(r.full
      ? `Backup completo restaurado: ${r.users} contas, ${r.transactions} lançamentos, ${r.tickets} tickets, ${r.news} avisos e ${r.media} imagens. Todas as sessões foram encerradas: entre de novo.`
      : `Backup antigo restaurado: ${r.transactions} lançamentos, ${r.categories} categorias, ${r.caixinhas} caixinhas e ${r.cards} cartões.`);
  };
  const restore = useMutation({
    mutationFn: (stepUpPassword?: string) => api.backupRestore({
      token,
      fileContent: restoreFile?.content ?? "",
      password: restorePassword,
      confirm: true,
      stepUpPassword,
    }),
    onSuccess: restoreDone,
    onError: fail,
  });
  const restoreFromOneDrive = useMutation({
    mutationFn: (stepUpPassword?: string) => api.backupRestoreFromOneDrive({
      token,
      password: restorePassword,
      confirm: true,
      stepUpPassword,
    }),
    onSuccess: restoreDone,
    onError: fail,
  });

  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const btnCls = "rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-black text-[var(--on-accent)] disabled:opacity-60";
  const btnGhostCls = "rounded-full border border-[var(--border)] px-4 py-2.5 text-xs font-extrabold hover:border-[var(--brand)] disabled:opacity-60";
  const busy = connect.isPending || disconnect.isPending || setPasswordMutation.isPending
    || backupNow.isPending || download.isPending || restore.isPending
    || restoreFromOneDrive.isPending;

  return (
    <section aria-label="Backup automático no OneDrive" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <Cloud size={18} className="text-[var(--brand)]" />
        <h2 className="text-lg font-black tracking-tight">Backup automático no OneDrive</h2>
        {data?.connected && (
          <span className="ml-auto rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
            conectado
          </span>
        )}
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Toda semana (domingo de madrugada) o painel envia uma cópia completa do site
        (todas as contas, finanças, tickets, avisos e imagens), criptografada com a sua
        senha de backup, para a pasta do aplicativo no seu OneDrive
        (Apps → Painel Financeiro → backups), guardando os {data?.retention ?? 12} mais recentes.
        O painel só enxerga essa pasta, nunca o restante do seu OneDrive. Sessões e o
        token do OneDrive nunca entram no arquivo.
      </p>

      {status.isPending && <p className="mt-3 text-sm text-[var(--dim)]">Carregando o status do backup…</p>}
      {status.error && (
        <ErrorCard title="Não foi possível carregar o status do backup." onRetry={() => status.refetch()} />
      )}
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}

      {data && (
        <div className="mt-4 space-y-5">
          {(!data.clientConfigured || !data.serverKeyConfigured || !data.cronConfigured) && (
            <p className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-bold text-[var(--warn)]">
              Configuração do servidor incompleta:
              {!data.clientConfigured && " faltam as credenciais do aplicativo Microsoft (ONEDRIVE_CLIENT_ID/SECRET);"}
              {!data.serverKeyConfigured && " falta a chave de criptografia (BACKUP_ENCRYPTION_KEY);"}
              {!data.cronConfigured && " falta o segredo do agendamento (CRON_SECRET);"}
              {" "}veja o guia de configuração no README do projeto.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {data.connected ? (
              <>
                <p className="text-sm font-bold">
                  {data.accountName ?? "Conta Microsoft"}
                  {data.connectedAt && (
                    <span className="block text-xs font-semibold text-[var(--dim)]">
                      conectado em {new Date(data.connectedAt).toLocaleDateString("pt-BR")}
                    </span>
                  )}
                </p>
                <button type="button" disabled={busy}
                  onClick={() => stepUp.request(
                    "Desconectar o OneDrive?",
                    "O backup automático semanal para de ser enviado até você conectar de novo.",
                    (pw) => disconnect.mutateAsync(pw),
                  )} className={btnGhostCls}>
                  Desconectar
                </button>
              </>
            ) : (
              <button type="button" disabled={busy || !data.clientConfigured || !data.serverKeyConfigured}
                onClick={() => stepUp.request(
                  "Conectar o OneDrive",
                  "Você será levado à Microsoft para autorizar o acesso só à pasta do aplicativo.",
                  (pw) => connect.mutateAsync(pw),
                )} className={btnCls}>
                {connect.isPending ? "Abrindo a Microsoft…" : "Conectar OneDrive"}
              </button>
            )}
            {data.tokenUnreadable && (
              <p className="w-full text-xs font-bold text-[var(--warn)]">
                O token do OneDrive guardado não abriu (segredo do servidor ausente ou
                trocado). Desconecte e reconecte para o backup voltar a funcionar.
              </p>
            )}
            <p className="text-xs font-semibold text-[var(--dim)]">
              {data.lastBackupAt
                ? `Último backup: ${new Date(data.lastBackupAt).toLocaleString("pt-BR")}` +
                  (data.lastBackupStatus === "ok" && data.lastBackupFile ? ` (${data.lastBackupFile})` : "") +
                  (data.lastBackupStatus === "erro" ? ` — falhou: ${data.lastBackupError ?? ""}` : "") +
                  (data.lastBackupStatus === "ignorado" ? ` — ignorado: ${data.lastBackupError ?? ""}` : "")
                : "Nenhum backup feito ainda."}
            </p>
          </div>

          <div>
            <h3 className="text-sm font-black">
              Senha de backup {data.passwordSet ? "(já definida)" : "(ainda não definida)"}
            </h3>
            <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
              É a senha que abre os arquivos de backup na restauração. Guarde-a fora do painel:
              se esquecer, os backups antigos ficam ilegíveis.
            </p>
            <div className="mt-2 flex flex-wrap items-end gap-3">
              {data.passwordSet && (
                <label className="block min-w-0 flex-1 basis-40 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
                  Senha de backup atual
                  <input type="password" autoComplete="off" value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)} className={inputCls} />
                </label>
              )}
              <label className="block min-w-0 flex-1 basis-40 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
                {data.passwordSet ? "Nova senha (mín. 10 caracteres)" : "Senha (mín. 10 caracteres)"}
                <input type="password" autoComplete="new-password" value={password}
                  onChange={(e) => setPassword(e.target.value)} className={inputCls} />
              </label>
              <button type="button" disabled={busy || password.length < 10}
                onClick={() => stepUp.request(
                  data.passwordSet ? "Trocar a senha de backup" : "Definir a senha de backup",
                  "É a senha que abre os arquivos de backup na restauração.",
                  (pw) => setPasswordMutation.mutateAsync(
                    { reset: false, stepUpPassword: pw }),
                )} className={btnCls}>
                {data.passwordSet ? "Trocar senha" : "Definir senha"}
              </button>
            </div>
            {data.passwordSet && (
              <button type="button" disabled={busy || password.length < 10}
                onClick={() => {
                  if (window.confirm("Redefinir sem a senha de backup atual gera uma chave nova: os backups antigos ficam ilegíveis. Continuar?")) {
                    stepUp.request(
                      "Redefinir a senha de backup",
                      "Uma chave nova será gerada e os backups antigos deixarão de abrir.",
                      (pw) => setPasswordMutation.mutateAsync(
                        { reset: true, stepUpPassword: pw }),
                    );
                  }
                }}
                className="mt-2 text-xs font-extrabold text-[var(--expense)] underline">
                Esqueci a senha: redefinir (backups antigos deixam de abrir)
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={busy || !data.connected || !data.passwordSet}
              onClick={() => stepUp.request(
                "Fazer backup agora",
                "Uma cópia criptografada dos seus dados será enviada ao OneDrive.",
                (pw) => backupNow.mutateAsync(pw),
              )} className={btnCls}>
              {backupNow.isPending ? "Enviando…" : "Fazer backup agora"}
            </button>
            <button type="button" disabled={busy || !data.passwordSet}
              onClick={() => stepUp.request(
                "Baixar arquivo de backup",
                "O arquivo baixado continua criptografado com a senha de backup.",
                (pw) => download.mutateAsync(pw),
              )} className={btnGhostCls}>
              Baixar arquivo de backup
            </button>
          </div>

          <div>
            <h3 className="text-sm font-black">Restaurar um backup</h3>
            <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
              Informe a senha de backup da época do arquivo e restaure o mais recente direto
              do OneDrive, ou escolha um arquivo painel-backup-AAAA-MM-DD.json.enc baixado
              (até 3,8 MB pelo navegador). Backup completo substitui TODOS os dados do site
              (contas, finanças, tickets, avisos e imagens) e encerra todas as sessões;
              backup antigo substitui só as suas finanças. A conexão atual do OneDrive é mantida.
            </p>
            <div className="mt-2 flex flex-wrap items-end gap-3">
              <label className="block min-w-0 flex-1 basis-52 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
                Arquivo de backup
                <input type="file" accept=".enc,.json" className={inputCls}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) { setRestoreFile(null); return; }
                    if (file.size > 3_800_000) { setError("Arquivo grande demais para restaurar pelo navegador. Use \"Restaurar o mais recente do OneDrive\"."); return; }
                    setRestoreFile({ name: file.name, content: await file.text() });
                  }} />
              </label>
              <label className="block min-w-0 flex-1 basis-40 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
                Senha de backup
                <input type="password" autoComplete="off" value={restorePassword}
                  onChange={(e) => setRestorePassword(e.target.value)} className={inputCls} />
              </label>
            </div>
            <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3">
              <input type="checkbox" checked={confirmRestore}
                onChange={(e) => setConfirmRestore(e.target.checked)}
                aria-label="Confirmar restauração" className="mt-0.5 h-5 w-5 accent-[#D97706]" />
              <span className="text-sm font-black">
                Substituir os dados atuais pelos do backup
                {restoreFile ? ` (${restoreFile.name})` : ""}
                <span className="block text-xs font-semibold text-[var(--dim)]">
                  Os dados atuais serão apagados e trocados pelos do backup, e todas as
                  sessões serão encerradas. Não dá para desfazer.
                </span>
              </span>
            </label>
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button"
                disabled={busy || !data.connected || data.tokenUnreadable || !restorePassword || !confirmRestore}
                onClick={() => stepUp.request(
                  "Restaurar backup do OneDrive",
                  "Os dados atuais serão substituídos pelos do backup mais recente e todas as sessões serão encerradas. Não dá para desfazer.",
                  (pw) => restoreFromOneDrive.mutateAsync(pw),
                )}
                className="rounded-full bg-[var(--expense)] px-5 py-3 text-sm font-black text-[var(--on-expense)] disabled:opacity-60">
                {restoreFromOneDrive.isPending ? "Restaurando…" : "Restaurar o mais recente do OneDrive"}
              </button>
              <button type="button"
                disabled={busy || !restoreFile || !restorePassword || !confirmRestore}
                onClick={() => stepUp.request(
                  "Restaurar backup",
                  "Os dados atuais serão substituídos pelos do arquivo escolhido. Não dá para desfazer.",
                  (pw) => restore.mutateAsync(pw),
                )}
                className={btnGhostCls}>
                {restore.isPending ? "Restaurando…" : "Restaurar arquivo escolhido"}
              </button>
            </div>
          </div>
        </div>
      )}
      {stepUp.element}
    </section>
  );
}

/* QR code desenhado localmente (biblioteca leve, sem serviço externo:
   a CSP continua fechada e o segredo não sai do navegador). */
function QrCodeSvg({ value }: { value: string }) {
  // qrcode-generator só é baixado quando o QR do 2FA aparece.
  const [qr, setQr] = useState<{ count: number; path: string } | null>(null);
  useEffect(() => {
    let alive = true;
    import("qrcode-generator").then((mod) => {
      if (!alive) return;
      const gen = mod.default(0, "M");
      gen.addData(value, "Byte");
      gen.make();
      const n = gen.getModuleCount();
      let d = "";
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (gen.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
        }
      }
      setQr({ count: n, path: d });
    }).catch(() => { /* sem QR: a chave manual continua visível ao lado */ });
    return () => { alive = false; };
  }, [value]);
  if (!qr) {
    return <div aria-hidden className="h-44 w-44 rounded-xl bg-white p-1" />;
  }
  return (
    <svg role="img" aria-label="QR code para o aplicativo autenticador"
      viewBox={`-2 -2 ${qr.count + 4} ${qr.count + 4}`}
      className="h-44 w-44 rounded-xl bg-white p-1">
      <path d={qr.path} fill="#0E2A47" />
    </svg>
  );
}

/* Verificação em duas etapas (2FA/TOTP) da própria conta: ativar com
   QR/chave manual + código de confirmação, códigos de recuperação
   mostrados uma única vez e desativação com senha + código. Fica na
   área da conta (Mais ações) e também no painel admin. */
function TwoFactorSection({ showNotice }: { showNotice?: (m: string) => void }) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disabling, setDisabling] = useState(false);
  // Feedback dos botões copiar/baixar: o que foi feito e se deu certo.
  const [copyFeedback, setCopyFeedback] = useState<{ target: "codes" | "secret"; ok: boolean } | null>(null);
  const [downloadedCodes, setDownloadedCodes] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);

  const copyWithFeedback = async (target: "codes" | "secret", text: string) => {
    const ok = await copyTextToClipboard(text);
    setCopyFeedback({ target, ok });
    window.clearTimeout(copyTimer.current);
    if (ok) {
      copyTimer.current = window.setTimeout(() => setCopyFeedback(null), 4000);
    }
  };

  const downloadRecoveryCodes = () => {
    if (!recoveryCodes) return;
    const today = new Date().toLocaleDateString("pt-BR");
    const content = [
      "Meryw — códigos de recuperação da verificação em duas etapas (2FA)",
      `Gerados em ${today}.`,
      "",
      "Guarde este arquivo em local seguro (gerenciador de senhas, papel guardado).",
      "Quem tiver estes códigos pode entrar na sua conta junto com a senha.",
      "Cada código vale uma única vez, no lugar do código do aplicativo autenticador.",
      "",
      ...recoveryCodes,
      "",
    ].join("\n");
    downloadBlob(content, "painel-financeiro-codigos-recuperacao.txt", "text/plain;charset=utf-8");
    setDownloadedCodes(true);
  };

  const status = useQuery({
    queryKey: ["totp", user?.id],
    queryFn: () => api.totpStatus({ token }),
    enabled: Boolean(token && user),
  });
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Não foi possível concluir.");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["totp"] });

  const start = useMutation({
    mutationFn: () => api.totpSetupStart({ token, password }),
    onSuccess: (r) => { setError(""); setSetup(r); setCode(""); setCopyFeedback(null); },
    onError: fail,
  });
  const confirm = useMutation({
    mutationFn: () => api.totpSetupConfirm({ token, code: code.trim() }),
    onSuccess: (r) => {
      setError(""); setSetup(null); setPassword(""); setCode("");
      setCopyFeedback(null); setDownloadedCodes(false);
      setRecoveryCodes(r.recoveryCodes); refresh();
      showNotice?.("Verificação em duas etapas ativada.");
    },
    onError: fail,
  });
  const disable = useMutation({
    mutationFn: () => api.totpDisable({ token, password, code: code.trim() }),
    onSuccess: () => {
      setError(""); setDisabling(false); setPassword(""); setCode("");
      setRecoveryCodes(null); refresh();
      showNotice?.("Verificação em duas etapas desativada.");
    },
    onError: fail,
  });

  if (!token || !user) return null;
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 text-base font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
  const enabled = status.data?.enabled ?? false;
  const statusKnown = status.isSuccess;

  return (
    <section aria-label="Verificação em duas etapas" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <ShieldCheck size={18} className="text-[var(--brand)]" />
        <h2 className="text-lg font-black tracking-tight">Verificação em duas etapas (2FA)</h2>
        <span className={`ml-auto rounded-full px-2.5 py-1 text-[11px] font-extrabold ${enabled ? "bg-[var(--brand-soft)] text-[var(--brand)]" : "bg-[var(--surface-alt)] text-[var(--dim)]"}`}>
          {status.isPending ? "conferindo…" : status.isError ? "não conferido" : enabled ? "ativa" : "desativada"}
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Além da senha, o login pede um código de 6 dígitos do aplicativo autenticador
        (Microsoft Authenticator, Google Authenticator ou Authy — gratuito).
        {enabled && status.data && (
          <> Códigos de recuperação restantes: <span className="num font-black">{status.data.recoveryCodesRemaining}</span>.</>
        )}
      </p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
      {status.isError && (
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">
          <span className="min-w-0 flex-1">
            Não foi possível conferir se o 2FA está ativo. Não assuma que
            está desativado.
          </span>
          <button type="button" onClick={() => void status.refetch()}
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-extrabold text-[var(--text)]">
            Tentar de novo
          </button>
        </div>
      )}
      {status.isPending && (
        <p role="status" className="mt-3 text-sm font-semibold text-[var(--dim)]">
          Conferindo o estado do 2FA…
        </p>
      )}

      {recoveryCodes && (
        <div className="mt-4 rounded-2xl bg-[var(--amber-soft)] p-4">
          <p className="text-sm font-black text-[var(--warn)]">
            Guarde estes códigos de recuperação agora — eles só aparecem desta vez.
          </p>
          <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
            Se perder o celular, cada código entra uma única vez no lugar do código do autenticador.
            Guarde fora do painel (papel, gerenciador de senhas).
          </p>
          <ul className="num mt-3 grid grid-cols-2 gap-2 text-center text-sm font-black">
            {recoveryCodes.map((c) => (
              <li key={c} className="select-all rounded-lg bg-[var(--surface)] px-2 py-2">{c}</li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button"
              onClick={() => { void copyWithFeedback("codes", recoveryCodes.join("\n")); }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-extrabold">
              {copyFeedback?.target === "codes" && copyFeedback.ok
                ? <><Check size={15} strokeWidth={3} /> Códigos copiados</>
                : <><Copy size={15} /> Copiar códigos</>}
            </button>
            <button type="button" onClick={downloadRecoveryCodes}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-extrabold">
              {downloadedCodes
                ? <><Check size={15} strokeWidth={3} /> Arquivo baixado</>
                : <><Download size={15} /> Baixar códigos (.txt)</>}
            </button>
            <button type="button"
              onClick={() => { setRecoveryCodes(null); setCopyFeedback(null); setDownloadedCodes(false); }}
              className="rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-black text-[var(--on-accent)]">
              Já guardei
            </button>
          </div>
          <div aria-live="polite">
            {copyFeedback?.target === "codes" && copyFeedback.ok && (
              <p className="mt-2 text-sm font-bold text-[var(--income)]">
                Códigos copiados — cole em um local seguro fora do painel.
              </p>
            )}
            {copyFeedback?.target === "codes" && !copyFeedback.ok && (
              <p role="alert" className="mt-2 text-sm font-bold text-[var(--expense)]">
                Não foi possível copiar automaticamente. Use o botão “Baixar códigos (.txt)”
                ou toque em cada código para selecionar e copiar manualmente.
              </p>
            )}
            {downloadedCodes && (
              <p className="mt-2 text-sm font-bold text-[var(--income)]">
                Arquivo “painel-financeiro-codigos-recuperacao.txt” baixado — guarde em local seguro.
              </p>
            )}
          </div>
        </div>
      )}

      {statusKnown && !enabled && !setup && !recoveryCodes && (
        <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); setError(""); start.mutate(); }}>
          <label className={labelCls}>
            Sua senha, para começar a ativação
            <input aria-label="Senha para ativar o 2FA" type="password" autoComplete="current-password"
              value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder="Sua senha" className={inputCls} />
          </label>
          <button type="submit" disabled={start.isPending || !password}
            className="rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
            {start.isPending ? "Gerando…" : "Ativar verificação em duas etapas"}
          </button>
        </form>
      )}

      {!enabled && setup && (
        <div className="mt-4 space-y-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm font-semibold text-[var(--dim)]">
            <li>Abra o aplicativo autenticador e adicione uma conta nova.</li>
            <li>Escaneie o QR code abaixo (ou digite a chave manual).</li>
            <li>Informe o código de 6 dígitos que o aplicativo mostrar.</li>
          </ol>
          <div className="flex flex-wrap items-start gap-4">
            <QrCodeSvg value={setup.otpauthUrl} />
            <div className="min-w-0 flex-1">
              <p className={labelCls}>Chave manual (se não puder escanear)</p>
              <p className="num mt-1 select-all break-words rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-black">
                {setup.secret}
              </p>
              <button type="button"
                onClick={() => { void copyWithFeedback("secret", setup.secret); }}
                className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold">
                {copyFeedback?.target === "secret" && copyFeedback.ok
                  ? <><Check size={15} strokeWidth={3} /> Chave copiada</>
                  : <><Copy size={15} /> Copiar chave</>}
              </button>
              <div aria-live="polite">
                {copyFeedback?.target === "secret" && copyFeedback.ok && (
                  <p className="mt-2 text-sm font-bold text-[var(--income)]">
                    Chave copiada — cole no aplicativo autenticador.
                  </p>
                )}
                {copyFeedback?.target === "secret" && !copyFeedback.ok && (
                  <p role="alert" className="mt-2 text-sm font-bold text-[var(--expense)]">
                    Não foi possível copiar automaticamente. Toque na chave para selecionar
                    e copiar manualmente, ou escaneie o QR code.
                  </p>
                )}
              </div>
              <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
                Esta chave só aparece agora. O QR expira em 10 minutos se não confirmar.
              </p>
            </div>
          </div>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setError(""); confirm.mutate(); }}>
            <label className={labelCls}>
              Código de 6 dígitos do autenticador
              <input aria-label="Código de confirmação do 2FA" autoComplete="one-time-code"
                inputMode="numeric" maxLength={6} value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                placeholder="000000" className={`${inputCls} num text-center text-xl tracking-[0.3em]`} />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={confirm.isPending || code.length !== 6}
                className="rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
                {confirm.isPending ? "Confirmando…" : "Confirmar e ativar"}
              </button>
              <button type="button" onClick={() => { setSetup(null); setCode(""); setError(""); setCopyFeedback(null); }}
                className="rounded-full border border-[var(--border)] px-5 py-3 text-sm font-extrabold">
                Cancelar
              </button>
            </div>
          </form>
        </div>
      )}

      {enabled && !disabling && (
        <button type="button" onClick={() => { setDisabling(true); setError(""); }}
          className="mt-4 rounded-full border border-[var(--expense)] px-5 py-3 text-sm font-extrabold text-[var(--expense)]">
          Desativar verificação em duas etapas
        </button>
      )}
      {enabled && disabling && (
        <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); setError(""); disable.mutate(); }}>
          <p className="text-sm font-semibold text-[var(--dim)]">
            Para desativar, confirme sua senha e um código válido (do autenticador ou de recuperação).
            As outras sessões abertas serão encerradas.
          </p>
          <label className={labelCls}>
            Sua senha
            <input aria-label="Senha para desativar o 2FA" type="password" autoComplete="current-password"
              value={password} onChange={(e) => setPassword(e.target.value)}
              placeholder="Sua senha" className={inputCls} />
          </label>
          <label className={labelCls}>
            Código do autenticador ou de recuperação
            <input aria-label="Código para desativar o 2FA" autoComplete="one-time-code"
              maxLength={20} value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="000000" className={`${inputCls} num text-center text-lg tracking-widest`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={disable.isPending || !password || !code.trim()}
              className="rounded-full bg-[var(--expense)] px-5 py-3 text-sm font-black text-[var(--on-expense)] disabled:opacity-60">
              {disable.isPending ? "Desativando…" : "Confirmar desativação"}
            </button>
            <button type="button" onClick={() => { setDisabling(false); setPassword(""); setCode(""); setError(""); }}
              className="rounded-full border border-[var(--border)] px-5 py-3 text-sm font-extrabold">
              Manter ativada
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/* Alerta de novo acesso: entradas recentes ainda não confirmadas.
   "Fui eu" confirma; "Não fui eu" revoga as outras sessões. */
function LoginAlertBanner({ showNotice }: { showNotice: (m: string) => void }) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const alerts = useQuery({
    queryKey: ["login-alerts", user?.id],
    queryFn: () => api.loginAlerts({ token }),
    enabled: Boolean(token && user),
  });
  const ack = useMutation({
    mutationFn: () => api.ackLoginAlerts({ token }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["login-alerts"] }),
    onError: (e) => showNotice(e instanceof Error ? e.message : "Não foi possível confirmar o acesso."),
  });
  const revoke = useMutation({
    mutationFn: async () => {
      const r = await api.revokeOtherSessions({ token });
      await api.ackLoginAlerts({ token });
      return r;
    },
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["login-alerts"] });
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      showNotice(r.revoked > 0
        ? `Outras sessões encerradas (${r.revoked}). Troque sua senha por segurança.`
        : "Nenhuma outra sessão ativa. Troque sua senha por segurança.");
    },
    onError: (e) => showNotice(e instanceof Error ? e.message : "Não foi possível revogar."),
  });
  const list = alerts.data?.alerts ?? [];
  if (!user || list.length === 0) return null;
  const latest = list[0];
  if (!latest) return null;
  return (
    <section aria-label="Alerta de novo acesso"
      className="mb-4 rounded-2xl border border-[var(--warn)] bg-[var(--amber-soft)] p-4">
      <p className="flex items-center gap-2 text-sm font-black text-[var(--warn)]">
        <Bell size={16} /> Novo acesso de aparelho desconhecido
      </p>
      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
        {latest.deviceLabel} · {latest.method} ·{" "}
        {new Date(latest.createdAt).toLocaleString("pt-BR")}
        {list.length > 1 ? ` · e mais ${list.length - 1} acesso(s)` : ""}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={ack.isPending}
          onClick={() => ack.mutate()}
          className="rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
          Fui eu
        </button>
        <button type="button" disabled={revoke.isPending}
          onClick={() => revoke.mutate()}
          className="rounded-full border border-[var(--expense)] px-4 py-2.5 text-sm font-extrabold text-[var(--expense)] disabled:opacity-60">
          Não fui eu: encerrar outras sessões
        </button>
      </div>
    </section>
  );
}

/* Segurança da conta: sessões ativas, troca de senha, códigos de
   recuperação da conta e passkeys. Fica em Mais ações → Conta. */
function SecuritySection({ showNotice }: { showNotice?: (m: string) => void }) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [copyOk, setCopyOk] = useState<boolean | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  // Step-up: registrar/remover passkey pede a senha da conta.
  const stepUp = useStepUp();

  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : "Não foi possível concluir.");
  const ok = (msg: string) => { setError(""); setNotice(msg); showNotice?.(msg); };

  const sessions = useQuery({
    queryKey: ["sessions", user?.id],
    queryFn: () => api.listSessions({ token }),
    enabled: Boolean(token && user),
  });
  const devices = useQuery({
    queryKey: ["trusted-devices", user?.id],
    queryFn: () => api.listTrustedDevices({ token }),
    enabled: Boolean(token && user),
  });
  const [editingDevice, setEditingDevice] = useState<number | null>(null);
  const [deviceName, setDeviceName] = useState("");
  const [confirmRevokeDevice, setConfirmRevokeDevice] = useState<number | null>(null);
  const recoveryStatus = useQuery({
    queryKey: ["account-recovery", user?.id],
    queryFn: () => api.accountRecoveryStatus({ token }),
    enabled: Boolean(token && user),
  });
  const passkeys = useQuery({
    queryKey: ["passkeys", user?.id],
    queryFn: () => api.passkeyList({ token }),
    enabled: Boolean(token && user),
  });

  const revokeOne = useMutation({
    mutationFn: (sessionId: number) => api.revokeSession({ token, sessionId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      ok("Sessão encerrada.");
    },
    onError: fail,
  });
  const renameDevice = useMutation({
    mutationFn: (vars: { deviceId: number; label: string }) =>
      api.renameTrustedDevice({ token, ...vars }),
    onSuccess: () => {
      setEditingDevice(null);
      queryClient.invalidateQueries({ queryKey: ["trusted-devices"] });
      ok("Aparelho renomeado.");
    },
    onError: fail,
  });
  const revokeDevice = useMutation({
    mutationFn: (vars: { deviceId: number; current: boolean }) =>
      api.revokeTrustedDevice({ token, deviceId: vars.deviceId }),
    onSuccess: (r, vars) => {
      setConfirmRevokeDevice(null);
      queryClient.invalidateQueries({ queryKey: ["trusted-devices"] });
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      if (vars.current) {
        ok("Este aparelho foi esquecido e a sessão encerrada. Recarregando…");
        window.setTimeout(() => window.location.reload(), 900);
      } else {
        ok(r.revokedSessions > 0
          ? `Aparelho esquecido e ${r.revokedSessions} sessão(ões) encerrada(s).`
          : "Aparelho esquecido.");
      }
    },
    onError: fail,
  });
  const revokeOthers = useMutation({
    mutationFn: () => api.revokeOtherSessions({ token }),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      ok(r.revoked > 0 ? `Outras sessões encerradas (${r.revoked}).` : "Nenhuma outra sessão ativa.");
    },
    onError: fail,
  });
  const changePw = useMutation({
    mutationFn: () => api.changePassword({ token, currentPassword, newPassword }),
    onSuccess: () => {
      setCurrentPassword(""); setNewPassword("");
      queryClient.invalidateQueries({ queryKey: ["sessions"] });
      ok("Senha trocada. As outras sessões foram encerradas.");
    },
    onError: fail,
  });
  const genRecovery = useMutation({
    mutationFn: () => api.generateAccountRecoveryCodes({ token, password: recoveryPassword }),
    onSuccess: (r) => {
      setRecoveryPassword(""); setRecoveryCodes(r.codes);
      setCopyOk(null); setDownloaded(false); setError("");
      queryClient.invalidateQueries({ queryKey: ["account-recovery"] });
    },
    onError: fail,
  });
  const addPasskey = useMutation({
    mutationFn: async (stepUpPassword?: string) => {
      const opts = await api.passkeyRegisterOptions({ token, stepUpPassword });
      const cred = await navigator.credentials.create({
        publicKey: {
          challenge: b64urlToBytes(opts.challenge).buffer as ArrayBuffer,
          rp: { id: opts.rpId, name: "Meryw" },
          user: {
            id: b64urlToBytes(opts.userId).buffer as ArrayBuffer,
            name: opts.userName,
            displayName: opts.userDisplayName,
          },
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -257 },
            { type: "public-key", alg: -8 },
          ],
          authenticatorSelection: {
            residentKey: "preferred",
            userVerification: "required",
          },
          attestation: "none",
          timeout: 120_000,
          excludeCredentials: opts.excludeCredentialIds.map((id) => ({
            type: "public-key" as const,
            id: b64urlToBytes(id).buffer as ArrayBuffer,
          })),
        },
      }) as PublicKeyCredential | null;
      if (!cred) throw new Error("Registro da passkey cancelado.");
      const resp = cred.response as AuthenticatorAttestationResponse;
      await api.passkeyRegister({
        token,
        credentialId: bytesToB64url(cred.rawId),
        clientDataJSON: bytesToB64url(resp.clientDataJSON),
        attestationObject: bytesToB64url(resp.attestationObject),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["passkeys"] });
      ok("Passkey registrada. Você já pode entrar com biometria.");
    },
    onError: (e) => fail(passkeyError(e,
      "Não foi possível registrar a passkey neste aparelho.",
      "Registro da passkey cancelado. Tente de novo quando quiser.")),
  });
  const removePasskey = useMutation({
    mutationFn: (vars: { passkeyId: number; stepUpPassword?: string }) =>
      api.passkeyRemove({
        token, passkeyId: vars.passkeyId, stepUpPassword: vars.stepUpPassword,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["passkeys"] });
      ok("Passkey removida.");
    },
    onError: fail,
  });

  if (!token || !user) return null;
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3 text-base font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
  const btnCls = "rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-black text-[var(--on-accent)] disabled:opacity-60";
  const ghostCls = "inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold disabled:opacity-60";

  const downloadRecovery = () => {
    if (!recoveryCodes) return;
    const content = [
      "Meryw — códigos de recuperação da conta (esqueci a senha)",
      `Gerados em ${new Date().toLocaleDateString("pt-BR")}.`,
      "",
      "Guarde em local seguro. Quem tiver um código pode redefinir a",
      "senha da conta (com o 2FA, se estiver ativo). Cada código vale",
      "uma única vez. Gerar códigos novos invalida os antigos.",
      "",
      ...recoveryCodes,
      "",
    ].join("\n");
    downloadBlob(content, "painel-financeiro-recuperacao-conta.txt", "text/plain;charset=utf-8");
    setDownloaded(true);
  };

  return (
    <section aria-label="Segurança da conta" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <KeyRound size={18} className="text-[var(--brand)]" />
        <h2 className="text-lg font-black tracking-tight">Segurança da conta</h2>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
      {notice && !error && <p role="status" className="mt-3 rounded-lg bg-[var(--brand-soft)] px-3 py-2.5 text-sm font-bold text-[var(--brand)]">{notice}</p>}

      <h3 className="mt-5 flex items-center gap-2 text-sm font-black">
        <MonitorSmartphone size={16} className="text-[var(--brand)]" /> Aparelhos confiáveis
      </h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Cada celular, PC e navegador é reconhecido uma única vez: entrar de um
        aparelho desta lista não gera alerta de novo acesso. Aparelho
        desconhecido gera o alerta e entra para a lista. Esqueça um aparelho
        para encerrar as sessões dele e voltar a ser avisado se ele entrar.
      </p>
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {(devices.data?.devices ?? []).map((d) => (
          <li key={d.id} className="py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-black">
                  {d.label}
                  {d.current && (
                    <span className="ml-2 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
                      este aparelho
                    </span>
                  )}
                </p>
                <p className="text-xs text-[var(--dim)]">
                  primeiro acesso {new Date(d.firstSeenAt).toLocaleString("pt-BR")}
                  {" · "}último {new Date(d.lastSeenAt).toLocaleString("pt-BR")}
                  {d.loginCount > 0 ? ` · ${d.loginCount} entrada(s)` : ""}
                  {d.activeSessions > 0 ? ` · ${d.activeSessions} sessão(ões) ativa(s)` : ""}
                </p>
              </div>
              <button type="button"
                onClick={() => { setEditingDevice(d.id); setDeviceName(d.label); }}
                aria-label={`Renomear aparelho ${d.label}`}
                className="rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold">
                Renomear
              </button>
              {confirmRevokeDevice === d.id ? (
                <button type="button" disabled={revokeDevice.isPending}
                  onClick={() => revokeDevice.mutate({ deviceId: d.id, current: d.current })}
                  aria-label={`Confirmar esquecer aparelho ${d.label}`}
                  className="rounded-full bg-[var(--expense)] px-3.5 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
                  {revokeDevice.isPending ? "Esquecendo…" : d.current ? "Esquecer e sair mesmo?" : "Esquecer mesmo?"}
                </button>
              ) : (
                <button type="button"
                  onClick={() => setConfirmRevokeDevice(d.id)}
                  aria-label={`Esquecer aparelho ${d.label}`}
                  className="rounded-full border border-[var(--expense)] px-3.5 py-2 text-xs font-extrabold text-[var(--expense)]">
                  Esquecer
                </button>
              )}
            </div>
            {editingDevice === d.id && (
              <form className="mt-2 flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (deviceName.trim()) {
                    renameDevice.mutate({ deviceId: d.id, label: deviceName.trim() });
                  }
                }}>
                <input aria-label="Nome do aparelho" value={deviceName} maxLength={60}
                  onChange={(e) => setDeviceName(e.target.value)}
                  placeholder="Ex.: Celular do Gustavo"
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-base font-semibold outline-none focus:border-[var(--brand)]" />
                <button type="submit" disabled={renameDevice.isPending || !deviceName.trim()}
                  className="rounded-full bg-[var(--accent)] px-4 py-2.5 text-xs font-black text-[var(--on-accent)] disabled:opacity-60">
                  Salvar nome
                </button>
                <button type="button" onClick={() => setEditingDevice(null)}
                  className="rounded-full border border-[var(--border)] px-4 py-2.5 text-xs font-extrabold">
                  Cancelar
                </button>
              </form>
            )}
          </li>
        ))}
        {devices.isSuccess && (devices.data?.devices ?? []).length === 0 && (
          <li className="py-2.5 text-sm text-[var(--dim)]">
            Nenhum aparelho fixado ainda — o próximo login fixa este aparelho.
          </li>
        )}
      </ul>

      <h3 className="mt-5 flex items-center gap-2 text-sm font-black">
        <MonitorSmartphone size={16} className="text-[var(--brand)]" /> Sessões ativas
      </h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        A sessão dura 7 dias e renova com o uso. Encerre qualquer aparelho que você não reconheça.
      </p>
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {(sessions.data?.sessions ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black">
                {s.deviceLabel}
                {s.current && (
                  <span className="ml-2 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
                    este aparelho
                  </span>
                )}
              </p>
              <p className="text-xs text-[var(--dim)]">
                desde {new Date(s.createdAt).toLocaleString("pt-BR")}
                {s.lastSeenAt ? ` · último uso ${new Date(s.lastSeenAt).toLocaleString("pt-BR")}` : ""}
              </p>
            </div>
            {!s.current && (
              <button type="button" disabled={revokeOne.isPending}
                onClick={() => revokeOne.mutate(s.id)}
                aria-label={`Encerrar sessão ${s.deviceLabel}`}
                className="rounded-full border border-[var(--expense)] px-3.5 py-2 text-xs font-extrabold text-[var(--expense)] disabled:opacity-60">
                Encerrar
              </button>
            )}
          </li>
        ))}
      </ul>
      <button type="button" disabled={revokeOthers.isPending}
        onClick={() => revokeOthers.mutate()} className={`${ghostCls} mt-2`}>
        Encerrar todas as outras sessões
      </button>

      <h3 className="mt-6 text-sm font-black">Trocar a senha</h3>
      <form className="mt-2 space-y-3" onSubmit={(e) => { e.preventDefault(); setError(""); changePw.mutate(); }}>
        <label className={labelCls}>
          Senha atual
          <input aria-label="Senha atual" type="password" autoComplete="current-password"
            value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Sua senha atual" className={inputCls} />
        </label>
        <label className={labelCls}>
          Nova senha (mínimo de 10 caracteres, nada de senha óbvia)
          <input aria-label="Nova senha" type="password" autoComplete="new-password"
            value={newPassword} onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Nova senha" className={inputCls} />
        </label>
        <button type="submit"
          disabled={changePw.isPending || !currentPassword || newPassword.length < 10}
          className={btnCls}>
          {changePw.isPending ? "Trocando…" : "Trocar senha"}
        </button>
      </form>

      <h3 className="mt-6 text-sm font-black">Recuperação da conta (esqueci a senha)</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Gere códigos de recuperação e guarde fora do painel: com um deles você
        redefine a senha na tela de entrada, sem depender de e-mail.
        {recoveryStatus.data && (
          <> Códigos válidos agora: <span className="num font-black">{recoveryStatus.data.codesRemaining}</span>.</>
        )}
      </p>
      {recoveryCodes ? (
        <div className="mt-3 rounded-2xl bg-[var(--amber-soft)] p-4">
          <p className="text-sm font-black text-[var(--warn)]">
            Guarde estes códigos agora — eles só aparecem desta vez.
          </p>
          <ul className="num mt-3 grid grid-cols-2 gap-2 text-center text-sm font-black">
            {recoveryCodes.map((c) => (
              <li key={c} className="select-all rounded-lg bg-[var(--surface)] px-2 py-2">{c}</li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button"
              onClick={() => { void copyTextToClipboard(recoveryCodes.join("\n")).then(setCopyOk); }}
              className={ghostCls}>
              {copyOk ? <><Check size={15} strokeWidth={3} /> Códigos copiados</> : <><Copy size={15} /> Copiar códigos</>}
            </button>
            <button type="button" onClick={downloadRecovery} className={ghostCls}>
              {downloaded
                ? <><Check size={15} strokeWidth={3} /> Arquivo baixado</>
                : <><Download size={15} /> Baixar códigos (.txt)</>}
            </button>
            <button type="button" onClick={() => setRecoveryCodes(null)}
              className="rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-black text-[var(--on-accent)]">
              Já guardei
            </button>
          </div>
          <div aria-live="polite">
            {copyOk === false && (
              <p role="alert" className="mt-2 text-sm font-bold text-[var(--expense)]">
                Não foi possível copiar automaticamente. Use “Baixar códigos (.txt)”
                ou toque em cada código para selecionar e copiar manualmente.
              </p>
            )}
          </div>
        </div>
      ) : (
        <form className="mt-2 space-y-3" onSubmit={(e) => { e.preventDefault(); setError(""); genRecovery.mutate(); }}>
          <label className={labelCls}>
            Sua senha, para gerar códigos novos (os antigos são invalidados)
            <input aria-label="Senha para gerar códigos de recuperação" type="password"
              autoComplete="current-password" value={recoveryPassword}
              onChange={(e) => setRecoveryPassword(e.target.value)}
              placeholder="Sua senha" className={inputCls} />
          </label>
          <button type="submit" disabled={genRecovery.isPending || !recoveryPassword} className={btnCls}>
            {genRecovery.isPending ? "Gerando…" : "Gerar códigos de recuperação"}
          </button>
        </form>
      )}

      <h3 className="mt-6 flex items-center gap-2 text-sm font-black">
        <Fingerprint size={16} className="text-[var(--brand)]" /> Passkey (biometria)
      </h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Entre com a digital, o rosto ou o PIN do aparelho, sem digitar a senha.
        A senha (e o 2FA, se ativo) continua valendo como alternativa.
        A passkey fica amarrada a este endereço do site.
      </p>
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {(passkeys.data?.passkeys ?? []).map((pk) => (
          <li key={pk.id} className="flex flex-wrap items-center gap-2 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black">{pk.label}</p>
              <p className="text-xs text-[var(--dim)]">
                desde {new Date(pk.createdAt).toLocaleDateString("pt-BR")}
                {pk.lastUsedAt ? ` · último uso ${new Date(pk.lastUsedAt).toLocaleString("pt-BR")}` : ""}
              </p>
            </div>
            <button type="button" disabled={removePasskey.isPending}
              onClick={() => stepUp.request(
                "Remover esta passkey?",
                `A passkey "${pk.label}" deixará de entrar na sua conta. A senha e o 2FA continuam valendo.`,
                (pw) => removePasskey.mutateAsync(
                  { passkeyId: pk.id, stepUpPassword: pw }),
              )}
              aria-label={`Remover passkey ${pk.label}`}
              className="rounded-full border border-[var(--expense)] px-3.5 py-2 text-xs font-extrabold text-[var(--expense)] disabled:opacity-60">
              Remover
            </button>
          </li>
        ))}
      </ul>
      {passkeySupported() ? (
        <button type="button" disabled={addPasskey.isPending}
          onClick={() => {
            setError("");
            stepUp.request(
              "Registrar passkey neste aparelho",
              "Uma passkey nova é uma chave permanente da conta: depois de confirmar a senha, o aparelho pede a biometria/PIN.",
              (pw) => addPasskey.mutateAsync(pw),
            );
          }}
          className={`${btnCls} mt-2 inline-flex items-center gap-2`}>
          <Fingerprint size={15} />
          {addPasskey.isPending ? "Aguardando o aparelho…" : "Registrar passkey neste aparelho"}
        </button>
      ) : (
        <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
          Este navegador não oferece passkey. Use a senha e o 2FA normalmente.
        </p>
      )}
      {stepUp.element}
    </section>
  );
}

const AUDIT_LABELS: Record<string, string> = {
  login: "Login", login_falhou: "Login falhou", registro: "Conta criada",
  "2fa_ativado": "2FA ativado", "2fa_desativado": "2FA desativado",
  sessao_revogada: "Sessão encerrada", sessoes_revogadas: "Outras sessões encerradas",
  senha_trocada: "Senha trocada", perfil_atualizado: "Perfil atualizado", senha_recuperada: "Senha recuperada com código",
  recuperacao_falhou: "Recuperação de senha falhou",
  codigos_recuperacao_conta: "Códigos de recuperação da conta gerados",
  passkey_registrada: "Passkey registrada", passkey_removida: "Passkey removida",
  passkey_suspeita: "Passkey suspeita recusada",
  confirmacao_senha: "Senha confirmada (ação sensível)",
  confirmacao_senha_falhou: "Confirmação de senha falhou",
  config_registros: "Configuração de registros",
  usuario_papel: "Papel de usuário alterado",
  usuario_suspenso: "Usuário suspenso", usuario_reativado: "Usuário reativado",
  visao_publica_mascara: "Máscara da visão pública",
  visao_publica: "Visão pública ligada/desligada",
  backup_conectar_inicio: "Backup: conexão iniciada",
  backup_desconectado: "Backup desconectado",
  backup_senha_definida: "Senha do backup definida",
  backup_manual: "Backup manual", backup_baixado: "Backup baixado",
  backup_restaurado: "Backup restaurado",
  assinatura_status: "Assinatura alterada",
  usuario_nickname: "Nickname alterado",
  manutencao: "Modo manutenção",
  plano_criado: "Plano criado", plano_editado: "Plano editado",
  plano_excluido: "Plano excluído",
  cupom_criado: "Cupom criado", cupom_editado: "Cupom editado",
  cupom_excluido: "Cupom excluído",
  licencas_geradas: "Licenças VIP geradas",
  licenca_revogada: "Licença revogada", licenca_excluida: "Licença excluída",
  licenca_resgatada: "Licença resgatada",
  ticket_aberto: "Ticket aberto", ticket_resposta: "Ticket respondido",
  ticket_fechado: "Ticket fechado", ticket_reaberto: "Ticket reaberto",
  ticket_assumido: "Ticket assumido", ticket_liberado: "Ticket liberado",
  ticket_transferido: "Ticket transferido", ticket_atualizado: "Ticket atualizado",
  ticket_nota_interna: "Nota interna de ticket",
  ticket_categoria_criada: "Categoria de ticket criada",
  ticket_categoria_editada: "Categoria de ticket editada",
  ticket_categoria_excluida: "Categoria de ticket excluída",
  config_site: "Configurações do site",
  noticia_criada: "Aviso criado", noticia_editada: "Aviso editado",
  noticia_excluida: "Aviso excluído", noticia_suspensa: "Aviso suspenso",
  noticia_reativada: "Aviso reativado",
  banner_criado: "Banner criado", banner_editado: "Banner editado",
  banner_excluido: "Banner excluído", banner_suspenso: "Banner suspenso",
  banner_reativado: "Banner reativado",
  comunicado_enviado: "Comunicado enviado",
};
const auditLabel = (action: string) => AUDIT_LABELS[action] ?? action;

/* ---------------- Console de auditoria, estatísticas, assinaturas,
   planos/cupons/licenças e tickets (admin + suporte) ---------------- */

const SUBSCRIPTION_LABELS: Record<SubscriptionStatus, string> = {
  gratuita: "Gratuita", paga: "Paga", atrasada: "Atrasada",
};
const TICKET_CATEGORY_LABELS: Record<string, string> = {
  geral: "Geral", conta: "Conta", pagamento: "Pagamento",
  tecnico: "Técnico", sugestao: "Sugestão", outro: "Outro",
};
const ticketCategoryLabel = (t: { category: string; categoryName: string | null }) =>
  t.categoryName ?? TICKET_CATEGORY_LABELS[t.category] ?? t.category;
const TICKET_PRIORITY_LABELS: Record<TicketPriority, string> = {
  baixa: "Baixa", media: "Média", alta: "Alta",
};
const ticketStatusLabel = (st: string) =>
  st === "aberto" ? "Aberto"
    : st === "em_atendimento" ? "Em atendimento"
    : st === "aguardando_usuario" ? "Aguardando usuário" : "Fechado";
const ticketStatusCls = (st: string) =>
  st === "aberto"
    ? "bg-[var(--amber-soft)] text-[var(--warn)]"
    : st === "em_atendimento"
      ? "bg-[var(--brand-soft)] text-[var(--brand)]"
      : st === "aguardando_usuario"
        ? "bg-[var(--surface-alt)] text-[var(--brand)]"
        : "bg-[var(--surface-alt)] text-[var(--dim)]";
const priorityCls = (pr: string) =>
  pr === "alta"
    ? "bg-[var(--expense)] text-[var(--on-expense)]"
    : pr === "media"
      ? "bg-[var(--amber-soft)] text-[var(--warn)]"
      : "bg-[var(--surface-alt)] text-[var(--dim)]";
const durationLabel = (days: number | null) =>
  days === null ? "vitalícia" : `${days} dias`;

type AuditEntry = ApiResponse<typeof api, "adminAuditLog">["entries"][number];

/* Console de auditoria estilo terminal (tail -f): busca os registros
   novos a cada 4 segundos e acrescenta no fim, com rolagem
   automática. Dá para pausar, filtrar por texto e limpar a
   visualização (limpar não apaga nada no servidor). */
function AuditConsole() {
  const { token } = useAuth();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [paused, setPaused] = useState(false);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const lastIdRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const append = (rows: AuditEntry[]) => {
    if (rows.length === 0) return;
    lastIdRef.current = Math.max(lastIdRef.current, rows[rows.length - 1]?.id ?? 0);
    setEntries((prev) => {
      const have = new Set(prev.map((e) => e.id));
      const merged = [...prev, ...rows.filter((e) => !have.has(e.id))];
      return merged.slice(-400);
    });
  };

  const loadInitial = () => {
    setError("");
    api.adminAuditLog({ token, limit: 200 })
      .then((r) => { append(r.entries); setLoaded(true); })
      .catch((e) => setError(e instanceof Error ? e.message : "Não foi possível carregar o console."));
  };
  useEffect(() => {
    loadInitial();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (paused || !loaded) return;
    const timer = window.setInterval(() => {
      api.adminAuditLog({ token, afterId: lastIdRef.current, limit: 200 })
        .then((r) => { append(r.entries); setError(""); })
        .catch(() => undefined);
    }, 4000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, loaded, token]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries, search]);

  const visible = entries.filter((e) => {
    if (!search.trim()) return true;
    const hay = `${e.action} ${auditLabel(e.action)} ${e.detail ?? ""} ${e.actorEmail ?? ""}`.toLowerCase();
    return hay.includes(search.trim().toLowerCase());
  });

  const lineColor = (action: string) =>
    /falhou|suspeita|suspenso/.test(action)
      ? "text-red-400"
      : /ticket|licenca|manutencao/.test(action)
        ? "text-amber-300"
        : /login|registro/.test(action)
          ? "text-emerald-300"
          : "text-sky-300";

  return (
    <section aria-label="Console de auditoria" className="card min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck size={18} className="text-[var(--brand)]" />
        <h2 className="text-lg font-black tracking-tight">Console de auditoria</h2>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold ${paused ? "bg-[var(--surface-alt)] text-[var(--dim)]" : "bg-[var(--brand-soft)] text-[var(--brand)]"}`}>
          <span className={`h-2 w-2 rounded-full ${paused ? "bg-[var(--dim)]" : "animate-pulse bg-emerald-500"}`} aria-hidden />
          {paused ? "pausado" : "ao vivo · tail -f"}
        </span>
        <span className="num ml-auto text-xs font-semibold text-[var(--dim)]">
          {visible.length} linha{visible.length === 1 ? "" : "s"}
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Logins, 2FA, backup, usuários, tickets, licenças e configurações —
        os registros novos aparecem sozinhos no fim do terminal.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-48">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" aria-hidden />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            aria-label="Filtrar o console" placeholder="Filtrar (ex.: login, ticket, e-mail…)"
            className="w-full rounded-full border border-[var(--border)] bg-[var(--bg)] py-2.5 pl-9 pr-3 text-sm font-semibold outline-none focus:border-[var(--brand)]" />
        </label>
        <button type="button" onClick={() => setPaused((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-xs font-extrabold hover:border-[var(--brand)]">
          {paused ? <Play size={14} /> : <Pause size={14} />}
          {paused ? "Continuar" : "Pausar"}
        </button>
        <button type="button" onClick={() => setEntries([])}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-xs font-extrabold hover:border-[var(--brand)]">
          <Trash2 size={14} /> Limpar visualização
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">
          <span className="min-w-0 flex-1">{error}</span>
          <button type="button" onClick={loadInitial}
            className="rounded-full border border-current px-3 py-1 text-xs font-extrabold">
            Tentar de novo
          </button>
        </p>
      )}
      <div ref={scrollRef} role="log" aria-label="Registros de auditoria"
        className="mt-3 h-80 overflow-y-auto overscroll-contain rounded-2xl bg-[#0a0f1a] p-3 font-mono text-[11px] leading-relaxed text-slate-300 sm:text-xs">
        <p className="text-slate-500">$ tail -f auditoria.log{paused ? "  # pausado" : ""}</p>
        {visible.map((e) => (
          <p key={e.id} className="break-words">
            <span className="text-slate-500">[{new Date(e.createdAt).toLocaleString("pt-BR")}]</span>{" "}
            <span className={`font-bold ${lineColor(e.action)}`}>{auditLabel(e.action)}</span>
            {e.detail ? <span className="text-slate-200"> · {e.detail}</span> : null}
            <span className="text-slate-500"> — {e.actorEmail ?? "sistema"}</span>
          </p>
        ))}
        {loaded && visible.length === 0 && (
          <p className="text-slate-500">
            {search ? "Nenhuma linha combina com o filtro." : "Aguardando registros…"}
          </p>
        )}
        {!loaded && !error && <p className="text-slate-500">Carregando…</p>}
        <p className="text-emerald-400">$ <span className="animate-pulse">▊</span></p>
      </div>
      <p className="mt-2 text-[11px] text-[var(--dim)]">
        Limpar só esvazia a tela; os registros continuam guardados no servidor.
      </p>
    </section>
  );
}

/* Estatísticas de uso (analytics) do painel admin. */
function StatsSection() {
  const { token } = useAuth();
  const stats = useQuery({
    queryKey: ["admin-stats"],
    queryFn: () => api.adminStats({ token }),
    refetchInterval: 60_000,
  });
  const d = stats.data;
  const maxActivity = Math.max(
    1, ...(d?.activity14.map((x) => Math.max(x.logins, x.transactions)) ?? [1]),
  );
  const card = (label: string, value: number | string, hint: string) => (
    <div className="min-w-0 rounded-2xl bg-[var(--surface-alt)] px-3.5 py-3 sm:px-4">
      <p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">{label}</p>
      <p className="num mt-0.5 break-words text-2xl font-black tracking-tight">{value}</p>
      <p className="text-xs font-semibold text-[var(--dim)]">{hint}</p>
    </div>
  );
  return (
    <section aria-label="Estatísticas de uso" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <BarChart3 size={18} className="text-[var(--brand)]" />
        <h2 className="text-lg font-black tracking-tight">Estatísticas de uso</h2>
      </div>
      {stats.isPending && <p className="mt-3 text-sm text-[var(--dim)]">Carregando estatísticas…</p>}
      {stats.error && (
        <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">
          Não foi possível carregar as estatísticas.
        </p>
      )}
      {d && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {card("Usuários", d.users.total,
              `${d.users.new7} novo(s) em 7 dias · ${d.users.active7} ativo(s)`)}
            {card("Lançamentos", d.transactions.total,
              `${d.transactions.last7} em 7 dias · ${d.transactions.last30} em 30`)}
            {card("Logins", d.logins.last24h,
              `nas últimas 24h · ${d.logins.last7} em 7 dias`)}
            {card("Tickets abertos", d.tickets.open,
              `${d.tickets.total} no total`)}
            {card("Assinaturas pagas", d.subscriptions.paga,
              `${d.subscriptions.atrasada} atrasada(s) · ${d.subscriptions.gratuita} gratuita(s)`)}
            {card("Admins", d.users.admins,
              d.users.suspended ? `${d.users.suspended} conta(s) suspensa(s)` : "nenhuma conta suspensa")}
            {card("Ativos em 30 dias", d.users.active30,
              `${d.users.new30} conta(s) nova(s) no período`)}
            {card("Eventos de auditoria", d.auditEvents7, "nos últimos 7 dias")}
          </div>

          <h3 className="mt-5 text-sm font-black">Atividade dos últimos 14 dias</h3>
          <p className="text-xs font-semibold text-[var(--dim)]">
            <span aria-hidden className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[var(--brand)] align-[-1px]" />logins ·{" "}
            <span aria-hidden className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-[var(--accent)] align-[-1px]" />lançamentos criados
          </p>
          <div className="mt-2 flex h-28 items-end gap-1 sm:gap-1.5" role="img"
            aria-label="Gráfico de logins e lançamentos por dia nos últimos 14 dias">
            {d.activity14.map((day) => (
              <div key={day.date} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                <div className="flex h-20 w-full items-end justify-center gap-0.5">
                  <div title={`${day.date}: ${day.logins} login(s)`}
                    className="w-1/3 rounded-t bg-[var(--brand)]"
                    style={{ height: `${Math.max(3, (day.logins / maxActivity) * 100)}%` }} />
                  <div title={`${day.date}: ${day.transactions} lançamento(s)`}
                    className="w-1/3 rounded-t bg-[var(--accent)]"
                    style={{ height: `${Math.max(3, (day.transactions / maxActivity) * 100)}%` }} />
                </div>
                <span className="num text-[9px] font-bold text-[var(--dim)]">
                  {day.date.slice(8, 10)}<span className="hidden sm:inline">/{day.date.slice(5, 7)}</span>
                </span>
              </div>
            ))}
          </div>

          <h3 className="mt-5 text-sm font-black">Logins recentes</h3>
          <ul className="mt-2 divide-y divide-[var(--border)]">
            {d.recentLogins.map((l, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-x-2 py-2 text-sm">
                <span className="font-black">{l.name}</span>
                {l.username && <span className="font-bold text-[var(--brand)]">@{l.username}</span>}
                <span className="break-words text-xs text-[var(--dim)]">
                  {l.email} · {l.method} · {l.deviceLabel} ·{" "}
                  {new Date(l.createdAt).toLocaleString("pt-BR")}
                </span>
              </li>
            ))}
            {d.recentLogins.length === 0 && (
              <li className="py-2 text-sm font-semibold text-[var(--dim)]">Nenhum login registrado ainda.</li>
            )}
          </ul>
        </>
      )}
    </section>
  );
}

type AdminUserRow = ApiResponse<typeof api, "adminOverview">["users"][number];

/* Financeiro/assinaturas: quem está gratuita, paga ou atrasada,
   organizado por status com contadores. Sem cobrança real. */
function SubscriptionsSection({ users, showNotice }: {
  users: AdminUserRow[]; showNotice: (m: string) => void;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<"todas" | SubscriptionStatus>("todas");
  const [error, setError] = useState("");
  const counts = {
    gratuita: users.filter((u) => u.subscriptionStatus === "gratuita").length,
    paga: users.filter((u) => u.subscriptionStatus === "paga").length,
    atrasada: users.filter((u) => u.subscriptionStatus === "atrasada").length,
  };
  const setStatus = useMutation({
    mutationFn: (args: { userId: number; status: SubscriptionStatus }) =>
      api.adminSetSubscription({ token, ...args }),
    onSuccess: (_r, args) => {
      setError("");
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      queryClient.invalidateQueries({ queryKey: ["admin-stats"] });
      showNotice(`Assinatura marcada como ${SUBSCRIPTION_LABELS[args.status].toLowerCase()}.`);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar."),
  });
  const visible = users.filter((u) => filter === "todas" || u.subscriptionStatus === filter);
  const chip = (value: "todas" | SubscriptionStatus, label: string, n: number) => (
    <button type="button" aria-pressed={filter === value}
      onClick={() => setFilter(value)}
      className={`rounded-full border px-3.5 py-2 text-xs font-extrabold ${filter === value ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
      {label} · <span className="num">{n}</span>
    </button>
  );
  return (
    <section aria-label="Financeiro e assinaturas" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <Wallet size={18} className="text-[var(--brand)]" />
        <h2 className="text-lg font-black tracking-tight">Financeiro · assinaturas</h2>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Controle manual de quem está com a assinatura gratuita, paga ou
        atrasada. Não há cobrança automática — é só a organização.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {chip("todas", "Todas", users.length)}
        {chip("paga", "Pagas", counts.paga)}
        {chip("atrasada", "Atrasadas", counts.atrasada)}
        {chip("gratuita", "Gratuitas", counts.gratuita)}
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
      <ul className="mt-3 divide-y divide-[var(--border)]">
        {visible.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-2 py-3">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                <span className="break-words">{u.name}</span>
                {u.username && <span className="text-[var(--brand)]">@{u.username}</span>}
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${u.subscriptionStatus === "paga" ? "bg-[var(--brand-soft)] text-[var(--brand)]" : u.subscriptionStatus === "atrasada" ? "bg-[var(--expense)] text-[var(--on-expense)]" : "bg-[var(--surface-alt)] text-[var(--dim)]"}`}>
                  {SUBSCRIPTION_LABELS[u.subscriptionStatus]}
                </span>
              </p>
              <p className="break-words text-xs text-[var(--dim)]">
                {u.email}
                {u.planName ? ` · plano ${u.planName}` : " · sem plano"}
                {u.planExpiresAt
                  ? ` até ${new Date(u.planExpiresAt).toLocaleDateString("pt-BR")}` : ""}
                {u.subscriptionUpdatedAt
                  ? ` · atualizado em ${new Date(u.subscriptionUpdatedAt).toLocaleDateString("pt-BR")}` : ""}
              </p>
            </div>
            <label className="text-xs font-extrabold text-[var(--dim)]">
              Status
              <Dropdown ariaLabel={`Assinatura de ${u.name}`}
                value={u.subscriptionStatus}
                disabled={setStatus.isPending}
                onChange={(v) => setStatus.mutate({
                  userId: u.id, status: v as SubscriptionStatus,
                })}
                wrapperClassName="ml-2 inline-block align-middle"
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm font-bold text-[var(--text)] outline-none focus:border-[var(--brand)]"
                options={[{ value: "gratuita", label: "Gratuita" },
                  { value: "paga", label: "Paga" },
                  { value: "atrasada", label: "Atrasada" }]} />
            </label>
          </li>
        ))}
        {visible.length === 0 && (
          <li className="py-3 text-sm font-semibold text-[var(--dim)]">
            Nenhum usuário com esse status.
          </li>
        )}
      </ul>
    </section>
  );
}

const ENTITLEMENT_LABELS: { key: EntitlementKey; label: string }[] = [
  { key: "exportacao", label: "Exportar planilha" },
  { key: "relatorios", label: "Relatórios / Ano em revista" },
  { key: "caixinhas", label: "Caixinhas" },
  { key: "faturas", label: "Cartões e faturas" },
  { key: "gastos_publicos", label: "Gastos públicos" },
  { key: "dividir_conta", label: "Dividir conta" },
  { key: "assinaturas", label: "Radar de assinaturas" },
  { key: "simulador", label: "Simuladores avançados (trava de tela)" },
  { key: "viagem", label: "Modo viagem" },
  { key: "importar_foto", label: "Importar por foto (trava de tela)" },
  { key: "importar_extrato", label: "Importar extrato/planilha" },
  { key: "termometro", label: "Termômetro de liberdade" },
  { key: "cofre_quase", label: "Cofre do quase comprei" },
  { key: "previsao_fatura", label: "Previsão de fatura" },
  { key: "vazamentos", label: "Mapa de vazamentos" },
  { key: "desafio_dois", label: "Desafio a dois" },
  { key: "capsula_tempo", label: "Cápsula do tempo" },
  { key: "modo_salario", label: "Modo salário" },
  { key: "dia_perfeito", label: "Dia perfeito" },
  { key: "horas_vida", label: "Preço em horas de vida" },
  { key: "arvore_patrimonio", label: "Árvore do patrimônio" },
  { key: "orcamentos", label: "Orçamentos por categoria" },
  { key: "metas", label: "Metas e conquistas" },
  { key: "calendario", label: "Calendário financeiro" },
  { key: "parcelamentos", label: "Parcelamentos abertos" },
  { key: "perfil_publico", label: "Perfil público de membro" },
  { key: "central_financeira", label: "Central financeira" },
  { key: "organizacao", label: "Organização avançada" },
  { key: "expansao", label: "Expansão Meryw" },
];
const emptyEntitlements = (): Record<EntitlementKey, boolean> =>
  Object.fromEntries(ENTITLEMENT_LABELS.map((e) => [e.key, false])) as Record<EntitlementKey, boolean>;
/* Padrão de plano novo pelo preço, igual ao servidor. */
const defaultEntitlements = (priceCents: number): Record<EntitlementKey, boolean> => {
  const out = emptyEntitlements();
  if (priceCents <= 0) {
    for (const k of ["dividir_conta", "simulador", "importar_extrato", "termometro",
      "cofre_quase", "vazamentos", "capsula_tempo", "modo_salario", "dia_perfeito",
      "horas_vida", "arvore_patrimonio", "orcamentos", "metas", "calendario",
      "parcelamentos", "perfil_publico", "central_financeira", "organizacao", "expansao"] as EntitlementKey[]) out[k] = true;
    return out;
  }
  for (const e of ENTITLEMENT_LABELS) out[e.key] = true;
  if (priceCents < 3000) out.gastos_publicos = false;
  return out;
};

/* Planos, cupons e licenças VIP (admin). */
function CommerceSections({ showNotice, sub }: { showNotice: (m: string) => void; sub: string }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const commerce = useQuery({
    queryKey: ["commerce"],
    queryFn: () => api.adminCommerce({ token }),
  });
  const plans = commerce.data?.plans ?? [];
  const coupons = commerce.data?.coupons ?? [];
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["commerce"] });
    queryClient.invalidateQueries({ queryKey: ["licenses"] });
    queryClient.invalidateQueries({ queryKey: ["admin"] });
  };
  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : "Não foi possível concluir.");
  const done = (msg: string) => { setError(""); refresh(); showNotice(msg); };

  /* --- planos --- */
  const [planId, setPlanId] = useState<number | null>(null);
  const [planName, setPlanName] = useState("");
  const [planPrice, setPlanPrice] = useState("");
  const [planFeatures, setPlanFeatures] = useState("");
  const [planActive, setPlanActive] = useState(true);
  const [planSupport, setPlanSupport] = useState<TicketPriority>("baixa");
  const [planEntitlements, setPlanEntitlements] = useState<Record<EntitlementKey, boolean>>(() => defaultEntitlements(0));
  const savePlan = useMutation({
    mutationFn: () => {
      const priceCents = parseMoneyAllowZero(planPrice);
      if (priceCents === null) throw new Error("Informe o preço do plano (ex.: 19,90 ou 0).");
      return api.adminPlanSave({
        token, id: planId, name: planName.trim(), priceCents,
        features: planFeatures, active: planActive,
        supportPriority: planSupport, entitlements: planEntitlements,
      });
    },
    onSuccess: () => {
      setPlanId(null); setPlanName(""); setPlanPrice("");
      setPlanFeatures(""); setPlanActive(true); setPlanSupport("baixa"); setPlanEntitlements(defaultEntitlements(0));
      done("Plano salvo.");
    },
    onError: fail,
  });
  const deletePlan = useMutation({
    mutationFn: (id: number) => api.adminPlanDelete({ token, id }),
    onSuccess: () => done("Plano excluído."),
    onError: fail,
  });

  /* --- cupons --- */
  const [couponId, setCouponId] = useState<number | null>(null);
  const [couponCode, setCouponCode] = useState("");
  const [couponPercent, setCouponPercent] = useState("");
  const [couponPlanId, setCouponPlanId] = useState<number | 0>(0);
  const [couponMaxUses, setCouponMaxUses] = useState("");
  const [couponExpires, setCouponExpires] = useState("");
  const [couponActive, setCouponActive] = useState(true);
  const saveCoupon = useMutation({
    mutationFn: (override?: { id: number; active: boolean }) => {
      if (override) {
        const c = coupons.find((x) => x.id === override.id);
        if (!c) throw new Error("Cupom não encontrado.");
        return api.adminCouponSave({
          token, id: c.id, code: c.code, percent: c.percent,
          planId: c.planId, maxUses: c.maxUses,
          expiresAt: c.expiresAt, active: override.active,
        });
      }
      const percent = Number(couponPercent);
      if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
        throw new Error("Desconto entre 1% e 100%.");
      }
      if (percent >= 100 && !couponPlanId) {
        throw new Error("Cupom de 100% precisa estar vinculado a um plano específico. Escolha o plano que ele ativa.");
      }
      return api.adminCouponSave({
        token, id: couponId, code: couponCode.trim(), percent,
        planId: couponPlanId || null,
        maxUses: couponMaxUses.trim() ? Number(couponMaxUses) : null,
        expiresAt: couponExpires ? `${couponExpires}T23:59:59` : null,
        active: couponActive,
      });
    },
    onSuccess: () => {
      setCouponId(null); setCouponCode(""); setCouponPercent("");
      setCouponPlanId(0); setCouponMaxUses(""); setCouponExpires("");
      setCouponActive(true);
      done("Cupom salvo.");
    },
    onError: fail,
  });
  const deleteCoupon = useMutation({
    mutationFn: (id: number) => api.adminCouponDelete({ token, id }),
    onSuccess: () => done("Cupom excluído."),
    onError: fail,
  });

  /* --- licenças --- */
  const [licPlanId, setLicPlanId] = useState<number | 0>(0);
  const [licDuration, setLicDuration] = useState<"30" | "90" | "365" | "vitalicia">("365");
  const [licQty, setLicQty] = useState("1");
  const [generated, setGenerated] = useState<string[]>([]);
  const [licSearch, setLicSearch] = useState("");
  const [licStatus, setLicStatus] = useState<"todas" | "disponivel" | "resgatada" | "revogada">("todas");
  const licenses = useQuery({
    queryKey: ["licenses", licSearch, licStatus],
    queryFn: () => api.adminLicenseList({
      token, query: licSearch.trim() || undefined, status: licStatus,
    }),
  });
  const generate = useMutation({
    mutationFn: () => {
      if (!licPlanId) throw new Error("Escolha o plano da licença.");
      return api.adminLicenseGenerate({
        token, planId: licPlanId,
        durationDays: licDuration === "vitalicia"
          ? null : (Number(licDuration) as 30 | 90 | 365),
        quantity: Math.max(1, Math.min(100, Number(licQty) || 1)),
      });
    },
    onSuccess: (r) => { setGenerated(r.codes); done(`${r.codes.length} licença(s) gerada(s).`); },
    onError: fail,
  });
  const revokeLicense = useMutation({
    mutationFn: (id: number) => api.adminLicenseRevoke({ token, id }),
    onSuccess: () => done("Licença revogada."),
    onError: fail,
  });
  const deleteLicense = useMutation({
    mutationFn: (id: number) => api.adminLicenseDelete({ token, id }),
    onSuccess: () => done("Licença excluída."),
    onError: fail,
  });

  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
  const btnCls = "rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60";
  const ghostCls = "inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold hover:border-[var(--brand)] disabled:opacity-60";

  return (
    <>
      {error && (
        <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>
      )}

      {sub === "planos" && (
      <section aria-label="Preços dos planos" className="card min-w-0 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <Crown size={18} className="text-[var(--brand)]" />
          <h2 className="text-lg font-black tracking-tight">Preços dos planos</h2>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Nome, preço, recursos e prioridade de suporte de cada plano.
          A prioridade de suporte entra no cálculo da prioridade dos
          tickets de quem assina. Sem cobrança real.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map((pl) => (
            <article key={pl.id} className="rounded-2xl border border-[var(--border)] p-4">
              <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                {pl.name}
                {!pl.active && (
                  <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">inativo</span>
                )}
              </p>
              <p className="num mt-1 text-2xl font-black tracking-tight">
                {pl.priceCents === 0 ? "Grátis" : fmt(pl.priceCents)}
                {pl.priceCents > 0 && <span className="text-xs font-bold text-[var(--dim)]">/mês</span>}
              </p>
              <ul className="mt-2 space-y-1 text-xs font-semibold text-[var(--dim)]">
                {pl.features.map((f) => (
                  <li key={f} className="flex gap-1.5"><Check size={13} className="mt-0.5 shrink-0 text-[var(--brand)]" />{f}</li>
                ))}
              </ul>
              <ul className="mt-2 space-y-1 text-xs font-semibold">
                {ENTITLEMENT_LABELS.map((e) => (
                  <li key={e.key} className={`flex gap-1.5 ${pl.entitlements[e.key] ? "" : "text-[var(--dim)] opacity-70"}`}>
                    {pl.entitlements[e.key]
                      ? <Check size={13} className="mt-0.5 shrink-0 text-[var(--income)]" aria-hidden />
                      : <X size={13} className="mt-0.5 shrink-0 text-[var(--expense)]" aria-hidden />}
                    {e.label}
                  </li>
                ))}
              </ul>
              <p className="num mt-2 text-xs font-bold text-[var(--dim)]">
                {pl.userCount} usuário(s) neste plano · suporte{" "}
                {TICKET_PRIORITY_LABELS[pl.supportPriority].toLowerCase()}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={ghostCls}
                  onClick={() => {
                    setPlanId(pl.id); setPlanName(pl.name);
                    setPlanPrice(centsToInput(pl.priceCents));
                    setPlanFeatures(pl.features.join("\n"));
                    setPlanActive(pl.active);
                    setPlanSupport(pl.supportPriority); setPlanEntitlements({ ...emptyEntitlements(), ...pl.entitlements });
                  }}>
                  <Pencil size={13} aria-hidden />Editar
                </button>
                <button type="button" className={`${ghostCls} text-[var(--expense)]`}
                  disabled={deletePlan.isPending}
                  onClick={() => deletePlan.mutate(pl.id)}>
                  Excluir
                </button>
              </div>
            </article>
          ))}
          {commerce.data && plans.length === 0 && (
            <p className="text-sm font-semibold text-[var(--dim)]">Nenhum plano ainda. Crie o primeiro abaixo.</p>
          )}
        </div>
        <form className="mt-4 grid gap-3 rounded-2xl bg-[var(--surface-alt)] p-4 sm:grid-cols-2"
          onSubmit={(e) => { e.preventDefault(); savePlan.mutate(); }}>
          <p className="text-sm font-black sm:col-span-2">
            {planId ? "Editar plano" : "Novo plano"}
          </p>
          <label className={labelCls}>Nome
            <input aria-label="Nome do plano" value={planName} maxLength={60}
              onChange={(e) => setPlanName(e.target.value)} placeholder="Ex.: PRO"
              className={inputCls} />
          </label>
          <label className={labelCls}>Preço mensal (R$)
            <input aria-label="Preço do plano" value={planPrice} inputMode="decimal"
              onChange={(e) => { setPlanPrice(e.target.value);
                if (!planId) setPlanEntitlements(defaultEntitlements(parseMoneyAllowZero(e.target.value) ?? 0)); }}
              placeholder="19,90"
              className={`${inputCls} num`} />
          </label>
          <label className={`${labelCls} sm:col-span-2`}>Recursos (um por linha)
            <textarea aria-label="Recursos do plano" value={planFeatures} rows={3}
              onChange={(e) => setPlanFeatures(e.target.value)}
              placeholder={"Tudo do Grátis\nRelatórios e exportação"}
              className={inputCls} />
          </label>
          <label className={labelCls}>Prioridade de suporte do plano
            <Dropdown ariaLabel="Prioridade de suporte do plano" value={planSupport}
              onChange={(v) => setPlanSupport(v as TicketPriority)}
              className={inputCls}
              options={(Object.keys(TICKET_PRIORITY_LABELS) as TicketPriority[]).map((pr) => ({
                value: pr, label: TICKET_PRIORITY_LABELS[pr],
              }))} />
          </label>
          <fieldset className="sm:col-span-2">
            <legend className={labelCls}>O que este plano libera</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ENTITLEMENT_LABELS.map((e) => (
                <label key={e.key} className="flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2.5 text-sm font-bold">
                  <input type="checkbox" checked={planEntitlements[e.key]}
                    onChange={(ev) => setPlanEntitlements((prev) => ({ ...prev, [e.key]: ev.target.checked }))}
                    aria-label={`Liberar ${e.label} neste plano`} className="h-5 w-5 shrink-0 accent-[#D97706]" />
                  {e.label}
                </label>
              ))}
            </div>
            <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
              Desmarcado bloqueia o recurso para quem está neste plano.
              Quase todos têm trava no servidor; as exceções honestas são
              Simulador e Importar por foto: o cálculo e a leitura da foto
              (OCR) acontecem no aparelho da pessoa, então ali a trava é só
              de tela do aplicativo, não do servidor. Admin sempre tem tudo.
            </p>
          </fieldset>
          <label className="flex cursor-pointer items-center gap-2 text-sm font-black">
            <input type="checkbox" checked={planActive}
              onChange={(e) => setPlanActive(e.target.checked)}
              aria-label="Plano ativo" className="h-5 w-5 accent-[#D97706]" />
            Plano ativo (visível para os usuários)
          </label>
          <div className="flex flex-wrap gap-2 sm:justify-end">
            {planId && (
              <button type="button" className={ghostCls}
                onClick={() => {
                  setPlanId(null); setPlanName(""); setPlanPrice("");
                  setPlanFeatures(""); setPlanActive(true); setPlanSupport("baixa"); setPlanEntitlements(defaultEntitlements(0));
                }}>
                Cancelar edição
              </button>
            )}
            <button type="submit" disabled={savePlan.isPending} className={btnCls}>
              {savePlan.isPending ? "Salvando…" : planId ? "Salvar plano" : "Criar plano"}
            </button>
          </div>
        </form>
      </section>
      )}

      {sub === "cupons" && (
      <section aria-label="Gestão de cupons" className="card min-w-0 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <Tag size={18} className="text-[var(--brand)]" />
          <h2 className="text-lg font-black tracking-tight">Cupons</h2>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Código com % de desconto, plano de aplicação, limite de usos e validade.
          Cupom de 100% ativa o plano de verdade por 30 dias: ele precisa
          estar vinculado a um plano específico (não vale "todos os planos")
          e cada conta só resgata o mesmo cupom uma vez.
        </p>
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {coupons.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                  <span className="font-mono">{c.code}</span>
                  <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
                    −{c.percent}%
                  </span>
                  {!c.active && (
                    <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">desativado</span>
                  )}
                </p>
                <p className="text-xs text-[var(--dim)]">
                  {c.planName ? `Plano ${c.planName}` : "Todos os planos"} ·{" "}
                  <span className="num">{c.usedCount}</span>
                  {c.maxUses !== null ? ` de ${c.maxUses}` : ""} uso(s)
                  {c.expiresAt
                    ? ` · válido até ${new Date(c.expiresAt).toLocaleDateString("pt-BR")}`
                    : " · sem validade"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={ghostCls} disabled={saveCoupon.isPending}
                  onClick={() => saveCoupon.mutate({ id: c.id, active: !c.active })}>
                  {c.active ? "Desativar" : "Ativar"}
                </button>
                <button type="button" className={ghostCls}
                  onClick={() => {
                    setCouponId(c.id); setCouponCode(c.code);
                    setCouponPercent(String(c.percent));
                    setCouponPlanId(c.planId ?? 0);
                    setCouponMaxUses(c.maxUses !== null ? String(c.maxUses) : "");
                    setCouponExpires(c.expiresAt ? c.expiresAt.slice(0, 10) : "");
                    setCouponActive(c.active);
                  }}>
                  Editar
                </button>
                <button type="button" className={`${ghostCls} text-[var(--expense)]`}
                  disabled={deleteCoupon.isPending}
                  onClick={() => deleteCoupon.mutate(c.id)}>
                  Excluir
                </button>
              </div>
            </li>
          ))}
          {commerce.data && coupons.length === 0 && (
            <li className="py-3 text-sm font-semibold text-[var(--dim)]">Nenhum cupom ainda.</li>
          )}
        </ul>
        <form className="mt-4 grid gap-3 rounded-2xl bg-[var(--surface-alt)] p-4 sm:grid-cols-2 lg:grid-cols-3"
          onSubmit={(e) => { e.preventDefault(); saveCoupon.mutate(undefined); }}>
          <p className="text-sm font-black sm:col-span-2 lg:col-span-3">
            {couponId ? "Editar cupom" : "Novo cupom"}
          </p>
          <label className={labelCls}>Código
            <input aria-label="Código do cupom" value={couponCode} maxLength={40}
              onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
              placeholder="BEMVINDO20" className={`${inputCls} font-mono uppercase`} />
          </label>
          <label className={labelCls}>Desconto (%)
            <input aria-label="Percentual de desconto" value={couponPercent}
              inputMode="numeric" min={1} max={100}
              onChange={(e) => setCouponPercent(e.target.value.replace(/\D/g, ""))}
              placeholder="20" className={`${inputCls} num`} />
          </label>
          <label className={labelCls}>Plano
            <Dropdown ariaLabel="Plano do cupom" value={couponPlanId}
              onChange={(v) => setCouponPlanId(Number(v))}
              className={inputCls}
              options={[{ value: "0", label: "Todos os planos" },
                ...plans.map((pl) => ({ value: String(pl.id), label: pl.name }))]} />
          </label>
          <label className={labelCls}>Limite de usos (vazio = sem limite)
            <input aria-label="Limite de usos do cupom" value={couponMaxUses}
              inputMode="numeric"
              onChange={(e) => setCouponMaxUses(e.target.value.replace(/\D/g, ""))}
              placeholder="100" className={`${inputCls} num`} />
          </label>
          <label className={labelCls}>Validade (vazio = sem validade)
            <input aria-label="Validade do cupom" type="date" value={couponExpires}
              onChange={(e) => setCouponExpires(e.target.value)}
              className={inputCls} />
          </label>
          <label className="flex cursor-pointer items-center gap-2 self-end pb-1 text-sm font-black">
            <input type="checkbox" checked={couponActive}
              onChange={(e) => setCouponActive(e.target.checked)}
              aria-label="Cupom ativo" className="h-5 w-5 accent-[#D97706]" />
            Cupom ativo
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-3 sm:justify-end">
            {couponId && (
              <button type="button" className={ghostCls}
                onClick={() => {
                  setCouponId(null); setCouponCode(""); setCouponPercent("");
                  setCouponPlanId(0); setCouponMaxUses(""); setCouponExpires("");
                  setCouponActive(true);
                }}>
                Cancelar edição
              </button>
            )}
            <button type="submit" disabled={saveCoupon.isPending} className={btnCls}>
              {saveCoupon.isPending ? "Salvando…" : couponId ? "Salvar cupom" : "Criar cupom"}
            </button>
          </div>
        </form>
      </section>
      )}

      {sub === "licencas" && (
      <section aria-label="Licenças VIP" className="card min-w-0 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <KeyRound size={18} className="text-[var(--brand)]" />
          <h2 className="text-lg font-black tracking-tight">Licenças VIP</h2>
          {commerce.data && (
            <span className="num ml-auto text-xs font-semibold text-[var(--dim)]">
              {commerce.data.licenses.disponivel} disponível(is) ·{" "}
              {commerce.data.licenses.resgatada} resgatada(s) ·{" "}
              {commerce.data.licenses.revogada} revogada(s)
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Chaves de ativação de um plano. O usuário resgata em
          Mais ações → Meu plano e o plano fica ativo pelo prazo da licença.
        </p>
        <form className="mt-4 grid gap-3 rounded-2xl bg-[var(--surface-alt)] p-4 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(e) => { e.preventDefault(); generate.mutate(); }}>
          <label className={labelCls}>Plano
            <Dropdown ariaLabel="Plano da licença" value={licPlanId}
              onChange={(v) => setLicPlanId(Number(v))}
              className={inputCls}
              options={[{ value: "0", label: "Escolha…" },
                ...plans.map((pl) => ({ value: String(pl.id), label: pl.name }))]} />
          </label>
          <label className={labelCls}>Validade
            <Dropdown ariaLabel="Validade da licença" value={licDuration}
              onChange={(v) => setLicDuration(v as typeof licDuration)}
              className={inputCls}
              options={[{ value: "30", label: "30 dias" },
                { value: "90", label: "90 dias" },
                { value: "365", label: "365 dias" },
                { value: "vitalicia", label: "Vitalícia" }]} />
          </label>
          <label className={labelCls}>Quantidade
            <input aria-label="Quantidade de licenças" value={licQty}
              inputMode="numeric" min={1} max={100}
              onChange={(e) => setLicQty(e.target.value.replace(/\D/g, ""))}
              className={`${inputCls} num`} />
          </label>
          <div className="flex items-end">
            <button type="submit" disabled={generate.isPending} className={`${btnCls} w-full`}>
              {generate.isPending ? "Gerando…" : "Gerar licenças"}
            </button>
          </div>
        </form>
        {generated.length > 0 && (
          <div className="mt-3 rounded-2xl bg-[#0a0f1a] p-4 font-mono text-sm text-emerald-300">
            <p className="mb-2 font-sans text-xs font-extrabold uppercase tracking-wide text-slate-400">
              Licenças geradas agora — copie e envie para quem vai usar
            </p>
            {generated.map((code) => <p key={code} className="break-all">{code}</p>)}
            <button type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(generated.join("\n"))
                  .then(() => showNotice("Licenças copiadas."))
                  .catch(() => showNotice("Não foi possível copiar automaticamente."));
              }}
              className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-2 font-sans text-xs font-extrabold text-white">
              <Copy size={13} /> Copiar todas
            </button>
          </div>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-48">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" aria-hidden />
            <input value={licSearch} onChange={(e) => setLicSearch(e.target.value)}
              aria-label="Buscar licenças" placeholder="Buscar por código, plano ou usuário…"
              className="w-full rounded-full border border-[var(--border)] bg-[var(--bg)] py-2.5 pl-9 pr-3 text-sm font-semibold outline-none focus:border-[var(--brand)]" />
          </label>
          {(["todas", "disponivel", "resgatada", "revogada"] as const).map((st) => (
            <button key={st} type="button" aria-pressed={licStatus === st}
              onClick={() => setLicStatus(st)}
              className={`rounded-full border px-3.5 py-2 text-xs font-extrabold ${licStatus === st ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
              {st === "todas" ? "Todas" : st === "disponivel" ? "Disponíveis" : st === "resgatada" ? "Resgatadas" : "Revogadas"}
            </button>
          ))}
        </div>
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {(licenses.data?.licenses ?? []).map((lic) => (
            <li key={lic.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                  <span className="break-all font-mono">{lic.code}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${lic.status === "disponivel" ? "bg-[var(--brand-soft)] text-[var(--brand)]" : lic.status === "resgatada" ? "bg-[var(--amber-soft)] text-[var(--warn)]" : "bg-[var(--surface-alt)] text-[var(--dim)]"}`}>
                    {lic.status === "disponivel" ? "disponível" : lic.status}
                  </span>
                </p>
                <p className="text-xs text-[var(--dim)]">
                  Plano {lic.planName} · {durationLabel(lic.durationDays)}
                  {lic.redeemedByName
                    ? ` · resgatada por ${lic.redeemedByName}${lic.redeemedByUsername ? ` (@${lic.redeemedByUsername})` : ""} em ${lic.redeemedAt ? new Date(lic.redeemedAt).toLocaleDateString("pt-BR") : ""}`
                    : ` · gerada em ${new Date(lic.createdAt).toLocaleDateString("pt-BR")}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {lic.status === "disponivel" && (
                  <button type="button" className={ghostCls}
                    disabled={revokeLicense.isPending}
                    onClick={() => revokeLicense.mutate(lic.id)}>
                    Revogar
                  </button>
                )}
                {lic.status !== "resgatada" && (
                  <button type="button" className={`${ghostCls} text-[var(--expense)]`}
                    disabled={deleteLicense.isPending}
                    onClick={() => deleteLicense.mutate(lic.id)}>
                    Excluir
                  </button>
                )}
              </div>
            </li>
          ))}
          {licenses.data && licenses.data.licenses.length === 0 && (
            <li className="py-3 text-sm font-semibold text-[var(--dim)]">
              Nenhuma licença encontrada.
            </li>
          )}
        </ul>
      </section>
      )}
    </>
  );
}

/* Conversa de um ticket (usuário dono ou admin). Ao fechar/
   solucionar, volta sozinho para a fila/lista (onClosed) — não
   fica travado na tela do chamado fechado. Reabrir continua
   possível abrindo o ticket de novo a partir da lista. */
function TicketDetailView({ ticketId, isAdmin, showNotice, onClosed }: {
  ticketId: number; isAdmin: boolean; showNotice: (m: string) => void;
  onClosed?: () => void;
}) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [resolution, setResolution] = useState("");
  const [transferTo, setTransferTo] = useState<number | 0>(0);
  const [error, setError] = useState("");
  const detail = useQuery({
    queryKey: ["ticket", ticketId],
    queryFn: () => api.ticketGet({ token, ticketId }),
    refetchInterval: 10_000,
  });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["ticket", ticketId] });
    queryClient.invalidateQueries({ queryKey: ["tickets"] });
    queryClient.invalidateQueries({ queryKey: ["admin-tickets"] });
    queryClient.invalidateQueries({ queryKey: ["admin-stats"] });
  };
  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : "Não foi possível concluir.");
  const done = (msg?: string) => () => {
    setError(""); refresh(); if (msg) showNotice(msg);
  };
  const reply = useMutation({
    mutationFn: () => api.ticketReply({
      token, ticketId, body: body.trim(),
      asAdmin: isAdmin, internal: isAdmin && internal,
    }),
    onSuccess: () => { setBody(""); setInternal(false); done()(); },
    onError: fail,
  });
  const close = useMutation({
    mutationFn: () => api.ticketClose({
      token, ticketId, asAdmin: isAdmin,
      resolution: resolution.trim() || undefined,
    }),
    onSuccess: () => {
      done(isAdmin
        ? "Ticket solucionado e fechado. Voltando para a fila."
        : "Ticket fechado. Voltando para seus tickets.")();
      onClosed?.();
    },
    onError: fail,
  });
  const reopen = useMutation({
    mutationFn: () => api.ticketReopen({ token, ticketId, asAdmin: isAdmin }),
    onSuccess: done("Ticket reaberto."),
    onError: fail,
  });
  const claim = useMutation({
    mutationFn: () => api.adminTicketClaim({ token, ticketId }),
    onSuccess: done("Ticket assumido por você."),
    onError: fail,
  });
  const release = useMutation({
    mutationFn: () => api.adminTicketRelease({ token, ticketId }),
    onSuccess: done("Ticket liberado para a fila."),
    onError: fail,
  });
  const transfer = useMutation({
    mutationFn: () => api.adminTicketTransfer({
      token, ticketId, toAdminId: transferTo,
    }),
    onSuccess: done("Ticket transferido."),
    onError: fail,
  });
  const update = useMutation({
    mutationFn: (args: {
      status?: "aberto" | "em_atendimento" | "aguardando_usuario" | "fechado";
      priority?: TicketPriority; categoryId?: number;
    }) => api.adminTicketUpdate({ token, ticketId, ...args }),
    onSuccess: (_r, args) => {
      if (args.status === "fechado") {
        done("Ticket solucionado e fechado. Voltando para a fila.")();
        onClosed?.();
      } else {
        done("Ticket atualizado.")();
      }
    },
    onError: fail,
  });

  if (detail.isPending) return <p className="py-6 text-center text-sm text-[var(--dim)]">Carregando ticket…</p>;
  if (detail.error || !detail.data) {
    return <ErrorCard title="Não foi possível carregar o ticket." onRetry={() => detail.refetch()} />;
  }
  const t = detail.data.ticket;
  const assignedToMe = t.assignedAdminId === user?.id;
  const lockedByOther = isAdmin && t.assignedAdminId !== null && !assignedToMe;
  const ghostCls = "inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold hover:border-[var(--brand)] disabled:opacity-60";
  const inputCls = "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";

  return (
    <div>
      <p className="flex flex-wrap items-center gap-2 text-sm font-black">
        <span className="break-words">#{t.id} · {t.subject}</span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${ticketStatusCls(t.status)}`}>
          {ticketStatusLabel(t.status)}
        </span>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${priorityCls(t.priority)}`}>
          prioridade {TICKET_PRIORITY_LABELS[t.priority].toLowerCase()}
        </span>
      </p>
      <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
        {ticketCategoryLabel(t)}
        {t.ownerName ? ` · ${t.ownerName}` : ""}
        {t.ownerUsername ? ` (@${t.ownerUsername})` : ""}
        {t.assignedName ? ` · em atendimento por ${t.assignedName}` : " · aguardando atendimento"}
        {" · aberto em "}{new Date(t.createdAt).toLocaleString("pt-BR")}
        {t.prioritySource ? <span className="block">Prioridade definida por: {t.prioritySource}</span> : null}
        {t.resolution ? <span className="block">Resolução: {t.resolution}</span> : null}
      </p>
      {lockedByOther && (
        <p className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-bold text-[var(--warn)]">
          Esse ticket está em atendimento por {t.assignedName}. Só quem assumiu responde ou fecha — ou transfira abaixo.
        </p>
      )}

      {isAdmin && (
        <div className="mt-3 grid grid-cols-2 gap-2 rounded-2xl bg-[var(--surface-alt)] p-3 [&>*]:min-w-0 [&>*:last-child]:col-span-2 lg:grid-cols-4 lg:[&>*:last-child]:col-span-1"
          aria-label="Opções do ticket (admin)">
          <label className="block text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
            Status
            <Dropdown ariaLabel="Status do ticket" value={t.status}
              onChange={(v) => update.mutate({ status: v as typeof t.status })}
              className={`${inputCls} mt-1`}
              options={[
                { value: "aberto", label: "Aberto" },
                { value: "em_atendimento", label: "Em atendimento" },
                { value: "aguardando_usuario", label: "Aguardando usuário" },
                { value: "fechado", label: "Fechado" },
              ]} />
          </label>
          <label className="block text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
            Prioridade (admin)
            <Dropdown ariaLabel="Prioridade do ticket" value={t.priority}
              onChange={(v) => update.mutate({ priority: v as TicketPriority })}
              className={`${inputCls} mt-1`}
              options={(Object.keys(TICKET_PRIORITY_LABELS) as TicketPriority[]).map((pr) => ({
                value: pr, label: TICKET_PRIORITY_LABELS[pr],
              }))} />
          </label>
          <label className="block text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
            Categoria
            <Dropdown ariaLabel="Categoria do ticket"
              value={t.categoryId ? String(t.categoryId) : ""}
              onChange={(v) => update.mutate({ categoryId: Number(v) })}
              className={`${inputCls} mt-1`}
              options={detail.data.categories.map((c) => ({
                value: String(c.id),
                label: `${c.name}${c.active ? "" : " (desativada)"}`,
              }))} />
          </label>
          <label className="block text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
            Transferir para
            <span className="mt-1 flex gap-1.5">
              <Dropdown ariaLabel="Transferir ticket para outro admin"
                value={transferTo ? String(transferTo) : ""}
                onChange={(v) => setTransferTo(Number(v))}
                className={`${inputCls} min-w-0 flex-1`}
                options={[
                  { value: "", label: "Escolher admin…" },
                  ...detail.data.admins
                    .filter((a) => a.id !== t.assignedAdminId)
                    .map((a) => ({
                      value: String(a.id),
                      label: a.username ? `${a.name} (@${a.username})` : a.name,
                    })),
                ]} />
              <button type="button" className={ghostCls}
                disabled={!transferTo || transfer.isPending || t.status === "fechado"}
                onClick={() => transfer.mutate()}>
                Transferir
              </button>
            </span>
          </label>
        </div>
      )}

      <div className="mt-3 max-h-96 space-y-2 overflow-y-auto overscroll-contain rounded-2xl bg-[var(--surface-alt)] p-3">
        {detail.data.messages.map((m) => {
          const fromAdmin = m.authorRole === "admin";
          /* Regra do chat: quem está VENDO fica à DIREITA e o outro
             lado à ESQUERDA, nos dois lados da conversa. No admin,
             as mensagens do suporte (admin) são "minhas" (direita);
             na visão do usuário, as dele são "minhas" (direita) e o
             suporte fica à esquerda. Nota interna só existe no
             admin e, sendo do suporte, também fica à direita. */
          const mine = isAdmin ? m.authorRole === "admin" : m.authorRole === "user";
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${m.isInternal
                ? "border border-dashed border-[var(--warn)] bg-[var(--amber-soft)]"
                : mine ? "bg-[var(--brand)] text-[var(--on-brand)] shadow-sm" : "bg-[var(--surface)]"}`}>
                <p className={`text-[11px] font-extrabold ${mine && !m.isInternal ? "text-[var(--on-brand)] opacity-85" : "text-[var(--dim)]"}`}>
                  {fromAdmin
                    ? `Suporte · ${m.authorName}${m.authorUsername ? ` (@${m.authorUsername})` : ""}`
                    : `${m.authorName}${m.authorUsername ? ` (@${m.authorUsername})` : ""} · usuário`}
                  {m.isInternal ? " · nota interna (usuário não vê)" : ""}
                  {" · "}{new Date(m.createdAt).toLocaleString("pt-BR")}
                </p>
                <p className="mt-0.5 whitespace-pre-wrap break-words font-semibold">{m.body}</p>
              </div>
            </div>
          );
        })}
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
      {t.status !== "fechado" ? (
        <form className="mt-3" onSubmit={(e) => { e.preventDefault(); if (body.trim()) reply.mutate(); }}>
          <label className="block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
            {isAdmin ? "Responder como suporte" : "Responder"}
            <textarea aria-label="Resposta do ticket" value={body} rows={3} maxLength={4000}
              onChange={(e) => setBody(e.target.value)}
              placeholder={isAdmin ? "Resposta do suporte…" : "Escreva sua mensagem…"}
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold normal-case tracking-normal outline-none focus:border-[var(--brand)]" />
          </label>
          {isAdmin && (
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs font-extrabold text-[var(--dim)]">
              <input type="checkbox" checked={internal}
                onChange={(e) => setInternal(e.target.checked)}
                aria-label="Nota interna" className="h-4 w-4 accent-[#D97706]" />
              Nota interna (só admins veem)
            </label>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="submit" disabled={reply.isPending || !body.trim() || lockedByOther}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
              <Send size={14} /> {reply.isPending ? "Enviando…" : internal && isAdmin ? "Salvar nota" : "Enviar resposta"}
            </button>
            {isAdmin && !t.assignedAdminId && (
              <button type="button" className={ghostCls} disabled={claim.isPending}
                onClick={() => claim.mutate()}>
                Assumir ticket
              </button>
            )}
            {isAdmin && assignedToMe && (
              <button type="button" className={ghostCls} disabled={release.isPending}
                onClick={() => release.mutate()}>
                Liberar para a fila
              </button>
            )}
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="min-w-0 flex-1 basis-56 text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
              Resolução ao fechar (opcional)
              <input aria-label="Resolução do ticket" value={resolution} maxLength={500}
                onChange={(e) => setResolution(e.target.value)}
                placeholder="Ex.: problema corrigido, senha redefinida…"
                className={`${inputCls} mt-1 normal-case tracking-normal`} />
            </label>
            <button type="button" className={`${ghostCls} text-[var(--expense)]`}
              disabled={close.isPending || lockedByOther}
              onClick={() => close.mutate()}>
              Fechar ticket
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-[var(--dim)]">Ticket fechado.</p>
          <button type="button" className={ghostCls} disabled={reopen.isPending}
            onClick={() => reopen.mutate()}>
            Reabrir ticket
          </button>
        </div>
      )}
    </div>
  );
}

function TicketListItem({ t, showOwner, onOpen }: {
  t: TicketOut; showOwner: boolean; onOpen: () => void;
}) {
  return (
    <li>
      <button type="button" onClick={onOpen}
        className="flex w-full flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] px-4 py-3 text-left hover:border-[var(--brand)]">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-sm font-black">
            <span className="break-words">#{t.id} · {t.subject}</span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${ticketStatusCls(t.status)}`}>
              {ticketStatusLabel(t.status)}
            </span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${priorityCls(t.priority)}`}>
              {TICKET_PRIORITY_LABELS[t.priority]}
            </span>
          </span>
          <span className="mt-0.5 block break-words text-xs font-semibold text-[var(--dim)]">
            {ticketCategoryLabel(t)}
            {showOwner && t.ownerName
              ? ` · ${t.ownerName}${t.ownerUsername ? ` (@${t.ownerUsername})` : ""}` : ""}
            {t.assignedName ? ` · ${t.assignedName}` : ""}
            {" · atualizado em "}{new Date(t.updatedAt).toLocaleString("pt-BR")}
          </span>
        </span>
        <ChevronRight size={16} className="shrink-0 text-[var(--dim)]" aria-hidden />
      </button>
    </li>
  );
}

function AdminTicketsSection({ showNotice, initialTicketId = null, sub }: { showNotice: (m: string) => void; initialTicketId?: number | null; sub: string }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<
    "todos" | "abertos" | "em_atendimento" | "aguardando_usuario" | "fechados" | "meus"
  >("todos");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<number | null>(initialTicketId);
  useEffect(() => { if (initialTicketId) setSelected(initialTicketId); }, [initialTicketId]);
  const [catFilter, setCatFilter] = useState<number | 0>(0);
  const [priFilter, setPriFilter] = useState<string>("");
  const list = useQuery({
    queryKey: ["admin-tickets", filter, search, catFilter, priFilter],
    queryFn: () => api.adminTicketList({
      token, filter, query: search.trim() || undefined,
      categoryId: catFilter || undefined,
      priority: (priFilter || undefined) as TicketPriority | undefined,
    }),
    refetchInterval: 15_000,
  });
  const counts = list.data?.counts;
  const categories = list.data?.categories ?? [];
  const chip = (
    value: typeof filter, label: string, n?: number,
  ) => (
    <button type="button" aria-pressed={filter === value}
      onClick={() => setFilter(value)}
      className={`rounded-full border px-3.5 py-2 text-xs font-extrabold ${filter === value ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]" : "border-[var(--border)] text-[var(--dim)]"}`}>
      {label}{n !== undefined ? <> · <span className="num">{n}</span></> : null}
    </button>
  );
  const inputCls = "w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";

  /* Categorias configuráveis */
  const [catId, setCatId] = useState<number | null>(null);
  const [catName, setCatName] = useState("");
  const [catDesc, setCatDesc] = useState("");
  const [catPriority, setCatPriority] = useState<TicketPriority>("media");
  const [catActive, setCatActive] = useState(true);
  const [catError, setCatError] = useState("");
  const refreshCats = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-tickets"] });
    queryClient.invalidateQueries({ queryKey: ["ticket-categories"] });
  };
  const saveCat = useMutation({
    mutationFn: () => api.adminTicketCategorySave({
      token, id: catId, name: catName.trim(), description: catDesc.trim(),
      basePriority: catPriority, active: catActive,
    }),
    onSuccess: () => {
      setCatError(""); setCatId(null); setCatName(""); setCatDesc("");
      setCatPriority("media"); setCatActive(true);
      refreshCats(); showNotice("Categoria de ticket salva.");
    },
    onError: (e) => setCatError(e instanceof Error ? e.message : "Não foi possível salvar."),
  });
  const deleteCat = useMutation({
    mutationFn: (id: number) => api.adminTicketCategoryDelete({ token, id }),
    onSuccess: () => { setCatError(""); refreshCats(); showNotice("Categoria excluída."); },
    onError: (e) => setCatError(e instanceof Error ? e.message : "Não foi possível excluir."),
  });

  return (
    <div className="space-y-6">
    {sub === "fila" && (
    <section aria-label="Tickets de suporte" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <Ticket size={18} className="text-[var(--brand)]" />
        <h2 className="text-lg font-black tracking-tight">Tickets de suporte</h2>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Fila de atendimento: um admin por ticket — quem assume, responde e fecha.
        A prioridade vem da categoria × plano do usuário; você pode ajustar no ticket.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {chip("todos", "Todos")}
        {chip("abertos", "Abertos", counts?.aberto)}
        {chip("em_atendimento", "Em atendimento", counts?.emAtendimento)}
        {chip("aguardando_usuario", "Aguardando usuário", counts?.aguardandoUsuario)}
        {chip("meus", "Meus")}
        {chip("fechados", "Fechados", counts?.fechado)}
        <label className="relative min-w-0 flex-1 basis-44">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" aria-hidden />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            aria-label="Buscar tickets" placeholder="Buscar assunto ou usuário…"
            className="w-full rounded-full border border-[var(--border)] bg-[var(--bg)] py-2.5 pl-9 pr-3 text-sm font-semibold outline-none focus:border-[var(--brand)]" />
        </label>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <Dropdown ariaLabel="Filtrar por categoria"
          value={catFilter ? String(catFilter) : ""}
          onChange={(v) => setCatFilter(v ? Number(v) : 0)}
          className={inputCls}
          options={[
            { value: "", label: "Todas as categorias" },
            ...categories.map((c) => ({ value: String(c.id), label: c.name })),
          ]} />
        <Dropdown ariaLabel="Filtrar por prioridade" value={priFilter}
          onChange={setPriFilter} className={inputCls}
          options={[
            { value: "", label: "Todas as prioridades" },
            ...(Object.keys(TICKET_PRIORITY_LABELS) as TicketPriority[]).map((pr) => ({
              value: pr, label: `Prioridade ${TICKET_PRIORITY_LABELS[pr].toLowerCase()}`,
            })),
          ]} />
      </div>
      {selected !== null ? (
        <div className="mt-4">
          <button type="button" onClick={() => setSelected(null)}
            className="mb-3 inline-flex items-center gap-1 text-sm font-extrabold text-[var(--brand)]">
            <ChevronLeft size={15} /> Voltar para a fila
          </button>
          <TicketDetailView ticketId={selected} isAdmin showNotice={showNotice}
            onClosed={() => setSelected(null)} />
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {(list.data?.tickets ?? []).map((t) => (
            <TicketListItem key={t.id} t={t} showOwner onOpen={() => setSelected(t.id)} />
          ))}
          {list.data && list.data.tickets.length === 0 && (
            <li className="py-3 text-sm font-semibold text-[var(--dim)]">
              Nenhum ticket nessa fila.
            </li>
          )}
          {list.isPending && (
            <li className="py-3 text-sm font-semibold text-[var(--dim)]">Carregando tickets…</li>
          )}
        </ul>
      )}
    </section>
    )}

    {sub === "categorias" && (
    <section aria-label="Categorias de ticket" className="card min-w-0 p-4 sm:p-5">
      <h2 className="text-lg font-black tracking-tight">Categorias de ticket</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        O usuário escolhe a categoria ao abrir o ticket. A prioridade base
        daqui combina com a prioridade de suporte do plano dele — ele não
        escolhe prioridade. Desativar esconde a categoria de novos tickets.
      </p>
      <ul className="mt-3 divide-y divide-[var(--border)]">
        {categories.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-2 py-3">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                {c.name}
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${priorityCls(c.basePriority)}`}>
                  base {TICKET_PRIORITY_LABELS[c.basePriority].toLowerCase()}
                </span>
                {!c.active && (
                  <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
                    desativada
                  </span>
                )}
              </p>
              {c.description && (
                <p className="text-xs font-semibold text-[var(--dim)]">{c.description}</p>
              )}
            </div>
            <button type="button"
              className="rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold hover:border-[var(--brand)]"
              onClick={() => {
                setCatId(c.id); setCatName(c.name); setCatDesc(c.description);
                setCatPriority(c.basePriority); setCatActive(c.active);
              }}>
              Editar
            </button>
            <button type="button" disabled={deleteCat.isPending}
              className="rounded-full border border-[var(--expense)] px-3.5 py-2 text-xs font-extrabold text-[var(--expense)] disabled:opacity-60"
              onClick={() => deleteCat.mutate(c.id)}>
              Excluir
            </button>
          </li>
        ))}
      </ul>
      <form className="mt-4 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => { e.preventDefault(); saveCat.mutate(); }}>
        <label className="block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
          {catId ? "Editar categoria" : "Nova categoria"}
          <input aria-label="Nome da categoria de ticket" value={catName} maxLength={60}
            onChange={(e) => setCatName(e.target.value)}
            placeholder="Ex.: Financeiro" className={`${inputCls} mt-1 normal-case tracking-normal`} />
        </label>
        <label className="block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
          Prioridade base
          <Dropdown ariaLabel="Prioridade base da categoria" value={catPriority}
            onChange={(v) => setCatPriority(v as TicketPriority)}
            className={`${inputCls} mt-1`}
            options={(Object.keys(TICKET_PRIORITY_LABELS) as TicketPriority[]).map((pr) => ({
              value: pr, label: TICKET_PRIORITY_LABELS[pr],
            }))} />
        </label>
        <label className="block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)] sm:col-span-2">
          Descrição (o usuário vê ao escolher)
          <input aria-label="Descrição da categoria de ticket" value={catDesc} maxLength={200}
            onChange={(e) => setCatDesc(e.target.value)}
            placeholder="Ex.: dúvidas sobre assinatura e plano"
            className={`${inputCls} mt-1 normal-case tracking-normal`} />
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-sm font-extrabold">
          <input type="checkbox" checked={catActive}
            onChange={(e) => setCatActive(e.target.checked)}
            aria-label="Categoria ativa" className="h-5 w-5 accent-[#D97706]" />
          Categoria ativa
        </label>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          {catId && (
            <button type="button"
              className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold"
              onClick={() => {
                setCatId(null); setCatName(""); setCatDesc("");
                setCatPriority("media"); setCatActive(true);
              }}>
              Cancelar edição
            </button>
          )}
          <button type="submit" disabled={saveCat.isPending || !catName.trim()}
            className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
            {saveCat.isPending ? "Salvando…" : catId ? "Salvar categoria" : "Criar categoria"}
          </button>
        </div>
      </form>
      {catError && (
        <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">
          {catError}
        </p>
      )}
    </section>
    )}
    </div>
  );
}

/* Suporte do usuário: meus tickets, abrir novo (sem escolher
   prioridade — ela vem da categoria × plano), conversar. */
function TicketsModal({ onClose, showNotice, initialTicketId = null }: {
  onClose: () => void; showNotice: (m: string) => void;
  initialTicketId?: number | null;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<number | null>(initialTicketId);
  const [creating, setCreating] = useState(false);
  const [subject, setSubject] = useState("");
  const [categoryId, setCategoryId] = useState<number | 0>(0);
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const list = useQuery({
    queryKey: ["tickets", "mine"],
    queryFn: () => api.ticketListMine({ token }),
    refetchInterval: 15_000,
  });
  const cats = useQuery({
    queryKey: ["ticket-categories"],
    queryFn: () => api.ticketCategories({ token }),
  });
  const categories = cats.data?.categories ?? [];
  const chosen = categories.find((c) => c.id === categoryId) ?? categories[0];
  const create = useMutation({
    mutationFn: () => api.ticketCreate({
      token, subject: subject.trim(),
      categoryId: chosen?.id, description: description.trim(),
    }),
    onSuccess: (r) => {
      setError(""); setCreating(false);
      setSubject(""); setDescription("");
      queryClient.invalidateQueries({ queryKey: ["tickets"] });
      showNotice(
        `Ticket #${r.id} aberto com prioridade ${TICKET_PRIORITY_LABELS[r.priority].toLowerCase()} (categoria × seu plano).`,
      );
      setSelected(r.id);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível abrir o ticket."),
  });
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
  const openCount = (list.data?.tickets ?? []).filter((t) => t.status !== "fechado").length;

  return (
    <Modal title="Suporte · tickets" onClose={onClose} wide>
      {selected !== null ? (
        <div>
          <button type="button" onClick={() => setSelected(null)}
            className="mb-3 inline-flex items-center gap-1 text-sm font-extrabold text-[var(--brand)]">
            <ChevronLeft size={15} /> Meus tickets
          </button>
          <TicketDetailView ticketId={selected} isAdmin={false} showNotice={showNotice}
            onClosed={() => setSelected(null)} />
        </div>
      ) : creating ? (
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }}
          className="space-y-3">
          <label className={labelCls}>Assunto
            <input aria-label="Assunto do ticket" value={subject} maxLength={120}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Ex.: não consigo lançar uma despesa"
              className={inputCls} />
          </label>
          <label className={labelCls}>Categoria
            <Dropdown ariaLabel="Categoria do ticket"
              value={chosen ? String(chosen.id) : ""}
              onChange={(v) => setCategoryId(Number(v))}
              className={inputCls}
              options={categories.map((c) => ({
                value: String(c.id), label: c.name,
              }))} />
          </label>
          {chosen && (
            <p className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-xs font-bold text-[var(--dim)]">
              {chosen.description ? `${chosen.description}. ` : ""}
              Prioridade automática:{" "}
              <span className="text-[var(--text)]">
                {chosen.derivedPriority
                  ? TICKET_PRIORITY_LABELS[chosen.derivedPriority].toLowerCase()
                  : "média"}
              </span>{" "}
              — definida pela categoria e pelo seu plano, sem você precisar escolher.
            </p>
          )}
          <label className={labelCls}>Descrição
            <textarea aria-label="Descrição do ticket" value={description} rows={5}
              maxLength={4000}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Conte o que aconteceu ou o que você precisa…"
              className={inputCls} />
          </label>
          {error && <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={create.isPending || !chosen}
              className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
              {create.isPending ? "Abrindo…" : "Abrir ticket"}
            </button>
            <button type="button" onClick={() => { setCreating(false); setError(""); }}
              className="rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold">
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 text-sm font-semibold text-[var(--dim)]">
              {cats.data?.supportNotice
                ?? "Fale com o administrador por ticket: dúvida, problema ou sugestão."}
              {list.data ? ` Você tem ${openCount} de ${list.data.maxOpen} tickets abertos.` : ""}
            </p>
            <button type="button" onClick={() => setCreating(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2.5 text-sm font-black text-[var(--on-accent)]">
              <Plus size={15} /> Novo ticket
            </button>
          </div>
          <ul className="mt-4 space-y-2">
            {(list.data?.tickets ?? []).map((t) => (
              <TicketListItem key={t.id} t={t} showOwner={false}
                onOpen={() => setSelected(t.id)} />
            ))}
            {list.data && list.data.tickets.length === 0 && (
              <li className="py-4 text-center text-sm font-semibold text-[var(--dim)]">
                Nenhum ticket ainda. Abra o primeiro quando precisar de ajuda.
              </li>
            )}
            {list.isPending && (
              <li className="py-4 text-center text-sm font-semibold text-[var(--dim)]">
                Carregando tickets…
              </li>
            )}
          </ul>
        </div>
      )}
    </Modal>
  );
}

/* Perfil de membro (estilo veja.zip): nome + @nickname, bio e
   visibilidade público/privado. Perfil público de outro membro só
   mostra nome, @, bio, plano e desde quando — sem e-mail e sem
   nenhum dado financeiro. */
function ProfileAvatar({ name, size = "md" }: { name: string; size?: "md" | "lg" }) {
  const initials = name.trim().split(/\s+/).slice(0, 2)
    .map((w) => w[0]?.toUpperCase()).join("");
  return (
    <span aria-hidden
      className={`grid shrink-0 place-items-center rounded-full bg-[var(--brand)] font-black text-[var(--on-brand)] ${size === "lg" ? "h-20 w-20 text-2xl" : "h-12 w-12 text-base"}`}>
      {initials || "?"}
    </span>
  );
}

function ProfileCard({ name, username, bio, planName, memberSince, badge, verified, followersCount, followingCount }: {
  name: string; username: string | null; bio: string | null;
  planName: string | null; memberSince: string; badge?: string;
} & ProfileExtras) {
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-2xl bg-[var(--surface-alt)] p-4">
      <ProfileAvatar name={name} />
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-black">
          {name}
          {username && <span className="font-extrabold text-[var(--brand)]">@{username}</span>}
          {verified && <VerifiedBadge />}
          {badge && (
            <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">{badge}</span>
          )}
        </p>
        {bio && <p className="mt-0.5 break-words text-sm font-semibold text-[var(--dim)]">{bio}</p>}
        <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
          {planName ? `Plano ${planName} · ` : ""}
          membro desde {new Date(memberSince).toLocaleDateString("pt-BR")}
          {followersCount !== undefined || followingCount !== undefined
            ? ` · ${followersCount ?? 0} seguidor${(followersCount ?? 0) === 1 ? "" : "es"} · seguindo ${followingCount ?? 0}`
            : ""}
        </p>
      </div>
    </div>
  );
}

/* Página de perfil do membro (estilo veja): tela própria com capa,
   avatar, nome/@, bio, plano, papel e desde quando é membro.
   Nunca mostra e-mail nem dados financeiros. */
function MemberProfilePage({ username, onBack, onEditAccount, showNotice }: {
  username: string; onBack: () => void; onEditAccount: () => void;
  showNotice: (m: string) => void;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [followOverride, setFollowOverride] =
    useState<{ following: boolean; followersCount: number } | null>(null);
  const [followError, setFollowError] = useState("");
  const profile = useQuery({
    queryKey: ["member-profile", username],
    queryFn: () => api.getMemberProfile({ token, username }),
  });
  const p = profile.data?.profile;
  const extras = (p ?? {}) as ProfileExtras;
  const isFollowing = followOverride?.following ?? Boolean(extras.isFollowing);
  const followersCount = followOverride?.followersCount ?? extras.followersCount ?? 0;
  const followingCount = extras.followingCount ?? 0;
  const follow = useMutation({
    mutationFn: () => apiX.followToggle({ token, username }),
    onSuccess: (r) => {
      setFollowError("");
      setFollowOverride({ following: r.following, followersCount: r.followersCount });
      queryClient.invalidateQueries({ queryKey: ["public-members"] });
      showNotice(r.following ? `Você agora segue @${username}.` : `Você deixou de seguir @${username}.`);
    },
    onError: (e) => setFollowError(errText(e, "Não foi possível atualizar. Tente de novo.")),
  });
  return (
    <div>
      <button type="button" onClick={onBack}
        className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm font-extrabold text-[var(--brand)]">
        <ChevronLeft size={15} /> Voltar aos membros
      </button>
      {profile.isPending && (
        <p className="py-6 text-center text-sm text-[var(--dim)]">Abrindo perfil…</p>
      )}
      {profile.error && (
        <p role="alert" className="rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm font-bold text-[var(--expense)]">
          {profile.error instanceof Error
            ? profile.error.message : "Perfil não encontrado ou privado."}
        </p>
      )}
      {p && (
        <article aria-label={`Perfil de ${p.name}`} className="overflow-hidden rounded-3xl border border-[var(--border)]">
          <div className="hero-panel px-4 pb-5 pt-6 sm:px-5">
            <div className="flex flex-wrap items-end gap-4">
              <ProfileAvatar name={p.name} size="lg" />
              <div className="min-w-0 flex-1">
                <h3 className="flex flex-wrap items-center gap-2 break-words text-2xl font-black tracking-tight">
                  <span className="break-words">{p.name}</span>
                  {extras.verified && <VerifiedBadge />}
                </h3>
                {p.username && (
                  <p className="text-sm font-extrabold opacity-90">@{p.username}</p>
                )}
                <p className="mt-2 flex flex-wrap gap-1.5">
                  {p.isMe && (
                    <span className="rounded-full bg-black/25 px-2.5 py-1 text-[11px] font-extrabold">você</span>
                  )}
                  <span className="rounded-full bg-black/25 px-2.5 py-1 text-[11px] font-extrabold">
                    {p.visibility === "publico" ? "perfil público" : "perfil privado"}
                  </span>
                  {p.role === "admin" && (
                    <span className="rounded-full bg-black/25 px-2.5 py-1 text-[11px] font-extrabold">
                      administrador
                    </span>
                  )}
                  {p.planName && (
                    <span className="rounded-full bg-black/25 px-2.5 py-1 text-[11px] font-extrabold">
                      plano {p.planName}
                    </span>
                  )}
                </p>
              </div>
            </div>
          </div>
          <div className="space-y-4 bg-[var(--surface)] px-4 py-5 sm:px-5">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Sobre</h4>
              <p className="mt-1 break-words text-sm font-semibold">
                {p.bio || "Este membro ainda não escreveu uma bio."}
              </p>
            </div>
            <dl className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-2xl bg-[var(--surface-alt)] px-4 py-3">
                <dt className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">Membro desde</dt>
                <dd className="mt-0.5 text-sm font-black">
                  {new Date(p.memberSince).toLocaleDateString("pt-BR")}
                </dd>
              </div>
              <div className="rounded-2xl bg-[var(--surface-alt)] px-4 py-3">
                <dt className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">Plano</dt>
                <dd className="mt-0.5 text-sm font-black">{p.planName ?? "Sem plano"}</dd>
              </div>
              <div className="rounded-2xl bg-[var(--surface-alt)] px-4 py-3">
                <dt className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">Visibilidade</dt>
                <dd className="mt-0.5 text-sm font-black">
                  {p.visibility === "publico" ? "Público" : "Privado"}
                </dd>
              </div>
            </dl>
            <p className="num text-sm font-black">
              {followersCount} <span className="font-bold text-[var(--dim)]">seguidor{followersCount === 1 ? "" : "es"}</span>
              {" · "}
              {followingCount} <span className="font-bold text-[var(--dim)]">seguindo</span>
            </p>
            <SocialLinksList value={extras.socialLinks} />
            {!p.isMe && p.username && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={follow.isPending}
                    onClick={() => follow.mutate()}
                    aria-pressed={isFollowing}
                    className={isFollowing
                      ? "inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--brand)] bg-[var(--brand-soft)] px-5 py-2.5 text-sm font-black text-[var(--brand)] disabled:opacity-60"
                      : "inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60"}>
                    {isFollowing
                      ? <><Check size={15} aria-hidden /> Seguindo · deixar de seguir</>
                      : <><UserPlus size={15} aria-hidden /> Seguir</>}
                  </button>
                </div>
                {followError && (
                  <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{followError}</p>
                )}
                <ReportProfileForm username={p.username} showNotice={showNotice} />
              </div>
            )}
            <p className="text-xs font-semibold text-[var(--dim)]">
              Perfil de membro mostra só nome, @, bio, plano e redes sociais.
              E-mail e dados financeiros nunca aparecem aqui.
            </p>
            {p.isMe && (
              <button type="button" onClick={onEditAccount}
                className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-extrabold hover:border-[var(--brand)]">
                Editar perfil e visibilidade
              </button>
            )}
          </div>
        </article>
      )}
    </div>
  );
}

function ProfileModal({ onClose, showNotice, onEditAccount }: {
  onClose: () => void; showNotice: (m: string) => void; onEditAccount: () => void;
}) {
  const { token, user } = useAuth();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const members = useQuery({
    queryKey: ["public-members", query],
    queryFn: () => api.listPublicMembers({ token, query: query || undefined }),
  });
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  // Deduplicação também no cliente: um card por @, sempre.
  const seen = new Set<string>();
  const uniqueMembers = (members.data?.members ?? []).filter((m) => {
    const key = (m.username ?? m.name).toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return (
    <Modal title={selected ? "Perfil do membro" : "Meu perfil e membros"}
      onClose={onClose} wide>
      {selected ? (
        <MemberProfilePage key={selected} username={selected}
          onBack={() => setSelected(null)} onEditAccount={onEditAccount}
          showNotice={showNotice} />
      ) : (
      <div className="space-y-5">
        {user && (
          <div className="space-y-2">
            <button type="button" className="w-full text-left"
              disabled={!user.username}
              onClick={() => user.username && setSelected(user.username)}>
              <ProfileCard name={user.name} username={user.username} bio={user.bio}
                planName={null} memberSince={user.memberSince}
                verified={(user as typeof user & ProfileExtras).verified}
                followersCount={(user as typeof user & ProfileExtras).followersCount}
                followingCount={(user as typeof user & ProfileExtras).followingCount}
                badge={user.profileVisibility === "publico" ? "perfil público" : "perfil privado"} />
            </button>
            <p className="text-xs font-semibold text-[var(--dim)]">
              {user.profileVisibility === "publico"
                ? "Outros membros logados veem seu nome, @, bio e plano. Nada financeiro, nunca."
                : "Seu perfil está privado: nenhum outro membro vê você na lista."}
            </p>
            <button type="button" onClick={onEditAccount}
              className="rounded-full border border-[var(--border)] px-4 py-2 text-sm font-extrabold hover:border-[var(--brand)]">
              Editar perfil e visibilidade
            </button>
          </div>
        )}

        <div>
          <label className="block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
            Buscar membro público (nome ou @)
            <input value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="ex.: @gustavo" className={inputCls} />
          </label>
          {members.isPending && <p className="py-4 text-sm text-[var(--dim)]">Carregando membros…</p>}
          {members.data && uniqueMembers.length === 0 && (
            <p className="py-4 text-sm font-semibold text-[var(--dim)]">
              Nenhum membro com perfil público{query ? " para essa busca" : " ainda"}.
            </p>
          )}
          <ul className="mt-3 space-y-2">
            {uniqueMembers.map((m) => (
              <li key={m.username ?? m.name}>
                <button type="button" className="w-full text-left"
                  onClick={() => m.username && setSelected(m.username)}>
                  <ProfileCard {...m} {...(m as typeof m & ProfileExtras)}
                    badge={m.username === user?.username ? "você" : undefined} />
                </button>
              </li>
            ))}
          </ul>
        </div>
        <MyReportsList />
      </div>
      )}
    </Modal>
  );
}

/* Configurações da conta para todos (admin e membro): perfil,
   visibilidade, senha, 2FA, sessões, códigos de recuperação e
   passkey — reusando as seções de segurança existentes. */
function AccountSettingsModal({ onClose, showNotice }: {
  onClose: () => void; showNotice: (m: string) => void;
}) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState(user?.name ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [visibility, setVisibility] = useState<"publico" | "privado">(
    user?.profileVisibility ?? "privado");
  const [bio, setBio] = useState(user?.bio ?? "");
  const [publicExpenses, setPublicExpenses] = useState(
    user?.publicExpenses ?? false);
  const [publicExpensesMask, setPublicExpensesMask] = useState(
    user?.publicExpensesMaskValues ?? false);
  const [social, setSocial] = useState<Record<string, string>>(
    () => socialRecord((user as typeof user & ProfileExtras)?.socialLinks));
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: () => apiX.updateProfile({
      token, name: name.trim(), username: username.trim(),
      visibility, bio: bio.trim(), publicExpenses,
      publicExpensesMaskValues: publicExpensesMask,
      /* Todas as chaves vão (vazio = null apaga no servidor). */
      socialLinks: Object.fromEntries(
        SOCIAL_FIELDS.map((f) => [f.key, (social[f.key] ?? "").trim() || null])),
    }),
    onSuccess: () => {
      setError("");
      queryClient.invalidateQueries({ queryKey: ["auth"] });
      queryClient.invalidateQueries({ queryKey: ["public-members"] });
      queryClient.invalidateQueries({ queryKey: ["public-profiles"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      showNotice(publicExpenses
        ? "Perfil atualizado. Seus gastos estão públicos (somente leitura)."
        : "Perfil atualizado. Seus gastos continuam privados.");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar."),
  });
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
  return (
    <Modal title="Configurações da conta" onClose={onClose} wide>
      <div className="space-y-5">
        <section aria-label="Perfil" className="card min-w-0 p-4 sm:p-5">
          <h2 className="text-lg font-black tracking-tight">Perfil de membro</h2>
          <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
            Nome e @nickname aparecem no seu perfil. Público: outros membros
            logados veem nome, @, bio e plano — nunca e-mail. Finanças só
            aparecem se você ligar os gastos públicos abaixo.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className={labelCls}>Nome
              <input value={name} onChange={(e) => setName(e.target.value)}
                maxLength={80} className={inputCls} />
            </label>
            <label className={labelCls}>Nickname (@)
              <input value={username} onChange={(e) => setUsername(e.target.value)}
                maxLength={32} placeholder="ex.: gustavo" className={inputCls} />
            </label>
            <label className={labelCls}>Visibilidade do perfil
              <Dropdown ariaLabel="Visibilidade do perfil" value={visibility}
                onChange={(v) => setVisibility(v as "publico" | "privado")}
                className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold"
                options={[
                  { value: "privado", label: "Privado — só eu vejo" },
                  { value: "publico", label: "Público — membros logados veem" },
                ]} />
            </label>
            <label className={labelCls}>Bio (opcional)
              <input value={bio} onChange={(e) => setBio(e.target.value)}
                maxLength={160} placeholder="Uma linha sobre você" className={inputCls} />
            </label>
          </div>
          <div className="mt-5 rounded-2xl border border-[var(--border)] p-4">
            <p className="inline-flex items-center gap-2 text-sm font-black">
              <Eye size={16} className="text-[var(--brand)]" /> Gastos públicos
            </p>
            <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
              Desligado (padrão), ninguém vê suas finanças sem entrar na sua
              conta. Ligado, seu nome entra na página inicial e qualquer
              pessoa com o link vê seu painel, lançamentos, caixinhas e ano
              em revista em modo somente leitura — sem e-mail e sem poder
              alterar nada. Vale enquanto a visão pública do site estiver
              ligada pelo administrador; você pode desligar aqui a qualquer
              momento e some da página inicial na hora.
            </p>
            <label className="mt-3 flex w-full cursor-pointer items-center gap-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3">
              <input type="checkbox" checked={publicExpenses}
                onChange={(e) => setPublicExpenses(e.target.checked)}
                aria-label="Deixar meus gastos públicos"
                className="h-5 w-5 shrink-0 accent-[#D97706]" />
              <span className="min-w-0 flex-1 text-sm font-black">
                {publicExpenses
                  ? "Meus gastos estão públicos"
                  : "Deixar meus gastos públicos"}
                <span className="block text-xs font-semibold text-[var(--dim)]">
                  {publicExpenses
                    ? "Visitante sem login vê seu painel somente leitura."
                    : "Só você vê suas finanças, como sempre."}
                </span>
              </span>
            </label>
            <label className={`mt-2 flex w-full items-center gap-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3 ${publicExpenses ? "cursor-pointer" : "opacity-50"}`}>
              <input type="checkbox" checked={publicExpensesMask}
                disabled={!publicExpenses}
                onChange={(e) => setPublicExpensesMask(e.target.checked)}
                aria-label="Mascarar valores nos meus gastos públicos"
                className="h-5 w-5 shrink-0 accent-[#D97706]" />
              <span className="min-w-0 flex-1 text-sm font-black">
                {publicExpensesMask
                  ? "Valores mascarados para visitantes"
                  : "Valores visíveis para visitantes"}
                <span className="block text-xs font-semibold text-[var(--dim)]">
                  {publicExpensesMask
                    ? "Visitante vê ••• e não recebe descrições nem nomes de categorias, caixinhas e cartões. Continuam visíveis só datas, tipo (receita/despesa), situação (pago/pendente), forma de pagamento e contagens."
                    : "Visitante vê os valores dos lançamentos e saldos."}
                </span>
              </span>
            </label>
            {publicExpenses && !publicExpensesMask && (
              <p role="alert" className="mt-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3 text-xs font-bold text-[var(--expense)]">
                Atenção: com os valores visíveis, qualquer pessoa com o link
                vê quanto você ganha, gasta e guarda. Se preferir, ligue a
                máscara acima antes de salvar.
              </p>
            )}
          </div>
          <div className="mt-5">
            <p className="text-sm font-black">Redes sociais</p>
            <p className="mt-0.5 text-xs font-semibold text-[var(--dim)]">
              Links que aparecem no seu perfil público (só http/https). Deixe em branco para não mostrar.
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {SOCIAL_FIELDS.map((f) => (
                <label key={f.key} className={labelCls}>{f.label}
                  <input value={social[f.key] ?? ""} inputMode="url" maxLength={300}
                    onChange={(e) => setSocial((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    placeholder={f.placeholder} className={inputCls} />
                </label>
              ))}
            </div>
          </div>
          {error && (
            <p role="alert" className="mt-3 rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm font-bold text-[var(--expense)]">{error}</p>
          )}
          <button type="button" disabled={save.isPending} onClick={() => save.mutate()}
            className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-extrabold text-[var(--on-accent)] disabled:opacity-60">
            {save.isPending ? "Salvando…" : "Salvar perfil e privacidade"}
          </button>
        </section>
        <NotificationPreferencesSection showNotice={showNotice} />
        <MyPaymentsSection />
        <TwoFactorSection showNotice={showNotice} />
        <SecuritySection showNotice={showNotice} />
        <DeleteAccountSection />
      </div>
    </Modal>
  );
}

function SiteSettingsSection({ site, showNotice }: {
  site: SiteSettingsOut; showNotice: (m: string) => void;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<SiteSettingsOut>(site);
  const [error, setError] = useState("");
  useEffect(() => { setForm(site); }, [site]);
  const save = useMutation({
    mutationFn: () => api.adminSiteSettingsSave({ token, ...form }),
    onSuccess: () => {
      setError("");
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      queryClient.invalidateQueries({ queryKey: ["auth"] });
      showNotice("Configurações do site salvas e aplicadas.");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar."),
  });
  const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
  const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
  const set = (patch: Partial<SiteSettingsOut>) =>
    setForm((f) => ({ ...f, ...patch }));
  return (
    <section aria-label="Configurações do site" className="card min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <Wrench size={18} className="text-[var(--brand)]" />
        <h2 className="text-lg font-black tracking-tight">Configurações do site</h2>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Nome e descrição aparecem na tela de entrada; a mensagem de
        manutenção aparece para quem não é admin; o aviso de suporte
        aparece na central de tickets.
      </p>
      <form className="mt-4 grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <label className={labelCls}>Nome do site
          <input aria-label="Nome do site" value={form.siteName} maxLength={60}
            onChange={(e) => set({ siteName: e.target.value })}
            className={`${inputCls} normal-case tracking-normal`} />
        </label>
        <label className={labelCls}>Descrição do site
          <input aria-label="Descrição do site" value={form.siteDescription} maxLength={160}
            onChange={(e) => set({ siteDescription: e.target.value })}
            className={`${inputCls} normal-case tracking-normal`} />
        </label>
        <label className={`${labelCls} sm:col-span-2`}>Mensagem de manutenção
          <textarea aria-label="Mensagem de manutenção" value={form.maintenanceMessage}
            rows={2} maxLength={300}
            onChange={(e) => set({ maintenanceMessage: e.target.value })}
            className={`${inputCls} normal-case tracking-normal`} />
        </label>
        <label className={`${labelCls} sm:col-span-2`}>Aviso na central de suporte
          <textarea aria-label="Aviso de suporte" value={form.supportNotice}
            rows={2} maxLength={300}
            onChange={(e) => set({ supportNotice: e.target.value })}
            className={`${inputCls} normal-case tracking-normal`} />
        </label>
        <label className={labelCls}>Tickets abertos por conta (máx.)
          <input aria-label="Limite de tickets abertos por conta" type="number"
            min={1} max={50} inputMode="numeric" value={form.maxOpenTickets}
            onChange={(e) => set({
              maxOpenTickets: Math.max(1, Math.min(50, Number(e.target.value) || 1)),
            })}
            className={`${inputCls} num w-28 normal-case tracking-normal`} />
        </label>
        <div className="flex items-end sm:justify-end">
          <button type="submit" disabled={save.isPending || !form.siteName.trim()}
            className="rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
            {save.isPending ? "Salvando…" : "Salvar configurações"}
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">
          {error}
        </p>
      )}
    </section>
  );
}

/* =====================================================================
   Notificações, avisos (news), banners, denúncias, seguir/verificado,
   conquistas, metas, preferências, pagamentos da assinatura e gestão
   completa de usuários (admin).

   Os métodos já existem em src/api.ts (criados em paralelo pelo agente
   do servidor); apiX abaixo é só a declaração local do mesmo contrato
   para o frontend não depender da ordem de chegada dos arquivos.
   Formatos conferidos contra o api.ts real: socialLinks é objeto
   {instagram, whatsapp, youtube, discord, contactEmail, website},
   status de denúncia é pendente|em_analise|resolvida|rejeitada,
   adminReportUpdate usa assign "me"|"none" e preferencesSave é flat.
   ===================================================================== */

type SocialLinksValue =
  | Record<string, string | null | undefined>
  | { network?: string; label?: string; url?: string; href?: string }[]
  | null | undefined;

type NotificationOut = {
  id: number; type: string; title: string; message: string;
  linkKind: string | null; linkId: number | null;
  read: boolean; createdAt: string;
};
type NewsOut = {
  id: number; title: string; summary: string; body: string;
  category: string; imageUrl: string | null;
  published: boolean; suspended: boolean; featured: boolean; views: number;
  createdAt: string; updatedAt: string;
};
type BannerOut = {
  id: number; title: string; description: string;
  imageUrl: string | null; linkUrl: string | null;
  active: boolean; suspended: boolean; sort: number; views: number; clicks: number;
  endsOn?: string | null;
};
type ReportOut = {
  id: number;
  username?: string | null; reportedUsername?: string | null;
  targetUsername?: string | null; reportedName?: string | null;
  reporterName?: string | null; reporterUsername?: string | null;
  reason: string; detail: string | null; status: string;
  assignedAdminId?: number | null; assignedName?: string | null;
  resolution?: string | null; createdAt?: string; updatedAt?: string;
};
type AchievementOut = {
  key: string; title: string; description: string;
  unlocked: boolean; progress: number; target: number;
};
type GoalOut = {
  id: number; title: string; targetCents: number;
  currentCents: number; deadline: string | null;
  createdAt?: string; updatedAt?: string;
};
type NotificationPreferences = {
  notifyTickets: boolean; notifyNews: boolean; notifyBroadcast: boolean;
};
type SubscriptionPaymentOut = {
  id: number; userId?: number; userName?: string | null;
  userEmail?: string | null; username?: string | null;
  amountCents: number; method: string; note?: string | null;
  months?: number | null; planName?: string | null;
  createdAt: string;
};
/* Extras que perfil/membros/usuário logado passam a trazer. */
type ProfileExtras = {
  verified?: boolean; socialLinks?: SocialLinksValue;
  followersCount?: number; followingCount?: number; isFollowing?: boolean;
};

type ExtraApi = {
  notificationsList: (a: { token: string; unreadOnly?: boolean }) =>
    Promise<{ notifications: NotificationOut[]; unreadCount: number }>;
  notificationRead: (a: { token: string; id: number }) => Promise<{ ok: boolean }>;
  notificationsReadAll: (a: { token: string }) => Promise<{ ok: boolean }>;
  notificationDelete: (a: { token: string; id: number }) => Promise<{ ok: boolean }>;
  notificationsDeleteAll: (a: { token: string }) => Promise<{ ok: boolean }>;
  adminBroadcast: (a: { token: string; title: string; message: string }) =>
    Promise<{ ok: boolean; sent?: number }>;
  newsList: (a: { token: string }) => Promise<{ news: NewsOut[] }>;
  newsRead: (a: { token: string; id: number }) =>
    Promise<{ item?: NewsOut; news?: NewsOut | NewsOut[] }>;
  adminNewsList: (a: { token: string }) => Promise<{ news: NewsOut[] }>;
  adminNewsSave: (a: {
    token: string; id?: number; title: string; summary: string; body: string;
    category: string; imageUrl: string | null; published: boolean; featured: boolean;
  }) => Promise<{ ok: boolean; id?: number; imageWarning?: string | null }>;
  adminNewsDelete: (a: { token: string; id: number }) => Promise<{ ok: boolean }>;
  adminNewsSetSuspended: (a: { token: string; id: number; suspended: boolean }) =>
    Promise<{ ok: boolean; suspended: boolean }>;
  bannersList: (a: { token: string }) => Promise<{ banners: BannerOut[] }>;
  bannerTrack: (a: { token: string; id: number; kind: "view" | "click" }) =>
    Promise<{ ok: boolean }>;
  adminBannersList: (a: { token: string }) => Promise<{ banners: BannerOut[] }>;
  adminBannerSave: (a: {
    token: string; id?: number; title: string; description: string;
    imageUrl: string | null; linkUrl: string | null; active: boolean; sort: number;
    endsOn?: string | null;
  }) => Promise<{ ok: boolean; id?: number; imageWarning?: string | null }>;
  adminBannerDelete: (a: { token: string; id: number }) => Promise<{ ok: boolean }>;
  adminBannerSetSuspended: (a: { token: string; id: number; suspended: boolean }) =>
    Promise<{ ok: boolean; suspended: boolean }>;
  adminCopyImage: (a: { token: string; url: string }) =>
    Promise<{ ok: boolean; imageUrl: string | null; imageWarning?: string | null }>;
  adminLocalizeImages: (a: { token: string }) =>
    Promise<{
      ok: boolean; copied: number; failed: number;
      mediaRemoved?: number; mediaBytesRemoved?: number;
    }>;
  adminMediaList: (a: { token: string }) =>
    Promise<{ images: LibraryImageOut[] }>;
  adminMediaUpload: (a: {
    token: string; name: string; purpose: MediaPurpose; dataBase64: string;
  }) => Promise<{ ok: boolean; id: string; url: string }>;
  adminMediaUpdate: (a: {
    token: string; id: string; name: string; purpose: MediaPurpose;
  }) => Promise<{ ok: boolean }>;
  adminMediaDelete: (a: { token: string; id: string }) =>
    Promise<{ ok: boolean }>;
  reportCreate: (a: { token: string; username: string; reason: string; detail: string }) =>
    Promise<{ ok: boolean; id?: number }>;
  myReports: (a: { token: string }) => Promise<{ reports: ReportOut[] }>;
  adminReportsList: (a: { token: string; status?: string }) =>
    Promise<{ reports: ReportOut[] }>;
  adminReportUpdate: (a: {
    token: string; id: number; status?: string;
    assign?: "me" | "none"; resolution?: string | null;
  }) => Promise<{ ok: boolean }>;
  followToggle: (a: { token: string; username: string }) =>
    Promise<{ following: boolean; followersCount: number }>;
  adminSetVerified: (a: { token: string; userId: number; verified: boolean }) =>
    Promise<{ ok: boolean }>;
  adminCreateUser: (a: {
    token: string; name: string; username: string; email: string;
    password: string; role: "admin" | "user";
    subscriptionStatus: SubscriptionStatus; planId: number | null;
  }) => Promise<{ ok: boolean; id?: number }>;
  adminUpdateUser: (a: {
    token: string; userId: number; name: string; email: string;
    username: string; role: "admin" | "user";
    subscriptionStatus: SubscriptionStatus; planId: number | null;
    suspended?: boolean;
  }) => Promise<{ ok: boolean }>;
  adminSetUserSuspended: (a: {
    token: string; userId: number; suspended: boolean;
    reason?: string; durationDays?: number | null;
  }) => Promise<{ ok: boolean; suspendedUntil: string | null }>;
  adminDeleteUser: (a: { token: string; userId: number }) => Promise<{ ok: boolean }>;
  deleteMyAccount: (a: { token: string; password: string }) => Promise<{ ok: boolean }>;
  achievementsList: (a: { token: string }) =>
    Promise<{ achievements: AchievementOut[] }>;
  goalsList: (a: { token: string }) => Promise<{ goals: GoalOut[] }>;
  goalSave: (a: {
    token: string; id?: number; title: string; targetCents: number;
    currentCents: number; deadline: string | null;
  }) => Promise<{ ok: boolean; id?: number }>;
  goalDelete: (a: { token: string; id: number }) => Promise<{ ok: boolean }>;
  preferencesGet: (a: { token: string }) =>
    Promise<{ preferences: NotificationPreferences }>;
  preferencesSave: (a: { token: string } & NotificationPreferences) =>
    Promise<{ ok: boolean }>;
  subscriptionPaymentsMine: (a: { token: string }) =>
    Promise<{ payments: SubscriptionPaymentOut[] }>;
  adminRecordPayment: (a: {
    token: string; userId: number; amountCents: number;
    method: string; note: string; months: number; planId?: number | null;
  }) => Promise<{ ok: boolean; id?: number }>;
  adminPaymentsList: (a: { token: string }) =>
    Promise<{ payments: SubscriptionPaymentOut[] }>;
  /* updateProfile passa a aceitar socialLinks (o resto já existe). */
  updateProfile: (a: {
    token: string; name: string; username?: string;
    visibility: "publico" | "privado"; bio?: string;
    socialLinks?: Record<string, string | null>;
    publicExpenses?: boolean; publicExpensesMaskValues?: boolean;
  }) => Promise<{ user: unknown }>;
};
const apiX = api as unknown as ExtraApi;

const X_INPUT = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]";
const X_LABEL = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
const X_GHOST = "inline-flex min-h-11 items-center sm:min-h-10 gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold hover:border-[var(--brand)] disabled:opacity-60";
const X_PRIMARY = "inline-flex min-h-11 items-center sm:min-h-10 gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-xs font-black text-[var(--on-accent)] disabled:opacity-60";
const errText = (e: unknown, fallback = "Não foi possível concluir. Tente de novo.") =>
  e instanceof Error ? e.message : fallback;
const dateTimeLabel = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("pt-BR") : "";
const dateOnlyLabel = (iso?: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("pt-BR") : "";

/* Link seguro: só http/https vira href clicável (nada de javascript:
   nem data: vindos de banner/perfil). Sem esquema, assume https://. */
function safeHttpUrl(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  const withScheme = /^https?:\/\//i.test(v) ? v
    : /^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(v) ? `https://${v}` : null;
  if (!withScheme) return null;
  try {
    const u = new URL(withScheme);
    if (u.username || u.password) return null;
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch { return null; }
}

/* Imagem do painel: cópia interna (/api/media?t=<token>) ou, só na
   prévia do admin antes de copiar, URL externa. Membro só recebe
   caminho interno do servidor. */
function safeImageUrl(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  if (/^\/api\/media\?t=[A-Za-z0-9_-]{43,64}$/.test(v)) return v;
  return safeHttpUrl(v);
}

/* Imagem com fallback: se falhar, mostra o ícone no lugar em vez de
   imagem quebrada. */
function SafeImage({ src, alt = "", className, fallback }: {
  src: string | null | undefined; alt?: string; className?: string;
  fallback?: ReactNode;
}) {
  const url = safeImageUrl(src);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [url]);
  if (!url || failed) return <>{fallback ?? null}</>;
  return (
    <img src={url} alt={alt} loading="lazy" referrerPolicy="no-referrer"
      onError={() => setFailed(true)} className={className} />
  );
}

/* Corpo do aviso renderizado: HTML sempre sanitizado (allowlist). */
function RichBody({ html, className = "" }: { html: string; className?: string }) {
  const clean = useMemo(() => sanitizeRichHtml(html || ""), [html]);
  return (
    <div className={`rich-body ${className}`}
      dangerouslySetInnerHTML={{ __html: clean }} />
  );
}


/* Ao colar link de imagem externa no formulário do admin, o servidor
   guarda a cópia interna e o campo passa a apontar para ela — a
   prévia já é a cópia, e membro nenhum carrega imagem de fora. */
function useExternalImageCopy(
  imageUrl: string,
  setImageUrl: (v: string) => void,
  setError: (v: string) => void,
) {
  const { token } = useAuth();
  const requested = useRef("");
  useEffect(() => {
    const v = imageUrl.trim();
    if (!v || /^\/api\/media\?t=[A-Za-z0-9_-]{43,64}$/.test(v)) return;
    if (!safeHttpUrl(v) || requested.current === v) return;
    const timer = setTimeout(() => {
      requested.current = v;
      apiX.adminCopyImage({ token, url: v })
        .then((r) => {
          if (r.imageUrl) { setImageUrl(r.imageUrl); setError(""); }
          else if (r.imageWarning) setError(r.imageWarning);
        })
        .catch((e) => setError(errText(e, "Não foi possível copiar a imagem.")));
    }, 900);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl, token]);
}

/* Paleta profissional do editor: neutros + tons fechados que combinam
   com o marinho/âmbar do painel (nada de cores berrantes). */
const RICH_TEXT_COLORS = [
  "#f8fafc", "#e2e8f0", "#cbd5e1", "#94a3b8", "#64748b", "#334155", "#0b1f3a", "#000000",
  "#f5b921", "#d97706", "#b45309", "#92400e", "#fbbf24", "#fde68a", "#fef3c7", "#fffbeb",
  "#fca5a5", "#f87171", "#dc2626", "#991b1b", "#fdba74", "#fb923c", "#ea580c", "#9a3412",
  "#86efac", "#4ade80", "#16a34a", "#166534", "#5eead4", "#2dd4bf", "#0d9488", "#115e59",
  "#93c5fd", "#60a5fa", "#2563eb", "#1e40af", "#c4b5fd", "#a78bfa", "#7c3aed", "#5b21b6",
  "#f9a8d4", "#f472b6", "#db2777", "#9d174d", "#d6d3d1", "#a8a29e", "#78716c", "#44403c",
];
const RICH_HIGHLIGHT_COLORS = [
  "#fef08a", "#fde68a", "#fed7aa", "#fecaca", "#fbcfe8", "#e9d5ff", "#bfdbfe", "#a7f3d0",
  "#facc15", "#f59e0b", "#fb923c", "#f87171", "#f472b6", "#a78bfa", "#60a5fa", "#34d399",
  "#713f12", "#78350f", "#7c2d12", "#7f1d1d", "#831843", "#4c1d95", "#1e3a8a", "#064e3b",
];
const RICH_FONTS = [
  { label: "Padrão do painel", value: "" },
  { label: "Serifada clássica", value: "Georgia, 'Times New Roman', serif" },
  { label: "Sans-serif limpa", value: "Verdana, Tahoma, sans-serif" },
  { label: "Monoespaçada", value: "ui-monospace, 'Courier New', monospace" },
];
const RICH_SIZES = [
  { label: "Pequeno", value: "2", hint: "13 px" },
  { label: "Normal", value: "3", hint: "16 px" },
  { label: "Grande", value: "5", hint: "24 px" },
  { label: "Enorme", value: "6", hint: "32 px" },
];
const RICH_BLOCKS = [
  { label: "Parágrafo", value: "p", className: "text-sm font-semibold" },
  { label: "Título grande", value: "h1", className: "text-xl font-black tracking-tight" },
  { label: "Título médio", value: "h2", className: "text-lg font-black tracking-tight" },
  { label: "Título pequeno", value: "h3", className: "text-base font-black" },
  { label: "Citação", value: "blockquote", className: "text-sm italic text-[var(--dim)]" },
  { label: "Bloco de código", value: "pre", className: "font-mono text-xs" },
];

type RichPanel = "block" | "font" | "size" | "color" | "highlight" | "link" | "image" | null;

/* Editor rico do Texto completo: barra agrupada com divisórias e
   tooltips, desfazer/refazer, estilo/fonte/tamanho, cor do texto e
   marca-texto em popover com grade de amostras + hex, listas,
   alinhamento, citação, código, linha divisória, link/imagem e
   contagem de palavras. O HTML sai sanitizado no servidor ao salvar;
   o sanitizador aceita tudo que esta barra gera. */
function RichTextEditor({ value, onChange }: {
  value: string; onChange: (html: string) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const savedRange = useRef<Range | null>(null);
  const lastEmitted = useRef<string>("");
  const [panel, setPanel] = useState<RichPanel>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [hex, setHex] = useState("");
  const [textColor, setTextColor] = useState("#f5b921");
  const [highlight, setHighlight] = useState("#facc15");
  const [active, setActive] = useState<Record<string, boolean>>({});
  const [panelError, setPanelError] = useState("");
  const [insertingImage, setInsertingImage] = useState(false);
  const { token } = useAuth();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const incoming = sanitizeRichHtml(value || "");
    if (incoming !== lastEmitted.current && el.innerHTML !== incoming) {
      el.innerHTML = incoming;
      lastEmitted.current = incoming;
    }
  }, [value]);

  const emit = () => {
    const html = ref.current?.innerHTML ?? "";
    lastEmitted.current = sanitizeRichHtml(html);
    onChange(html);
  };

  /* Guarda a seleção do editor (para aplicar cor/link depois de o
     foco ir para o campo hex/URL do popover) e marca os botões
     ativos conforme o cursor. */
  const refreshActive = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !ref.current?.contains(sel.anchorNode)) return;
    savedRange.current = sel.getRangeAt(0).cloneRange();
    const next: Record<string, boolean> = {};
    for (const cmd of ["bold", "italic", "underline", "strikeThrough",
      "insertUnorderedList", "insertOrderedList", "justifyLeft",
      "justifyCenter", "justifyRight", "justifyFull", "subscript", "superscript"]) {
      try { next[cmd] = document.queryCommandState(cmd); } catch { next[cmd] = false; }
    }
    setActive(next);
  };
  useEffect(() => {
    document.addEventListener("selectionchange", refreshActive);
    return () => document.removeEventListener("selectionchange", refreshActive);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Fecha popover ao clicar fora do editor ou apertar Esc. */
  useEffect(() => {
    if (!panel) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setPanel(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); setPanel(null); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [panel]);

  const exec = (command: string, arg?: string) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (sel && savedRange.current && el.contains(savedRange.current.startContainer)) {
      sel.removeAllRanges();
      sel.addRange(savedRange.current);
    }
    try { document.execCommand("styleWithCSS", false, "true"); } catch { /* navegador antigo */ }
    document.execCommand(command, false, arg);
    emit();
    refreshActive();
  };

  const togglePanel = (next: RichPanel) => {
    refreshActive();
    setPanelError("");
    setHex("");
    setPanel((cur) => (cur === next ? null : next));
  };

  const applyColor = (kind: "color" | "highlight", color: string) => {
    if (kind === "color") {
      setTextColor(color);
      exec("foreColor", color);
    } else {
      setHighlight(color);
      exec("hiliteColor", color);
      /* Alguns navegadores só aceitam backColor para o fundo. */
      if (!sanitizeRichHtml(ref.current?.innerHTML ?? "").includes("background-color")) {
        exec("backColor", color);
      }
    }
    setPanel(null);
  };
  const applyHex = (kind: "color" | "highlight") => {
    const v = hex.trim().replace(/^#?/, "#");
    if (/^#[0-9a-fA-F]{6}$/.test(v) || /^#[0-9a-fA-F]{3}$/.test(v)) {
      setPanelError("");
      applyColor(kind, v.toLowerCase());
    } else {
      setPanelError("Cor inválida. Use um código como #F5B921.");
    }
  };

  const insertLink = () => {
    const url = safeHttpUrl(linkUrl);
    if (!url) {
      setPanelError("Endereço inválido. Cole um link como https://exemplo.com.");
      return;
    }
    exec("createLink", url);
    setPanelError("");
    setPanel(null); setLinkUrl("");
  };
  const insertImage = () => {
    const url = safeHttpUrl(imageUrl);
    if (!url) {
      setPanelError("Endereço de imagem inválido. Cole um link como https://exemplo.com/foto.jpg.");
      return;
    }
    if (insertingImage) return;
    setInsertingImage(true);
    setPanelError("");
    /* Copia para dentro do site antes de inserir; se falhar, não
       insere imagem externa no texto — e avisa, mantendo o painel
       aberto para corrigir o endereço. */
    apiX.adminCopyImage({ token, url })
      .then((r) => {
        if (r.imageUrl) {
          exec("insertImage", r.imageUrl);
          setPanel(null); setImageUrl("");
        } else {
          setPanelError("Não foi possível copiar essa imagem para dentro do site. Confira o endereço e tente de novo.");
        }
      })
      .catch((e) => {
        setPanelError(e instanceof Error && e.message
          ? e.message
          : "Não foi possível copiar essa imagem para dentro do site. Confira o endereço e tente de novo.");
      })
      .finally(() => setInsertingImage(false));
  };

  const plain = richTextPlain(value);
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;

  const btn = (on = false) =>
    `grid h-10 w-10 shrink-0 place-items-center rounded-md transition-colors sm:h-8 sm:w-8 ${
      on ? "bg-[var(--brand-soft)] text-[var(--brand)]"
        : "text-[var(--dim)] hover:bg-[var(--surface)] hover:text-[var(--text)]"}`;
  const divider = <span className="mx-1 h-5 w-px shrink-0 bg-[var(--border)]" aria-hidden />;
  const Tool = ({ label, icon, run, on = false }: {
    label: string; icon: ReactNode; run: () => void; on?: boolean;
  }) => (
    <button type="button" title={label} aria-label={label} aria-pressed={on}
      className={btn(on)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}>{icon}</button>
  );
  const MenuButton = ({ label, panel: p, children, width = "w-28" }: {
    label: string; panel: RichPanel; children: ReactNode; width?: string;
  }) => (
    <button type="button" title={label} aria-label={label} aria-haspopup="menu"
      aria-expanded={panel === p}
      className={`flex h-10 ${width} shrink-0 items-center justify-between gap-1 rounded-md px-2 text-xs font-bold transition-colors sm:h-8 ${
        panel === p ? "bg-[var(--brand-soft)] text-[var(--brand)]"
          : "text-[var(--dim)] hover:bg-[var(--surface)] hover:text-[var(--text)]"}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => togglePanel(p)}>
      <span className="truncate">{children}</span>
      <ChevronDown size={13} aria-hidden className="shrink-0" />
    </button>
  );
  const popover = "absolute left-2 top-full z-30 mt-1 max-w-[calc(100vw-2rem)] rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-2xl shadow-black/50";
  const menuItem = "flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--surface-alt)] sm:min-h-0";

  const colorPopover = (kind: "color" | "highlight") => (
    <div className={popover} role="dialog"
      aria-label={kind === "color" ? "Cor do texto" : "Cor do marca-texto"}>
      <p className="px-1 pb-1.5 text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
        {kind === "color" ? "Cor do texto" : "Marca-texto"}
      </p>
      <div className="grid grid-cols-8 gap-1">
        {(kind === "color" ? RICH_TEXT_COLORS : RICH_HIGHLIGHT_COLORS).map((c) => {
          const selected = (kind === "color" ? textColor : highlight) === c;
          return (
            <button key={c} type="button" title={c} aria-label={`Aplicar ${c}`}
              className={`h-7 w-7 rounded-[5px] border border-black/40 transition-transform hover:scale-110 sm:h-5 sm:w-5 ${
                selected ? "ring-2 ring-[var(--brand)] ring-offset-1 ring-offset-[var(--surface)]" : ""}`}
              style={{ backgroundColor: c }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyColor(kind, c)} />
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] pt-2">
        <span className="h-5 w-5 shrink-0 rounded-[5px] border border-black/40"
          style={{ backgroundColor: /^#[0-9a-fA-F]{3,6}$/.test(hex.trim().replace(/^#?/, "#")) ? hex.trim().replace(/^#?/, "#") : "transparent" }}
          aria-hidden />
        <input value={hex} onChange={(e) => setHex(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyHex(kind); } }}
          placeholder="#RRGGBB" aria-label="Cor personalizada em hexadecimal"
          className="h-10 min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 font-mono text-xs font-bold text-[var(--text)] outline-none focus:border-[var(--brand)] sm:h-8 sm:w-24 sm:flex-none" />
        <button type="button"
          className="min-h-11 rounded-md bg-[var(--brand)] px-2.5 text-xs font-extrabold text-[var(--on-brand)] hover:brightness-110 sm:h-8 sm:min-h-0"
          onClick={() => applyHex(kind)}>Aplicar</button>
        <button type="button" title="Remover cor"
          className="ml-auto min-h-11 rounded-md px-2 text-xs font-bold text-[var(--dim)] hover:bg-[var(--surface-alt)] hover:text-[var(--text)] sm:h-8 sm:min-h-0"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (kind === "color") exec("foreColor", "inherit");
            else { exec("hiliteColor", "transparent"); exec("backColor", "transparent"); }
            setPanel(null);
          }}>
          Automático
        </button>
      </div>
      {panelError && <p role="alert" className="px-1 pt-2 text-xs font-bold text-[var(--expense)]">{panelError}</p>}
    </div>
  );

  return (
    <div ref={rootRef}
      className="relative flex h-full min-w-0 flex-col overflow-visible rounded-xl border border-[var(--border)] bg-[var(--bg)] transition-colors focus-within:border-[var(--brand)]">
      <div className="relative flex flex-wrap items-center gap-0.5 rounded-t-xl border-b border-[var(--border)] bg-[var(--surface-alt)] px-1.5 py-1.5 sm:px-2"
        role="toolbar" aria-label="Formatação do texto">
        <Tool label="Desfazer (Ctrl+Z)" icon={<Undo2 size={15} aria-hidden />} run={() => exec("undo")} />
        <Tool label="Refazer (Ctrl+Y)" icon={<Redo2 size={15} aria-hidden />} run={() => exec("redo")} />
        {divider}
        <MenuButton label="Estilo do parágrafo" panel="block" width="w-[7.5rem]">Estilo</MenuButton>
        <MenuButton label="Fonte" panel="font" width="w-24">Fonte</MenuButton>
        <MenuButton label="Tamanho da fonte" panel="size" width="w-[5.5rem]">Tamanho</MenuButton>
        {divider}
        <Tool label="Negrito (Ctrl+B)" icon={<Bold size={15} aria-hidden />} on={active.bold} run={() => exec("bold")} />
        <Tool label="Itálico (Ctrl+I)" icon={<Italic size={15} aria-hidden />} on={active.italic} run={() => exec("italic")} />
        <Tool label="Sublinhado (Ctrl+U)" icon={<Underline size={15} aria-hidden />} on={active.underline} run={() => exec("underline")} />
        <Tool label="Riscado" icon={<Strikethrough size={15} aria-hidden />} on={active.strikeThrough} run={() => exec("strikeThrough")} />
        <Tool label="Subscrito" icon={<Subscript size={15} aria-hidden />} on={active.subscript} run={() => exec("subscript")} />
        <Tool label="Sobrescrito" icon={<Superscript size={15} aria-hidden />} on={active.superscript} run={() => exec("superscript")} />
        {divider}
        <button type="button" title="Cor do texto" aria-label="Cor do texto"
          aria-haspopup="dialog" aria-expanded={panel === "color"}
          className={btn(panel === "color")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => togglePanel("color")}>
          <span className="flex flex-col items-center leading-none" aria-hidden>
            <span className="text-[13px] font-black">A</span>
            <span className="mt-0.5 h-[3px] w-4 rounded-full" style={{ backgroundColor: textColor }} />
          </span>
        </button>
        <button type="button" title="Marca-texto" aria-label="Marca-texto"
          aria-haspopup="dialog" aria-expanded={panel === "highlight"}
          className={btn(panel === "highlight")}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => togglePanel("highlight")}>
          <span className="flex flex-col items-center leading-none" aria-hidden>
            <Highlighter size={14} />
            <span className="mt-0.5 h-[3px] w-4 rounded-full" style={{ backgroundColor: highlight }} />
          </span>
        </button>
        {divider}
        <Tool label="Lista com marcadores" icon={<List size={15} aria-hidden />} on={active.insertUnorderedList} run={() => exec("insertUnorderedList")} />
        <Tool label="Lista numerada" icon={<ListOrdered size={15} aria-hidden />} on={active.insertOrderedList} run={() => exec("insertOrderedList")} />
        <Tool label="Diminuir recuo" icon={<IndentDecrease size={15} aria-hidden />} run={() => exec("outdent")} />
        <Tool label="Aumentar recuo" icon={<IndentIncrease size={15} aria-hidden />} run={() => exec("indent")} />
        {divider}
        <Tool label="Alinhar à esquerda" icon={<AlignLeft size={15} aria-hidden />} on={active.justifyLeft} run={() => exec("justifyLeft")} />
        <Tool label="Centralizar" icon={<AlignCenter size={15} aria-hidden />} on={active.justifyCenter} run={() => exec("justifyCenter")} />
        <Tool label="Alinhar à direita" icon={<AlignRight size={15} aria-hidden />} on={active.justifyRight} run={() => exec("justifyRight")} />
        <Tool label="Justificar" icon={<AlignJustify size={15} aria-hidden />} on={active.justifyFull} run={() => exec("justifyFull")} />
        {divider}
        <Tool label="Citação" icon={<Quote size={15} aria-hidden />} run={() => exec("formatBlock", "blockquote")} />
        <Tool label="Bloco de código" icon={<Code2 size={15} aria-hidden />} run={() => exec("formatBlock", "pre")} />
        <Tool label="Linha divisória" icon={<SeparatorHorizontal size={15} aria-hidden />} run={() => exec("insertHorizontalRule")} />
        <Tool label="Inserir link" icon={<Link2 size={15} aria-hidden />} on={panel === "link"} run={() => togglePanel("link")} />
        <Tool label="Inserir imagem" icon={<ImageIcon size={15} aria-hidden />} on={panel === "image"} run={() => togglePanel("image")} />
        {divider}
        <Tool label="Limpar formatação" icon={<RemoveFormatting size={15} aria-hidden />} run={() => exec("removeFormat")} />

        {panel === "block" && (
          <div className={`${popover} w-56`} role="menu" aria-label="Estilo do parágrafo">
            {RICH_BLOCKS.map((b) => (
              <button key={b.value} type="button" role="menuitem" className={menuItem}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { exec("formatBlock", b.value); setPanel(null); }}>
                <span className={b.className}>{b.label}</span>
              </button>
            ))}
          </div>
        )}
        {panel === "font" && (
          <div className={`${popover} w-56`} role="menu" aria-label="Fonte">
            {RICH_FONTS.map((f) => (
              <button key={f.label} type="button" role="menuitem" className={menuItem}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  /* "Padrão do painel" só troca a fonte de volta;
                     removeFormat apagaria negrito/cor/tudo junto. */
                  exec("fontName", f.value || "inherit");
                  setPanel(null);
                }}>
                <span className="text-sm font-semibold"
                  style={f.value ? { fontFamily: f.value } : undefined}>{f.label}</span>
              </button>
            ))}
          </div>
        )}
        {panel === "size" && (
          <div className={`${popover} w-44`} role="menu" aria-label="Tamanho da fonte">
            {RICH_SIZES.map((s) => (
              <button key={s.value} type="button" role="menuitem" className={menuItem}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { exec("fontSize", s.value); setPanel(null); }}>
                <span className="text-sm font-semibold">{s.label}</span>
                <span className="text-[11px] font-bold text-[var(--dim)]">{s.hint}</span>
              </button>
            ))}
          </div>
        )}
        {panel === "color" && colorPopover("color")}
        {panel === "highlight" && colorPopover("highlight")}
      </div>
      {panel === "link" && (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-2">
          <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); insertLink(); } }}
            placeholder="https://…" inputMode="url" aria-label="Endereço do link" autoFocus
            className={`${X_INPUT} mt-0 min-w-0 flex-1`} />
          <button type="button" className={X_PRIMARY} onClick={insertLink}>Inserir link</button>
          {panelError && <p role="alert" className="w-full text-sm font-bold text-[var(--expense)]">{panelError}</p>}
        </div>
      )}
      {panel === "image" && (
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-3 py-2">
          <input value={imageUrl} onChange={(e) => setImageUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); insertImage(); } }}
            placeholder="https://…/imagem.jpg" inputMode="url" aria-label="Endereço da imagem" autoFocus
            className={`${X_INPUT} mt-0 min-w-0 flex-1`} />
          <button type="button" className={X_PRIMARY} disabled={insertingImage}
            onClick={insertImage}>{insertingImage ? "Copiando…" : "Inserir imagem"}</button>
          {panelError && <p role="alert" className="w-full text-sm font-bold text-[var(--expense)]">{panelError}</p>}
        </div>
      )}
      <div ref={ref} contentEditable suppressContentEditableWarning
        role="textbox" aria-multiline="true" aria-label="Texto completo do aviso"
        data-placeholder="Escreva o conteúdo do aviso aqui…"
        onInput={emit} onBlur={emit} onKeyUp={refreshActive} onMouseUp={refreshActive}
        className="rich-body rich-editor min-h-56 flex-1 px-4 py-3 text-sm font-semibold" />
      <p className="mt-auto flex shrink-0 flex-wrap gap-x-2 rounded-b-xl border-t border-[var(--border)] px-3 py-1.5 text-[11px] font-semibold text-[var(--dim)]">
        <span>{words} {words === 1 ? "palavra" : "palavras"} · {plain.length} caracteres</span>
        <span aria-hidden>·</span>
        <span>a prévia ao lado mostra como o membro vê</span>
      </p>
    </div>
  );
}

/* Mesmas chaves de SocialLinks em src/api.ts. */
const SOCIAL_FIELDS = [
  { key: "instagram", label: "Instagram", placeholder: "https://instagram.com/seuusuario" },
  { key: "whatsapp", label: "WhatsApp", placeholder: "https://wa.me/5511999999999" },
  { key: "youtube", label: "YouTube", placeholder: "https://youtube.com/@seucanal" },
  { key: "discord", label: "Discord", placeholder: "https://discord.com/users/seuid" },
  { key: "contactEmail", label: "E-mail de contato", placeholder: "voce@exemplo.com" },
  { key: "website", label: "Site", placeholder: "https://seusite.com.br" },
] as const;
const socialKeyAlias = (k: string) =>
  k === "site" || k === "url" ? "website"
    : k === "email" ? "contactEmail" : k;

/* Normaliza socialLinks venha como objeto {instagram: url} ou como
   lista [{network, url}] — só links http/https seguros sobrevivem. */
function socialEntries(value: SocialLinksValue): { key: string; label: string; url: string }[] {
  const out: { key: string; label: string; url: string }[] = [];
  const SOCIAL_HOSTS: Record<string, string[]> = {
    instagram: ["instagram.com", "www.instagram.com"],
    youtube: ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"],
    discord: ["discord.com", "www.discord.com", "discord.gg"],
    whatsapp: ["wa.me", "api.whatsapp.com", "whatsapp.com", "www.whatsapp.com"],
  };
  const push = (rawKey: string, rawUrl: string | null | undefined) => {
    const key = socialKeyAlias(rawKey.trim());
    const raw = (rawUrl ?? "").trim();
    if (!raw) return;
    /* Handle puro vira link canônico do domínio certo; URL precisa
       ser do domínio da rede e sem usuário/senha embutido. */
    let url: string | null = null;
    if (key === "contactEmail" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
      url = `mailto:${raw}`;
    } else if (key === "instagram" && /^@?[A-Za-z0-9._]{1,30}$/.test(raw)) {
      url = `https://instagram.com/${raw.replace(/^@/, "")}`;
    } else if (key === "whatsapp" && /^[+0-9 ()-]+$/.test(raw)) {
      const digits = raw.replace(/\D/g, "");
      url = digits.length >= 10 && digits.length <= 15
        ? `https://wa.me/${digits}` : null;
    } else if (key === "youtube" && /^@[A-Za-z0-9._-]{3,50}$/.test(raw)) {
      url = `https://youtube.com/${raw}`;
    } else {
      url = safeHttpUrl(raw);
      const hosts = SOCIAL_HOSTS[key];
      if (url && hosts) {
        try {
          if (!hosts.includes(new URL(url).hostname.toLowerCase())) url = null;
        } catch { url = null; }
      }
    }
    if (!url) return;
    const known = SOCIAL_FIELDS.find((f) => f.key === key);
    out.push({ key, label: known?.label ?? rawKey.trim() ?? "Link", url });
  };
  if (Array.isArray(value)) {
    for (const item of value) push(item.network ?? item.label ?? "Link", item.url ?? item.href);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) push(k, v);
  }
  return out;
}
function socialRecord(value: SocialLinksValue): Record<string, string> {
  const rec: Record<string, string> = {};
  for (const e of socialEntries(value)) rec[e.key] = e.url;
  return rec;
}

function VerifiedBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)] ${className}`}
      title="Conta verificada pela administração">
      <BadgeCheck size={13} aria-hidden /> verificado
    </span>
  );
}

function SocialLinksList({ value }: { value: SocialLinksValue }) {
  const entries = socialEntries(value);
  if (entries.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Redes sociais">
      {entries.map((e) => (
        <li key={`${e.key}-${e.url}`}>
          <a href={e.url} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-extrabold text-[var(--brand)] sm:min-h-9 hover:border-[var(--brand)]">
            {e.label} <ExternalLink size={12} aria-hidden />
          </a>
        </li>
      ))}
    </ul>
  );
}

function ProgressBar({ value, target, label }: { value: number; target: number; label: string }) {
  const pct = target > 0 ? Math.min(100, Math.round((value / target) * 100)) : 0;
  return (
    <div className="h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]"
      role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-gradient-to-r from-[var(--brand)] to-[#e8a317] transition-all"
        style={{ width: `${pct}%` }} />
    </div>
  );
}

/* Posição do painel de notificações em coordenadas da janela: colado
   abaixo do sino, alinhado pela direita dele, nunca saindo da tela
   (no celular a largura é a da tela menos as margens). Se faltar
   espaço embaixo, abre acima do sino. */
export function notificationsPosition(rect: { left: number; right: number; top: number; bottom: number }, vw: number, vh: number): { top?: number; bottom?: number; left: number; width: number; maxHeight: number } {
  const width = Math.min(420, vw - 16);
  const left = Math.min(Math.max(8, rect.right - width), Math.max(8, vw - width - 8));
  const spaceBelow = vh - rect.bottom - 20;
  const spaceAbove = rect.top - 20;
  const up = spaceBelow < 240 && spaceAbove > spaceBelow;
  return {
    ...(up ? { bottom: vh - rect.top + 8 } : { top: rect.bottom + 8 }),
    left,
    width,
    maxHeight: Math.max(160, Math.min(560, up ? spaceAbove : spaceBelow)),
  };
}

/* Sino no cabeçalho logado: contador de não lidas com polling de 30s
   e painel ancorado ao sino (portal no body — o cabeçalho tem
   backdrop-blur, que prenderia um fixed à caixa dele e cortava o
   painel no topo). Fecha clicando fora, no Esc ou no X; a lista
   rola dentro do painel. Clicar numa notificação de ticket/aviso
   abre o destino. */
function NotificationsBell({ showNotice, month, dismissedAlerts, onDismissAlert, onOpenAlert, onOpenTicket, onOpenNews, onOpenSplit, onOpenDuo }: {
  showNotice: (m: string) => void;
  /* Alertas proativos do painel também moram no sino: mesma fonte
     (dashboard do mês aberto, cache compartilhado com o painel),
     mesma dispensa registrada na conta e mesma ação do botão. */
  month: string;
  dismissedAlerts: string[];
  onDismissAlert: (id: string) => void;
  onOpenAlert: (kind: string) => void;
  onOpenTicket: (id: number) => void;
  onOpenNews: (id: number) => void;
  onOpenSplit?: () => void;
  onOpenDuo?: () => void;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<ReturnType<typeof notificationsPosition> | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const list = useQuery({
    queryKey: ["notifications"],
    queryFn: () => apiX.notificationsList({ token }),
    refetchInterval: 30_000,
  });
  const notifications = list.data?.notifications ?? [];
  const unread = list.data?.unreadCount
    ?? notifications.filter((n) => !n.read).length;
  const dash = useQuery({
    queryKey: ["dashboard", "auth", month],
    queryFn: () => api.getDashboard({ token, month }),
    retry: false,
  });
  const panelAlerts = (dash.data?.alerts ?? [])
    .filter((a) => !dismissedAlerts.includes(a.id));
  const badge = unread + panelAlerts.length;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["notifications"] });
  const fail = (e: unknown) => setError(errText(e));
  const readOne = useMutation({
    mutationFn: (id: number) => apiX.notificationRead({ token, id }),
    onSuccess: refresh, onError: fail,
  });
  const readAll = useMutation({
    mutationFn: () => apiX.notificationsReadAll({ token }),
    onSuccess: () => { setError(""); refresh(); }, onError: fail,
  });
  const removeOne = useMutation({
    mutationFn: (id: number) => apiX.notificationDelete({ token, id }),
    onSuccess: refresh, onError: fail,
  });
  const clearAll = useMutation({
    mutationFn: () => apiX.notificationsDeleteAll({ token }),
    onSuccess: () => {
      setError(""); setConfirmClear(false); refresh();
      showNotice("Notificações limpas.");
    },
    onError: fail,
  });
  const close = () => { setOpen(false); setConfirmClear(false); };
  const toggle = () => {
    if (open) { close(); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPos(notificationsPosition(rect, window.innerWidth, window.innerHeight));
    setError("");
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!buttonRef.current?.contains(e.target as Node)
        && !panelRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); buttonRef.current?.focus(); }
    };
    const onResize = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (rect) setPos(notificationsPosition(rect, window.innerWidth, window.innerHeight));
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [open ]);
  const openNotification = (n: NotificationOut) => {
    if (!n.read) readOne.mutate(n.id);
    const kind = (n.linkKind ?? n.type ?? "").toLowerCase();
    if (n.linkId && kind.includes("ticket")) { close(); onOpenTicket(n.linkId); }
    else if (n.linkId && (kind.includes("news") || kind.includes("aviso"))) {
      close(); onOpenNews(n.linkId);
    }
    else if (kind.includes("split")) { close(); onOpenSplit?.(); }
    else if (kind.includes("duo")) { close(); onOpenDuo?.(); }
  };
  return (
    <>
      <button ref={buttonRef} type="button" onClick={toggle} aria-haspopup="dialog"
        aria-expanded={open} aria-controls={panelId}
        aria-label={badge > 0 ? `Notificações, ${unread} não lida${unread === 1 ? "" : "s"} e ${panelAlerts.length} alerta${panelAlerts.length === 1 ? "" : "s"} do painel` : "Notificações"}
        className="relative grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] hover:border-[var(--brand)]">
        <Bell size={17} aria-hidden />
        {badge > 0 && (
          <span className="num absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-[var(--expense)] px-1 text-[11px] font-black text-[var(--on-expense)]">
            {badge > 99 ? "99+" : badge}
          </span>
        )}
      </button>
      {open && pos && createPortal(
        <div ref={panelRef} id={panelId} role="dialog" aria-label="Notificações"
          className="dropdown-pop fixed z-[70] flex flex-col overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl shadow-black/25"
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}>
          <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3 sm:px-5">
            <h2 className="min-w-0 flex-1 truncate text-base font-black tracking-tight">Notificações</h2>
            <button type="button" aria-label="Fechar notificações" onClick={close}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--surface-alt)] sm:h-10 sm:w-10">
              <X size={17} />
            </button>
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-5">
          <div className="mb-3 flex flex-wrap gap-2">
            <button type="button" className={X_GHOST}
              disabled={readAll.isPending || unread === 0}
              onClick={() => readAll.mutate()}>
              <Check size={14} aria-hidden /> Marcar todas como lidas
            </button>
            {confirmClear ? (
              <>
                <button type="button" disabled={clearAll.isPending}
                  onClick={() => clearAll.mutate()}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--expense)] px-3.5 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
                  <Trash2 size={14} aria-hidden /> Confirmar limpeza
                </button>
                <button type="button" className={X_GHOST}
                  onClick={() => setConfirmClear(false)}>Cancelar</button>
              </>
            ) : (
              <button type="button" className={`${X_GHOST} text-[var(--expense)]`}
                disabled={notifications.length === 0}
                onClick={() => setConfirmClear(true)}>
                <Trash2 size={14} aria-hidden /> Limpar notificações
              </button>
            )}
          </div>
          {error && <p role="alert" className="mb-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
          {list.isPending && <p className="py-6 text-center text-sm text-[var(--dim)]">Carregando notificações…</p>}
          {list.error && (
            <ErrorCard title="Não foi possível carregar as notificações."
              onRetry={() => list.refetch()} />
          )}
          {panelAlerts.length > 0 && (
            <section aria-label="Alertas do painel" className="mb-3">
              <h3 className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
                Alertas do painel
              </h3>
              <ul className="space-y-2">
                {panelAlerts.map((a) => (
                  <li key={a.id}
                    className={`flex flex-wrap items-start gap-2 rounded-2xl border bg-[var(--surface)] px-3 py-3 sm:px-4 ${a.severity === "danger" ? "border-[var(--expense)]" : a.severity === "warn" ? "border-[var(--amber)]" : "border-[var(--border)]"}`}>
                    <Bell size={15} aria-hidden
                      className={`mt-0.5 shrink-0 ${a.severity === "danger" ? "text-[var(--expense)]" : a.severity === "warn" ? "text-[var(--warn)]" : "text-[var(--dim)]"}`} />
                    <p className="min-w-[9rem] flex-1 text-sm">
                      <span className="font-extrabold">{a.title}</span>
                      <span className="block text-xs font-semibold text-[var(--dim)]">
                        {a.detail}
                        {a.amountCents !== undefined && (
                          <> <span className="num font-extrabold">{fmt(a.amountCents)}</span></>
                        )}
                      </span>
                    </p>
                    {a.action && (
                      <button type="button"
                        onClick={() => { close(); onOpenAlert(a.kind); }}
                        className="min-h-11 shrink-0 cursor-pointer rounded-full bg-[var(--surface-alt)] px-3.5 py-2 text-xs font-extrabold hover:border hover:border-[var(--brand)] focus-visible:outline-2 focus-visible:outline-[var(--brand)] sm:min-h-10">
                        {a.action}
                      </button>
                    )}
                    <button type="button" onClick={() => onDismissAlert(a.id)}
                      aria-label={`Dispensar alerta: ${a.title}`}
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-[var(--surface-alt)] sm:h-9 sm:w-9">
                      <X size={15} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {list.data && notifications.length === 0 && panelAlerts.length === 0 && (
            <p className="py-6 text-center text-sm font-semibold text-[var(--dim)]">
              Nenhuma notificação por aqui. Alertas do painel, respostas do suporte e avisos aparecem aqui.
            </p>
          )}
          {notifications.length > 0 && panelAlerts.length > 0 && (
            <h3 className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
              Notificações
            </h3>
          )}
          <ul className="space-y-2">
            {notifications.map((n) => (
              <li key={n.id}
                className={`flex items-start gap-2 rounded-2xl border px-3 py-3 sm:px-4 ${n.read ? "border-[var(--border)]" : "border-[var(--brand)] bg-[var(--brand-soft)]"}`}>
                <button type="button" onClick={() => openNotification(n)}
                  className="min-w-0 flex-1 text-left"
                  aria-label={`${n.read ? "" : "Não lida: "}${n.title}`}>
                  <span className="flex flex-wrap items-center gap-2 text-sm font-black">
                    {!n.read && <span className="h-2 w-2 shrink-0 rounded-full bg-[#e8a317]" aria-hidden />}
                    <span className="break-words">{n.title}</span>
                  </span>
                  <span className="mt-0.5 block break-words text-sm font-semibold text-[var(--dim)]">{n.message}</span>
                  <span className="mt-1 block text-[11px] font-semibold text-[var(--dim)]">
                    {dateTimeLabel(n.createdAt)}
                    {n.linkId && /ticket|news|aviso|split|duo/i.test(n.linkKind ?? n.type ?? "")
                      ? " · toque para abrir" : ""}
                  </span>
                </button>
                <button type="button" aria-label={`Excluir notificação ${n.title}`}
                  disabled={removeOne.isPending}
                  onClick={() => removeOne.mutate(n.id)}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:text-[var(--expense)] disabled:opacity-60 sm:h-9 sm:w-9">
                  <Trash2 size={15} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          </div>
        </div>, document.body)}
    </>
  );
}

/* Faixa/carrossel de banners ativos no painel: registra view ao exibir
   cada banner (uma vez por abertura) e click ao tocar; link só abre
   se for http/https seguro, em nova aba. */
function BannersStrip() {
  const { token } = useAuth();
  const [index, setIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [paused, setPaused] = useState(false);
  const seenRef = useRef<Set<number>>(new Set());
  const query = useQuery({
    queryKey: ["banners"],
    queryFn: () => apiX.bannersList({ token }),
    staleTime: 60_000,
  });
  const banners = useMemo(
    () => (query.data?.banners ?? [])
      .filter((b) => b.active !== false)
      .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
    [query.data],
  );
  const safeIndex = banners.length ? Math.min(index, banners.length - 1) : 0;
  const current = banners[safeIndex];
  useEffect(() => {
    if (!current || dismissed || seenRef.current.has(current.id)) return;
    seenRef.current.add(current.id);
    void apiX.bannerTrack({ token, id: current.id, kind: "view" }).catch(() => undefined);
  }, [current, dismissed, token]);
  useEffect(() => {
    // Pausa com mouse sobre ou foco dentro (leitura/teclado) e
    // respeita quem prefere menos movimento.
    if (banners.length < 2 || dismissed || paused) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = window.setInterval(
      () => setIndex((i) => (i + 1) % banners.length), 7000);
    return () => window.clearInterval(t);
  }, [banners.length, dismissed, paused]);
  if (dismissed || !current) return null;
  const href = safeHttpUrl(current.linkUrl);
  const image = safeImageUrl(current.imageUrl);
  const trackClick = () => {
    void apiX.bannerTrack({ token, id: current.id, kind: "click" }).catch(() => undefined);
  };
  const content = (
    <>
      {image && (
        <SafeImage src={image} alt=""
          className="absolute inset-0 h-full w-full object-cover object-right-bottom" />
      )}
      {image ? (
        <span className="absolute inset-0 bg-gradient-to-r from-[#0e2a47]/95 via-[#0e2a47]/60 via-40% to-transparent to-75%" aria-hidden />
      ) : (
        <span className="absolute inset-0 bg-[#0e2a47]" aria-hidden />
      )}
      <span className={`relative block min-w-0 max-w-[85%] px-4 py-4 pr-12 text-white sm:max-w-[62%] sm:px-5 ${banners.length > 1 ? "max-sm:pb-16" : ""}`}>
        <span className="block break-words text-base font-black tracking-tight sm:text-lg">
          {current.title}
        </span>
        {current.description && (
          <span className="mt-0.5 block break-words text-sm font-semibold text-white/85">
            {current.description}
          </span>
        )}
        {href && (
          <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#e8a317] px-3 py-1 text-[11px] font-black text-[#231600]">
            Saiba mais <ExternalLink size={11} aria-hidden />
          </span>
        )}
      </span>
    </>
  );
  return (
    <section aria-label="Destaques" className="relative mb-4 overflow-hidden rounded-3xl shadow-sm"
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setPaused(false); }}>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" onClick={trackClick}
          className="relative block min-h-24">{content}</a>
      ) : (
        <div className="relative min-h-24">{content}</div>
      )}
      <button type="button" aria-label="Fechar destaques" onClick={() => setDismissed(true)}
        className="absolute right-2 top-2 grid h-11 min-h-11 w-11 place-items-center rounded-full bg-black/35 text-white">
        <X size={16} aria-hidden />
      </button>
      {banners.length > 1 && (
        <div className="absolute bottom-2.5 right-3 flex items-center gap-1.5">
          <button type="button" aria-label="Banner anterior"
            onClick={() => setIndex((safeIndex - 1 + banners.length) % banners.length)}
            className="grid h-11 min-h-11 w-11 place-items-center rounded-full bg-black/35 text-white">
            <ChevronLeft size={16} aria-hidden />
          </button>
          {banners.map((b, i) => (
            <button key={b.id} type="button" aria-label={`Ir para o banner ${i + 1}`}
              aria-pressed={i === safeIndex} onClick={() => setIndex(i)}
              className="grid h-11 min-h-11 w-8 place-items-center rounded-full">
              <span aria-hidden className={`block h-2 rounded-full transition-all ${i === safeIndex ? "w-5 bg-[#e8a317]" : "w-2 bg-white/60"}`} />
            </button>
          ))}
          <button type="button" aria-label="Próximo banner"
            onClick={() => setIndex((safeIndex + 1) % banners.length)}
            className="grid h-11 min-h-11 w-11 place-items-center rounded-full bg-black/35 text-white">
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
}

/* Avisos (news) em Mais ações: lista com destaque/categoria e leitura
   completa (newsRead registra a visualização no servidor). */
function NewsModal({ initialId, onClose }: {
  initialId: number | null; onClose: () => void;
}) {
  const { token } = useAuth();
  const [selected, setSelected] = useState<number | null>(initialId);
  const list = useQuery({
    queryKey: ["news"],
    queryFn: () => apiX.newsList({ token }),
  });
  const reading = useQuery({
    queryKey: ["news-read", selected],
    queryFn: () => apiX.newsRead({ token, id: selected as number }),
    enabled: selected !== null,
  });
  const readItem: NewsOut | undefined = reading.data?.item
    ?? (Array.isArray(reading.data?.news)
      ? reading.data.news.find((n) => n.id === selected) ?? reading.data.news[0]
      : reading.data?.news)
    ?? list.data?.news.find((n) => n.id === selected);
  const items = [...(list.data?.news ?? [])]
    .sort((a, b) => Number(b.featured) - Number(a.featured)
      || b.createdAt.localeCompare(a.createdAt));
  return (
    <Modal title={selected ? "Aviso" : "Avisos"} onClose={onClose} wide>
      {selected !== null ? (
        <div>
          <button type="button" onClick={() => setSelected(null)}
            className="mb-3 inline-flex items-center gap-1 text-sm font-extrabold text-[var(--brand)]">
            <ChevronLeft size={15} aria-hidden /> Voltar aos avisos
          </button>
          {reading.isPending && !readItem && (
            <p className="py-6 text-center text-sm text-[var(--dim)]">Abrindo aviso…</p>
          )}
          {reading.error && !readItem && (
            <ErrorCard title="Não foi possível abrir este aviso."
              onRetry={() => reading.refetch()} />
          )}
          {readItem && (
            <article>
              <SafeImage src={readItem.imageUrl} alt=""
                className="mb-4 max-h-64 w-full rounded-3xl object-cover object-center" />
              <p className="flex flex-wrap items-center gap-1.5">
                {readItem.featured && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--warn)]">
                    <Star size={11} aria-hidden /> destaque
                  </span>
                )}
                {readItem.category && (
                  <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
                    {readItem.category}
                  </span>
                )}
                <span className="text-[11px] font-semibold text-[var(--dim)]">
                  {dateOnlyLabel(readItem.createdAt)} · {readItem.views} visualizaç{readItem.views === 1 ? "ão" : "ões"}
                </span>
              </p>
              <h3 className="mt-2 break-words text-xl font-black tracking-tight">{readItem.title}</h3>
              {readItem.summary && (
                <p className="mt-1 break-words text-sm font-bold text-[var(--dim)]">{readItem.summary}</p>
              )}
              <RichBody html={readItem.body || readItem.summary}
                className="mt-3 text-sm font-semibold" />
            </article>
          )}
        </div>
      ) : (
        <div>
          {list.isPending && <p className="py-6 text-center text-sm text-[var(--dim)]">Carregando avisos…</p>}
          {list.error && (
            <ErrorCard title="Não foi possível carregar os avisos."
              onRetry={() => list.refetch()} />
          )}
          {list.data && items.length === 0 && (
            <p className="py-6 text-center text-sm font-semibold text-[var(--dim)]">
              Nenhum aviso publicado ainda.
            </p>
          )}
          <ul className="space-y-2">
            {items.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => setSelected(n.id)}
                  className="flex w-full items-start gap-3 rounded-2xl border border-[var(--border)] px-4 py-3 text-left hover:border-[var(--brand)]">
                  <SafeImage src={n.imageUrl} alt=""
                    className="h-14 w-14 shrink-0 rounded-2xl object-cover object-center"
                    fallback={(
                      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[var(--brand-soft)] text-[var(--brand)]">
                        <Newspaper size={22} aria-hidden />
                      </span>
                    )} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm font-black">
                      <span className="break-words">{n.title}</span>
                      {n.featured && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--warn)]">
                          <Star size={11} aria-hidden /> destaque
                        </span>
                      )}
                    </span>
                    {n.summary && (
                      <span className="mt-0.5 block break-words text-sm font-semibold text-[var(--dim)]">{n.summary}</span>
                    )}
                    <span className="mt-1 block text-[11px] font-semibold text-[var(--dim)]">
                      {n.category ? `${n.category} · ` : ""}{dateOnlyLabel(n.createdAt)}
                    </span>
                  </span>
                  <ChevronRight size={16} className="mt-1 shrink-0 text-[var(--dim)]" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}

/* Conquistas (progresso) e metas pessoais (CRUD) em Mais ações. */
function AchievementsGoalsModal({ onClose, showNotice }: {
  onClose: () => void; showNotice: (m: string) => void;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<GoalOut | null>(null);
  const [title, setTitle] = useState("");
  const [target, setTarget] = useState("");
  const [current, setCurrent] = useState("");
  const [deadline, setDeadline] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const achievements = useQuery({
    queryKey: ["achievements"],
    queryFn: () => apiX.achievementsList({ token }),
  });
  const goals = useQuery({
    queryKey: ["goals"],
    queryFn: () => apiX.goalsList({ token }),
  });
  const resetForm = () => {
    setEditing(null); setTitle(""); setTarget(""); setCurrent(""); setDeadline("");
  };
  const save = useMutation({
    mutationFn: () => {
      const targetCents = parseAmountToCents(target);
      if (!title.trim()) throw new Error("Dê um nome para a meta.");
      if (!targetCents) throw new Error("Informe o valor alvo da meta (ex.: 1.000,00).");
      const currentCents = current.trim() ? parseAmountToCents(current) ?? 0 : 0;
      return apiX.goalSave({
        token, id: editing?.id, title: title.trim(), targetCents,
        currentCents, deadline: deadline || null,
      });
    },
    onSuccess: () => {
      setError(""); resetForm();
      queryClient.invalidateQueries({ queryKey: ["goals"] });
      queryClient.invalidateQueries({ queryKey: ["achievements"] });
      showNotice(editing ? "Meta atualizada." : "Meta criada. Bora guardar!");
    },
    onError: (e) => setError(errText(e, "Não foi possível salvar a meta.")),
  });
  const remove = useMutation({
    mutationFn: (id: number) => apiX.goalDelete({ token, id }),
    onSuccess: () => {
      setError(""); setConfirmDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ["goals"] });
      showNotice("Meta excluída.");
    },
    onError: (e) => setError(errText(e, "Não foi possível excluir a meta.")),
  });
  const startEdit = (g: GoalOut) => {
    setEditing(g); setTitle(g.title);
    setTarget(centsToInput(g.targetCents));
    setCurrent(g.currentCents ? centsToInput(g.currentCents) : "");
    setDeadline(g.deadline ? g.deadline.slice(0, 10) : "");
  };
  const unlockedCount = (achievements.data?.achievements ?? [])
    .filter((a) => a.unlocked).length;
  return (
    <Modal title="Conquistas e metas" onClose={onClose} wide>
      <div className="space-y-6">
        <section aria-label="Conquistas">
          <h3 className="flex items-center gap-2 text-base font-black tracking-tight">
            <Trophy size={17} className="text-[var(--brand)]" aria-hidden /> Conquistas
            {achievements.data && (
              <span className="num text-xs font-bold text-[var(--dim)]">
                {unlockedCount} de {achievements.data.achievements.length} desbloqueadas
              </span>
            )}
          </h3>
          {achievements.isPending && <p className="py-4 text-sm text-[var(--dim)]">Carregando conquistas…</p>}
          {achievements.error && (
            <ErrorCard title="Não foi possível carregar as conquistas."
              onRetry={() => achievements.refetch()} />
          )}
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {(achievements.data?.achievements ?? []).map((a) => (
              <li key={a.key}
                className={`rounded-2xl border p-3.5 ${a.unlocked ? "border-[var(--brand)] bg-[var(--brand-soft)]" : "border-[var(--border)]"}`}>
                <p className="flex items-center gap-2 text-sm font-black">
                  <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${a.unlocked ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface-alt)] text-[var(--dim)]"}`}>
                    {a.unlocked ? <Trophy size={15} aria-hidden /> : <Lock size={14} aria-hidden />}
                  </span>
                  <span className="min-w-0 break-words">{a.title}</span>
                  {a.unlocked && (
                    <span className="ml-auto shrink-0 rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
                      desbloqueada
                    </span>
                  )}
                </p>
                <p className="mt-1.5 break-words text-xs font-semibold text-[var(--dim)]">{a.description}</p>
                <div className="mt-2.5">
                  <ProgressBar value={a.progress} target={a.target}
                    label={`Progresso de ${a.title}`} />
                  <p className="num mt-1 text-[11px] font-bold text-[var(--dim)]">
                    {Math.min(a.progress, a.target)} de {a.target}
                    {a.target > 0 ? ` · ${Math.min(100, Math.round((a.progress / a.target) * 100))}%` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {achievements.data && achievements.data.achievements.length === 0 && (
            <p className="py-3 text-sm font-semibold text-[var(--dim)]">Nenhuma conquista cadastrada ainda.</p>
          )}
        </section>

        <section aria-label="Metas">
          <h3 className="flex items-center gap-2 text-base font-black tracking-tight">
            <Target size={17} className="text-[var(--brand)]" aria-hidden /> Minhas metas
          </h3>
          {goals.isPending && <p className="py-4 text-sm text-[var(--dim)]">Carregando metas…</p>}
          {goals.error && (
            <ErrorCard title="Não foi possível carregar as metas."
              onRetry={() => goals.refetch()} />
          )}
          <ul className="mt-3 space-y-2">
            {(goals.data?.goals ?? []).map((g) => {
              const pct = g.targetCents > 0
                ? Math.min(100, Math.round((g.currentCents / g.targetCents) * 100)) : 0;
              const doneGoal = g.currentCents >= g.targetCents && g.targetCents > 0;
              const milestone = goalMilestones([{
                id: g.id, kind: "meta", title: g.title,
                targetCents: g.targetCents, currentCents: g.currentCents,
                deadline: g.deadline, createdAt: g.createdAt ?? null,
              }], todayStr())[0];
              return (
                <li key={g.id} className="rounded-2xl border border-[var(--border)] p-3.5">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                    <span className="min-w-0 break-words">{g.title}</span>
                    {doneGoal && (
                      <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
                        meta atingida
                      </span>
                    )}
                    <span className="num ml-auto text-xs font-bold text-[var(--dim)]">
                      {fmt(g.currentCents)} de {fmt(g.targetCents)} · {pct}%
                    </span>
                  </p>
                  <div className="mt-2">
                    <ProgressBar value={g.currentCents} target={g.targetCents}
                      label={`Progresso da meta ${g.title}`} />
                  </div>
                  {milestone && (
                    <>
                      <ol className="mt-2 grid grid-cols-4 gap-1 text-center text-[11px] font-extrabold">
                        {milestone.milestones.map((m) => (
                          <li key={m.pct} className={m.reached ? "text-[var(--brand)]" : "text-[var(--dim)]"}>
                            {m.reached ? "✓ " : ""}{m.pct}%
                            <span className="num block font-semibold">{fmt(m.amountCents)}</span>
                          </li>
                        ))}
                      </ol>
                      {milestone.celebration && (
                        <p className="mt-2 rounded-xl bg-[var(--brand-soft)] px-3 py-2 text-sm font-extrabold text-[var(--brand)]">
                          {milestone.celebration}
                        </p>
                      )}
                    </>
                  )}
                  <p className="mt-1.5 text-[11px] font-semibold text-[var(--dim)]">
                    {doneGoal
                      ? "Você chegou lá. Parabéns!"
                      : `Faltam ${fmt(Math.max(0, g.targetCents - g.currentCents))}`}
                    {milestone?.nextMilestone && !doneGoal
                      ? ` · próximo marco em ${fmt(milestone.nextMilestone.missingCents)}`
                      : ""}
                    {milestone && !doneGoal
                      ? ` · guarde cerca de ${fmt(milestone.requiredMonthlyCents)}/mês`
                      : ""}
                    {g.deadline ? ` · prazo ${dateOnlyLabel(g.deadline)}` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={X_GHOST} onClick={() => startEdit(g)}>
                      <Pencil size={13} aria-hidden /> Editar
                    </button>
                    {confirmDeleteId === g.id ? (
                      <>
                        <button type="button" disabled={remove.isPending}
                          onClick={() => remove.mutate(g.id)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--expense)] px-3.5 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
                          <Trash2 size={13} aria-hidden /> Confirmar exclusão
                        </button>
                        <button type="button" className={X_GHOST}
                          onClick={() => setConfirmDeleteId(null)}>Cancelar</button>
                      </>
                    ) : (
                      <button type="button" className={`${X_GHOST} text-[var(--expense)]`}
                        onClick={() => setConfirmDeleteId(g.id)}>
                        <Trash2 size={13} aria-hidden /> Excluir
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {goals.data && goals.data.goals.length === 0 && (
            <p className="py-3 text-sm font-semibold text-[var(--dim)]">
              Nenhuma meta ainda. Crie a primeira abaixo — ex.: reserva de emergência.
            </p>
          )}
          <form className="mt-4 rounded-2xl bg-[var(--surface-alt)] p-4"
            onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <p className="text-sm font-black">{editing ? `Editar meta: ${editing.title}` : "Nova meta"}</p>
            <div className="mt-3 grid grid-cols-2 gap-3 [&>*]:min-w-0">
              <label className={`${X_LABEL} col-span-2`}>Nome da meta
                <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex.: Reserva de emergência" className={X_INPUT} />
              </label>
              <label className={X_LABEL}>Valor alvo (R$)
                <input value={target} inputMode="decimal" onChange={(e) => setTarget(e.target.value)}
                  placeholder="5.000,00" className={`${X_INPUT} num`} />
              </label>
              <label className={X_LABEL}>Já guardado (R$)
                <input value={current} inputMode="decimal" onChange={(e) => setCurrent(e.target.value)}
                  placeholder="0,00" className={`${X_INPUT} num`} />
              </label>
              <label className={`${X_LABEL} col-span-2 sm:col-span-1`}>Prazo (opcional)
                <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)}
                  className={X_INPUT} />
              </label>
            </div>
            {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="submit" disabled={save.isPending} className={X_PRIMARY}>
                {save.isPending ? "Salvando…" : editing ? "Salvar meta" : "Criar meta"}
              </button>
              {editing && (
                <button type="button" className={X_GHOST} onClick={resetForm}>Cancelar edição</button>
              )}
            </div>
          </form>
        </section>
      </div>
    </Modal>
  );
}

const REPORT_REASONS = [
  { value: "spam", label: "Spam ou propaganda" },
  { value: "ofensa", label: "Ofensa ou assédio" },
  { value: "golpe", label: "Golpe ou fraude" },
  { value: "falso", label: "Perfil falso / se passa por outra pessoa" },
  { value: "outro", label: "Outro motivo" },
];
const reportStatusLabel = (status: string) =>
  ({ pendente: "pendente", aberta: "pendente", aberto: "pendente", em_analise: "em análise",
     em_atendimento: "em análise", resolvida: "resolvida", resolvido: "resolvida",
     rejeitada: "rejeitada", arquivada: "arquivada", fechada: "fechada" } as Record<string, string>)[status]
  ?? status.replace(/_/g, " ");
const reportTargetLabel = (r: ReportOut) => {
  const u = r.reportedUsername ?? r.targetUsername ?? r.username;
  return u ? `@${u}` : r.reportedName ?? "perfil denunciado";
};

/* Denunciar um perfil (dentro da página do membro). */
function ReportProfileForm({ username, showNotice }: {
  username: string; showNotice: (m: string) => void;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(REPORT_REASONS[0].value);
  const [detail, setDetail] = useState("");
  const [error, setError] = useState("");
  const send = useMutation({
    mutationFn: () => apiX.reportCreate({
      token, username, reason, detail: detail.trim(),
    }),
    onSuccess: () => {
      setError(""); setOpen(false); setDetail("");
      queryClient.invalidateQueries({ queryKey: ["my-reports"] });
      showNotice("Denúncia enviada. A administração vai analisar.");
    },
    onError: (e) => setError(errText(e, "Não foi possível enviar a denúncia.")),
  });
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold text-[var(--dim)] hover:border-[var(--expense)] hover:text-[var(--expense)]">
        <Flag size={13} aria-hidden /> Denunciar perfil
      </button>
    );
  }
  return (
    <form className="rounded-2xl border border-[var(--border)] p-4"
      onSubmit={(e) => { e.preventDefault(); send.mutate(); }}>
      <p className="flex items-center gap-2 text-sm font-black">
        <Flag size={15} className="text-[var(--expense)]" aria-hidden />
        Denunciar @{username}
      </p>
      <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
        A denúncia vai para a administração. A pessoa denunciada não vê quem denunciou.
      </p>
      <div className="mt-3 grid gap-3">
        <label className={X_LABEL}>Motivo
          <Dropdown ariaLabel="Motivo da denúncia" value={reason}
            onChange={setReason} className={X_INPUT}
            options={REPORT_REASONS} />
        </label>
        <label className={X_LABEL}>Detalhes (opcional)
          <textarea value={detail} rows={3} maxLength={1000}
            onChange={(e) => setDetail(e.target.value)}
            placeholder="Conte o que aconteceu…"
            className={`${X_INPUT} normal-case tracking-normal`} />
        </label>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" disabled={send.isPending}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--expense)] px-4 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
          <Send size={13} aria-hidden /> {send.isPending ? "Enviando…" : "Enviar denúncia"}
        </button>
        <button type="button" className={X_GHOST}
          onClick={() => { setOpen(false); setError(""); }}>Cancelar</button>
      </div>
    </form>
  );
}

/* Minhas denúncias e o andamento de cada uma. */
function MyReportsList() {
  const { token } = useAuth();
  const query = useQuery({
    queryKey: ["my-reports"],
    queryFn: () => apiX.myReports({ token }),
  });
  const reports = query.data?.reports ?? [];
  if (query.isPending || (query.data && reports.length === 0)) return null;
  return (
    <section aria-label="Minhas denúncias">
      <h3 className="flex items-center gap-2 text-sm font-black">
        <Flag size={15} className="text-[var(--brand)]" aria-hidden /> Minhas denúncias
      </h3>
      {query.error && (
        <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
          Não foi possível carregar suas denúncias agora.
        </p>
      )}
      <ul className="mt-2 space-y-2">
        {reports.map((r) => (
          <li key={r.id} className="rounded-2xl border border-[var(--border)] px-4 py-3">
            <p className="flex flex-wrap items-center gap-2 text-sm font-black">
              <span className="break-words">{reportTargetLabel(r)}</span>
              <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
                {reportStatusLabel(r.status)}
              </span>
            </p>
            <p className="mt-0.5 break-words text-xs font-semibold text-[var(--dim)]">
              {REPORT_REASONS.find((x) => x.value === r.reason)?.label ?? r.reason}
              {r.createdAt ? ` · ${dateOnlyLabel(r.createdAt)}` : ""}
              {r.resolution ? ` · resolução: ${r.resolution}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* Preferências de notificação (Configurações da conta). */
function NotificationPreferencesSection({ showNotice }: { showNotice: (m: string) => void }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ["preferences"],
    queryFn: () => apiX.preferencesGet({ token }),
  });
  const prefs = query.data?.preferences;
  const save = useMutation({
    mutationFn: (next: NotificationPreferences) =>
      apiX.preferencesSave({ token, ...next }),
    onSuccess: () => {
      setError("");
      queryClient.invalidateQueries({ queryKey: ["preferences"] });
      showNotice("Preferências de notificação salvas.");
    },
    onError: (e) => setError(errText(e, "Não foi possível salvar as preferências.")),
  });
  const toggle = (key: keyof NotificationPreferences, label: string, hint: string) => (
    <label className="flex w-full cursor-pointer items-center gap-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3">
      <input type="checkbox" checked={Boolean(prefs?.[key])}
        disabled={!prefs || save.isPending}
        onChange={(e) => prefs && save.mutate({ ...prefs, [key]: e.target.checked })}
        aria-label={label} className="h-5 w-5 shrink-0 accent-[#D97706]" />
      <span className="min-w-0 flex-1 text-sm font-black">
        {label}
        <span className="block text-xs font-semibold text-[var(--dim)]">{hint}</span>
      </span>
    </label>
  );
  return (
    <section aria-label="Preferências de notificação" className="card min-w-0 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-lg font-black tracking-tight">
        <Bell size={18} className="text-[var(--brand)]" aria-hidden /> Notificações
      </h2>
      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
        Escolha o que aparece no sino de notificações. Os alertas
        proativos do painel (gasto fora do padrão, saldo projetado…)
        também aparecem no sino; dispensar um alerta vale nos dois
        lugares.
      </p>
      {query.isPending && <p className="py-3 text-sm text-[var(--dim)]">Carregando preferências…</p>}
      {query.error && (
        <ErrorCard title="Não foi possível carregar as preferências."
          onRetry={() => query.refetch()} />
      )}
      {prefs && (
        <div className="mt-3 space-y-2">
          {toggle("notifyTickets", "Respostas de tickets", "Quando o suporte responder ou fechar seu chamado.")}
          {toggle("notifyNews", "Novos avisos", "Quando um aviso for publicado.")}
          {toggle("notifyBroadcast", "Comunicados gerais", "Mensagens enviadas pela administração para todos.")}
        </div>
      )}
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
    </section>
  );
}

function PaymentRow({ p, showUser = false }: { p: SubscriptionPaymentOut; showUser?: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-2 py-3">
      <div className="min-w-0 flex-1">
        <p className="num text-sm font-black">
          {fmt(p.amountCents)}
          <span className="ml-2 text-xs font-bold text-[var(--dim)]">
            {p.method}{p.months ? ` · ${p.months} ${p.months === 1 ? "mês" : "meses"}` : ""}
            {p.planName ? ` · plano ${p.planName}` : ""}
          </span>
        </p>
        <p className="mt-0.5 break-words text-xs font-semibold leading-relaxed text-[var(--dim)]">
          {showUser && (p.userName || p.username || p.userEmail)
            ? `${p.userName ?? ""}${p.username ? ` (@${p.username})` : ""}${p.userEmail ? ` · ${p.userEmail}` : ""} · `
            : ""}
          {dateTimeLabel(p.createdAt)}
          {p.note ? ` · ${p.note}` : ""}
        </p>
      </div>
    </li>
  );
}

/* Histórico de pagamentos da assinatura (Configurações da conta). */
function MyPaymentsSection() {
  const { token } = useAuth();
  const query = useQuery({
    queryKey: ["my-payments"],
    queryFn: () => apiX.subscriptionPaymentsMine({ token }),
  });
  const payments = query.data?.payments ?? [];
  return (
    <section aria-label="Pagamentos da assinatura" className="card min-w-0 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-lg font-black tracking-tight">
        <Receipt size={18} className="text-[var(--brand)]" aria-hidden /> Pagamentos da assinatura
      </h2>
      {query.isPending && <p className="py-3 text-sm text-[var(--dim)]">Carregando pagamentos…</p>}
      {query.error && (
        <ErrorCard title="Não foi possível carregar os pagamentos."
          onRetry={() => query.refetch()} />
      )}
      {query.data && payments.length === 0 && (
        <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
          Nenhum pagamento registrado ainda. Quando a administração registrar um pagamento seu, ele aparece aqui.
        </p>
      )}
      {payments.length > 0 && (
        <ul className="mt-1 divide-y divide-[var(--border)]">
          {payments.map((p) => <PaymentRow key={p.id} p={p} />)}
        </ul>
      )}
    </section>
  );
}

/* Excluir a própria conta: senha + confirmação explícita. */
function DeleteAccountSection() {
  const { token, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const remove = useMutation({
    mutationFn: () => apiX.deleteMyAccount({ token, password }),
    onSuccess: () => logout(),
    onError: (e) => setError(errText(e, "Não foi possível excluir a conta. Confira a senha.")),
  });
  return (
    <section aria-label="Excluir conta" className="card min-w-0 border-[var(--expense)]/40 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-lg font-black tracking-tight text-[var(--expense)]">
        <Trash2 size={18} aria-hidden /> Excluir minha conta
      </h2>
      <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
        Apaga sua conta e todos os seus dados (lançamentos, caixinhas, tickets e perfil).
        Isso não tem volta.
      </p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)}
          className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--expense)] px-4 py-2 text-xs font-black text-[var(--expense)]">
          <Trash2 size={14} aria-hidden /> Quero excluir minha conta
        </button>
      ) : (
        <form className="mt-3 space-y-3"
          onSubmit={(e) => { e.preventDefault(); if (confirmed && password) remove.mutate(); }}>
          <label className={X_LABEL}>Sua senha atual
            <input type="password" value={password} autoComplete="current-password"
              onChange={(e) => setPassword(e.target.value)} className={X_INPUT} />
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm font-bold">
            <input type="checkbox" checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              aria-label="Confirmo que quero excluir minha conta e todos os dados"
              className="mt-0.5 h-5 w-5 shrink-0 accent-[#B91C1C]" />
            <span>Entendo que minha conta e todos os meus dados serão apagados para sempre.</span>
          </label>
          {error && <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={remove.isPending || !confirmed || !password}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--expense)] px-4 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
              <Trash2 size={14} aria-hidden />
              {remove.isPending ? "Excluindo…" : "Excluir minha conta para sempre"}
            </button>
            <button type="button" className={X_GHOST}
              onClick={() => { setOpen(false); setPassword(""); setConfirmed(false); setError(""); }}>
              Cancelar
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

/* ---------------- Admin: broadcast, avisos, banners, denúncias,
   pagamentos e gestão completa de usuários ---------------- */

function AdminBroadcastSection({ showNotice }: { showNotice: (m: string) => void }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const send = useMutation({
    mutationFn: () => apiX.adminBroadcast({
      token, title: title.trim(), message: message.trim(),
    }),
    onSuccess: (r) => {
      setError(""); setTitle(""); setMessage(""); setConfirming(false);
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
      showNotice(r.sent !== undefined
        ? `Comunicado enviado para ${r.sent} conta${r.sent === 1 ? "" : "s"}.`
        : "Comunicado enviado para todos.");
    },
    onError: (e) => setError(errText(e, "Não foi possível enviar o comunicado.")),
  });
  return (
    <section aria-label="Comunicado para todos" className="card min-w-0 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-lg font-black tracking-tight">
        <Megaphone size={18} className="text-[var(--brand)]" aria-hidden /> Comunicado para todos
      </h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Envia uma notificação para todas as contas (respeita quem desligou
        “comunicados gerais” nas preferências).
      </p>
      <form className="mt-3 grid gap-3"
        onSubmit={(e) => { e.preventDefault(); if (confirming) send.mutate(); }}>
        <label className={X_LABEL}>Título
          <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)}
            placeholder="Ex.: Novidade no painel" className={X_INPUT} />
        </label>
        <label className={X_LABEL}>Mensagem
          <textarea value={message} rows={3} maxLength={1000}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Escreva o comunicado…"
            className={`${X_INPUT} normal-case tracking-normal`} />
        </label>
        {error && <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {confirming ? (
            <>
              <button type="submit" disabled={send.isPending} className={X_PRIMARY}>
                <Send size={14} aria-hidden />
                {send.isPending ? "Enviando…" : "Confirmar envio para todos"}
              </button>
              <button type="button" className={X_GHOST}
                onClick={() => setConfirming(false)}>Cancelar</button>
            </>
          ) : (
            <button type="button" className={X_PRIMARY}
              disabled={!title.trim() || !message.trim()}
              onClick={() => setConfirming(true)}>
              <Megaphone size={14} aria-hidden /> Enviar notificação a todos
            </button>
          )}
        </div>
      </form>
    </section>
  );
}


/* Criação unificada de conteúdo: um botão "Novo" com dropdown próprio
   (portal no body, mesmo padrão visual dos demais dropdowns) para
   escolher entre novo aviso e novo banner. */
function NewContentDropdown({ onChoose }: { onChoose: (kind: "aviso" | "banner") => void }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const close = () => setOpen(false);
  const toggle = () => {
    if (open) { close(); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const base = dropdownPosition(rect, window.innerWidth, window.innerHeight);
    // Alinha a lista à direita do botão (ele fica no canto da seção).
    const width = Math.max(base.width, 220);
    setPos({ ...base, width, left: Math.min(Math.max(8, rect.right - width), Math.max(8, window.innerWidth - width - 8)) });
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node) && !listRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
    const onScroll = (e: Event) => { if (!listRef.current?.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);
  const options: { kind: "aviso" | "banner"; label: string; hint: string; Icon: typeof Newspaper }[] = [
    { kind: "aviso", label: "Novo aviso", hint: "Texto em Mais ações → Avisos", Icon: Newspaper },
    { kind: "banner", label: "Novo banner", hint: "Faixa no topo do painel", Icon: ImageIcon },
  ];
  return (
    <div ref={rootRef} className="relative shrink-0">
      <button ref={buttonRef} type="button" aria-haspopup="menu" aria-expanded={open}
        aria-controls={listId} onClick={toggle} className={X_PRIMARY}>
        <Plus size={14} aria-hidden /> Novo
        <ChevronDown size={14} aria-hidden
          className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && pos && createPortal(
        <div ref={listRef} id={listId} role="menu" aria-label="Criar novo conteúdo"
          className="dropdown-pop fixed z-[70] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl shadow-black/25"
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}>
          {options.map(({ kind, label, hint, Icon }) => (
            <button key={kind} type="button" role="menuitem"
              onClick={() => { close(); onChoose(kind); }}
              className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[var(--brand-soft)]">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--amber-soft)] text-[var(--amber)]">
                <Icon size={16} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-extrabold text-[var(--text)]">{label}</span>
                <span className="block text-xs font-semibold text-[var(--dim)]">{hint}</span>
              </span>
            </button>
          ))}
        </div>, document.body)}
    </div>
  );
}

/* Menu de ações de cada aviso/banner (dropdown próprio, portal no
   body como os demais): Editar, Suspender/Reativar e Excluir.
   Suspenso = inativo sem excluir: some para os membros e volta
   como estava ao reativar. Excluir só arma a confirmação na linha. */
function ContentItemMenu({ label, suspended, busy, onEdit, onToggleSuspended, onDelete }: {
  label: string; suspended: boolean; busy: boolean;
  onEdit: () => void; onToggleSuspended: () => void; onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const close = () => setOpen(false);
  const toggle = () => {
    if (open) { close(); return; }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const base = dropdownPosition(rect, window.innerWidth, window.innerHeight);
    // Alinha a lista à direita do botão (ele fica no canto da linha).
    const width = Math.max(base.width, 248);
    setPos({ ...base, width, left: Math.min(Math.max(8, rect.right - width), Math.max(8, window.innerWidth - width - 8)) });
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node) && !listRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
    const onScroll = (e: Event) => { if (!listRef.current?.contains(e.target as Node)) close(); };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open ]);
  const itemCls = "flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[var(--brand-soft)] disabled:cursor-wait disabled:opacity-60";
  const iconCls = "grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--amber-soft)] text-[var(--amber)]";
  return (
    <div ref={rootRef} className="relative shrink-0">
      <button ref={buttonRef} type="button" aria-haspopup="menu" aria-expanded={open}
        aria-controls={listId} aria-label={`Ações de ${label}`} onClick={toggle}
        className={X_GHOST}>
        <MoreHorizontal size={15} aria-hidden /> Ações
        <ChevronDown size={14} aria-hidden
          className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && pos && createPortal(
        <div ref={listRef} id={listId} role="menu" aria-label={`Ações de ${label}`}
          className="dropdown-pop fixed z-[70] overflow-y-auto overscroll-contain rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl shadow-black/25"
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}>
          <button type="button" role="menuitem" className={itemCls}
            onClick={() => { close(); onEdit(); }}>
            <span className={iconCls}><Pencil size={16} aria-hidden /></span>
            <span className="min-w-0">
              <span className="block text-sm font-extrabold text-[var(--text)]">Editar</span>
              <span className="block text-xs font-semibold text-[var(--dim)]">Alterar o conteúdo</span>
            </span>
          </button>
          <button type="button" role="menuitem" disabled={busy} className={itemCls}
            onClick={() => { close(); onToggleSuspended(); }}>
            <span className={iconCls}>
              {suspended ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-extrabold text-[var(--text)]">
                {busy ? "Aplicando…" : suspended ? "Reativar" : "Suspender"}
              </span>
              <span className="block text-xs font-semibold text-[var(--dim)]">
                {suspended
                  ? "Volta a aparecer para os membros"
                  : "Inativo: some para os membros, sem excluir"}
              </span>
            </span>
          </button>
          <div className="mx-2 my-1.5 border-t border-[var(--border)]" aria-hidden />
          <button type="button" role="menuitem" className={itemCls}
            onClick={() => { close(); onDelete(); }}>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--surface-alt)] text-[var(--expense)]">
              <Trash2 size={16} aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-extrabold text-[var(--expense)]">Excluir</span>
              <span className="block text-xs font-semibold text-[var(--dim)]">Apagar de vez (pede confirmação)</span>
            </span>
          </button>
        </div>, document.body)}
    </div>
  );
}

/* ---------- Biblioteca de imagens ----------
   Espaço organizado das imagens do site (banners/avisos): ficam
   guardadas no próprio Meryw (tabela media), com nome e uso, para
   escolher ao criar banner/aviso sem caçar link externo. Upload do
   aparelho com redução automática se a foto for grande. */
type MediaPurpose = "banner" | "aviso" | "geral";
type LibraryImageOut = {
  id: string; url: string; name: string; purpose: MediaPurpose;
  contentType: string; byteSize: number; addedAt: number;
  inLibrary: boolean; builtin: boolean;
  usedNews: number; usedBanners: number;
};
const MEDIA_PURPOSE_LABEL: Record<MediaPurpose, string> = {
  banner: "Banner", aviso: "Aviso", geral: "Geral",
};
const MEDIA_PURPOSE_SIZE: Record<MediaPurpose, string> = {
  banner: "1600 × 200 px (8:1)",
  aviso: "1200 × 400 px (3:1)",
  geral: "sem medida fixa — conforme o uso",
};
const MEDIA_PURPOSE_OPTIONS = [
  { value: "banner", label: "Banner — 1600 × 200 px (8:1)" },
  { value: "aviso", label: "Aviso — 1200 × 400 px (3:1)" },
  { value: "geral", label: "Geral — sem medida fixa" },
];

function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/* Lê o arquivo do aparelho e devolve base64 pronto para o servidor.
   Foto grande é reduzida no próprio aparelho (máx. 1920px, WebP/JPEG)
   para caber no limite sem o admin precisar de outro programa. */
async function fileToUploadBase64(file: File): Promise<string> {
  const LIMIT = 2_500_000;
  const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const v = String(reader.result ?? "");
      resolve(v.slice(v.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
    reader.readAsDataURL(blob);
  });
  if (file.size <= LIMIT
    && ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type)) {
    return toBase64(file);
  }
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) {
    throw new Error("Formato não aceito. Use imagem JPG, PNG, WebP ou GIF.");
  }
  const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Não foi possível preparar a imagem neste aparelho.");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const [type, quality] of [["image/webp", 0.85], ["image/jpeg", 0.85], ["image/jpeg", 0.7]] as const) {
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, type, quality));
    if (blob && blob.size <= LIMIT) return toBase64(blob);
  }
  throw new Error("Imagem grande demais mesmo reduzida. Escolha outra.");
}

function useLibraryImages() {
  const { token } = useAuth();
  return useQuery({
    queryKey: ["admin-media"],
    queryFn: () => apiX.adminMediaList({ token }),
  });
}

/* Botões junto ao campo de imagem do banner/aviso: escolher da
   biblioteca ou enviar do aparelho (já entra na biblioteca). */
function ImageLibraryButtons({ purpose, onPick, onError }: {
  purpose: MediaPurpose;
  onPick: (url: string) => void;
  onError: (msg: string) => void;
}) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const dataBase64 = await fileToUploadBase64(file);
      const name = file.name.replace(/\.[^.]+$/, "").slice(0, 120) || "Imagem";
      const r = await apiX.adminMediaUpload({ token, name, purpose, dataBase64 });
      queryClient.invalidateQueries({ queryKey: ["admin-media"] });
      onPick(r.url);
      onError("");
    } catch (e) {
      onError(errText(e, "Não foi possível enviar a imagem."));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  return (
    <div className="mt-2">
    <div className="flex flex-wrap gap-2">
      <button type="button" className={X_GHOST} onClick={() => setPickerOpen(true)}>
        <ImageIcon size={14} aria-hidden /> Escolher da biblioteca
      </button>
      <button type="button" className={X_GHOST} disabled={uploading}
        onClick={() => fileRef.current?.click()}>
        <Upload size={14} aria-hidden />
        {uploading ? "Enviando…" : "Enviar do aparelho"}
      </button>
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden" aria-label="Enviar imagem do aparelho"
        onChange={(e) => void onFile(e.target.files?.[0])} />
      {pickerOpen && (
        <ImagePickerModal purpose={purpose}
          onClose={() => setPickerOpen(false)}
          onPick={(url) => { onPick(url); setPickerOpen(false); }} />
      )}
    </div>
    <p className="mt-1.5 text-xs font-semibold text-[var(--dim)]">
      Medida ideal para {MEDIA_PURPOSE_LABEL[purpose].toLowerCase()}:{" "}
      <strong>{MEDIA_PURPOSE_SIZE[purpose]}</strong>. Outra medida também
      funciona — a imagem é cortada para preencher o espaço.
    </p>
    </div>
  );
}

function ImagePickerModal({ purpose, onClose, onPick }: {
  purpose: MediaPurpose;
  onClose: () => void;
  onPick: (url: string) => void;
}) {
  const list = useLibraryImages();
  const [filter, setFilter] = useState<"uso" | "todas">("uso");
  const [search, setSearch] = useState("");
  const images = (list.data?.images ?? []).filter((img) =>
    (filter === "todas" || img.purpose === purpose || img.purpose === "geral")
    && img.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Modal title="Escolher imagem da biblioteca" onClose={onClose} wide>
      <p className="mb-3 text-xs font-semibold text-[var(--dim)]">
        Medida ideal para {MEDIA_PURPOSE_LABEL[purpose].toLowerCase()}:{" "}
        <strong>{MEDIA_PURPOSE_SIZE[purpose]}</strong>
        {purpose === "banner" ? " · aviso: 1200 × 400 px (3:1)" : " · banner: 1600 × 200 px (8:1)"}
        {" "}· geral: sem medida fixa, conforme o uso.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex gap-1.5" role="group" aria-label="Filtrar imagens">
          {([["uso", `Para ${MEDIA_PURPOSE_LABEL[purpose].toLowerCase()}`],
             ["todas", "Todas"]] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={`min-h-11 rounded-full px-3 py-1.5 sm:min-h-9 text-xs font-extrabold transition-colors ${
                filter === value
                  ? "bg-[var(--brand)] text-[var(--on-brand)]"
                  : "border border-[var(--border)] hover:border-[var(--brand)]"}`}>
              {label}
            </button>
          ))}
        </div>
        <label className="relative ml-auto min-w-40 flex-1 sm:max-w-56">
          <Search size={14} aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar pelo nome" aria-label="Buscar imagem pelo nome"
            className="w-full rounded-full border border-[var(--border)] bg-[var(--bg)] py-2 pl-9 pr-3 text-sm font-semibold outline-none focus:border-[var(--brand)]" />
        </label>
      </div>
      {list.isPending && <p className="py-6 text-sm text-[var(--dim)]">Carregando imagens…</p>}
      {list.error && (
        <ErrorCard title="Não foi possível carregar a biblioteca."
          onRetry={() => list.refetch()} />
      )}
      {list.data && images.length === 0 && (
        <p className="py-6 text-sm font-semibold text-[var(--dim)]">
          Nenhuma imagem aqui ainda. Envie do aparelho ou veja em
          Avisos e banners → Biblioteca de imagens.
        </p>
      )}
      <ul className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
        {images.map((img) => (
          <li key={img.id}>
            <button type="button" onClick={() => onPick(img.url)}
              aria-label={`Usar imagem ${img.name}`}
              className="group block w-full overflow-hidden rounded-2xl border border-[var(--border)] text-left transition-colors hover:border-[var(--brand)]">
              <SafeImage src={img.url} alt=""
                className="h-24 w-full bg-[var(--surface-alt)] object-contain object-center"
                fallback={(
                  <span className="grid h-24 w-full place-items-center bg-[var(--brand-soft)] text-[var(--brand)]">
                    <ImageIcon size={20} aria-hidden />
                  </span>
                )} />
              <span className="block px-2.5 py-2">
                <span className="block truncate text-xs font-extrabold">{img.name}</span>
                <span className="block text-[11px] font-semibold text-[var(--dim)]">
                  {MEDIA_PURPOSE_LABEL[img.purpose]} · {formatBytes(img.byteSize)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function AdminImageLibrarySection({ showNotice }: { showNotice: (m: string) => void }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const list = useLibraryImages();
  const [filter, setFilter] = useState<"todas" | MediaPurpose>("todas");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("recentes");
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editName, setEditName] = useState("");
  const [editPurpose, setEditPurpose] = useState<MediaPurpose>("geral");
  const [uploadName, setUploadName] = useState("");
  const [uploadPurpose, setUploadPurpose] = useState<MediaPurpose>("banner");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadPreview, setUploadPreview] = useState("");
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin-media"] });

  const pickFile = (file: File | undefined) => {
    if (!file) return;
    setUploadFile(file);
    if (!uploadName.trim()) {
      setUploadName(file.name.replace(/\.[^.]+$/, "").slice(0, 120));
    }
    setUploadPreview((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(file);
    });
  };
  const submitUpload = async () => {
    if (!uploadFile) { setError("Escolha uma imagem do aparelho primeiro."); return; }
    setUploading(true);
    try {
      const dataBase64 = await fileToUploadBase64(uploadFile);
      await apiX.adminMediaUpload({
        token, name: uploadName.trim() || "Imagem",
        purpose: uploadPurpose, dataBase64,
      });
      setError("");
      setUploadFile(null); setUploadName("");
      setUploadPreview((old) => { if (old) URL.revokeObjectURL(old); return ""; });
      if (fileRef.current) fileRef.current.value = "";
      refresh();
      showNotice("Imagem guardada na biblioteca.");
    } catch (e) {
      setError(errText(e, "Não foi possível enviar a imagem."));
    } finally {
      setUploading(false);
    }
  };
  const copyLink = async (img: LibraryImageOut) => {
    const link = `${window.location.origin}${img.url}`;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = link;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    setCopiedId(img.id);
    setTimeout(() => setCopiedId((cur) => (cur === img.id ? "" : cur)), 2000);
  };
  const saveEdit = useMutation({
    mutationFn: (img: LibraryImageOut) => apiX.adminMediaUpdate({
      token, id: img.id, name: editName.trim(), purpose: editPurpose,
    }),
    onSuccess: () => {
      setError(""); setEditingId(""); refresh();
      showNotice("Imagem atualizada na biblioteca.");
    },
    onError: (e) => setError(errText(e, "Não foi possível atualizar a imagem.")),
  });
  const remove = useMutation({
    mutationFn: (img: LibraryImageOut) => apiX.adminMediaDelete({ token, id: img.id }),
    onSuccess: () => {
      setError(""); setConfirmDeleteId(""); refresh();
      showNotice("Imagem excluída da biblioteca.");
    },
    onError: (e) => { setConfirmDeleteId(""); setError(errText(e, "Não foi possível excluir a imagem.")); },
  });

  const all = list.data?.images ?? [];
  const counts: Record<string, number> = {
    todas: all.length,
    banner: all.filter((i) => i.purpose === "banner").length,
    aviso: all.filter((i) => i.purpose === "aviso").length,
    geral: all.filter((i) => i.purpose === "geral").length,
  };
  const images = all
    .filter((img) => (filter === "todas" || img.purpose === filter)
      && img.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => sort === "nome"
      ? a.name.localeCompare(b.name, "pt-BR")
      : sort === "tamanho" ? b.byteSize - a.byteSize
      : b.addedAt - a.addedAt);

  return (
    <section aria-label="Biblioteca de imagens" className="card min-w-0 scroll-mt-24 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <ImageIcon size={18} className="text-[var(--brand)]" aria-hidden />
        <h2 className="text-lg font-black tracking-tight">Biblioteca de imagens</h2>
        <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
          {all.length} {all.length === 1 ? "imagem" : "imagens"}
        </span>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        As imagens ficam guardadas no próprio Meryw, organizadas por uso —
        e o link de cada uma leva um código aleatório longo que não dá
        para adivinhar (sem o código certo, dá erro; outro site embutindo
        a imagem também é bloqueado). Ao criar um banner ou aviso, escolha
        daqui — sem depender
        de link de outro site. Imagem em uso não pode ser excluída.
      </p>
      <p className="mt-2 flex flex-wrap gap-1.5 text-xs font-extrabold">
        <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1">Banner: 1600 × 200 px (8:1)</span>
        <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1">Aviso: 1200 × 400 px (3:1)</span>
        <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1">Geral: sem medida fixa — conforme o uso</span>
      </p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}

      <form className="mt-4 rounded-2xl bg-[var(--surface-alt)] p-4"
        onSubmit={(e) => { e.preventDefault(); void submitUpload(); }}>
        <p className="text-sm font-black">Enviar imagem do aparelho</p>
        <div className="mt-3 grid items-end gap-3 sm:grid-cols-[auto_1fr_16rem_auto]">
          <button type="button" onClick={() => fileRef.current?.click()}
            className="grid h-20 w-full shrink-0 place-items-center overflow-hidden rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg)] text-[var(--dim)] transition-colors hover:border-[var(--brand)] hover:text-[var(--brand)] sm:w-32"
            aria-label="Escolher imagem do aparelho">
            {uploadPreview
              ? <img src={uploadPreview} alt="Prévia da imagem escolhida" className="h-full w-full bg-[var(--surface-alt)] object-contain object-center" />
              : <span className="flex flex-col items-center gap-1 text-xs font-extrabold">
                  <Upload size={18} aria-hidden /> Escolher
                </span>}
          </button>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden" aria-label="Arquivo de imagem"
            onChange={(e) => pickFile(e.target.files?.[0])} />
          <label className={X_LABEL}>Nome
            <input value={uploadName} maxLength={120}
              onChange={(e) => setUploadName(e.target.value)}
              placeholder="Ex.: Banner de boas-vindas" className={X_INPUT} />
          </label>
          <div>
            <span className={X_LABEL}>Uso</span>
            <Dropdown ariaLabel="Uso da imagem" value={uploadPurpose}
              options={MEDIA_PURPOSE_OPTIONS}
              onChange={(v) => setUploadPurpose(v as MediaPurpose)}
              className="mt-1 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]" />
          </div>
          <button type="submit" disabled={uploading || !uploadFile} className={`${X_PRIMARY} justify-center`}>
            {uploading ? "Enviando…" : "Guardar na biblioteca"}
          </button>
        </div>
        <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
          JPG, PNG, WebP ou GIF. Foto grande é reduzida automaticamente
          neste aparelho antes de enviar. Medida ideal do uso escolhido
          ({MEDIA_PURPOSE_LABEL[uploadPurpose]}):{" "}
          <strong>{MEDIA_PURPOSE_SIZE[uploadPurpose]}</strong>.
        </p>
      </form>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar por uso">
          {([["todas", "Todas"], ["banner", "Banners"],
             ["aviso", "Avisos"], ["geral", "Geral"]] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={filter === value}
              onClick={() => setFilter(value)}
              className={`min-h-11 rounded-full px-3 py-1.5 sm:min-h-9 text-xs font-extrabold transition-colors ${
                filter === value
                  ? "bg-[var(--brand)] text-[var(--on-brand)]"
                  : "border border-[var(--border)] hover:border-[var(--brand)]"}`}>
              {label} · {counts[value]}
            </button>
          ))}
        </div>
        <label className="relative min-w-40 flex-1 sm:ml-auto sm:max-w-56">
          <Search size={14} aria-hidden
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]" />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar pelo nome" aria-label="Buscar imagem pelo nome"
            className="w-full rounded-full border border-[var(--border)] bg-[var(--bg)] py-2 pl-9 pr-3 text-sm font-semibold outline-none focus:border-[var(--brand)]" />
        </label>
        <Dropdown ariaLabel="Ordenar imagens" value={sort}
          wrapperClassName="flex-1 sm:flex-none"
          className="min-h-11 w-full rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs font-extrabold outline-none sm:w-auto"
          options={[
            { value: "recentes", label: "Mais recentes" },
            { value: "nome", label: "Nome (A–Z)" },
            { value: "tamanho", label: "Maior tamanho" },
          ]}
          onChange={setSort} />
      </div>

      {list.isPending && <p className="py-6 text-sm text-[var(--dim)]">Carregando imagens…</p>}
      {list.error && (
        <ErrorCard title="Não foi possível carregar a biblioteca."
          onRetry={() => list.refetch()} />
      )}
      {list.data && images.length === 0 && (
        <p className="py-6 text-sm font-semibold text-[var(--dim)]">
          Nenhuma imagem neste filtro. Envie a primeira acima.
        </p>
      )}
      <ul className="mt-4 grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-3">
        {images.map((img) => {
          const inUse = img.usedBanners + img.usedNews;
          return (
            <li key={img.id}
              className="min-w-0 overflow-hidden rounded-2xl border border-[var(--border)]">
              <SafeImage src={img.url} alt=""
                className="h-32 w-full bg-[var(--surface-alt)] object-contain object-center"
                fallback={(
                  <span className="grid h-32 w-full place-items-center bg-[var(--brand-soft)] text-[var(--brand)]">
                    <ImageIcon size={22} aria-hidden />
                  </span>
                )} />
              <div className="p-3">
                <p className="flex flex-wrap items-center gap-1.5">
                  <span className="min-w-0 truncate text-sm font-black" title={img.name}>
                    {img.name}
                  </span>
                  <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
                    {MEDIA_PURPOSE_LABEL[img.purpose]}
                  </span>
                  {!img.inLibrary && (
                    <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
                      cópia em uso
                    </span>
                  )}
                </p>
                <p className="num mt-1 text-xs font-semibold text-[var(--dim)]">
                  {formatBytes(img.byteSize)}
                  {img.addedAt ? ` · ${dateOnlyLabel(new Date(img.addedAt).toISOString())}` : ""}
                  {inUse > 0
                    ? ` · em uso: ${[
                        img.usedBanners ? `${img.usedBanners} banner(s)` : "",
                        img.usedNews ? `${img.usedNews} aviso(s)` : "",
                      ].filter(Boolean).join(", ")}`
                    : " · sem uso no momento"}
                </p>
                {editingId === img.id ? (
                  <div className="mt-3 grid gap-2">
                    <label className={X_LABEL}>Nome
                      <input value={editName} maxLength={120}
                        onChange={(e) => setEditName(e.target.value)}
                        className={X_INPUT} />
                    </label>
                    <div>
                      <span className={X_LABEL}>Uso</span>
                      <Dropdown ariaLabel="Uso da imagem" value={editPurpose}
                        options={MEDIA_PURPOSE_OPTIONS}
                        onChange={(v) => setEditPurpose(v as MediaPurpose)}
                        className="mt-1 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold outline-none focus:border-[var(--brand)]" />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={saveEdit.isPending || !editName.trim()}
                        onClick={() => saveEdit.mutate(img)} className={X_PRIMARY}>
                        {saveEdit.isPending ? "Salvando…" : "Salvar"}
                      </button>
                      <button type="button" className={X_GHOST}
                        onClick={() => setEditingId("")}>Cancelar</button>
                    </div>
                  </div>
                ) : confirmDeleteId === img.id ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={remove.isPending}
                      onClick={() => remove.mutate(img)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--expense)] px-3.5 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
                      Confirmar exclusão
                    </button>
                    <button type="button" className={X_GHOST}
                      onClick={() => setConfirmDeleteId("")}>Cancelar</button>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className={X_GHOST}
                      onClick={() => void copyLink(img)}>
                      <Copy size={14} aria-hidden />
                      {copiedId === img.id ? "Link copiado!" : "Copiar link"}
                    </button>
                    <>
                        <button type="button" className={X_GHOST}
                          onClick={() => {
                            setEditingId(img.id);
                            setEditName(img.name);
                            setEditPurpose(img.purpose);
                          }}>
                          <Pencil size={14} aria-hidden />
                          {img.inLibrary ? "Editar" : "Guardar e editar"}
                        </button>
                        <button type="button" className={X_GHOST}
                          onClick={() => setConfirmDeleteId(img.id)}>
                          <Trash2 size={14} aria-hidden /> Excluir
                        </button>
                    </>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function AdminContentSections({ showNotice, sub, onSub }: {
  showNotice: (m: string) => void; sub: string; onSub: (sub: string) => void;
}) {
  const [createRequest, setCreateRequest] = useState<{ kind: "aviso" | "banner"; nonce: number } | null>(null);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 px-1">
        <h2 className="text-base font-black tracking-tight">Conteúdo para os membros</h2>
        <div className="ml-auto">
          <NewContentDropdown onChoose={(kind) => {
            // Criar banner estando em Avisos (e vice-versa) troca a
            // tela para a do item criado, já com o formulário aberto.
            onSub(kind === "aviso" ? "avisos" : "banners");
            setCreateRequest({ kind, nonce: Date.now() });
          }} />
        </div>
      </div>
      {sub === "avisos" && (
        <AdminNewsSection showNotice={showNotice} createRequest={createRequest}
          onConsumeCreate={() => setCreateRequest(null)} />
      )}
      {sub === "banners" && (
        <AdminBannersSection showNotice={showNotice} createRequest={createRequest}
          onConsumeCreate={() => setCreateRequest(null)} />
      )}
      {sub === "imagens" && (
        <AdminImageLibrarySection showNotice={showNotice} />
      )}
    </>
  );
}

function AdminNewsSection({ showNotice, createRequest, onConsumeCreate }: { showNotice: (m: string) => void; createRequest: { kind: "aviso" | "banner"; nonce: number } | null; onConsumeCreate?: () => void }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<NewsOut | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [published, setPublished] = useState(true);
  const [featured, setFeatured] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const sectionRef = useRef<HTMLElement>(null);
  const list = useQuery({
    queryKey: ["admin-news"],
    queryFn: () => apiX.adminNewsList({ token }),
  });
  useExternalImageCopy(imageUrl, setImageUrl, setError);
  const localizeAll = useMutation({
    mutationFn: () => apiX.adminLocalizeImages({ token }),
    onSuccess: (r) => {
      refresh();
      queryClient.invalidateQueries({ queryKey: ["admin-banners"] });
      queryClient.invalidateQueries({ queryKey: ["banners"] });
      const orphanNote = r.mediaRemoved
        ? ` ${r.mediaRemoved} imagem(ns) órfã(s) sem uso foram removidas.`
        : "";
      showNotice((r.copied === 0 && r.failed === 0
        ? "Nenhuma imagem externa restante — tudo já é cópia interna."
        : `${r.copied} imagem(ns) copiada(s) para dentro do site${r.failed ? `; ${r.failed} não puderam ser copiadas e foram removidas` : ""}.`)
        + orphanNote);
    },
    onError: (e) => setError(errText(e, "Não foi possível copiar as imagens.")),
  });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-news"] });
    queryClient.invalidateQueries({ queryKey: ["news"] });
  };
  const resetForm = () => {
    setEditing(null); setFormOpen(false); setTitle(""); setSummary("");
    setBody(""); setCategory(""); setImageUrl("");
    setPublished(true); setFeatured(false);
  };
  useEffect(() => {
    if (createRequest?.kind !== "aviso") return;
    onConsumeCreate?.();
    resetForm(); setFormOpen(true);
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequest]);
  const startEdit = (n: NewsOut) => {
    setEditing(n); setFormOpen(true); setTitle(n.title); setSummary(n.summary);
    setBody(n.body); setCategory(n.category); setImageUrl(n.imageUrl ?? "");
    setPublished(n.published); setFeatured(n.featured);
  };
  const save = useMutation({
    mutationFn: () => apiX.adminNewsSave({
      token, id: editing?.id, title: title.trim(), summary: summary.trim(),
      body, category: category.trim(),
      imageUrl: imageUrl.trim() || null, published, featured,
    }),
    onSuccess: (r) => {
      setError(""); refresh();
      showNotice(r.imageWarning
        ?? (editing ? "Aviso atualizado." : published ? "Aviso publicado." : "Rascunho salvo."));
      resetForm();
    },
    onError: (e) => setError(errText(e, "Não foi possível salvar o aviso.")),
  });
  const toggleSuspended = useMutation({
    mutationFn: (n: NewsOut) => apiX.adminNewsSetSuspended({
      token, id: n.id, suspended: !n.suspended,
    }),
    onSuccess: (r) => {
      setError(""); refresh();
      showNotice(r.suspended
        ? "Aviso suspenso — não aparece mais para os membros."
        : "Aviso reativado — voltou para os membros.");
    },
    onError: (e) => setError(errText(e, "Não foi possível suspender/reativar o aviso.")),
  });
  const remove = useMutation({
    mutationFn: (id: number) => apiX.adminNewsDelete({ token, id }),
    onSuccess: () => {
      setError(""); setConfirmDeleteId(null); refresh();
      showNotice("Aviso excluído.");
    },
    onError: (e) => setError(errText(e, "Não foi possível excluir o aviso.")),
  });
  return (
    <section ref={sectionRef} aria-label="Avisos" className="card min-w-0 scroll-mt-24 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <Newspaper size={18} className="text-[var(--brand)]" aria-hidden />
        <h2 className="text-lg font-black tracking-tight">Avisos</h2>
        <button type="button" className={`${X_GHOST} ml-auto`}
          disabled={localizeAll.isPending}
          onClick={() => localizeAll.mutate()}>
          {localizeAll.isPending ? "Copiando imagens…" : "Copiar imagens externas"}
        </button>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Avisos publicados aparecem em Mais ações → Avisos para todos os membros.
        Destaque fixa no topo da lista. No menu Ações de cada aviso dá para
        suspender (inativo, some para os membros sem excluir) e reativar.
        Imagens por link são copiadas para dentro do site ao salvar — os
        membros nunca carregam imagem de fora.
      </p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
      {formOpen && (
        <form className="mt-4 rounded-2xl bg-[var(--surface-alt)] p-4"
          onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <p className="text-sm font-black">{editing ? `Editar aviso: ${editing.title}` : "Novo aviso"}</p>
          {editing?.suspended && (
            <p className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2 text-xs font-bold text-[var(--warn)]">
              Este aviso está suspenso (inativo para os membros). Salvar não
              reativa — use Ações → Reativar na lista quando quiser voltar.
            </p>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className={`${X_LABEL} sm:col-span-2`}>Título
              <input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)}
                className={X_INPUT} />
            </label>
            <label className={`${X_LABEL} sm:col-span-2`}>Resumo
              <input value={summary} maxLength={300} onChange={(e) => setSummary(e.target.value)}
                placeholder="Uma linha que aparece na lista" className={X_INPUT} />
            </label>
            <div className="sm:col-span-2">
              <span className={X_LABEL}>Texto completo</span>
              <div className="mt-1 grid gap-3 lg:grid-cols-2">
                <RichTextEditor value={body} onChange={setBody} />
                <div aria-label="Pré-visualização do aviso"
                  className="h-full min-w-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                  <p className="mb-2 text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
                    Pré-visualização · atualização em tempo real
                  </p>
                  <SafeImage src={imageUrl} alt="Prévia da imagem do aviso"
                    className="mb-3 max-h-48 w-full rounded-2xl object-cover object-center" />
                  {category.trim() && (
                    <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
                      {category.trim()}
                    </span>
                  )}
                  <h3 className="mt-2 break-words text-xl font-black tracking-tight">
                    {title.trim() || "Título do aviso"}
                  </h3>
                  {summary.trim() && (
                    <p className="mt-1 break-words text-sm font-bold text-[var(--dim)]">{summary.trim()}</p>
                  )}
                  <RichBody html={body} className="mt-3 text-sm font-semibold" />
                </div>
              </div>
            </div>
            <label className={X_LABEL}>Categoria
              <input value={category} maxLength={60} onChange={(e) => setCategory(e.target.value)}
                placeholder="Ex.: Novidades" className={X_INPUT} />
            </label>
            <div>
              <label className={X_LABEL}>Imagem (opcional)
                <input value={imageUrl} maxLength={500} inputMode="url"
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="Escolha da biblioteca ou cole um link https://…"
                  className={X_INPUT} />
              </label>
              <ImageLibraryButtons purpose="aviso"
                onPick={setImageUrl} onError={setError} />
            </div>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-bold">
              <input type="checkbox" checked={published}
                onChange={(e) => setPublished(e.target.checked)}
                aria-label="Publicado" className="h-5 w-5 accent-[#D97706]" />
              Publicado (visível para os membros)
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm font-bold">
              <input type="checkbox" checked={featured}
                onChange={(e) => setFeatured(e.target.checked)}
                aria-label="Destaque" className="h-5 w-5 accent-[#D97706]" />
              Destaque (topo da lista)
            </label>
          </div>
          {imageUrl.trim() && !safeImageUrl(imageUrl) && (
            <p className="mt-3 text-xs font-bold text-[var(--expense)]">
              Endereço de imagem inválido — use um link https direto da imagem.
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" disabled={save.isPending || !title.trim()} className={X_PRIMARY}>
              {save.isPending ? "Salvando…" : editing ? "Salvar aviso" : published ? "Publicar aviso" : "Salvar rascunho"}
            </button>
            <button type="button" className={X_GHOST} onClick={resetForm}>Cancelar</button>
          </div>
        </form>
      )}
      {list.isPending && <p className="py-4 text-sm text-[var(--dim)]">Carregando avisos…</p>}
      {list.error && (
        <ErrorCard title="Não foi possível carregar os avisos."
          onRetry={() => list.refetch()} />
      )}
      <ul className="mt-3 divide-y divide-[var(--border)]">
        {(list.data?.news ?? []).map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-3 py-4 sm:gap-x-8">
            <SafeImage src={n.imageUrl} alt=""
              className="h-12 w-20 shrink-0 rounded-xl bg-[var(--surface-alt)] object-contain object-center"
              fallback={(
                <span className="grid h-12 w-20 shrink-0 place-items-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                  <Newspaper size={18} aria-hidden />
                </span>
              )} />
            <div className={`min-w-0 flex-1 pr-1 sm:pr-2 ${n.suspended ? "opacity-70" : ""}`}>
              <p className="flex flex-wrap items-center gap-1.5 text-sm font-black">
                <span className="break-words">{n.title}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${n.suspended ? "bg-[var(--amber-soft)] text-[var(--warn)]" : n.published ? "bg-[var(--brand-soft)] text-[var(--brand)]" : "bg-[var(--surface-alt)] text-[var(--dim)]"}`}>
                  {n.suspended ? "suspenso" : n.published ? "publicado" : "rascunho"}
                </span>
                {n.featured && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--warn)]">
                    <Star size={11} aria-hidden /> destaque
                  </span>
                )}
              </p>
              <p className="break-words text-xs font-semibold text-[var(--dim)]">
                {n.category ? `${n.category} · ` : ""}{dateOnlyLabel(n.createdAt)}
                {` · ${n.views} visualizaç${n.views === 1 ? "ão" : "ões"}`}
              </p>
            </div>
            <div className="ml-auto flex shrink-0 flex-wrap gap-2.5 pl-1 sm:pl-2">
              {confirmDeleteId === n.id ? (
                <>
                  <button type="button" disabled={remove.isPending}
                    onClick={() => remove.mutate(n.id)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--expense)] px-3.5 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
                    Confirmar exclusão
                  </button>
                  <button type="button" className={X_GHOST}
                    onClick={() => setConfirmDeleteId(null)}>Cancelar</button>
                </>
              ) : (
                <ContentItemMenu label={n.title} suspended={n.suspended}
                  busy={toggleSuspended.isPending && toggleSuspended.variables?.id === n.id}
                  onEdit={() => startEdit(n)}
                  onToggleSuspended={() => toggleSuspended.mutate(n)}
                  onDelete={() => setConfirmDeleteId(n.id)} />
              )}
            </div>
          </li>
        ))}
      </ul>
      {list.data && list.data.news.length === 0 && (
        <p className="py-3 text-sm font-semibold text-[var(--dim)]">Nenhum aviso ainda. Crie o primeiro.</p>
      )}
    </section>
  );
}

function AdminBannersSection({ showNotice, createRequest, onConsumeCreate }: { showNotice: (m: string) => void; createRequest: { kind: "aviso" | "banner"; nonce: number } | null; onConsumeCreate?: () => void }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<BannerOut | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [active, setActive] = useState(true);
  const [sort, setSort] = useState("0");
  const [endsOn, setEndsOn] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const sectionRef = useRef<HTMLElement>(null);
  const list = useQuery({
    queryKey: ["admin-banners"],
    queryFn: () => apiX.adminBannersList({ token }),
  });
  useExternalImageCopy(imageUrl, setImageUrl, setError);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin-banners"] });
    queryClient.invalidateQueries({ queryKey: ["banners"] });
  };
  const resetForm = () => {
    setEditing(null); setFormOpen(false); setTitle(""); setDescription("");
    setImageUrl(""); setLinkUrl(""); setActive(true); setSort("0"); setEndsOn("");
  };
  useEffect(() => {
    if (createRequest?.kind !== "banner") return;
    onConsumeCreate?.();
    resetForm(); setFormOpen(true);
    sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequest]);
  const startEdit = (b: BannerOut) => {
    setEditing(b); setFormOpen(true); setTitle(b.title);
    setDescription(b.description); setImageUrl(b.imageUrl ?? "");
    setLinkUrl(b.linkUrl ?? ""); setActive(b.active); setSort(String(b.sort ?? 0));
    setEndsOn(b.endsOn ?? "");
  };
  const save = useMutation({
    mutationFn: () => apiX.adminBannerSave({
      token, id: editing?.id, title: title.trim(),
      description: description.trim(), imageUrl: imageUrl.trim() || null,
      linkUrl: linkUrl.trim() || null, active,
      sort: Number.parseInt(sort, 10) || 0,
      endsOn: endsOn || null,
    }),
    onSuccess: (r) => {
      setError(""); refresh();
      showNotice(r.imageWarning ?? (editing ? "Banner atualizado." : "Banner criado."));
      resetForm();
    },
    onError: (e) => setError(errText(e, "Não foi possível salvar o banner.")),
  });
  const toggleSuspended = useMutation({
    mutationFn: (b: BannerOut) => apiX.adminBannerSetSuspended({
      token, id: b.id, suspended: !b.suspended,
    }),
    onSuccess: (r) => {
      setError(""); refresh();
      showNotice(r.suspended
        ? "Banner suspenso — saiu da faixa do painel."
        : "Banner reativado — voltou para a faixa do painel.");
    },
    onError: (e) => setError(errText(e, "Não foi possível suspender/reativar o banner.")),
  });
  const remove = useMutation({
    mutationFn: (id: number) => apiX.adminBannerDelete({ token, id }),
    onSuccess: () => {
      setError(""); setConfirmDeleteId(null); refresh();
      showNotice("Banner excluído.");
    },
    onError: (e) => setError(errText(e, "Não foi possível excluir o banner.")),
  });
  return (
    <section ref={sectionRef} aria-label="Banners" className="card min-w-0 scroll-mt-24 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <ImageIcon size={18} className="text-[var(--brand)]" aria-hidden />
        <h2 className="text-lg font-black tracking-tight">Banners</h2>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Banners ativos aparecem em faixa/carrossel no topo do painel.
        Menor ordem aparece primeiro. Visualizações e cliques são contados.
        No menu Ações de cada banner dá para suspender (inativo, sai da
        faixa sem excluir) e reativar. A imagem por link é copiada para
        dentro do site ao salvar. A data de fim é opcional: o banner
        aparece até o fim daquele dia e sai sozinho no dia seguinte.
      </p>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
      {formOpen && (
        <form className="mt-4 rounded-2xl bg-[var(--surface-alt)] p-4"
          onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <p className="text-sm font-black">{editing ? `Editar banner: ${editing.title}` : "Novo banner"}</p>
          {editing?.suspended && (
            <p className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2 text-xs font-bold text-[var(--warn)]">
              Este banner está suspenso (fora da faixa do painel). Salvar não
              reativa — use Ações → Reativar na lista quando quiser voltar.
            </p>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className={`${X_LABEL} sm:col-span-2`}>Título
              <input value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)}
                className={X_INPUT} />
            </label>
            <label className={`${X_LABEL} sm:col-span-2`}>Descrição
              <input value={description} maxLength={300}
                onChange={(e) => setDescription(e.target.value)} className={X_INPUT} />
            </label>
            <div>
              <label className={X_LABEL}>Imagem (opcional)
                <input value={imageUrl} maxLength={500} inputMode="url"
                  onChange={(e) => setImageUrl(e.target.value)}
                  placeholder="Escolha da biblioteca ou cole um link https://…"
                  className={X_INPUT} />
              </label>
              <ImageLibraryButtons purpose="banner"
                onPick={setImageUrl} onError={setError} />
            </div>
            <label className={X_LABEL}>Link ao clicar (opcional)
              <input value={linkUrl} maxLength={500} inputMode="url"
                onChange={(e) => setLinkUrl(e.target.value)}
                placeholder="https://…" className={X_INPUT} />
            </label>
            <label className={X_LABEL}>Ordem
              <input value={sort} inputMode="numeric"
                onChange={(e) => setSort(e.target.value.replace(/[^\d-]/g, ""))}
                className={`${X_INPUT} num`} />
            </label>
            <label className={X_LABEL}>Data de fim (opcional)
              <input type="date" value={endsOn}
                onChange={(e) => setEndsOn(e.target.value)}
                aria-label="Data de fim do banner"
                className={`${X_INPUT} num`} />
              <span className="mt-1 block text-xs font-semibold text-[var(--dim)]">
                {endsOn
                  ? `Aparece até o fim de ${endsOn.split("-").reverse().join("/")} e sai sozinho no dia seguinte. Apague a data para não ter prazo.`
                  : "Sem data, o banner fica até você suspender ou excluir."}
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 self-end pb-2 text-sm font-bold">
              <input type="checkbox" checked={active}
                onChange={(e) => setActive(e.target.checked)}
                aria-label="Banner ativo" className="h-5 w-5 accent-[#D97706]" />
              Ativo (visível no painel)
            </label>
          </div>
          {safeImageUrl(imageUrl) ? (
            <SafeImage src={imageUrl} alt="Prévia da imagem do banner"
              className="mt-3 h-28 w-full rounded-2xl object-cover object-right-bottom sm:h-32"
              fallback={(
                <p className="mt-3 text-xs font-bold text-[var(--expense)]">
                  Não foi possível carregar esta imagem. Confira se o link é direto
                  (termina em .jpg/.png/.webp) e público.
                </p>
              )} />
          ) : imageUrl.trim() ? (
            <p className="mt-3 text-xs font-bold text-[var(--expense)]">
              Endereço de imagem inválido — use um link https direto da imagem.
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" disabled={save.isPending || !title.trim()} className={X_PRIMARY}>
              {save.isPending ? "Salvando…" : editing ? "Salvar banner" : "Criar banner"}
            </button>
            <button type="button" className={X_GHOST} onClick={resetForm}>Cancelar</button>
          </div>
        </form>
      )}
      {list.isPending && <p className="py-4 text-sm text-[var(--dim)]">Carregando banners…</p>}
      {list.error && (
        <ErrorCard title="Não foi possível carregar os banners."
          onRetry={() => list.refetch()} />
      )}
      <ul className="mt-3 divide-y divide-[var(--border)]">
        {[...(list.data?.banners ?? [])]
          .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
          .map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-x-3 gap-y-3 py-4 sm:gap-x-8">
            <SafeImage src={b.imageUrl} alt=""
              className="h-12 w-20 shrink-0 rounded-xl bg-[var(--surface-alt)] object-contain object-center"
              fallback={(
                <span className="grid h-12 w-20 shrink-0 place-items-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                  <ImageIcon size={18} aria-hidden />
                </span>
              )} />
            <div className={`min-w-0 flex-1 pr-1 sm:pr-2 ${b.suspended ? "opacity-70" : ""}`}>
              <p className="flex flex-wrap items-center gap-1.5 text-sm font-black">
                <span className="break-words">{b.title}</span>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${b.suspended ? "bg-[var(--amber-soft)] text-[var(--warn)]" : b.active && !(b.endsOn && b.endsOn < todayStr()) ? "bg-[var(--brand-soft)] text-[var(--brand)]" : "bg-[var(--surface-alt)] text-[var(--dim)]"}`}>
                  {b.suspended ? "suspenso" : !b.active ? "inativo"
                    : b.endsOn && b.endsOn < todayStr() ? "encerrado" : "ativo"}
                </span>
                {b.endsOn && (
                  <span className="rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
                    até {b.endsOn.split("-").reverse().join("/")}
                  </span>
                )}
              </p>
              <p className="num break-all text-xs font-semibold leading-relaxed text-[var(--dim)]">
                ordem {b.sort ?? 0} · {b.views} visualizaç{b.views === 1 ? "ão" : "ões"} · {b.clicks} clique{b.clicks === 1 ? "" : "s"}
                {b.linkUrl ? ` · ${b.linkUrl}` : ""}
              </p>
            </div>
            <div className="ml-auto flex shrink-0 flex-wrap gap-2.5 pl-1 sm:pl-2">
              {confirmDeleteId === b.id ? (
                <>
                  <button type="button" disabled={remove.isPending}
                    onClick={() => remove.mutate(b.id)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--expense)] px-3.5 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
                    Confirmar exclusão
                  </button>
                  <button type="button" className={X_GHOST}
                    onClick={() => setConfirmDeleteId(null)}>Cancelar</button>
                </>
              ) : (
                <ContentItemMenu label={b.title} suspended={b.suspended}
                  busy={toggleSuspended.isPending && toggleSuspended.variables?.id === b.id}
                  onEdit={() => startEdit(b)}
                  onToggleSuspended={() => toggleSuspended.mutate(b)}
                  onDelete={() => setConfirmDeleteId(b.id)} />
              )}
            </div>
          </li>
        ))}
      </ul>
      {list.data && list.data.banners.length === 0 && (
        <p className="py-3 text-sm font-semibold text-[var(--dim)]">Nenhum banner ainda. Crie o primeiro.</p>
      )}
    </section>
  );
}

/* Mesmos status de ReportStatus em src/api.ts. */
const REPORT_STATUS_OPTIONS = [
  { value: "pendente", label: "Pendente" },
  { value: "em_analise", label: "Em análise" },
  { value: "resolvida", label: "Resolvida" },
  { value: "rejeitada", label: "Rejeitada" },
];

/* Detalhe de uma denúncia. Ao resolver/rejeitar, volta sozinho
   para a fila (onResolved) — reabrir/alterar continua possível
   abrindo a denúncia de novo a partir da lista. */
function AdminReportItem({ report, showNotice, onResolved }: {
  report: ReportOut; showNotice: (m: string) => void;
  onResolved?: () => void;
}) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState(report.status);
  const [resolution, setResolution] = useState(report.resolution ?? "");
  const [error, setError] = useState("");
  const mine = report.assignedAdminId != null && report.assignedAdminId === user?.id;
  const lockedByOther = report.assignedAdminId != null && !mine;
  const update = useMutation({
    /* assign: "me" assume, "none" libera, omitido só salva status/resolução
       sem mexer em quem está com o caso. */
    mutationFn: (assign?: "me" | "none") => apiX.adminReportUpdate({
      token, id: report.id, status, assign, resolution: resolution.trim(),
    }),
    onSuccess: (_r, assign) => {
      setError("");
      queryClient.invalidateQueries({ queryKey: ["admin-reports"] });
      if (status === "resolvida" || status === "rejeitada") {
        showNotice(status === "resolvida"
          ? "Denúncia resolvida. Voltando para a fila."
          : "Denúncia rejeitada. Voltando para a fila.");
        onResolved?.();
        return;
      }
      showNotice(assign === "me"
        ? "Denúncia assumida por você."
        : assign === "none" ? "Denúncia liberada para a fila." : "Denúncia atualizada.");
    },
    onError: (e) => setError(errText(e, "Não foi possível atualizar a denúncia.")),
  });
  return (
    <li className="rounded-2xl border border-[var(--border)] p-4">
      <p className="flex flex-wrap items-center gap-2 text-sm font-black">
        <span className="break-words">#{report.id} · {reportTargetLabel(report)}</span>
        <span className="rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--warn)]">
          {reportStatusLabel(report.status)}
        </span>
        {report.assignedName && (
          <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
            com {report.assignedName}{mine ? " (você)" : ""}
          </span>
        )}
      </p>
      <p className="mt-1 break-words text-xs font-semibold text-[var(--dim)]">
        {REPORT_REASONS.find((x) => x.value === report.reason)?.label ?? report.reason}
        {report.reporterName || report.reporterUsername
          ? ` · denunciado por ${report.reporterName ?? ""}${report.reporterUsername ? ` (@${report.reporterUsername})` : ""}`
          : ""}
        {report.createdAt ? ` · ${dateTimeLabel(report.createdAt)}` : ""}
      </p>
      {report.detail && (
        <p className="mt-2 whitespace-pre-wrap break-words rounded-xl bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-semibold">
          {report.detail}
        </p>
      )}
      {lockedByOther && (
        <p className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-bold text-[var(--warn)]">
          Essa denúncia está com {report.assignedName}. Só quem assumiu resolve — ou assuma para você abaixo.
        </p>
      )}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={X_LABEL}>Status
          <Dropdown ariaLabel={`Status da denúncia ${report.id}`} value={status}
            onChange={setStatus} className={X_INPUT}
            options={[
              ...(REPORT_STATUS_OPTIONS.some((o) => o.value === status)
                ? [] : [{ value: status, label: reportStatusLabel(status) }]),
              ...REPORT_STATUS_OPTIONS,
            ]} />
        </label>
        <label className={X_LABEL}>Resolução
          <input value={resolution} maxLength={500}
            onChange={(e) => setResolution(e.target.value)}
            placeholder="Ex.: perfil advertido, sem infração…"
            className={X_INPUT} />
        </label>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={X_PRIMARY} disabled={update.isPending}
          onClick={() => update.mutate(undefined)}>
          {update.isPending ? "Salvando…" : "Salvar status e resolução"}
        </button>
        {!mine && (
          <button type="button" className={X_GHOST} disabled={update.isPending}
            onClick={() => update.mutate("me")}>
            Assumir denúncia
          </button>
        )}
        {mine && (
          <button type="button" className={X_GHOST} disabled={update.isPending}
            onClick={() => update.mutate("none")}>
            Liberar para a fila
          </button>
        )}
      </div>
    </li>
  );
}

function AdminReportsSection({ showNotice }: { showNotice: (m: string) => void }) {
  const { token } = useAuth();
  const [filter, setFilter] = useState("todas");
  const list = useQuery({
    queryKey: ["admin-reports", filter],
    queryFn: () => apiX.adminReportsList({
      token, status: filter === "todas" ? undefined : filter,
    }),
    refetchInterval: 30_000,
  });
  const reports = list.data?.reports ?? [];
  const [selected, setSelected] = useState<number | null>(null);
  const selectedReport = selected !== null
    ? reports.find((r) => r.id === selected) : undefined;
  return (
    <section aria-label="Denúncias" className="card min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Flag size={18} className="text-[var(--brand)]" aria-hidden />
        <h2 className="text-lg font-black tracking-tight">Denúncias</h2>
        <label className="ml-auto text-xs font-extrabold text-[var(--dim)]">
          Filtrar
          <Dropdown ariaLabel="Filtrar denúncias por status" value={filter}
            onChange={(v) => { setFilter(v); setSelected(null); }}
            wrapperClassName="ml-2 inline-block align-middle"
            className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm font-bold text-[var(--text)] outline-none focus:border-[var(--brand)]"
            options={[{ value: "todas", label: "Todas" }, ...REPORT_STATUS_OPTIONS]} />
        </label>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Fila de denúncias de perfil. Assuma um caso para ele ficar com você,
        mude o status e registre a resolução.
      </p>
      {list.isPending && <p className="py-4 text-sm text-[var(--dim)]">Carregando denúncias…</p>}
      {list.error && (
        <ErrorCard title="Não foi possível carregar as denúncias."
          onRetry={() => list.refetch()} />
      )}
      {selectedReport ? (
        <div className="mt-4">
          <button type="button" onClick={() => setSelected(null)}
            className="mb-3 inline-flex items-center gap-1 text-sm font-extrabold text-[var(--brand)]">
            <ChevronLeft size={15} /> Voltar para a fila
          </button>
          <ul>
            <AdminReportItem
              key={`${selectedReport.id}-${selectedReport.status}-${selectedReport.assignedAdminId ?? ""}`}
              report={selectedReport} showNotice={showNotice}
              onResolved={() => setSelected(null)} />
          </ul>
        </div>
      ) : (
        <>
          {list.data && reports.length === 0 && (
            <p className="py-4 text-sm font-semibold text-[var(--dim)]">
              Nenhuma denúncia{filter === "todas" ? " por aqui. Tudo tranquilo." : " com esse status."}
            </p>
          )}
          <ul className="mt-3 space-y-2">
            {reports.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setSelected(r.id)}
                  className="flex w-full flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] px-4 py-3 text-left hover:border-[var(--brand)]">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-black">
                      <span className="break-words">#{r.id} · {reportTargetLabel(r)}</span>
                      <span className="rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--warn)]">
                        {reportStatusLabel(r.status)}
                      </span>
                      {r.assignedName && (
                        <span className="rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--brand)]">
                          com {r.assignedName}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block break-words text-xs font-semibold text-[var(--dim)]">
                      {REPORT_REASONS.find((x) => x.value === r.reason)?.label ?? r.reason}
                      {r.reporterName || r.reporterUsername
                        ? ` · denunciado por ${r.reporterName ?? ""}${r.reporterUsername ? ` (@${r.reporterUsername})` : ""}`
                        : ""}
                      {r.createdAt ? ` · ${dateTimeLabel(r.createdAt)}` : ""}
                    </span>
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-[var(--dim)]" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/* Pagamentos registrados (admin, seção Financeiro). */
function AdminPaymentsSection() {
  const { token } = useAuth();
  const query = useQuery({
    queryKey: ["admin-payments"],
    queryFn: () => apiX.adminPaymentsList({ token }),
  });
  const payments = query.data?.payments ?? [];
  const total = payments.reduce((sum, p) => sum + p.amountCents, 0);
  return (
    <section aria-label="Pagamentos registrados" className="card min-w-0 p-4 sm:p-5">
      <h2 className="flex flex-wrap items-center gap-2 text-lg font-black tracking-tight">
        <Receipt size={18} className="text-[var(--brand)]" aria-hidden />
        Pagamentos registrados
        {payments.length > 0 && (
          <span className="num ml-auto text-xs font-bold text-[var(--dim)]">
            {payments.length} pagamento{payments.length === 1 ? "" : "s"} · {fmt(total)} no total
          </span>
        )}
      </h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Registre um pagamento na lista de usuários (Usuários → Registrar pagamento).
        Aqui fica o histórico de todos.
      </p>
      {query.isPending && <p className="py-3 text-sm text-[var(--dim)]">Carregando pagamentos…</p>}
      {query.error && (
        <ErrorCard title="Não foi possível carregar os pagamentos."
          onRetry={() => query.refetch()} />
      )}
      {query.data && payments.length === 0 && (
        <p className="mt-2 text-sm font-semibold text-[var(--dim)]">Nenhum pagamento registrado ainda.</p>
      )}
      {payments.length > 0 && (
        <ul className="mt-1 divide-y divide-[var(--border)]">
          {payments.map((p) => <PaymentRow key={p.id} p={p} showUser />)}
        </ul>
      )}
    </section>
  );
}

function usePlanOptions() {
  const { token } = useAuth();
  const commerce = useQuery({
    queryKey: ["commerce"],
    queryFn: () => api.adminCommerce({ token }),
  });
  return [
    { value: "0", label: "Sem plano" },
    ...(commerce.data?.plans ?? []).map((p) => ({
      value: String(p.id), label: p.active ? p.name : `${p.name} (inativo)`,
    })),
  ];
}

const ROLE_OPTIONS = [
  { value: "user", label: "Usuário" },
  { value: "admin", label: "Administrador" },
];
const SUBSCRIPTION_OPTIONS = [
  { value: "gratuita", label: "Gratuita" },
  { value: "paga", label: "Paga" },
  { value: "atrasada", label: "Atrasada" },
];

/* Criar usuário direto pelo admin (sem depender do registro aberto). */
function AdminCreateUserForm({ showNotice }: { showNotice: (m: string) => void }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const planOptions = usePlanOptions();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"admin" | "user">("user");
  const [subscriptionStatus, setSubscriptionStatus] = useState<SubscriptionStatus>("gratuita");
  const [planId, setPlanId] = useState(0);
  const [error, setError] = useState("");
  const create = useMutation({
    mutationFn: () => apiX.adminCreateUser({
      token, name: name.trim(), username: username.trim(),
      email: email.trim(), password, role, subscriptionStatus,
      planId: planId || null,
    }),
    onSuccess: () => {
      setError(""); setOpen(false);
      setName(""); setUsername(""); setEmail(""); setPassword("");
      setRole("user"); setSubscriptionStatus("gratuita"); setPlanId(0);
      queryClient.invalidateQueries({ queryKey: ["admin"] });
      queryClient.invalidateQueries({ queryKey: ["admin-stats"] });
      showNotice("Usuário criado.");
    },
    onError: (e) => setError(errText(e, "Não foi possível criar o usuário.")),
  });
  if (!open) {
    return (
      <button type="button" className={X_PRIMARY} onClick={() => setOpen(true)}>
        <UserPlus size={14} aria-hidden /> Criar usuário
      </button>
    );
  }
  return (
    <form className="rounded-2xl bg-[var(--surface-alt)] p-4"
      onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
      <p className="text-sm font-black">Novo usuário</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className={X_LABEL}>Nome
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)}
            className={X_INPUT} />
        </label>
        <label className={X_LABEL}>Nickname (@)
          <input value={username} maxLength={32} onChange={(e) => setUsername(e.target.value)}
            placeholder="ex.: maria" className={X_INPUT} />
        </label>
        <label className={X_LABEL}>E-mail
          <input type="email" value={email} maxLength={160}
            onChange={(e) => setEmail(e.target.value)} className={X_INPUT} />
        </label>
        <label className={X_LABEL}>Senha inicial
          <input type="password" value={password} autoComplete="new-password"
            onChange={(e) => setPassword(e.target.value)} className={X_INPUT} />
        </label>
        <label className={X_LABEL}>Papel
          <Dropdown ariaLabel="Papel do novo usuário" value={role}
            onChange={(v) => setRole(v as "admin" | "user")}
            className={X_INPUT} options={ROLE_OPTIONS} />
        </label>
        <label className={X_LABEL}>Assinatura
          <Dropdown ariaLabel="Assinatura do novo usuário" value={subscriptionStatus}
            onChange={(v) => setSubscriptionStatus(v as SubscriptionStatus)}
            className={X_INPUT} options={SUBSCRIPTION_OPTIONS} />
        </label>
        <label className={X_LABEL}>Plano
          <Dropdown ariaLabel="Plano do novo usuário" value={planId}
            onChange={(v) => setPlanId(Number(v))}
            className={X_INPUT} options={planOptions} />
        </label>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" className={X_PRIMARY}
          disabled={create.isPending || !name.trim() || !email.trim() || !password}>
          {create.isPending ? "Criando…" : "Criar usuário"}
        </button>
        <button type="button" className={X_GHOST}
          onClick={() => { setOpen(false); setError(""); }}>Cancelar</button>
      </div>
    </form>
  );
}

/* Ações por usuário no admin, enxutas na lista: Editar (tudo dentro:
   dados, @, papel/promover, verificado e registrar pagamento),
   Suspender/Reativar e Apagar conta. Suspender pede motivo e prazo
   (dias ou permanente), que aparecem para a pessoa no login. */
function AdminUserActions({ user: u, showNotice }: {
  user: AdminUserRow & ProfileExtras;
  showNotice: (m: string) => void;
}) {
  const { token, user: me } = useAuth();
  const queryClient = useQueryClient();
  const planOptions = usePlanOptions();
  const [mode, setMode] = useState<"edit" | "payment" | "delete" | "suspend" | null>(null);
  const [name, setName] = useState(u.name);
  const [email, setEmail] = useState(u.email);
  const [username, setUsername] = useState(u.username ?? "");
  const [role, setRole] = useState<"admin" | "user">(u.role);
  const [subscriptionStatus, setSubscriptionStatus] =
    useState<SubscriptionStatus>(u.subscriptionStatus);
  const [planId, setPlanId] = useState(u.planId ?? 0);
  const [verified, setVerifiedState] = useState(Boolean(u.verified));
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<string>("Pix");
  const [note, setNote] = useState("");
  const [months, setMonths] = useState("1");
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [suspendReason, setSuspendReason] = useState("");
  const [suspendKind, setSuspendKind] = useState<"temporaria" | "permanente">("temporaria");
  const [suspendDays, setSuspendDays] = useState("7");
  const [error, setError] = useState("");
  const isMe = u.id === me?.id;
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin"] });
    queryClient.invalidateQueries({ queryKey: ["admin-stats"] });
    queryClient.invalidateQueries({ queryKey: ["auth"] });
    queryClient.invalidateQueries({ queryKey: ["public-members"] });
  };
  const fail = (e: unknown) => setError(errText(e));
  const close = () => { setMode(null); setError(""); setDeleteConfirmed(false); };
  const openEdit = () => {
    setName(u.name); setEmail(u.email); setUsername(u.username ?? "");
    setRole(u.role); setSubscriptionStatus(u.subscriptionStatus);
    setPlanId(u.planId ?? 0); setVerifiedState(Boolean(u.verified));
    setError(""); setMode("edit");
  };
  const saveEdit = useMutation({
    mutationFn: async () => {
      const r = await apiX.adminUpdateUser({
        token, userId: u.id, name: name.trim(), email: email.trim(),
        username: username.trim(), role, subscriptionStatus,
        planId: planId || null,
      });
      if (verified !== Boolean(u.verified)) {
        await apiX.adminSetVerified({ token, userId: u.id, verified });
      }
      return r;
    },
    onSuccess: () => { refresh(); close(); showNotice(`Usuário ${name.trim()} atualizado.`); },
    onError: fail,
  });
  const recordPayment = useMutation({
    mutationFn: () => {
      const amountCents = parseAmountToCents(amount);
      if (!amountCents) throw new Error("Informe o valor do pagamento (ex.: 29,90).");
      return apiX.adminRecordPayment({
        token, userId: u.id, amountCents, method,
        note: note.trim(), months: Math.max(1, Number.parseInt(months, 10) || 1),
        planId: planId || null,
      });
    },
    onSuccess: () => {
      refresh();
      queryClient.invalidateQueries({ queryKey: ["admin-payments"] });
      queryClient.invalidateQueries({ queryKey: ["my-payments"] });
      setAmount(""); setNote(""); setMonths("1"); close();
      showNotice(`Pagamento de ${u.name} registrado.`);
    },
    onError: fail,
  });
  const deleteUser = useMutation({
    mutationFn: () => apiX.adminDeleteUser({ token, userId: u.id }),
    onSuccess: () => { refresh(); close(); showNotice(`Conta de ${u.name} apagada.`); },
    onError: fail,
  });
  const suspendUser = useMutation({
    mutationFn: () => {
      const reason = suspendReason.trim();
      if (reason.length < 3) {
        throw new Error("Informe o motivo da suspensão (ele aparece para a pessoa ao tentar entrar).");
      }
      const days = Number.parseInt(suspendDays, 10);
      if (suspendKind === "temporaria"
          && (!Number.isInteger(days) || days < 1 || days > 3650)) {
        throw new Error("Informe o tempo de suspensão em dias (1 a 3650) ou escolha permanente.");
      }
      return apiX.adminSetUserSuspended({
        token, userId: u.id, suspended: true, reason,
        durationDays: suspendKind === "temporaria" ? days : null,
      });
    },
    onSuccess: (r) => {
      refresh(); close();
      showNotice(r.suspendedUntil
        ? `${u.name} suspenso até ${new Date(r.suspendedUntil).toLocaleDateString("pt-BR")}; sessões encerradas.`
        : `${u.name} suspenso permanentemente; sessões encerradas.`);
    },
    onError: fail,
  });
  const reactivateUser = useMutation({
    mutationFn: () => apiX.adminSetUserSuspended({
      token, userId: u.id, suspended: false,
    }),
    onSuccess: () => { refresh(); setError(""); showNotice(`Conta de ${u.name} reativada.`); },
    onError: fail,
  });
  const suspendDaysNum = Number.parseInt(suspendDays, 10);
  const suspendUntilPreview = suspendKind === "temporaria"
    && Number.isInteger(suspendDaysNum) && suspendDaysNum >= 1
    ? new Date(Date.now() + suspendDaysNum * 24 * 60 * 60 * 1000)
    : null;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={X_GHOST} onClick={openEdit}
          aria-label={`Editar ${u.name}`}>
          <Pencil size={13} aria-hidden /> Editar
        </button>
        {!isMe && (u.suspended ? (
          <button type="button" disabled={reactivateUser.isPending}
            onClick={() => reactivateUser.mutate()}
            aria-label={`Reativar ${u.name}`}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--income)] px-3.5 py-2 text-xs font-extrabold text-[var(--income)] disabled:opacity-60">
            <Play size={13} aria-hidden />
            {reactivateUser.isPending ? "Reativando…" : "Reativar"}
          </button>
        ) : (
          <button type="button"
            onClick={() => {
              setSuspendReason(""); setSuspendKind("temporaria");
              setSuspendDays("7"); setError(""); setMode("suspend");
            }}
            aria-label={`Suspender ${u.name}`}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[var(--expense)] px-3.5 py-2 text-xs font-extrabold text-[var(--expense)]">
            <Pause size={13} aria-hidden /> Suspender
          </button>
        ))}
        {!isMe && (
          <button type="button" className={`${X_GHOST} text-[var(--expense)]`}
            onClick={() => { setError(""); setDeleteConfirmed(false); setMode("delete"); }}
            aria-label={`Apagar conta de ${u.name}`}>
            <Trash2 size={13} aria-hidden /> Apagar conta
          </button>
        )}
      </div>
      {error && mode === null && (
        <p role="alert" className="w-full rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>
      )}
      {mode === "edit" && (
        <Modal title={`Editar usuário: ${u.name}`} onClose={close} wide>
          <form className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => { e.preventDefault(); saveEdit.mutate(); }}>
            <label className={X_LABEL}>Nome
              <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)}
                className={X_INPUT} />
            </label>
            <label className={X_LABEL}>Nickname (@)
              <input value={username} maxLength={32}
                onChange={(e) => setUsername(e.target.value)} className={X_INPUT} />
            </label>
            <label className={`${X_LABEL} sm:col-span-2`}>E-mail
              <input type="email" value={email} maxLength={160}
                onChange={(e) => setEmail(e.target.value)} className={X_INPUT} />
            </label>
            <label className={X_LABEL}>Papel
              <Dropdown ariaLabel={`Papel de ${u.name}`} value={role}
                onChange={(v) => setRole(v as "admin" | "user")}
                className={X_INPUT} options={ROLE_OPTIONS} />
              <span className="mt-1 block text-[11px] font-semibold normal-case tracking-normal text-[var(--dim)]">
                Admin promove a administrador; Usuário rebaixa.
              </span>
            </label>
            <label className={X_LABEL}>Assinatura
              <Dropdown ariaLabel={`Assinatura de ${u.name}`} value={subscriptionStatus}
                onChange={(v) => setSubscriptionStatus(v as SubscriptionStatus)}
                className={X_INPUT} options={SUBSCRIPTION_OPTIONS} />
            </label>
            <label className={X_LABEL}>Plano
              <Dropdown ariaLabel={`Plano de ${u.name}`} value={planId}
                onChange={(v) => setPlanId(Number(v))}
                className={X_INPUT} options={planOptions} />
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 self-end pb-2 text-sm font-bold">
              <input type="checkbox" checked={verified}
                onChange={(e) => setVerifiedState(e.target.checked)}
                aria-label={`Selo de verificado de ${u.name}`}
                className="h-5 w-5 accent-[#D97706]" />
              <BadgeCheck size={15} aria-hidden /> Conta verificada
            </label>
            <div className="rounded-xl bg-[var(--surface-alt)] px-3.5 py-3 sm:col-span-2">
              <p className="text-sm font-bold">Pagamento da assinatura</p>
              <p className="mt-0.5 text-xs font-semibold text-[var(--dim)]">
                Registra um pagamento recebido no histórico da conta.
              </p>
              <button type="button" className={`${X_GHOST} mt-2.5 bg-[var(--surface)]`}
                onClick={() => { setError(""); setPlanId(u.planId ?? 0); setMode("payment"); }}
                aria-label={`Registrar pagamento de ${u.name}`}>
                <Receipt size={13} aria-hidden /> Registrar pagamento
              </button>
            </div>
            {u.suspended && (
              <p className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-bold text-[var(--warn)] sm:col-span-2">
                Conta suspensa
                {u.suspendedReason ? ` — motivo: ${u.suspendedReason}` : ""}
                {u.suspendedUntil
                  ? ` — até ${new Date(u.suspendedUntil).toLocaleDateString("pt-BR")}.`
                  : " — permanente."}
                {" "}Use Reativar na lista para liberar o acesso.
              </p>
            )}
            {error && <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)] sm:col-span-2">{error}</p>}
            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <button type="submit" className={X_PRIMARY}
                disabled={saveEdit.isPending || !name.trim() || !email.trim()}>
                {saveEdit.isPending ? "Salvando…" : "Salvar alterações"}
              </button>
              <button type="button" className={X_GHOST} onClick={close}>Cancelar</button>
            </div>
          </form>
        </Modal>
      )}
      {mode === "suspend" && (
        <Modal title={`Suspender: ${u.name}`} onClose={close}>
          <form className="grid gap-3"
            onSubmit={(e) => { e.preventDefault(); suspendUser.mutate(); }}>
            <p className="text-sm font-semibold text-[var(--dim)]">
              As sessões da conta são encerradas na hora. Ao tentar entrar,
              a pessoa vê o motivo e o tempo da suspensão.
            </p>
            <label className={X_LABEL}>Motivo da suspensão
              <textarea value={suspendReason} maxLength={300} rows={3}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="Ex.: uso indevido da conta; fale com o suporte."
                aria-label={`Motivo da suspensão de ${u.name}`}
                className={X_INPUT} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={X_LABEL}>Tempo de suspensão
                <Dropdown ariaLabel="Tempo de suspensão" value={suspendKind}
                  onChange={(v) => setSuspendKind(v as "temporaria" | "permanente")}
                  className={X_INPUT}
                  options={[
                    { value: "temporaria", label: "Temporária (dias)" },
                    { value: "permanente", label: "Permanente" },
                  ]} />
              </label>
              {suspendKind === "temporaria" && (
                <label className={X_LABEL}>Dias suspenso
                  <input value={suspendDays} inputMode="numeric"
                    onChange={(e) => setSuspendDays(e.target.value.replace(/[^\d]/g, ""))}
                    aria-label="Dias de suspensão"
                    className={`${X_INPUT} num`} />
                </label>
              )}
            </div>
            <p className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-xs font-bold text-[var(--dim)]">
              {suspendKind === "permanente"
                ? "Suspensão permanente: só volta se você reativar a conta na lista."
                : suspendUntilPreview
                  ? `Acesso volta sozinho em ${suspendUntilPreview.toLocaleDateString("pt-BR")} (${suspendDaysNum} dia${suspendDaysNum === 1 ? "" : "s"}).`
                  : "Informe quantos dias a conta fica suspensa."}
            </p>
            {error && <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={suspendUser.isPending}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--expense)] px-4 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
                <Pause size={14} aria-hidden />
                {suspendUser.isPending ? "Suspendendo…" : "Suspender conta"}
              </button>
              <button type="button" className={X_GHOST} onClick={close}>Cancelar</button>
            </div>
          </form>
        </Modal>
      )}
      {mode === "payment" && (
        <Modal title={`Registrar pagamento: ${u.name}`} onClose={close}>
          <form className="grid gap-3"
            onSubmit={(e) => { e.preventDefault(); recordPayment.mutate(); }}>
            <p className="text-sm font-semibold text-[var(--dim)]">
              Registra o pagamento no histórico da assinatura
              {u.planName ? ` (plano atual: ${u.planName})` : " — escolha o plano abaixo para liberar os recursos"}.
            </p>
            <label className={X_LABEL}>Plano liberado pelo pagamento
              <Dropdown ariaLabel="Plano liberado pelo pagamento" value={planId}
                onChange={(v) => setPlanId(Number(v))}
                className={X_INPUT} options={planOptions} />
            </label>
            <label className={X_LABEL}>Valor (R$)
              <input value={amount} inputMode="decimal"
                onChange={(e) => setAmount(e.target.value)}
                placeholder="29,90" className={`${X_INPUT} num`} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={X_LABEL}>Forma de pagamento
                <Dropdown ariaLabel="Forma de pagamento" value={method}
                  onChange={setMethod} className={X_INPUT}
                  options={PAYMENT_METHODS.map((m) => ({ value: m, label: m }))} />
              </label>
              <label className={X_LABEL}>Meses pagos
                <input value={months} inputMode="numeric"
                  onChange={(e) => setMonths(e.target.value.replace(/[^\d]/g, ""))}
                  className={`${X_INPUT} num`} />
              </label>
            </div>
            <label className={X_LABEL}>Observação (opcional)
              <input value={note} maxLength={200}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ex.: Pix recebido em 20/12" className={X_INPUT} />
            </label>
            {error && <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={X_PRIMARY} disabled={recordPayment.isPending}>
                {recordPayment.isPending ? "Registrando…" : "Registrar pagamento"}
              </button>
              <button type="button" className={X_GHOST} onClick={openEdit}>Voltar ao Editar</button>
            </div>
          </form>
        </Modal>
      )}
      {mode === "delete" && (
        <Modal title={`Apagar conta: ${u.name}`} onClose={close}>
          <p className="text-sm font-semibold text-[var(--dim)]">
            Isso apaga a conta de <strong className="text-[var(--text)]">{u.name}</strong>
            {u.username ? ` (@${u.username})` : ""} e todos os dados dela
            (lançamentos, caixinhas, tickets e perfil). Não tem volta.
          </p>
          <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-sm font-bold">
            <input type="checkbox" checked={deleteConfirmed}
              onChange={(e) => setDeleteConfirmed(e.target.checked)}
              aria-label={`Confirmo apagar a conta de ${u.name}`}
              className="mt-0.5 h-5 w-5 shrink-0 accent-[#B91C1C]" />
            <span>Confirmo que quero apagar esta conta e todos os dados dela.</span>
          </label>
          {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" disabled={deleteUser.isPending || !deleteConfirmed}
              onClick={() => deleteUser.mutate()}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[var(--expense)] px-4 py-2 text-xs font-black text-[var(--on-expense)] disabled:opacity-60">
              <Trash2 size={14} aria-hidden />
              {deleteUser.isPending ? "Apagando…" : "Apagar conta para sempre"}
            </button>
            <button type="button" className={X_GHOST} onClick={close}>Cancelar</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function AdminPanel({ section, sub, onSub, showNotice, initialTicketId = null }: { section: AdminSection; sub: string; onSub: (sub: string) => void; showNotice: (m: string) => void; initialTicketId?: number | null }) {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [maxUsers, setMaxUsers] = useState(1);

  const overview = useQuery({
    queryKey: ["admin", user?.id],
    queryFn: () => api.adminOverview({ token }),
  });
  const data = overview.data;

  useEffect(() => {
    if (data) {
      setRegistrationOpen(data.registrationOpen);
      setMaxUsers(data.maxUsers);
    }
  }, [data?.registrationOpen, data?.maxUsers]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["admin"] });
    queryClient.invalidateQueries({ queryKey: ["auth"] });
  };
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Não foi possível concluir.");

  const saveSettings = useMutation({
    mutationFn: () => api.adminUpdateRegistration({ token, registrationOpen, maxUsers }),
    onSuccess: () => { setError(""); refresh(); showNotice("Configuração de registros salva."); },
    onError: fail,
  });
  const setMask = useMutation({
    mutationFn: (masked: boolean) => api.adminSetPublicMask({ token, masked }),
    onSuccess: (_r, masked) => {
      setError(""); refresh();
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      showNotice(masked
        ? "Valores mascarados na visão pública (visitante vê •••)."
        : "Valores visíveis na visão pública de novo.");
    },
    onError: fail,
  });
  const setPublicView = useMutation({
    mutationFn: (enabled: boolean) => api.adminSetPublicView({ token, enabled }),
    onSuccess: (_r, enabled) => {
      setError(""); refresh();
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      showNotice(enabled
        ? "Visão pública ligada: visitante vê o painel somente leitura."
        : "Visão pública desligada: só entra quem tem login.");
    },
    onError: fail,
  });
  const setMaintenance = useMutation({
    mutationFn: (enabled: boolean) => api.adminSetMaintenance({ token, enabled }),
    onSuccess: (_r, enabled) => {
      setError(""); refresh();
      showNotice(enabled
        ? "Modo manutenção ligado: só você (admin) usa o painel."
        : "Modo manutenção desligado: painel liberado.");
    },
    onError: fail,
  });
  if (overview.isPending) return <p className="py-16 text-center text-sm text-[var(--dim)]">Carregando o painel admin…</p>;
  if (overview.error || !data) {
    return (
      <ErrorCard title="Não foi possível carregar o painel admin."
        onRetry={() => overview.refetch()} />
    );
  }

  const busy = saveSettings.isPending;

  return (
    <div className="space-y-6">
      {section === "configuracoes" && (
      <section aria-label="Registros e acessos" className="card min-w-0 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-[var(--brand)]" />
          <h2 className="text-lg font-black tracking-tight">Registros e acessos</h2>
          <span className="num ml-auto text-xs font-semibold text-[var(--dim)]">
            {data.users.length} de {data.maxUsers} conta{data.maxUsers === 1 ? "" : "s"}
          </span>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Por padrão só existe 01 conta (a sua, de administrador) e ninguém mais consegue se registrar.
          Abra os registros e aumente o limite quando quiser liberar acesso para outra pessoa.
        </p>

        <div className="mt-4 flex flex-wrap items-end gap-4">
          <label className="flex cursor-pointer items-center gap-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3">
            <input type="checkbox" checked={registrationOpen}
              onChange={(e) => setRegistrationOpen(e.target.checked)}
              aria-label="Permitir novos registros" className="h-5 w-5 accent-[#D97706]" />
            <span className="text-sm font-black">
              {registrationOpen ? "Registros abertos" : "Registros fechados"}
              <span className="block text-xs font-semibold text-[var(--dim)]">
                {registrationOpen ? "Novas contas podem ser criadas até o limite." : "Ninguém novo consegue se registrar."}
              </span>
            </span>
          </label>
          <label className="block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
            Limite de contas
            <input {...FIELDS.adminUpdateRegistration.maxUsers} aria-label="Limite de contas"
              value={maxUsers}
              onChange={(e) => setMaxUsers(Math.max(1, Number(e.target.value) || 1))}
              className="num mt-1 w-28 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base font-semibold text-[var(--text)] outline-none focus:border-[var(--brand)]" />
          </label>
          <button type="button" disabled={busy} onClick={() => saveSettings.mutate()}
            className="rounded-full bg-[var(--accent)] px-5 py-3 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
            {saveSettings.isPending ? "Salvando…" : "Salvar"}
          </button>
        </div>
        {registrationOpen && data.users.length >= maxUsers && (
          <p className="mt-3 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-xs font-bold text-[var(--warn)]">
            Atenção: o limite atual ({maxUsers}) já foi atingido — aumente o limite para liberar um novo registro.
          </p>
        )}
      </section>
      )}

      {section === "configuracoes" && (
      <section aria-label="Modo manutenção" className="card min-w-0 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <Wrench size={18} className="text-[var(--brand)]" />
          <h2 className="text-lg font-black tracking-tight">Modo manutenção</h2>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Ligue durante ajustes: só você (admin) continua usando o painel;
          os demais veem a tela de manutenção com a mensagem configurada
          na seção Geral desta mesma página.
        </p>
        <label className="mt-4 flex w-full max-w-full cursor-pointer items-center gap-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3">
          <input type="checkbox" checked={data.maintenanceEnabled}
            disabled={setMaintenance.isPending}
            onChange={(e) => setMaintenance.mutate(e.target.checked)}
            aria-label="Ligar o modo manutenção" className="h-5 w-5 shrink-0 accent-[#D97706]" />
          <span className="min-w-0 flex-1 break-words text-sm font-black">
            <span className="inline-flex items-center gap-1.5">
              <Wrench size={15} aria-hidden />
              {data.maintenanceEnabled ? "Modo manutenção ligado" : "Modo manutenção desligado"}
            </span>
            <span className="block text-xs font-semibold text-[var(--dim)]">
              {data.maintenanceEnabled
                ? "Só você (admin) usa o painel; os demais veem a tela de manutenção."
                : "Ligue para bloquear o acesso de todos, menos o seu, durante ajustes."}
            </span>
          </span>
        </label>
      </section>
      )}

      {section === "configuracoes" && (
        <SiteSettingsSection site={data.site} showNotice={showNotice} />
      )}

      {section === "visao" && (
        <>
          <AdminBroadcastSection showNotice={showNotice} />
          <StatsSection />
        </>
      )}

      {section === "usuarios" && (
      <section aria-label="Usuários" className="card min-w-0 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <Users size={18} className="text-[var(--brand)]" />
          <h2 className="text-lg font-black tracking-tight">Usuários</h2>
        </div>
        {error && <p role="alert" className="mt-3 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">{error}</p>}
        <div className="mt-3">
          <AdminCreateUserForm showNotice={showNotice} />
        </div>
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {data.users.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-2 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                  <span className="break-words">{u.name}</span>
                  {u.username && <span className="text-[var(--brand)]">@{u.username}</span>}
                  {u.id === user?.id && <span className="text-[11px] font-extrabold text-[var(--dim)]">(você)</span>}
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${u.role === "admin" ? "bg-[var(--brand-soft)] text-[var(--brand)]" : "bg-[var(--surface-alt)] text-[var(--dim)]"}`}>
                    {u.role === "admin" ? "admin" : "usuário"}
                  </span>
                  {(u as typeof u & ProfileExtras).verified && <VerifiedBadge />}
                  {u.suspended && (
                    <span className="rounded-full bg-[var(--expense)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--on-expense)]">suspenso</span>
                  )}
                </p>
                <p className="break-words text-xs text-[var(--dim)]">
                  {u.email} · desde {new Date(u.createdAt).toLocaleDateString("pt-BR")} ·{" "}
                  <span className="num">{u.transactionCount}</span> lançamento{u.transactionCount === 1 ? "" : "s"}
                  {" · assinatura "}{SUBSCRIPTION_LABELS[u.subscriptionStatus].toLowerCase()}
                  {u.planName ? ` · plano ${u.planName}` : ""}
                </p>
                {u.suspended && (
                  <p className="mt-1 break-words text-xs font-bold text-[var(--expense)]">
                    Suspenso{u.suspendedReason ? `: ${u.suspendedReason}` : ""}
                    {u.suspendedUntil
                      ? ` · até ${new Date(u.suspendedUntil).toLocaleDateString("pt-BR")}`
                      : " · permanente"}
                  </p>
                )}
              </div>
              <AdminUserActions user={u as typeof u & ProfileExtras} showNotice={showNotice} />
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[11px] text-[var(--dim)]">
          Cada conta enxerga apenas os próprios lançamentos, categorias e orçamentos. Tudo fica dentro do Editar; fora, só Suspender/Reativar e Apagar conta. Suspender pede motivo e prazo (dias ou permanente), encerra as sessões na hora e o motivo aparece para a pessoa ao tentar entrar.
        </p>
      </section>
      )}

      {section === "configuracoes" && (
      <section aria-label="Visão pública" className="card min-w-0 p-4 sm:p-5">
        <div className="flex items-center gap-2">
          <Eye size={18} className="text-[var(--brand)]" />
          <h2 className="text-lg font-black tracking-tight">Visão pública</h2>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          Chave geral do site. Desligada (padrão), ninguém vê nada sem
          login, mesmo quem deixou os gastos públicos. Ligada, a página
          inicial lista só as contas que optaram por gastos públicos
          ({data.users.filter((u) => u.publicExpenses && !u.suspended).length}{" "}
          agora) e o visitante vê o painel escolhido, somente leitura.
          Cada conta decide a própria máscara; a máscara geral abaixo
          esconde os valores de todos os painéis públicos.
        </p>
        <label className="mt-4 flex w-full max-w-full cursor-pointer items-center gap-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3">
          <input type="checkbox" checked={data.publicViewEnabled}
            disabled={setPublicView.isPending}
            onChange={(e) => setPublicView.mutate(e.target.checked)}
            aria-label="Ligar a visão pública" className="h-5 w-5 shrink-0 accent-[#D97706]" />
          <span className="min-w-0 flex-1 break-words text-sm font-black">
            {data.publicViewEnabled ? "Visão pública do site ligada" : "Visão pública do site desligada"}
            <span className="block text-xs font-semibold text-[var(--dim)]">
              {data.publicViewEnabled
                ? "Visitante sem login vê quem optou por gastos públicos."
                : "Sem login, ninguém vê painel algum. É o modo seguro."}
            </span>
          </span>
        </label>
        <label className="mt-2 flex w-full max-w-full cursor-pointer items-center gap-3 rounded-xl bg-[var(--surface-alt)] px-4 py-3">
          <input type="checkbox" checked={data.publicMaskValues}
            disabled={setMask.isPending}
            onChange={(e) => setMask.mutate(e.target.checked)}
            aria-label="Mascarar valores na visão pública" className="h-5 w-5 shrink-0 accent-[#D97706]" />
          <span className="min-w-0 flex-1 break-words text-sm font-black">
            {data.publicMaskValues ? "Máscara geral ligada" : "Máscara geral desligada"}
            <span className="block text-xs font-semibold text-[var(--dim)]">
              {data.publicMaskValues
                ? "Todos os painéis públicos mostram •••, mesmo sem máscara própria. Com máscara, o visitante também não recebe descrições nem nomes de categorias, caixinhas e cartões — só datas, tipo, situação, forma de pagamento e contagens."
                : "Vale a máscara de cada conta que deixou os gastos públicos."}
            </span>
          </span>
        </label>
      </section>
      )}

      {section === "configuracoes" && (
        <BackupSection showNotice={showNotice} />
      )}

      {section === "financeiro" && sub === "assinaturas" && (
        <SubscriptionsSection users={data.users} showNotice={showNotice} />
      )}

      {section === "financeiro" && sub === "pagamentos" && <AdminPaymentsSection />}

      {section === "comercio" && <CommerceSections showNotice={showNotice} sub={sub} />}

      {section === "tickets" && <AdminTicketsSection showNotice={showNotice} initialTicketId={initialTicketId} sub={sub} />}

      {section === "conteudo" && <AdminContentSections showNotice={showNotice} sub={sub} onSub={onSub} />}

      {section === "denuncias" && <AdminReportsSection showNotice={showNotice} />}

      {section === "console" && <AuditConsole />}
    </div>
  );
}

/* ---------------- Raiz: painel público, login sob demanda ----------------
   Sem nenhuma conta, mostra a criação do administrador. Depois disso, a
   página inicial é o painel (visualização pública somente leitura para
   quem não entrou) e o login aparece como modal ao tentar escrever. */

export function App() {
  const queryClient = useQueryClient();
  // Sessão no cookie httpOnly: "sessao" é só o sentinela de logado.
  // Um token antigo no localStorage (versão anterior) é enviado uma
  // vez para o servidor transformar em cookie, e depois apagado.
  const [token, setToken] = useState<string>(() => {
    try { return localStorage.getItem(TOKEN_KEY) ?? "sessao"; } catch { return "sessao"; }
  });
  const [loginOpen, setLoginOpen] = useState(false);

  // ?view=admin (botão "Painel admin" em segunda aba no desktop): a
  // intenção é guardada aqui e o parâmetro sai da barra de endereço
  // assim que o app abre — para admin, conta comum e deslogado.
  // Quem decide a tela é o login: admin entra no admin com URL limpa
  // (inclusive se logar depois, na tela de entrada); conta comum cai
  // na página de erro 404 genérica, sem revelar que existe admin,
  // para não ficar tentando; deslogado vê a tela de login.
  const [adminViewRequested] = useState(
    () => new URLSearchParams(window.location.search).get("view") === "admin");
  // "Voltar ao painel" na tela 404 dispensa o pedido e abre o painel
  // normal, sem recarregar e sem o parâmetro voltar à URL.
  const [adminRequestDismissed, setAdminRequestDismissed] = useState(false);
  const adminRequested = adminViewRequested && !adminRequestDismissed;
  useEffect(() => {
    if (adminViewRequested) removeUrlParam("view");
  }, [adminViewRequested]);

  // Endereço desconhecido (ex.: /qualquer-coisa): a Vercel entrega esta
  // mesma página para todo caminho fora de /api, então quem decide é o
  // cliente — mostra a página de erro 404 sem nem chamar a API.
  const unknownPath = !isKnownPath(window.location.pathname);
  // Páginas legais públicas: legíveis sem login e sem chamar a API,
  // inclusive com o site em manutenção ou registros fechados.
  const legalPage = legalPageFromPath(window.location.pathname);

  const auth = useQuery({
    queryKey: ["auth", token],
    queryFn: () => api.getAuthState(token ? { token } : {}),
    enabled: !unknownPath && !legalPage,
  });

  // Dashboard do mês atual em paralelo com a autenticação (antes ele só
  // começava depois dela, somando as duas esperas). Mesma chave que o
  // Panel usa, então ele reaproveita esta busca sem repetir a chamada.
  const initialMonth = currentMonth();
  useQuery({
    queryKey: ["dashboard", token ? "auth" : "publico", initialMonth],
    queryFn: () => api.getDashboard(token ? { token, month: initialMonth } : { month: initialMonth }),
    enabled: !unknownPath && !legalPage,
  });

  useEffect(() => {
    const name = auth.data?.site?.siteName;
    const description = auth.data?.site?.siteDescription;
    if (name) document.title = description ? `${name} — ${description}` : name;
  }, [auth.data?.site?.siteName, auth.data?.site?.siteDescription]);

  // Conta trocou/saiu (detectado ao voltar para a aba ou por outra
  // aba): apaga todo o cache menos a própria autenticação.
  const prevAuthUserId = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (!auth.data) return;
    const currentId = auth.data.user?.id ?? null;
    if (prevAuthUserId.current !== undefined
      && prevAuthUserId.current !== currentId) {
      queryClient.removeQueries({
        predicate: (q) => q.queryKey[0] !== "auth",
      });
    }
    prevAuthUserId.current = currentId;
  }, [auth.data, queryClient]);

  // Travas anti-loop da sessão: pedidos disparados antes do login
  // podem falhar logo depois dele (cookie trocou no meio do caminho)
  // e o aviso de "sessão expirada" deles não pode derrubar o login
  // que acabou de acontecer nem limpar o cache em rajada — era um
  // dos caminhos para a tela ficar carregando sem fim.
  const lastAuthedAtRef = useRef(0);
  const lastExpiredHandledAtRef = useRef(0);

  const signalAuthChange = (kind: "login" | "logout") => {
    try {
      localStorage.setItem("pf-auth-event", `${kind}:${Date.now()}`);
    } catch { /* sem storage */ }
  };

  const onAuthed = () => {
    lastAuthedAtRef.current = Date.now();
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* ok */ }
    signalAuthChange("login");
    setToken("sessao");
    setLoginOpen(false);
    // Troca de conta: limpa TODO o cache. As chaves não levam o id do
    // usuário (["dashboard", "auth", mês]), então só invalidar auth/
    // dashboard deixava caixinhas, tickets etc. da conta anterior na
    // tela até o refetch — ou para sempre, se a query não remontasse.
    queryClient.clear();
  };

  const logout = async () => {
    // Aguarda o servidor encerrar a sessão (e limpar o cookie) antes
    // de soltar o token local: limpar antes permitia um login novo
    // correr em paralelo e a resposta do logout apagar o cookie novo.
    try { await api.logout({ token }); } catch { /* sai mesmo assim */ }
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* ok */ }
    signalAuthChange("logout");
    setToken("");
    queryClient.clear();
  };

  // Outra aba saiu/entrou (ou a sessão expirou): esta aba não pode
  // continuar mostrando o cache da conta anterior. storage avisa
  // login/logout de outra aba; visibility confere ao voltar para a
  // aba; pf-session-expired vem de um 401/sessão expirada da API.
  useEffect(() => {
    const dropSessionCache = () => {
      queryClient.clear();
      setToken((current) => (current ? "sessao" : current));
      void queryClient.invalidateQueries({ queryKey: ["auth"] });
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === "pf-auth-event" && e.newValue) dropSessionCache();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void queryClient.invalidateQueries({ queryKey: ["auth"] });
      }
    };
    const onExpired = () => {
      const now = Date.now();
      // Logo após entrar, "expirada" é quase sempre pedido velho de
      // antes do login falhando atrasado — ignorar por 10 s. E no
      // máximo uma limpeza a cada 5 s: sem isso, pedidos em paralelo
      // falhando juntos reiniciavam a tela de carregamento em loop.
      if (now - lastAuthedAtRef.current < 10_000) return;
      if (now - lastExpiredHandledAtRef.current < 5_000) return;
      lastExpiredHandledAtRef.current = now;
      queryClient.clear();
      setToken("");
      void queryClient.invalidateQueries({ queryKey: ["auth"] });
    };
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pf-session-expired", onExpired);
    return () => {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pf-session-expired", onExpired);
    };
  }, [queryClient]);

  // Migração concluída (servidor gravou o cookie): apaga o token
  // antigo do navegador e passa a usar só o sentinela.
  useEffect(() => {
    if (auth.data?.user && token && token !== "sessao") {
      try { localStorage.removeItem(TOKEN_KEY); } catch { /* ok */ }
      setToken("sessao");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.data?.user?.id]);

  if (legalPage) {
    return (
      <Suspense fallback={(
        <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
          <div className="mx-auto w-full max-w-3xl px-4 pt-8 sm:px-6">
            <PanelSkeleton label="Carregando a página" />
          </div>
        </div>
      )}>
        <LegalPage kind={legalPage} />
      </Suspense>
    );
  }

  if (unknownPath) {
    return <ErrorScreen kind="nao-encontrado" />;
  }

  if (auth.isPending) {
    return (
      <AuthLoading onRetry={() => {
        // Cancela a tentativa pendurada e busca de novo do zero.
        void queryClient.cancelQueries({ queryKey: ["auth"] })
          .then(() => auth.refetch());
      }} />
    );
  }

  if (auth.isError || !auth.data) {
    return <ErrorScreen kind="carregamento" onRetry={() => auth.refetch()} />;
  }

  const { user, isFirstSetup, canRegister, publicViewEnabled, maintenanceEnabled, site } = auth.data;
  if (isFirstSetup) {
    return <AuthScreen isFirstSetup canRegister={canRegister} onAuthed={onAuthed} site={site} />;
  }

  // Pediu o admin (?view=admin) mas a conta não é admin: 404 em tela
  // cheia, igual ao de endereço desconhecido — nada na tela revela
  // que existe área de administração. Vale também para quem logou
  // agora vindo da tela de entrada com esse pedido.
  if (adminRequested && user && user.role !== "admin") {
    return (
      <ErrorScreen kind="nao-encontrado"
        onHome={() => setAdminRequestDismissed(true)} />
    );
  }

  // Modo manutenção: usuário comum logado vê só a tela de manutenção
  // (a API também recusa as ações dele). O admin segue normalmente.
  if (maintenanceEnabled && user && user.role !== "admin") {
    return (
      <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
        <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-3 py-6 sm:px-4 sm:py-10">
          <section className="hero-panel overflow-hidden rounded-[calc(var(--radius)+8px)] px-5 py-6 shadow-lg sm:px-6 sm:py-7">
            <BrandName size={52} name={site.siteName} />
            <h1 className="mt-2 break-words text-[1.7rem] font-black leading-tight tracking-tight sm:text-3xl">
              Em manutenção.
            </h1>
            <p className="mt-2 text-sm opacity-90">
              {site.maintenanceMessage}
            </p>
          </section>
          <button type="button" onClick={logout}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] py-3.5 text-sm font-black">
            <LogOut size={15} aria-hidden /> Sair
          </button>
          <LegalFooter className="mt-6" />
        </main>
      </div>
    );
  }

  // Em manutenção, o login continua disponível para o
  // administrador entrar e desligar. Quem pediu o admin deslogado
  // também cai no login (mesmo com visão pública ligada): ao
  // entrar, admin vai ao admin e conta comum, ao 404.
  if (!user && (maintenanceEnabled || adminRequested)) {
    return (
      <AuthScreen isFirstSetup={false} canRegister={canRegister}
        onAuthed={onAuthed} maintenance={maintenanceEnabled} site={site} />
    );
  }

  // Visão pública desligada e sem sessão: página pública
  // profissional (identidade, recursos, planos, segurança), sem
  // nenhum dado do painel. Entrar continua no modal de sempre.
  if (!user && !publicViewEnabled) {
    return (
      <>
        <Suspense fallback={(
          <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
            <div className="mx-auto w-full max-w-5xl px-4 pt-8 sm:px-6">
              <PanelSkeleton label="Carregando a página inicial" />
            </div>
          </div>
        )}>
          <PublicSite siteName={site.siteName}
            siteDescription={site.siteDescription}
            canRegister={canRegister}
            onLogin={() => setLoginOpen(true)} />
        </Suspense>
        {loginOpen && (
          <LoginModal canRegister={canRegister} onAuthed={onAuthed}
            onClose={() => setLoginOpen(false)} />
        )}
      </>
    );
  }

  // Token guardado mas inválido/expirado: trata como visitante.
  const sessionToken = user ? token : "";

  return (
    <PrivacyProvider>
    <AuthContext.Provider
      value={{
        token: sessionToken,
        user,
        canRegister,
        site,
        logout,
        requireLogin: () => setLoginOpen(true),
      }}
    >
      <Panel adminViewRequested={adminRequested} />
      {loginOpen && !user && (
        <LoginModal canRegister={canRegister} onAuthed={onAuthed} onClose={() => setLoginOpen(false)} />
      )}
    </AuthContext.Provider>
    </PrivacyProvider>
  );
}

function PrivacyProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(hideValuesFlag);
  const toggle = () => {
    setHidden((prev) => {
      hideValuesFlag = !prev;
      try { localStorage.setItem("pf-hide-values", hideValuesFlag ? "1" : "0"); } catch { /* ok */ }
      return hideValuesFlag;
    });
  };
  return (
    <PrivacyContext.Provider value={{ hidden, toggle }}>
      {children}
    </PrivacyContext.Provider>
  );
}
