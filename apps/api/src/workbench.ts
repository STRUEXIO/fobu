import { uiText } from "./uiLanguage";
import type { Context, Hono } from "hono";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import type { SessionUser } from "./auth";
import { HttpError } from "./services";
import { cancelSubmission } from "./registrations";
import { cleanTags } from "./inbox";
import { applyStatus } from "./payments";
import type { Storage } from "./storage";

/*
 * Arbeitsoberfläche für Antworten: fachlicher Bearbeitungsstatus, Zuständigkeit,
 * Massenaktionen und gespeicherte Ansichten. Der technische Status (bestätigt/Warteliste/storniert)
 * bleibt davon getrennt.
 */

type Env = { Variables: { user: SessionUser } };
type Form = typeof schema.forms.$inferSelect;
type Level = "view" | "responses" | "edit" | "manage";
interface Deps {
  db: Db;
  storage: Storage;
  formFor: (c: Context<Env>, need: Level) => Promise<Form>;
  audit: (c: Context<Env>, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown) => Promise<void>;
  json: (c: Context<Env>) => Promise<unknown>;
}

export interface ProcessState {
  id: string;
  label: string;
  /** neutral | info | warn | ok */
  tone: "neutral" | "info" | "warn" | "ok";
}
export interface ProcessConfig {
  enabled: boolean;
  states: ProcessState[];
}

export const DEFAULT_STATES: ProcessState[] = [
  { id: "neu", label: "Neu", tone: "info" },
  { id: "in_arbeit", label: "In Bearbeitung", tone: "warn" },
  { id: "rueckfrage", label: "Rückfrage", tone: "neutral" },
  { id: "erledigt", label: "Erledigt", tone: "ok" },
];

export function processOf(form: { process: unknown }): ProcessConfig {
  const p = (form.process ?? {}) as Partial<ProcessConfig>;
  return { enabled: !!p.enabled, states: Array.isArray(p.states) && p.states.length ? p.states : DEFAULT_STATES };
}

function cleanStates(raw: unknown): ProcessState[] {
  if (!Array.isArray(raw)) return DEFAULT_STATES;
  const seen = new Set<string>();
  const out: ProcessState[] = [];
  for (const s of raw.slice(0, 12)) {
    if (!s || typeof s !== "object") continue;
    const label = String((s as { label?: unknown }).label ?? "").trim().slice(0, 40);
    if (!label) continue;
    let id = String((s as { id?: unknown }).id ?? "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 32) || label.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 32);
    while (seen.has(id)) id = `${id}_`;
    seen.add(id);
    const tone = (s as { tone?: unknown }).tone;
    out.push({ id, label, tone: tone === "info" || tone === "warn" || tone === "ok" ? tone : "neutral" });
  }
  return out.length ? out : DEFAULT_STATES;
}

/** Filter der Antwortliste für Status und Zuständigkeit (auch in gespeicherten Ansichten). */
export function workbenchFilter(userId: string, q: { state?: string | undefined; assignee?: string | undefined }) {
  const parts = [];
  if (q.state === "none") parts.push(sql`${schema.submissions.processState} is null`);
  else if (q.state) parts.push(eq(schema.submissions.processState, q.state));
  if (q.assignee === "me") parts.push(eq(schema.submissions.assigneeId, userId));
  else if (q.assignee === "none") parts.push(sql`${schema.submissions.assigneeId} is null`);
  else if (q.assignee) parts.push(eq(schema.submissions.assigneeId, q.assignee));
  return parts;
}

async function isMember(db: Db, workspaceId: string, userId: string) {
  const [m] = await db.select({ id: schema.memberships.userId }).from(schema.memberships).where(and(eq(schema.memberships.workspaceId, workspaceId), eq(schema.memberships.userId, userId)));
  return !!m;
}

export function registerWorkbenchRoutes(admin: Hono<Env>, d: Deps) {
  const { db, storage, formFor, audit, json } = d;

  admin.get("/forms/:id/process", async (c) => c.json(processOf(await formFor(c, "responses"))));

  admin.put("/forms/:id/process", async (c) => {
    const form = await formFor(c, "manage");
    const body = ((await json(c)) ?? {}) as { enabled?: unknown; states?: unknown };
    const next: ProcessConfig = { enabled: body.enabled === true, states: cleanStates(body.states) };
    await db.update(schema.forms).set({ process: next }).where(eq(schema.forms.id, form.id));
    await audit(c, "form.process", { type: "form", id: form.id, label: form.title });
    return c.json(next);
  });

  /** Status und/oder Zuständigkeit einer Antwort setzen – mit Eintrag im Verlauf. */
  admin.patch("/forms/:id/submissions/:sid/process", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "responses");
    const body = ((await json(c)) ?? {}) as { state?: unknown; assigneeId?: unknown };
    const res = await applyProcess(c, form, [c.req.param("sid")], body, user);
    if (!res) throw new HttpError(404, uiText("Antwort nicht gefunden"));
    return c.json({ ok: true });
  });

  async function applyProcess(c: Context<Env>, form: Form, ids: string[], body: { state?: unknown; assigneeId?: unknown }, user: SessionUser) {
    const cfg = processOf(form);
    const patch: { processState?: string | null; assigneeId?: string | null } = {};
    if (body.state !== undefined) {
      if (body.state !== null && !cfg.states.some((s) => s.id === body.state)) throw new HttpError(400, uiText("Unbekannter Status"));
      patch.processState = body.state as string | null;
    }
    if (body.assigneeId !== undefined) {
      if (body.assigneeId !== null && (typeof body.assigneeId !== "string" || !(await isMember(db, user.workspaceId, body.assigneeId)))) throw new HttpError(400, uiText("Diese Person gehört nicht zum Team."));
      patch.assigneeId = body.assigneeId as string | null;
    }
    if (!Object.keys(patch).length) throw new HttpError(400, uiText("Nichts zu ändern"));
    const before = await db
      .select({ id: schema.submissions.id, processState: schema.submissions.processState, assigneeId: schema.submissions.assigneeId })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.formId, form.id), inArray(schema.submissions.id, ids)));
    if (!before.length) return null;
    await db.update(schema.submissions).set(patch).where(inArray(schema.submissions.id, before.map((b) => b.id)));
    // Verlauf: Status-/Zuständigkeitswechsel wie Feldänderungen (Schlüssel mit „__“).
    const edits = before
      .map((b) => {
        const changes: Record<string, { from: unknown; to: unknown }> = {};
        if (patch.processState !== undefined && patch.processState !== b.processState) changes.__state = { from: b.processState, to: patch.processState };
        if (patch.assigneeId !== undefined && patch.assigneeId !== b.assigneeId) changes.__assignee = { from: b.assigneeId, to: patch.assigneeId };
        return Object.keys(changes).length ? { id: newId(), submissionId: b.id, userId: user.id, changes, source: "team" } : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    if (edits.length) await db.insert(schema.submissionEdits).values(edits);
    await audit(c, "submission.process", { type: "form", id: form.id, label: form.title }, { count: before.length, ...patch });
    return before.length;
  }

  /** Massenaktionen auf ausgewählten Antworten (höchstens 500). */
  admin.post("/forms/:id/submissions/bulk", async (c) => {
    const user = c.get("user");
    const body = ((await json(c)) ?? {}) as { ids?: unknown; action?: unknown; value?: unknown };
    const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === "string").slice(0, 500) : [];
    if (!ids.length) throw new HttpError(400, uiText("Keine Antworten ausgewählt"));
    const action = String(body.action ?? "");
    if (action === "delete") {
      const form = await formFor(c, "edit");
      const rows = await db.select({ id: schema.submissions.id, status: schema.submissions.status }).from(schema.submissions).where(and(eq(schema.submissions.formId, form.id), inArray(schema.submissions.id, ids)));
      for (const r of rows) if (r.status === "confirmed") await cancelSubmission(db, r.id);
      const files = rows.length ? await db.select({ key: schema.files.storageKey }).from(schema.files).where(inArray(schema.files.submissionId, rows.map((r) => r.id))) : [];
      if (rows.length) await db.delete(schema.submissions).where(inArray(schema.submissions.id, rows.map((r) => r.id)));
      for (const f of files) await storage.remove(f.key);
      await audit(c, "submission.bulk_delete", { type: "form", id: form.id, label: form.title }, { count: rows.length });
      return c.json({ ok: true, count: rows.length });
    }
    if (action === "paid") {
      // Überweisungen gesammelt als eingegangen markieren (z. B. nach dem Kontoabgleich).
      const form = await formFor(c, "edit");
      const pays = await db.select({ id: schema.payments.id, status: schema.payments.status }).from(schema.payments).where(and(eq(schema.payments.formId, form.id), inArray(schema.payments.submissionId, ids)));
      let count = 0;
      for (const p of pays) if (p.status !== "paid" && p.status !== "refunded" && p.status !== "partially_refunded") (await applyStatus(db, p.id, { status: "paid", type: "marked_paid", userId: user.id, note: uiText("Sammelbestätigung"), force: true })).changed && count++;
      await audit(c, "payment.bulk_mark_paid", { type: "form", id: form.id, label: form.title }, { count });
      return c.json({ ok: true, count });
    }
    const form = await formFor(c, "responses");
    if (action === "state") return c.json({ ok: true, count: (await applyProcess(c, form, ids, { state: body.value ?? null }, user)) ?? 0 });
    if (action === "assign") return c.json({ ok: true, count: (await applyProcess(c, form, ids, { assigneeId: body.value ?? null }, user)) ?? 0 });
    if (action === "tag" || action === "untag") {
      const [tag] = cleanTags([body.value]);
      if (!tag) throw new HttpError(400, uiText("Schlagwort fehlt"));
      const rows = await db.select({ id: schema.submissions.id, tags: schema.submissions.tags }).from(schema.submissions).where(and(eq(schema.submissions.formId, form.id), inArray(schema.submissions.id, ids)));
      for (const r of rows) {
        const cur = (r.tags as string[] | null) ?? [];
        const next = action === "tag" ? cleanTags([...cur, tag]) : cur.filter((t) => t.toLowerCase() !== tag.toLowerCase());
        await db.update(schema.submissions).set({ tags: next }).where(eq(schema.submissions.id, r.id));
      }
      return c.json({ ok: true, count: rows.length });
    }
    throw new HttpError(400, uiText("Unbekannte Aktion"));
  });

  /* ---------- Gespeicherte Ansichten ---------- */

  admin.get("/forms/:id/views", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "responses");
    const rows = await db
      .select()
      .from(schema.savedViews)
      .where(and(eq(schema.savedViews.formId, form.id), or(eq(schema.savedViews.userId, user.id), eq(schema.savedViews.shared, true))))
      .orderBy(schema.savedViews.name);
    return c.json(rows.map((v) => ({ id: v.id, name: v.name, shared: v.shared, mine: v.userId === user.id, query: v.query })));
  });

  admin.post("/forms/:id/views", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "responses");
    const body = ((await json(c)) ?? {}) as { name?: unknown; shared?: unknown; query?: unknown };
    const name = typeof body.name === "string" ? body.name.trim().slice(0, 60) : "";
    if (!name) throw new HttpError(400, uiText("Name fehlt"));
    // Nur bekannte Schlüssel speichern.
    const q = (body.query && typeof body.query === "object" ? body.query : {}) as Record<string, unknown>;
    const query = Object.fromEntries(
      ["q", "tag", "versionId", "state", "assignee", "sort", "test"].filter((k) => typeof q[k] === "string" && (q[k] as string).length <= 200).map((k) => [k, q[k]]),
    ) as Record<string, unknown>;
    if (Array.isArray(q.columns)) query.columns = q.columns.filter((x) => typeof x === "string").slice(0, 60);
    const row = { id: newId(), formId: form.id, userId: user.id, name, shared: body.shared === true, query };
    await db.insert(schema.savedViews).values(row);
    return c.json({ id: row.id, name, shared: row.shared, mine: true, query }, 201);
  });

  admin.delete("/forms/:id/views/:vid", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "responses");
    const [v] = await db.select().from(schema.savedViews).where(and(eq(schema.savedViews.id, c.req.param("vid")), eq(schema.savedViews.formId, form.id)));
    if (!v) throw new HttpError(404, uiText("Ansicht nicht gefunden"));
    // Eigene löschen alle; geteilte fremde nur, wer das Formular verwalten darf.
    if (v.userId !== user.id) await formFor(c, "manage");
    await db.delete(schema.savedViews).where(eq(schema.savedViews.id, v.id));
    return c.json({ ok: true });
  });
}
