/* Rodapé legal e reconhecimento das rotas /privacidade e /cookies:
   fica no bundle inicial (aparece no painel e no login). O texto
   completo das políticas fica em LegalPages.tsx, baixado sob demanda
   (React.lazy) só quando a página legal é aberta. */
import { Cookie, ShieldCheck } from "lucide-react";
import { BrandLogo } from "./Brand";
import {
  COOKIES_POLICY_VERSION,
  LEGAL_EFFECTIVE_DATE,
  PRIVACY_POLICY_VERSION,
} from "../server/legal";

export type LegalPageKind = "privacidade" | "cookies";

export function legalPageFromPath(pathname: string): LegalPageKind | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/privacidade") return "privacidade";
  if (path === "/cookies") return "cookies";
  return null;
}

/** Rodapé visível com ou sem login (painel, entrada e páginas legais). */
export function LegalFooter({ className = "" }: { className?: string }) {
  return (
    <footer className={`border-t border-[var(--border)] pt-4 text-center text-xs font-semibold text-[var(--dim)] ${className}`}>
      <p className="mb-2 flex items-center justify-center gap-2 text-sm font-black text-[var(--text)]">
        <BrandLogo size={24} /> Meryw
      </p>
      <nav aria-label="Documentos legais" className="mx-auto flex w-full max-w-full flex-col items-stretch justify-center gap-2 px-2 min-[480px]:flex-row min-[480px]:flex-wrap min-[480px]:items-center min-[480px]:gap-x-4">
        <a href="/privacidade" className="mx-auto inline-flex min-h-11 w-full max-w-[20rem] min-w-0 items-center justify-center gap-1.5 px-3 text-center font-extrabold leading-tight text-[var(--brand)] underline-offset-2 hover:underline min-[480px]:w-auto">
          <ShieldCheck size={14} aria-hidden className="shrink-0" /> <span className="min-w-0">Política de Privacidade</span>
        </a>
        <a href="/cookies" className="mx-auto inline-flex min-h-11 w-full max-w-[20rem] min-w-0 items-center justify-center gap-1.5 px-3 text-center font-extrabold leading-tight text-[var(--brand)] underline-offset-2 hover:underline min-[480px]:w-auto">
          <Cookie size={14} aria-hidden className="shrink-0" /> <span className="min-w-0">Política de Cookies</span>
        </a>
      </nav>
      <p className="mt-1">
        Privacidade v{PRIVACY_POLICY_VERSION} · Cookies v{COOKIES_POLICY_VERSION} · vigentes desde {LEGAL_EFFECTIVE_DATE}
      </p>
    </footer>
  );
}
