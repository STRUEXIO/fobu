import { uiText } from "./uiLanguage";
import { and, eq, inArray, sql } from "drizzle-orm";
import { formatAnswer, indexForm } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { cancelSubmission } from "./registrations";
import { normalizeStored } from "./services";

/*
 * Betroffenenrechte (Art. 15/17 DSGVO): Alles zu einer E-Mail-Adresse finden, exportieren, löschen –
 * über alle Formulare des Arbeitsbereichs. Gefunden wird jede Antwort, in der die Adresse als Wert vorkommt
 * (E-Mail-Felder, aber auch Textfelder) – auch in Einträgen wiederholbarer Gruppen –, sowie Einladungen an diese Adresse.
 *
 * Mehrere Personen in einer Antwort: Steht die Adresse in einem Feld der Antwort selbst, gehört die Antwort der Person
 * (Auskunft und Löschung vollständig). Steht sie nur in Gruppeneinträgen (z. B. „Begleitperson“), betrifft sie nur diese
 * Einträge: Die Auskunft enthält nur sie, die Löschung entfernt nur sie – die übrige Antwort gehört jemand anderem.
 */

const norm = (e: string) => e.trim().toLowerCase();

/** Kommt die Adresse irgendwo im JSON vor – auch verschachtelt (Gruppen, Listen)? */
const containsEmail = (col: unknown, email: string) =>
  sql`exists (select 1 from jsonb_path_query(${col}, 'strict $.**') v where jsonb_typeof(v) = 'string' and lower(trim(v #>> '{}')) = ${email})`;

const isEntryList = (v: unknown): v is Array<Record<string, unknown>> =>
  Array.isArray(v) && v.length > 0 && v.every((e) => e !== null && typeof e === "object" && !Array.isArray(e));

function hasEmail(v: unknown, email: string): boolean {
  if (typeof v === "string") return norm(v) === email;
  if (Array.isArray(v)) return v.some((x) => hasEmail(x, email));
  if (v && typeof v === "object") return Object.values(v).some((x) => hasEmail(x, email));
  return false;
}

/**
 * Wo steht die Adresse? `own`: in einem Feld der Antwort selbst. `entries`: nur in Gruppeneinträgen (Feld-ID → Indizes).
 */
export function emailLocations(answers: Record<string, unknown>, email: string): { own: boolean; entries: Record<string, number[]> } {
  let own = false;
  const entries: Record<string, number[]> = {};
  for (const [key, v] of Object.entries(answers)) {
    if (isEntryList(v)) {
      const hit = v.flatMap((e, i) => (hasEmail(e, email) ? [i] : []));
      if (hit.length) entries[key] = hit;
    } else if (hasEmail(v, email)) own = true;
  }
  return { own, entries };
}

async function matchingSubmissions(db: Db, workspaceId: string, email: string) {
  return db
    .select({ sub: schema.submissions, form: schema.forms })
    .from(schema.submissions)
    .innerJoin(schema.forms, eq(schema.forms.id, schema.submissions.formId))
    .where(
      and(
        eq(schema.forms.workspaceId, workspaceId),
        containsEmail(schema.submissions.answers, email),
      ),
    )
    .orderBy(schema.submissions.createdAt);
}

/** Nie abgeschickte Zwischenstände (Abbruchanalyse), in denen die Adresse vorkommt. */
async function matchingPartials(db: Db, workspaceId: string, email: string) {
  return db
    .select({ partial: schema.partials, form: schema.forms })
    .from(schema.partials)
    .innerJoin(schema.forms, eq(schema.forms.id, schema.partials.formId))
    .where(
      and(
        eq(schema.forms.workspaceId, workspaceId),
        containsEmail(schema.partials.answers, email),
      ),
    );
}

/** Fortsetzungslinks: per hinterlegter Adresse oder Adresse im Zwischenstand. */
async function matchingResumes(db: Db, workspaceId: string, email: string) {
  return db
    .select({ resume: schema.resumes, form: schema.forms })
    .from(schema.resumes)
    .innerJoin(schema.forms, eq(schema.forms.id, schema.resumes.formId))
    .where(
      and(
        eq(schema.forms.workspaceId, workspaceId),
        sql`(${schema.resumes.email} = ${email} or ${containsEmail(schema.resumes.answers, email)})`,
      ),
    );
}

async function matchingInvitees(db: Db, workspaceId: string, email: string) {
  return db
    .select({ inv: schema.invitees, form: schema.forms })
    .from(schema.invitees)
    .innerJoin(schema.forms, eq(schema.forms.id, schema.invitees.formId))
    .where(and(eq(schema.forms.workspaceId, workspaceId), eq(schema.invitees.email, email)));
}

/** Einträge in Empfängerlisten des Arbeitsbereichs. */
async function matchingRecipients(db: Db, workspaceId: string, email: string) {
  return db
    .select({ rec: schema.recipients, list: schema.recipientLists })
    .from(schema.recipients)
    .innerJoin(schema.recipientLists, eq(schema.recipientLists.id, schema.recipients.listId))
    .where(and(eq(schema.recipientLists.workspaceId, workspaceId), eq(schema.recipients.email, email)));
}

export async function privacySearch(db: Db, workspaceId: string, rawEmail: string) {
  const email = norm(rawEmail);
  const subs = await matchingSubmissions(db, workspaceId, email);
  const invs = await matchingInvitees(db, workspaceId, email);
  const parts = await matchingPartials(db, workspaceId, email);
  const res = await matchingResumes(db, workspaceId, email);
  const recs = await matchingRecipients(db, workspaceId, email);
  return {
    email,
    recipientLists: recs.map(({ rec, list }) => ({ id: rec.id, listId: list.id, listName: list.name, unsubscribedAt: rec.unsubscribedAt })),
    resumes: res.map(({ resume, form }) => ({ id: resume.id, formId: form.id, formTitle: form.title, updatedAt: resume.updatedAt })),
    submissions: subs.map(({ sub, form }) => {
      const loc = emailLocations(sub.answers as Record<string, unknown>, email);
      const entries = Object.values(loc.entries).reduce((n, l) => n + l.length, 0);
      return { id: sub.id, formId: form.id, formTitle: form.title, createdAt: sub.createdAt, status: sub.status, scope: loc.own ? ("submission" as const) : ("entries" as const), entries };
    }),
    partials: parts.map(({ partial, form }) => ({ id: partial.id, formId: form.id, formTitle: form.title, updatedAt: partial.updatedAt })),
    invitations: invs.map(({ inv, form }) => ({ id: inv.id, formId: form.id, formTitle: form.title, sentAt: inv.sentAt, completedAt: inv.completedAt })),
  };
}

/** Maschinenlesbare Auskunft: Antworten (lesbar und roh), Dateien (Namen), Notizen, Einladungen. */
export async function privacyExport(db: Db, workspaceId: string, rawEmail: string) {
  const email = norm(rawEmail);
  const subs = await matchingSubmissions(db, workspaceId, email);
  const versions = new Map<string, ReturnType<typeof normalizeStored>>();
  const out = [];
  for (const { sub, form } of subs) {
    if (!versions.has(sub.versionId)) {
      const [v] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, sub.versionId));
      versions.set(sub.versionId, normalizeStored(v!.definition));
    }
    const def = versions.get(sub.versionId)!;
    const loc = emailLocations(sub.answers as Record<string, unknown>, email);
    if (!loc.own) {
      // Nur als Gruppeneintrag in der Antwort einer anderen Person: nur diese Einträge herausgeben.
      const fields = indexForm(def).fields;
      out.push({
        formular: form.title,
        eingereichtAm: sub.createdAt,
        hinweis: uiText("Angaben einer anderen Person über dich – nur die Einträge, in denen deine Adresse vorkommt."),
        angaben: Object.entries(loc.entries).flatMap(([fid, idxs]) => {
          const f = fields.find((x) => x.id === fid);
          const list = (sub.answers as Record<string, unknown>)[fid] as unknown[];
          return idxs.map((i) => ({ frage: f ? `${f.label} (${i + 1}.)` : fid, antwort: f ? formatAnswer(f, [list[i]]) : JSON.stringify(list[i]) }));
        }),
      });
      continue;
    }
    const answers = sub.answers as Record<string, unknown>;
    const other = sub.other as Record<string, string>;
    const notes = await db.select({ text: schema.submissionNotes.text, createdAt: schema.submissionNotes.createdAt }).from(schema.submissionNotes).where(eq(schema.submissionNotes.submissionId, sub.id));
    out.push({
      formular: form.title,
      eingereichtAm: sub.createdAt,
      status: sub.status,
      angaben: indexForm(def)
        .fields.filter((f) => answers[f.id] !== undefined)
        .map((f) => ({ frage: f.label, antwort: formatAnswer(f, answers[f.id], other[f.id]) })),
      urlParameter: sub.hidden,
      schlagwoerter: sub.tags,
      interneNotizen: notes,
      eingechecktAm: sub.checkedInAt,
      technisch: { id: sub.id, meta: sub.meta },
    });
  }
  const invs = await matchingInvitees(db, workspaceId, email);
  const parts = await matchingPartials(db, workspaceId, email);
  const partialOut = [];
  for (const { partial, form } of parts) {
    const [v] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, partial.versionId));
    const answers = partial.answers as Record<string, unknown>;
    const fields = v ? indexForm(normalizeStored(v.definition)).fields.filter((f) => answers[f.id] !== undefined) : [];
    partialOut.push({
      formular: form.title,
      zuletztGeaendert: partial.updatedAt,
      angaben: v ? fields.map((f) => ({ frage: f.label, antwort: formatAnswer(f, answers[f.id], undefined) })) : answers,
    });
  }
  return {
    erstelltAm: new Date().toISOString(),
    email,
    antworten: out,
    nichtAbgeschickteZwischenstaende: partialOut,
    fortsetzungslinks: (await matchingResumes(db, workspaceId, email)).map(({ resume, form }) => ({ formular: form.title, gespeichertAm: resume.updatedAt, gueltigBis: resume.expiresAt, angaben: resume.answers })),
    empfaengerlisten: (await matchingRecipients(db, workspaceId, email)).map(({ rec, list }) => ({ liste: list.name, name: rec.name, angaben: rec.data, aufgenommen: rec.createdAt, abgemeldet: rec.unsubscribedAt })),
    einladungen: invs.map(({ inv, form }) => ({ formular: form.title, name: inv.name, versendet: inv.sentAt, geoeffnet: inv.openedAt, beantwortet: inv.completedAt, erinnerungen: inv.reminders })),
  };
}

/** Löscht alles zu der Adresse. Bestätigte Anmeldungen geben vorher ihren Platz frei (Warteliste rückt nach). */
export async function privacyDelete(db: Db, workspaceId: string, rawEmail: string, removeFile: (key: string) => Promise<void>) {
  const email = norm(rawEmail);
  const all = await matchingSubmissions(db, workspaceId, email);
  // Nur Gruppeneinträge betroffen: diese Einträge entfernen, die Antwort der anderen Person bleibt.
  let entries = 0;
  const subs = [];
  for (const m of all) {
    const answers = m.sub.answers as Record<string, unknown>;
    const loc = emailLocations(answers, email);
    if (loc.own) {
      subs.push(m);
      continue;
    }
    const next = { ...answers };
    for (const [fid, idxs] of Object.entries(loc.entries)) {
      const drop = new Set(idxs);
      const kept = (answers[fid] as unknown[]).filter((_, i) => !drop.has(i));
      if (kept.length) next[fid] = kept;
      else delete next[fid];
      entries += idxs.length;
    }
    await db.update(schema.submissions).set({ answers: next }).where(eq(schema.submissions.id, m.sub.id));
  }
  for (const { sub } of subs) if (sub.status === "confirmed") await cancelSubmission(db, sub.id);
  const ids = subs.map((s) => s.sub.id);
  let files = 0;
  if (ids.length) {
    const fileRows = await db.select({ key: schema.files.storageKey }).from(schema.files).where(inArray(schema.files.submissionId, ids));
    for (const f of fileRows) await removeFile(f.key);
    files = fileRows.length;
    await db.delete(schema.submissions).where(inArray(schema.submissions.id, ids));
  }
  const invs = await matchingInvitees(db, workspaceId, email);
  if (invs.length) await db.delete(schema.invitees).where(inArray(schema.invitees.id, invs.map((i) => i.inv.id)));
  const parts = await matchingPartials(db, workspaceId, email);
  if (parts.length) await db.delete(schema.partials).where(inArray(schema.partials.id, parts.map((p) => p.partial.id)));
  const res = await matchingResumes(db, workspaceId, email);
  if (res.length) await db.delete(schema.resumes).where(inArray(schema.resumes.id, res.map((r) => r.resume.id)));
  const recs = await matchingRecipients(db, workspaceId, email);
  if (recs.length) await db.delete(schema.recipients).where(inArray(schema.recipients.id, recs.map((r) => r.rec.id)));
  return { submissions: ids.length, entries, files, invitations: invs.length, partials: parts.length + res.length, recipients: recs.length };
}
