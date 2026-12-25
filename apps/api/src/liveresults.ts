import { uiText } from "./uiLanguage";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { and, eq, inArray } from "drizzle-orm";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { type Field, type FieldOf, type FormDefinition } from "@fobu/schema";
import { formatAnswer, formatPollOption, localize, pollVotes, publicResultFields, summarize } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import type { SessionUser } from "./auth";
import type { Config } from "./config";
import type { Level } from "./permissions";
import { HttpError, normalizeStored } from "./services";

/**
 * Ergebnisse für Teilnehmende (wie bei Rallly): anonyme Zusammenfassung oder Antworten je Person.
 * Zugang nach dem Absenden über ein signiertes Token (Antwort-ID + HMAC, nichts gespeichert) –
 * aus der Antwort auf das Absenden, der Bestätigungsmail und dem Verwaltungslink.
 * Mit „schon vor dem Abstimmen“ zusätzlich offen über die veröffentlichte Fassung.
 */

type Form = typeof schema.forms.$inferSelect;
type Env = { Variables: { user: SessionUser } };

const mac = (secret: string, id: string) => createHmac("sha256", secret).update(`results:${id}`).digest("base64url").slice(0, 32);
export const resultsToken = (secret: string, submissionId: string) => `${submissionId}.${mac(secret, submissionId)}`;
export function verifyResultsToken(secret: string, token: string): string | null {
  const [id, sig] = token.split(".");
  if (!id || !sig || !/^[A-Za-z0-9_-]{4,64}$/.test(id)) return null;
  const want = Buffer.from(mac(secret, id));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}

export const resultsEnabled = (def: FormDefinition) => def.settings.publicResults.mode !== "off";
export const resultsUrl = (config: Config, slug: string, submissionId: string) => `${config.PUBLIC_BASE_URL}/f/${slug}/ergebnisse#${resultsToken(config.SESSION_SECRET, submissionId)}`;

const MAX_PEOPLE = 500;

/** Was die Übersicht pro Frage zeigt (Terminumfragen mit Terminen für die Tabelle). */
function fieldMeta(f: Field, lang: string) {
  const base = { fieldId: f.id, label: f.label, type: f.type };
  if (f.type === "poll") return { ...base, allowMaybe: f.allowMaybe, options: f.options.map((o) => ({ id: o.id, label: formatPollOption(o, lang), date: o.date, start: o.start, end: o.end, optionLabel: o.label })) };
  return base;
}

export async function buildPublicResults(db: Db, form: Form, opts: { viewerSubmissionId?: string; lang?: string }) {
  if (!form.publishedVersionId) throw new HttpError(404, uiText("Formular nicht gefunden"));
  const [version] = await db.select().from(schema.formVersions).where(eq(schema.formVersions.id, form.publishedVersionId));
  if (!version) throw new HttpError(404, uiText("Formular nicht gefunden"));
  const base = normalizeStored(version.definition);
  const lang = opts.lang && [base.settings.language, ...base.settings.languages].includes(opts.lang) ? opts.lang : base.settings.language;
  const def = localize(base, lang);
  const pr = def.settings.publicResults;
  if (pr.mode === "off") throw new HttpError(404, uiText("Für dieses Formular sind keine Ergebnisse freigegeben."));

  const rows = await db
    .select({ id: schema.submissions.id, answers: schema.submissions.answers, createdAt: schema.submissions.createdAt })
    .from(schema.submissions)
    .where(and(eq(schema.submissions.formId, form.id), eq(schema.submissions.isTest, false), inArray(schema.submissions.status, ["confirmed", "waitlist"])))
    .orderBy(schema.submissions.createdAt);
  const fields = publicResultFields(def);
  const decisions = await db.select({ fieldId: schema.pollDecisions.fieldId, optionId: schema.pollDecisions.optionId }).from(schema.pollDecisions).where(eq(schema.pollDecisions.formId, form.id));
  const out = {
    title: def.title,
    theme: def.theme,
    lang,
    mode: pr.mode,
    total: rows.length,
    minResponses: pr.minResponses,
    decisions: Object.fromEntries(decisions.map((d) => [d.fieldId, d.optionId])),
    fields: fields.map((f) => fieldMeta(f, lang)),
  };
  // Anonym erst ab der Mindestzahl – sonst ließe sich zurückrechnen, wer was gewählt hat.
  if (pr.mode === "summary" && rows.length < pr.minResponses) return { ...out, tooFew: true as const };

  const shown = new Set(fields.map((f) => f.id));
  const summary = summarize(
    def,
    rows.map((r) => ({ createdAt: r.createdAt, answers: Object.fromEntries(Object.entries(r.answers as Record<string, unknown>).filter(([k]) => shown.has(k))) })),
  );
  const summaries = summary.fields
    .filter((s) => shown.has(s.fieldId) && s.kind !== "text")
    // Freitexte („Sonstiges: …“) nie anonym herausgeben – sie verraten oft, wer geantwortet hat.
    .map((s) => (s.kind === "choice" ? { ...s, otherTexts: [] } : s));

  if (pr.mode === "summary") return { ...out, summaries };

  const nameField = pr.nameFieldId ? def.pages.flatMap((p) => p.blocks).find((b) => b.id === pr.nameFieldId) : undefined;
  const people = rows.slice(-MAX_PEOPLE).map((r, i) => {
    const a = r.answers as Record<string, unknown>;
    const rawName = nameField && "type" in nameField && nameField.id in a ? formatAnswer(nameField as Field, a[nameField.id]) : "";
    return {
      name: rawName.trim().slice(0, 80) || uiText("Person {0}", rows.length > MAX_PEOPLE ? rows.length - MAX_PEOPLE + i + 1 : i + 1),
      own: r.id === opts.viewerSubmissionId,
      answers: Object.fromEntries(
        fields
          .filter((f) => a[f.id] !== undefined)
          .map((f) => [f.id, f.type === "poll" ? pollVotes(f as FieldOf<"poll">, a[f.id]) : formatAnswer(f, a[f.id])]),
      ),
    };
  });
  return { ...out, summaries, people, truncated: rows.length > MAX_PEOPLE };
}

export function registerLiveResultPublicRoutes(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pub: Hono<any>,
  d: { db: Db; config: Config; rateLimited: MiddlewareHandler; requireAccess: (versionId: string, token: string | undefined) => Promise<unknown> },
) {
  const { db, config } = d;
  const noStore = (c: Context) => c.header("Cache-Control", "no-store");

  /** Nach dem Absenden (Token aus Antwort, Mail oder Verwaltungslink). */
  pub.get("/live-results/:token", d.rateLimited, async (c) => {
    const sid = verifyResultsToken(config.SESSION_SECRET, c.req.param("token"));
    if (!sid) throw new HttpError(404, uiText("Dieser Link ist ungültig."));
    const [row] = await db
      .select({ form: schema.forms, status: schema.submissions.status })
      .from(schema.submissions)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.submissions.formId))
      .where(eq(schema.submissions.id, sid));
    if (!row) throw new HttpError(404, uiText("Diese Antwort gibt es nicht mehr."));
    noStore(c);
    return c.json({ ...(await buildPublicResults(db, row.form, { viewerSubmissionId: sid, lang: c.req.query("lang") })), slug: row.form.slug });
  });

  /** Vor dem Abstimmen – nur wenn ausdrücklich freigegeben und das Formular online ist. */
  pub.get("/versions/:id/live-results", d.rateLimited, async (c) => {
    const [row] = await db.select({ form: schema.forms }).from(schema.formVersions).innerJoin(schema.forms, eq(schema.forms.id, schema.formVersions.formId)).where(eq(schema.formVersions.id, c.req.param("id")));
    if (!row || row.form.publishedVersionId !== c.req.param("id") || !["live", "closed"].includes(row.form.status)) throw new HttpError(404, uiText("Nicht gefunden"));
    const [v] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, c.req.param("id")));
    const def = normalizeStored(v!.definition);
    if (!def.settings.publicResults.beforeSubmit) throw new HttpError(404, uiText("Nicht gefunden"));
    await d.requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
    noStore(c);
    return c.json(await buildPublicResults(db, row.form, { lang: c.req.query("lang") }));
  });
}

/* ---------- Terminumfrage: Termin festlegen (Team) ---------- */

type Audit = (c: Context<Env>, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown) => Promise<void>;

export function registerPollRoutes(admin: Hono<Env>, d: { db: Db; formFor: (c: Context<Env>, need: Level) => Promise<Form>; audit: Audit; json: (c: Context<Env>) => Promise<unknown> }) {
  const { db, formFor, audit, json } = d;

  const pollField = async (form: Form, fieldId: string) => {
    const ids = [form.publishedVersionId].filter((x): x is string => !!x);
    const [v] = ids.length ? await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, ids[0]!)) : [];
    const def = normalizeStored(v?.definition ?? form.draft);
    const f = def.pages.flatMap((p) => p.blocks).find((b) => b.id === fieldId);
    if (!f || f.type !== "poll") throw new HttpError(404, uiText("Terminumfrage nicht gefunden"));
    return { def, field: f as FieldOf<"poll"> };
  };

  admin.get("/forms/:id/poll-decisions", async (c) => {
    const form = await formFor(c, "view");
    const rows = await db.select().from(schema.pollDecisions).where(eq(schema.pollDecisions.formId, form.id));
    return c.json(rows.map((r) => ({ fieldId: r.fieldId, optionId: r.optionId, message: r.message, createdAt: r.createdAt, notifiedAt: r.notifiedAt })));
  });

  admin.put("/forms/:id/poll-decisions/:fieldId", async (c) => {
    const form = await formFor(c, "edit");
    const body = z.object({ optionId: z.string().min(1).max(64), notify: z.boolean().default(false), message: z.string().max(2000).optional() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    const { field, def } = await pollField(form, c.req.param("fieldId"));
    const option = field.options.find((o) => o.id === body.data.optionId);
    if (!option) throw new HttpError(400, uiText("Diesen Termin gibt es in der Umfrage nicht."));
    const user = c.get("user");
    let notified = 0;
    await db.transaction(async (tx) => {
      await tx.delete(schema.pollDecisions).where(and(eq(schema.pollDecisions.formId, form.id), eq(schema.pollDecisions.fieldId, field.id)));
      const id = newId();
      await tx.insert(schema.pollDecisions).values({ id, formId: form.id, fieldId: field.id, optionId: option.id, message: body.data.message?.trim() || null, decidedBy: user.id, notifiedAt: body.data.notify ? new Date() : null });
      if (body.data.notify) {
        const subs = await tx
          .select({ id: schema.submissions.id })
          .from(schema.submissions)
          .where(and(eq(schema.submissions.formId, form.id), eq(schema.submissions.isTest, false), inArray(schema.submissions.status, ["confirmed", "waitlist"])));
        if (subs.length) await tx.insert(schema.jobs).values(subs.map((s) => ({ id: newId(), type: "poll", payload: { type: "poll", kind: "decided", formId: form.id, submissionId: s.id, decisionId: id } })));
        notified = subs.length;
      }
    });
    await audit(c, "poll.decide", { type: "form", id: form.id, label: formatPollOption(option, def.settings.language) }, { fieldId: field.id, notify: body.data.notify });
    return c.json({ fieldId: field.id, optionId: option.id, notified });
  });

  admin.delete("/forms/:id/poll-decisions/:fieldId", async (c) => {
    const form = await formFor(c, "edit");
    await db.delete(schema.pollDecisions).where(and(eq(schema.pollDecisions.formId, form.id), eq(schema.pollDecisions.fieldId, c.req.param("fieldId"))));
    await audit(c, "poll.undecide", { type: "form", id: form.id }, { fieldId: c.req.param("fieldId") });
    return c.json({ ok: true });
  });
}
