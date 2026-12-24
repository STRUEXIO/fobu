import { defineConfig } from "vitest/config";

// PGlite + scrypt sind langsam, besonders wenn Turbo alle Pakete parallel testet.
export default defineConfig({ test: { testTimeout: 60_000, hookTimeout: 60_000 } });
