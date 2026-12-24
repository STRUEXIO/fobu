import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { type Db, schema } from "../src/db/client";
import { seed } from "../src/seed";
import { memoryStorage } from "../src/storage";
import { memoryMailer } from "../src/mail";
import type { WebhookPolicy } from "../src/webhooks";

export async function setup(env: Record<string, string> = {}, opts: { webhookPolicy?: WebhookPolicy; ai?: import("../src/ai/client").AiClient; fetch?: typeof fetch } = {}) {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
  const config = loadConfig({ NODE_ENV: "test", ADMIN_EMAIL: "admin@test.de", ADMIN_PASSWORD: "geheim12345", ...env });
  await seed(db as unknown as Db, config, () => {});
  const storage = memoryStorage();
  const mailer = memoryMailer();
  const webhookPolicy = opts.webhookPolicy ?? { allowPrivate: false, allowedHosts: [] };
  const app = createApp({ db: db as unknown as Db, storage, config, mailer, webhookPolicy, ...(opts.ai ? { ai: opts.ai } : {}), ...(opts.fetch ? { fetch: opts.fetch } : {}) });

  let cookie = "";
  const req = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set("cookie", cookie);
    if (init.json !== undefined) headers.set("content-type", "application/json");
    return app.request(`/api${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  };
  const login = async () => {
    const res = await req("/v1/auth/login", { method: "POST", json: { email: "admin@test.de", password: "geheim12345" } });
    cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
    return res;
  };
  return { app, db: db as unknown as Db, storage, mailer, config, webhookPolicy, req, login, close: () => client.close() };
}
