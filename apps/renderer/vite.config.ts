import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";

type Info = { isEntry: boolean; importers: readonly string[] } | null;
/** Wird das Modul vom Einstieg aus ohne `import()` erreicht? */
function staticFromEntry(id: string, info: (id: string) => Info, seen = new Set<string>()): boolean {
  const m = info(id);
  if (!m || seen.has(id)) return false;
  if (m.isEntry) return true;
  seen.add(id);
  return m.importers.some((i) => staticFromEntry(i, info, seen));
}

export default defineConfig({
  plugins: [preact()],
  build: {
    license: true,
    target: "es2020",
    sourcemap: true,
    // Formulare müssen schnell laden: das Budget wird in CI geprüft (scripts/check-size.mjs).
    chunkSizeWarningLimit: 120,
    rollupOptions: {
      output: {
        // Was das Formular beim Start statisch braucht, bleibt in einem Block. Ohne diese Regel zerlegt Rollup
        // gemeinsam genutzte Module in viele kleine Dateien, sobald ein nachgeladener Teil sie auch braucht.
        // Nur eigener Code und Preact: Schema-Module (zod) würden sonst trotz Tree-Shaking mitkommen.
        manualChunks(id, { getModuleInfo }) {
          return /\/(apps\/renderer\/src|packages\/engine\/src)\/|\/node_modules\/.*\/preact\//.test(id) && staticFromEntry(id, getModuleInfo) ? "app" : undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: { "/api": { target: process.env.FOBU_API_URL ?? "http://localhost:3000", changeOrigin: true } },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    // Unter Turbo laufen alle Pakete parallel – großzügige Zeitgrenzen gegen Flakiness.
    testTimeout: 20_000,
  },
});
