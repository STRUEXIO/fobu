import { uiText } from "./uiLanguage";
import { and, eq, sql } from "drizzle-orm";
import type { FormDefinition } from "@fobu/schema";
import { indexForm, validateSubmission } from "@fobu/engine";
import type { Config } from "./config";
import { type Db, schema } from "./db/client";
import { unverifiedEmails } from "./emailverify";
import { newId } from "./ids";
import { EDITABLE_TYPES, editSubmission } from "./inbox";
import { checkLookups } from "./lookups";
import { dedupeKeySql, HttpError, loadVersion, normalizeStored } from "./services";

/*
 * Datensatz aktualisieren („Vorhandene Antwort aktualisieren“): Wer mit derselben, per Code bestätigten
 * E-Mail-Adresse erneut absendet, ändert die bestehende Antwort – mit Prüfung wie beim Ausfüllen,
 * Änderungsverlauf, Zahlungsanpassung, Nachtrag in Tabellen/CRM und Bestätigungsmail.
 * Ohne bestätigte Adresse gibt es keinen Zugriff auf vorhandene Angaben.
 */

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Diese Angaben werden beim Vorbelegen nicht ausgeliefert (Unterschrift, Bankverbindung) und beim Aktualisieren nicht geändert. */
const KEEP_TYPES = new Set(["signature", "sepa", "consent", "poll"]);

async function existingFor(db: Db, formId: string, def: FormDefinition, config: Config, email: unknown, proof: unknown) {
  if (!def.settings.updateExisting || !def.settings.uniqueFieldId) return null;
  const uniqueId = def.settings.uniqueFieldId;
  const field = indexForm(def).fieldById.get(uniqueId);
  if (!field || field.type !== "email" || !field.verify) return null;
  if (typeof email !== "string" || !email.trim()) return null;
  // Nur mit gültigem Nachweis über den Code (gleiches Formular, gleiches Feld, gleiche Adresse).
  if (Object.keys(unverifiedEmails(config.SESSION_SECRET, formId, def, { [uniqueId]: email }, { [uniqueId]: proof })).length) return null;
  const [row] = await db
    .select({ sub: schema.submissions, definition: schema.formVersions.definition })
    .from(schema.submissions)
    .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
    .where(and(eq(schema.submissions.formId, formId), sql`${schema.submissions.dedupeKey} = ${dedupeKeySql(uniqueId, email)}`, eq(schema.submissions.isTest, false), sql`${schema.submissions.status} <> 'cancelled'`))
    .limit(1);
  return row ? { sub: row.sub, def: normalizeStored(row.definition) } : null;
}

/** Bisherige Angaben zur bestätigten Adresse (zum Vorbelegen des Formulars). */
export async function existingAnswers(db: Db, config: Config, versionId: string, input: { email?: unknown; proof?: unknown }) {
  const { form, def } = await loadVersion(db, versionId);
  if (form.status !== "live") throw new HttpError(410, uiText("Dieses Formular nimmt keine Antworten mehr an."));
  const hit = await existingFor(db, form.id, def, config, input.email, input.proof);
  if (!hit) return { found: false as const };
  const idx = indexForm(def);
  const answers: Record<string, unknown> = {};
  const other: Record<string, string> = {};
  for (const [id, v] of Object.entries(hit.sub.answers as Record<string, unknown>)) {
    const f = idx.fieldById.get(id);
    if (!f || KEEP_TYPES.has(f.type)) continue;
    answers[id] = v;
    const o = (hit.sub.other as Record<string, string>)[id];
    if (o) other[id] = o;
  }
  return { found: true as const, answers, other, createdAt: hit.sub.createdAt };
}

/**
 * Absenden mit Aktualisieren: gibt `null` zurück, wenn kein passender Datensatz da ist (dann normales Absenden).
 * Sonst werden die neuen Angaben gegen die gespeicherten abgeglichen und über `editSubmission` übernommen.
 */
export async function updateExisting(db: Db, config: Config, versionId: string, body: Record<string, unknown>) {
  const { form, def } = await loadVersion(db, versionId);
  if (!def.settings.updateExisting || form.status !== "live") return null;
  const uniqueId = def.settings.uniqueFieldId;
  const answers0 = (body.answers && typeof body.answers === "object" ? body.answers : {}) as Record<string, unknown>;
  const proofs = (body.verifications && typeof body.verifications === "object" ? body.verifications : {}) as Record<string, unknown>;
  const hit = uniqueId ? await existingFor(db, form.id, def, config, answers0[uniqueId], proofs[uniqueId]) : null;
  if (!hit) return null;

  const result = validateSubmission(def, body);
  if (!result.ok) throw new HttpError(422, uiText("Bitte prüfe deine Angaben."), { ok: false, errors: result.errors, formErrors: result.formErrors });
  const data = result.data;
  const lookupErrors = await checkLookups(db, form.workspaceId, def, data.answers);
  if (Object.keys(lookupErrors).length) throw new HttpError(422, uiText("Bitte prüfe deine Angaben."), { ok: false, errors: lookupErrors, formErrors: [] });

  // Änderungen gegenüber dem gespeicherten Stand – nur Fragen, die es in der Fassung der Antwort gibt.
  const oldIdx = indexForm(hit.def);
  const before = hit.sub.answers as Record<string, unknown>;
  const changes: Record<string, unknown> = {};
  for (const f of oldIdx.fields) {
    if (KEEP_TYPES.has(f.type) || !EDITABLE_TYPES.has(f.type)) continue;
    if (!indexForm(def).fieldById.has(f.id)) continue;
    const next = data.answers[f.id];
    if (!same(before[f.id], next)) changes[f.id] = next ?? null;
  }
  const res = await editSubmission(db, { formId: form.id, submissionId: hit.sub.id, userId: null, changes, source: "self" });
  // Bestätigung mit dem neuen Stand (nur wenn sich etwas geändert hat).
  if (res.changed) await db.insert(schema.jobs).values({ id: newId(), type: "email", payload: { type: "email", kind: "updated", formId: form.id, submissionId: hit.sub.id } });
  return { submissionId: hit.sub.id, endingId: data.endingId, status: hit.sub.status, changed: res.changed, removedFiles: res.removedFiles, formId: form.id };
}
