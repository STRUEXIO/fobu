import { normalizeStored, rulesDefinition } from "./services";
import { and, asc, eq, sql } from "drizzle-orm";
import { Automations, type FormDefinition } from "@fobu/schema";
import { capacityClaims, indexForm } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import type { IcsEvent } from "./ics";
import { newId } from "./ids";
import { withdrawApproval } from "./approvals";
import { cancelPayment } from "./payments";

/** Gewählte Optionen mit Termin → Kalendereinträge. */
export function eventsFor(def: FormDefinition, sub: { id: string; answers: Record<string, unknown> }, publicUrl?: string): IcsEvent[] {
  const out: IcsEvent[] = [];
  for (const field of indexForm(def).fields) {
    if (!("choices" in field)) continue;
    const v = sub.answers[field.id];
    const chosen = Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : [];
    for (const c of field.choices) {
      if (!c.startsAt || !chosen.includes(c.id)) continue;
      out.push({
        uid: `${sub.id}-${c.id}@fobu`,
        start: c.startsAt,
        ...(c.endsAt ? { end: c.endsAt } : {}),
        summary: `${def.title}: ${c.label}`,
        ...(c.location ? { location: c.location } : {}),
        ...(publicUrl ? { url: publicUrl } : {}),
      });
    }
  }
  return out;
}

export function fieldAllowsWaitlist(def: FormDefinition, fieldId: string): boolean {
  const f = indexForm(def).fieldById.get(fieldId);
  return !!f && "waitlist" in f && f.waitlist === true;
}

/**
 * Belegte Plätze je `fieldId:choiceId` – nur bestätigte Anmeldungen zählen.
 * Eine einzige Abfrage über die betroffenen Felder (vorher eine Abfrage je Option).
 */
export async function confirmedUsage(db: Db, formId: string, def: FormDefinition): Promise<Map<string, { used: number; capacity: number }>> {
  const out = new Map<string, { used: number; capacity: number }>();
  const limited: Array<{ fieldId: string; choices: Array<{ id: string; capacity: number }> }> = [];
  for (const field of indexForm(def).fields) {
    if (!("choices" in field)) continue;
    const choices = field.choices.filter((c) => c.capacity !== undefined).map((c) => ({ id: c.id, capacity: c.capacity! }));
    if (!choices.length) continue;
    limited.push({ fieldId: field.id, choices });
    for (const c of choices) out.set(`${field.id}:${c.id}`, { used: 0, capacity: c.capacity });
  }
  if (!limited.length) return out;
  // Pro Feld und gewählter Option zählen – Einzel- und Mehrfachauswahl (Array) gleichermaßen.
  // Je Antwort die betroffenen Felder einmal lesen und nach Wert gruppieren (Text-Vergleich ist am schnellsten);
  // Listen (Mehrfachauswahl) werden hier aufgeteilt. Das läuft bei jeder Anmeldung unter der Formular-Sperre.
  const fieldIds = limited.map((l) => l.fieldId);
  const res = await db.execute(sql`
    select ${sql.join(fieldIds.map((f, i) => sql`(s.answers -> ${f})::text as ${sql.raw(`f${i}`)}`), sql`, `)}, count(*)::int as n
    from ${schema.submissions} s
    where s.form_id = ${formId} and s.status = 'confirmed' and not s.is_test
    group by ${sql.raw(fieldIds.map((_, i) => `f${i}`).join(", "))}`);
  const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as Array<Record<string, string | number | null>>;
  for (const r of rows) {
    fieldIds.forEach((field, i) => {
      const raw = r[`f${i}`];
      if (typeof raw !== "string") return;
      let v: unknown;
      try {
        v = JSON.parse(raw);
      } catch {
        return;
      }
      for (const choice of Array.isArray(v) ? v : [v]) {
        if (typeof choice !== "string") continue;
        const entry = out.get(`${field}:${choice}`);
        if (entry) entry.used += Number(r.n);
      }
    });
  }
  return out;
}

type Job = { id: string; type: string; payload: Record<string, unknown> };

function webhookJobs(automations: unknown, formId: string, submissionId: string, event: "submission.cancelled" | "submission.promoted"): Job[] {
  const a = Automations.safeParse(automations ?? {});
  if (!a.success) return [];
  return a.data.webhooks.filter((w) => w.enabled).map((w) => ({ id: newId(), type: "webhook", payload: { type: "webhook", event, formId, submissionId, webhookId: w.id } }));
}

/**
 * Storniert eine Anmeldung und lässt Wartende nachrücken – alles unter der Formular-Sperre,
 * damit nie mehr Plätze vergeben werden als vorhanden.
 */
export async function cancelSubmission(db: Db, submissionId: string, by: { userId?: string | null } = {}): Promise<{ cancelled: boolean; promoted: string[]; refundDue?: boolean }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ sub: schema.submissions, form: schema.forms, version: schema.formVersions })
      .from(schema.submissions)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.submissions.formId))
      .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
      .where(eq(schema.submissions.id, submissionId))
      .limit(1);
    if (!row || row.sub.status === "cancelled") return { cancelled: false, promoted: [] };
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${row.form.id}))`);
    await tx.update(schema.submissions).set({ status: "cancelled", cancelledAt: new Date() }).where(eq(schema.submissions.id, submissionId));
    await withdrawApproval(tx as Db, submissionId, by.userId ?? null);
    const { refundDue } = await cancelPayment(tx as Db, submissionId, by.userId ?? null);
    const jobs: Job[] = webhookJobs(row.form.automations, row.form.id, submissionId, "submission.cancelled");

    // Kontingente gelten aus der aktuellen Veröffentlichung, nicht aus der Fassung der stornierten Antwort.
    const rules = await rulesDefinition(tx as Db, row.form, row.version.id, normalizeStored(row.version.definition));
    const promo = await promoteWaiting(tx as Db, row.form, rules);
    jobs.push(...promo.jobs);
    const promoted = promo.promoted;
    if (jobs.length) await tx.insert(schema.jobs).values(jobs);
    return { cancelled: true, promoted, ...(refundDue ? { refundDue } : {}) };
  });
}

/**
 * Nachrücken: älteste Wartende zuerst, wenn alle ihre Wünsche jetzt passen.
 * Muss unter der Formular-Sperre laufen (innerhalb einer Transaktion mit pg_advisory_xact_lock).
 */
export async function promoteWaiting(tx: Db, form: { id: string; automations: unknown }, def: FormDefinition): Promise<{ promoted: string[]; jobs: Job[] }> {
  const jobs: Job[] = [];
  const promoted: string[] = [];
  const usage = await confirmedUsage(tx, form.id, def);
  const waiting = await tx
    .select({ id: schema.submissions.id, answers: schema.submissions.answers })
    .from(schema.submissions)
    .where(and(eq(schema.submissions.formId, form.id), eq(schema.submissions.status, "waitlist")))
    .orderBy(asc(schema.submissions.createdAt));
  for (const w of waiting) {
    const claims = capacityClaims(def, w.answers as Record<string, unknown>);
    const fits = claims.every((c) => {
      const u = usage.get(`${c.fieldId}:${c.choiceId}`);
      return !u || u.used < u.capacity;
    });
    if (!fits) continue;
    for (const c of claims) {
      const u = usage.get(`${c.fieldId}:${c.choiceId}`);
      if (u) u.used++;
    }
    await tx.update(schema.submissions).set({ status: "confirmed" }).where(eq(schema.submissions.id, w.id));
    promoted.push(w.id);
    jobs.push({ id: newId(), type: "email", payload: { type: "email", kind: "promoted", formId: form.id, submissionId: w.id } });
    jobs.push(...webhookJobs(form.automations, form.id, w.id, "submission.promoted"));
  }
  return { promoted, jobs };
}
