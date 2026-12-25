import { uiText } from "../uiLanguage";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { pdfFileName } from "../pdf";
import { workbenchFilter } from "../workbench";
import { approvalsFor } from "../approvals";
import { paymentsFor } from "../payments";
import { PassThrough, Readable } from "node:stream";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { formatAnswer, indexForm } from "@fobu/engine";
import { cancelSubmission } from "../registrations";
import { exportXlsx } from "../xlsx";
import { type Env, json, type RouteCtx } from "./shared";
import { cleanTags, editSubmission, submissionDetail, TEAM_EDIT_CONTROLS } from "../inbox";
import { schema } from "../db/client";
import { newId } from "../ids";
import { countSubmissions, exportCsv, HttpError, normalizeStored } from "../services";
import { Automations, type FormDefinition } from "@fobu/schema";
import { buildPayload } from "../webhooks";
import type { AccessContext } from "../permissions";

/*
 * Antworten im Team: Liste mit Filtern, Schlagwörter, Detail, PDF, Bearbeiten, Notizen, Löschen, Storno, Export.
 */
export function registerSubmissionRoutes(
  admin: Hono<Env>,
  ctx: RouteCtx & {
    accessOf: (c: Context<Env>) => Promise<AccessContext>;
    renderSubmissionPdf: (def: FormDefinition, sub: typeof schema.submissions.$inferSelect, template?: { title?: string | undefined; intro?: string | undefined; includeAnswers?: boolean }) => Promise<Uint8Array>;
    pdfResponse: (c: Context, bytes: Uint8Array, name: string) => Response;
  },
) {
  const { db, storage, audit, formFor, accessOf, renderSubmissionPdf, pdfResponse } = ctx;
    admin.get("/forms/:id/submissions", async (c) => {
      const form = await formFor(c, "responses");
      const limit = Math.min(Number(c.req.query("limit") ?? 50) || 50, 200);
      const offset = Math.max(Number(c.req.query("offset") ?? 0) || 0, 0);
      const tag = c.req.query("tag");
      // Für Automationen: ?since=<ISO-Zeit> liefert nur Neueres, aufsteigend sortiert (zum Abholen in Schleifen).
      const sinceRaw = c.req.query("since");
      const since = sinceRaw ? new Date(sinceRaw) : null;
      if (since && Number.isNaN(since.getTime())) throw new HttpError(400, uiText("since muss eine ISO-Zeit sein, z. B. 2026-10-01T00:00:00Z"));
      const versionId = c.req.query("versionId");
      // ?test=1: nur Testantworten aus der Vorschau; sonst nur echte.
      const onlyTest = c.req.query("test") === "1";
      // Arbeitsoberfläche: ?state=<id>|none, ?assignee=me|none|<userId>, ?sort=asc|desc
      const state = c.req.query("state") || undefined;
      const assignee = c.req.query("assignee") || undefined;
      const approvalFilter = ["pending", "query", "approved", "rejected", "withdrawn", "none"].find((x) => x === c.req.query("approval"));
      // ?payment=open|pending|paid|failed|refunded|unpaid (= offen, ausstehend, fehlgeschlagen, abgelaufen, abgebrochen)
      const paymentFilter = ["open", "pending", "paid", "failed", "refunded", "unpaid"].find((x) => x === c.req.query("payment"));
      const ascending = since ? true : c.req.query("sort") === "asc";
      const order = ascending ? asc(schema.submissions.createdAt) : desc(schema.submissions.createdAt);
      const where = and(
        eq(schema.submissions.formId, form.id),
        ...workbenchFilter(c.get("user").id, { state, assignee }),
        paymentFilter
          ? paymentFilter === "unpaid"
            ? sql`exists (select 1 from payments pm where pm.submission_id = ${schema.submissions.id} and pm.status in ('open','pending','failed','expired','canceled'))`
            : paymentFilter === "refunded"
              ? sql`exists (select 1 from payments pm where pm.submission_id = ${schema.submissions.id} and pm.status in ('refunded','partially_refunded'))`
              : sql`exists (select 1 from payments pm where pm.submission_id = ${schema.submissions.id} and pm.status = ${paymentFilter})`
          : undefined,
        // ?approval=pending|query|approved|rejected|withdrawn|none
        approvalFilter ? (approvalFilter === "none" ? sql`not exists (select 1 from approvals a where a.submission_id = ${schema.submissions.id})` : sql`exists (select 1 from approvals a where a.submission_id = ${schema.submissions.id} and a.status = ${approvalFilter})`) : undefined,
        eq(schema.submissions.isTest, onlyTest),
        versionId ? eq(schema.submissions.versionId, versionId) : undefined,
        tag ? sql`${schema.submissions.tags} @> ${JSON.stringify([tag])}::jsonb` : undefined,
        since ? sql`${schema.submissions.createdAt} > ${since.toISOString()}::timestamptz` : undefined,
      );
      // Volltextsuche (?q=): über die lesbaren Werte (Optionstexte, Datum), Schlagwörter und URL-Parameter – serverseitig über alle Antworten.
      const q = (c.req.query("q") ?? "").trim().toLowerCase().slice(0, 200);
      let rows: Array<typeof schema.submissions.$inferSelect>;
      let n: { n: number } | undefined;
      if (q) {
        // Blockweise durchsuchen (feste Reihenfolge über Zeit + ID): Speicherbedarf bleibt auch bei großen Formularen klein.
        const defs = new Map<string, ReturnType<typeof indexForm>["fields"]>();
        const hits: string[] = [];
        const BATCH = 2000;
        const stable = ascending ? [asc(schema.submissions.createdAt), asc(schema.submissions.id)] : [desc(schema.submissions.createdAt), desc(schema.submissions.id)];
        // Keyset-Cursor als Text (Postgres speichert Mikrosekunden, JS-Dates nur Millisekunden).
        let after: { at: string; id: string } | null = null;
        for (;;) {
          const cursor = after ? (ascending ? sql`(${schema.submissions.createdAt}, ${schema.submissions.id}) > (${after.at}::timestamptz, ${after.id})` : sql`(${schema.submissions.createdAt}, ${schema.submissions.id}) < (${after.at}::timestamptz, ${after.id})`) : undefined;
          const page: Array<{ id: string; versionId: string; answers: unknown; other: unknown; hidden: unknown; tags: unknown; at: string }> = await db
            .select({ id: schema.submissions.id, versionId: schema.submissions.versionId, answers: schema.submissions.answers, other: schema.submissions.other, hidden: schema.submissions.hidden, tags: schema.submissions.tags, at: sql<string>`${schema.submissions.createdAt}::text` })
            .from(schema.submissions)
            .where(and(where, cursor))
            .orderBy(...stable)
            .limit(BATCH);
          const all = page;
          for (const r of all) {
            if (!defs.has(r.versionId)) {
              const [v] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, r.versionId));
              defs.set(r.versionId, indexForm(normalizeStored(v!.definition)).fields);
            }
            const answers = r.answers as Record<string, unknown>;
            const other = r.other as Record<string, string>;
            const hay = [
              ...defs.get(r.versionId)!.map((f) => formatAnswer(f, answers[f.id], other[f.id])),
              ...Object.values(r.hidden as Record<string, string>),
              ...((r.tags as string[] | null) ?? []),
              r.id,
            ]
              .join(" \u0001 ")
              .toLowerCase();
            if (hay.includes(q)) hits.push(r.id);
          }
          if (all.length < BATCH) break;
          const last: { id: string; at: string } = all[all.length - 1]!;
          after = { at: last.at, id: last.id };
        }
        const pageIds = hits.slice(offset, offset + limit);
        const found = pageIds.length ? await db.select().from(schema.submissions).where(inArray(schema.submissions.id, pageIds)) : [];
        rows = pageIds.map((id) => found.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => !!r);
        n = { n: hits.length };
      } else {
        rows = await db
          .select()
          .from(schema.submissions)
          .where(where)
          .orderBy(order)
          .limit(limit)
          .offset(offset);
  [n] = tag || since || versionId || onlyTest || state || assignee || approvalFilter || paymentFilter ? await db.select({ n: sql<number>`count(*)::int` }).from(schema.submissions).where(where) : [{ n: await countSubmissions(db, form.id) }];
      }
      // ?format=keyed: Antworten nach Feld-Key mit lesbaren Werten – wie im Webhook, ideal für n8n.
      if (c.req.query("format") === "keyed") {
        const versions = new Map<string, FormDefinition>();
        const items = [];
        for (const r of rows) {
          if (!versions.has(r.versionId)) {
            const [v] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, r.versionId));
            versions.set(r.versionId, normalizeStored(v!.definition));
          }
          const p = buildPayload("submission.created", form, r.versionId, versions.get(r.versionId)!, {
            id: r.id,
            createdAt: r.createdAt,
            status: r.status,
            endingId: r.endingId,
            answers: r.answers as Record<string, unknown>,
            other: r.other as Record<string, string>,
            hidden: r.hidden as Record<string, string>,
            variables: r.variables as Record<string, number | string>,
          });
          items.push({ ...p.submission, tags: r.tags, checkedInAt: r.checkedInAt });
        }
        return c.json({ items, total: Number(n?.n ?? 0) });
      }
      const appr = await approvalsFor(db, rows.map((r) => r.id));
      const pays = await paymentsFor(db, rows.map((r) => r.id));
      return c.json({ items: rows.map(({ manageTokenHash, ...r }) => ({ ...r, approval: appr.get(r.id) ?? null, payment: pays.get(r.id) ?? null })), total: Number(n?.n ?? 0) });
    });

    /** Alle verwendeten Schlagwörter eines Formulars (für Vorschläge und Filter). */
    admin.get("/forms/:id/tags", async (c) => {
      const form = await formFor(c, "responses");
      const res = await db.execute(
        sql`select t as tag, count(*)::int as n from ${schema.submissions}, jsonb_array_elements_text(${schema.submissions.tags}) t where ${schema.submissions.formId} = ${form.id} group by t order by n desc, t`,
      );
      const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as Array<{ tag: string; n: number }>;
      return c.json(rows.sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag, "de")));
    });

    admin.get("/forms/:id/submissions/:sid", async (c) => {
      const form = await formFor(c, "responses");
      const [sub] = await db.select().from(schema.submissions).where(and(eq(schema.submissions.id, c.req.param("sid")), eq(schema.submissions.formId, form.id)));
      if (!sub) throw new HttpError(404, uiText("Antwort nicht gefunden"));
      const [version] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, sub.versionId));
      const def = normalizeStored(version!.definition);
      const { manageTokenHash, ...rest } = sub;
      return c.json({
        submission: rest,
        definition: def,
        editable: indexForm(def).fields.filter((f) => TEAM_EDIT_CONTROLS.has(f.type)).map((f) => f.id),
        hasManageLink: !!manageTokenHash,
        ...(await submissionDetail(db, sub.id)),
      });
    });

    /** Antwort als PDF (Antwortkopie); `?template=1` nutzt die Vorlage aus der Bestätigung. */
    admin.get("/forms/:id/submissions/:sid/pdf", async (c) => {
      const form = await formFor(c, "responses");
      const [sub] = await db.select().from(schema.submissions).where(and(eq(schema.submissions.id, c.req.param("sid")), eq(schema.submissions.formId, form.id)));
      if (!sub) throw new HttpError(404, uiText("Antwort nicht gefunden"));
      const [version] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, sub.versionId));
      const def = normalizeStored(version!.definition);
      const pdf = Automations.parse(form.automations ?? {}).confirmation.pdf;
      const useTemplate = c.req.query("template") === "1" && pdf.enabled;
      const bytes = await renderSubmissionPdf(def, sub, useTemplate ? pdf : undefined);
      await audit(c, "submission.pdf", { type: "form", id: form.id, label: form.title }, { submission: sub.id });
      return pdfResponse(c, bytes, pdfFileName(def.title, sub.createdAt, useTemplate ? pdf.fileName : undefined));
    });

    admin.patch("/forms/:id/submissions/:sid", async (c) => {
      const user = c.get("user");
      const form = await formFor(c, "edit");
      const body = (await json(c)) as { answers?: Record<string, unknown>; revision?: unknown };
      if (!body?.answers || typeof body.answers !== "object") throw new HttpError(400, uiText("Änderungen fehlen"));
      await audit(c, "submission.edit", { type: "form", id: form.id, label: form.title }, undefined);
      const baseRevision = typeof body.revision === "number" ? body.revision : undefined;
      const { removedFiles, ...res } = await editSubmission(db, { formId: form.id, submissionId: c.req.param("sid"), userId: user.id, changes: body.answers, source: "team", ...(baseRevision !== undefined ? { baseRevision } : {}) });
      for (const key of removedFiles) await storage.remove(key).catch(() => {});
      return c.json({ ok: true, ...res });
    });

    /** Verwaltungslink (Storno/Selbstbearbeitung) einer Antwort sperren – z. B. wenn er weitergegeben wurde. */
    admin.post("/forms/:id/submissions/:sid/revoke-link", async (c) => {
      const form = await formFor(c, "edit");
      const [row] = await db
        .update(schema.submissions)
        .set({ manageTokenHash: null })
        .where(and(eq(schema.submissions.id, c.req.param("sid")), eq(schema.submissions.formId, form.id)))
        .returning({ id: schema.submissions.id });
      if (!row) throw new HttpError(404, uiText("Antwort nicht gefunden"));
      await audit(c, "submission.revoke_link", { type: "submission", id: row.id });
      return c.json({ ok: true });
    });

    admin.put("/forms/:id/submissions/:sid/tags", async (c) => {
      const user = c.get("user");
      const form = await formFor(c, "edit");
      const tags = cleanTags(((await json(c)) as { tags?: unknown })?.tags);
      const [row] = await db
        .update(schema.submissions)
        .set({ tags })
        .where(and(eq(schema.submissions.id, c.req.param("sid")), eq(schema.submissions.formId, form.id)))
        .returning({ id: schema.submissions.id });
      if (!row) throw new HttpError(404, uiText("Antwort nicht gefunden"));
      return c.json({ ok: true, tags });
    });

    admin.post("/forms/:id/submissions/:sid/notes", async (c) => {
      const user = c.get("user");
      const form = await formFor(c, "responses");
      const text = String(((await json(c)) as { text?: unknown })?.text ?? "").trim().slice(0, 5000);
      if (!text) throw new HttpError(400, uiText("Notiz ist leer"));
      const [sub] = await db.select({ id: schema.submissions.id }).from(schema.submissions).where(and(eq(schema.submissions.id, c.req.param("sid")), eq(schema.submissions.formId, form.id)));
      if (!sub) throw new HttpError(404, uiText("Antwort nicht gefunden"));
      await db.insert(schema.submissionNotes).values({ id: newId(), submissionId: sub.id, userId: user.id, text });
      return c.json({ ok: true, ...(await submissionDetail(db, sub.id)) }, 201);
    });

    admin.delete("/forms/:id/submissions/:sid/notes/:nid", async (c) => {
      const user = c.get("user");
      const form = await formFor(c, "responses");
      const [note] = await db
        .select({ id: schema.submissionNotes.id, userId: schema.submissionNotes.userId })
        .from(schema.submissionNotes)
        .innerJoin(schema.submissions, eq(schema.submissions.id, schema.submissionNotes.submissionId))
        .where(and(eq(schema.submissionNotes.id, c.req.param("nid")), eq(schema.submissions.formId, form.id)));
      if (!note) throw new HttpError(404, uiText("Notiz nicht gefunden"));
      // Eigene Notizen löschen alle Bearbeitenden, fremde nur Inhaber*innen.
      if (note.userId !== user.id && user.role !== "admin") throw new HttpError(403, uiText("Nur eigene Notizen können gelöscht werden."));
      await db.delete(schema.submissionNotes).where(eq(schema.submissionNotes.id, note.id));
      return c.json({ ok: true });
    });

    admin.delete("/forms/:id/submissions/:sid", async (c) => {
      const user = c.get("user");
      const form = await formFor(c, "edit");
      // Gelöschte bestätigte Anmeldungen geben ihren Platz frei – Warteliste rückt nach.
      const [existing] = await db.select({ status: schema.submissions.status }).from(schema.submissions).where(and(eq(schema.submissions.id, c.req.param("sid")), eq(schema.submissions.formId, form.id)));
      if (existing?.status === "confirmed") await cancelSubmission(db, c.req.param("sid"), { userId: user.id });
      const fileRows = await db.select({ key: schema.files.storageKey }).from(schema.files).where(eq(schema.files.submissionId, c.req.param("sid")));
      await db.delete(schema.submissions).where(and(eq(schema.submissions.id, c.req.param("sid")), eq(schema.submissions.formId, form.id)));
      for (const f of fileRows) await storage.remove(f.key);
      await audit(c, "submission.delete", { type: "form", id: form.id, label: form.title }, undefined);
      return c.json({ ok: true });
    });

    /** Verwaltung: Anmeldung stornieren (Warteliste rückt nach). */
    admin.post("/forms/:id/submissions/:sid/cancel", async (c) => {
      const user = c.get("user");
      const form = await formFor(c, "edit");
      const [row] = await db.select({ id: schema.submissions.id }).from(schema.submissions).where(and(eq(schema.submissions.id, c.req.param("sid")), eq(schema.submissions.formId, form.id)));
      if (!row) throw new HttpError(404, uiText("Antwort nicht gefunden"));
      return c.json({ ok: true, ...(await cancelSubmission(db, row.id, { userId: user.id })) });
    });

    admin.get("/forms/:id/export.xlsx", async (c) => {
      const form = await formFor(c, "responses");
      const name = `${form.slug}-antworten-${new Date().toISOString().slice(0, 10)}.xlsx`;
      await audit(c, "form.export", { type: "form", id: form.id, label: form.title }, { format: "xlsx" });
      // Als Datenstrom: große Exporte brauchen so kaum Speicher. Bricht er ab, endet der Download mit Fehler.
      const out = new PassThrough();
      exportXlsx(db, { id: form.id, title: form.title }, out).catch((e) => {
        console.error("[export] Excel fehlgeschlagen", e);
        out.destroy(e instanceof Error ? e : new Error(String(e)));
      });
      return c.body(Readable.toWeb(out) as ReadableStream, 200, {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      });
    });

    admin.get("/forms/:id/export.csv", async (c) => {
      const form = await formFor(c, "responses");
      const name = `${form.title.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "antworten"}.csv`;
      await audit(c, "form.export", { type: "form", id: form.id, label: form.title }, { format: "csv" });
      // Blockweise als Datenstrom (siehe exportCsv).
      const csv = Readable.toWeb(Readable.from(exportCsv(db, form.id), { objectMode: false })) as ReadableStream;
      return c.body(csv, 200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="antworten.csv"; filename*=UTF-8''${encodeURIComponent(name)}`,
      });
    });
}
