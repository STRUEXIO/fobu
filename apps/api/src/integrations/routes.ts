import { uiText } from "../uiLanguage";
import type { Context, Hono } from "hono";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { Automations } from "@fobu/schema";
import { indexForm } from "@fobu/engine";
import type { Config } from "../config";
import { type Db, schema } from "../db/client";
import { newId } from "../ids";
import type { SessionUser } from "../auth";
import { HttpError, normalizeStored, parseDefinition, realSubmission } from "../services";
import {
  ADAPTERS,
  checkIntegration,
  defaultMapping,
  googleAuthorizeUrl,
  googleConfigured,
  googleExchangeCode,
  googleResolve,
  type IntegrationConfig,
  isIntegrationType,
  mask,
  META_SOURCES,
  msAuthorizeUrl,
  msConfigured,
  msExchangeCode,
  msResolveFile,
  parseCredentials,
  pkce,
  seal,
  serviceAccount,
  withIdColumn,
} from "./index";
import { open } from "./crypto";

type Env = { Variables: { user: SessionUser } };
type Form = typeof schema.forms.$inferSelect;
interface Deps {
  db: Db;
  config: Config;
  formFor: (c: Context<Env>, need: "view" | "responses" | "edit" | "manage", id?: string) => Promise<Form>;
  audit: (c: Context<Env>, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown) => Promise<void>;
  json: (c: Context<Env>) => Promise<unknown>;
  fetch?: typeof fetch;
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);

/** Konfiguration säubern: nur bekannte Schlüssel, begrenzte Längen, Zuordnung höchstens 100 Zeilen. */
function cleanConfig(raw: unknown): IntegrationConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const mapping = Array.isArray(r.mapping)
    ? r.mapping
        .filter((m): m is { source: unknown; target: unknown } => !!m && typeof m === "object")
        .map((m) => ({ source: str(m.source, 200) ?? "", target: str(m.target, 120) ?? "" }))
        .filter((m) => /^(field|meta|hidden|var):.+/.test(m.source) && m.target)
        .slice(0, 100)
    : [];
  const listIds = Array.isArray(r.listIds) ? r.listIds.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 20) : undefined;
  return {
    mapping,
    ...(str(r.spreadsheetId, 200) ? { spreadsheetId: str(r.spreadsheetId, 200)!.replace(/^.*\/d\/([A-Za-z0-9_-]+).*$/, "$1") } : {}),
    ...(str(r.sheet, 100) ? { sheet: str(r.sheet, 100) } : {}),
    ...(str(r.driveId, 200) ? { driveId: str(r.driveId, 200) } : {}),
    ...(str(r.itemId, 200) ? { itemId: str(r.itemId, 200) } : {}),
    ...(str(r.table, 100) ? { table: str(r.table, 100) } : {}),
    ...(listIds?.length ? { listIds } : {}),
  };
}

export function registerIntegrationRoutes(admin: Hono<Env>, d: Deps) {
  const { db, config, formFor, audit, json } = d;

  const view = (i: typeof schema.integrations.$inferSelect) => {
    let secretHint: string | null = null;
    if (i.secretEnc) {
      try {
        const plain = open(config.SESSION_SECRET, i.secretEnc);
        // Microsoft: angemeldetes Konto statt Schlüsselende zeigen.
        secretHint = i.type === "excel" || i.type === "google_sheets" ? (parseCredentials(plain)?.account ?? "verbunden") : mask(plain);
      } catch {
        secretHint = "ungültig – bitte neu eintragen";
      }
    }
    return { id: i.id, type: i.type, name: i.name, enabled: i.enabled, config: i.config as IntegrationConfig, hasSecret: !!i.secretEnc, secretHint, createdAt: i.createdAt, updatedAt: i.updatedAt };
  };

  const load = async (formId: string, id: string) => {
    const [i] = await db.select().from(schema.integrations).where(and(eq(schema.integrations.id, id), eq(schema.integrations.formId, formId)));
    if (!i) throw new HttpError(404, uiText("Verbindung nicht gefunden"));
    return i;
  };

  /** Welche Ziele gibt es auf dieser Instanz? */
  admin.get("/integrations/available", (c) =>
    c.json(
      Object.values(ADAPTERS).map((a) => ({ type: a.type, label: a.label, needsSecret: a.needsSecret, ...a.available(config) })),
    ),
  );

  admin.get("/forms/:id/integrations", async (c) => {
    const form = await formFor(c, "manage");
    const rows = await db.select().from(schema.integrations).where(eq(schema.integrations.formId, form.id)).orderBy(schema.integrations.createdAt);
    const def = normalizeStored(form.draft);
    // Mögliche Quellen für die Zuordnung: Felder, Metadaten, URL-Parameter, Variablen.
    const sources = [
      ...indexForm(def).fields.map((f) => ({ source: `field:${f.key}`, label: f.label.replace(/\{\{[^}]*\}\}/g, "…") || f.key })),
      ...META_SOURCES,
      ...def.hiddenFields.map((h) => ({ source: `hidden:${h.name}`, label: `URL: ${h.name}` })),
      ...def.variables.map((v) => ({ source: `var:${v.name}`, label: `Variable: ${v.name}` })),
    ];
    const defaults = Object.fromEntries(Object.keys(ADAPTERS).map((t) => [t, defaultMapping(def, t as keyof typeof ADAPTERS)]));
    return c.json({ items: rows.map(view), sources, defaults, serviceAccount: serviceAccount(config)?.client_email ?? null, googleOAuth: googleConfigured(config) });
  });

  admin.post("/forms/:id/integrations", async (c) => {
    const form = await formFor(c, "manage");
    const body = ((await json(c)) ?? {}) as Record<string, unknown>;
    if (!isIntegrationType(body.type)) throw new HttpError(400, uiText("Unbekanntes Ziel"));
    const adapter = ADAPTERS[body.type];
    if (!adapter.available(config).ok) throw new HttpError(409, adapter.available(config).hint ?? uiText("Auf dieser Instanz nicht eingerichtet."));
    const cfg = cleanConfig(body.config);
    if (!cfg.mapping.length) cfg.mapping = defaultMapping(parseDefinition(form.draft), body.type);
    cfg.mapping = withIdColumn(body.type, cfg.mapping);
    const secret = str(body.secret, 500);
    if (adapter.needsSecret && !secret) throw new HttpError(400, uiText("Bitte den API-Schlüssel eintragen."));
    const row = { id: newId(), formId: form.id, type: body.type, name: str(body.name, 100) || adapter.label, enabled: body.enabled !== false, config: cfg, secretEnc: secret ? seal(config.SESSION_SECRET, secret) : null };
    await db.insert(schema.integrations).values(row);
    await audit(c, "integration.create", { type: "form", id: form.id, label: form.title }, { type: body.type });
    return c.json(view({ ...row, createdAt: new Date(), updatedAt: new Date() }), 201);
  });

  admin.put("/forms/:id/integrations/:iid", async (c) => {
    const form = await formFor(c, "manage");
    const i = await load(form.id, c.req.param("iid"));
    const body = ((await json(c)) ?? {}) as Record<string, unknown>;
    const patch: Partial<typeof schema.integrations.$inferInsert> = { updatedAt: new Date() };
    if (body.name !== undefined) patch.name = str(body.name, 100) || i.name;
    if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
    if (body.config !== undefined && isIntegrationType(i.type)) {
      const cfg = cleanConfig(body.config);
      patch.config = { ...cfg, mapping: withIdColumn(i.type, cfg.mapping) };
    }
    // Leerer Schlüssel = unverändert lassen; null = entfernen.
    if (typeof body.secret === "string" && body.secret.trim()) patch.secretEnc = seal(config.SESSION_SECRET, body.secret.trim().slice(0, 500));
    if (body.secret === null) patch.secretEnc = null;
    const [row] = await db.update(schema.integrations).set(patch).where(eq(schema.integrations.id, i.id)).returning();
    await audit(c, "integration.update", { type: "form", id: form.id, label: form.title }, { integration: i.id });
    return c.json(view(row!));
  });

  admin.delete("/forms/:id/integrations/:iid", async (c) => {
    const form = await formFor(c, "manage");
    const i = await load(form.id, c.req.param("iid"));
    await db.delete(schema.integrations).where(eq(schema.integrations.id, i.id));
    await audit(c, "integration.delete", { type: "form", id: form.id, label: form.title }, { integration: i.id, type: i.type });
    return c.json({ ok: true });
  });

  /** Verbindung prüfen – schreibt nichts ins Ziel. */
  admin.post("/forms/:id/integrations/:iid/check", async (c) => {
    const form = await formFor(c, "manage");
    const i = await load(form.id, c.req.param("iid"));
    return c.json(await checkIntegration({ db, config, ...(d.fetch ? { fetch: d.fetch } : {}) }, i));
  });

  /**
   * Bestehende Antworten übertragen: `scope: "latest"` (Testsendung mit der letzten echten Antwort)
   * oder `"all"` (Nachtragen, z. B. nach dem Einrichten einer Tabelle; höchstens 5000).
   */
  admin.post("/forms/:id/integrations/:iid/send", async (c) => {
    const form = await formFor(c, "manage");
    const i = await load(form.id, c.req.param("iid"));
    const scope = ((await json(c)) as { scope?: unknown })?.scope === "all" ? "all" : "latest";
    // Nachtragen: nur, was noch nicht (oder nicht in der aktuellen Fassung) übertragen ist.
    const pending = sql`not exists (select 1 from ${schema.integrationLinks} l where l.integration_id = ${i.id} and l.submission_id = ${schema.submissions.id} and l.state = 'done' and l.revision >= ${schema.submissions.revision})`;
    const subs = await db
      .select({ id: schema.submissions.id })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.formId, form.id), realSubmission(), scope === "all" ? pending : undefined))
      .orderBy(scope === "all" ? schema.submissions.createdAt : desc(schema.submissions.createdAt))
      .limit(scope === "all" ? 5000 : 1);
    if (!subs.length) throw new HttpError(409, scope === "all" ? uiText("Alle Antworten sind bereits übertragen.") : uiText("Noch keine Antworten zum Übertragen."));
    await db.insert(schema.jobs).values(subs.map((s) => ({ id: newId(), type: "integration", payload: { type: "integration", formId: form.id, submissionId: s.id, integrationId: i.id } })));
    await audit(c, "integration.send", { type: "form", id: form.id, label: form.title }, { integration: i.id, scope, count: subs.length });
    return c.json({ ok: true, queued: subs.length });
  });

  /* ---------- Microsoft (Excel): delegierte Anmeldung ---------- */

  /** Anmeldung starten: Adresse bei Microsoft (mit PKCE; Zustand verschlüsselt im `state`). */
  admin.post("/forms/:id/integrations/:iid/microsoft/start", async (c) => {
    const form = await formFor(c, "manage");
    const i = await load(form.id, c.req.param("iid"));
    if (i.type !== "excel") throw new HttpError(400, uiText("Nur für Excel-Verbindungen."));
    if (!msConfigured(config)) throw new HttpError(409, uiText("Microsoft-Anbindung ist auf dieser Instanz nicht eingerichtet."));
    const { verifier, challenge } = pkce();
    const state = seal(config.SESSION_SECRET, JSON.stringify({ iid: i.id, formId: form.id, uid: c.get("user").id, v: verifier, exp: Date.now() + 10 * 60_000 }));
    return c.json({ url: msAuthorizeUrl(config, state, challenge) });
  });

  /** Rückkehr von Microsoft: Code einlösen, Refresh-Token verschlüsselt speichern, zurück in den Editor. */
  admin.get("/integrations/microsoft/callback", async (c) => {
    const q = c.req.query();
    let st: { iid: string; formId: string; uid: string; v: string; exp: number };
    try {
      st = JSON.parse(open(config.SESSION_SECRET, q.state ?? ""));
    } catch {
      throw new HttpError(400, uiText("Ungültige Rückkehr von Microsoft – bitte erneut anmelden."));
    }
    if (st.exp < Date.now() || st.uid !== c.get("user").id) throw new HttpError(400, uiText("Die Anmeldung ist abgelaufen – bitte erneut starten."));
    const back = (status: string) => c.redirect(`${config.PUBLIC_BASE_URL.replace(/\/$/, "")}/app/forms/${st.formId}?verbinden=1&microsoft=${status}`);
    if (q.error || !q.code) return back(q.error === "access_denied" ? "abgelehnt" : "fehler");
    // Rechte erneut prüfen: Formular verwalten.
    const form = await formFor(c, "manage", st.formId);
    const i = await load(form.id, st.iid);
    const creds = await msExchangeCode(config, d.fetch ?? fetch, q.code, st.v);
    await db.update(schema.integrations).set({ secretEnc: seal(config.SESSION_SECRET, JSON.stringify(creds)), updatedAt: new Date() }).where(eq(schema.integrations.id, i.id));
    await audit(c, "integration.microsoft_connect", { type: "form", id: form.id, label: form.title }, { integration: i.id, account: creds.account });
    return back("ok");
  });

  /* ---------- Google (Sheets): Anmeldung mit dem Konto des Teams ---------- */

  admin.post("/forms/:id/integrations/:iid/google/start", async (c) => {
    const form = await formFor(c, "manage");
    const i = await load(form.id, c.req.param("iid"));
    if (i.type !== "google_sheets") throw new HttpError(400, uiText("Nur für Google-Sheets-Verbindungen."));
    if (!googleConfigured(config)) throw new HttpError(409, uiText("Google-Anmeldung ist auf dieser Instanz nicht eingerichtet."));
    const { verifier, challenge } = pkce();
    const state = seal(config.SESSION_SECRET, JSON.stringify({ iid: i.id, formId: form.id, uid: c.get("user").id, v: verifier, exp: Date.now() + 10 * 60_000 }));
    return c.json({ url: googleAuthorizeUrl(config, state, challenge) });
  });

  admin.get("/integrations/google/callback", async (c) => {
    const q = c.req.query();
    let st: { iid: string; formId: string; uid: string; v: string; exp: number };
    try {
      st = JSON.parse(open(config.SESSION_SECRET, q.state ?? ""));
    } catch {
      throw new HttpError(400, uiText("Ungültige Rückkehr von Google – bitte erneut anmelden."));
    }
    if (st.exp < Date.now() || st.uid !== c.get("user").id) throw new HttpError(400, uiText("Die Anmeldung ist abgelaufen – bitte erneut starten."));
    const back = (status: string) => c.redirect(`${config.PUBLIC_BASE_URL.replace(/\/$/, "")}/app/forms/${st.formId}?verbinden=1&google=${status}`);
    if (q.error || !q.code) return back(q.error === "access_denied" ? "abgelehnt" : "fehler");
    const form = await formFor(c, "manage", st.formId);
    const i = await load(form.id, st.iid);
    let creds;
    try {
      creds = await googleExchangeCode(config, d.fetch ?? fetch, q.code, st.v);
    } catch (e) {
      console.error("[integrations] Google-Anmeldung", e);
      return back("fehler");
    }
    await db.update(schema.integrations).set({ secretEnc: seal(config.SESSION_SECRET, JSON.stringify(creds)), updatedAt: new Date() }).where(eq(schema.integrations.id, i.id));
    await audit(c, "integration.google_connect", { type: "form", id: form.id, label: form.title }, { integration: i.id, account: creds.account });
    return back("ok");
  });

  /** Link zur Google-Tabelle auflösen: ID, Titel und Tabellenblätter. */
  admin.post("/forms/:id/integrations/:iid/google/resolve", async (c) => {
    const form = await formFor(c, "manage");
    const i = await load(form.id, c.req.param("iid"));
    const link = str(((await json(c)) as { url?: unknown })?.url, 2000);
    if (i.type !== "google_sheets" || !link) throw new HttpError(400, uiText("Bitte den Link zur Google-Tabelle einfügen."));
    const secret = i.secretEnc ? open(config.SESSION_SECRET, i.secretEnc) : null;
    try {
      return c.json(await googleResolve({ config: i.config as IntegrationConfig, secret, env: config, fetch: d.fetch ?? fetch }, link));
    } catch (e) {
      throw new HttpError(409, e instanceof Error ? e.message : uiText("Tabelle nicht gefunden."));
    }
  });

  /** Link zur Excel-Datei auflösen: Laufwerk, Datei und Tabellen (geführte Einrichtung). */
  admin.post("/forms/:id/integrations/:iid/microsoft/resolve", async (c) => {
    const form = await formFor(c, "manage");
    const i = await load(form.id, c.req.param("iid"));
    const link = str(((await json(c)) as { url?: unknown })?.url, 2000);
    if (i.type !== "excel" || !link || !/^https:\/\//.test(link)) throw new HttpError(400, uiText("Bitte den Link zur Excel-Datei einfügen (Teilen › Link kopieren)."));
    const secret = i.secretEnc ? open(config.SESSION_SECRET, i.secretEnc) : null;
    try {
      return c.json(await msResolveFile({ config: i.config as IntegrationConfig, secret, env: config, fetch: d.fetch ?? fetch }, link));
    } catch (e) {
      throw new HttpError(409, e instanceof Error ? e.message : uiText("Datei nicht gefunden."));
    }
  });

  /** Zustellhistorie aller Ziele (Webhooks und Verbindungen), neueste zuerst. */
  admin.get("/forms/:id/deliveries", async (c) => {
    const form = await formFor(c, "manage");
    const hooks = Automations.parse(form.automations ?? {}).webhooks;
    const ints = await db.select({ id: schema.integrations.id, name: schema.integrations.name }).from(schema.integrations).where(eq(schema.integrations.formId, form.id));
    const names = new Map<string, string>([...hooks.map((h) => [h.id, `Webhook ${new URL(h.url).host}`] as [string, string]), ...ints.map((x) => [x.id, x.name] as [string, string])]);
    const w = await db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.formId, form.id)).orderBy(desc(schema.webhookDeliveries.createdAt)).limit(100);
    const n = await db.select().from(schema.integrationDeliveries).where(eq(schema.integrationDeliveries.formId, form.id)).orderBy(desc(schema.integrationDeliveries.createdAt)).limit(100);
    const items = [
      ...w.map((x) => ({ id: x.id, kind: "webhook" as const, targetId: x.webhookId, target: names.get(x.webhookId) ?? "Webhook (gelöscht)", event: x.event, submissionId: x.submissionId, ok: !!x.ok, statusCode: x.statusCode, error: x.error, note: null as string | null, durationMs: x.durationMs, createdAt: x.createdAt })),
      ...n.map((x) => ({ id: x.id, kind: "integration" as const, targetId: x.integrationId, target: names.get(x.integrationId) ?? "Verbindung (gelöscht)", event: x.submissionId ? "submission.created" : "check", submissionId: x.submissionId, ok: !!x.ok, statusCode: x.statusCode, error: x.error, note: x.note, durationMs: x.durationMs, createdAt: x.createdAt })),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return c.json(items.slice(0, 100));
  });

  /** Fehlgeschlagene Zustellung erneut versuchen (neuer Job, gleicher Zustellschlüssel). */
  admin.post("/forms/:id/deliveries/:did/retry", async (c) => {
    const form = await formFor(c, "manage");
    const did = c.req.param("did");
    const [w] = await db.select().from(schema.webhookDeliveries).where(and(eq(schema.webhookDeliveries.id, did), eq(schema.webhookDeliveries.formId, form.id)));
    const [n] = w ? [] : await db.select().from(schema.integrationDeliveries).where(and(eq(schema.integrationDeliveries.id, did), eq(schema.integrationDeliveries.formId, form.id)));
    const submissionId = w?.submissionId ?? n?.submissionId;
    if (!submissionId) throw new HttpError(409, uiText("Diese Zustellung lässt sich nicht wiederholen (Test oder gelöschte Antwort)."));
    const [exists] = await db.select({ id: schema.submissions.id }).from(schema.submissions).where(inArray(schema.submissions.id, [submissionId]));
    if (!exists) throw new HttpError(409, uiText("Die Antwort wurde inzwischen gelöscht."));
    const payload = w
      ? { type: "webhook" as const, formId: form.id, submissionId, webhookId: w.webhookId, event: w.event as "submission.created" }
      : { type: "integration" as const, formId: form.id, submissionId, integrationId: n!.integrationId };
    await db.insert(schema.jobs).values({ id: newId(), type: payload.type, payload });
    await audit(c, "delivery.retry", { type: "form", id: form.id, label: form.title }, { delivery: did });
    return c.json({ ok: true });
  });
}
