import { Component, type ReactNode } from "react";
import { Compass, LayoutGrid, RefreshCw, TriangleAlert } from "lucide-react";
import { LegalFooter } from "./LegalFooter";

/* Página de erro amigável (marinho + âmbar, mesmo refinamento do
   painel): falha de carregamento/API, erro inesperado de renderização
   (error boundary) e endereço desconhecido (404). Nunca mostra detalhe
   técnico — só mensagem em pt-BR, "Tentar de novo" e "Voltar ao painel". */

/** O painel é uma página só: os endereços válidos são a raiz (e o
    index.html que a Vercel serve nela) e as páginas públicas legais
    (/privacidade e /cookies, com ou sem barra no fim). Qualquer
    outro caminho cai na tela de "página não encontrada" em vez de
    abrir em branco — a API (/api) não passa por aqui, ela é
    atendida pela função. */
export function isKnownPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return path === "/" || path === "/index.html"
    || path === "/privacidade" || path === "/cookies";
}

type ErrorKind = "carregamento" | "nao-encontrado" | "inesperado";

const TEXTS: Record<ErrorKind, { eyebrow: string; title: string; message: string }> = {
  carregamento: {
    eyebrow: "Algo deu errado",
    title: "Não foi possível carregar",
    message:
      "Tivemos um problema para buscar suas informações agora. Confira sua conexão e tente de novo — seus dados continuam salvos.",
  },
  "nao-encontrado": {
    eyebrow: "Erro 404 · página não encontrada",
    title: "Essa página não existe",
    message:
      "O endereço pode ter sido digitado errado ou a página mudou de lugar. Seus dados estão seguros no painel.",
  },
  inesperado: {
    eyebrow: "Algo deu errado",
    title: "O painel tropeçou",
    message:
      "Aconteceu um erro inesperado ao mostrar esta tela. Tente de novo ou volte ao painel — seus dados continuam salvos.",
  },
};

function goHome() {
  window.location.assign("/");
}

function ErrorActions({ onRetry, onHome }: { onRetry?: () => void; onHome?: () => void }) {
  return (
    <div className="mt-6 flex flex-col items-stretch justify-center gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
      {onRetry && (
        <button type="button" onClick={onRetry}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-extrabold text-[var(--on-accent)] sm:w-auto">
          <RefreshCw size={16} /> Tentar de novo
        </button>
      )}
      <button type="button" onClick={onHome ?? goHome}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-[var(--brand)] bg-[var(--brand-soft)] px-5 py-2 text-sm font-extrabold text-[var(--text)] sm:w-auto">
        <LayoutGrid size={16} /> Voltar ao painel
      </button>
    </div>
  );
}

function ErrorIcon({ kind }: { kind: ErrorKind }) {
  const Icon = kind === "nao-encontrado" ? Compass : TriangleAlert;
  return (
    <span aria-hidden
      className="mx-auto grid h-16 w-16 place-items-center rounded-full border border-[var(--amber)] bg-[var(--amber-soft)] text-[var(--amber)]">
      <Icon size={30} />
    </span>
  );
}

/** Tela de erro de página inteira (404, falha ao abrir, boundary). */
export function ErrorScreen({ kind, onRetry, onHome }: {
  kind: ErrorKind;
  onRetry?: () => void;
  onHome?: () => void;
}) {
  const t = TEXTS[kind];
  return (
    <div className="grid min-h-dvh place-items-center bg-[var(--bg)] px-4 py-6 text-[var(--text)] sm:py-10">
      <main role="alert" className="hero-panel view-enter w-full max-w-md rounded-[calc(var(--radius)+10px)] px-5 py-8 text-center sm:px-10 sm:py-10">
        <ErrorIcon kind={kind} />
        {/* Âmbar claro fixo: o --amber do tema claro é escuro e some
          sobre o marinho do hero (que é marinho nos dois temas). */}
        <p className="eyebrow mt-5 text-amber-300">{t.eyebrow}</p>
        <h1 className="mt-2 text-2xl font-black leading-tight tracking-tight sm:text-3xl">{t.title}</h1>
        <p className="mx-auto mt-3 max-w-sm text-sm font-semibold leading-relaxed opacity-90">{t.message}</p>
        <ErrorActions onRetry={onRetry} onHome={onHome} />
        <LegalFooter className="mt-6 border-white/15 text-white/75 [&>div]:px-0 [&>div]:pb-0 [&>div]:pt-5 [&_a]:text-amber-200 [&_span]:text-white/85!" />
      </main>
    </div>
  );
}

/** Cartão de erro dentro de uma seção (dashboard, caixinhas, ano em
    revista, admin): mesma cara, sem tomar a página inteira. */
export function ErrorCard({ title, onRetry, onHome }: {
  title: string;
  onRetry?: () => void;
  onHome?: () => void;
}) {
  return (
    <div role="alert" className="card view-enter mt-6 px-4 py-7 text-center sm:px-5 sm:py-8">
      <ErrorIcon kind="carregamento" />
      <p className="mt-4 text-base font-black tracking-tight">{title}</p>
      <p className="mx-auto mt-1.5 max-w-sm text-sm font-semibold text-[var(--dim)]">
        Confira sua conexão e tente de novo — seus dados continuam salvos.
      </p>
      <ErrorActions onRetry={onRetry} onHome={onHome} />
    </div>
  );
}

/** Rede de segurança contra tela branca: se algo quebrar ao desenhar
    a interface, mostra a página de erro em vez de sumir com tudo.
    O detalhe técnico fica só no console, nunca na tela. */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Erro inesperado na interface:", error);
  }

  render() {
    if (this.state.failed) {
      return (
        <ErrorScreen
          kind="inesperado"
          onRetry={() => this.setState({ failed: false })}
        />
      );
    }
    return this.props.children;
  }
}
