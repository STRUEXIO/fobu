import { uiText, withLanguage, uiRegion } from "../uiLanguage";
import { and, eq, sql } from "drizzle-orm";
import { type FormDefinition } from "@fobu/schema";
import { formatAnswer, indexForm } from "@fobu/engine";
import type { Config } from "../config";
import { type Db, schema } from "../db/client";
import { newId } from "../ids";
import { normalizeStored } from "../services";
import { open, seal } from "./crypto";
import { brevo, hubspot } from "./crm";
import { excel } from "./excel";
import { googleSheets } from "./google";
import { type Adapter, type DeliveryOutcome, type IntegrationConfig, type IntegrationType, type MappingRow } from "./types";

export * from "./types";
export { mask, seal } from "./crypto";
export { googleAuthorizeUrl, googleConfigured, googleExchangeCode, googleResolve, serviceAccount, spreadsheetIdOf } from "./google";
export { msAuthorizeUrl, msConfigured, msExchangeCode, msResolveFile, parseCredentials, pkce } from "./excel";

export const ADAPTERS: Record<IntegrationType, Adapter> = { google_sheets: googleSheets, excel, hubspot, brevo };
export const isIntegrationType = (t: unknown): t is IntegrationType => typeof t === "string" && t in ADAPTERS;

const plain = (s: string) => s.replace(/\{\{[^}]*\}\}/g, "…").replace(/\*\*|\*/g, "").trim();

/** Metadaten, die zusätzlich zu den Feldern übertragen werden können. */
export const META_SOURCES: Array<{ source: string; label: string }> = [
  { source: "meta:submittedAt", get label() { return uiText("Eingereicht am"); } },
  { source: "meta:id", get label() { return uiText("Antwort-ID"); } },
  { source: "meta:status", label: "Status" },
];

/** Sinnvolle Startzuordnung je Ziel – lässt sich im Editor anpassen. */
export function defaultMapping(def: FormDefinition, type: IntegrationType): MappingRow[] {
  const fields = indexForm(def).fields.filter((f) => f.type !== "signature");
  if (type === "google_sheets" || type === "excel") {
    return [{ source: "meta:submittedAt", target: uiText("Eingereicht am") }, ...fields.map((f) => ({ source: `field:${f.key}`, target: plain(f.label).slice(0, 100) || f.key })), { source: "meta:id", target: uiText("Antwort-ID") }];
  }
  // CRM: E-Mail ist Pflicht; Namen und Telefon nach Key/Typ erraten.
  const guess = (re: RegExp) => fields.find((f) => re.test(`${f.key} ${f.label}`.toLowerCase()));
  const email = fields.find((f) => f.type === "email");
  const first = guess(/vorname|first.?name|given/);
  const last = guess(/nachname|last.?name|family|surname/);
  const phone = fields.find((f) => f.type === "phone");
  const company = guess(/firma|unternehmen|company|organisation|verein|schule/);
  const names = type === "hubspot" ? { first: "firstname", last: "lastname", phone: "phone", company: "company" } : { first: "FIRSTNAME", last: "LASTNAME", phone: "SMS", company: "COMPANY" };
  return [
    ...(email ? [{ source: `field:${email.key}`, target: "email" }] : []),
    ...(first ? [{ source: `field:${first.key}`, target: names.first }] : []),
    ...(last ? [{ source: `field:${last.key}`, target: names.last }] : []),
    ...(phone ? [{ source: `field:${phone.key}`, target: names.phone }] : []),
    ...(company ? [{ source: `field:${company.key}`, target: names.company }] : []),
  ];
}

const STATUS: Record<string, string> = { confirmed: "bestätigt", waitlist: "Warteliste", cancelled: "storniert" };
const berlin = () => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" });

/** Lesbare Werte nach Zielnamen – mit der Fassung formatiert, mit der geantwortet wurde. */
export function buildRow(
  def: FormDefinition,
  sub: { id: string; createdAt: Date; status: string; answers: Record<string, unknown>; other: Record<string, string>; hidden: Record<string, string>; variables: Record<string, unknown> },
  mapping: MappingRow[],
): Record<string, string> {
  return withLanguage(def.settings.language, () => {
    const idx = indexForm(def);
    const row: Record<string, string> = {};
    for (const m of mapping) {
      const [kind, ref = ""] = m.source.split(/:(.*)/s) as [string, string | undefined];
      let v = "";
      if (kind === "field") {
        const f = idx.fieldByKey.get(ref);
        v = f ? formatAnswer(f, sub.answers[f.id], sub.other[f.id]) : "";
      } else if (kind === "meta") v = ref === "submittedAt" ? berlin().format(sub.createdAt) : ref === "id" ? sub.id : ref === "status" ? (uiText(STATUS[sub.status] ?? sub.status)) : "";
      else if (kind === "hidden") v = sub.hidden[ref] ?? "";
      else if (kind === "var") v = sub.variables[ref] === undefined ? "" : String(sub.variables[ref]);
      if (m.target.trim()) row[m.target.trim()] = v;
    }
    return row;
  });
}

export interface IntegrationDeps {
  db: Db;
  config: Config;
  fetch?: typeof fetch;
}

/** Zugangsdaten entschlüsseln (Fehler → als Zustellfehler melden, nicht abstürzen). */
function secretOf(deps: IntegrationDeps, enc: string | null): string | null {
  if (!enc) return null;
  try {
    return open(deps.config.SESSION_SECRET, enc);
  } catch {
    return null;
  }
}

async function record(deps: IntegrationDeps, i: { id: string; formId: string }, submissionId: string | null, out: DeliveryOutcome, started: number) {
  await deps.db.insert(schema.integrationDeliveries).values({
    id: newId(),
    formId: i.formId,
    integrationId: i.id,
    submissionId,
    ok: out.ok ? 1 : 0,
    statusCode: out.statusCode,
    error: out.error?.slice(0, 500) ?? null,
    note: out.note?.slice(0, 500) ?? null,
    durationMs: Date.now() - started,
  });
}

/** Spalte, über die eine Antwort in einer Tabelle wiedergefunden wird. */
export const ID_COLUMN = "Antwort-ID";
/** Tabellenziele brauchen die Antwort-ID als Spalte – sonst ließe sich eine Zeile nicht wiederfinden. */
export function withIdColumn(type: IntegrationType, mapping: MappingRow[]): MappingRow[] {
  if (!ADAPTERS[type].table || mapping.some((m) => m.source === "meta:id")) return mapping;
  return [...mapping, { source: "meta:id", target: uiText("Antwort-ID") }];
}

const unclear = (msg: string) => /timeout|aborted|fetch failed|ECONNRESET|socket|network|HTTP 5\d\d/i.test(msg);

/**
 * Job: eine Antwort an eine Verbindung übertragen. Wirft bei Fehlern (→ Wiederholung mit Backoff).
 * Wiederholungssicher: je Verbindung und Antwort läuft immer nur eine Zustellung (Sperre); Tabellen
 * suchen die Antwort-ID im Ziel und aktualisieren eine vorhandene Zeile, statt erneut anzuhängen.
 * So schadet weder eine verlorene Bestätigung noch ein manuelles Wiederholen oder eine Korrektur.
 */
export async function runIntegration(deps: IntegrationDeps, integrationId: string, submissionId: string) {
  const [row] = await deps.db
    .select({ integration: schema.integrations, sub: schema.submissions, version: schema.formVersions })
    .from(schema.integrations)
    .innerJoin(schema.submissions, eq(schema.submissions.id, submissionId))
    .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
    .where(and(eq(schema.integrations.id, integrationId), eq(schema.integrations.formId, schema.submissions.formId)))
    .limit(1);
  // Verbindung gelöscht/aus oder Antwort gelöscht → nichts mehr zu tun.
  if (!row || !row.integration.enabled || !isIntegrationType(row.integration.type)) return;
  const adapter = ADAPTERS[row.integration.type];
  const cfg0 = row.integration.config as IntegrationConfig;
  const cfg = { ...cfg0, mapping: withIdColumn(row.integration.type, cfg0.mapping ?? []) };
  const data = buildRow(normalizeStored(row.version.definition), {
    id: row.sub.id,
    createdAt: row.sub.createdAt,
    status: row.sub.status,
    answers: row.sub.answers as Record<string, unknown>,
    other: row.sub.other as Record<string, string>,
    hidden: row.sub.hidden as Record<string, string>,
    variables: row.sub.variables as Record<string, unknown>,
  }, cfg.mapping);
  const idTarget = cfg.mapping.find((m) => m.source === "meta:id")?.target.trim();
  const key = adapter.table && idTarget ? { column: idTarget, id: row.sub.id } : undefined;
  const link = { integrationId, submissionId };
  const started = Date.now();
  let out: DeliveryOutcome;
  let renewed: string | null = null;
  // Zustellung beginnt: Ausgang bis zur Bestätigung unklar.
  await deps.db
    .insert(schema.integrationLinks)
    .values({ ...link, state: "sending" })
    .onConflictDoUpdate({ target: [schema.integrationLinks.integrationId, schema.integrationLinks.submissionId], set: { state: "sending", updatedAt: new Date() } });
  try {
    out = await deps.db.transaction(async (tx) => {
      // Gleichzeitige Jobs für dieselbe Antwort und Verbindung nacheinander.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`integration:${integrationId}:${submissionId}`}))`);
      return adapter.deliver(
        {
          config: cfg,
          secret: secretOf(deps, row.integration.secretEnc),
          env: deps.config,
          fetch: deps.fetch ?? fetch,
          // Erst nach der Sperr-Transaktion speichern (siehe unten).
          saveSecret: async (s) => void (renewed = s),
        },
        data,
        key,
      );
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    out = { ok: false, statusCode: (e as { statusCode?: number }).statusCode ?? null, error: unclear(msg) && key ? `${msg} – Ausgang unklar, der nächste Versuch sucht die Zeile im Ziel` : msg };
  }
  // Erneuertes Refresh-Token immer sichern – auch wenn die Zustellung danach scheiterte.
  if (renewed) await deps.db.update(schema.integrations).set({ secretEnc: seal(deps.config.SESSION_SECRET, renewed) }).where(eq(schema.integrations.id, integrationId));
  if (out.ok)
    await deps.db
      .update(schema.integrationLinks)
      .set({ state: "done", revision: row.sub.revision, targetRef: out.targetRef ?? null, updatedAt: new Date() })
      .where(and(eq(schema.integrationLinks.integrationId, integrationId), eq(schema.integrationLinks.submissionId, submissionId)));
  await record(deps, row.integration, submissionId, out, started);
  if (!out.ok) throw new Error(out.error ?? "Übertragung fehlgeschlagen");
}

/** Verbindung prüfen (ohne Daten zu schreiben). */
export async function checkIntegration(deps: IntegrationDeps, integration: typeof schema.integrations.$inferSelect): Promise<DeliveryOutcome> {
  if (!isIntegrationType(integration.type)) return { ok: false, statusCode: null, error: "Unbekannter Typ" };
  const started = Date.now();
  let out: DeliveryOutcome;
  try {
    const cfg = integration.config as IntegrationConfig;
    out = await ADAPTERS[integration.type].check({
      config: { ...cfg, mapping: withIdColumn(integration.type, cfg.mapping ?? []) },
      secret: secretOf(deps, integration.secretEnc),
      env: deps.config,
      fetch: deps.fetch ?? fetch,
      saveSecret: async (s) => void (await deps.db.update(schema.integrations).set({ secretEnc: seal(deps.config.SESSION_SECRET, s) }).where(eq(schema.integrations.id, integration.id))),
    });
  } catch (e) {
    out = { ok: false, statusCode: (e as { statusCode?: number }).statusCode ?? null, error: e instanceof Error ? e.message : String(e) };
  }
  await record(deps, integration, null, out, started);
  return out;
}

/** Aktive Verbindungen einer Antwort als Jobs (in derselben Transaktion wie die Antwort). */
export async function integrationJobs(tx: Db, formId: string, submissionId: string) {
  const rows = await tx.select({ id: schema.integrations.id }).from(schema.integrations).where(and(eq(schema.integrations.formId, formId), eq(schema.integrations.enabled, true)));
  return rows.map((r) => ({ id: newId(), type: "integration", payload: { type: "integration" as const, formId, submissionId, integrationId: r.id } }));
}

