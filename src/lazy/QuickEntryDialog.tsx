/* Extraído de App.tsx para code-splitting (React.lazy): só baixa
   quando a tela/diálogo é aberto pela primeira vez. O código é o
   mesmo de antes; helpers compartilhados vêm de ../App. */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Sparkles, Zap } from "lucide-react";
import { api } from "../api";
import { type QuickEntryResult, parseQuickEntry } from "../quickEntry";
import { type Category, type Dashboard, Modal, dateLabel, fmt, todayStr, useAuth } from "../App";

export function QuickEntryDialog({ categories, suggestions, onClose, onReview }: {
  categories: Category[];
  suggestions: Dashboard["descriptionSuggestions"];
  onClose: () => void;
  onReview: (parsed: QuickEntryResult) => void;
}) {
  const { token } = useAuth();
  const [text, setText] = useState("");
  const caixinhasQuery = useQuery({
    queryKey: ["caixinhas", token ? "auth" : "publico"],
    queryFn: () => api.listCaixinhas({ token }),
  });
  const caixinhas = caixinhasQuery.data?.caixinhas ?? [];
  const parsed = useMemo(
    () => (text.trim()
      ? parseQuickEntry(text, { categories, suggestions, caixinhas, today: todayStr() })
      : null),
    [text, categories, suggestions, caixinhas],
  );
  const categoryName = parsed?.categoryId
    ? categories.find((c) => c.id === parsed.categoryId)?.name : null;
  const examples = [
    "99 food 45,90 pix",
    "mercado 230 cartão nubank",
    "salário 3500 transferência itaú",
    "aporte 500 caixinha sonho",
  ];
  return (
    <Modal title="Lançamento rápido por texto" onClose={onClose}>
      <p className="text-sm text-[var(--dim)]">
        Digite como você falaria: o painel detecta valor, categoria, forma de
        pagamento, qual cartão ou banco e a caixinha — e abre o formulário
        preenchido para você conferir e ajustar antes de salvar.
      </p>
      <label className="mt-4 block text-xs font-extrabold uppercase tracking-wide text-[var(--dim)]">
        O que foi?
        <input aria-label="Lançamento em texto livre" value={text} autoFocus
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && parsed?.amountCents) { e.preventDefault(); onReview(parsed); }
          }}
          placeholder="Ex.: mercado 230 cartão nubank"
          className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-3 text-base font-semibold outline-none focus:border-[var(--brand)]" />
      </label>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {examples.map((ex) => (
          <button key={ex} type="button" onClick={() => setText(ex)}
            className="inline-flex min-h-11 max-w-full items-center rounded-full border border-[var(--border)] px-3 py-1.5 text-left text-xs font-bold text-[var(--dim)] hover:border-[var(--brand)] hover:text-[var(--text)] sm:px-2.5 lg:min-h-0">
            {ex}
          </button>
        ))}
      </div>

      {parsed && (
        <div className="mt-4 rounded-2xl bg-[var(--surface-alt)] p-4" aria-live="polite">
          <p className="text-sm">
            <span className={`font-black ${parsed.type === "receita" ? "text-[var(--income)]" : "text-[var(--expense)]"}`}>
              {parsed.type === "receita" ? "Receita" : "Despesa"}
            </span>
            {" · "}
            <span className="font-extrabold">{parsed.description || "sem descrição"}</span>
            {" · "}
            <span className="num font-semibold">
              {parsed.amountCents !== null ? fmt(parsed.amountCents) : "valor não detectado"}
            </span>
          </p>
          <p className="mt-1 text-xs font-semibold text-[var(--dim)]">
            {categoryName ? `Categoria ${categoryName}` : "Categoria a escolher no formulário"}
            {parsed.paymentMethod ? ` · ${parsed.paymentMethod}${parsed.cardLabel ? ` (${parsed.cardLabel})` : ""}` : ""}
            {parsed.date ? ` · ${dateLabel(parsed.date)}` : " · hoje"}
            {parsed.status === "pendente" ? " · pendente" : ""}
          </p>
          {parsed.detected.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {parsed.detected.map((d) => (
                <span key={d} className="inline-flex max-w-full items-center gap-1 rounded-full bg-[var(--surface)] px-2 py-1 text-[11px] font-extrabold text-[var(--brand)]">
                  <Sparkles size={11} className="shrink-0" /> <span className="min-w-0">{d}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <button type="button" disabled={!parsed}
        onClick={() => { if (parsed) onReview(parsed); }}
        className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] py-3.5 text-sm font-black text-[var(--on-accent)] disabled:opacity-60">
        <Zap size={16} /> Revisar no formulário
      </button>
      <p className="mt-2 text-center text-[11px] text-[var(--dim)]">
        Nada é salvo aqui — a revisão final é no formulário, com tudo editável.
      </p>
    </Modal>
  );
}
