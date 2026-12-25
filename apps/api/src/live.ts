import { uiText } from "./uiLanguage";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { Field, FormDefinition } from "@fobu/schema";
import { correctChoices, formatAnswer, isCorrect, isLiveEnabled, isLiveQuiz, type LiveState, liveQuestions, localize, quizPoints, summarize, validateAnswer, wordCloud } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import type { SessionUser } from "./auth";
import type { Level } from "./permissions";
import { HttpError, normalizeStored } from "./services";

/**
 * Live-Abstimmung (Beamer): Teilnehmende antworten am Handy, die Moderation schaltet Fragen weiter,
 * der Beamer zeigt live Diagramme, Wortwolke, Pinnwand oder beim Quiz Auflösung und Rangliste.
 * Antworten liegen getrennt von normalen Einreichungen (live_answers) – je Person und Frage eine.
 */

type Form = typeof schema.forms.$inferSelect;
type Session = typeof schema.liveSessions.$inferSelect;
type Env = { Variables: { user: SessionUser } };
type Audit = (c: Context<Env>, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown) => Promise<void>;

const GRACE_MS = 1500;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const timeLimitMs = (def: FormDefinition) => (def.settings.live?.timeLimit ?? 20) * 1000;
/** Zeitlimit der laufenden Frage: Quiz immer, Umfrage nur mit eingestelltem Timer; nur im moderierten Tempo. */
export function questionLimitMs(def: FormDefinition): number | null {
  if ((def.settings.live?.pacing ?? "presenter") !== "presenter") return null;
  if (isLiveQuiz(def)) return timeLimitMs(def);
  const secs = def.settings.live?.pollTimer ?? 0;
  return secs > 0 ? secs * 1000 : null;
}

/** Kurzer Zwischenspeicher, damit viele Handys im Sekundentakt die Datenbank nicht belasten. */
const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as T;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 2000) for (const [k, v] of cache) if (Date.now() - v.at > 60_000) cache.delete(k);
  return value;
}
const forget = (sessionId: string) => {
  for (const k of cache.keys()) if (k.includes(sessionId)) cache.delete(k);
};

async function versionDef(db: Db, versionId: string): Promise<FormDefinition> {
  const [v] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, versionId));
  if (!v) throw new HttpError(404, uiText("Version nicht gefunden"));
  return normalizeStored(v.definition);
}

/** Aktuelle (nicht beendete) oder zuletzt beendete Sitzung eines Formulars. */
async function latestSession(db: Db, formId: string, opts: { activeOnly?: boolean } = {}): Promise<Session | null> {
  const [s] = await db
    .select()
    .from(schema.liveSessions)
    .where(and(eq(schema.liveSessions.formId, formId), opts.activeOnly ? ne(schema.liveSessions.status, "ended") : undefined))
    .orderBy(desc(schema.liveSessions.createdAt))
    .limit(1);
  return s ?? null;
}

async function participantCount(db: Db, sessionId: string) {
  return cached(`count:${sessionId}`, 1500, async () => {
    const [r] = await db.select({ n: sql<number>`count(*)` }).from(schema.liveParticipants).where(eq(schema.liveParticipants.sessionId, sessionId));
    return Number(r?.n ?? 0);
  });
}

export function liveState(s: Session, def: FormDefinition, participants: number, now = Date.now()): LiveState {
  const qs = liveQuestions(def);
  const quiz = isLiveQuiz(def);
  const pacing = def.settings.live?.pacing ?? "presenter";
  const field = s.currentIndex >= 0 ? (qs[s.currentIndex] ?? null) : null;
  const limit = questionLimitMs(def);
  const remaining = limit !== null && s.status === "question" && s.questionStartedAt ? Math.max(0, s.questionStartedAt.getTime() + limit - now) : null;
  return {
    sessionId: s.id,
    status: s.status as LiveState["status"],
    pacing,
    quiz,
    index: s.currentIndex,
    total: qs.length,
    fieldId: field?.id ?? null,
    remainingMs: remaining,
    timeLimitMs: limit,
    participants,
    resultsView: (["show", "blur", "hide"].includes(s.resultsView) ? s.resultsView : "show") as LiveState["resultsView"],
  };
}

/** Öffentliche Sicht auf eine Frage (ohne richtige Antworten und Punkte). */
function publicQuestion(f: Field, lang: string) {
  const base = { id: f.id, type: f.type, label: f.label, description: f.description ?? null, required: f.required };
  switch (f.type) {
    case "single_choice":
    case "multiple_choice":
    case "dropdown":
      return { ...base, choices: f.choices.map((c) => ({ id: c.id, label: c.label, ...(c.imageUrl ? { imageUrl: c.imageUrl } : {}) })), ...(f.type === "multiple_choice" ? { maxSelected: f.maxSelected ?? null } : {}) };
    case "rating":
      return { ...base, max: f.max };
    case "scale":
      return { ...base, min: f.min, max: f.max, minLabel: f.minLabel ?? null, maxLabel: f.maxLabel ?? null };
    case "nps":
      return { ...base, minLabel: f.minLabel ?? null, maxLabel: f.maxLabel ?? null };
    case "slider":
      return { ...base, min: f.min, max: f.max, step: f.step, unit: f.unit ?? null };
    case "number":
      return { ...base, min: f.min ?? null, max: f.max ?? null, unit: f.unit ?? null };
    case "short_text":
    case "long_text":
      return { ...base, maxLength: Math.min(f.maxLength ?? 280, 500) };
    default:
      void lang;
      return base;
  }
}

/** Ergebnisse einer Frage für Beamer und Steuerung. */
async function fieldResults(db: Db, def: FormDefinition, sessionId: string, field: Field) {
  const rows = await db
    .select({ id: schema.liveAnswers.id, value: schema.liveAnswers.value, correct: schema.liveAnswers.correct, approved: schema.liveAnswers.approved, at: schema.liveAnswers.answeredAt, nickname: schema.liveParticipants.nickname })
    .from(schema.liveAnswers)
    .innerJoin(schema.liveParticipants, eq(schema.liveParticipants.id, schema.liveAnswers.participantId))
    .where(and(eq(schema.liveAnswers.sessionId, sessionId), eq(schema.liveAnswers.fieldId, field.id)))
    .orderBy(asc(schema.liveAnswers.answeredAt));
  const one: FormDefinition = { ...def, pages: [{ id: "p", blocks: [field] }] } as FormDefinition;
  const summary = summarize(
    one,
    rows.map((r) => ({ createdAt: r.at, answers: { [field.id]: r.value } })),
  ).fields[0]!;
  const isText = field.type === "short_text" || field.type === "long_text";
  const display = isText ? (def.settings.live?.textDisplay?.[field.id] ?? "cloud") : null;
  return {
    fieldId: field.id,
    answered: rows.length,
    summary,
    correct: correctChoices(field),
    rightCount: rows.filter((r) => r.correct === true).length,
    ...(isText
      ? {
          display,
          cloud: wordCloud(rows.filter((r) => r.approved !== false).map((r) => String(r.value))),
          wall: rows
            .slice(-120)
            .reverse()
            .map((r) => ({ id: r.id, text: String(r.value), approved: r.approved, at: r.at })),
        }
      : {}),
  };
}

async function leaderboard(db: Db, sessionId: string, limit = 10) {
  const rows = await db
    .select({ id: schema.liveParticipants.id, nickname: schema.liveParticipants.nickname, points: sql<number>`coalesce(sum(${schema.liveAnswers.points}), 0)`.mapWith(Number), right: sql<number>`count(*) filter (where ${schema.liveAnswers.correct})`.mapWith(Number) })
    .from(schema.liveParticipants)
    .leftJoin(schema.liveAnswers, eq(schema.liveAnswers.participantId, schema.liveParticipants.id))
    .where(eq(schema.liveParticipants.sessionId, sessionId))
    .groupBy(schema.liveParticipants.id)
    .orderBy(sql`3 desc`, asc(schema.liveParticipants.joinedAt))
    .limit(limit);
  return rows.map((r, i) => ({ rank: i + 1, nickname: r.nickname || uiText("Anonym"), points: r.points, right: r.right, id: r.id }));
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerLivePublicRoutes(pub: Hono<any>, d: { db: Db; rateLimited: MiddlewareHandler; requireAccess: (versionId: string, token: string | undefined) => Promise<unknown> }) {
  const { db } = d;

  /** Formular zur Version, nur wenn Live-Abstimmung eingeschaltet ist. */
  const target = async (versionId: string) => {
    const [row] = await db
      .select({ form: schema.forms, version: schema.formVersions })
      .from(schema.formVersions)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.formVersions.formId))
      .where(eq(schema.formVersions.id, versionId));
    if (!row || row.form.status !== "live") throw new HttpError(404, uiText("Formular nicht gefunden"));
    // Beendete Sitzungen bleiben noch eine Weile sichtbar („Danke fürs Mitmachen“, Platzierung).
    const latest = await cached(`active:${row.form.id}`, 800, () => latestSession(db, row.form.id));
    const s = latest && (latest.status !== "ended" || (latest.endedAt?.getTime() ?? 0) > Date.now() - 6 * 3600_000) ? latest : null;
    const def = await cached(`def:${s?.versionId ?? versionId}`, 30_000, () => versionDef(db, s?.versionId ?? versionId));
    if (!isLiveEnabled(def)) throw new HttpError(404, uiText("Keine Live-Abstimmung"));
    return { form: row.form, session: s, def };
  };

  const participant = async (sessionId: string, token: unknown) => {
    if (typeof token !== "string" || !TOKEN.test(token)) return null;
    const [p] = await db
      .select()
      .from(schema.liveParticipants)
      .where(and(eq(schema.liveParticipants.sessionId, sessionId), eq(schema.liveParticipants.tokenHash, sha(token))));
    return p ?? null;
  };

  pub.get("/versions/:id/live", d.rateLimited, async (c) => {
    await d.requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
    const { session, def } = await target(c.req.param("id"));
    c.header("Cache-Control", "no-store");
    if (!session) return c.json({ state: null });
    const state = liveState(session, def, await participantCount(db, session.id));
    const qs = liveQuestions(def);
    const lang = def.settings.language;
    const current = state.fieldId ? qs.find((q) => q.id === state.fieldId) : null;
    const me = await participant(session.id, c.req.header("x-fobu-live"));
    let mine: Record<string, unknown> | null = null;
    if (me) {
      const answers = await db.select({ fieldId: schema.liveAnswers.fieldId, correct: schema.liveAnswers.correct, points: schema.liveAnswers.points }).from(schema.liveAnswers).where(eq(schema.liveAnswers.participantId, me.id));
      const score = answers.reduce((s, a) => s + a.points, 0);
      let rank: number | null = null;
      if (state.quiz && (state.status === "reveal" || state.status === "ended")) {
        const board = await cached(`board:${session.id}:${state.index}:${state.status}`, 2000, () => leaderboard(db, session.id, 100_000));
        rank = board.find((b) => b.id === me.id)?.rank ?? null;
      }
      const last = state.fieldId ? answers.find((a) => a.fieldId === state.fieldId) : null;
      mine = {
        nickname: me.nickname,
        answered: answers.map((a) => a.fieldId),
        score,
        rank,
        ...(state.quiz && state.status !== "question" && last ? { last: { correct: last.correct, points: last.points } } : {}),
      };
    }
    return c.json({
      state,
      question: current ? publicQuestion(current, lang) : null,
      ...(state.quiz && state.status === "reveal" && current ? { correct: correctChoices(current) } : {}),
      // Eigenes Tempo: alle Fragen auf einmal
      ...(state.pacing === "self" ? { questions: qs.map((q) => publicQuestion(q, lang)) } : {}),
      me: mine,
    });
  });

  pub.post("/versions/:id/live/join", d.rateLimited, async (c) => {
    await d.requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
    const body = z.object({ token: z.string().regex(TOKEN), nickname: z.string().max(40).optional() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    const { session, def } = await target(c.req.param("id"));
    if (!session || session.status === "ended") throw new HttpError(410, uiText("Die Live-Abstimmung läuft gerade nicht."));
    const nickname = (body.data.nickname ?? "").replace(/\s+/g, " ").trim().slice(0, 24);
    if (isLiveQuiz(def) && !nickname) throw new HttpError(422, uiText("Bitte gib einen Spitznamen ein."));
    const existing = await participant(session.id, body.data.token);
    if (existing) {
      if (nickname && nickname !== existing.nickname) await db.update(schema.liveParticipants).set({ nickname }).where(eq(schema.liveParticipants.id, existing.id));
      return c.json({ ok: true, nickname: nickname || existing.nickname });
    }
    await db
      .insert(schema.liveParticipants)
      .values({ id: newId(), sessionId: session.id, tokenHash: sha(body.data.token), nickname })
      .onConflictDoNothing();
    forget(session.id);
    return c.json({ ok: true, nickname });
  });

  pub.post("/versions/:id/live/answer", d.rateLimited, async (c) => {
    await d.requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
    const body = z.object({ token: z.string().regex(TOKEN), fieldId: z.string().max(64), value: z.unknown() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    const { session, def } = await target(c.req.param("id"));
    if (!session || session.status === "ended" || session.status === "lobby") throw new HttpError(409, uiText("Diese Frage ist gerade nicht offen."));
    const qs = liveQuestions(def);
    const field = qs.find((q) => q.id === body.data.fieldId);
    if (!field) throw new HttpError(404, uiText("Frage nicht gefunden"));
    const pacing = def.settings.live?.pacing ?? "presenter";
    const quiz = isLiveQuiz(def);
    const now = Date.now();
    let elapsed = 0;
    if (pacing === "presenter") {
      if (session.status !== "question" || qs[session.currentIndex]?.id !== field.id) throw new HttpError(409, uiText("Diese Frage ist gerade nicht offen."));
      elapsed = now - (session.questionStartedAt?.getTime() ?? now);
      const limit = questionLimitMs(def);
      if (limit !== null && session.questionStartedAt && elapsed > limit + GRACE_MS) throw new HttpError(409, quiz ? uiText("Die Zeit ist leider abgelaufen.") : uiText("Die Abstimmung zu dieser Frage ist schon beendet."));
    }
    const issues = validateAnswer({ ...field, required: true } as Field, body.data.value);
    if (issues.length) throw new HttpError(422, issues[0]!.message);
    let value = body.data.value;
    if (typeof value === "string") value = value.trim().slice(0, 500);
    let p = await participant(session.id, body.data.token);
    if (!p) {
      if (quiz) throw new HttpError(403, uiText("Bitte zuerst mit einem Spitznamen beitreten."));
      const id = newId();
      await db.insert(schema.liveParticipants).values({ id, sessionId: session.id, tokenHash: sha(body.data.token), nickname: "" }).onConflictDoNothing();
      p = await participant(session.id, body.data.token);
      if (!p) throw new HttpError(409, uiText("Bitte erneut versuchen."));
      forget(session.id);
    }
    const correct = quiz ? isCorrect(field, value) : null;
    const points = correct === null ? 0 : quizPoints(correct, pacing === "presenter" ? elapsed : 0, pacing === "presenter" ? timeLimitMs(def) : 1);
    if (quiz) {
      // Beim Quiz zählt die erste Antwort.
      const inserted = await db.insert(schema.liveAnswers).values({ id: newId(), sessionId: session.id, participantId: p.id, fieldId: field.id, value, correct, points }).onConflictDoNothing().returning({ id: schema.liveAnswers.id });
      if (!inserted.length) throw new HttpError(409, uiText("Du hast diese Frage schon beantwortet."));
    } else {
      await db
        .insert(schema.liveAnswers)
        .values({ id: newId(), sessionId: session.id, participantId: p.id, fieldId: field.id, value, correct: null, points: 0 })
        .onConflictDoUpdate({ target: [schema.liveAnswers.sessionId, schema.liveAnswers.participantId, schema.liveAnswers.fieldId], set: { value, answeredAt: new Date(), approved: null } });
    }
    return c.json({ ok: true });
  });
}

export function registerLiveAdminRoutes(admin: Hono<Env>, d: { db: Db; formFor: (c: Context<Env>, need: Level) => Promise<Form>; audit: Audit; json: (c: Context<Env>) => Promise<unknown> }) {
  const { db, formFor, audit } = d;

  const sessionOf = async (form: Form, sid: string) => {
    const [s] = await db.select().from(schema.liveSessions).where(and(eq(schema.liveSessions.id, sid), eq(schema.liveSessions.formId, form.id)));
    if (!s) throw new HttpError(404, uiText("Sitzung nicht gefunden"));
    return s;
  };

  /** Alles, was Beamer und Steuerung brauchen. */
  admin.get("/forms/:id/live", async (c) => {
    const form = await formFor(c, "responses");
    const sid = c.req.query("session");
    const s = sid ? await sessionOf(form, sid) : await latestSession(db, form.id);
    const def = s ? await versionDef(db, s.versionId) : form.publishedVersionId ? await versionDef(db, form.publishedVersionId) : normalizeStored(form.draft);
    const qs = liveQuestions(def);
    const base = {
      enabled: isLiveEnabled(def),
      published: !!form.publishedVersionId && form.status === "live",
      slug: form.slug,
      title: localize(def, def.settings.language).title,
      quiz: isLiveQuiz(def),
      pacing: def.settings.live?.pacing ?? "presenter",
      topCount: def.settings.live?.topCount ?? 0,
      podium: !isLiveQuiz(def) && !!def.settings.live?.podium,
      questions: qs.map((q) => ({ id: q.id, type: q.type, label: q.label })),
      theme: def.theme,
    };
    if (!s) return c.json({ ...base, session: null });
    const state = liveState(s, def, await participantCount(db, s.id));
    const field = state.fieldId ? qs.find((q) => q.id === state.fieldId) : null;
    const results = field ? await fieldResults(db, def, s.id, field) : null;
    const board = state.quiz && (state.status === "reveal" || state.status === "ended") ? await leaderboard(db, s.id, 10) : null;
    return c.json({ ...base, session: { id: s.id, createdAt: s.createdAt, endedAt: s.endedAt }, state, question: field ? publicQuestion(field, def.settings.language) : null, results, leaderboard: board });
  });

  admin.get("/forms/:id/live/sessions", async (c) => {
    const form = await formFor(c, "responses");
    const rows = await db
      .select({
        id: schema.liveSessions.id,
        status: schema.liveSessions.status,
        createdAt: schema.liveSessions.createdAt,
        endedAt: schema.liveSessions.endedAt,
        participants: sql<number>`(select count(*) from "live_participants" p where p.session_id = "live_sessions"."id")`.mapWith(Number),
        answers: sql<number>`(select count(*) from "live_answers" a where a.session_id = "live_sessions"."id")`.mapWith(Number),
      })
      .from(schema.liveSessions)
      .where(eq(schema.liveSessions.formId, form.id))
      .orderBy(desc(schema.liveSessions.createdAt))
      .limit(50);
    return c.json(rows);
  });

  admin.post("/forms/:id/live/start", async (c) => {
    const form = await formFor(c, "responses");
    if (!form.publishedVersionId || form.status !== "live") throw new HttpError(409, uiText("Bitte das Formular zuerst veröffentlichen."));
    const def = await versionDef(db, form.publishedVersionId);
    if (!isLiveEnabled(def)) throw new HttpError(409, uiText("Die Live-Abstimmung ist in den Einstellungen nicht eingeschaltet."));
    if (!liveQuestions(def).length) throw new HttpError(409, uiText("Das Formular hat keine Fragen, die live gestellt werden können."));
    const now = new Date();
    await db.update(schema.liveSessions).set({ status: "ended", endedAt: now }).where(and(eq(schema.liveSessions.formId, form.id), ne(schema.liveSessions.status, "ended")));
    const id = newId();
    const self = (def.settings.live?.pacing ?? "presenter") === "self";
    await db.insert(schema.liveSessions).values({ id, formId: form.id, versionId: form.publishedVersionId, status: self ? "question" : "lobby", currentIndex: self ? 0 : -1, questionStartedAt: self ? now : null, resultsView: def.settings.live?.resultsView ?? "show", createdBy: c.get("user").id });
    for (const k of cache.keys()) if (k.startsWith(`active:${form.id}`)) cache.delete(k);
    await audit(c, "live.start", { type: "form", id: form.id, label: def.title });
    return c.json({ id });
  });

  admin.post("/forms/:id/live/:sid/control", async (c) => {
    const form = await formFor(c, "responses");
    const s = await sessionOf(form, c.req.param("sid"));
    const body = z.object({ action: z.enum(["next", "prev", "goto", "reveal", "hide", "end", "reopen", "view"]), index: z.number().int().min(-1).optional(), view: z.enum(["show", "blur", "hide"]).optional() }).safeParse(await d.json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    const def = await versionDef(db, s.versionId);
    const total = liveQuestions(def).length;
    const now = new Date();
    let patch: Partial<Session> = {};
    const goto = (i: number): Partial<Session> =>
      i >= total ? { status: "ended", endedAt: now } : i < 0 ? { status: "lobby", currentIndex: -1, questionStartedAt: null } : { status: "question", currentIndex: i, questionStartedAt: now };
    switch (body.data.action) {
      case "next":
        patch = s.status === "ended" ? {} : goto(s.currentIndex + 1);
        break;
      case "prev":
        patch = goto(Math.max(-1, s.currentIndex - 1));
        if (s.status === "ended") patch = goto(total - 1);
        // Zurück zu einer beantworteten Frage: im Quiz nur ansehen, nicht neu starten.
        if (isLiveQuiz(def) && (patch.currentIndex ?? -1) >= 0) patch = { ...patch, status: "reveal" };
        break;
      case "goto":
        patch = goto(body.data.index ?? 0);
        break;
      case "reveal":
        patch = { status: "reveal" };
        break;
      case "hide":
        // Umfrage wieder öffnen: ohne Zeitlimit weiter (von Hand aufdecken), damit nicht sofort wieder geschlossen wird.
        patch = isLiveQuiz(def) ? { status: "question" } : { status: "question", questionStartedAt: null };
        break;
      case "end":
        patch = { status: "ended", endedAt: now };
        break;
      case "view":
        if (!body.data.view) throw new HttpError(400, uiText("Ansicht fehlt"));
        patch = { resultsView: body.data.view };
        break;
      case "reopen":
        patch = { status: s.currentIndex >= 0 ? "question" : "lobby", endedAt: null };
        break;
    }
    if (Object.keys(patch).length) await db.update(schema.liveSessions).set(patch).where(eq(schema.liveSessions.id, s.id));
    forget(s.id);
    for (const k of cache.keys()) if (k.startsWith(`active:${form.id}`)) cache.delete(k);
    return c.json({ ok: true });
  });

  /** Pinnwand: Antwort zeigen oder ausblenden. */
  admin.post("/forms/:id/live/:sid/moderate", async (c) => {
    const form = await formFor(c, "responses");
    const s = await sessionOf(form, c.req.param("sid"));
    const body = z.object({ answerIds: z.array(z.string().max(64)).min(1).max(200), approved: z.boolean() }).safeParse(await d.json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    await db.update(schema.liveAnswers).set({ approved: body.data.approved }).where(and(eq(schema.liveAnswers.sessionId, s.id), inArray(schema.liveAnswers.id, body.data.answerIds)));
    return c.json({ ok: true });
  });

  /** Alle offenen Pinnwand-Einträge einer Frage freigeben. */
  admin.post("/forms/:id/live/:sid/approve-all", async (c) => {
    const form = await formFor(c, "responses");
    const s = await sessionOf(form, c.req.param("sid"));
    const fieldId = z.string().max(64).safeParse((await d.json(c) as { fieldId?: unknown })?.fieldId);
    if (!fieldId.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    await db.update(schema.liveAnswers).set({ approved: true }).where(and(eq(schema.liveAnswers.sessionId, s.id), eq(schema.liveAnswers.fieldId, fieldId.data), isNull(schema.liveAnswers.approved)));
    return c.json({ ok: true });
  });

  admin.delete("/forms/:id/live/:sid", async (c) => {
    const form = await formFor(c, "edit");
    const s = await sessionOf(form, c.req.param("sid"));
    await db.delete(schema.liveSessions).where(eq(schema.liveSessions.id, s.id));
    forget(s.id);
    await audit(c, "live.delete", { type: "form", id: form.id });
    return c.body(null, 204);
  });

  /** Export einer Sitzung: eine Zeile je Person, eine Spalte je Frage (CSV, Semikolon, UTF-8 mit BOM). */
  admin.get("/forms/:id/live/:sid/export.csv", async (c) => {
    const form = await formFor(c, "responses");
    const s = await sessionOf(form, c.req.param("sid"));
    const def = await versionDef(db, s.versionId);
    const qs = liveQuestions(def);
    const quiz = isLiveQuiz(def);
    const people = await db.select().from(schema.liveParticipants).where(eq(schema.liveParticipants.sessionId, s.id)).orderBy(asc(schema.liveParticipants.joinedAt));
    const answers = await db.select().from(schema.liveAnswers).where(eq(schema.liveAnswers.sessionId, s.id));
    const byP = new Map<string, Map<string, (typeof answers)[number]>>();
    for (const a of answers) {
      if (!byP.has(a.participantId)) byP.set(a.participantId, new Map());
      byP.get(a.participantId)!.set(a.fieldId, a);
    }
    const esc = (v: string) => (/[;"\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const plain = (s: string) => s.replace(/\*\*|\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
    const head = [quiz ? uiText("Spitzname") : uiText("Person"), ...qs.map((q) => plain(q.label)), ...(quiz ? [uiText("Punkte")] : [])];
    const lines = people
      .filter((p) => byP.has(p.id) || quiz)
      .map((p, i) => {
        const mine = byP.get(p.id) ?? new Map();
        const cells = qs.map((q) => {
          const a = mine.get(q.id);
          return a ? formatAnswer(q, a.value) : "";
        });
        const points = [...mine.values()].reduce((sum, a) => sum + a.points, 0);
        return [quiz ? p.nickname : uiText("Person {0}", i + 1), ...cells, ...(quiz ? [String(points)] : [])];
      });
    const csv = "﻿" + [head, ...lines].map((r) => r.map((x) => esc(String(x))).join(";")).join("\r\n");
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="live-${form.slug}-${s.createdAt.toISOString().slice(0, 10)}.csv"`);
    return c.body(csv);
  });
}

/** Alte Sitzungen nach der Löschfrist des Formulars entfernen (sonst nach 180 Tagen). */
export async function purgeLiveSessions(db: Db) {
  await db.execute(sql`
    delete from ${schema.liveSessions} s using ${schema.forms} f
    where f.id = s.form_id and s.status = 'ended'
      and s.ended_at < now() - make_interval(days => coalesce((f.draft->'settings'->>'retentionDays')::int, 180))`);
}
