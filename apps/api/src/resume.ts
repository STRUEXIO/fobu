import { uiText } from "./uiLanguage";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNull, lt } from "drizzle-orm";
import { type Block, type Field, type FormDefinition, isField } from "@fobu/schema";
import { checkSubmission, escapeRichText, formatAnswer, indexForm } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import { HttpError, loadVersion } from "./services";

/* ------------------------------------------------------------------ */
/* Fortsetzungslinks („Später weitermachen“ auf einem anderen Gerät)    */
/* ------------------------------------------------------------------ */

export const RESUME_MAX_DAYS = 30;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const isResumeToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{24,64}$/.test(t);
const EMAIL = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/;

/**
 * Nur bekannte Felder. Dateien/Unterschriften nur, wenn sie zu diesem Formular und Feld hochgeladen und noch
 * keiner Antwort zugeordnet sind – solche Uploads bleiben dann so lange wie der Link (siehe applyRetention).
 */
async function keepAnswers(db: Db, formId: string, def: FormDefinition, raw: unknown): Promise<Record<string, unknown>> {
  const idx = indexForm(def);
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== "object") return out;
  const fileFields: Array<[string, unknown[]]> = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const f = idx.fieldById.get(k);
    if (!f) continue;
    if (JSON.stringify(v ?? null).length > 50_000) continue;
    if (f.type === "file_upload" || f.type === "signature") {
      if (Array.isArray(v) && v.length && v.length <= 20) fileFields.push([k, v]);
      continue;
    }
    out[k] = v;
  }
  const ids = fileFields.flatMap(([, refs]) => refs.map((r) => (r && typeof r === "object" ? (r as { fileId?: unknown }).fileId : null)).filter((x): x is string => typeof x === "string"));
  if (ids.length) {
    const rows = await db
      .select({ id: schema.files.id, fieldId: schema.files.fieldId, name: schema.files.name, size: schema.files.size, mimeType: schema.files.mimeType })
      .from(schema.files)
      .where(and(eq(schema.files.formId, formId), isNull(schema.files.submissionId), inArray(schema.files.id, ids)));
    const known = new Map(rows.map((r) => [r.id, r]));
    for (const [k, refs] of fileFields) {
      const kept = refs
        .map((r) => known.get((r as { fileId?: string })?.fileId ?? ""))
        .filter((r): r is NonNullable<typeof r> => !!r && r.fieldId === k)
        .map((r) => ({ fileId: r.id, name: r.name, size: r.size, mimeType: r.mimeType }));
      if (kept.length) out[k] = kept;
    }
  }
  return out;
}

const strMap = (raw: unknown, max = 2000): Record<string, string> =>
  raw && typeof raw === "object" ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([, v]) => typeof v === "string").map(([k, v]) => [k.slice(0, 64), (v as string).slice(0, max)])) : {};

/**
 * Zwischenstand speichern. Mit bekanntem Token wird derselbe Eintrag aktualisiert (gleicher Link),
 * sonst entsteht ein neuer Link. Gibt das Token im Klartext zurück – gespeichert ist nur sein Hash.
 */
export async function saveResume(db: Db, versionId: string, body: Record<string, unknown>) {
  const { form, def } = await loadVersion(db, versionId);
  if (form.status !== "live") throw new HttpError(410, uiText("Dieses Formular nimmt keine Antworten mehr an."));
  if (!def.settings.resumeLinks) throw new HttpError(403, uiText("Für dieses Formular gibt es keine Fortsetzungslinks."));
  const answers = await keepAnswers(db, form.id, def, body.answers);
  const email = typeof body.email === "string" && EMAIL.test(body.email.trim()) ? body.email.trim().toLowerCase() : null;
  const days = Math.min(RESUME_MAX_DAYS, def.settings.retentionDays ?? RESUME_MAX_DAYS);
  const expiresAt = new Date(Date.now() + days * 864e5);
  const values = {
    answers,
    other: strMap(body.other, 10_000),
    hidden: strMap(body.hidden),
    position: typeof body.position === "string" ? body.position.slice(0, 64) : null,
    expiresAt,
    updatedAt: new Date(),
    ...(email ? { email } : {}),
  };
  if (isResumeToken(body.token)) {
    const [row] = await db
      .update(schema.resumes)
      .set(values)
      .where(and(eq(schema.resumes.tokenHash, sha(body.token)), eq(schema.resumes.formId, form.id), gt(schema.resumes.expiresAt, new Date())))
      .returning({ id: schema.resumes.id });
    if (row) return { token: body.token, expiresAt, slug: form.slug, email, def };
  }
  const token = randomBytes(24).toString("base64url");
  await db.insert(schema.resumes).values({ id: newId(), formId: form.id, tokenHash: sha(token), ...values });
  return { token, expiresAt, slug: form.slug, email, def };
}

export async function loadResume(db: Db, formId: string, token: unknown) {
  if (!isResumeToken(token)) return null;
  const [row] = await db
    .select()
    .from(schema.resumes)
    .where(and(eq(schema.resumes.tokenHash, sha(token)), eq(schema.resumes.formId, formId), gt(schema.resumes.expiresAt, new Date())))
    .limit(1);
  return row ? { answers: row.answers as Record<string, unknown>, other: row.other as Record<string, string>, hidden: row.hidden as Record<string, string>, position: row.position, savedAt: row.updatedAt, expiresAt: row.expiresAt } : null;
}

export async function deleteResume(db: Db, formId: string, token: unknown) {
  if (!isResumeToken(token)) return;
  await db.delete(schema.resumes).where(and(eq(schema.resumes.tokenHash, sha(token)), eq(schema.resumes.formId, formId)));
}

export async function purgeExpiredResumes(db: Db) {
  const gone = await db.delete(schema.resumes).where(lt(schema.resumes.expiresAt, new Date())).returning({ id: schema.resumes.id });
  return gone.length;
}

/* ------------------------------------------------------------------ */
/* Selbstbearbeitung über den Link aus der Bestätigung                  */
/* ------------------------------------------------------------------ */

/** Bis wann darf die ausfüllende Person ihre Angaben selbst ändern? null = gar nicht (mehr). */
export function selfEditUntil(def: FormDefinition, sub: { createdAt: Date; status: string }, form: { status: string; archivedAt?: Date | null }, now = new Date()): Date | null {
  const days = def.settings.selfEditDays;
  if (!days || sub.status === "cancelled" || form.archivedAt || form.status === "draft") return null;
  let until = new Date(sub.createdAt.getTime() + days * 864e5);
  if (def.settings.closesAt) until = new Date(Math.min(until.getTime(), new Date(def.settings.closesAt).getTime()));
  return until > now ? until : null;
}

/** Diese Feldarten sind in der Selbstbearbeitung immer nur sichtbar (rechtliche Erklärung, Mandat, Live-Abstimmung). */
export const SELF_EDIT_FIXED = new Set<Field["type"]>(["consent", "signature", "sepa", "poll"]);

/** Was die ausfüllende Person über den Verwaltungslink mit einem Feld tun darf. */
export function selfEditMode(f: Field, locked: Set<string> = new Set()): "edit" | "readonly" | "hidden" {
  if (f.selfEdit === "hidden") return "hidden";
  if (f.selfEdit === "readonly" || SELF_EDIT_FIXED.has(f.type) || locked.has(f.id)) return "readonly";
  return "edit";
}

/** Gespeicherten Wert als Text zeigen: keine Formatierung, keine Platzhalter auswerten. */
const asText = (v: string) => escapeRichText(v).replace(/\{\{/g, "{\u200b{");

/**
 * Formular für die Selbstbearbeitung: Ausgeblendete Felder fehlen, Felder „nur anzeigen“ werden zu einem
 * Textblock mit dem gespeicherten Wert (gleiche Sichtbarkeitsbedingung). Logik und Seiten bleiben erhalten.
 */
export function selfEditDefinition(def: FormDefinition, answers: Record<string, unknown>, other: Record<string, string>, locked: Set<string> = new Set()): FormDefinition {
  const pages = def.pages.map((p) => ({
    ...p,
    blocks: p.blocks.flatMap((b): Block[] => {
      if (!isField(b)) return [b];
      const mode = selfEditMode(b, locked);
      if (mode === "edit") return [b];
      if (mode === "hidden") return [];
      const value = formatAnswer(b, answers[b.id], other[b.id]);
      return [{ id: `ro_${b.id}`, type: "paragraph", text: `**${b.label}**\n${value ? asText(value) : "–"}`, ...(b.visibleIf ? { visibleIf: b.visibleIf } : {}) } as Block];
    }),
  }));
  return { ...def, pages };
}

/**
 * Prüft eine komplette Neufassung wie beim Ausfüllen (Pfad, Sichtbarkeit, Pflichtfelder)
 * und liefert die Änderungen gegenüber dem gespeicherten Stand. Gesperrte Felder (nur anzeigen,
 * ausgeblendet, feste Arten, bezahlte Preisfelder) behalten immer ihren gespeicherten Wert.
 */
export function selfEditChanges(
  def: FormDefinition,
  before: Record<string, unknown>,
  input: { answers: Record<string, unknown>; other?: Record<string, string>; hidden?: Record<string, string> },
  beforeOther: Record<string, string> = {},
  locked: Set<string> = new Set(),
) {
  const fields = indexForm(def).fields;
  const answers = { ...input.answers };
  const other = { ...(input.other ?? {}) };
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  // Sichtbare, aber gesperrte Angaben dürfen nicht abweichen (klare Meldung statt stillem Verwerfen).
  const conflicts = fields.filter((f) => selfEditMode(f, locked) === "readonly" && f.id in input.answers && !same(input.answers[f.id], before[f.id]));
  if (conflicts.length) {
    const msg = (f: Field) => (locked.has(f.id) ? "Diese Angabe ändert den Betrag einer bereits bezahlten Zahlung und lässt sich hier nicht mehr ändern. Bitte wende dich an das Team." : "Diese Angabe lässt sich hier nicht ändern. Bitte wende dich an das Team.");
    throw new HttpError(409, uiText("Gesperrte Angabe"), { ok: false, errors: Object.fromEntries(conflicts.map((f) => [f.id, [{ code: locked.has(f.id) ? "payment_locked" : "self_edit_locked", message: msg(f) }]])) });
  }
  for (const f of fields) {
    if (selfEditMode(f, locked) === "edit") continue;
    if (before[f.id] === undefined) delete answers[f.id];
    else answers[f.id] = before[f.id];
    if (beforeOther[f.id] === undefined) delete other[f.id];
    else other[f.id] = beforeOther[f.id]!;
  }
  const res = checkSubmission(def, { ...input, answers, other });
  if (!res.ok) throw new HttpError(422, uiText("Bitte prüfe deine Angaben."), { ok: false, errors: res.errors });
  const changes: Record<string, unknown> = {};
  for (const f of fields) {
    if (selfEditMode(f, locked) !== "edit") continue;
    const next = res.data.answers[f.id];
    if (!same(before[f.id], next)) changes[f.id] = next ?? null;
  }
  return changes;
}
