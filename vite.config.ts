import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "dist",
    rollupOptions: {
      output: {
        // Bibliotecas em chunks próprios: mudam raramente, então o
        // navegador reaproveita o cache entre publicações do painel
        // (só o chunk do app, bem menor, é baixado de novo).
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-dom/client"],
          "vendor-query": ["@tanstack/react-query"],
          "vendor-icons": ["lucide-react"],
        },
      },
    },
  },
});
