import { serve } from "@hono/node-server";
import { createApp, policyFromConfig } from "./app";
import { startWorker } from "./jobs";
import { createMailer } from "./mail";
import { createAiClient } from "./ai/client";
import { loadConfig } from "./config";
import { connectPostgres } from "./db/client";
import { seed } from "./seed";
import { applyRetention } from "./services";
import { purgeExpiredResumes } from "./resume";
import { purgeEmailCodes } from "./emailverify";
import { purgeLiveSessions } from "./live";
import { localStorage } from "./storage";

async function waitForDb(connect: () => Promise<unknown>, attempts = 30) {
  for (let i = 1; ; i++) {
    try {
      return await connect();
    } catch (e) {
      if (i >= attempts) throw e;
      console.log(`Datenbank noch nicht erreichbar (Versuch ${i}/${attempts}) …`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function main() {
  const config = loadConfig();
  const handle = await connectPostgres(config.DATABASE_URL);
  await waitForDb(() => handle.migrate(config.MIGRATIONS_DIR));
  console.log("Migrationen angewendet.");
  await seed(handle.db, config);

  const storage = localStorage(config.UPLOAD_DIR);
  const mailer = await createMailer(config);
  if (!mailer.configured) console.log("Hinweis: SMTP_HOST nicht gesetzt – E-Mails werden nur protokolliert.");
  const ai = createAiClient(config);
  console.log(ai.enabled ? `KI-Funktionen aktiv (${config.AI_MODEL}).` : "Hinweis: ANTHROPIC_API_KEY nicht gesetzt – KI-Funktionen ausgeblendet.");
  const app = createApp({ db: handle.db, storage, config, mailer, ai });
  const stopWorker = startWorker({ db: handle.db, mailer, config, policy: policyFromConfig(config), storage });

  // Aufbewahrungsfristen & verwaiste Uploads: stündlich.
  const retention = () =>
    applyRetention(handle.db, (k) => storage.remove(k)).then(
      (r) => r.deleted + r.partials + r.staleFiles > 0 && console.log(`Aufbewahrung: ${r.deleted} Antworten, ${r.partials} Teilantworten, ${r.staleFiles} Dateien gelöscht.`),
      (e) => console.error("Aufbewahrung fehlgeschlagen", e),
    );
  const housekeeping = () => Promise.all([purgeExpiredResumes(handle.db), purgeEmailCodes(handle.db), purgeLiveSessions(handle.db)]).catch((e) => console.error("Aufräumen fehlgeschlagen", e));
  void retention();
  void housekeeping();
  const housekeepingTimer = setInterval(housekeeping, 60 * 60 * 1000);
  const timer = setInterval(retention, 60 * 60 * 1000);

  const server = serve({ fetch: app.fetch, port: config.PORT, hostname: "0.0.0.0" }, (info) =>
    console.log(`Fobu-API läuft auf Port ${info.port} (${config.PUBLIC_BASE_URL})`),
  );

  const shutdown = async () => {
    clearInterval(timer);
    clearInterval(housekeepingTimer);
    stopWorker();
    server.close();
    await handle.close();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
