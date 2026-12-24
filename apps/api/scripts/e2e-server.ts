/**
 * Komplettes Fobu für Browser-Tests in einem Prozess: API mit In-Memory-Postgres (PGlite),
 * dazu die gebauten Oberflächen (Formulare unter /, Editor unter /app/). Keine Datenbank, kein Docker nötig.
 */
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { Hono } from "hono";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { type Db, schema } from "../src/db/client";
import { processDueJobs } from "../src/jobs";
import { memoryMailer } from "../src/mail";
import { seed } from "../src/seed";
import { memoryStorage } from "../src/storage";

const PORT = Number(process.env.E2E_PORT ?? 4173);
const root = fileURLToPath(new URL("../../..", import.meta.url));
const RENDERER = join(root, "apps/renderer/dist");
const BUILDER = join(root, "apps/builder/dist");

const client = new PGlite();
const db = drizzle(client, { schema }) as unknown as Db;
await migrate(db as never, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
const config = loadConfig({
  NODE_ENV: "test",
  ADMIN_EMAIL: "admin@e2e.test",
  ADMIN_PASSWORD: "e2e-passwort-123",
  PUBLIC_BASE_URL: `http://localhost:${PORT}`,
  RATE_LIMIT_SUBMIT_PER_MINUTE: "1000",
  RATE_LIMIT_LOGIN_PER_MINUTE: "1000",
  // Google-Anmeldung für Verbindungen (Weiterleitung wird im Test abgefangen).
  GOOGLE_CLIENT_ID: "e2e-google-client",
  GOOGLE_CLIENT_SECRET: "e2e-google-secret",
});
await seed(db, config, () => {});
const mailer = memoryMailer();
const api = createApp({ db, storage: memoryStorage(), config, mailer, webhookPolicy: { allowPrivate: true, allowedHosts: [] } });

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };

async function file(dir: string, path: string, fallback: string) {
  const safe = normalize(path).replace(/^(\.\.[/\\])+/, "");
  for (const p of [join(dir, safe), join(dir, fallback)]) {
    try {
      if ((await stat(p)).isFile()) return new Response(await readFile(p), { headers: { "content-type": TYPES[extname(p)] ?? "application/octet-stream" } });
    } catch {
      /* nächster Kandidat */
    }
  }
  return new Response("Nicht gefunden", { status: 404 });
}

const app = new Hono();
// Für Tests: verschickte Mails einsehen und Jobs sofort abarbeiten.
app.get("/__e2e/mails", (c) => c.json(mailer.sent));
app.post("/__e2e/jobs", async (c) => c.json({ done: await processDueJobs({ db, mailer, config, policy: { allowPrivate: true, allowedHosts: [] } }) }));
app.all("/api/*", (c) => api.fetch(c.req.raw));
app.get("/app/*", (c) => file(BUILDER, c.req.path.replace(/^\/app\/?/, ""), "index.html"));
app.get("/app", (c) => c.redirect("/app/"));
app.get("/*", (c) => file(RENDERER, c.req.path.replace(/^\//, ""), "index.html"));

serve({ fetch: app.fetch, port: PORT, hostname: "127.0.0.1" }, () => console.log(`E2E-Server auf http://localhost:${PORT}`));
