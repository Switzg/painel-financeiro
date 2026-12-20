import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "./ErrorPage";
import "./theme.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000 },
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
    const res = await fetch("/", { cache: "no-store" });
    if (!res.ok) return;
    const html = await res.text();
    const fresh = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
    if (fresh.length && fresh.some((src) => !currentScripts.has(src))) {
      location.reload();
    }
  } catch { /* offline: tenta na próxima vez */ }
  finally { checkingUpdate = false; }
}
document.addEventListener("visibilitychange", checkForUpdate);
window.addEventListener("focus", checkForUpdate);
