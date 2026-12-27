import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./ErrorPage";
import "./theme.css";

/* Tema/acessibilidade escolhidos neste aparelho: aplicados antes da
   primeira pintura para não piscar claro→escuro ao abrir. */
try {
  const prefs = JSON.parse(localStorage.getItem("pf-appearance") ?? "{}") as {
    theme?: string; textScale?: string; contrast?: boolean; reduceMotion?: boolean;
  };
  const root = document.documentElement;
  if (prefs.theme === "claro" || prefs.theme === "escuro") root.dataset.theme = prefs.theme;
  if (prefs.textScale === "grande" || prefs.textScale === "extra") root.dataset.textScale = prefs.textScale;
  if (prefs.contrast) root.dataset.contrast = "alto";
  if (prefs.reduceMotion) root.dataset.motion = "reduzido";
} catch { /* sem storage: vale o tema do aparelho */ }

const queryClient = new QueryClient({
  defaultOptions: {
    // networkMode "always": no modo padrão ("online"), se o navegador/
    // WebView do app disser que está offline (troca de Wi-Fi/dados,
    // navigator.onLine preso em false), a consulta fica PAUSADA para
    // sempre — a tela de carregamento nunca sai nem mostra erro, e o
    // botão de entrar fica em "Aguarde…" sem fim. Tentando sempre, a
    // falha real de rede cai no timeout/erro com "Tentar de novo".
    queries: { retry: 1, staleTime: 30_000, networkMode: "always" },
    mutations: { networkMode: "always" },
  },
});

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Elemento raiz não encontrado.");

createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);

// Atualização automática: ao voltar para o app, confere se o site
// publicou uma versão nova e recarrega sozinho (sem limpar cache).
const currentScripts = new Set(
  [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")),
);
let checkingUpdate = false;
async function checkForUpdate() {
  if (checkingUpdate || document.visibilityState !== "visible") return;
  checkingUpdate = true;
  try {
    // Sem timeout, um fetch pendurado travava a checagem para sempre.
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10_000);
    let html: string;
    try {
      const res = await fetch("/", { cache: "no-store", signal: controller.signal });
      if (!res.ok) return;
      html = await res.text();
    } finally {
      window.clearTimeout(timer);
    }
    const fresh = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
    if (!fresh.length || !fresh.some((src) => !currentScripts.has(src))) {
      try { sessionStorage.removeItem("pf-update-reload"); } catch { /* sem storage */ }
      return;
    }
    // Trava anti-loop: se já recarregamos por esta mesma versão e a
    // página voltou com os scripts antigos (cache do WebView/CDN
    // servindo o index velho), recarregar de novo só repete a tela
    // de carregamento infinitamente. Uma tentativa por versão; a
    // próxima publicação (scripts diferentes) libera outra.
    const target = fresh.join(",");
    try {
      if (sessionStorage.getItem("pf-update-reload") === target) return;
      sessionStorage.setItem("pf-update-reload", target);
    } catch { /* sem storage: recarrega como antes */ }
    location.reload();
  } catch { /* offline: tenta na próxima vez */ }
  finally { checkingUpdate = false; }
}
document.addEventListener("visibilitychange", checkForUpdate);
window.addEventListener("focus", checkForUpdate);
