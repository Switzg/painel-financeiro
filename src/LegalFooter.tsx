/* Rodapé legal e reconhecimento das rotas /privacidade e /cookies:
   fica no bundle inicial (aparece no painel e no login). O texto
   completo das políticas fica em LegalPages.tsx, baixado sob demanda
   (React.lazy) só quando a página legal é aberta. */
import { Cookie, ShieldCheck } from "lucide-react";
import { BrandLogo } from "./Brand";

export type LegalPageKind = "privacidade" | "cookies";

export function legalPageFromPath(pathname: string): LegalPageKind | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/privacidade") return "privacidade";
  if (path === "/cookies") return "cookies";
  return null;
}

/** Rodapé visível com ou sem login (painel, entrada e páginas legais).
    Layout em duas faixas: marca à esquerda e links legais agrupados à
    direita; embaixo, só o ano. Versões das políticas ficam só nas
    páginas delas. No celular, tudo empilha centrado. */
export function LegalFooter({ className = "" }: { className?: string }) {
  const linkClass =
    "inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full border border-[var(--border)] px-3.5 py-2 text-xs font-extrabold leading-tight text-[var(--brand)] transition-colors hover:border-[var(--brand)] hover:bg-[var(--brand-soft)] sm:w-auto";
  return (
    <footer className={`border-t border-[var(--border)] pb-safe text-xs font-semibold text-[var(--dim)] ${className}`}>
      <div className="mx-auto w-full max-w-[80rem] px-4 py-6 sm:px-6 sm:py-7">
        <div className="flex flex-col items-center gap-4 text-center md:flex-row md:items-center md:justify-between md:text-left">
          <div className="flex items-center gap-3">
            <BrandLogo size={36} />
            <span className="text-center leading-tight md:text-left">
              <span className="block text-base font-black tracking-tight text-[var(--text)]">Meryw</span>
              <span className="block text-[11px] font-bold leading-snug">
                Painel financeiro pessoal · Suas finanças, só suas.
              </span>
            </span>
          </div>
          <nav aria-label="Documentos legais" className="flex w-full flex-wrap items-center justify-center gap-2 md:w-auto">
            <a href="/privacidade" className={linkClass}>
              <ShieldCheck size={14} aria-hidden className="shrink-0" /> Política de Privacidade
            </a>
            <a href="/cookies" className={linkClass}>
              <Cookie size={14} aria-hidden className="shrink-0" /> Política de Cookies
            </a>
          </nav>
        </div>
        <div className="mt-5 flex flex-col items-center gap-1 border-t border-[var(--border)] pt-3 text-center text-[11px] sm:flex-row sm:justify-between sm:text-left">
          <p>© {new Date().getFullYear()} Meryw</p>
          <p className="leading-snug">Privado por padrão · gastos públicos só por escolha da conta</p>
        </div>
      </div>
    </footer>
  );
}
