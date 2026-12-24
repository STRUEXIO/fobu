import { defineConfig, devices } from "@playwright/test";

/**
 * Browser-Tests gegen ein komplettes Fobu (API mit In-Memory-Datenbank + gebaute Oberflächen).
 * Chrome und Safari (WebKit) – Safari-Eigenheiten sind hier schon aufgefallen.
 * Vorher bauen: pnpm build
 */
export default defineConfig({
  testDir: "tests",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"]] : [["list"]],
  use: { baseURL: "http://localhost:4173", trace: "retain-on-failure", locale: "de-DE", timezoneId: "Europe/Berlin" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: "pnpm --filter @fobu/api exec tsx scripts/e2e-server.ts",
    url: "http://localhost:4173/api/health",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
