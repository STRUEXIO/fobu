import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Der Editor läuft unter /app/ im selben nginx wie die Formulare (gleicher Ursprung → Session-Cookie, Vorschau-iframe).
export default defineConfig({
  base: "/app/",
  build: { license: true },
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
    proxy: {
      "/api": { target: process.env.FOBU_API_URL ?? "http://localhost:3000", changeOrigin: true },
      // Vorschau-iframe lädt den Renderer (pnpm --filter @fobu/renderer dev auf 5173).
      "^/(preview|f|demo|assets)": { target: process.env.FOBU_RENDERER_URL ?? "http://localhost:5173", changeOrigin: true },
    },
  },
  test: { environment: "jsdom", setupFiles: ["./test/setup.ts"], testTimeout: 20_000 },
});
