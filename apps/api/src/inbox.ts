import { uiText } from "./uiLanguage";
import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { Field } from "@fobu/schema";
import { capacityClaims, cleanAnswer, computeFlow, computePayment, indexForm, isEmptyValue, validateAnswer } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import { confirmedUsage, promoteWaiting } from "./registrations";
import { dedupeKeySql, HttpError, normalizeStored, pastSlots, rulesDefinition } from "./services";
import { repricePayment } from "./payments";
import { integrationJobs } from "./integrations";
import { checkLookups } from "./lookups";
import { APPROVAL_CLOSED, approvalStatusOf, noteApprovalEdit } from "./approvals";

/** Feldtypen mit eigener Eingabe im Antwortdetail des Teams. */
export const TEAM_EDIT_CONTROLS = new Set<Field["type"]>([
  "short_text", "long_text", "email", "phone", "url", "number", "date", "time", "datetime",
  "single_choice", "multiple_choice", "dropdown", "yes_no", "rating", "nps", "scale", "slider",
]);

/** Feldtypen, die nachträglich geändert werden dürfen (Team oder Selbstbearbeitung). Dateien und Unterschriften bleiben wie abgegeben. */
export const EDITABLE_TYPES = new Set<Field["type"]>([
  "short_text", "long_text", "email", "phone", "url", "number", "date", "time", "datetime",
  "single_choice", "multiple_choice", "dropdown", "yes_no", "rating", "nps", "scale", "slider",
  "matrix", "ranking", "group", "address", "date_range", "file_upload",
  // Nachschlagefeld (gegen die Datenquelle geprüft), Betrag und Bestellung (Zahlung wird angepasst bzw. gesperrt)
  "lookup", "amount", "order",
]);

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Ändert Angaben einer Antwort. Prüft jede Angabe wie beim Ausfüllen, hält Kontingente ein
 * (Terminwechsel nur bei freiem Platz, frei gewordene Plätze gehen an die Warteliste) und protokolliert alt → neu.
 */
export async function editSubmission(
  db: Db,
  opts: {
    formId: string;
    submissionId: string;
    userId: string | null;
    changes: Record<string, unknown>;
    /** team (Antwortansicht), self (Link aus der Bestätigung) oder mail (Antwortknopf der Einladung) */
    source?: "team" | "self" | "mail";
    /** Stand, auf dem die Änderung beruht – passt er nicht, hat inzwischen jemand anderes geändert (409). */
    baseRevision?: number;
  },
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${opts.formId}))`);
    const [row] = await tx
      .select({ sub: schema.submissions, version: schema.formVersions, form: schema.forms })
      .from(schema.submissions)
      .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
      .innerJoin(schema.forms, eq(schema.forms.id, schema.submissions.formId))
      .where(and(eq(schema.submissions.id, opts.submissionId), eq(schema.submissions.formId, opts.formId)))
      .limit(1);
    if (!row) throw new HttpError(404, uiText("Antwort nicht gefunden"));
    if (opts.baseRevision !== undefined && opts.baseRevision !== row.sub.revision) {
      throw new HttpError(409, uiText("Diese Angaben wurden inzwischen geändert. Bitte neu laden."), { conflict: true, revision: row.sub.revision });
    }
    // Freigabe entschieden (oder zurückgezogen): Ausfüllende können ihre Angaben nicht mehr selbst ändern.
    const approval = await approvalStatusOf(tx as Db, opts.submissionId);
    if (opts.source === "self" && approval && APPROVAL_CLOSED.has(approval)) throw new HttpError(403, uiText("Über deine Angaben wurde bereits entschieden – Änderungen bitte direkt beim Team anfragen."));
    const def = normalizeStored(row.version.definition);
    const idx = indexForm(def);
    const before = row.sub.answers as Record<string, unknown>;
    const after = { ...before };
    const errors: Record<string, Array<{ code: string; message: string }>> = {};
    const diff: Record<string, { from: unknown; to: unknown }> = {};

    // Dateien austauschen: neue Uploads müssen zu diesem Formular und Feld gehören und noch frei sein.
    const fileChanges = Object.entries(opts.changes).filter(([fid]) => idx.fieldById.get(fid)?.type === "file_upload");
    const fileIds = fileChanges.flatMap(([, v]) => (Array.isArray(v) ? v : []).map((r) => (r as { fileId?: unknown })?.fileId).filter((x): x is string => typeof x === "string"));
    const fileRows = fileIds.length
      ? await tx
          .select({ id: schema.files.id, fieldId: schema.files.fieldId, submissionId: schema.files.submissionId, name: schema.files.name, size: schema.files.size, mimeType: schema.files.mimeType })
          .from(schema.files)
          .where(and(eq(schema.files.formId, opts.formId), inArray(schema.files.id, fileIds)))
      : [];
    const attach: string[] = [];

    for (const [fieldId, raw] of Object.entries(opts.changes)) {
      const field = idx.fieldById.get(fieldId);
      if (!field) throw new HttpError(400, uiText("Unbekanntes Feld: {0}", fieldId));
      // Terminumfrage: Die Person selbst darf über die Antwortknöpfe der Einladung ändern, solange kein Termin festgelegt ist.
      const pollByMail =
        field.type === "poll" &&
        opts.source === "mail" &&
        !(await tx.select({ id: schema.pollDecisions.id }).from(schema.pollDecisions).where(and(eq(schema.pollDecisions.formId, opts.formId), eq(schema.pollDecisions.fieldId, fieldId))).limit(1)).length;
      if (!EDITABLE_TYPES.has(field.type) && !pollByMail) throw new HttpError(400, uiText("„{0}“ lässt sich nachträglich nicht ändern.", field.label));
      if (field.type === "file_upload") {
        const refs = Array.isArray(raw) ? raw : [];
        const own = new Set(((before[fieldId] as Array<{ fileId: string }> | undefined) ?? []).map((r) => r.fileId));
        const next = [];
        let bad = false;
        for (const r of refs) {
          const row = fileRows.find((x) => x.id === (r as { fileId?: unknown })?.fileId);
          // Eigene bisherige Datei oder freier Upload für genau dieses Feld – sonst nicht.
          if (!row || row.fieldId !== fieldId || !(own.has(row.id) || row.submissionId === null)) bad = true;
          else next.push({ fileId: row.id, name: row.name, size: row.size, mimeType: row.mimeType });
        }
        if (bad) {
          errors[fieldId] = [{ code: "invalid_file", message: uiText("Bitte lade die Datei erneut hoch.") }];
          continue;
        }
        if (!next.length) {
          if (field.required) errors[fieldId] = [{ code: "required", message: uiText("Pflichtangabe – kann nicht geleert werden.") }];
          else delete after[fieldId];
        } else {
          const issues = validateAnswer(field, next);
          if (issues.length) {
            errors[fieldId] = issues.map((i) => ({ code: i.code, message: i.message }));
            continue;
          }
          after[fieldId] = next;
          attach.push(...next.filter((n) => !own.has(n.fileId)).map((n) => n.fileId));
        }
        if (!errors[fieldId] && !same(before[fieldId], after[fieldId])) diff[fieldId] = { from: before[fieldId] ?? null, to: after[fieldId] ?? null };
        continue;
      }
      // Zusammengesetzte Antworten (Adresse, Zeitraum) wie beim Absenden bereinigen
      // Logik je Gruppeneintrag sieht die übrigen Angaben (Stand inklusive dieser Änderung).
      const ctx = { answers: { ...before, ...opts.changes }, hidden: row.sub.hidden as Record<string, string>, vars: row.sub.variables as Record<string, number | string> };
      const value = cleanAnswer(field, typeof raw === "string" ? raw.trim() : raw, ctx);
      if (isEmptyValue(value)) {
        if (field.required) {
          errors[fieldId] = [{ code: "required", message: uiText("Pflichtangabe – kann nicht geleert werden.") }];
          continue;
        }
        delete after[fieldId];
      } else {
        const issues = validateAnswer(field, value, undefined, ctx);
        if (issues.length) {
          errors[fieldId] = issues.map((i) => ({ code: i.code, message: i.message }));
          continue;
        }
        after[fieldId] = value;
      }
      if (!same(before[fieldId], after[fieldId])) diff[fieldId] = { from: before[fieldId] ?? null, to: after[fieldId] ?? null };
    }
    // Auswahl aus Datenquellen: neuer Wert muss in der Quelle stehen (wie beim Absenden).
    if (Object.keys(diff).some((fid) => idx.fieldById.get(fid)?.type === "lookup")) {
      const lookupErrors = await checkLookups(tx as Db, row.form.workspaceId, def, after);
      for (const [fid, issues] of Object.entries(lookupErrors)) if (diff[fid]) errors[fid] = issues;
    }
    if (Object.keys(errors).length) throw new HttpError(422, uiText("Ungültige Angaben"), { ok: false, errors });
    if (Object.keys(diff).length === 0) return { changed: false, promoted: [] as string[], revision: row.sub.revision, removedFiles: [] as string[] };

    // Betriebsregeln (Kontingente, Zeitfenster) gelten aus der aktuellen Veröffentlichung –
    // die Angaben selbst werden gegen die Fassung der Antwort geprüft (wie beim Absenden).
    const rules = await rulesDefinition(tx as Db, row.form, row.version.id, def);
    // „Eine Antwort pro …“ gilt auch beim Ändern: kein Wechsel auf einen Wert, den schon eine andere Antwort hat.
    const uniqueId = rules.settings.uniqueFieldId;
    let dedupeKey: SQL | null | undefined;
    if (uniqueId && diff[uniqueId] && !row.sub.isTest) {
      const v = after[uniqueId];
      dedupeKey = typeof v === "string" && v.trim() ? dedupeKeySql(uniqueId, v) : null;
      if (dedupeKey && row.sub.status !== "cancelled") {
        const [dup] = await tx
          .select({ id: schema.submissions.id })
          .from(schema.submissions)
          .where(and(eq(schema.submissions.formId, opts.formId), sql`${schema.submissions.dedupeKey} = ${dedupeKey}`, sql`${schema.submissions.id} <> ${opts.submissionId}`, eq(schema.submissions.isTest, false), sql`${schema.submissions.status} <> 'cancelled'`))
          .limit(1);
        if (dup) {
          const message = uiText("Mit dieser Angabe gibt es schon eine andere Antwort.");
          throw new HttpError(409, message, { ok: false, errors: { [uniqueId]: [{ code: "duplicate", message }] } });
        }
      }
    }
    const past = pastSlots(rules, after);
    for (const fid of Object.keys(past)) if (diff[fid]) throw new HttpError(422, uiText("Ungültige Angaben"), { ok: false, errors: { [fid]: past[fid]! } });

    // Kontingente: neue Wünsche bestätigter Anmeldungen brauchen einen freien Platz.
    if (row.sub.status === "confirmed") {
      const oldClaims = new Set(capacityClaims(rules, before).map((c) => `${c.fieldId}:${c.choiceId}`));
      const usage = await confirmedUsage(tx as Db, opts.formId, rules);
      for (const c of capacityClaims(rules, after)) {
        const key = `${c.fieldId}:${c.choiceId}`;
        if (oldClaims.has(key)) continue;
        const u = usage.get(key);
        if (u && u.used >= u.capacity) {
          const field = indexForm(rules).fieldById.get(c.fieldId) ?? idx.fieldById.get(c.fieldId)!;
          const label = "choices" in field ? field.choices.find((x) => x.id === c.choiceId)?.label : c.choiceId;
          throw new HttpError(409, uiText("„{0}“ ist ausgebucht.", label), { ok: false, errors: { [c.fieldId]: [{ code: "capacity", message: uiText("„{0}“ ist ausgebucht.", label) }] } });
        }
      }
    }

    // Variablen (z. B. Preis) neu berechnen – sie hängen von den Antworten ab.
    const hidden = row.sub.hidden as Record<string, string>;
    const flow = computeFlow(def, { answers: after, hidden });
    // Zahlung: offene Beträge anpassen; bezahlte oder laufende Zahlungen nie still umschreiben.
    if (!row.sub.isTest) {
      const price = await repricePayment(tx as Db, { formId: opts.formId, submissionId: opts.submissionId, def, answers: after, hidden, userId: opts.userId });
      if (price.locked) {
        const amountOf = (a: Record<string, unknown>) => JSON.stringify(computePayment(def, computeFlow(def, { answers: a, hidden })));
        const base = amountOf(before);
        const relevant = Object.keys(diff).filter((fid) => {
          const one = { ...before };
          if (after[fid] === undefined) delete one[fid];
          else one[fid] = after[fid];
          return amountOf(one) !== base;
        });
        const message =
          opts.source === "self"
            ? uiText("Diese Angabe ändert den Betrag einer bereits bezahlten Zahlung und lässt sich hier nicht mehr ändern. Bitte wende dich an das Team.")
            : uiText("Diese Angabe ändert den Betrag einer bereits bezahlten (oder laufenden) Zahlung. Erst erstatten bzw. bei Überweisung „Doch nicht bezahlt“ wählen, dann ändern.");
        const fields = relevant.length ? relevant : Object.keys(diff);
        throw new HttpError(409, message, { ok: false, errors: Object.fromEntries(fields.map((fid) => [fid, [{ code: "payment_locked", message }]])) });
      }
    }
    const revision = row.sub.revision + 1;
    await tx
      .update(schema.submissions)
      .set({ answers: after, variables: flow.variables, revision, ...(dedupeKey !== undefined ? { dedupeKey } : {}) })
      .where(eq(schema.submissions.id, opts.submissionId));
    await tx.insert(schema.submissionEdits).values({ id: newId(), submissionId: opts.submissionId, userId: opts.userId, changes: diff, source: opts.source ?? "team" });
    if (approval) await noteApprovalEdit(tx as Db, opts.submissionId, opts.userId, opts.source === "team" || !opts.source ? "team" : "self", Object.keys(diff).map((fid) => idx.fieldById.get(fid)?.label ?? fid));

    // Ausgetauschte Dateien: neue zuordnen, ersetzte löschen (Speicher räumt der Aufrufer nach dem Commit).
    let removedFiles: string[] = [];
    if (attach.length) await tx.update(schema.files).set({ submissionId: opts.submissionId }).where(inArray(schema.files.id, attach));
    const keepIds = new Set(Object.values(after).flatMap((v) => (Array.isArray(v) ? v.map((r) => (r as { fileId?: unknown })?.fileId) : [])));
    const dropped = fileChanges.flatMap(([fid]) => ((before[fid] as Array<{ fileId: string }> | undefined) ?? []).map((r) => r.fileId)).filter((id) => !keepIds.has(id));
    if (dropped.length) {
      removedFiles = (await tx.delete(schema.files).where(and(inArray(schema.files.id, dropped), eq(schema.files.submissionId, opts.submissionId))).returning({ key: schema.files.storageKey })).map((r) => r.key);
    }

    // Verbindungen (Tabellen, CRM) nachziehen: Tabellen aktualisieren die vorhandene Zeile.
    if (!row.sub.isTest) {
      const ij = await integrationJobs(tx as Db, opts.formId, opts.submissionId);
      if (ij.length) await tx.insert(schema.jobs).values(ij);
    }

    // Frei gewordene Plätze an die Warteliste geben.
    const { promoted, jobs } = await promoteWaiting(tx as Db, row.form, rules);
    if (jobs.length) await tx.insert(schema.jobs).values(jobs);
    return { changed: true, promoted, revision, removedFiles };
  });
}

export async function submissionDetail(db: Db, submissionId: string) {
  const notes = await db
    .select({ id: schema.submissionNotes.id, text: schema.submissionNotes.text, createdAt: schema.submissionNotes.createdAt, userId: schema.submissionNotes.userId, author: schema.users.name, authorEmail: schema.users.email })
    .from(schema.submissionNotes)
    .leftJoin(schema.users, eq(schema.users.id, schema.submissionNotes.userId))
    .where(eq(schema.submissionNotes.submissionId, submissionId))
    .orderBy(asc(schema.submissionNotes.createdAt));
  const edits = await db
    .select({ id: schema.submissionEdits.id, changes: schema.submissionEdits.changes, source: schema.submissionEdits.source, createdAt: schema.submissionEdits.createdAt, author: schema.users.name, authorEmail: schema.users.email })
    .from(schema.submissionEdits)
    .leftJoin(schema.users, eq(schema.users.id, schema.submissionEdits.userId))
    .where(eq(schema.submissionEdits.submissionId, submissionId))
    .orderBy(asc(schema.submissionEdits.createdAt));
  return { notes, edits };
}

/** Schlagwörter säubern: getrimmt, eindeutig, kurz, höchstens 20. */
export function cleanTags(input: unknown): string[] {
  if (!Array.isArray(input)) throw new HttpError(400, uiText("Schlagwörter als Liste angeben"));
  const out: string[] = [];
  for (const t of input) {
    if (typeof t !== "string") continue;
    const v = t.trim().replace(/\s+/g, " ").slice(0, 40);
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out.slice(0, 20);
}
