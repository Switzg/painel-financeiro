/* Telas novas do Meryw (planos, dividir conta, assinaturas
   detectadas, simulador, viagens e importação por foto/arquivo).

   Autocontidas de propósito: NÃO importam de App.tsx (evita ciclo);
   helpers pequenos são replicados aqui e o modal segue o mesmo
   desenho do Modal do App (portal no body, folha no celular).
   Cada diálogo recebe token + showNotice/onClose opcionais; sem
   onClose, rende como cartão embutido em vez de modal. */
import {
  useEffect, useMemo, useRef, useState,
  type FormEvent, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDownRight, ArrowUpRight, Camera, Check, Clock, Crown,
  Droplets, EyeOff, FileUp, Hourglass, Lock, Pencil, PiggyBank,
  Plane, Plus, Receipt, Repeat, ShieldCheck, Sparkles, Sun,
  Thermometer, Trash2, TreePine, Users, Wallet, X,
} from "lucide-react";
import {
  apiX,
  type EntitlementKey, type InsightsOut, type PaymentMethod,
  type RedeemCodeOut, type SplitOut, type TripOut,
} from "./api";
import {
  applyMapping, isMappingComplete, parseImportFile, parseMoneyToCents,
  parseReceiptText,
  type ColumnMapping, type ImportParseResult, type ImportRow,
} from "./importers";
import {
  simulateBudgetImpact, simulateDebtPayoff, simulateGoal,
  simulateInstallmentPurchase,
} from "../server/phase3";

export type FeatureDialogProps = {
  token: string;
  showNotice?: (msg: string) => void;
  onClose?: () => void;
  /** Abre a tela de planos (botão nas telas bloqueadas pelo plano). */
  onOpenPlans?: () => void;
};

export type FeatureCategory = { id: number; name: string; type: "receita" | "despesa" };

/* ------------------------------------------------------------------ */
/* Helpers locais (replicados do App para não criar ciclo)             */
/* ------------------------------------------------------------------ */

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatBRL = (cents: number): string => brl.format(cents / 100);

/** "1.234,56" -> 123456; null se inválido ou <= 0. */
function parseAmountInput(raw: string): number | null {
  const cents = parseMoneyToCents(raw);
  return cents !== null && cents > 0 ? cents : null;
}
const centsToInput = (cents: number): string =>
  (cents / 100).toFixed(2).replace(".", ",");

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dateLabelBR(iso: string | null | undefined): string {
  if (!iso) return "—";
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("pt-BR");
}
const errMsg = (e: unknown, fallback: string): string =>
  e instanceof Error ? e.message : fallback;

const inputCls = "mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-sm font-semibold text-[var(--text)] outline-none focus:border-[var(--brand)]";
const labelCls = "block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]";
const btnPrimary = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60 max-sm:grow lg:min-h-0";
const btnGhost = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2.5 text-sm font-extrabold text-[var(--text)] hover:border-[var(--brand)] disabled:opacity-60 max-sm:grow lg:min-h-0";

function ErrorBox({ message }: { message: string }) {
  return (
    <p role="alert" className="rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">
      {message}
    </p>
  );
}
function OkBox({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="rounded-lg bg-[var(--brand-soft)] px-3 py-2.5 text-sm font-bold text-[var(--brand)]">
      {children}
    </p>
  );
}
function Loading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 py-2">
      <div className="skeleton h-24" aria-hidden />
      <div className="skeleton h-40" aria-hidden />
      <span className="sr-only">{label}</span>
    </div>
  );
}

/* Modal no mesmo desenho do App (portal, folha no celular, Esc e
   clique fora fecham, rolagem do fundo travada). Mesmo padrão de
   foco do Modal do App: pilha de modais (Esc/Tab só no do topo),
   armadilha de foco dentro do painel e foco restaurado ao fechar.
   Sem onClose, vira cartão embutido para poder morar numa página. */
const shellStack: symbol[] = [];
function Shell({ title, onClose, wide = false, children }: {
  title: string; onClose?: () => void; wide?: boolean; children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const idRef = useRef(Symbol("shell"));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const hasOnClose = Boolean(onClose);
  useEffect(() => {
    if (!hasOnClose) return;
    const id = idRef.current;
    shellStack.push(id);
    const prevOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (shellStack[shellStack.length - 1] !== id) return;
      if (e.key === "Escape") { onCloseRef.current?.(); return; }
      if (e.key !== "Tab" || !panelRef.current) return;
      const focusable = [...panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      )].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusable.length === 0) { e.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      const idx = shellStack.indexOf(id);
      if (idx >= 0) shellStack.splice(idx, 1);
      if (shellStack.length === 0) document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, [hasOnClose]);

  if (!onClose) {
    return (
      <section aria-label={title} className="card min-w-0 p-4 sm:p-5">
        <h2 className="mb-3 text-lg font-black tracking-tight">{title}</h2>
        {children}
      </section>
    );
  }
  return createPortal(
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 p-0 sm:items-center sm:p-4"
      role="dialog" aria-modal="true" aria-label={title}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panelRef} tabIndex={-1}
        className={`modal-panel flex max-h-[94dvh] w-full ${wide ? "max-w-3xl" : "max-w-lg"} flex-col overflow-hidden rounded-t-3xl bg-[var(--surface)] text-[var(--text)] sm:rounded-3xl`}>
        <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3 sm:px-5">
          <h2 className="min-w-0 flex-1 truncate text-lg font-black tracking-tight">{title}</h2>
          <button type="button" aria-label="Fechar" onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--surface-alt)]">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-2 sm:px-5 sm:pb-5">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* Gate por plano: pergunta ao servidor (featureAccess) antes de
   mostrar a tela. Negado -> explicação + caminho para os planos. */
function useFeatureGate(token: string, feature: EntitlementKey) {
  return useQuery({
    queryKey: ["feature-access", feature],
    queryFn: () => apiX.featureAccess({ token, feature }),
    staleTime: 60_000,
  });
}

function GateView({ token, feature, featureLabel, onOpenPlans, children }: {
  token: string; feature: EntitlementKey; featureLabel: string;
  onOpenPlans?: () => void; children: ReactNode;
}) {
  const gate = useFeatureGate(token, feature);
  if (gate.isPending) return <Loading label={`Conferindo seu plano…`} />;
  if (gate.isError) {
    return (
      <div className="space-y-3">
        <ErrorBox message={errMsg(gate.error, "Não foi possível conferir seu plano.")} />
        <button type="button" className={btnGhost} onClick={() => void gate.refetch()}>
          Tentar de novo
        </button>
      </div>
    );
  }
  if (!gate.data.allowed) {
    return (
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--amber-soft)] p-5 text-center">
        <Lock size={26} className="mx-auto text-[var(--amber)]" aria-hidden />
        <p className="mt-2 text-base font-black">{featureLabel} é um recurso de plano pago</p>
        <p className="mx-auto mt-1 max-w-sm text-sm font-semibold text-[var(--dim)]">
          Seu plano atual não libera este recurso. Veja os planos e ative
          com uma licença ou cupom para usar.
          {(feature === "simulador" || feature === "importar_foto") && (
            <> Sendo honesto: este é um recurso que roda no seu aparelho
            ({feature === "simulador" ? "o cálculo" : "a leitura da foto (OCR)"}),
            então o plano trava a tela do aplicativo — não é uma trava no
            servidor.</>
          )}
        </p>
        {onOpenPlans && (
          <button type="button" className={`${btnPrimary} mt-4`} onClick={onOpenPlans}>
            <Crown size={16} /> Ver planos
          </button>
        )}
      </div>
    );
  }
  return <>{children}</>;
}

/* ------------------------------------------------------------------ */
/* 1) Planos: comparativo + campo único cupom/licença                  */
/* ------------------------------------------------------------------ */

export function PlansDialog({ token, showNotice, onClose }: FeatureDialogProps) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState("");
  const [planId, setPlanId] = useState<number | 0>(0);
  const [result, setResult] = useState<RedeemCodeOut | null>(null);
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const codeRef = useRef<HTMLInputElement>(null);

  const my = useQuery({
    queryKey: ["my-plan"],
    queryFn: () => apiX.myPlan({ token }),
  });

  const redeem = useMutation({
    mutationFn: () => apiX.redeemCode({
      token, code: code.trim(), planId: planId || undefined,
    }),
    onSuccess: (r) => {
      setError("");
      setResult(r);
      if (r.kind === "licenca" || r.activated) {
        setCode("");
        void queryClient.invalidateQueries({ queryKey: ["my-plan"] });
        void queryClient.invalidateQueries({ queryKey: ["auth"] });
        void queryClient.invalidateQueries({ queryKey: ["feature-access"] });
        showNotice?.(`Plano ${r.planName ?? ""} ativado.`);
      }
    },
    onError: (e) => {
      setResult(null);
      setError(errMsg(e, "Código inválido. Confira e tente de novo."));
    },
  });

  const focusCode = (selectedPlanId: number, planName: string) => {
    setPlanId(selectedPlanId);
    setHint(
      `Para assinar o plano ${planName}, use o campo abaixo: ainda não há `
      + "pagamento dentro do site, então a assinatura é ativada com uma "
      + "licença ou um cupom. Cole o código e toque em Aplicar.",
    );
    codeRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    codeRef.current?.focus({ preventScroll: true });
  };

  const d = my.data;
  const plans = useMemo(
    () => [...(d?.plans ?? [])].sort((a, b) => a.priceCents - b.priceCents),
    [d],
  );

  return (
    <Shell title="Planos" onClose={onClose} wide>
      {my.isPending && <Loading label="Carregando planos…" />}
      {my.isError && (
        <div className="space-y-3">
          <ErrorBox message={errMsg(my.error, "Não foi possível carregar os planos.")} />
          <button type="button" className={btnGhost} onClick={() => void my.refetch()}>
            Tentar de novo
          </button>
        </div>
      )}
      {d && (
        <div className="space-y-5">
          <div className="rounded-2xl bg-[var(--surface-alt)] p-4">
            <p className="flex flex-wrap items-center gap-2 text-sm font-black">
              <Crown size={16} className="text-[var(--brand)]" aria-hidden />
              {d.plan ? `Seu plano: ${d.plan.name}` : "Sem plano ativo"}
              <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--dim)]">
                assinatura {d.subscriptionStatus}
              </span>
            </p>
            <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
              {d.plan
                ? d.planExpiresAt
                  ? d.planExpired
                    ? `Venceu em ${dateLabelBR(d.planExpiresAt)}. Aplique uma nova licença abaixo para renovar.`
                    : `Válido até ${dateLabelBR(d.planExpiresAt)}.`
                  : "Licença vitalícia, sem vencimento."
                : "Aplique uma licença abaixo para ativar um plano."}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {plans.map((pl) => {
              const isCurrent = d.plan?.id === pl.id;
              return (
                <article key={pl.id}
                  className={`flex min-w-0 flex-col rounded-2xl border p-4 ${isCurrent
                    ? "border-[var(--brand)] bg-[var(--brand-soft)] ring-1 ring-[var(--brand)]"
                    : "border-[var(--border)]"}`}>
                  <p className="flex flex-wrap items-center gap-2 text-sm font-black">
                    {pl.name}
                    {isCurrent && (
                      <span className="rounded-full bg-[var(--brand)] px-2 py-0.5 text-[11px] font-extrabold text-[var(--on-brand)]">
                        {d.planExpired ? "atual (vencido)" : "plano atual"}
                      </span>
                    )}
                  </p>
                  <p className="num mt-1 text-2xl font-black tracking-tight">
                    {pl.priceCents === 0 ? "Grátis" : formatBRL(pl.priceCents)}
                    {pl.priceCents > 0 && (
                      <span className="text-xs font-bold text-[var(--dim)]">/mês</span>
                    )}
                  </p>

                  <ul className="mt-3 space-y-1.5 text-[13px] font-semibold">
                    {d.catalog.map((item) => {
                      const included = pl.entitlements?.[item.key] === true;
                      return (
                        <li key={item.key} title={item.description}
                          className={`flex items-start gap-1.5 ${included ? "" : "text-[var(--dim)] opacity-70"}`}>
                          {included
                            ? <Check size={15} className="mt-0.5 shrink-0 text-[var(--income)]" aria-hidden />
                            : <X size={15} className="mt-0.5 shrink-0 text-[var(--expense)]" aria-hidden />}
                          <span>
                            {item.label}
                            <span className="sr-only">{included ? " (incluído)" : " (não incluído)"}</span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>

                  {pl.features.length > 0 && (
                    <ul className="mt-3 space-y-1 border-t border-[var(--border)] pt-3 text-xs font-semibold text-[var(--dim)]">
                      {pl.features.map((f) => (
                        <li key={f} className="flex gap-1.5">
                          <Sparkles size={13} className="mt-0.5 shrink-0 text-[var(--amber)]" aria-hidden />
                          {f}
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="mt-auto pt-4">
                    {isCurrent && !d.planExpired ? (
                      <p className="text-center text-sm font-extrabold text-[var(--brand)]">
                        Você já está neste plano
                      </p>
                    ) : pl.priceCents > 0 ? (
                      <button type="button" className={`${btnPrimary} w-full`}
                        onClick={() => focusCode(pl.id, pl.name)}>
                        Assinar {pl.name}
                      </button>
                    ) : (
                      <p className="text-center text-sm font-bold text-[var(--dim)]">
                        Plano gratuito
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (code.trim()) redeem.mutate();
            }}
            className="rounded-2xl border border-[var(--border)] p-4">
            <p className="flex items-center gap-2 text-sm font-black">
              <ShieldCheck size={16} className="text-[var(--brand)]" aria-hidden />
              Tem um código? Cupom ou licença
            </p>
            <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
              Cole o código aqui — o Meryw descobre sozinho se é cupom de
              desconto ou licença, e para qual plano ele vale.
            </p>
            {hint && <p role="status" className="mt-2 rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-sm font-bold">{hint}</p>}
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className={`${labelCls} min-w-0 flex-1 basis-52`}>
                Código
                <input ref={codeRef} aria-label="Código de cupom ou licença"
                  value={code} maxLength={60} autoComplete="off"
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="Ex.: BEMVINDO20 ou PF-XXXX-XXXX"
                  className={`${inputCls} font-mono uppercase`} />
              </label>
              <button type="submit" disabled={redeem.isPending || !code.trim()}
                className={btnPrimary}>
                {redeem.isPending ? "Aplicando…" : "Aplicar"}
              </button>
            </div>
            {error && <div className="mt-3"><ErrorBox message={error} /></div>}
            {result && (
              <div className="mt-3">
                {result.kind === "licenca" || result.activated ? (
                  <OkBox>
                    {result.kind === "cupom"
                      ? `Cupom de ${result.percent ?? 100}% aplicado: plano ${result.planName ?? ""} ativado`
                      : `Licença aplicada: plano ${result.planName ?? ""} ativado`}
                    {result.planExpiresAt
                      ? ` até ${dateLabelBR(result.planExpiresAt)}.`
                      : " (vitalício, sem vencimento)."}
                  </OkBox>
                ) : (
                  <OkBox>
                    Cupom {result.code ?? code.trim()} válido: −{result.percent ?? 0}%
                    {result.planName ? ` no plano ${result.planName}` : ""}
                    {result.priceCents != null && result.discountedPriceCents != null ? (
                      <>
                        {" — de "}
                        <s className="num">{formatBRL(result.priceCents)}</s>
                        {" por "}
                        <strong className="num">{formatBRL(result.discountedPriceCents)}</strong>
                        /mês.
                      </>
                    ) : result.discounts?.length ? (
                      <>
                        {" em qualquer plano pago:"}
                        <span className="mt-1 block">
                          {result.discounts.map((disc) => (
                            <span key={disc.planId} className="block">
                              {disc.planName}: <s className="num">{formatBRL(disc.priceCents)}</s>
                              {" por "}<strong className="num">{formatBRL(disc.discountedPriceCents)}</strong>/mês
                            </span>
                          ))}
                        </span>
                        {(result.percent ?? 0) >= 100
                          ? "Cupom de 100% só ativa o plano ao qual ele está vinculado pelo administrador, e cada conta só resgata o mesmo cupom uma vez. Se ele não ativou, fale com o suporte."
                          : ""}
                      </>
                    ) : "."}
                    {" "}Como ainda não há pagamento dentro do site, o desconto
                    fica guardado para a sua assinatura e o código{" "}
                    <strong>não foi consumido</strong> — ele continua válido.
                  </OkBox>
                )}
              </div>
            )}
          </form>
        </div>
      )}
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/* 2) Dividir conta com outra pessoa (@usuário)                        */
/* ------------------------------------------------------------------ */

type SplitKind = "pendente" | "aceita" | "recusada" | "cancelada" | "outra";
function splitKind(status: string): SplitKind {
  const s = status.toLowerCase();
  if (["pendente", "pending", "aguardando"].includes(s)) return "pendente";
  if (["aceita", "aceito", "accepted", "aprovada"].includes(s)) return "aceita";
  if (["recusada", "recusado", "rejected", "negada"].includes(s)) return "recusada";
  if (["cancelada", "cancelado", "cancelled", "canceled"].includes(s)) return "cancelada";
  return "outra";
}
const SPLIT_LABEL: Record<SplitKind, string> = {
  pendente: "aguardando resposta", aceita: "aceita",
  recusada: "recusada", cancelada: "cancelada", outra: "registrada",
};

function SplitRow({ split, mine, busy, onRespond, onCancel }: {
  split: SplitOut; mine: boolean; busy: boolean;
  onRespond?: (id: number, accept: boolean) => void;
  onCancel?: (id: number) => void;
}) {
  const kind = splitKind(split.status);
  const otherName = mine ? split.targetName : split.creatorName;
  const otherUser = mine ? split.targetUsername : split.creatorUsername;
  return (
    <li className="rounded-2xl border border-[var(--border)] p-3.5">
      <p className="flex flex-wrap items-center gap-2 text-sm font-black">
        {split.description}
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${kind === "aceita"
          ? "bg-[var(--brand-soft)] text-[var(--brand)]"
          : kind === "pendente"
            ? "bg-[var(--amber-soft)] text-[var(--amber)]"
            : "bg-[var(--surface-alt)] text-[var(--dim)]"}`}>
          {SPLIT_LABEL[kind]}
        </span>
      </p>
      <p className="mt-1 text-[13px] font-semibold text-[var(--dim)]">
        {mine ? "Você dividiu com " : "Divisão de "}
        <strong className="text-[var(--text)]">
          {otherName}{otherUser ? ` (@${otherUser})` : ""}
        </strong>
        {" · "}{dateLabelBR(split.date)}
        {split.categoryName ? ` · ${split.categoryName}` : ""}
      </p>
      <p className="num mt-1 text-sm font-bold">
        Total {formatBRL(split.totalCents)}
        {" · "}
        {mine
          ? `parte dela(e): ${formatBRL(split.shareCents)}`
          : `sua parte: ${formatBRL(split.shareCents)}`}
      </p>
      {kind === "pendente" && !mine && onRespond && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy} className={btnPrimary}
            onClick={() => onRespond(split.id, true)}>
            <Check size={16} /> Aceitar
          </button>
          <button type="button" disabled={busy} className={btnGhost}
            onClick={() => onRespond(split.id, false)}>
            Recusar
          </button>
        </div>
      )}
      {kind === "pendente" && mine && onCancel && (
        <div className="mt-3">
          <button type="button" disabled={busy} className={btnGhost}
            onClick={() => onCancel(split.id)}>
            Cancelar divisão
          </button>
        </div>
      )}
    </li>
  );
}

export function SplitDialog({
  token, showNotice, onClose, onOpenPlans, categories,
}: FeatureDialogProps & { categories?: FeatureCategory[] }) {
  const queryClient = useQueryClient();
  const [username, setUsername] = useState("");
  const [description, setDescription] = useState("");
  const [total, setTotal] = useState("");
  const [share, setShare] = useState("");
  const [date, setDate] = useState(todayStr());
  const [categoryName, setCategoryName] = useState("");
  const [error, setError] = useState("");

  const list = useQuery({
    queryKey: ["splits"],
    queryFn: () => apiX.splitList({ token }),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["splits"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const done = (msg: string) => { setError(""); refresh(); showNotice?.(msg); };
  const fail = (e: unknown) =>
    setError(errMsg(e, "Não foi possível concluir. Tente de novo."));

  const create = useMutation({
    mutationFn: (args: {
      username: string; description: string; totalCents: number;
      shareCents: number; date: string; categoryName: string;
    }) => apiX.splitCreate({ token, ...args }),
    onSuccess: () => {
      setUsername(""); setDescription(""); setTotal(""); setShare("");
      done("Divisão enviada. O lançamento só entra quando a outra pessoa aceitar.");
    },
    onError: fail,
  });
  const respond = useMutation({
    mutationFn: (args: { id: number; accept: boolean }) =>
      apiX.splitRespond({ token, ...args }),
    onSuccess: (_r, args) => done(args.accept
      ? "Divisão aceita: o lançamento entrou no seu painel."
      : "Divisão recusada. Nada foi lançado."),
    onError: fail,
  });
  const cancel = useMutation({
    mutationFn: (id: number) => apiX.splitCancel({ token, id }),
    onSuccess: () => done("Divisão cancelada."),
    onError: fail,
  });
  const busy = create.isPending || respond.isPending || cancel.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const totalCents = parseAmountInput(total);
    const shareCents = parseAmountInput(share);
    const user = username.trim().replace(/^@/, "");
    if (!user) { setError("Informe o @usuário da outra pessoa."); return; }
    if (!description.trim()) { setError("Descreva a conta (ex.: jantar de sábado)."); return; }
    if (totalCents === null) { setError("Informe o valor total, por exemplo 180,00."); return; }
    if (shareCents === null) { setError("Informe a parte da outra pessoa, por exemplo 90,00."); return; }
    if (shareCents >= totalCents) {
      setError("A parte da outra pessoa precisa ser menor que o total da conta.");
      return;
    }
    if (!date) { setError("Escolha a data da conta."); return; }
    create.mutate({
      username: user, description: description.trim(),
      totalCents, shareCents, date,
      categoryName: categoryName.trim() || "Outros",
    });
  };

  const half = () => {
    const totalCents = parseAmountInput(total);
    if (totalCents !== null) setShare(centsToInput(Math.round(totalCents / 2)));
  };

  const received = list.data?.received ?? [];
  const sent = list.data?.sent ?? [];
  const receivedPending = received.filter((s) => splitKind(s.status) === "pendente");
  const receivedDone = received.filter((s) => splitKind(s.status) !== "pendente");
  const expenseCategories = (categories ?? []).filter((c) => c.type === "despesa");

  return (
    <Shell title="Dividir conta" onClose={onClose} wide>
      <GateView token={token} feature="dividir_conta" featureLabel="Dividir conta"
        onOpenPlans={onOpenPlans}>
        <div className="space-y-5">
          <p className="flex items-start gap-2 rounded-2xl bg-[var(--surface-alt)] p-4 text-sm font-semibold text-[var(--dim)]">
            <Users size={16} className="mt-0.5 shrink-0 text-[var(--brand)]" aria-hidden />
            <span className="min-w-0">
            Você lança a conta e a parte da outra pessoa (pelo @usuário dela
            no Meryw). <strong className="text-[var(--text)]">Nada entra nos
            painéis agora</strong>: os lançamentos só são criados quando ela
            aceitar a divisão.
          </span>
          </p>

          <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
            <label className={labelCls}>
              @usuário da outra pessoa
              <input aria-label="@usuário da outra pessoa" value={username}
                maxLength={40} autoComplete="off" placeholder="@maria"
                onChange={(e) => setUsername(e.target.value)} className={inputCls} />
            </label>
            <label className={labelCls}>
              Descrição
              <input aria-label="Descrição da conta" value={description}
                maxLength={140} placeholder="Ex.: jantar de sábado"
                onChange={(e) => setDescription(e.target.value)} className={inputCls} />
            </label>
            <label className={labelCls}>
              Valor total (R$)
              <input aria-label="Valor total" value={total} inputMode="decimal"
                placeholder="180,00" onChange={(e) => setTotal(e.target.value)}
                className={`${inputCls} num`} />
            </label>
            <div>
              <label className={labelCls}>
                Parte da outra pessoa (R$)
                <input aria-label="Parte da outra pessoa" value={share}
                  inputMode="decimal" placeholder="90,00"
                  onChange={(e) => setShare(e.target.value)}
                  className={`${inputCls} num`} />
              </label>
              <button type="button" onClick={half}
                className="-ml-2 mt-0.5 inline-flex min-h-11 items-center px-2 text-xs font-extrabold text-[var(--brand)] underline underline-offset-2 sm:-ml-0 sm:mt-1.5 sm:px-0 lg:min-h-0">
                Metade do total
              </button>
            </div>
            <label className={labelCls}>
              Data
              <input aria-label="Data da conta" type="date" value={date}
                onChange={(e) => setDate(e.target.value)} className={`${inputCls} num`} />
            </label>
            <label className={labelCls}>
              Categoria
              <input aria-label="Categoria" value={categoryName} maxLength={40}
                placeholder="Ex.: Alimentação" list="split-categories"
                onChange={(e) => setCategoryName(e.target.value)} className={inputCls} />
              <datalist id="split-categories">
                {expenseCategories.map((c) => <option key={c.id} value={c.name} />)}
              </datalist>
            </label>
            <div className="sm:col-span-2">
              {error && <div className="mb-3"><ErrorBox message={error} /></div>}
              <button type="submit" disabled={busy} className={btnPrimary}>
                {create.isPending ? "Enviando…" : "Enviar divisão"}
              </button>
            </div>
          </form>

          {list.isPending && <Loading label="Carregando divisões…" />}
          {list.isError && (
            <ErrorBox message={errMsg(list.error, "Não foi possível carregar as divisões.")} />
          )}
          {list.data && (
            <>
              <section aria-label="Divisões recebidas">
                <h3 className="text-sm font-black uppercase tracking-wide text-[var(--dim)]">
                  Recebidas{receivedPending.length > 0 ? ` · ${receivedPending.length} aguardando você` : ""}
                </h3>
                {received.length === 0 ? (
                  <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
                    Ninguém dividiu uma conta com você ainda.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {[...receivedPending, ...receivedDone].map((s) => (
                      <SplitRow key={s.id} split={s} mine={false} busy={busy}
                        onRespond={(id, accept) => respond.mutate({ id, accept })} />
                    ))}
                  </ul>
                )}
              </section>
              <section aria-label="Divisões enviadas">
                <h3 className="text-sm font-black uppercase tracking-wide text-[var(--dim)]">
                  Enviadas por você
                </h3>
                {sent.length === 0 ? (
                  <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
                    Você ainda não dividiu nenhuma conta.
                  </p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {sent.map((s) => (
                      <SplitRow key={s.id} split={s} mine busy={busy}
                        onCancel={(id) => cancel.mutate(id)} />
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      </GateView>
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/* 3) Assinaturas detectadas nos lançamentos                           */
/* ------------------------------------------------------------------ */

export function SubscriptionsDialog({
  token, showNotice, onClose, onOpenPlans,
}: FeatureDialogProps) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const [cancelHelpKey, setCancelHelpKey] = useState<string | null>(null);
  const detected = useQuery({
    queryKey: ["subscriptions-detected"],
    queryFn: () => apiX.subscriptionsDetected({ token }),
  });
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const dismiss = useMutation({
    mutationFn: (v: { key: string; restore?: boolean }) =>
      apiX.subscriptionDismiss({ token, key: v.key, restore: v.restore }),
    onSuccess: (_r, v) => {
      setError("");
      setDismissedKey(v.restore ? null : v.key);
      void queryClient.invalidateQueries({ queryKey: ["subscriptions-detected"] });
      showNotice?.(v.restore
        ? "Assinatura de volta ao radar."
        : "Removido da lista de assinaturas detectadas.");
    },
    onError: (e) => setError(errMsg(e, "Não foi possível dispensar. Tente de novo.")),
  });

  const subs = detected.data?.subscriptions ?? [];
  return (
    <Shell title="Radar de assinaturas" onClose={onClose} wide>
      <GateView token={token} feature="assinaturas" featureLabel="Radar de assinaturas"
        onOpenPlans={onOpenPlans}>
        <div className="space-y-4">
          <p className="flex items-start gap-2 text-sm font-semibold text-[var(--dim)]">
            <Repeat size={16} className="mt-0.5 shrink-0 text-[var(--brand)]" aria-hidden />
            <span className="min-w-0">
            Cobranças de valor parecido que se repetem mês a mês nos seus
            lançamentos. A próxima data é uma estimativa pelo ritmo das
            cobranças anteriores.
          </span>
          </p>
          {detected.isPending && <Loading label="Procurando assinaturas…" />}
          {detected.isError && (
            <div className="space-y-3">
              <ErrorBox message={errMsg(detected.error, "Não foi possível detectar assinaturas.")} />
              <button type="button" className={btnGhost}
                onClick={() => void detected.refetch()}>
                Tentar de novo
              </button>
            </div>
          )}
          {error && <ErrorBox message={error} />}
          {dismissedKey && (
            <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm font-bold">
              <span className="min-w-0 flex-1">Tirado do radar. Foi sem querer?</span>
              <button type="button" className={btnGhost} disabled={dismiss.isPending}
                onClick={() => dismiss.mutate({ key: dismissedKey, restore: true })}>
                Desfazer
              </button>
            </div>
          )}
          {detected.data && (
            <>
              <div className="hero-panel rounded-2xl p-4">
                <p className="eyebrow text-white/70">Total mensal estimado</p>
                <p className="num mt-1 text-3xl font-black tracking-tight">
                  {formatBRL(detected.data.totalMonthlyCents)}
                  <span className="text-sm font-bold text-white/70">/mês</span>
                </p>
                <p className="mt-1 text-sm font-semibold text-white/80">
                  {subs.length === 0
                    ? "Nenhuma assinatura detectada por enquanto."
                    : `${subs.length} ${subs.length === 1 ? "assinatura detectada" : "assinaturas detectadas"} · ${formatBRL(detected.data.totalAnnualCents)} por ano`}
                </p>
              </div>
              {subs.length === 0 ? (
                <p className="rounded-2xl border border-[var(--border)] p-4 text-sm font-semibold text-[var(--dim)]">
                  Quando uma cobrança (streaming, academia, aplicativo…) se
                  repetir por alguns meses com valor parecido, ela aparece
                  aqui automaticamente.
                </p>
              ) : (
                <ul className="space-y-2">
                  {subs.map((s) => (
                    <li key={s.key}
                      className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border)] p-3.5">
                      <div className="min-w-0 flex-1 basis-48">
                        <p className="text-sm font-black">{s.name}</p>
                        <p className="text-[13px] font-semibold text-[var(--dim)]">
                          {s.categoryName ? `${s.categoryName} · ` : ""}
                          {s.occurrences}x em {s.months} {s.months === 1 ? "mês" : "meses"}
                          {" · última em "}{dateLabelBR(s.lastDate)}
                        </p>
                        <p className="text-[13px] font-bold text-[var(--amber)]">
                          Próximas cobranças estimadas: {s.nextExpectedDates.map(dateLabelBR).join(" · ")}
                        </p>
                        {s.priceIncreased && (
                          <p className="text-[13px] font-extrabold text-[var(--warn)]">
                            Subiu de preço: {s.previousAmountCents !== null
                              ? `${formatBRL(s.previousAmountCents)} → ${formatBRL(s.latestAmountCents)}`
                              : formatBRL(s.latestAmountCents)}
                            {s.changePct !== null
                              ? ` (+${s.changePct.toLocaleString("pt-BR")}%)` : ""}
                          </p>
                        )}
                        <p className="text-[13px] font-semibold text-[var(--dim)]">
                          Confiança {s.confidence} · faixa {formatBRL(s.minAmountCents)}–{formatBRL(s.maxAmountCents)}
                        </p>
                      </div>
                      <p className="num text-right text-base font-black">
                        {formatBRL(s.amountCents)}
                        <span className="block text-xs font-bold text-[var(--dim)]">
                          /mês · {formatBRL(s.annualCents)}/ano
                        </span>
                      </p>
                      <button type="button"
                        aria-expanded={cancelHelpKey === s.key}
                        className="inline-flex min-h-11 flex-1 basis-40 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-2 text-xs font-extrabold hover:border-[var(--brand)] sm:flex-none sm:basis-auto"
                        onClick={() => setCancelHelpKey(
                          cancelHelpKey === s.key ? null : s.key)}>
                        Como cancelar / lembrar
                      </button>
                      <button type="button" disabled={dismiss.isPending}
                        aria-label={`Não é assinatura: ${s.name}`}
                        title="Não é assinatura (tirar da lista)"
                        className="inline-flex min-h-11 flex-1 basis-40 items-center justify-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-2 text-xs font-extrabold hover:border-[var(--brand)] disabled:opacity-60 sm:flex-none sm:basis-auto"
                        onClick={() => dismiss.mutate({ key: s.key })}>
                        <EyeOff size={14} /> Não é assinatura
                      </button>
                      {cancelHelpKey === s.key && (
                        <div className="w-full rounded-2xl bg-[var(--surface-alt)] p-4 text-sm font-semibold">
                          <p className="font-black">Para cancelar {s.name}</p>
                          <ol className="mt-2 list-decimal space-y-1 pl-5">
                            <li>Abra o aplicativo ou site oficial do serviço e entre na sua conta.</li>
                            <li>Procure Conta, Assinatura, Plano ou Cobrança.</li>
                            <li>Escolha cancelar e confirme até aparecer a data final do acesso.</li>
                            <li>Guarde o e-mail ou print da confirmação.</li>
                          </ol>
                          <p className="mt-2 text-[var(--dim)]">
                            Lembrete: próxima cobrança estimada em {dateLabelBR(s.nextExpectedDate)}.
                            O Meryw não cancela por você nem acessa sua conta no serviço.
                          </p>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </GateView>
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/* 4) Simulador de guardar/investir (juros compostos)                  */
/* ------------------------------------------------------------------ */

const parseDecimal = (raw: string): number | null => {
  const s = raw.trim().replace(/\s/g, "");
  if (!s) return null;
  // Só decimal comum: "1e3", "0x10", "Infinity" não são valores aqui.
  if (!/^-?\d{1,3}(\.\d{3})*(,\d+)?$|^-?\d+(,\d+)?$|^-?\d+\.\d+$/.test(s)) {
    return null;
  }
  const normalized = s.includes(",")
    ? s.replace(/\./g, "").replace(",", ".")
    : s;
  const v = Number(normalized);
  return Number.isFinite(v) ? v : null;
};

/* Simuladores avançados (fase 3): compra parcelada, objetivo,
   quitar dívida e impacto no orçamento. Cálculo no aparelho; o
   impacto pode pré-preencher renda/despesa/saldo da central, mas
   todos os valores continuam editáveis. */
type SimulatorTab = "guardar" | "compra" | "objetivo" | "divida" | "impacto";

function AdvancedSimulator({ token, tab }: { token: string; tab: Exclude<SimulatorTab, "guardar"> }) {
  const [price, setPrice] = useState("3.000,00");
  const [downPayment, setDownPayment] = useState("0,00");
  const [installments, setInstallments] = useState("12");
  const [purchaseRate, setPurchaseRate] = useState("0");
  const [cashDiscount, setCashDiscount] = useState("10");
  const [goalTarget, setGoalTarget] = useState("10.000,00");
  const [goalCurrent, setGoalCurrent] = useState("1.000,00");
  const [goalMonthly, setGoalMonthly] = useState("500,00");
  const [goalRate, setGoalRate] = useState("0,8");
  const [goalMonths, setGoalMonths] = useState("12");
  const [debtBalance, setDebtBalance] = useState("5.000,00");
  const [debtPayment, setDebtPayment] = useState("300,00");
  const [debtRate, setDebtRate] = useState("2");
  const [debtExtra, setDebtExtra] = useState("100,00");
  const [income, setIncome] = useState("");
  const [expenses, setExpenses] = useState("");
  const [balance, setBalance] = useState("");
  const [impactPurchase, setImpactPurchase] = useState("1.200,00");
  const [impactInstallments, setImpactInstallments] = useState("12");
  const [prefilled, setPrefilled] = useState(false);

  const overview = useQuery({
    queryKey: ["phase3-overview"],
    queryFn: () => apiX.phase3Overview({ token }),
    enabled: tab === "impacto",
    retry: false,
  });
  useEffect(() => {
    if (tab !== "impacto" || prefilled || !overview.data) return;
    setIncome(centsToInput(overview.data.monthlyIncomeCents));
    setExpenses(centsToInput(overview.data.monthlyExpenseCents));
    setBalance(centsToInput(Math.max(0, overview.data.balanceCents)));
    setPrefilled(true);
  }, [tab, prefilled, overview.data]);

  const money = (raw: string, label: string, errors: string[], allowZero = true) => {
    const cents = raw.trim() ? parseMoneyToCents(raw) : 0;
    if (cents === null || cents < 0 || (!allowZero && cents === 0)) {
      errors.push(`${label}: informe um valor válido${allowZero ? "" : " maior que zero"}, por exemplo 1.000,00.`);
      return 0;
    }
    return cents;
  };
  const decimal = (raw: string, label: string, errors: string[], max = 100) => {
    const value = parseDecimal(raw);
    if (value === null || value < 0 || value > max) {
      errors.push(`${label}: informe um número entre 0 e ${max}.`);
      return 0;
    }
    return value;
  };
  const integer = (raw: string, label: string, errors: string[], max = 600) => {
    const value = parseDecimal(raw);
    if (value === null || !Number.isInteger(value) || value <= 0 || value > max) {
      errors.push(`${label}: informe um número inteiro entre 1 e ${max}.`);
      return 1;
    }
    return value;
  };
  const field = (
    label: string, value: string, onChange: (v: string) => void,
    inputMode: "decimal" | "numeric" = "decimal",
  ) => (
    <label className={labelCls}>{label}
      <input aria-label={label} value={value} inputMode={inputMode}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} num`} />
    </label>
  );
  const resultCard = (label: string, value: string, hint?: string, hero = false) => (
    <div className={hero
      ? "hero-panel min-w-0 rounded-2xl p-4"
      : "min-w-0 rounded-2xl bg-[var(--surface-alt)] p-4"}>
      <p className={`eyebrow ${hero ? "text-white/70" : "text-[var(--dim)]"}`}>{label}</p>
      <p className="num mt-1 break-words text-xl font-black">{value}</p>
      {hint && (
        <p className={`text-xs font-semibold ${hero ? "text-white/80" : "text-[var(--dim)]"}`}>
          {hint}
        </p>
      )}
    </div>
  );

  if (tab === "compra") {
    const errors: string[] = [];
    const priceCents = money(price, "Preço da compra", errors, false);
    const downPaymentCents = money(downPayment, "Entrada", errors);
    if (downPaymentCents > priceCents) errors.push("A entrada não pode passar do preço da compra.");
    const result = simulateInstallmentPurchase({
      priceCents, downPaymentCents,
      installments: integer(installments, "Parcelas", errors, 120),
      monthlyRatePct: decimal(purchaseRate, "Juros ao mês", errors),
      cashDiscountPct: decimal(cashDiscount, "Desconto à vista", errors),
    });
    return (
      <div className="space-y-5">
        <p className="text-sm font-semibold text-[var(--dim)]">
          Compare parcelar com pagar à vista com desconto. Juros zero é a
          parcela “sem juros” da loja; se houver taxa, informe ao mês.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("Preço da compra (R$)", price, setPrice)}
          {field("Entrada (R$)", downPayment, setDownPayment)}
          {field("Parcelas", installments, setInstallments, "numeric")}
          {field("Juros (% ao mês)", purchaseRate, setPurchaseRate)}
          {field("Desconto à vista (%)", cashDiscount, setCashDiscount)}
        </div>
        {errors.map((e) => <ErrorBox key={e} message={e} />)}
        {errors.length === 0 && (
          <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
            {resultCard("Parcela mensal", formatBRL(result.installmentCents),
              `${installments}x · financiado ${formatBRL(result.financedCents)}`, true)}
            {resultCard("Total parcelado", formatBRL(result.totalCents),
              `juros ${formatBRL(result.interestCents)}`)}
            {resultCard("À vista com desconto", formatBRL(result.cashPriceCents),
              result.differenceVsCashCents > 0
                ? `parcelar custa ${formatBRL(result.differenceVsCashCents)} a mais`
                : "parcelar não custa mais que à vista")}
          </div>
        )}
      </div>
    );
  }

  if (tab === "objetivo") {
    const errors: string[] = [];
    const result = simulateGoal({
      targetCents: money(goalTarget, "Valor do objetivo", errors, false),
      currentCents: money(goalCurrent, "Já guardado", errors),
      monthlyCents: money(goalMonthly, "Guardar por mês", errors),
      monthlyRatePct: decimal(goalRate, "Rendimento ao mês", errors),
      deadlineMonths: integer(goalMonths, "Prazo em meses", errors),
    });
    return (
      <div className="space-y-5">
        <p className="text-sm font-semibold text-[var(--dim)]">
          Quanto tempo leva no seu ritmo e quanto guardar por mês para
          chegar no prazo escolhido.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("Valor do objetivo (R$)", goalTarget, setGoalTarget)}
          {field("Já guardado (R$)", goalCurrent, setGoalCurrent)}
          {field("Guardar por mês (R$)", goalMonthly, setGoalMonthly)}
          {field("Rendimento (% ao mês)", goalRate, setGoalRate)}
          {field("Prazo desejado (meses)", goalMonths, setGoalMonths, "numeric")}
        </div>
        {errors.map((e) => <ErrorBox key={e} message={e} />)}
        {errors.length === 0 && (
          <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
            {resultCard("Falta guardar", formatBRL(result.remainingCents), undefined, true)}
            {resultCard("No seu ritmo",
              result.monthsNeeded === null ? "não chega em 50 anos"
                : result.monthsNeeded === 0 ? "já chegou"
                : `${result.monthsNeeded} ${result.monthsNeeded === 1 ? "mês" : "meses"}`)}
            {resultCard("Para chegar no prazo",
              result.requiredMonthlyCents === null ? "—"
                : `${formatBRL(result.requiredMonthlyCents)}/mês`,
              result.projectedAtDeadlineCents === null ? undefined
                : `no ritmo atual: ${formatBRL(result.projectedAtDeadlineCents)}`)}
          </div>
        )}
      </div>
    );
  }

  if (tab === "divida") {
    const errors: string[] = [];
    const result = simulateDebtPayoff({
      balanceCents: money(debtBalance, "Saldo da dívida", errors, false),
      monthlyPaymentCents: money(debtPayment, "Pagamento mensal", errors, false),
      monthlyRatePct: decimal(debtRate, "Juros ao mês", errors),
      extraMonthlyCents: money(debtExtra, "Extra por mês", errors),
    });
    return (
      <div className="space-y-5">
        <p className="text-sm font-semibold text-[var(--dim)]">
          Veja em quanto tempo a dívida acaba e quanto um extra mensal
          economiza em juros. Se o pagamento não cobre os juros do mês,
          a dívida não diminui.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("Saldo da dívida (R$)", debtBalance, setDebtBalance)}
          {field("Pagamento mensal (R$)", debtPayment, setDebtPayment)}
          {field("Juros (% ao mês)", debtRate, setDebtRate)}
          {field("Extra por mês (R$)", debtExtra, setDebtExtra)}
        </div>
        {errors.map((e) => <ErrorBox key={e} message={e} />)}
        {errors.length === 0 && (!result.base ? (
          <ErrorBox message="Esse pagamento não cobre os juros mensais: a dívida não diminui. Aumente o pagamento ou renegocie a taxa." />
        ) : (
          <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
            {resultCard("Quita em", `${result.base.months} ${result.base.months === 1 ? "mês" : "meses"}`,
              `juros totais ${formatBRL(result.base.interestCents)}`, true)}
            {resultCard("Com o extra",
              result.accelerated
                ? `${result.accelerated.months} ${result.accelerated.months === 1 ? "mês" : "meses"}`
                : "—",
              result.accelerated
                ? `juros totais ${formatBRL(result.accelerated.interestCents)}`
                : undefined)}
            {resultCard("Economia do extra",
              result.interestSavedCents === null ? "—" : formatBRL(result.interestSavedCents),
              result.monthsSaved === null ? undefined
                : `${result.monthsSaved} ${result.monthsSaved === 1 ? "mês" : "meses"} a menos`)}
          </div>
        ))}
      </div>
    );
  }

  const errors: string[] = [];
  const result = simulateBudgetImpact({
    monthlyIncomeCents: money(income, "Renda mensal", errors),
    monthlyExpenseCents: money(expenses, "Despesas mensais", errors),
    currentBalanceCents: money(balance, "Saldo atual", errors),
    purchaseCents: money(impactPurchase, "Valor da compra", errors, false),
    installments: integer(impactInstallments, "Parcelas", errors, 120),
  });
  return (
    <div className="space-y-5">
      <p className="text-sm font-semibold text-[var(--dim)]">
        {prefilled
          ? "Renda, despesas e saldo vieram da sua central financeira — ajuste se quiser. "
          : "Informe renda, despesas e saldo para ver o impacto. "}
        A compra cabe no mês se continuar sobrando dinheiro depois da parcela.
      </p>
      {overview.isPending && <Loading label="Buscando seus valores de referência…" />}
      <div className="grid gap-3 sm:grid-cols-2">
        {field("Renda mensal (R$)", income, setIncome)}
        {field("Despesas mensais (R$)", expenses, setExpenses)}
        {field("Saldo atual (R$)", balance, setBalance)}
        {field("Valor da compra (R$)", impactPurchase, setImpactPurchase)}
        {field("Parcelas", impactInstallments, setImpactInstallments, "numeric")}
      </div>
      {errors.map((e) => <ErrorBox key={e} message={e} />)}
      {errors.length === 0 && (
        <>
          <div className="grid gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">
            {resultCard("Parcela mensal", formatBRL(result.monthlyPurchaseCents),
              result.incomeSharePct === null ? undefined
                : `${result.incomeSharePct.toLocaleString("pt-BR")}% da renda`, true)}
            {resultCard("Sobra no mês",
              `${formatBRL(result.monthlyLeftoverBeforeCents)} → ${formatBRL(result.monthlyLeftoverAfterCents)}`,
              result.fitsMonthly ? "a compra cabe no orçamento" : "não cabe: falta dinheiro no mês")}
            {resultCard("Se pagar à vista",
              formatBRL(result.balanceAfterCashCents),
              "saldo depois da compra")}
          </div>
          <p role="status" className={`rounded-2xl p-4 text-sm font-extrabold ${result.fitsMonthly
            ? "bg-[var(--brand-soft)] text-[var(--brand)]"
            : "bg-[var(--amber-soft)] text-[var(--warn)]"}`}>
            {result.fitsMonthly
              ? "Cabe no orçamento mensal, mantendo a sobra positiva."
              : "Não cabe no orçamento mensal neste formato: reduza o valor, aumente o prazo ou junte antes."}
          </p>
        </>
      )}
    </div>
  );
}

export function SimulatorDialog({
  token, onClose, onOpenPlans,
}: FeatureDialogProps) {
  const [monthly, setMonthly] = useState("500,00");
  const [initial, setInitial] = useState("1.000,00");
  const [rate, setRate] = useState("10,5");
  const [ratePeriod, setRatePeriod] = useState<"mes" | "ano">("ano");
  const [period, setPeriod] = useState("10");
  const [periodUnit, setPeriodUnit] = useState<"anos" | "meses">("anos");
  const [tab, setTab] = useState<SimulatorTab>("guardar");

  const calc = useMemo(() => {
    const errors: string[] = [];
    const monthlyParsed = monthly.trim() ? parseMoneyToCents(monthly) : 0;
    const initialParsed = initial.trim() ? parseMoneyToCents(initial) : 0;
    if (monthlyParsed === null || monthlyParsed < 0) {
      errors.push("O valor mensal não pode ser negativo nem inválido, por exemplo 500,00.");
    }
    if (initialParsed === null || initialParsed < 0) {
      errors.push("O valor inicial não pode ser negativo nem inválido, por exemplo 1.000,00.");
    }
    const monthlyCents = Math.max(0, monthlyParsed ?? 0);
    const initialCents = Math.max(0, initialParsed ?? 0);
    const rateParsed = parseDecimal(rate);
    if (rateParsed === null || rateParsed < 0 || rateParsed > 100) {
      errors.push("Informe juros entre 0% e 100% no período escolhido (negativo não vale aqui).");
    }
    const rateValue = Math.min(100, Math.max(0, rateParsed ?? 0));
    const periodParsed = parseDecimal(period);
    if (periodParsed === null || periodParsed <= 0
      || !Number.isInteger(periodParsed)) {
      errors.push("Informe um tempo inteiro maior que zero, por exemplo 10 anos.");
    }
    const periodValue = Math.max(0, Math.floor(periodParsed ?? 0));
    const wantedMonths = periodUnit === "anos" ? periodValue * 12 : periodValue;
    const cappedAt50Years = wantedMonths > 600;
    const months = Math.min(wantedMonths, 600);
    const monthlyRate = ratePeriod === "mes"
      ? rateValue / 100
      : Math.pow(1 + rateValue / 100, 1 / 12) - 1;
    const balanceAt = (n: number): number => {
      if (n <= 0) return initialCents;
      if (monthlyRate === 0) return initialCents + monthlyCents * n;
      const factor = Math.pow(1 + monthlyRate, n);
      // Aporte no fim de cada mês.
      return initialCents * factor
        + monthlyCents * ((factor - 1) / monthlyRate);
    };
    const finalCents = Math.round(balanceAt(months));
    const savedCents = initialCents + monthlyCents * months;
    const years = Math.max(1, Math.ceil(months / 12));
    const bars = Array.from({ length: years }, (_, i) => {
      const m = Math.min((i + 1) * 12, months);
      return { year: i + 1, months: m, cents: Math.round(balanceAt(m)) };
    });
    if (!Number.isFinite(finalCents) || !Number.isFinite(savedCents)) {
      errors.push("Esses valores geram um resultado grande demais para simular. Reduza valor, juros ou tempo.");
    }
    return {
      months, monthlyCents, initialCents, monthlyRate, errors,
      cappedAt50Years,
      finalCents, savedCents, interestCents: finalCents - savedCents, bars,
    };
  }, [monthly, initial, rate, ratePeriod, period, periodUnit]);

  const maxBar = Math.max(1, ...calc.bars.map((b) => b.cents));
  const valid = calc.errors.length === 0 && calc.months > 0
    && (calc.monthlyCents > 0 || calc.initialCents > 0);

  return (
    <Shell title="Simuladores" onClose={onClose} wide>
      <GateView token={token} feature="simulador" featureLabel="Simuladores"
        onOpenPlans={onOpenPlans}>
        <div className="space-y-5">
          <div className="flex flex-wrap gap-1.5 pb-1 sm:flex-nowrap sm:overflow-x-auto" role="tablist"
            aria-label="Tipo de simulador">
            {([
              ["guardar", "Guardar / investir"],
              ["compra", "Compra parcelada"],
              ["objetivo", "Objetivo"],
              ["divida", "Quitar dívida"],
              ["impacto", "Impacto no orçamento"],
            ] as [SimulatorTab, string][]).map(([value, label]) => (
              <button key={value} type="button" role="tab"
                aria-selected={tab === value}
                onClick={() => setTab(value)}
                className={`min-h-11 shrink-0 rounded-full px-4 py-2 text-sm font-extrabold ${tab === value
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "border border-[var(--border)] hover:border-[var(--brand)]"}`}>
                {label}
              </button>
            ))}
          </div>
          {tab !== "guardar" ? (
            <AdvancedSimulator token={token} tab={tab} />
          ) : (
          <>
          <p className="text-sm font-semibold text-[var(--dim)]">
            Quanto você junta guardando todo mês, com juros compostos.
            É uma simulação: não inclui impostos, taxas nem inflação, e
            rendimento passado não garante o futuro.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={labelCls}>
              Guardar por mês (R$)
              <input aria-label="Guardar por mês" value={monthly} inputMode="decimal"
                onChange={(e) => setMonthly(e.target.value)}
                className={`${inputCls} num`} />
            </label>
            <label className={labelCls}>
              Valor inicial (R$)
              <input aria-label="Valor inicial" value={initial} inputMode="decimal"
                onChange={(e) => setInitial(e.target.value)}
                className={`${inputCls} num`} />
            </label>
            <div className="flex items-end gap-2">
              <label className={`${labelCls} min-w-0 flex-1`}>
                Juros (%)
                <input aria-label="Taxa de juros" value={rate} inputMode="decimal"
                  onChange={(e) => setRate(e.target.value)}
                  className={`${inputCls} num`} />
              </label>
              <label className={`${labelCls} basis-32 sm:basis-28`}>
                Período da taxa
                <select aria-label="Período da taxa" value={ratePeriod}
                  onChange={(e) => setRatePeriod(e.target.value as "mes" | "ano")}
                  className={inputCls}>
                  <option value="ano">% ao ano</option>
                  <option value="mes">% ao mês</option>
                </select>
              </label>
            </div>
            <div className="flex items-end gap-2">
              <label className={`${labelCls} min-w-0 flex-1`}>
                Por quanto tempo
                <input aria-label="Tempo" value={period} inputMode="numeric"
                  onChange={(e) => setPeriod(e.target.value)}
                  className={`${inputCls} num`} />
              </label>
              <label className={`${labelCls} basis-32 sm:basis-28`}>
                Unidade
                <select aria-label="Unidade do tempo" value={periodUnit}
                  onChange={(e) => setPeriodUnit(e.target.value as "anos" | "meses")}
                  className={inputCls}>
                  <option value="anos">anos</option>
                  <option value="meses">meses</option>
                </select>
              </label>
            </div>
          </div>

          {calc.errors.length > 0 && (
            <div className="space-y-2">
              {calc.errors.map((message) => (
                <ErrorBox key={message} message={message} />
              ))}
            </div>
          )}
          {calc.cappedAt50Years && calc.errors.length === 0 && (
            <p role="status" className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-sm font-bold">
              Simulação limitada a 50 anos (600 meses): o resultado abaixo
              é o de 50 anos, não o do tempo maior que você informou.
            </p>
          )}
          {!valid ? (
            <p className="rounded-2xl border border-[var(--border)] p-4 text-sm font-semibold text-[var(--dim)]">
              Informe um valor para guardar (ou um valor inicial) e um tempo
              maior que zero para ver o resultado. O cálculo acontece só no
              seu aparelho.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-2xl bg-[var(--surface-alt)] p-4">
                  <p className="eyebrow text-[var(--dim)]">Você guarda</p>
                  <p className="num mt-1 break-words text-xl font-black">{formatBRL(calc.savedCents)}</p>
                  <p className="text-xs font-semibold text-[var(--dim)]">
                    em {calc.months} {calc.months === 1 ? "mês" : "meses"}
                  </p>
                </div>
                <div className="rounded-2xl bg-[var(--surface-alt)] p-4">
                  <p className="eyebrow text-[var(--dim)]">Juros a seu favor</p>
                  <p className="num mt-1 break-words text-xl font-black text-[var(--income)]">
                    {formatBRL(calc.interestCents)}
                  </p>
                  <p className="text-xs font-semibold text-[var(--dim)]">
                    {(calc.monthlyRate * 100).toLocaleString("pt-BR", {
                      minimumFractionDigits: 2, maximumFractionDigits: 2,
                    })}% ao mês
                  </p>
                </div>
                <div className="hero-panel rounded-2xl p-4">
                  <p className="eyebrow text-white/70">Total no fim</p>
                  <p className="num mt-1 break-words text-xl font-black">{formatBRL(calc.finalCents)}</p>
                  <p className="text-xs font-semibold text-white/80">
                    guardado + juros
                  </p>
                </div>
              </div>

              <figure aria-label="Evolução do saldo ano a ano">
                <div className="chart-track flex h-36 items-end gap-1 sm:gap-1.5">
                  {calc.bars.map((b) => (
                    <div key={b.year}
                      title={`Ano ${b.year}: ${formatBRL(b.cents)}`}
                      className="chart-bar min-w-0 flex-1 bg-[var(--brand)]"
                      style={{ height: `${Math.max(2, (b.cents / maxBar) * 100)}%` }} />
                  ))}
                </div>
                <figcaption className="mt-1.5 flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-[11px] font-bold text-[var(--dim)]">
                  <span>Ano 1 · {formatBRL(calc.bars[0]?.cents ?? 0)}</span>
                  <span>
                    Ano {calc.bars.length} · {formatBRL(calc.finalCents)}
                  </span>
                </figcaption>
              </figure>
            </>
          )}
          </>
          )}
        </div>
      </GateView>
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/* 5) Viagens com orçamento                                            */
/* ------------------------------------------------------------------ */

export function TripsDialog({
  token, showNotice, onClose, onOpenPlans,
}: FeatureDialogProps) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<TripOut | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [destination, setDestination] = useState("");
  const [budget, setBudget] = useState("");
  const [startDate, setStartDate] = useState(todayStr());
  const [endDate, setEndDate] = useState(todayStr());
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [error, setError] = useState("");

  const trips = useQuery({
    queryKey: ["trips"],
    queryFn: () => apiX.tripsList({ token }),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["trips"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const fail = (e: unknown) =>
    setError(errMsg(e, "Não foi possível concluir. Tente de novo."));

  const save = useMutation({
    mutationFn: (args: {
      id?: number; name: string; destination: string;
      budgetCents: number; startDate: string; endDate: string;
    }) => apiX.tripSave({ token, ...args }),
    onSuccess: () => {
      setError(""); setFormOpen(false); setEditing(null);
      refresh();
      showNotice?.(editing ? "Viagem atualizada." : "Viagem criada.");
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (id: number) => apiX.tripDelete({ token, id }),
    onSuccess: () => {
      setError(""); setDeletingId(null); refresh();
      showNotice?.("Viagem excluída. Os lançamentos dela continuam no painel.");
    },
    onError: fail,
  });

  const openNew = () => {
    setEditing(null); setName(""); setDestination(""); setBudget("");
    setStartDate(todayStr()); setEndDate(todayStr());
    setError(""); setFormOpen(true);
  };
  const openEdit = (trip: TripOut) => {
    setEditing(trip); setName(trip.name); setDestination(trip.destination);
    setBudget(centsToInput(trip.budgetCents));
    setStartDate(trip.startDate); setEndDate(trip.endDate);
    setError(""); setFormOpen(true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const budgetCents = parseMoneyToCents(budget);
    if (!name.trim()) { setError("Dê um nome à viagem (ex.: Férias em julho)."); return; }
    if (budgetCents === null || budgetCents < 0) {
      setError("Informe o orçamento da viagem, por exemplo 3.000,00.");
      return;
    }
    if (!startDate || !endDate) { setError("Informe as datas da viagem."); return; }
    if (endDate < startDate) {
      setError("A data de volta não pode ser antes da data de ida.");
      return;
    }
    save.mutate({
      ...(editing ? { id: editing.id } : {}),
      name: name.trim(), destination: destination.trim(),
      budgetCents, startDate, endDate,
    });
  };

  const list = trips.data?.trips ?? [];
  return (
    <Shell title="Viagens" onClose={onClose} wide>
      <GateView token={token} feature="viagem" featureLabel="Viagens"
        onOpenPlans={onOpenPlans}>
        <div className="space-y-4">
          <p className="flex items-start gap-2 text-sm font-semibold text-[var(--dim)]">
            <Plane size={16} className="mt-0.5 shrink-0 text-[var(--brand)]" aria-hidden />
            <span className="min-w-0">
            Crie a viagem com um orçamento e vincule os lançamentos a ela
            no formulário de lançamento (campo Viagem): o gasto e o que
            resta do orçamento aparecem aqui.
          </span>
          </p>

          {!formOpen && (
            <button type="button" className={btnPrimary} onClick={openNew}>
              <Plus size={16} /> Nova viagem
            </button>
          )}

          {formOpen && (
            <form onSubmit={submit}
              className="grid gap-3 rounded-2xl border border-[var(--border)] p-4 sm:grid-cols-2">
              <p className="text-sm font-black sm:col-span-2">
                {editing ? `Editar viagem: ${editing.name}` : "Nova viagem"}
              </p>
              <label className={labelCls}>
                Nome
                <input aria-label="Nome da viagem" value={name} maxLength={80}
                  placeholder="Ex.: Férias em julho"
                  onChange={(e) => setName(e.target.value)} className={inputCls} />
              </label>
              <label className={labelCls}>
                Destino
                <input aria-label="Destino" value={destination} maxLength={80}
                  placeholder="Ex.: Salvador, BA"
                  onChange={(e) => setDestination(e.target.value)} className={inputCls} />
              </label>
              <label className={labelCls}>
                Orçamento (R$)
                <input aria-label="Orçamento da viagem" value={budget}
                  inputMode="decimal" placeholder="3.000,00"
                  onChange={(e) => setBudget(e.target.value)}
                  className={`${inputCls} num`} />
              </label>
              <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                <label className={labelCls}>
                  Ida
                  <input aria-label="Data de ida" type="date" value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className={`${inputCls} num`} />
                </label>
                <label className={labelCls}>
                  Volta
                  <input aria-label="Data de volta" type="date" value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className={`${inputCls} num`} />
                </label>
              </div>
              {error && <div className="sm:col-span-2"><ErrorBox message={error} /></div>}
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <button type="submit" disabled={save.isPending} className={btnPrimary}>
                  {save.isPending ? "Salvando…" : editing ? "Salvar viagem" : "Criar viagem"}
                </button>
                <button type="button" className={btnGhost}
                  onClick={() => { setFormOpen(false); setEditing(null); }}>
                  Cancelar
                </button>
              </div>
            </form>
          )}

          {error && !formOpen && <ErrorBox message={error} />}
          {trips.isPending && <Loading label="Carregando viagens…" />}
          {trips.isError && (
            <div className="space-y-3">
              <ErrorBox message={errMsg(trips.error, "Não foi possível carregar as viagens.")} />
              <button type="button" className={btnGhost}
                onClick={() => void trips.refetch()}>
                Tentar de novo
              </button>
            </div>
          )}
          {trips.data && list.length === 0 && (
            <p className="rounded-2xl border border-[var(--border)] p-4 text-sm font-semibold text-[var(--dim)]">
              Nenhuma viagem ainda. Crie a primeira para acompanhar o
              orçamento dela separado do resto do mês.
            </p>
          )}
          <ul className="space-y-3">
            {list.map((trip) => {
              const pct = trip.budgetCents > 0
                ? Math.min(100, Math.round((trip.spentCents / trip.budgetCents) * 100))
                : 0;
              const over = trip.remainingCents < 0;
              return (
                <li key={trip.id} className="rounded-2xl border border-[var(--border)] p-4">
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="text-base font-black">{trip.name}</p>
                      <p className="text-[13px] font-semibold text-[var(--dim)]">
                        {trip.destination ? `${trip.destination} · ` : ""}
                        {dateLabelBR(trip.startDate)} a {dateLabelBR(trip.endDate)}
                        {" · "}{trip.txCount} {trip.txCount === 1 ? "lançamento" : "lançamentos"}
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <button type="button" aria-label={`Editar ${trip.name}`}
                        className="grid h-11 w-11 place-items-center rounded-full bg-[var(--surface-alt)] lg:h-10 lg:w-10"
                        onClick={() => openEdit(trip)}>
                        <Pencil size={16} />
                      </button>
                      <button type="button" aria-label={`Excluir ${trip.name}`}
                        className="grid h-11 w-11 place-items-center rounded-full bg-[var(--surface-alt)] text-[var(--expense)] lg:h-10 lg:w-10"
                        onClick={() => setDeletingId(trip.id)}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--surface-alt)]"
                    role="progressbar" aria-valuenow={pct} aria-valuemin={0}
                    aria-valuemax={100} aria-label={`Orçamento usado: ${pct}%`}>
                    <div className={`bar-fill h-full rounded-full ${over ? "bg-[var(--expense)]" : "bg-[var(--amber)]"}`}
                      style={{ width: `${pct}%` }} />
                  </div>
                  <dl className="num mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">Orçamento</dt>
                      <dd className="font-black">{formatBRL(trip.budgetCents)}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">Gasto</dt>
                      <dd className="font-black">{formatBRL(trip.spentCents)}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">A pagar</dt>
                      <dd className="font-black">{formatBRL(trip.pendingCents)}</dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
                        {over ? "Passou do orçamento" : "Resta"}
                      </dt>
                      <dd className={`font-black ${over ? "text-[var(--expense)]" : "text-[var(--income)]"}`}>
                        {formatBRL(Math.abs(trip.remainingCents))}
                      </dd>
                    </div>
                  </dl>
                  {deletingId === trip.id && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--surface-alt)] p-3">
                      <p className="min-w-0 flex-1 basis-52 text-sm font-bold">
                        Excluir a viagem “{trip.name}”? Os lançamentos dela
                        continuam no painel, só perdem o vínculo.
                      </p>
                      <button type="button" disabled={remove.isPending}
                        className="min-h-11 flex-1 basis-32 rounded-full bg-[var(--expense)] px-4 py-2.5 text-sm font-black text-[var(--on-expense)] disabled:opacity-60 sm:flex-none lg:min-h-0 sm:basis-auto"
                        onClick={() => remove.mutate(trip.id)}>
                        {remove.isPending ? "Excluindo…" : "Excluir"}
                      </button>
                      <button type="button" className={btnGhost}
                        onClick={() => setDeletingId(null)}>
                        Manter
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </GateView>
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/* 6) Importar: foto do comprovante (OCR no aparelho) ou arquivo       */
/* ------------------------------------------------------------------ */

/* OCR nativo do navegador (Shape Detection API). Nem todo navegador
   tem: sem ele, a tela avisa com honestidade e a pessoa preenche os
   campos à mão (a foto continua só no aparelho). */
type DetectedTextLike = { rawValue: string };
type TextDetectorLike = {
  detect: (source: ImageBitmap) => Promise<DetectedTextLike[]>;
};
declare global {
  interface Window {
    TextDetector?: new (options?: { languages?: string[] }) => TextDetectorLike;
  }
}

const PAYMENT_METHODS: PaymentMethod[] = [
  "Pix", "Transferência bancária", "Cartão de Crédito", "Cartão de Débito",
  "Dinheiro", "Cartão Corp (VR)", "Boleto", "Outro",
];

function TypeToggle({ value, onChange }: {
  value: "receita" | "despesa";
  onChange: (v: "receita" | "despesa") => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Tipo de lançamento">
      <button type="button" aria-pressed={value === "despesa"}
        onClick={() => onChange("despesa")}
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-sm font-black ${value === "despesa"
          ? "border-[var(--expense)] bg-[var(--expense)] text-[var(--on-expense)]"
          : "border-[var(--border)] text-[var(--dim)]"}`}>
        <ArrowDownRight size={16} /> Despesa
      </button>
      <button type="button" aria-pressed={value === "receita"}
        onClick={() => onChange("receita")}
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-sm font-black ${value === "receita"
          ? "border-[var(--income)] bg-[var(--income)] text-[var(--on-income)]"
          : "border-[var(--border)] text-[var(--dim)]"}`}>
        <ArrowUpRight size={16} /> Receita
      </button>
    </div>
  );
}

function PhotoImportTab({ token, categories, showNotice, onImported }: {
  token: string; categories: FeatureCategory[];
  showNotice?: (msg: string) => void; onImported?: () => void;
}) {
  const queryClient = useQueryClient();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [ocrStatus, setOcrStatus] = useState<
    "idle" | "reading" | "done" | "unsupported" | "failed">("idle");
  const [pastedText, setPastedText] = useState("");
  const [type, setType] = useState<"receita" | "despesa">("despesa");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayStr());
  const [description, setDescription] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<string>("");
  const [categoryId, setCategoryId] = useState<number | 0>(0);
  const [error, setError] = useState("");
  const [savedMsg, setSavedMsg] = useState("");

  const options = categories.filter((c) => c.type === type);
  useEffect(() => {
    if (!options.some((c) => c.id === categoryId)) {
      setCategoryId(options[0]?.id ?? 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, categories]);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyReceipt = (text: string) => {
    const parsed = parseReceiptText(text);
    if (parsed.amountCents !== null) setAmount(centsToInput(parsed.amountCents));
    if (parsed.date) setDate(parsed.date);
    if (parsed.description) setDescription(parsed.description);
    if (parsed.paymentMethod) setPaymentMethod(parsed.paymentMethod);
    setType(parsed.type);
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setError(""); setSavedMsg("");
    // Tipo e tamanho ANTES de prévia/bitmap: arquivo errado não
    // entra no leitor de imagem do navegador.
    const looksImage = file.type.startsWith("image/")
      || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name);
    if (!looksImage) {
      setError("Escolha uma imagem do comprovante (JPG, PNG ou WebP).");
      return;
    }
    if (file.size === 0 || file.size > 15 * 1024 * 1024) {
      setError("Foto grande demais (máximo 15 MB). Tire outra foto ou reduza o tamanho.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(file));
    if (typeof window.TextDetector === "undefined") {
      setOcrStatus("unsupported");
      return;
    }
    setOcrStatus("reading");
    try {
      const bitmap = await createImageBitmap(file);
      const detector = new window.TextDetector({ languages: ["pt", "en"] });
      const found = await detector.detect(bitmap);
      bitmap.close();
      const text = found.map((f) => f.rawValue).join("\n").trim();
      if (!text) { setOcrStatus("failed"); return; }
      setPastedText(text);
      applyReceipt(text);
      setOcrStatus("done");
    } catch {
      setOcrStatus("failed");
    }
  };

  const save = useMutation({
    // Salva pela importação com origem "foto": o servidor confere o
    // recurso do plano e a proteção contra duplicado vale também
    // aqui (salvar o mesmo comprovante de novo não duplica).
    mutationFn: (amountCents: number) => apiX.importTransactions({
      token, source: "foto",
      entries: [{
        date, type,
        category: options.find((c) => c.id === categoryId)?.name ?? "Outros",
        description: description.trim(), amountCents,
        paymentMethod: (paymentMethod || null) as PaymentMethod | null,
      }],
    }),
    onSuccess: (r) => {
      setError("");
      // Limpa tudo: o mesmo comprovante não salva duas vezes por
      // toque repetido; para outro, fotografa/cola de novo.
      setAmount(""); setDescription(""); setPastedText("");
      setPaymentMethod(""); setDate(todayStr()); setOcrStatus("idle");
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      setSavedMsg(r.imported > 0
        ? "Lançamento salvo a partir da foto. Você pode importar outra."
        : "Esse lançamento já existia e não foi duplicado. Você pode importar outra foto.");
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      showNotice?.("Lançamento salvo a partir da foto.");
      onImported?.();
    },
    onError: (e) => setError(errMsg(e, "Não foi possível salvar. Tente de novo.")),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const amountCents = parseAmountInput(amount);
    if (amountCents === null) { setError("Confira o valor, por exemplo 150,00."); return; }
    if (!date) { setError("Escolha a data do lançamento."); return; }
    if (!description.trim()) { setError("Escreva uma descrição para o lançamento."); return; }
    if (!categoryId) { setError("Escolha uma categoria."); return; }
    save.mutate(amountCents);
  };

  return (
    <div className="space-y-4">
      <p className="flex items-start gap-2 rounded-2xl bg-[var(--surface-alt)] p-4 text-sm font-semibold text-[var(--dim)]">
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-[var(--brand)]" aria-hidden />
            <span className="min-w-0">
        A foto é lida <strong className="text-[var(--text)]">só no seu
        aparelho</strong> e nunca é enviada ao servidor. Confira os campos
        abaixo antes de salvar — a leitura automática pode errar.
      </span>
          </p>

      <label className={`${btnPrimary} w-full cursor-pointer sm:w-auto`}>
        <Camera size={17} />
        {previewUrl ? "Trocar foto do comprovante" : "Fotografar ou escolher comprovante"}
        <input type="file" accept="image/*" capture="environment" className="sr-only"
          aria-label="Foto do comprovante"
          onChange={(e) => { void onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
      </label>

      {previewUrl && (
        <img src={previewUrl} alt="Prévia do comprovante"
          className="max-h-72 w-full rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] object-contain object-center" />
      )}
      {ocrStatus === "reading" && (
        <p role="status" className="text-sm font-bold text-[var(--dim)]">
          Lendo o comprovante no aparelho…
        </p>
      )}
      {ocrStatus === "done" && (
        <OkBox>Li o comprovante e preenchi os campos abaixo. Confira tudo antes de salvar.</OkBox>
      )}
      {ocrStatus === "unsupported" && (
        <p role="status" className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-sm font-bold">
          Este navegador não lê texto de foto no aparelho (OCR indisponível),
          então não consigo preencher sozinho. Preencha os campos abaixo à
          mão — ou cole o texto do comprovante no campo de texto.
        </p>
      )}
      {ocrStatus === "failed" && (
        <p role="status" className="rounded-lg bg-[var(--amber-soft)] px-3 py-2.5 text-sm font-bold">
          Não consegui ler o texto desta foto. Tente uma foto mais nítida e
          reta, ou preencha os campos abaixo à mão.
        </p>
      )}

      <details className="rounded-2xl border border-[var(--border)] p-3.5">
        <summary className="cursor-pointer text-sm font-extrabold">
          Colar o texto do comprovante
        </summary>
        <label className={`${labelCls} mt-3`}>
          Texto
          <textarea aria-label="Texto do comprovante" value={pastedText} rows={4}
            placeholder="Cole aqui o texto do comprovante (ex.: do aplicativo do banco)"
            onChange={(e) => setPastedText(e.target.value)}
            className={`${inputCls} normal-case tracking-normal`} />
        </label>
        <button type="button" className={`${btnGhost} mt-2`}
          disabled={!pastedText.trim()}
          onClick={() => { applyReceipt(pastedText); setSavedMsg(""); }}>
          Preencher pelos dados do texto
        </button>
      </details>

      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm font-black">Revise antes de salvar</p>
        <TypeToggle value={type} onChange={setType} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelCls}>
            Valor (R$)
            <input aria-label="Valor" value={amount} inputMode="decimal"
              placeholder="150,00" onChange={(e) => setAmount(e.target.value)}
              className={`${inputCls} num text-lg`} />
          </label>
          <label className={labelCls}>
            Data
            <input aria-label="Data" type="date" value={date}
              onChange={(e) => setDate(e.target.value)} className={`${inputCls} num`} />
          </label>
          <label className={`${labelCls} sm:col-span-2`}>
            Descrição
            <input aria-label="Descrição" value={description} maxLength={140}
              placeholder="Ex.: Pix para Maria Silva"
              onChange={(e) => setDescription(e.target.value)} className={inputCls} />
          </label>
          <label className={labelCls}>
            Categoria
            <select aria-label="Categoria" value={categoryId}
              onChange={(e) => setCategoryId(Number(e.target.value))}
              className={inputCls}>
              {options.length === 0 && <option value={0}>Sem categorias</option>}
              {options.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className={labelCls}>
            Forma de pagamento
            <select aria-label="Forma de pagamento" value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className={inputCls}>
              <option value="">Não informar</option>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
        </div>
        {error && <ErrorBox message={error} />}
        {savedMsg && <OkBox>{savedMsg}</OkBox>}
        <button type="submit" disabled={save.isPending} className={btnPrimary}>
          {save.isPending ? "Salvando…" : "Salvar lançamento"}
        </button>
      </form>
    </div>
  );
}

type EditableRow = ImportRow & { include: boolean };
const MAPPING_FIELDS: { key: keyof ColumnMapping; label: string }[] = [
  { key: "date", label: "Data *" },
  { key: "description", label: "Descrição *" },
  { key: "amount", label: "Valor (com sinal)" },
  { key: "credit", label: "Crédito / entrada" },
  { key: "debit", label: "Débito / saída" },
  { key: "type", label: "Tipo (receita/despesa)" },
  { key: "category", label: "Categoria" },
];
const PREVIEW_PAGE_SIZE = 100;

function FileImportTab({ token, categories, showNotice, onImported }: {
  token: string; categories: FeatureCategory[];
  showNotice?: (msg: string) => void; onImported?: () => void;
}) {
  const queryClient = useQueryClient();
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<ImportParseResult | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [doneMsg, setDoneMsg] = useState("");
  const [previewPage, setPreviewPage] = useState(0);

  const toEditable = (list: ImportRow[]): EditableRow[] =>
    list.map((r) => ({ ...r, include: true }));

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setReading(true); setError(""); setDoneMsg("");
    setFileName(file.name);
    try {
      const parsed = await parseImportFile(file);
      setResult(parsed);
      setMapping(parsed.mapping);
      setRows(toEditable(parsed.rows));
      setPreviewPage(0);
      if (!parsed.needsMapping && parsed.rows.length === 0) {
        setError("Li o arquivo, mas não achei lançamentos válidos (data + valor). Confira o período exportado e tente de novo.");
      }
    } catch (e) {
      setResult(null); setRows([]);
      setError(errMsg(e, "Não foi possível ler este arquivo."));
    } finally {
      setReading(false);
    }
  };

  const applyChosenMapping = () => {
    if (!result || !mapping) return;
    const chosen = Object.values(mapping).filter((v) => v >= 0);
    if (new Set(chosen).size !== chosen.length) {
      setError("A mesma coluna está escolhida para dois campos. Cada campo precisa da sua própria coluna.");
      return;
    }
    const mapped = applyMapping(result.table, mapping, result.invoice);
    setRows(toEditable(mapped));
    setPreviewPage(0);
    setResult({ ...result, rows: mapped, needsMapping: false });
    setError(mapped.length === 0
      ? "Com esse mapeamento não achei lançamentos válidos. Confira as colunas de data e valor."
      : "");
  };

  const patchRow = (idx: number, patch: Partial<EditableRow>) =>
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));

  const mappingDirty = Boolean(result && mapping
    && JSON.stringify(mapping) !== JSON.stringify(result.mapping));
  const selected = rows.filter((r) => r.include);
  const totals = useMemo(() => ({
    receitas: selected.filter((r) => r.type === "receita")
      .reduce((s, r) => s + r.amountCents, 0),
    despesas: selected.filter((r) => r.type === "despesa")
      .reduce((s, r) => s + r.amountCents, 0),
  }), [selected]);

  const importAll = useMutation({
    mutationFn: async () => {
      const entries = selected.map((r) => ({
        date: r.date, type: r.type,
        category: r.category.trim() || "Outros",
        description: r.description.trim() || "Lançamento importado",
        amountCents: r.amountCents,
        paymentMethod: (r.paymentMethod as PaymentMethod | null) ?? null,
      }));
      // Em lotes: extrato grande não estoura uma chamada só.
      const total = { imported: 0, updated: 0, skipped: 0, categoriesCreated: 0 };
      for (let i = 0; i < entries.length; i += 500) {
        const r = await apiX.importTransactions({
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
      setError("");
      const parts = [
        `${r.imported} ${r.imported === 1 ? "lançamento importado" : "lançamentos importados"}`,
      ];
      if (r.skipped > 0) parts.push(`${r.skipped} já existiam e foram pulados`);
      if (r.updated > 0) parts.push(`${r.updated} atualizados`);
      if (r.categoriesCreated > 0) {
        parts.push(`${r.categoriesCreated} ${r.categoriesCreated === 1 ? "categoria criada" : "categorias criadas"}`);
      }
      const msg = `${parts.join(" · ")}.`;
      setDoneMsg(msg);
      setRows([]); setResult(null); setFileName("");
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      showNotice?.(msg);
      onImported?.();
    },
    onError: (e) => setError(errMsg(e, "Não foi possível importar. Tente de novo.")),
  });

  const categoryNames = [...new Set(categories.map((c) => c.name))];

  return (
    <div className="space-y-4">
      <p className="flex items-start gap-2 rounded-2xl bg-[var(--surface-alt)] p-4 text-sm font-semibold text-[var(--dim)]">
        <FileUp size={16} className="mt-0.5 shrink-0 text-[var(--brand)]" aria-hidden />
            <span className="min-w-0">
        Extrato ou fatura de <strong className="text-[var(--text)]">qualquer
        banco</strong>: CSV, TSV, TXT, OFX, XLSX ou PDF. O arquivo é lido só
        no seu aparelho; você revisa a prévia e só os lançamentos marcados
        são importados. Duplicados são barrados na importação.
      </span>
          </p>

      <label className={`${btnPrimary} w-full cursor-pointer sm:w-auto`}>
        <FileUp size={17} />
        {reading ? "Lendo arquivo…" : "Escolher arquivo do extrato"}
        <input type="file" className="sr-only" aria-label="Arquivo do extrato"
          accept=".csv,.tsv,.txt,.ofx,.xlsx,.xls,.pdf"
          onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      {fileName && !reading && (
        <p className="text-sm font-bold text-[var(--dim)]">
          {fileName}{result ? ` · ${result.sourceLabel}` : ""}
        </p>
      )}
      {error && <ErrorBox message={error} />}
      {doneMsg && <OkBox>{doneMsg}</OkBox>}

      {result && result.columns.length > 0 && mapping && (
        <fieldset className="rounded-2xl border border-[var(--border)] p-4">
          <legend className="px-1 text-sm font-black">
            {result.needsMapping
              ? "Quais colunas são quais? (não reconheci tudo sozinho)"
              : "Colunas reconhecidas (ajuste se precisar)"}
          </legend>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {MAPPING_FIELDS.map((field) => (
              <label key={field.key} className={labelCls}>
                {field.label}
                <select aria-label={`Coluna de ${field.label}`}
                  value={mapping[field.key]}
                  onChange={(e) => setMapping({
                    ...mapping, [field.key]: Number(e.target.value),
                  })}
                  className={inputCls}>
                  <option value={-1}>— nenhuma —</option>
                  {result.columns.map((col, i) => {
                    const usedElsewhere = Object.entries(mapping)
                      .some(([k, v]) => k !== field.key && v === i);
                    return (
                      <option key={i} value={i} disabled={usedElsewhere}>
                        {col}{usedElsewhere ? " (já usada em outro campo)" : ""}
                      </option>
                    );
                  })}
                </select>
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
            * obrigatórias. Informe Valor (com sinal) ou Crédito/Débito
            separados. Depois toque em aplicar para montar a prévia.
            {mappingDirty && " Você mudou as colunas: aplique o mapeamento antes de importar (a prévia abaixo ainda é a antiga)."}
            {result.invoice && " Arquivo de fatura detectado: valor positivo é compra e negativo é pagamento."}
          </p>
          <button type="button" className={`${btnGhost} mt-3`}
            disabled={!isMappingComplete(mapping)} onClick={applyChosenMapping}>
            Aplicar mapeamento
          </button>
        </fieldset>
      )}

      {rows.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 basis-56 text-sm font-black">
              Prévia: {selected.length} de {rows.length} marcados
              <span className="num block text-[13px] font-bold text-[var(--dim)]">
                Receitas {formatBRL(totals.receitas)} · Despesas {formatBRL(totals.despesas)}
              </span>
            </p>
            <button type="button" className={btnGhost}
              onClick={() => setRows((p) => p.map((r) => ({ ...r, include: true })))}>
              Marcar todos
            </button>
            <button type="button" className={btnGhost}
              onClick={() => setRows((p) => p.map((r) => ({ ...r, include: false })))}>
              Desmarcar todos
            </button>
          </div>

          <div className="overflow-x-auto overscroll-x-contain rounded-2xl border border-[var(--border)]">
            <table className="w-full min-w-[600px] text-sm sm:min-w-[680px]">
              <thead>
                <tr className="bg-[var(--surface-alt)] text-left text-[11px] font-extrabold uppercase tracking-wide text-[var(--dim)]">
                  <th className="px-3 py-2">Importar</th>
                  <th className="px-3 py-2">Data</th>
                  <th className="px-3 py-2">Descrição</th>
                  <th className="px-3 py-2">Categoria</th>
                  <th className="px-3 py-2">Tipo</th>
                  <th className="px-3 py-2 text-right">Valor</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(
                  Math.min(previewPage, Math.max(0, Math.ceil(rows.length / PREVIEW_PAGE_SIZE) - 1)) * PREVIEW_PAGE_SIZE,
                  Math.min(previewPage, Math.max(0, Math.ceil(rows.length / PREVIEW_PAGE_SIZE) - 1)) * PREVIEW_PAGE_SIZE + PREVIEW_PAGE_SIZE,
                ).map((row, pageIdx) => {
                  const idx = Math.min(previewPage, Math.max(0, Math.ceil(rows.length / PREVIEW_PAGE_SIZE) - 1)) * PREVIEW_PAGE_SIZE + pageIdx;
                  return (
                  <tr key={idx}
                    className={`border-t border-[var(--border)] ${row.include ? "" : "opacity-50"}`}>
                    <td className="px-3 py-2">
                      <input type="checkbox" checked={row.include}
                        aria-label={`Importar ${row.description}`}
                        className="h-5 w-5"
                        onChange={(e) => patchRow(idx, { include: e.target.checked })} />
                    </td>
                    <td className="px-3 py-1.5">
                      <input type="date" aria-label="Data" value={row.date}
                        onChange={(e) => patchRow(idx, { date: e.target.value })}
                        className="rounded-lg border border-transparent bg-transparent px-2 py-1.5 font-semibold outline-none focus:border-[var(--brand)] focus:bg-[var(--bg)]" />
                    </td>
                    <td className="px-3 py-1.5">
                      <input aria-label="Descrição" value={row.description}
                        maxLength={140}
                        onChange={(e) => patchRow(idx, { description: e.target.value })}
                        className="w-full min-w-32 rounded-lg sm:min-w-40 border border-transparent bg-transparent px-2 py-1.5 font-semibold outline-none focus:border-[var(--brand)] focus:bg-[var(--bg)]" />
                    </td>
                    <td className="px-3 py-1.5">
                      <input aria-label="Categoria" value={row.category}
                        maxLength={40} placeholder="Outros" list="import-categories"
                        onChange={(e) => patchRow(idx, { category: e.target.value })}
                        className="w-full min-w-24 rounded-lg sm:min-w-28 border border-transparent bg-transparent px-2 py-1.5 font-semibold outline-none focus:border-[var(--brand)] focus:bg-[var(--bg)]" />
                    </td>
                    <td className="px-3 py-1.5">
                      <select aria-label="Tipo" value={row.type}
                        onChange={(e) => patchRow(idx, {
                          type: e.target.value as "receita" | "despesa",
                        })}
                        className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-1.5 font-semibold outline-none focus:border-[var(--brand)]">
                        <option value="despesa">Despesa</option>
                        <option value="receita">Receita</option>
                      </select>
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      <input aria-label="Valor" inputMode="decimal"
                        defaultValue={(row.amountCents / 100).toFixed(2).replace(".", ",")}
                        key={`${idx}-${row.amountCents}`}
                        onBlur={(e) => {
                          const cents = parseMoneyToCents(e.target.value);
                          if (cents !== null && cents !== 0) {
                            patchRow(idx, { amountCents: Math.abs(cents) });
                          } else e.target.value = (row.amountCents / 100).toFixed(2).replace(".", ",");
                        }}
                        className={`num w-24 rounded-lg sm:w-28 border border-transparent bg-transparent px-2 py-1.5 text-right font-black outline-none focus:border-[var(--brand)] focus:bg-[var(--bg)] ${row.type === "receita" ? "text-[var(--income)]" : "text-[var(--expense)]"}`} />
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {rows.length > PREVIEW_PAGE_SIZE && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="min-w-0 flex-1 basis-52 text-xs font-semibold text-[var(--dim)]">
                Página {Math.min(previewPage, Math.ceil(rows.length / PREVIEW_PAGE_SIZE) - 1) + 1} de{" "}
                {Math.ceil(rows.length / PREVIEW_PAGE_SIZE)} — dá para revisar
                todos os {rows.length} lançamentos antes de importar.
                Marcar/desmarcar todos vale para todas as páginas.
              </p>
              <button type="button" className={btnGhost}
                disabled={previewPage <= 0}
                onClick={() => setPreviewPage((p) => Math.max(0, p - 1))}>
                Anterior
              </button>
              <button type="button" className={btnGhost}
                disabled={previewPage >= Math.ceil(rows.length / PREVIEW_PAGE_SIZE) - 1}
                onClick={() => setPreviewPage((p) => p + 1)}>
                Próxima
              </button>
            </div>
          )}
          <datalist id="import-categories">
            {categoryNames.map((name) => <option key={name} value={name} />)}
          </datalist>

          <button type="button" className={btnPrimary}
            disabled={selected.length === 0 || importAll.isPending || mappingDirty}
            onClick={() => importAll.mutate()}>
            {importAll.isPending
              ? "Importando…"
              : `Importar ${selected.length} ${selected.length === 1 ? "lançamento" : "lançamentos"}`}
          </button>
        </div>
      )}
    </div>
  );
}

export function ImportDialog({
  token, showNotice, onClose, onOpenPlans, categories, onImported,
}: FeatureDialogProps & {
  categories?: FeatureCategory[];
  onImported?: () => void;
}) {
  const [tab, setTab] = useState<"foto" | "arquivo">("foto");
  // Categorias: da prop quando o App já tem; senão busca no dashboard.
  const dash = useQuery({
    queryKey: ["dashboard", "auth", "categorias-importacao"],
    queryFn: () => apiX.getDashboard({
      token, month: todayStr().slice(0, 7),
    }),
    enabled: categories === undefined,
    staleTime: 60_000,
  });
  const cats: FeatureCategory[] = categories
    ?? (dash.data?.categories ?? []).map((c) => ({
      id: c.id, name: c.name, type: c.type,
    }));

  return (
    <Shell title="Importar lançamentos" onClose={onClose} wide>
      <div className="space-y-4">
        <div className="seg grid grid-cols-2 gap-1 rounded-full bg-[var(--surface-alt)] p-1"
          role="tablist" aria-label="Forma de importar">
          <button type="button" role="tab" aria-selected={tab === "foto"}
            onClick={() => setTab("foto")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2.5 text-sm font-black ${tab === "foto"
              ? "bg-[var(--brand)] text-[var(--on-brand)]"
              : "text-[var(--dim)]"}`}>
            <Camera size={16} /> Foto
          </button>
          <button type="button" role="tab" aria-selected={tab === "arquivo"}
            onClick={() => setTab("arquivo")}
            className={`inline-flex items-center justify-center gap-1.5 rounded-full px-3 py-2.5 text-sm font-black ${tab === "arquivo"
              ? "bg-[var(--brand)] text-[var(--on-brand)]"
              : "text-[var(--dim)]"}`}>
            <FileUp size={16} /> Arquivo
          </button>
        </div>

        {tab === "foto" ? (
          <GateView token={token} feature="importar_foto"
            featureLabel="Importar por foto" onOpenPlans={onOpenPlans}>
            <PhotoImportTab token={token} categories={cats}
              showNotice={showNotice} onImported={onImported} />
          </GateView>
        ) : (
          <GateView token={token} feature="importar_extrato"
            featureLabel="Importar extrato/planilha" onOpenPlans={onOpenPlans}>
            <FileImportTab token={token} categories={cats}
              showNotice={showNotice} onImported={onImported} />
          </GateView>
        )}
      </div>
    </Shell>
  );
}

/* ------------------------------------------------------------------ */
/* Novidades: termômetro, cofre, previsão, vazamentos, desafio a      */
/* dois, cápsula, modo salário e dia perfeito — uma tela só, em       */
/* seções, para não poluir o menu. Seção sem plano mostra o caminho   */
/* para os planos em vez de sumir.                                    */
/* ------------------------------------------------------------------ */

function LockedSection({ label, onOpenPlans }: {
  label: string; onOpenPlans?: () => void;
}) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--amber-soft)] p-4 text-center">
      <Lock size={20} className="mx-auto text-[var(--amber)]" aria-hidden />
      <p className="mt-1 text-sm font-black">{label} é de outro plano</p>
      {onOpenPlans && (
        <button type="button" className={`${btnGhost} mt-2`} onClick={onOpenPlans}>
          <Crown size={15} /> Ver planos
        </button>
      )}
    </div>
  );
}

function SectionTitle({ icon, children }: {
  icon: ReactNode; children: ReactNode;
}) {
  return (
    <h3 className="flex items-center gap-2 text-base font-black tracking-tight">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0">{children}</span>
    </h3>
  );
}

/* Preço em horas de vida + árvore do patrimônio (schema v27). */

function formatWorkHours(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return "0 min";
  const totalMinutes = Math.round(hours * 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  const base = m > 0 ? `${h}h ${String(m).padStart(2, "0")}min` : `${h}h`;
  if (h >= 16) {
    const days = (hours / 8).toFixed(1).replace(".", ",").replace(",0", "");
    return `${base} (${days} dias de jornada de 8h)`;
  }
  return base;
}

type ArvoreData = NonNullable<InsightsOut["arvore"]>;

/* Árvore do patrimônio em SVG: tronco pela altura do patrimônio,
   um galho com frutos por caixinha (até 6; o resto entra na legenda)
   e copa que floresce, fica verde, murcha ou seca conforme o mês.
   Posições determinísticas (semente fixa): a árvore não muda de
   forma a cada abertura, só cresce/murcha com os números. */
function PatrimonioTree({ arvore }: { arvore: ArvoreData }) {
  const health = arvore.health;
  const leafColor = health === "florindo" || health === "saudavel"
    ? "#1d9e75" : health === "murcha" ? "#c9a227" : "#9a7b4f";
  const leafColor2 = health === "florindo" || health === "saudavel"
    ? "#0b7a6b" : health === "murcha" ? "#a8841c" : "#7d6238";
  // Escala log: R$ 100 já é muda visível, R$ 1 milhão não estoura.
  const size = Math.min(1, Math.max(0.12,
    Math.log10(Math.max(0, arvore.totalCents) / 100 + 1) / 6));
  const trunkH = 55 + size * 75;
  const canopyR = 34 + size * 52;
  const cx = 160;
  const groundY = 238;
  const canopyCy = groundY - trunkH - canopyR * 0.55;
  const leafCount = health === "seca" ? 10
    : health === "murcha" ? 26 : health === "saudavel" ? 44 : 56;
  let seed = 42;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const leaves = Array.from({ length: leafCount }, (_, i) => {
    const angle = rand() * Math.PI * 2;
    const dist = Math.sqrt(rand()) * canopyR;
    return {
      x: cx + Math.cos(angle) * dist,
      y: canopyCy + Math.sin(angle) * dist * 0.82,
      r: 7 + rand() * 11,
      fill: i % 3 === 0 ? leafColor2 : leafColor,
      opacity: 0.55 + rand() * 0.45,
    };
  });
  const branches = arvore.caixinhas.slice(0, 6);
  const maxCaixinha = Math.max(1, ...branches.map((c) => c.netCents));
  const branchGeo = branches.map((c, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const level = Math.floor(i / 2);
    return {
      c, side, level,
      x2: cx + side * (canopyR * (0.55 + level * 0.22)),
      y2: canopyCy + canopyR * 0.35 - level * canopyR * 0.42,
      fruitR: 4 + (c.netCents / maxCaixinha) * 7,
    };
  });
  const healthLabel = {
    florindo: "florindo — o mês está positivo e o patrimônio cresceu",
    saudavel: "saudável — segurando bem o mês",
    murcha: "murcha — o mês está apertado, mas ela se recupera",
    seca: "seca — sem saldo guardado por enquanto; o primeiro aporte já brota",
  }[health];
  return (
    <div>
      <svg viewBox="0 0 320 260" className="mx-auto w-full max-w-sm"
        role="img"
        aria-label={`Árvore do patrimônio ${healthLabel}. Patrimônio de ${formatBRL(arvore.totalCents)}, com ${arvore.caixinhas.length} caixinha(s).`}>
        <ellipse cx={cx} cy={groundY + 8} rx={105} ry={12}
          fill="var(--surface-alt)" />
        {/* Galhos: um por caixinha, fruto proporcional ao valor. */}
        {branchGeo.map(({ c, side, level, x2, y2 }) => (
          <path key={c.id}
            d={`M ${cx} ${groundY - trunkH * 0.55} Q ${cx + side * 22} ${(groundY - trunkH * 0.55 + y2) / 2} ${x2} ${y2}`}
            fill="none" stroke="#7d5a36" strokeWidth={3.5 - level * 0.7}
            strokeLinecap="round" />
        ))}
        {/* Tronco */}
        <path d={`M ${cx - 7 - size * 6} ${groundY}
                  Q ${cx - 3} ${groundY - trunkH * 0.6} ${cx - 2.5} ${groundY - trunkH}
                  L ${cx + 2.5} ${groundY - trunkH}
                  Q ${cx + 3} ${groundY - trunkH * 0.6} ${cx + 7 + size * 6} ${groundY} Z`}
          fill="#7d5a36" />
        {/* Copa */}
        {leaves.map((l, i) => (
          <circle key={i} cx={l.x} cy={l.y} r={l.r}
            fill={l.fill} opacity={l.opacity} />
        ))}
        {/* Frutos âmbar por cima da copa, um por caixinha */}
        {branchGeo.map(({ c, x2, y2, fruitR }) => (
          <circle key={`fruto-${c.id}`} cx={x2} cy={y2} r={fruitR}
            fill="#f2a81d" stroke="#c77f0a" strokeWidth={1.2}>
            <title>{`${c.name}: ${formatBRL(c.netCents)}`}</title>
          </circle>
        ))}
        {/* Flores âmbar quando florindo */}
        {health === "florindo" && leaves.slice(0, 14).map((l, i) => (
          <circle key={`f${i}`} cx={l.x + 4} cy={l.y - 3} r={3}
            fill="#f2a81d" opacity={0.95} />
        ))}
        {/* Folhas caindo quando murcha/seca */}
        {(health === "murcha" || health === "seca") && [0, 1, 2, 3, 4].map((i) => (
          <ellipse key={`d${i}`} cx={cx - 55 + i * 27} cy={groundY - 14 - (i % 3) * 16}
            rx={5} ry={3} fill={leafColor} opacity={0.8}
            transform={`rotate(${i * 37} ${cx - 55 + i * 27} ${groundY - 14 - (i % 3) * 16})`} />
        ))}
      </svg>
      <p className="text-center text-sm font-semibold text-[var(--dim)]">
        Sua árvore está <strong className="text-[var(--text)]">{healthLabel}</strong>.
      </p>
      <div className="mt-3 grid grid-cols-1 gap-2 text-center text-sm min-[420px]:grid-cols-3">
        <div className="rounded-xl bg-[var(--surface-alt)] p-3">
          <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Patrimônio</p>
          <p className="num break-words font-black">{formatBRL(arvore.totalCents)}</p>
        </div>
        <div className="rounded-xl bg-[var(--surface-alt)] p-3">
          <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Nas caixinhas</p>
          <p className="num break-words font-black">{formatBRL(arvore.caixinhasCents)}</p>
        </div>
        <div className="rounded-xl bg-[var(--surface-alt)] p-3">
          <p className="text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">Este mês</p>
          <p className={`font-black ${arvore.monthNetCents >= 0 ? "text-[var(--income)]" : "text-[var(--expense)]"}`}>
            {arvore.monthNetCents >= 0 ? "+" : "−"}{formatBRL(Math.abs(arvore.monthNetCents))}
          </p>
        </div>
      </div>
      {arvore.caixinhas.length === 0 ? (
        <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
          Nenhuma caixinha ainda: cadastre uma e ela vira um galho com
          fruto âmbar na árvore.
        </p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm">
          {arvore.caixinhas.map((c) => (
            <li key={c.id} className="flex items-center gap-2">
              <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#f2a81d]" />
              <span className="min-w-0 flex-1 truncate font-bold">{c.name}</span>
              {c.goalCents !== null && c.goalCents > 0 && (
                <span className="text-xs font-semibold text-[var(--dim)]">
                  {Math.min(100, Math.round((c.netCents / c.goalCents) * 100))}% da meta
                </span>
              )}
              <span className="font-black">{formatBRL(c.netCents)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
        Patrimônio contado uma vez só: o saldo do painel já inclui o
        dinheiro das caixinhas — elas mostram onde ele está guardado.
        {arvore.availableCents !== 0 && (
          <> Fora das caixinhas: {formatBRL(arvore.availableCents)}.</>
        )}
      </p>
    </div>
  );
}

export function InsightsDialog({ token, showNotice, onClose, onOpenPlans }:
  FeatureDialogProps) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const insights = useQuery({
    queryKey: ["insights"],
    queryFn: () => apiX.insightsOverview({ token }),
  });
  const almost = useQuery({
    queryKey: ["almost"],
    queryFn: () => apiX.almostList({ token }),
  });
  const capsules = useQuery({
    queryKey: ["capsules"],
    queryFn: () => apiX.capsuleList({ token }),
  });
  const duo = useQuery({
    queryKey: ["duo"],
    queryFn: () => apiX.duoList({ token }),
  });
  const perfectDay = useQuery({
    queryKey: ["perfect-day"],
    queryFn: () => apiX.perfectDayList({ token }),
  });
  const refresh = (key: string) =>
    queryClient.invalidateQueries({ queryKey: [key] });
  const fail = (e: unknown) => setError(errMsg(e, "Algo deu errado. Tente de novo."));

  const [almostDesc, setAlmostDesc] = useState("");
  const [almostAmount, setAlmostAmount] = useState("");
  const almostCreate = useMutation({
    mutationFn: () => {
      const cents = parseAmountInput(almostAmount);
      if (!almostDesc.trim()) throw new Error("O que você quase comprou?");
      if (!cents) throw new Error("Informe quanto custava.");
      return apiX.almostCreate({ token, description: almostDesc.trim(), amountCents: cents });
    },
    onSuccess: () => {
      setAlmostDesc(""); setAlmostAmount(""); setError("");
      refresh("almost"); showNotice?.("Guardado no cofre do quase comprei.");
    },
    onError: fail,
  });
  const almostDelete = useMutation({
    mutationFn: (id: number) => apiX.almostDelete({ token, id }),
    onSuccess: () => refresh("almost"), onError: fail,
  });

  const [capsuleAmount, setCapsuleAmount] = useState("");
  const [capsuleNote, setCapsuleNote] = useState("");
  const [capsuleDate, setCapsuleDate] = useState("");
  const capsuleCreate = useMutation({
    mutationFn: () => {
      const cents = parseMoneyToCents(capsuleAmount);
      if (cents === null || cents < 0) throw new Error("Informe sua previsão de saldo.");
      if (!capsuleDate) throw new Error("Escolha a data de revelar.");
      return apiX.capsuleCreate({
        token, predictionCents: cents,
        note: capsuleNote.trim() || null, revealDate: capsuleDate,
      });
    },
    onSuccess: () => {
      setCapsuleAmount(""); setCapsuleNote(""); setCapsuleDate("");
      setError(""); refresh("capsules");
      showNotice?.("Cápsula enterrada. Só revela na data.");
    },
    onError: fail,
  });
  const capsuleDelete = useMutation({
    mutationFn: (id: number) => apiX.capsuleDelete({ token, id }),
    onSuccess: () => refresh("capsules"), onError: fail,
  });

  const [duoUsername, setDuoUsername] = useState("");
  const [duoTitle, setDuoTitle] = useState("");
  const [duoTarget, setDuoTarget] = useState("");
  const [duoDeadline, setDuoDeadline] = useState("");
  const [duoAmounts, setDuoAmounts] = useState<Record<number, string>>({});
  const duoCreate = useMutation({
    mutationFn: () => {
      const cents = parseAmountInput(duoTarget);
      if (!duoUsername.trim()) throw new Error("Informe o @ da outra pessoa.");
      if (!duoTitle.trim()) throw new Error("Dê um nome ao desafio.");
      if (!cents) throw new Error("Informe a meta do desafio.");
      return apiX.duoCreate({
        token, username: duoUsername.trim(), title: duoTitle.trim(),
        targetCents: cents, deadline: duoDeadline || null,
      });
    },
    onSuccess: () => {
      setDuoUsername(""); setDuoTitle(""); setDuoTarget("");
      setDuoDeadline(""); setError(""); refresh("duo");
      showNotice?.("Convite enviado. A pessoa aceita ou recusa pela notificação.");
    },
    onError: fail,
  });
  const duoRespond = useMutation({
    mutationFn: (v: { id: number; accept: boolean }) =>
      apiX.duoRespond({ token, ...v }),
    onSuccess: () => { setError(""); refresh("duo"); }, onError: fail,
  });
  const duoContribute = useMutation({
    mutationFn: (id: number) => {
      const cents = parseAmountInput(duoAmounts[id] ?? "");
      if (!cents) throw new Error("Informe quanto você guardou.");
      return apiX.duoContribute({ token, id, amountCents: cents });
    },
    onSuccess: (_r, id) => {
      setDuoAmounts((m) => ({ ...m, [id]: "" }));
      setError(""); refresh("duo");
    },
    onError: fail,
  });
  const duoCancel = useMutation({
    mutationFn: (id: number) => apiX.duoCancel({ token, id }),
    onSuccess: () => refresh("duo"), onError: fail,
  });

  const [dayItems, setDayItems] = useState<{ label: string; amount: string }[] | null>(null);
  const dayRows = dayItems ?? (perfectDay.data?.items ?? [])
    .map((i) => ({ label: i.label, amount: centsToInput(i.amountCents) }));
  const dayTotalCents = dayRows.reduce(
    (s, i) => s + (parseMoneyToCents(i.amount) ?? 0), 0);
  const daySave = useMutation({
    mutationFn: () => apiX.perfectDaySave({
      token,
      items: dayRows
        .filter((i) => i.label.trim())
        .map((i) => {
          const cents = parseAmountInput(i.amount);
          if (!cents) throw new Error(`Informe o custo de "${i.label}".`);
          return { label: i.label.trim(), amountCents: cents };
        }),
    }),
    onSuccess: () => {
      setError(""); refresh("perfect-day");
      showNotice?.("Dia perfeito salvo.");
    },
    onError: fail,
  });

  const [priceToConvert, setPriceToConvert] = useState("");
  const workSave = useMutation({
    mutationFn: (v: { monthlyIncomeCents: number | null; hoursPerMonth: number }) =>
      apiX.workProfileSave({ token, ...v }),
    onSuccess: () => {
      setError(""); refresh("insights");
      showNotice?.("Renda e jornada salvas. Suas horas de vida foram recalculadas.");
    },
    onError: fail,
  });

  const data = insights.data;
  const loading = insights.isPending || almost.isPending
    || capsules.isPending || duo.isPending || perfectDay.isPending;

  return (
    <Shell title="Novidades para você" onClose={onClose} wide>
      <div className="space-y-7">
        {error && <ErrorBox message={error} />}
        {(insights.isError || almost.isError || capsules.isError
          || duo.isError || perfectDay.isError) && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-bold text-[var(--expense)]">
            <span className="min-w-0 flex-1">
              Não foi possível carregar parte das novidades.
            </span>
            <button type="button" className={btnGhost}
              onClick={() => {
                void insights.refetch(); void almost.refetch();
                void capsules.refetch(); void duo.refetch();
                void perfectDay.refetch();
              }}>
              Tentar de novo
            </button>
          </div>
        )}
        {loading && <Loading label="Carregando suas novidades…" />}

        {data && (
          <section className="space-y-2">
            <SectionTitle icon={<Thermometer size={16} aria-hidden />}>Termômetro de liberdade</SectionTitle>
            {data.termometro ? (
              <div className="rounded-2xl bg-[var(--surface-alt)] p-4">
                <p className="text-3xl font-black">
                  {data.termometro.freedomDays === null
                    ? "—"
                    : `${data.termometro.freedomDays} dias`}
                </p>
                <p className="mt-1 text-sm font-semibold text-[var(--dim)]">
                  É quanto tempo você viveria sem salário com o saldo atual
                  de {formatBRL(data.termometro.balanceCents)}, gastando em
                  média {formatBRL(data.termometro.avgDailyExpenseCents)} por
                  dia (média dos últimos {data.termometro.observedDays} dias).
                  {data.termometro.caixinhasCents > 0 && (
                    <> Nas caixinhas: {formatBRL(data.termometro.caixinhasCents)}.</>
                  )}
                </p>
              </div>
            ) : <LockedSection label="Termômetro de liberdade" onOpenPlans={onOpenPlans} />}
          </section>
        )}

        {data && (
          <section className="space-y-2">
            <SectionTitle icon={<TreePine size={16} aria-hidden />}>Árvore do patrimônio</SectionTitle>
            {data.arvore
              ? <PatrimonioTree arvore={data.arvore} />
              : <LockedSection label="Árvore do patrimônio" onOpenPlans={onOpenPlans} />}
          </section>
        )}

        <section className="space-y-2">
          <SectionTitle icon={<PiggyBank size={16} aria-hidden />}>Cofre do quase comprei</SectionTitle>
          <p className="text-sm font-semibold text-[var(--dim)]">
            Desistiu de uma compra? Registra aqui: este mês você já
            "ganhou" {formatBRL(almost.data?.monthTotalCents ?? 0)} não
            comprando ({formatBRL(almost.data?.totalCents ?? 0)} no total).
          </p>
          <form className="flex flex-wrap items-end gap-2"
            onSubmit={(e: FormEvent) => { e.preventDefault(); almostCreate.mutate(); }}>
            <label className="min-w-40 flex-1">
              <span className={labelCls}>Quase comprei</span>
              <input className={inputCls} value={almostDesc}
                onChange={(e) => setAlmostDesc(e.target.value)}
                placeholder="Ex.: tênis novo" maxLength={140} />
            </label>
            <label className="flex-1 basis-32 sm:flex-none sm:basis-auto sm:w-32">
              <span className={labelCls}>Custava (R$)</span>
              <input className={inputCls} value={almostAmount}
                onChange={(e) => setAlmostAmount(e.target.value)}
                inputMode="decimal" placeholder="0,00" />
            </label>
            <button type="submit" className={btnPrimary}
              disabled={almostCreate.isPending}>
              <Plus size={16} /> Guardar
            </button>
          </form>
          {(almost.data?.items ?? []).slice(0, 8).map((i) => (
            <div key={i.id}
              className="flex items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-bold">{i.description}</span>
              <span className="num shrink-0 font-black text-[var(--brand)]">{formatBRL(i.amountCents)}</span>
              <button type="button" aria-label={`Apagar ${i.description}`}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--surface-alt)] lg:h-9 lg:w-9"
                onClick={() => almostDelete.mutate(i.id)}>
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </section>

        {data && (
          <section className="space-y-2">
            <SectionTitle icon={<Sparkles size={16} aria-hidden />}>Previsão de fatura</SectionTitle>
            {data.previsaoFatura === null
              ? <LockedSection label="Previsão de fatura" onOpenPlans={onOpenPlans} />
              : data.previsaoFatura.length === 0
                ? <p className="text-sm font-semibold text-[var(--dim)]">
                    Nenhum cartão cadastrado ainda.
                  </p>
                : data.previsaoFatura.map((f) => (
                  <div key={f.cardId}
                    className="rounded-2xl bg-[var(--surface-alt)] p-4 text-sm">
                    <p className="font-black">{f.cardName}</p>
                    <p className="mt-1 font-semibold text-[var(--dim)]">
                      Já gastou {formatBRL(f.spentCents)} neste ciclo
                      (dia {f.daysElapsed} de {f.daysTotal}). Nesse ritmo, a
                      fatura deve fechar em cerca de{" "}
                      <strong className="text-[var(--text)]">
                        {formatBRL(f.projectedCents)}
                      </strong>{" "}
                      — fecha em {dateLabelBR(f.cycleEnd)}, vence em{" "}
                      {dateLabelBR(f.dueDate)}.
                    </p>
                  </div>
                ))}
          </section>
        )}

        {data && (
          <section className="space-y-2">
            <SectionTitle icon={<Droplets size={16} aria-hidden />}>Mapa de vazamentos</SectionTitle>
            {data.vazamentos === null
              ? <LockedSection label="Mapa de vazamentos" onOpenPlans={onOpenPlans} />
              : data.vazamentos.length === 0
                ? <p className="text-sm font-semibold text-[var(--dim)]">
                    Nenhum vazamento detectado: nada pequeno se repetindo
                    demais nos últimos 90 dias.
                  </p>
                : data.vazamentos.map((v) => (
                  <div key={v.label}
                    className="flex items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{v.label}</span>
                      <span className="block text-xs font-semibold text-[var(--dim)]">
                        {v.count}× em 90 dias · média {formatBRL(v.avgCents)}
                      </span>
                    </span>
                    <span className="num shrink-0 font-black text-[var(--expense)]">
                      {formatBRL(v.monthlyCents)}/mês
                    </span>
                  </div>
                ))}
          </section>
        )}

        <section className="space-y-2">
          <SectionTitle icon={<Users size={16} aria-hidden />}>Desafio a dois</SectionTitle>
          <form className="flex flex-wrap items-end gap-2"
            onSubmit={(e: FormEvent) => { e.preventDefault(); duoCreate.mutate(); }}>
            <label className="flex-1 basis-36 sm:flex-none sm:basis-auto sm:w-36">
              <span className={labelCls}>@ da pessoa</span>
              <input className={inputCls} value={duoUsername}
                onChange={(e) => setDuoUsername(e.target.value)}
                placeholder="@alguem" maxLength={32} />
            </label>
            <label className="min-w-40 flex-1">
              <span className={labelCls}>Desafio</span>
              <input className={inputCls} value={duoTitle}
                onChange={(e) => setDuoTitle(e.target.value)}
                placeholder="Ex.: viagem de fim de ano" maxLength={120} />
            </label>
            <label className="flex-1 basis-32 sm:flex-none sm:basis-auto sm:w-32">
              <span className={labelCls}>Meta (R$)</span>
              <input className={inputCls} value={duoTarget}
                onChange={(e) => setDuoTarget(e.target.value)}
                inputMode="decimal" placeholder="0,00" />
            </label>
            <label className="flex-1 basis-40 sm:flex-none sm:basis-auto sm:w-40">
              <span className={labelCls}>Até quando (opcional)</span>
              <input className={inputCls} type="date" value={duoDeadline}
                onChange={(e) => setDuoDeadline(e.target.value)} />
            </label>
            <button type="submit" className={btnPrimary}
              disabled={duoCreate.isPending}>
              <Users size={16} /> Convidar
            </button>
          </form>
          {(duo.data?.challenges ?? []).map((d) => (
            <div key={d.id}
              className="space-y-2 rounded-2xl border border-[var(--border)] p-4 text-sm">
              <p className="font-black">
                {d.title}{" "}
                <span className="font-semibold text-[var(--dim)]">
                  com {d.otherUsername ? `@${d.otherUsername}` : d.otherName}
                  {d.deadline ? ` · até ${dateLabelBR(d.deadline)}` : ""}
                </span>
              </p>
              {d.status === "pendente" && d.role === "partner" && (
                <div className="flex gap-2">
                  <button type="button" className={btnPrimary}
                    disabled={duoRespond.isPending}
                    onClick={() => duoRespond.mutate({ id: d.id, accept: true })}>
                    <Check size={15} /> Aceitar
                  </button>
                  <button type="button" className={btnGhost}
                    disabled={duoRespond.isPending}
                    onClick={() => duoRespond.mutate({ id: d.id, accept: false })}>
                    Recusar
                  </button>
                </div>
              )}
              {d.status === "pendente" && d.role === "creator" && (
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[var(--dim)]">
                    Aguardando resposta…
                  </span>
                  <button type="button" className={btnGhost}
                    disabled={duoCancel.isPending}
                    onClick={() => duoCancel.mutate(d.id)}>
                    Cancelar convite
                  </button>
                </div>
              )}
              {(d.status === "recusado" || d.status === "cancelado") && (
                <p className="font-semibold text-[var(--dim)]">
                  {d.status === "recusado" ? "Convite recusado." : "Convite cancelado."}
                </p>
              )}
              {d.status === "aceito" && (
                <>
                  <div className="h-3 overflow-hidden rounded-full bg-[var(--surface-alt)]"
                    role="progressbar" aria-valuenow={d.progressPercent}
                    aria-valuemin={0} aria-valuemax={100}
                    aria-label={`Progresso de ${d.title}`}>
                    <div className="h-full rounded-full bg-[var(--accent)]"
                      style={{ width: `${d.progressPercent}%` }} />
                  </div>
                  <p className="font-semibold text-[var(--dim)]">
                    {formatBRL(d.totalCents)} de {formatBRL(d.targetCents)}{" "}
                    ({d.progressPercent}%) · você {formatBRL(d.myCents)} ·{" "}
                    {d.otherName} {formatBRL(d.otherCents)}
                    {d.done ? " · meta batida!" : ""}
                  </p>
                  <form className="flex flex-wrap items-end gap-2"
                    onSubmit={(e: FormEvent) => {
                      e.preventDefault(); duoContribute.mutate(d.id);
                    }}>
                    <label className="flex-1 basis-36 sm:flex-none sm:basis-auto sm:w-36">
                      <span className={labelCls}>Guardei (R$)</span>
                      <input className={inputCls}
                        value={duoAmounts[d.id] ?? ""}
                        onChange={(e) => setDuoAmounts(
                          (m) => ({ ...m, [d.id]: e.target.value }))}
                        inputMode="decimal" placeholder="0,00" />
                    </label>
                    <button type="submit" className={btnPrimary}
                      disabled={duoContribute.isPending}>
                      <Plus size={16} /> Registrar
                    </button>
                  </form>
                </>
              )}
            </div>
          ))}
        </section>

        <section className="space-y-2">
          <SectionTitle icon={<Hourglass size={16} aria-hidden />}>Cápsula do tempo</SectionTitle>
          <p className="text-sm font-semibold text-[var(--dim)]">
            Escreva quanto você acha que terá guardado numa data futura.
            Fica escondido — nem você consegue espiar — até o dia chegar.
          </p>
          <form className="flex flex-wrap items-end gap-2"
            onSubmit={(e: FormEvent) => { e.preventDefault(); capsuleCreate.mutate(); }}>
            <label className="flex-1 basis-36 sm:flex-none sm:basis-auto sm:w-36">
              <span className={labelCls}>Previsão (R$)</span>
              <input className={inputCls} value={capsuleAmount}
                onChange={(e) => setCapsuleAmount(e.target.value)}
                inputMode="decimal" placeholder="0,00" />
            </label>
            <label className="flex-1 basis-40 sm:flex-none sm:basis-auto sm:w-40">
              <span className={labelCls}>Revelar em</span>
              <input className={inputCls} type="date" value={capsuleDate}
                min={todayStr()}
                onChange={(e) => setCapsuleDate(e.target.value)} />
            </label>
            <label className="min-w-40 flex-1">
              <span className={labelCls}>Recado para o futuro (opcional)</span>
              <input className={inputCls} value={capsuleNote}
                onChange={(e) => setCapsuleNote(e.target.value)}
                maxLength={280} placeholder="Ex.: espero ter quitado o cartão" />
            </label>
            <button type="submit" className={btnPrimary}
              disabled={capsuleCreate.isPending}>
              <Sparkles size={16} /> Enterrar
            </button>
          </form>
          {(capsules.data?.capsules ?? []).map((c) => (
            <div key={c.id}
              className="flex items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                {c.revealed ? (
                  <>
                    <span className="block font-bold">
                      Você previu {formatBRL(c.predictionCents ?? 0)} e tem{" "}
                      {formatBRL(c.balanceCents ?? 0)} —{" "}
                      {(c.diffCents ?? 0) >= 0
                        ? `${formatBRL(c.diffCents ?? 0)} acima da previsão`
                        : `${formatBRL(-(c.diffCents ?? 0))} abaixo da previsão`}
                    </span>
                    {c.note && (
                      <span className="block text-xs font-semibold text-[var(--dim)]">
                        “{c.note}”
                      </span>
                    )}
                  </>
                ) : (
                  <span className="flex items-center gap-1.5 font-bold">
                    <Lock size={14} className="shrink-0 text-[var(--brand)]" aria-hidden />
                    Revela em {dateLabelBR(c.revealDate)}
                  </span>
                )}
              </span>
              <button type="button" aria-label="Apagar cápsula"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--surface-alt)] lg:h-9 lg:w-9"
                onClick={() => capsuleDelete.mutate(c.id)}>
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </section>

        {data && (
          <section className="space-y-2">
            <SectionTitle icon={<Wallet size={16} aria-hidden />}>Modo salário</SectionTitle>
            {data.modoSalario === null
              ? <p className="text-sm font-semibold text-[var(--dim)]">
                  Nenhum salário recente encontrado nos lançamentos para
                  sugerir a divisão.
                </p>
              : (
                <div className="rounded-2xl bg-[var(--surface-alt)] p-4 text-sm">
                  <p className="font-semibold text-[var(--dim)]">
                    Último salário:{" "}
                    <strong className="text-[var(--text)]">
                      {formatBRL(data.modoSalario.salaryCents)}
                    </strong>{" "}
                    em {dateLabelBR(data.modoSalario.salaryDate)}. Sugestão de
                    divisão pelo seu histórico:
                  </p>
                  <ul className="mt-2 space-y-1 font-bold">
                    <li className="flex items-center gap-2">
                      <Receipt size={15} className="shrink-0 text-[var(--brand)]" aria-hidden />
                      Contas do mês: {formatBRL(data.modoSalario.contasCents)}
                    </li>
                    <li className="flex items-center gap-2">
                      <PiggyBank size={15} className="shrink-0 text-[var(--brand)]" aria-hidden />
                      Guardar: {formatBRL(data.modoSalario.guardarCents)}
                    </li>
                    <li className="flex items-center gap-2">
                      <Wallet size={15} className="shrink-0 text-[var(--brand)]" aria-hidden />
                      Livre para gastar: {formatBRL(data.modoSalario.livreCents)}
                    </li>
                  </ul>
                </div>
              )}
          </section>
        )}

        {data && (
          <section className="space-y-2">
            <SectionTitle icon={<Clock size={16} aria-hidden />}>Preço em horas de vida</SectionTitle>
            {data.horasVida === null
              ? <LockedSection label="Preço em horas de vida" onOpenPlans={onOpenPlans} />
              : (
                <>
                  <p className="text-sm font-semibold text-[var(--dim)]">
                    Quanto do seu trabalho cada compra custa.
                    {data.horasVida.hourlyCents !== null && (
                      <> Sua hora vale cerca de{" "}
                        <strong className="text-[var(--text)]">
                          {formatBRL(data.horasVida.hourlyCents)}
                        </strong>
                        {data.horasVida.incomeSource === "salario"
                          && " (pelo seu último salário)"}
                        {data.horasVida.incomeSource === "receitas"
                          && " (pela média das suas receitas)"}
                        {data.horasVida.incomeSource === "salvo"
                          && " (pela renda que você informou)"}
                        .</>
                    )}
                    {data.horasVida.monthHours !== null && (
                      <> Neste mês, seus gastos já somam{" "}
                        {formatBRL(data.horasVida.monthExpenseCents)} ={" "}
                        <strong className="text-[var(--text)]">
                          {formatWorkHours(data.horasVida.monthHours)}
                        </strong>{" "}
                        de trabalho.</>
                    )}
                  </p>
                  <form className="flex flex-wrap items-end gap-2"
                    onSubmit={(e: FormEvent<HTMLFormElement>) => {
                      e.preventDefault();
                      const fd = new FormData(e.currentTarget);
                      const income = parseAmountInput(String(fd.get("income") ?? ""));
                      const hours = Number(String(fd.get("hours") ?? "").replace(",", "."));
                      if (!income) { setError("Informe sua renda mensal."); return; }
                      if (!Number.isFinite(hours) || hours < 1 || hours > 744) {
                        setError("Informe quantas horas você trabalha por mês (1 a 744).");
                        return;
                      }
                      workSave.mutate({
                        monthlyIncomeCents: income,
                        hoursPerMonth: Math.round(hours),
                      });
                    }}>
                    <label className="flex-1 basis-40 sm:flex-none sm:basis-auto sm:w-40">
                      <span className={labelCls}>Renda mensal (R$)</span>
                      <input name="income" className={inputCls} inputMode="decimal"
                        placeholder="0,00"
                        defaultValue={data.horasVida.monthlyIncomeCents
                          ? centsToInput(data.horasVida.monthlyIncomeCents) : ""} />
                    </label>
                    <label className="flex-1 basis-40 sm:flex-none sm:basis-auto sm:w-40">
                      <span className={labelCls}>Horas de trabalho/mês</span>
                      <input name="hours" className={inputCls} inputMode="numeric"
                        defaultValue={data.horasVida.hoursPerMonth} />
                    </label>
                    <button type="submit" className={btnPrimary}
                      disabled={workSave.isPending}>
                      <Check size={15} /> Salvar
                    </button>
                  </form>
                  <p className="text-xs font-semibold text-[var(--dim)]">
                    Jornada padrão: 176h/mês (44h por semana em 4 semanas).
                    Ajuste para a sua realidade — autônomo, meio período,
                    horas extras — e o cálculo acompanha.
                  </p>
                  <div className="rounded-2xl bg-[var(--surface-alt)] p-4">
                    <label className="block sm:max-w-xs">
                      <span className={labelCls}>Converter um preço (R$)</span>
                      <input className={inputCls} value={priceToConvert}
                        onChange={(e) => setPriceToConvert(e.target.value)}
                        inputMode="decimal" placeholder="Ex.: 899,90" />
                    </label>
                    {data.horasVida.hourlyCents !== null
                      && parseAmountInput(priceToConvert) !== null && (
                      <p className="mt-2 text-sm font-bold">
                        {formatBRL(parseAmountInput(priceToConvert) ?? 0)} ={" "}
                        {formatWorkHours(
                          (parseAmountInput(priceToConvert) ?? 0)
                            / data.horasVida.hourlyCents)}{" "}
                        da sua vida trabalhando.
                      </p>
                    )}
                    {data.horasVida.hourlyCents === null && (
                      <p className="mt-2 text-sm font-semibold text-[var(--dim)]">
                        Informe sua renda acima para começar a converter.
                      </p>
                    )}
                  </div>
                  {data.horasVida.recentExpenses.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-sm font-black">Suas últimas compras em horas</p>
                      {data.horasVida.recentExpenses.map((r, i) => (
                        <div key={`${r.date}-${i}`}
                          className="flex items-center gap-2 rounded-xl border border-[var(--border)] px-3 py-2 text-sm">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-bold">{r.description}</span>
                            <span className="block text-xs font-semibold text-[var(--dim)]">
                              {dateLabelBR(r.date)} · {formatBRL(r.amountCents)}
                            </span>
                          </span>
                          <span className="font-black text-[var(--expense)]">
                            {r.hours !== null ? formatWorkHours(r.hours) : "—"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
          </section>
        )}

        <section className="space-y-2">
          <SectionTitle icon={<Sun size={16} aria-hidden />}>Dia perfeito</SectionTitle>
          <p className="text-sm font-semibold text-[var(--dim)]">
            Monte seu dia ideal item a item e descubra quanto ele custa.
            {data?.termometro && (
              <> Seu gasto médio é{" "}
                {formatBRL(data.termometro.avgDailyExpenseCents)}/dia.</>
            )}
          </p>
          {dayRows.map((item, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <label className="min-w-40 flex-1">
                <span className={labelCls}>Item {i + 1}</span>
                <input className={inputCls} value={item.label}
                  maxLength={80} placeholder="Ex.: café da manhã na padaria"
                  onChange={(e) => setDayItems(dayRows.map(
                    (r, j) => j === i ? { ...r, label: e.target.value } : r))} />
              </label>
              <label className="flex-1 basis-32 sm:flex-none sm:basis-auto sm:w-32">
                <span className={labelCls}>Custa (R$)</span>
                <input className={inputCls} value={item.amount}
                  inputMode="decimal" placeholder="0,00"
                  onChange={(e) => setDayItems(dayRows.map(
                    (r, j) => j === i ? { ...r, amount: e.target.value } : r))} />
              </label>
              <button type="button" aria-label={`Remover item ${i + 1}`}
                className="grid h-11 w-11 place-items-center rounded-full bg-[var(--surface-alt)]"
                onClick={() => setDayItems(dayRows.filter((_, j) => j !== i))}>
                <Trash2 size={15} />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={btnGhost}
              onClick={() => setDayItems([...dayRows, { label: "", amount: "" }])}>
              <Plus size={15} /> Adicionar item
            </button>
            <button type="button" className={btnPrimary}
              disabled={daySave.isPending}
              onClick={() => daySave.mutate()}>
              <Check size={15} /> Salvar dia perfeito
            </button>
            <span className="text-base font-black">
              Total: {formatBRL(dayTotalCents)}
            </span>
          </div>
          {dayTotalCents > 0 && data?.termometro
            && data.termometro.avgDailyExpenseCents > 0 && (
            <p className="text-sm font-semibold text-[var(--dim)]">
              Isso é {(dayTotalCents / data.termometro.avgDailyExpenseCents)
                .toFixed(1).replace(".", ",")}× seu gasto médio diário —
              guardando {formatBRL(Math.round(dayTotalCents / 30))} por dia
              durante um mês, você paga um dia perfeito por mês.
            </p>
          )}
        </section>
      </div>
    </Shell>
  );
}
