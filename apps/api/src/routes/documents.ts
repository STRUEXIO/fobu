import { uiText } from "../uiLanguage";
import type { Context, Hono } from "hono";
import { and, desc, eq, inArray } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { Automations, DocumentTemplate } from "@fobu/schema";
import { schema } from "../db/client";
import { buildDocument, documentApplies, MAX_BATCH_DOCUMENTS, sampleSubmission, submissionView } from "../documents";
import { pdfFileName } from "../pdf";
import { HttpError, normalizeStored } from "../services";
import { type Env, type RouteCtx, json } from "./shared";

/** Dokumentvorlagen: PDF je Antwort, Sammel-PDF für mehrere Antworten, Vorschau im Editor. */
export function registerDocumentRoutes(admin: Hono<Env>, ctx: RouteCtx) {
  const { db, storage, audit, formFor } = ctx;
  const deps = { db, storage };

  const pdf = (c: Context, bytes: Uint8Array, name: string, inline = false) =>
    c.body(bytes as unknown as ArrayBuffer, 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="dokument.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
    });

  const templateOf = (form: typeof schema.forms.$inferSelect, id: string) => {
    const t = Automations.parse(form.automations ?? {}).documents.find((d) => d.id === id);
    if (!t) throw new HttpError(404, uiText("Dokumentvorlage nicht gefunden – erst speichern."));
    return t;
  };

  const loadSubmission = async (formId: string, sid: string) => {
    const [row] = await db
      .select({ sub: schema.submissions, definition: schema.formVersions.definition })
      .from(schema.submissions)
      .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
      .where(and(eq(schema.submissions.id, sid), eq(schema.submissions.formId, formId)));
    if (!row) throw new HttpError(404, uiText("Antwort nicht gefunden"));
    return { row: row.sub, def: normalizeStored(row.definition), ...submissionView(row.sub) };
  };

  /** Vorlagen des Formulars (für Massenaktionen in der Antwortliste). */
  admin.get("/forms/:id/documents", async (c) => {
    const form = await formFor(c, "responses");
    return c.json(Automations.parse(form.automations ?? {}).documents.map((t) => ({ id: t.id, name: t.name, kind: t.kind })));
  });

  /** Welche Vorlagen gelten für diese Antwort (mit schon vergebener Nummer)? */
  admin.get("/forms/:id/submissions/:sid/documents", async (c) => {
    const form = await formFor(c, "responses");
    const { sub } = await loadSubmission(form.id, c.req.param("sid"));
    const templates = Automations.parse(form.automations ?? {}).documents.filter((t) => documentApplies(t, sub));
    const numbers = templates.length
      ? await db.select({ templateId: schema.documents.templateId, number: schema.documents.number }).from(schema.documents).where(eq(schema.documents.submissionId, sub.id))
      : [];
    return c.json(templates.map((t) => ({ id: t.id, name: t.name, kind: t.kind, number: numbers.find((n) => n.templateId === t.id)?.number ?? null })));
  });

  admin.get("/forms/:id/submissions/:sid/documents/:tid", async (c) => {
    const form = await formFor(c, "responses");
    const t = templateOf(form, c.req.param("tid"));
    const { def, sub, lang } = await loadSubmission(form.id, c.req.param("sid"));
    if (!documentApplies(t, sub)) throw new HttpError(409, uiText("„{0}“ gilt laut Bedingung nicht für diese Antwort.", t.name));
    const doc = await buildDocument(deps, { formId: form.id, def, sub, template: t, ...(lang ? { lang } : {}) });
    await audit(c, "submission.document", { type: "form", id: form.id, label: form.title }, { submission: sub.id, template: t.id, number: doc.number });
    return pdf(c, doc.bytes, doc.fileName);
  });

  /** Sammel-PDF: eine Vorlage für mehrere Antworten (z. B. alle Teilnahmebescheinigungen eines Kurses). */
  admin.post("/forms/:id/documents/:tid/batch", async (c) => {
    const form = await formFor(c, "responses");
    const t = templateOf(form, c.req.param("tid"));
    const body = (await json(c)) as { ids?: unknown };
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === "string"))] : [];
    if (!ids.length) throw new HttpError(422, uiText("Bitte Antworten auswählen."));
    if (ids.length > MAX_BATCH_DOCUMENTS) throw new HttpError(422, uiText("Höchstens {0} Antworten auf einmal.", MAX_BATCH_DOCUMENTS));
    const rows = await db
      .select({ sub: schema.submissions, definition: schema.formVersions.definition })
      .from(schema.submissions)
      .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
      .where(and(eq(schema.submissions.formId, form.id), inArray(schema.submissions.id, ids), eq(schema.submissions.isTest, false)))
      .orderBy(schema.submissions.createdAt);
    const out = await PDFDocument.create();
    let count = 0;
    for (const r of rows) {
      const { sub, lang } = submissionView(r.sub);
      if (r.sub.status === "cancelled" || !documentApplies(t, sub)) continue;
      const doc = await buildDocument(deps, { formId: form.id, def: normalizeStored(r.definition), sub, template: t, ...(lang ? { lang } : {}) });
      const src = await PDFDocument.load(doc.bytes);
      for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
      count++;
    }
    if (!count) throw new HttpError(409, uiText("Keine der gewählten Antworten passt zu „{0}“ (storniert, Test oder Bedingung trifft nicht zu).", t.name));
    out.setTitle(t.name);
    out.setCreator("Fobu");
    await audit(c, "submission.documents", { type: "form", id: form.id, label: form.title }, { template: t.id, count });
    return pdf(c, await out.save(), pdfFileName(uiText("{0} Sammlung", t.name), new Date()));
  });

  /** Vorschau einer (auch ungespeicherten) Vorlage mit der neuesten echten Antwort bzw. leeren Beispieldaten. */
  admin.post("/forms/:id/documents/preview", async (c) => {
    const form = await formFor(c, "manage");
    const body = (await json(c)) as { template?: unknown };
    const parsed = DocumentTemplate.safeParse(body.template);
    if (!parsed.success) throw new HttpError(422, uiText("Vorlage unvollständig"), { issues: parsed.error.issues.slice(0, 10).map((i) => ({ path: i.path.join("."), message: i.message })) });
    const [latest] = await db
      .select({ sub: schema.submissions, definition: schema.formVersions.definition })
      .from(schema.submissions)
      .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
      .where(and(eq(schema.submissions.formId, form.id), eq(schema.submissions.isTest, false)))
      .orderBy(desc(schema.submissions.createdAt))
      .limit(1);
    const def = latest ? normalizeStored(latest.definition) : normalizeStored(form.draft);
    const view = latest ? submissionView(latest.sub) : { sub: sampleSubmission() };
    const doc = await buildDocument(deps, { formId: form.id, def, sub: view.sub, template: parsed.data, preview: true });
    return pdf(c, doc.bytes, doc.fileName, true);
  });
}
