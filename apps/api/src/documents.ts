import { uiText } from "./uiLanguage";
import { and, eq, sql } from "drizzle-orm";
import { computePayment, evaluateCondition, type PaymentLine } from "@fobu/engine";
import type { DocumentTemplate, FileRef, FormDefinition } from "@fobu/schema";
import { type Db, schema } from "./db/client";
import type { SubmissionView } from "./emails";
import { newId } from "./ids";
import { type DocumentPayment, documentPdf, documentText, pdfFileName, readStored } from "./pdf";
import type { Storage } from "./storage";

/*
 * Dokumentvorlagen: Teilnahmebescheinigung, Rechnung/Quittung, Brief – je Antwort als PDF.
 * Laufende Nummern werden beim ersten Erzeugen fest vergeben (je Formular und Vorlage, lückenlos aufsteigend,
 * nie doppelt – auch nicht nach dem Löschen einer Antwort).
 */

export const MAX_BATCH_DOCUMENTS = 500;

export interface DocumentDeps {
  db: Db;
  storage?: Storage;
}

/** Gilt die Vorlage für diese Antwort (Bedingung)? */
export function documentApplies(t: DocumentTemplate, sub: Pick<SubmissionView, "answers" | "hidden" | "variables">) {
  return evaluateCondition(t.when, { answers: sub.answers, hidden: sub.hidden, vars: sub.variables });
}

const pad = (n: number) => String(n).padStart(4, "0");

/** Nummer für Antwort + Vorlage: vorhandene zurückgeben, sonst die nächste freie vergeben. */
export async function documentNumber(db: Db, formId: string, t: DocumentTemplate, submissionId: string): Promise<string | null> {
  if (!t.numbering.enabled) return null;
  const existing = async () =>
    (await db.select({ number: schema.documents.number }).from(schema.documents).where(and(eq(schema.documents.submissionId, submissionId), eq(schema.documents.templateId, t.id))))[0];
  const have = await existing();
  if (have?.number) return have.number;
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await db.execute<{ number: string }>(sql`
      INSERT INTO documents (id, form_id, submission_id, template_id, seq, number)
      SELECT ${newId()}, ${formId}, ${submissionId}, ${t.id}, x.s, ${t.numbering.prefix} || lpad(x.s::text, 4, '0')
      FROM (SELECT GREATEST(COALESCE(MAX(seq), 0) + 1, ${t.numbering.start}::int) AS s FROM documents WHERE form_id = ${formId} AND template_id = ${t.id}) x
      ON CONFLICT DO NOTHING
      RETURNING number`);
    const rows = (Array.isArray(res) ? res : (res as { rows: Array<{ number: string }> }).rows) as Array<{ number: string }>;
    if (rows[0]?.number) return rows[0].number;
    const again = await existing();
    if (again?.number) return again.number;
  }
  throw new Error(uiText("Dokumentnummer konnte nicht vergeben werden."));
}

/** Beispielnummer für die Vorschau (ohne zu vergeben). */
export const sampleNumber = (t: DocumentTemplate) => (t.numbering.enabled ? `${t.numbering.prefix}${pad(t.numbering.start)}` : null);

/** Logo aus der Dateibibliothek (nur eigene, PNG/JPEG, bis 2 MB) – keine Abrufe fremder Adressen. */
async function loadLogo(deps: DocumentDeps, url: string | undefined) {
  const m = url ? /^\/api\/v1\/public\/assets\/([A-Za-z0-9_-]{16,64})/.exec(url) : null;
  if (!m || !deps.storage) return null;
  const [a] = await deps.db.select({ key: schema.assets.storageKey, mime: schema.assets.mime, size: schema.assets.size, webKey: schema.assets.webKey, webSize: schema.assets.webSize }).from(schema.assets).where(eq(schema.assets.publicToken, m[1]!));
  if (!a) return null;
  const MAX = 2 * 1024 * 1024;
  if (["image/png", "image/jpeg"].includes(a.mime) && a.size <= MAX) return { bytes: await readStored(deps.storage.stream(a.key)), mimeType: a.mime };
  // Zu großes Original: verkleinerte Fassung nehmen, falls PNG/JPEG (WebP kann pdf-lib nicht einbetten).
  const webMime = a.webKey?.endsWith(".png") ? "image/png" : a.webKey?.endsWith(".jpg") ? "image/jpeg" : null;
  if (webMime && (a.webSize ?? MAX + 1) <= MAX) return { bytes: await readStored(deps.storage.stream(a.webKey!)), mimeType: webMime };
  return null;
}

/** Positionen und Zahlstatus: aus der Zahlung, sonst aus der Preisberechnung des Formulars. */
async function paymentFor(db: Db, def: FormDefinition, sub: SubmissionView): Promise<DocumentPayment | null> {
  const [pay] = await db.select().from(schema.payments).where(eq(schema.payments.submissionId, sub.id));
  if (pay) {
    return { lines: pay.lines as PaymentLine[], amountCents: pay.amountCents, currency: pay.currency, status: pay.status, reference: pay.reference, paidAt: pay.paidAt, refundedCents: pay.refundedCents };
  }
  if (!def.payment.enabled) return null;
  const p = computePayment(def, { answers: sub.answers, variables: sub.variables, hidden: sub.hidden });
  return { lines: p.lines, amountCents: p.totalCents, currency: p.currency, status: "open" };
}

async function fileBytes(deps: DocumentDeps, ref: FileRef, submissionId: string): Promise<Uint8Array | null> {
  const [row] = await deps.db.select({ key: schema.files.storageKey }).from(schema.files).where(and(eq(schema.files.id, ref.fileId), eq(schema.files.submissionId, submissionId)));
  return row && deps.storage ? readStored(deps.storage.stream(row.key)) : null;
}

/**
 * PDF einer Vorlage für eine Antwort. `preview`: keine Nummer vergeben (Beispielnummer).
 */
export async function buildDocument(
  deps: DocumentDeps,
  args: { formId: string; def: FormDefinition; sub: SubmissionView; template: DocumentTemplate; lang?: string; preview?: boolean; generatedAt?: Date },
) {
  const { def, sub, template } = args;
  const number = args.preview ? sampleNumber(template) : await documentNumber(deps.db, args.formId, template, sub.id);
  const payment = template.kind === "invoice" ? await paymentFor(deps.db, def, sub) : null;
  const logo = await loadLogo(deps, def.theme.logoUrl).catch(() => null);
  const bytes = await documentPdf({
    def,
    sub,
    template,
    number,
    payment,
    logo,
    ...(args.lang ? { lang: args.lang } : {}),
    ...(args.generatedAt ? { generatedAt: args.generatedAt } : {}),
    ...(deps.storage ? { loadFile: (ref: FileRef) => fileBytes(deps, ref, sub.id) } : {}),
  });
  const name = template.fileName ? documentText(template.fileName, { number, date: sub.createdAt }) : `${template.name}${number ? ` ${number}` : ""}`;
  return { bytes, number, fileName: pdfFileName(name, sub.createdAt) };
}

/** Antwort als Ansicht fürs Dokument (inkl. Sprache der Ausfüllung). */
export function submissionView(row: typeof schema.submissions.$inferSelect): { sub: SubmissionView; lang?: string } {
  const lang = (row.meta as { lang?: unknown } | null)?.lang;
  return {
    sub: {
      id: row.id,
      createdAt: row.createdAt,
      status: row.status,
      answers: row.answers as Record<string, unknown>,
      other: row.other as Record<string, string>,
      hidden: row.hidden as Record<string, string>,
      variables: row.variables as Record<string, number | string>,
    },
    ...(typeof lang === "string" ? { lang } : {}),
  };
}

/** Beispielantwort für die Vorschau, wenn es noch keine echte gibt. */
export function sampleSubmission(): SubmissionView {
  return { id: "vorschau", createdAt: new Date(), status: "confirmed", answers: {}, other: {}, hidden: {}, variables: {} };
}
