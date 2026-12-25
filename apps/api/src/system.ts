import { uiText } from "./uiLanguage";
import { readFile, statfs } from "node:fs/promises";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import type { AiClient } from "./ai/client";
import type { Config } from "./config";
import { type Db, schema } from "./db/client";
import type { Mailer } from "./mail";

const rows = (r: unknown) => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;

/** Überblick für Inhaber*innen: läuft alles? (Mail, KI, Hintergrund-Jobs, Sicherung, Speicher) */
export async function systemStatus(deps: { db: Db; config: Config; mailer?: Mailer; ai: AiClient; quick?: boolean }) {
  const { db, config } = deps;

  let mail: { configured: boolean; ok: boolean | null; error?: string } = { configured: !!deps.mailer?.configured, ok: null };
  // „quick“ (Übersichtsseite): keine SMTP-Verbindung aufbauen.
  if (deps.mailer?.configured && deps.mailer.verify && !deps.quick) {
    try {
      await Promise.race([deps.mailer.verify(), new Promise((_, rej) => setTimeout(() => rej(new Error(uiText("Zeitüberschreitung"))), 8000))]);
      mail = { configured: true, ok: true };
    } catch (e) {
      mail = { configured: true, ok: false, error: e instanceof Error ? e.message.slice(0, 200) : String(e) };
    }
  }

  const jobAgg = rows(
    await db.execute(sql`select
      count(*) filter (where status = 'pending')::int as pending,
      count(*) filter (where status = 'running')::int as running,
      count(*) filter (where status = 'failed' and created_at > now() - interval '7 days')::int as failed,
      extract(epoch from (now() - min(run_at) filter (where status = 'pending' and run_at < now())))::int as overdue_seconds
      from ${schema.jobs}`),
  )[0] ?? {};
  const failedJobs = await db
    .select({ id: schema.jobs.id, type: schema.jobs.type, payload: schema.jobs.payload, attempts: schema.jobs.attempts, lastError: schema.jobs.lastError, createdAt: schema.jobs.createdAt })
    .from(schema.jobs)
    .where(eq(schema.jobs.status, "failed"))
    .orderBy(desc(schema.jobs.createdAt))
    .limit(10);
  const [hooks] = await db
    .select({ failed: sql<number>`count(*) filter (where ${schema.webhookDeliveries.ok} = 0)::int`, total: sql<number>`count(*)::int` })
    .from(schema.webhookDeliveries)
    .where(gt(schema.webhookDeliveries.createdAt, new Date(Date.now() - 864e5)));

  let backup: { ok: boolean; at: string; file?: string; size?: number; ageHours: number } | null = null;
  try {
    const b = JSON.parse(await readFile(config.BACKUP_STATUS_FILE, "utf8")) as { ok: boolean; at: string; file?: string; size?: number };
    backup = { ...b, ageHours: Math.round((Date.now() - new Date(b.at).getTime()) / 36e5) };
  } catch {
    /* kein Backup-Dienst eingerichtet */
  }

  let disk: { freeBytes: number; totalBytes: number } | null = null;
  try {
    const s = await statfs(config.UPLOAD_DIR);
    disk = { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize };
  } catch {
    /* Verzeichnis fehlt (Tests) */
  }
  const dbSize = Number(rows(await db.execute(sql`select pg_database_size(current_database())::bigint as n`))[0]?.n ?? 0);

  const overdue = Number(jobAgg.overdue_seconds ?? 0);
  const warnings: string[] = [];
  if (!mail.configured) warnings.push(uiText("Kein SMTP eingerichtet – E-Mails landen nur im Log."));
  else if (mail.ok === false) warnings.push(uiText("SMTP nicht erreichbar: {0}", mail.error));
  if (overdue > 600) warnings.push(uiText("Hintergrund-Jobs hängen seit {0} Minuten – läuft der API-Container?", Math.round(overdue / 60)));
  if (Number(jobAgg.failed ?? 0) > 0) warnings.push(uiText("{0} Jobs in den letzten 7 Tagen endgültig fehlgeschlagen.", jobAgg.failed));
  if ((hooks?.failed ?? 0) > 0) warnings.push(uiText("{0} von {1} Webhook-Zustellungen in 24 h fehlgeschlagen.", hooks!.failed, hooks!.total));
  if (!backup) warnings.push(uiText("Keine Sicherung gefunden – Backup-Dienst im Stack aktiv?"));
  else if (!backup.ok) warnings.push(uiText("Die letzte Sicherung ist fehlgeschlagen."));
  else if (backup.ageHours > 36) warnings.push(uiText("Letzte Sicherung ist {0} Stunden alt.", backup.ageHours));
  if (disk && disk.freeBytes / disk.totalBytes < 0.1) warnings.push(uiText("Weniger als 10 % Speicher frei."));

  return {
    version: config.APP_VERSION,
    publicBaseUrl: config.PUBLIC_BASE_URL,
    mail,
    ai: { enabled: deps.ai.enabled, model: deps.ai.enabled ? config.AI_MODEL : null },
    jobs: { pending: Number(jobAgg.pending ?? 0), running: Number(jobAgg.running ?? 0), failed7d: Number(jobAgg.failed ?? 0), overdueSeconds: overdue, failed: failedJobs },
    webhooks24h: { total: hooks?.total ?? 0, failed: hooks?.failed ?? 0 },
    backup,
    storage: { disk, databaseBytes: dbSize },
    warnings,
  };
}

/** Fehlgeschlagenen Job erneut versuchen. */
export async function retryJob(db: Db, id: string) {
  const r = await db.update(schema.jobs).set({ status: "pending", attempts: 0, runAt: new Date(), lastError: null }).where(and(eq(schema.jobs.id, id), eq(schema.jobs.status, "failed"))).returning({ id: schema.jobs.id });
  return r.length > 0;
}
