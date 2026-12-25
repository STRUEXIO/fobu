import { uiText, uiRegion } from "./uiLanguage";
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import {
  collectsPartials,
  type FileRef,
  type FormDefinition,
  FormDefinition as FormDefinitionSchema,
  type FormDefinitionInput,
  isField,
} from "@fobu/schema";
import { answerPartValues, answerParts, capacityClaims, mandateReference, columnField, formatAnswer, versionedColumns, hasLintErrors, indexForm, lintForm, validateSubmission } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId, newSlug } from "./ids";
import { enqueueForSubmission } from "./jobs";
import { startApproval } from "./approvals";
import { createPayment } from "./payments";
import { checkLookups } from "./lookups";
import { newCheckinCode } from "./checkin";
import { checkInvite } from "./invites";
import { confirmedUsage, fieldAllowsWaitlist } from "./registrations";

export class HttpError extends Error {
  constructor(
    public readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 413 | 415 | 422 | 429 | 502 | 503,
    message: string,
    public readonly body?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/* ------------------------------------------------------------------ */
/* Formulare                                                           */
/* ------------------------------------------------------------------ */

export function starterDefinition(title: string): FormDefinition {
  return FormDefinitionSchema.parse({
    schemaVersion: 1,
    title,
    settings: { language: uiRegion().slice(0, 2) },
    pages: [
      {
        id: newId(10),
        blocks: [
          { id: newId(10), type: "short_text", key: "name", label: uiText("Wie heißt du?"), required: true },
          { id: newId(10), type: "email", key: "email", label: uiText("Deine E-Mail-Adresse"), required: true },
        ],
      },
    ],
    endings: [{ id: newId(10), title: uiText("Danke, {{field:name}}!") }],
  } satisfies FormDefinitionInput);
}

export function parseDefinition(input: unknown): FormDefinition {
  const parsed = FormDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    throw new HttpError(422, uiText("Ungültige Formulardefinition"), {
      issues: parsed.error.issues.slice(0, 50).map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  return parsed.data;
}

/**
 * Gespeicherte Definitionen stammen evtl. aus einer älteren Schema-Fassung (neue Felder fehlen).
 * Beim Laden mit Defaults auffüllen – ältere veröffentlichte Formulare funktionieren so nach jedem Update weiter.
 */
export function normalizeStored(raw: unknown): FormDefinition {
  const parsed = FormDefinitionSchema.safeParse(raw);
  return parsed.success ? parsed.data : (raw as FormDefinition);
}

export async function createForm(db: Db, workspaceId: string, opts: { title: string; definition?: unknown; slug?: string; folderId?: string | null; createdBy?: string | null }) {
  const def = opts.definition ? parseDefinition(opts.definition) : starterDefinition(opts.title);
  // Mit mitgelieferter Definition gilt deren Titel; sonst der übergebene.
  const title = opts.definition ? def.title : opts.title;
  const row = { id: newId(), workspaceId, slug: opts.slug ?? newSlug(), title, draft: { ...def, title }, status: "draft", folderId: opts.folderId ?? null, createdBy: opts.createdBy ?? null };
  await db.insert(schema.forms).values(row);
  return row;
}

export async function getFormForWorkspace(db: Db, workspaceId: string, formId: string) {
  const [form] = await db
    .select()
    .from(schema.forms)
    .where(and(eq(schema.forms.id, formId), eq(schema.forms.workspaceId, workspaceId)))
    .limit(1);
  if (!form) throw new HttpError(404, uiText("Formular nicht gefunden"));
  return form;
}

/** Schlüssel für „Eine Antwort pro …“ (in SQL, damit Prüfung, Speicherung und Nachtrag gleich normalisieren). */
export const dedupeKeySql = (fieldId: string, value: string) => sql`${fieldId} || ':' || lower(trim(${value}::text))`;

/**
 * Duplikatschlüssel aller Antworten an das (neue) Duplikatfeld anpassen – nach dem Veröffentlichen,
 * unter der Formular-Sperre. Ohne Duplikatfeld werden die Schlüssel entfernt.
 */
async function syncDedupeKeys(tx: Db, formId: string, fieldId: string | undefined) {
  if (!fieldId) {
    await tx.execute(sql`update ${schema.submissions} set dedupe_key = null where form_id = ${formId} and dedupe_key is not null`);
    return;
  }
  await tx.execute(sql`
    update ${schema.submissions} set dedupe_key = case when jsonb_typeof(answers -> ${fieldId}) = 'string' and trim(answers ->> ${fieldId}) <> '' then ${fieldId} || ':' || lower(trim(answers ->> ${fieldId})) end
    where form_id = ${formId} and dedupe_key is distinct from (case when jsonb_typeof(answers -> ${fieldId}) = 'string' and trim(answers ->> ${fieldId}) <> '' then ${fieldId} || ':' || lower(trim(answers ->> ${fieldId})) end)`);
}

export async function publishForm(db: Db, form: typeof schema.forms.$inferSelect, userId: string) {
  const def = parseDefinition(form.draft);
  const lint = lintForm(def);
  if (hasLintErrors(lint)) throw new HttpError(422, uiText("Das Formular enthält Fehler und kann nicht veröffentlicht werden."), { lint });
  return db.transaction(async (tx) => {
    const [last] = await tx
      .select({ version: schema.formVersions.version })
      .from(schema.formVersions)
      .where(eq(schema.formVersions.formId, form.id))
      .orderBy(desc(schema.formVersions.version))
      .limit(1);
    const version = { id: newId(), formId: form.id, version: (last?.version ?? 0) + 1, definition: def, publishedBy: userId };
    await tx.insert(schema.formVersions).values(version);
    await tx
      .update(schema.forms)
      .set({ publishedVersionId: version.id, status: "live", title: def.title, updatedAt: new Date() })
      .where(eq(schema.forms.id, form.id));
    // Duplikatfeld geändert? Schlüssel nachziehen (unter der Sperre, damit gleichzeitige Antworten passen).
    const [prev] = form.publishedVersionId ? await tx.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, form.publishedVersionId)) : [];
    const before = prev ? normalizeStored(prev.definition).settings.uniqueFieldId : undefined;
    if (before !== def.settings.uniqueFieldId) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${form.id}))`);
      await syncDedupeKeys(tx as Db, form.id, def.settings.uniqueFieldId);
    }
    return { versionId: version.id, version: version.version, lint };
  });
}

/* ------------------------------------------------------------------ */
/* Öffentlicher Zugriff                                                */
/* ------------------------------------------------------------------ */

export async function loadPublished(db: Db, slug: string) {
  const [row] = await db
    .select({ form: schema.forms, version: schema.formVersions })
    .from(schema.forms)
    .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.forms.publishedVersionId))
    .where(eq(schema.forms.slug, slug))
    .limit(1);
  if (!row || row.form.status === "draft") throw new HttpError(404, uiText("Formular nicht gefunden"));
  return { form: row.form, version: row.version, def: normalizeStored(row.version.definition) };
}

/** Interne Fassung für Testantworten aus der Vorschau – nie öffentlich erreichbar, in keiner Versionsliste. */
export const TEST_VERSION = 0;

export async function loadVersion(db: Db, versionId: string, opts: { allowTest?: boolean } = {}) {
  const [row] = await db
    .select({ form: schema.forms, version: schema.formVersions })
    .from(schema.formVersions)
    .innerJoin(schema.forms, eq(schema.forms.id, schema.formVersions.formId))
    .where(eq(schema.formVersions.id, versionId))
    .limit(1);
  if (!row || (row.version.version === TEST_VERSION && !opts.allowTest)) throw new HttpError(404, uiText("Formular nicht gefunden"));
  return { form: row.form, version: row.version, def: normalizeStored(row.version.definition) };
}

/** Alle veröffentlichten Definitionen eines Formulars (Versions-ID → Definition). */
export async function versionDefinitions(db: Db, formId: string): Promise<Map<string, FormDefinition>> {
  const rows = await db.select({ id: schema.formVersions.id, definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.formId, formId));
  return new Map(rows.map((r) => [r.id, normalizeStored(r.definition)]));
}

export async function remainingSeats(db: Db, formId: string, def: FormDefinition): Promise<Record<string, number>> {
  const usage = await confirmedUsage(db, formId, def);
  return Object.fromEntries([...usage].map(([k, v]) => [k, Math.max(0, v.capacity - v.used)]));
}

export function formClosedReason(form: { status: string }, def: FormDefinition, total: number, now = new Date()): string | null {
  if (form.status === "closed") return "closed";
  if (def.settings.opensAt && now < new Date(def.settings.opensAt)) return "not_open";
  if (def.settings.closesAt && now >= new Date(def.settings.closesAt)) return "closed";
  if (def.settings.maxSubmissions !== undefined && total >= def.settings.maxSubmissions) return "full";
  return null;
}

/** Bedingung „echte Antwort“ – Testantworten aus der Vorschau zählen nirgends mit. */
export const realSubmission = () => eq(schema.submissions.isTest, false);

/**
 * Alle echten Antworten eines Formulars in zeitlicher Reihenfolge, blockweise (Keyset über Zeit + ID) –
 * für Exporte und Auswertungen, die sonst alles auf einmal in den Speicher laden würden.
 */
export async function* submissionBatches(db: Db, formId: string, size = 1000) {
  // Cursor als Text: Postgres speichert Mikrosekunden, ein JS-Date nur Millisekunden – sonst kämen Zeilen doppelt.
  let after: { at: string; id: string } | null = null;
  for (;;) {
    const rows: Array<{ row: typeof schema.submissions.$inferSelect; cursor: string }> = await db
      .select({ row: schema.submissions, cursor: sql<string>`${schema.submissions.createdAt}::text` })
      .from(schema.submissions)
      .where(
        and(
          eq(schema.submissions.formId, formId),
          realSubmission(),
          after ? sql`(${schema.submissions.createdAt}, ${schema.submissions.id}) > (${after.at}::timestamptz, ${after.id})` : undefined,
        ),
      )
      .orderBy(asc(schema.submissions.createdAt), asc(schema.submissions.id))
      .limit(size);
    if (!rows.length) return;
    yield rows.map((r) => r.row);
    if (rows.length < size) return;
    const last: { row: { id: string }; cursor: string } = rows[rows.length - 1]!;
    after = { at: last.cursor, id: last.row.id };
  }
}

/** Anzahl Antworten; für das Antwortlimit ohne stornierte. */
export async function countSubmissions(db: Db, formId: string, opts: { excludeCancelled?: boolean } = {}) {
  const [r] = await db
    .select({ n: count() })
    .from(schema.submissions)
    .where(and(eq(schema.submissions.formId, formId), realSubmission(), opts.excludeCancelled ? sql`${schema.submissions.status} <> 'cancelled'` : undefined));
  return Number(r?.n ?? 0);
}

function referencedFiles(def: FormDefinition, answers: Record<string, unknown>): Array<{ fieldId: string; ref: FileRef }> {
  const out: Array<{ fieldId: string; ref: FileRef }> = [];
  for (const field of indexForm(def).fields) {
    if (field.type !== "file_upload" && field.type !== "signature") continue;
    const v = answers[field.id];
    if (Array.isArray(v)) for (const ref of v as FileRef[]) out.push({ fieldId: field.id, ref });
  }
  return out;
}

export interface SubmitMeta {
  userAgent?: string;
  language?: string;
  /** Vom Formular gemeldete Sprache (SubmissionInput.language). */
  formLanguage?: string;
  /** Token aus dem persönlichen Einladungslink (?i=…). */
  inviteToken?: unknown;
  durationMs?: number | undefined;
  sessionId?: string;
  /** Vom Renderer je Absendevorgang erzeugt; Wiederholungen mit demselben Schlüssel sind wirkungslos. */
  idempotencyKey?: unknown;
  /** Testantwort aus der Editor-Vorschau (nur gegen die interne Testfassung). */
  test?: boolean;
  /** Herkunft, z. B. „mail“ = Antwortknopf der Einladungsmail („sofort werten“). */
  via?: "mail";
  /** Zusätzliche Prüfung vor dem Speichern (z. B. bestätigte E-Mail-Adressen); entfällt bei Testantworten. */
  extraCheck?: (formId: string, def: FormDefinition, answers: Record<string, unknown>) => Record<string, Array<{ code: string; message: string }>>;
}

/** Interne Testfassung des aktuellen Entwurfs anlegen bzw. aktualisieren. */
export async function testVersion(db: Db, form: { id: string; draft: unknown }): Promise<string> {
  const def = parseDefinition(form.draft);
  const [existing] = await db
    .select({ id: schema.formVersions.id })
    .from(schema.formVersions)
    .where(and(eq(schema.formVersions.formId, form.id), eq(schema.formVersions.version, TEST_VERSION)))
    .limit(1);
  if (existing) {
    await db.update(schema.formVersions).set({ definition: def }).where(eq(schema.formVersions.id, existing.id));
    return existing.id;
  }
  const id = newId();
  await db.insert(schema.formVersions).values({ id, formId: form.id, version: TEST_VERSION, definition: def });
  return id;
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,80}$/;

/**
 * Betriebsregeln (offen/geschlossen, Limit, Duplikatschutz, Kontingente, Einladungspflicht) gelten immer
 * aus der aktuell veröffentlichten Version – auch wenn jemand ein älteres, noch offenes Formular abschickt.
 * Die Antworten selbst werden gegen die Version geprüft, die ausgefüllt wurde.
 */
export async function rulesDefinition(db: Db, form: { publishedVersionId: string | null }, versionId: string, def: FormDefinition): Promise<FormDefinition> {
  if (!form.publishedVersionId || form.publishedVersionId === versionId) return def;
  const [current] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, form.publishedVersionId)).limit(1);
  return current ? normalizeStored(current.definition) : def;
}

/** Zeitfenster buchen: Vergangene Zeitfenster lassen sich nicht mehr wählen (Zeiten sind lokale Berliner Zeit). */
export function pastSlots(def: FormDefinition, answers: Record<string, unknown>, now = new Date()) {
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(now).replace(" ", "T");
  const errors: Record<string, Array<{ code: string; message: string }>> = {};
  for (const f of indexForm(def).fields) {
    if (f.type !== "single_choice" || f.layout !== "slots") continue;
    const c = f.choices.find((x) => x.id === answers[f.id]);
    if (c?.startsAt && c.startsAt < local) errors[f.id] = [{ code: "slot_past", message: uiText("Dieses Zeitfenster hat schon begonnen. Bitte wähle ein anderes.") }];
  }
  return errors;
}

/**
 * Speichert eine Einreichung. Alles in einer Transaktion mit Formular-Sperre, damit
 * Kontingente und Antwortlimits auch bei gleichzeitigen Anmeldungen halten.
 */
export async function submit(db: Db, versionId: string, raw: unknown, meta: SubmitMeta) {
  const test = meta.test === true;
  const { form, version, def } = await loadVersion(db, versionId, { allowTest: test });
  if (test ? version.version !== TEST_VERSION : form.publishedVersionId === null || form.status === "draft") throw new HttpError(404, uiText("Formular nicht gefunden"));

  const result = validateSubmission(def, raw);
  if (!result.ok) throw new HttpError(422, uiText("Bitte prüfe deine Angaben."), { ok: false, errors: result.errors, formErrors: result.formErrors });
  const data = result.data;
  // Auswahl aus Datenquellen: Werte serverseitig gegen die Quelle prüfen.
  const lookupErrors = await checkLookups(db, form.workspaceId, def, data.answers);
  if (Object.keys(lookupErrors).length) throw new HttpError(422, uiText("Bitte prüfe deine Angaben."), { ok: false, errors: lookupErrors, formErrors: [] });
  const extraErrors = { ...pastSlots(def, data.answers), ...(!test && meta.extraCheck ? meta.extraCheck(form.id, def, data.answers) : {}) };
  if (Object.keys(extraErrors).length) throw new HttpError(422, uiText("Bitte prüfe deine Angaben."), { ok: false, errors: extraErrors, formErrors: [] });

  const rules = await rulesDefinition(db, form, version.id, def);
  const idempotencyKey = typeof meta.idempotencyKey === "string" && IDEMPOTENCY_KEY.test(meta.idempotencyKey) ? meta.idempotencyKey : null;

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${form.id}))`);

    // Wiederholter Absendeversuch (z. B. Antwort ging im Netz verloren): dasselbe Ergebnis, keine zweite Antwort.
    if (idempotencyKey) {
      const [prev] = await tx
        .select({ id: schema.submissions.id, endingId: schema.submissions.endingId, status: schema.submissions.status })
        .from(schema.submissions)
        .where(and(eq(schema.submissions.formId, form.id), eq(schema.submissions.idempotencyKey, idempotencyKey)))
        .limit(1);
      if (prev) {
        return { ok: true as const, submissionId: prev.id, endingId: prev.endingId, waitlisted: prev.status === "waitlist", replayed: true, ...(data.redirectUrl ? { redirectUrl: data.redirectUrl } : {}) };
      }
    }

    // Testantworten: nur die Prüfung der Angaben – Zeitraum, Limit, Einladung, Duplikate und Plätze gelten nicht.
    // Zählen nur bei Antwortlimit – sonst wäre jede Antwort ein Durchlauf über alle bisherigen (unter der Formular-Sperre).
    const total = !test && rules.settings.maxSubmissions !== undefined ? await countSubmissions(tx as Db, form.id, { excludeCancelled: true }) : 0;
    const reason = test ? null : formClosedReason(form, rules, total);
    if (reason) throw new HttpError(410, uiText("Dieses Formular nimmt keine Antworten mehr an."), { ok: false, message: reason });
    const invite = test ? null : await checkInvite(tx as Db, form, meta.inviteToken, rules.settings.limitOnePer === "token");

    // Duplikatschutz pro Feldwert (z. B. eine Anmeldung je E-Mail-Adresse) – unter der Formular-Sperre.
    const uniqueId = test ? undefined : rules.settings.uniqueFieldId;
    const uniqueValue = uniqueId ? data.answers[uniqueId] : undefined;
    if (uniqueId && typeof uniqueValue === "string" && uniqueValue.trim()) {
      // Über den Duplikatschlüssel (Index) statt über alle Antworten.
      const res = await tx.execute(
        sql`select 1 from ${schema.submissions} where ${schema.submissions.formId} = ${form.id} and ${schema.submissions.dedupeKey} = ${dedupeKeySql(uniqueId, uniqueValue)} and not ${schema.submissions.isTest} and ${schema.submissions.status} <> 'cancelled' limit 1`,
      );
      const rows = Array.isArray(res) ? res : (res as { rows: unknown[] }).rows;
      if (rows.length) {
        throw new HttpError(409, uiText("Doppelte Antwort"), {
          ok: false,
          errors: { [uniqueId]: [{ code: "duplicate", message: uiText("Mit dieser Angabe gibt es schon eine Antwort. Wenn du etwas ändern möchtest, melde dich bei uns.") }] },
        });
      }
    }

    // Kontingente aus der aktuellen Version (Feld-/Options-IDs bleiben über Versionen stabil).
    const claims = test ? [] : capacityClaims(rules, data.answers);
    let status: "confirmed" | "waitlist" = "confirmed";
    if (claims.length) {
      const usage = await confirmedUsage(tx as Db, form.id, rules);
      const full = claims.filter((c) => {
        const u = usage.get(`${c.fieldId}:${c.choiceId}`);
        return u && u.used >= u.capacity;
      });
      // Ausgebucht, aber Warteliste erlaubt → Anmeldung auf die Warteliste statt Ablehnung.
      if (full.length && full.every((c) => fieldAllowsWaitlist(rules, c.fieldId))) status = "waitlist";
      else if (full.length) {
        const errors = Object.fromEntries(full.map((c) => [c.fieldId, [{ code: "capacity_reached", message: uiText("Diese Option ist leider gerade ausgebucht. Bitte wähle eine andere.") }]]));
        throw new HttpError(409, uiText("Kontingent erschöpft"), { ok: false, errors });
      }
    }

    const fileRefs = referencedFiles(def, data.answers);
    if (fileRefs.length) {
      const rows = await tx
        .select({ id: schema.files.id, fieldId: schema.files.fieldId })
        .from(schema.files)
        .where(and(eq(schema.files.formId, form.id), isNull(schema.files.submissionId), inArray(schema.files.id, fileRefs.map((f) => f.ref.fileId))));
      const known = new Map(rows.map((r) => [r.id, r.fieldId]));
      const bad = fileRefs.filter((f) => known.get(f.ref.fileId) !== f.fieldId);
      if (bad.length) {
        const errors = Object.fromEntries(bad.map((f) => [f.fieldId, [{ code: "invalid_file", message: uiText("Bitte lade die Datei erneut hoch.") }]]));
        throw new HttpError(422, uiText("Unbekannte Datei"), { ok: false, errors });
      }
    }

    const id = newId();
    // SEPA-Mandate: Referenz und Datum vergibt der Server.
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
    for (const f of indexForm(def).fields) {
      const v = data.answers[f.id];
      if (f.type === "sepa" && v && typeof v === "object") data.answers[f.id] = { ...(v as object), reference: mandateReference(id), date: today };
    }
    await tx.insert(schema.submissions).values({
      id,
      formId: form.id,
      versionId: version.id,
      answers: data.answers,
      other: data.other,
      hidden: data.hidden,
      variables: data.variables,
      endingId: data.endingId,
      status,
      ...(meta.durationMs !== undefined ? { durationMs: meta.durationMs } : {}),
      checkinCode: newCheckinCode(),
      ...(idempotencyKey ? { idempotencyKey } : {}),
      ...(test ? { isTest: true } : {}),
      ...(uniqueId && typeof uniqueValue === "string" && uniqueValue.trim() ? { dedupeKey: dedupeKeySql(uniqueId, uniqueValue) } : {}),
      meta: {
        // Gewählte Formularsprache (für E-Mails in derselben Sprache) – keine Personendaten, daher auch bei „anonym“.
        lang: meta.formLanguage && [def.settings.language, ...def.settings.languages].includes(meta.formLanguage) ? meta.formLanguage : def.settings.language,
        ...(meta.via ? { via: meta.via } : {}),
        ...(def.settings.anonymous ? {} : { userAgent: meta.userAgent?.slice(0, 300), language: meta.language?.slice(0, 50) }),
      },
    });
    if (fileRefs.length) {
      await tx.update(schema.files).set({ submissionId: id }).where(inArray(schema.files.id, fileRefs.map((f) => f.ref.fileId)));
    }
    if (invite) await tx.update(schema.invitees).set({ completedAt: new Date(), submissionId: id }).where(eq(schema.invitees.id, invite.id));
    // E-Mails & Webhooks als Jobs in derselben Transaktion – gehen nie verloren, laufen nie doppelt an.
    await enqueueForSubmission(tx as Db, { formId: form.id, submissionId: id, automations: form.automations, def, answers: data.answers, hidden: data.hidden, variables: data.variables, test });
    // Freigabeprozess (nur echte Antworten).
    if (!test) await startApproval(tx as Db, form, id);
    // Zahlung: Betrag aus der gespeicherten Antwort und der Fassung (nicht aus dem Browser).
    if (!test) await createPayment(tx as Db, { formId: form.id, submissionId: id, def, answers: data.answers, hidden: data.hidden });
    if (meta.sessionId) await tx.delete(schema.partials).where(and(eq(schema.partials.id, meta.sessionId), eq(schema.partials.formId, form.id)));
    return { ok: true as const, submissionId: id, endingId: data.endingId, waitlisted: status === "waitlist", ...(data.redirectUrl ? { redirectUrl: data.redirectUrl } : {}) };
  });
}

export async function savePartial(db: Db, versionId: string, body: { sessionId?: unknown; pageId?: unknown; answers?: unknown }) {
  const { form, def } = await loadVersion(db, versionId);
  if (!collectsPartials(def.settings)) return;
  if (form.status !== "live") return;
  const sessionId = typeof body.sessionId === "string" && /^[a-z0-9]{6,40}$/i.test(body.sessionId) ? body.sessionId : null;
  const pageId = typeof body.pageId === "string" ? body.pageId : null;
  if (!sessionId || !pageId || !indexForm(def).pageById.has(pageId)) throw new HttpError(400, uiText("Ungültige Teilantwort"));
  // Nur Antworten auf bekannte Felder, ohne Dateien.
  const idx = indexForm(def);
  const answers: Record<string, unknown> = {};
  if (body.answers && typeof body.answers === "object") {
    for (const [k, v] of Object.entries(body.answers as Record<string, unknown>)) {
      const f = idx.fieldById.get(k);
      if (f && f.type !== "file_upload" && f.type !== "signature" && JSON.stringify(v).length < 20_000) answers[k] = v;
    }
  }
  await db
    .insert(schema.partials)
    .values({ id: sessionId, formId: form.id, versionId, pageId, answers })
    .onConflictDoUpdate({ target: schema.partials.id, set: { pageId, answers, updatedAt: new Date() } });
}

/* ------------------------------------------------------------------ */
/* Uploads                                                             */
/* ------------------------------------------------------------------ */

const SIGNATURE_MAX = 2 * 1024 * 1024;
const BLOCKED_EXT = /\.(exe|bat|cmd|com|scr|msi|js|vbs|ps1|sh|jar|html?|svg|xhtml)$/i;

export function checkUpload(def: FormDefinition, fieldId: string, file: { name: string; size: number; type: string }) {
  const field = indexForm(def).fieldById.get(fieldId);
  if (!field || (field.type !== "file_upload" && field.type !== "signature")) throw new HttpError(400, uiText("Für dieses Feld sind keine Dateien vorgesehen."));
  const limit = field.type === "file_upload" ? field.maxSizeMb * 1024 * 1024 : SIGNATURE_MAX;
  if (file.size > limit) throw new HttpError(413, uiText("Datei zu groß"));
  if (file.size === 0) throw new HttpError(400, uiText("Leere Datei"));
  // Aktive Inhalte nie annehmen, auch wenn das Feld alles erlaubt.
  if (BLOCKED_EXT.test(file.name)) throw new HttpError(415, uiText("Dieser Dateityp ist nicht erlaubt."));
  if (field.type === "signature" && file.type !== "image/png") throw new HttpError(415, uiText("Unterschrift muss PNG sein."));
  if (field.type === "file_upload" && field.accept.length) {
    const name = file.name.toLowerCase();
    const mime = file.type.toLowerCase();
    const ok = field.accept.some((a) => {
      const x = a.toLowerCase().trim();
      return x.startsWith(".") ? name.endsWith(x) : x.endsWith("/*") ? mime.startsWith(x.slice(0, -1)) : mime === x;
    });
    if (!ok) throw new HttpError(415, uiText("Dieser Dateityp ist nicht erlaubt."));
  }
  return field;
}

/* ------------------------------------------------------------------ */
/* Auswertung                                                          */
/* ------------------------------------------------------------------ */

/** Alle Felder über alle Versionen (neueste zuerst), damit alte Antworten im Export bleiben. */
export async function exportColumns(db: Db, formId: string) {
  const versions = await db
    .select({ id: schema.formVersions.id, version: schema.formVersions.version, definition: schema.formVersions.definition })
    .from(schema.formVersions)
    .where(and(eq(schema.formVersions.formId, formId), gt(schema.formVersions.version, TEST_VERSION)))
    .orderBy(desc(schema.formVersions.version));
  const defs = versions.map((v) => ({ id: v.id, version: v.version, definition: normalizeStored(v.definition) }));
  // Gemeinsames Spaltenmodell (wie die Antworttabelle): jede Antwort mit ihrer eigenen Fassung formatiert.
  const columns = versionedColumns(defs);
  const hidden = new Set<string>();
  const vars = new Set<string>();
  for (const v of defs) {
    v.definition.hiddenFields.forEach((h) => hidden.add(h.name));
    v.definition.variables.forEach((x) => vars.add(x.name));
    if (v.definition.scoring.enabled) vars.add(v.definition.scoring.variable);
  }
  return { columns, fields: columns.map((c) => c.field), hidden: [...hidden], vars: [...vars] };
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  // Formel-Injection in Excel verhindern.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** CSV für Excel (Semikolon, UTF-8 mit BOM) – blockweise erzeugt, damit große Exporte wenig Speicher brauchen. */
export async function* exportCsv(db: Db, formId: string): AsyncGenerator<string> {
  const cols = await exportColumns(db, formId);
  const STATUS: Record<string, string> = { confirmed: uiText("bestätigt"), waitlist: uiText("Warteliste"), cancelled: uiText("storniert") };
  const clean = (l: string) => l.replace(/\{\{[^}]*\}\}/g, "…");
  // Zusammengesetzte Antworten (Adresse, Zeitraum …) in eigenen Spalten – gut zum Weiterverarbeiten.
  const parts = cols.fields.map((f) => answerParts(f));
  const header = ["ID", uiText("Eingereicht am"), uiText("Status"), uiText("Schlagwörter"), ...cols.fields.flatMap((f, i) => (parts[i] ? parts[i]!.map((p) => `${clean(f.label)}: ${p.label}`) : [clean(f.label)])), ...cols.hidden.map((h) => `URL: ${h}`), ...cols.vars.map((v) => uiText("Variable: {0}", v))];
  const fmt = new Intl.DateTimeFormat(uiRegion(), { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" });
  yield "\uFEFF" + header.map(csvCell).join(";") + "\r\n";
  for await (const batch of submissionBatches(db, formId)) {
    const lines: string[] = [];
    for (const r of batch) {
      const answers = r.answers as Record<string, unknown>;
      const other = r.other as Record<string, string>;
      const hidden = r.hidden as Record<string, string>;
      const vars = r.variables as Record<string, unknown>;
      lines.push(
        [
          r.id,
          fmt.format(r.createdAt),
          STATUS[r.status] ?? r.status,
          ((r.tags as string[] | null) ?? []).join(", "),
          ...cols.columns.flatMap((col, i) => {
            const f = columnField(col, r.versionId);
            if (!parts[i]) return [formatAnswer(f, answers[col.id], other[col.id])];
            const pv = answerPartValues(f, answers[col.id]);
            return parts[i]!.map((p) => {
              const x = pv[p.key];
              return typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x.split("-").reverse().join(".") : (x ?? "");
            });
          }),
          ...cols.hidden.map((h) => hidden[h] ?? ""),
          ...cols.vars.map((v) => vars[v] ?? ""),
        ]
          .map(csvCell)
          .join(";"),
      );
    }
    yield lines.join("\r\n") + "\r\n";
  }
}

export async function formStats(db: Db, formId: string) {
  const completed = await countSubmissions(db, formId);
  const [daily] = await db
    .select({ views: sql<number>`coalesce(sum(${schema.formDaily.views}), 0)::int`, starts: sql<number>`coalesce(sum(${schema.formDaily.starts}), 0)::int` })
    .from(schema.formDaily)
    .where(eq(schema.formDaily.formId, formId));
  const durRes = await db.execute(
    sql`select percentile_cont(0.5) within group (order by duration_ms)::int as median, count(duration_ms)::int as n from ${schema.submissions} where form_id = ${formId} and not is_test and duration_ms is not null`,
  );
  const dur = ((Array.isArray(durRes) ? durRes : (durRes as { rows: unknown[] }).rows) as Array<{ median: number | null; n: number }>)[0];
  const byPage = await db
    .select({ pageId: schema.partials.pageId, n: count() })
    .from(schema.partials)
    .where(eq(schema.partials.formId, formId))
    .groupBy(schema.partials.pageId);
  const abandoned = byPage.reduce((s, r) => s + Number(r.n), 0);
  return {
    completed,
    abandoned,
    started: completed + abandoned,
    abandonedAtPage: Object.fromEntries(byPage.map((r) => [r.pageId, Number(r.n)])),
    /** Seit Einführung der Zählung; ältere Antworten fehlen hier. */
    views: Number(daily?.views ?? 0),
    starts: Number(daily?.starts ?? 0),
    medianDurationMs: dur?.median ?? null,
  };
}

/** Teilantworten (nie abgeschickte Zwischenstände) werden spätestens nach dieser Zeit gelöscht. */
export const PARTIAL_MAX_DAYS = 30;

/**
 * DSGVO: Einreichungen und Teilantworten nach Ablauf der Aufbewahrungsfrist löschen.
 * Maßgeblich ist die veröffentlichte Version – eine Frist im unveröffentlichten Entwurf gilt erst nach dem Veröffentlichen.
 */
export async function applyRetention(db: Db, onDeleteFile: (key: string) => Promise<void>) {
  const live = await db
    .select({ id: schema.forms.id, definition: schema.formVersions.definition })
    .from(schema.forms)
    .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.forms.publishedVersionId));
  let deleted = 0;
  let partials = 0;
  for (const f of live) {
    const days = (f.definition as FormDefinition).settings?.retentionDays;
    if (!days) continue;
    const cutoff = new Date(Date.now() - days * 864e5);
    if (days < PARTIAL_MAX_DAYS) {
      const gone = await db.delete(schema.partials).where(and(eq(schema.partials.formId, f.id), lt(schema.partials.updatedAt, cutoff))).returning({ id: schema.partials.id });
      partials += gone.length;
    }
    const old = await db
      .select({ id: schema.submissions.id })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.formId, f.id), lt(schema.submissions.createdAt, cutoff)));
    if (!old.length) continue;
    const ids = old.map((o) => o.id);
    const fileRows = await db.select({ key: schema.files.storageKey }).from(schema.files).where(inArray(schema.files.submissionId, ids));
    for (const fr of fileRows) await onDeleteFile(fr.key);
    await db.delete(schema.submissions).where(inArray(schema.submissions.id, ids));
    deleted += ids.length;
  }
  // Abgelaufene Fortsetzungslinks samt Zwischenstand löschen.
  partials += (await db.delete(schema.resumes).where(lt(schema.resumes.expiresAt, new Date())).returning({ id: schema.resumes.id })).length;
  // Testantworten aus der Vorschau nach 30 Tagen entfernen.
  const oldTests = await db.select({ id: schema.submissions.id }).from(schema.submissions).where(and(eq(schema.submissions.isTest, true), lt(schema.submissions.createdAt, new Date(Date.now() - PARTIAL_MAX_DAYS * 864e5))));
  if (oldTests.length) {
    const ids = oldTests.map((o) => o.id);
    const fileRows = await db.select({ key: schema.files.storageKey }).from(schema.files).where(inArray(schema.files.submissionId, ids));
    for (const fr of fileRows) await onDeleteFile(fr.key);
    await db.delete(schema.submissions).where(inArray(schema.submissions.id, ids));
  }
  // Abgebrochene Zwischenstände nie unbegrenzt aufbewahren.
  const stalePartials = await db.delete(schema.partials).where(lt(schema.partials.updatedAt, new Date(Date.now() - PARTIAL_MAX_DAYS * 864e5))).returning({ id: schema.partials.id });
  partials += stalePartials.length;
  // Nie abgeschickte Uploads nach 2 Tagen entfernen – außer sie stecken in einem gültigen Fortsetzungslink
  // (der läuft bis zu 30 Tage; abgelaufene Links sind oben schon gelöscht).
  const stale = await db
    .select({ id: schema.files.id, key: schema.files.storageKey })
    .from(schema.files)
    .where(
      and(
        isNull(schema.files.submissionId),
        lt(schema.files.createdAt, new Date(Date.now() - 2 * 864e5)),
        sql`not exists (select 1 from ${schema.resumes} r where r.form_id = ${schema.files.formId} and jsonb_path_exists(r.answers, 'strict $.** ? (@.fileId == $id)', jsonb_build_object('id', ${schema.files.id})))`,
      ),
    );
  for (const s of stale) await onDeleteFile(s.key);
  if (stale.length) await db.delete(schema.files).where(inArray(schema.files.id, stale.map((s) => s.id)));
  return { deleted, partials, staleFiles: stale.length };
}
