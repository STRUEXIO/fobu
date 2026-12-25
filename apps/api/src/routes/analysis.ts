import { uiText } from "../uiLanguage";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { limiter, ttlCache } from "../limiter";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { indexForm, createSummary, summaryAggregatesOnly, versionedColumns } from "@fobu/engine";
import { type Env, json, type RouteCtx } from "./shared";
import { newShareToken, publicSummary, type ShareOptions } from "../shares";
import { type AccessContext, formLevel, rank } from "../permissions";
import { issueAccessToken, verifyAccessToken } from "../access";
import { hashPassword, verifyPassword } from "../auth";
import type { Config } from "../config";
import { type Db, schema } from "../db/client";
import { newId } from "../ids";
import { rateLimit } from "../ratelimit";
import { formStats, getFormForWorkspace, HttpError, realSubmission, normalizeStored } from "../services";
import { Automations, type FormDefinition } from "@fobu/schema";
import type { Mailer } from "../mail";
import { type AiClient } from "../ai/client";
import { summarizeTexts } from "../ai/summarize";

/*
 * Auswertung: Zusammenfassung je Frage, Segmente, Vergleich, Kennzahlen, geteilte Ergebnisse,
 * KI-Zusammenfassung von Freitexten und Probebericht. Antworten werden blockweise gelesen.
 */
export function analysisModule(deps: { db: Db; config: Config; mailer: Mailer | undefined; ai: AiClient; ipKey: RouteCtx["ipKey"]; audit: RouteCtx["audit"] }) {
  const { db, config, mailer, ai, ipKey, audit } = deps;
  // Höchstens zwei Auswertungen gleichzeitig je Prozess (Speicher); geteilte Ergebnisse 30 s zwischengespeichert.
  const heavy = limiter(2);
  const sharedResults = ttlCache<Record<string, unknown>>(30_000);

  /**
   * Definition (inkl. Fragen älterer Versionen) und Filter für Auswertungen. Die Antworten selbst
   * kommen blockweise über `summaryRows` – auch bei sehr vielen Antworten bleibt der Speicher klein.
   */
  async function summaryContext(workspaceId: string, formId: string, q: Record<string, string>) {
    const form = await getFormForWorkspace(db, workspaceId, formId);
    const [published] = form.publishedVersionId
      ? await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, form.publishedVersionId))
      : [];
    const current = normalizeStored(published?.definition ?? form.draft);
    // Fragen, die es nur in älteren Versionen gab, hinten anhängen – ihre Antworten bleiben auswertbar.
    const versionRows = await db
      .select({ id: schema.formVersions.id, version: schema.formVersions.version, definition: schema.formVersions.definition })
      .from(schema.formVersions)
      .where(and(eq(schema.formVersions.formId, form.id), sql`${schema.formVersions.version} > 0`));
    const removed = versionedColumns(versionRows.map((v) => ({ ...v, definition: normalizeStored(v.definition) })), current)
      .filter((col) => !col.current)
      .map((col) => col.field);
    const removedIds = new Set(removed.map((f) => f.id));
    const def: FormDefinition = removed.length ? { ...current, pages: [...current.pages, { id: "__removed", blocks: removed, rules: [] }] } : current;
    const statuses = (q.status ?? "confirmed,waitlist").split(",").filter((x) => ["confirmed", "waitlist", "cancelled"].includes(x));
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const where = and(
      eq(schema.submissions.formId, form.id),
      realSubmission(),
      statuses.length ? inArray(schema.submissions.status, statuses) : undefined,
      q.from && day.test(q.from) ? sql`${schema.submissions.createdAt} >= (${q.from}::date)::timestamp at time zone 'Europe/Berlin'` : undefined,
      q.to && day.test(q.to) ? sql`${schema.submissions.createdAt} < ((${q.to}::date + 1)::timestamp at time zone 'Europe/Berlin')` : undefined,
    );
    const idx = indexForm(def);
    // Segmente nur über Auswahlantworten – mit Freitext/E-Mail ließe sich sonst prüfen, ob eine bestimmte Person geantwortet hat.
    const segField = q.field ? idx.fieldById.get(q.field) : undefined;
    if (q.field && q.value !== undefined && (!segField || !("choices" in segField || segField.type === "yes_no"))) throw new HttpError(400, uiText("Segmente gehen nur nach Auswahlfragen."));
    const matches = (r: { answers: Record<string, unknown>; hidden: Record<string, string> }, field: string | undefined, value: string | undefined, hidden: string | undefined, hvalue: string | undefined) => {
      if (hidden && hvalue !== undefined && r.hidden[hidden] !== hvalue) return false;
      const f = field ? idx.fieldById.get(field) : undefined;
      if (!f || value === undefined) return true;
      const v = r.answers[f.id];
      if (f.type === "yes_no") return (v === true ? "yes" : v === false ? "no" : "") === value;
      return Array.isArray(v) ? v.includes(value) : v === value;
    };
    return { def, idx, matches, removedIds, where, q };
  }

  type SummaryRow = { createdAt: Date; answers: Record<string, unknown>; other: Record<string, string>; hidden: Record<string, string> };

  /** Gefilterte Antworten zeitlich aufsteigend, blockweise über einen Keyset-Cursor. */
  async function* summaryRows(ctx: Awaited<ReturnType<typeof summaryContext>>, size = 2000): AsyncGenerator<SummaryRow[]> {
    let after: { at: string; id: string } | null = null;
    for (;;) {
      const rows: Array<{ id: string; cursor: string; createdAt: Date; answers: unknown; other: unknown; hidden: unknown }> = await db
        .select({ id: schema.submissions.id, cursor: sql<string>`${schema.submissions.createdAt}::text`, createdAt: schema.submissions.createdAt, answers: schema.submissions.answers, other: schema.submissions.other, hidden: schema.submissions.hidden })
        .from(schema.submissions)
        .where(and(ctx.where, after ? sql`(${schema.submissions.createdAt}, ${schema.submissions.id}) > (${after.at}::timestamptz, ${after.id})` : undefined))
        .orderBy(asc(schema.submissions.createdAt), asc(schema.submissions.id))
        .limit(size);
      if (!rows.length) return;
      yield rows
        .map((r) => ({ createdAt: r.createdAt, answers: r.answers as Record<string, unknown>, other: r.other as Record<string, string>, hidden: r.hidden as Record<string, string> }))
        .filter((r) => ctx.matches(r, ctx.q.field, ctx.q.value, ctx.q.hidden, ctx.q.hvalue));
      if (rows.length < size) return;
      const last = rows[rows.length - 1]!;
      after = { at: last.cursor, id: last.id };
    }
  }

  /** Auswertung im Strom aufbauen. */
  async function streamSummary(ctx: Awaited<ReturnType<typeof summaryContext>>, def: FormDefinition = ctx.def) {
    const s = createSummary(def);
    for await (const batch of summaryRows(ctx)) for (const r of batch) s.add(r);
    return s.result();
  }

  /** Fragen aus älteren Versionen kennzeichnen; ohne Antworten im Zeitraum weglassen. */
  const markRemoved = <T extends { fields: Array<{ fieldId: string; answered: number }> }>(s: T, removedIds: Set<string>): T => ({
    ...s,
    fields: s.fields.filter((f) => !removedIds.has(f.fieldId) || f.answered > 0).map((f) => (removedIds.has(f.fieldId) ? { ...f, removed: true } : f)),
  });

  function registerPublic(pub: Hono<Env>) {
    /* Geteilte Ergebnisse (nur Zusammenfassungen, keine Einzelantworten) */
    const loadShare = async (token: string) => {
      if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) throw new HttpError(404, uiText("Link ungültig"));
      const [share] = await db.select().from(schema.resultShares).where(eq(schema.resultShares.token, token)).limit(1);
      if (!share || (share.expiresAt && share.expiresAt < new Date())) throw new HttpError(404, uiText("Dieser Ergebnis-Link ist ungültig oder abgelaufen."));
      return share;
    };

    pub.get("/results/:token", rateLimit({ perMinute: 60, key: ipKey }), async (c) => {
      const share = await loadShare(c.req.param("token"));
      const [form] = await db.select().from(schema.forms).where(eq(schema.forms.id, share.formId));
      const [version] = form!.publishedVersionId ? await db.select().from(schema.formVersions).where(eq(schema.formVersions.id, form!.publishedVersionId)) : [];
      const def = normalizeStored(version?.definition ?? form!.draft);
      c.header("Cache-Control", "no-store");
      c.header("X-Robots-Tag", "noindex");
      const title = share.title || def.title;
      if (share.passwordHash && !verifyAccessToken(config.SESSION_SECRET, `share:${share.id}`, c.req.header("x-fobu-access"))) {
        return c.json({ passwordRequired: true, title, theme: def.theme }, 401);
      }
      const opts = (share.options ?? {}) as ShareOptions;
      await db.update(schema.resultShares).set({ views: sql`${schema.resultShares.views} + 1` }).where(eq(schema.resultShares.id, share.id));
      // Viele Aufrufe derselben Seite (z. B. Link im Newsletter): höchstens alle 30 s neu rechnen.
      const result = await sharedResults(`${share.id}:${form!.publishedVersionId}`, () =>
        heavy(async () => {
          const ctx = await summaryContext(form!.workspaceId, form!.id, { ...(opts.from ? { from: opts.from } : {}), ...(opts.to ? { to: opts.to } : {}) });
          return { generatedAt: new Date().toISOString(), ...publicSummary(await streamSummary(ctx, def), opts) };
        }),
      );
      return c.json({ title, theme: def.theme, period: { from: opts.from ?? null, to: opts.to ?? null }, ...result });
    });

    pub.post("/results/:token/unlock", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
      const share = await loadShare(c.req.param("token"));
      const pw = ((await json(c)) as { password?: unknown })?.password;
      if (share.passwordHash && (typeof pw !== "string" || !(await verifyPassword(pw, share.passwordHash)))) throw new HttpError(403, uiText("Das Passwort stimmt nicht."));
      return c.json({ token: issueAccessToken(config.SESSION_SECRET, `share:${share.id}`) });
    });

  }

  function registerAdmin(admin: Hono<Env>, { formFor, accessOf }: { formFor: RouteCtx["formFor"]; accessOf: (c: Context<Env>) => Promise<AccessContext> }) {
    /**
     * Auswertung je Frage. Filter: status (Standard: alles außer storniert), from/to (YYYY-MM-DD, Europe/Berlin),
     * Segment: field + value, Herkunft: hidden + hvalue.
     */
    /** Mit „Ansehen“ nur Zusammenfassungen – keine einzelnen Freitexte. */
    const onlyAggregates = async (c: Context<Env>) => {
      const form = await formFor(c, "view");
      return rank(formLevel(await accessOf(c), form)) < rank("responses");
    };

    admin.get("/forms/:id/summary", async (c) => {
      const agg = await onlyAggregates(c);
      const s = await heavy(async () => {
        const ctx = await summaryContext(c.get("user").workspaceId, c.req.param("id"), c.req.query());
        return markRemoved(await streamSummary(ctx), ctx.removedIds);
      });
      return c.json(agg ? summaryAggregatesOnly(s) : s);
    });

    /** Vergleich: dieselbe Auswertung je Gruppe (Optionen einer Frage oder Werte eines URL-Parameters, max. 6). */
    admin.get("/forms/:id/summary/compare", async (c) => {
      const agg = await onlyAggregates(c);
      const q = c.req.query();
      return heavy(async () => {
        const ctx = await summaryContext(c.get("user").workspaceId, c.req.param("id"), q);
        const { def, idx, matches, removedIds } = ctx;
        const [kind, ref] = (q.by ?? "").split(/:(.*)/s) as [string, string | undefined];
        let groups: Array<{ key: string; label: string }> = [];
        if (kind === "field" && ref) {
          const f = idx.fieldById.get(ref);
          if (f && "choices" in f) groups = f.choices.map((ch) => ({ key: ch.id, label: ch.label }));
          else if (f?.type === "yes_no") groups = [{ key: "yes", label: uiText("Ja") }, { key: "no", label: uiText("Nein") }];
        } else if (kind === "hidden" && ref) {
          const counts = new Map<string, number>();
          for await (const batch of summaryRows(ctx)) for (const s of batch) if (s.hidden[ref]) counts.set(s.hidden[ref]!, (counts.get(s.hidden[ref]!) ?? 0) + 1);
          groups = [...counts].sort((a, b) => b[1] - a[1]).map(([v]) => ({ key: v, label: v }));
        }
        if (!groups.length) throw new HttpError(400, uiText("Vergleich nur nach Auswahlfragen oder URL-Parametern möglich."));
        // Ein Durchlauf, je Gruppe eine eigene Auswertung (eine Antwort kann bei Mehrfachauswahl in mehreren landen).
        const parts = groups.slice(0, 6).map((g) => ({ g, s: createSummary(def) }));
        for await (const batch of summaryRows(ctx))
          for (const r of batch) for (const p of parts) if (kind === "field" ? matches(r, ref, p.g.key, undefined, undefined) : r.hidden[ref!] === p.g.key) p.s.add(r);
        const result = parts.map(({ g, s }) => {
          const sum = markRemoved(s.result(), removedIds);
          return { key: g.key, label: g.label, summary: agg ? summaryAggregatesOnly(sum) : sum };
        });
        return c.json({ by: q.by, groups: result, truncated: groups.length > 6 });
      });
    });

    admin.get("/forms/:id/stats", async (c) => {
      const form = await formFor(c, "view");
      return c.json(await formStats(db, form.id));
    });

    /* ------------------------- Ergebnisse teilen ------------------------- */

    admin.get("/forms/:id/shares", async (c) => {
      const form = await formFor(c, "manage");
      const rows = await db.select().from(schema.resultShares).where(eq(schema.resultShares.formId, form.id)).orderBy(desc(schema.resultShares.createdAt));
      return c.json(rows.map(({ passwordHash, ...r }) => ({ ...r, passwordProtected: !!passwordHash, url: `${config.PUBLIC_BASE_URL}/r/${r.token}` })));
    });

    admin.post("/forms/:id/shares", async (c) => {
      const user = c.get("user");
      const form = await formFor(c, "manage");
      const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
      const body = z
        .object({
          title: z.string().trim().max(200).optional(),
          includeText: z.boolean().default(false),
          fieldIds: z.array(z.string().max(64)).max(200).optional(),
          from: day.optional(),
          to: day.optional(),
          password: z.string().min(4).max(200).optional(),
          expiresInDays: z.number().int().min(1).max(3650).optional(),
        })
        .safeParse(await json(c));
      if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
      const b = body.data;
      const token = newShareToken();
      const [row] = await db
        .insert(schema.resultShares)
        .values({
          id: newId(),
          formId: form.id,
          token,
          title: b.title || null,
          options: { includeText: b.includeText, ...(b.fieldIds ? { fieldIds: b.fieldIds } : {}), ...(b.from ? { from: b.from } : {}), ...(b.to ? { to: b.to } : {}) },
          passwordHash: b.password ? await hashPassword(b.password) : null,
          expiresAt: b.expiresInDays ? new Date(Date.now() + b.expiresInDays * 864e5) : null,
          createdBy: user.id,
        })
        .returning();
      const { passwordHash, ...rest } = row!;
      return c.json({ ...rest, passwordProtected: !!passwordHash, url: `${config.PUBLIC_BASE_URL}/r/${token}` }, 201);
    });

    admin.delete("/forms/:id/shares/:sid", async (c) => {
      const user = c.get("user");
      const form = await formFor(c, "manage");
      await db.delete(schema.resultShares).where(and(eq(schema.resultShares.id, c.req.param("sid")), eq(schema.resultShares.formId, form.id)));
      return c.json({ ok: true });
    });

    /** Freitext-Antworten einer Frage zu Themen bündeln (mit denselben Filtern wie die Auswertung). */
    admin.post("/forms/:id/ai/summarize", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
      await formFor(c, "responses");
      const body = z.object({ fieldId: z.string().min(1).max(64) }).safeParse(await json(c));
      if (!body.success) throw new HttpError(400, uiText("Frage angeben"));
      const ctx = await summaryContext(c.get("user").workspaceId, c.req.param("id"), c.req.query());
      const { idx, def } = ctx;
      const field = idx.fieldById.get(body.data.fieldId);
      if (!field || !["short_text", "long_text"].includes(field.type)) throw new HttpError(400, uiText("Zusammenfassen geht nur bei Textfragen."));
      // Nur die Texte dieser Frage sammeln, neueste zuerst.
      const texts = await heavy(async () => {
        const out: string[] = [];
        for await (const batch of summaryRows(ctx)) for (const s of batch) if (typeof s.answers[field.id] === "string" && (s.answers[field.id] as string).trim().length > 0) out.push(s.answers[field.id] as string);
        return out.reverse();
      });
      return c.json(await summarizeTexts(ai, { question: field.label, texts, context: def.title }));
    });

    /** Probebericht der letzten 30 Tage an die eingetragenen Empfänger (oder an mich). */
    admin.post("/forms/:id/report/test", rateLimit({ perMinute: 5, key: ipKey }), async (c) => {
      const user = c.get("user");
      const form = await formFor(c, "manage");
      const recipients = Automations.parse(form.automations ?? {}).report.to;
      const day = (n: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date(Date.now() - n * 864e5));
      const period = { from: day(29), to: day(0), label: uiText("Letzte 30 Tage"), prevFrom: day(59), prevTo: day(30) };
      await db.insert(schema.jobs).values({ id: newId(), type: "email", payload: { type: "email", kind: "report", formId: form.id, period, to: recipients.length ? recipients : [user.email] } });
      return c.json({ ok: true, to: recipients.length ? recipients : [user.email], mailConfigured: mailer?.configured ?? false });
    });

  }

  return { registerPublic, registerAdmin, summaryContext, summaryRows, streamSummary };
}
