import { localize } from "@fobu/engine";
import { uiText } from "./uiLanguage";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { and, asc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { Automations, type FormDefinition } from "@fobu/schema";
import { indexForm, validateAnswer } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import type { SessionUser } from "./auth";
import { HttpError, parseDefinition } from "./services";
import { formLevel, loadAccess, rank } from "./permissions";
import { approvalMail, type SubmissionView } from "./emails";
import type { Mailer } from "./mail";
import type { Config } from "./config";

/*
 * Einfache Freigabeprozesse (Audit F09): Schritte mit Freigebenden und Fristen,
 * Freigeben / Ablehnen / Rückfrage, Protokoll. Der Freigabestatus ist getrennt vom
 * Antwortstatus (bestätigt/Warteliste/storniert) und vom Bearbeitungsstatus.
 */

export interface ApprovalStep {
  id: string;
  name: string;
  approverIds: string[];
  /** Frist in Tagen ab Beginn des Schritts; null = keine Frist */
  deadlineDays: number | null;
}
export interface ApprovalConfig {
  enabled: boolean;
  steps: ApprovalStep[];
  /** E-Mail-Feld der antwortenden Person (Rückfragen, Entscheidung); sonst das der Bestätigungsmail */
  applicantEmailFieldId: string | null;
  /** Entscheidung per Mail an die antwortende Person */
  notifyApplicant: boolean;
}
export type ApprovalStatus = "pending" | "query" | "approved" | "rejected" | "withdrawn";
/** Entschieden oder beendet – danach keine Entscheidung und keine Selbstbearbeitung mehr. */
export const APPROVAL_CLOSED = new Set(["approved", "rejected", "withdrawn"]);
export type ApprovalJob = { type: "approval"; kind: "request" | "reminder" | "query" | "approved" | "rejected"; approvalId: string; comment?: string };

export function approvalOf(form: { approval: unknown }): ApprovalConfig {
  const a = (form.approval ?? {}) as Partial<ApprovalConfig>;
  return {
    enabled: !!a.enabled && Array.isArray(a.steps) && a.steps.length > 0,
    steps: Array.isArray(a.steps) ? a.steps : [],
    applicantEmailFieldId: typeof a.applicantEmailFieldId === "string" ? a.applicantEmailFieldId : null,
    notifyApplicant: a.notifyApplicant !== false,
  };
}

/**
 * Schritte eines laufenden Vorgangs: der beim Start gespeicherte Ablauf (N11). Ältere Vorgänge ohne
 * gespeicherten Ablauf fallen auf die aktuelle Konfiguration zurück.
 */
export function stepsOf(a: { flow: unknown }, form: { approval: unknown }): ApprovalStep[] {
  const f = a.flow as { steps?: unknown } | null;
  return Array.isArray(f?.steps) ? (f.steps as ApprovalStep[]) : approvalOf(form).steps;
}

/** Schritt nach Ablaufänderung: gleicher Schritt (per ID), sonst an gleicher Position (höchstens der letzte). */
export function mapStep(oldSteps: ApprovalStep[], index: number, next: ApprovalStep[]) {
  const id = oldSteps[index]?.id;
  const same = id ? next.findIndex((s) => s.id === id) : -1;
  return same >= 0 ? same : Math.max(0, Math.min(index, next.length - 1));
}

const sameFlow = (a: ApprovalStep[], b: ApprovalStep[]) => JSON.stringify(a.map((s) => [s.id, s.approverIds, s.deadlineDays, s.name])) === JSON.stringify(b.map((s) => [s.id, s.approverIds, s.deadlineDays, s.name]));

const due = (step: ApprovalStep | undefined, from = new Date()) => (step?.deadlineDays ? new Date(from.getTime() + step.deadlineDays * 864e5) : null);
const job = (p: ApprovalJob) => ({ id: newId(), type: "approval", payload: p });

/** Beim Absenden: Freigabe anlegen und Freigebende benachrichtigen (gleiche Transaktion wie die Antwort). */
export async function startApproval(tx: Db, form: { id: string; approval: unknown }, submissionId: string) {
  const cfg = approvalOf(form);
  if (!cfg.enabled) return;
  const id = newId();
  await tx.insert(schema.approvals).values({ id, submissionId, formId: form.id, status: "pending", step: 0, flow: { steps: cfg.steps }, dueAt: due(cfg.steps[0]) });
  await tx.insert(schema.approvalEvents).values({ id: newId(), approvalId: id, userId: null, action: "started", step: 0 });
  await tx.insert(schema.jobs).values(job({ type: "approval", kind: "request", approvalId: id }));
}

/** Überfällige Schritte: einmal je Schritt erinnern und im Protokoll vermerken. */
export async function scheduleApprovalReminders(db: Db) {
  const rows = await db
    .select({ id: schema.approvals.id, step: schema.approvals.step })
    .from(schema.approvals)
    .where(and(eq(schema.approvals.status, "pending"), lt(schema.approvals.dueAt, new Date()), isNull(schema.approvals.remindedAt)))
    .limit(200);
  for (const r of rows) {
    await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(schema.approvals)
        .set({ remindedAt: new Date() })
        .where(and(eq(schema.approvals.id, r.id), isNull(schema.approvals.remindedAt)))
        .returning({ id: schema.approvals.id });
      if (!claimed) return;
      await tx.insert(schema.approvalEvents).values({ id: newId(), approvalId: r.id, userId: null, action: "overdue", step: r.step });
      await tx.insert(schema.jobs).values(job({ type: "approval", kind: "reminder", approvalId: r.id }));
    });
  }
  return rows.length;
}

/** E-Mail-Adresse der antwortenden Person (nur gültige Adressen aus einem E-Mail-Feld). */
function applicantEmail(def: FormDefinition, automations: unknown, cfg: ApprovalConfig, answers: Record<string, unknown>) {
  const fieldId = cfg.applicantEmailFieldId ?? Automations.parse(automations ?? {}).confirmation.emailFieldId ?? indexForm(def).fields.find((f) => f.type === "email")?.id;
  if (!fieldId) return null;
  const f = indexForm(def).fieldById.get(fieldId);
  const v = answers[fieldId];
  return f && f.type === "email" && typeof v === "string" && !validateAnswer(f, v).length ? v : null;
}

interface JobCtx {
  lang?: string;
  form: typeof schema.forms.$inferSelect;
  def: FormDefinition;
  sub: SubmissionView;
  isTest: boolean;
}

export async function runApprovalJob(deps: { db: Db; mailer: Mailer; config: Config }, p: ApprovalJob, load: (formId: string, submissionId: string) => Promise<JobCtx | null>) {
  const [a] = await deps.db.select().from(schema.approvals).where(eq(schema.approvals.id, p.approvalId));
  if (!a) return;
  const ctx = await load(a.formId, a.submissionId);
  if (!ctx) return;
  const cfg = approvalOf(ctx.form);
  const step = stepsOf(a, ctx.form)[a.step];
  const base = deps.config.PUBLIC_BASE_URL;
  const teamUrl = `${base}/app/forms/${a.formId}/antworten?open=${a.submissionId}`;

  if (p.kind === "request" || p.kind === "reminder") {
    // Inzwischen entschieden oder im nächsten Schritt → nichts mehr senden.
    if (a.status !== "pending" || !step) return;
    const users = step.approverIds.length ? await deps.db.select({ email: schema.users.email }).from(schema.users).where(inArray(schema.users.id, step.approverIds)) : [];
    if (!users.length) return;
    await deps.mailer.send(approvalMail({ kind: p.kind, def: ctx.def, sub: ctx.sub, to: users.map((u) => u.email), stepName: step.name, dueAt: a.dueAt, url: teamUrl }));
    return;
  }

  const to = applicantEmail(ctx.def, ctx.form.automations, cfg, ctx.sub.answers);
  if (!to) return;
  if (p.kind === "query") {
    if (a.status !== "query") return;
    // Link-Token erst beim Versand erzeugen; gespeichert wird nur der Hash.
    const token = randomBytes(24).toString("base64url");
    await deps.db.update(schema.approvals).set({ queryTokenHash: sha256(token) }).where(eq(schema.approvals.id, a.id));
    await deps.mailer.send(approvalMail({ kind: "query", def: localize(ctx.def, ctx.lang), sub: ctx.sub, to, comment: p.comment ?? null, url: `${base}/f/${ctx.form.slug}/rueckfrage#${token}` }));
    return;
  }
  if (!cfg.notifyApplicant) return;
  await deps.mailer.send(approvalMail({ kind: p.kind, def: localize(ctx.def, ctx.lang), sub: ctx.sub, to, comment: p.comment ?? null, url: "" }));
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

type Env = { Variables: { user: SessionUser } };
type Form = typeof schema.forms.$inferSelect;
type Level = "view" | "responses" | "edit" | "manage";
interface Deps {
  db: Db;
  formFor: (c: Context<Env>, need: Level) => Promise<Form>;
  audit: (c: Context<Env>, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown) => Promise<void>;
  json: (c: Context<Env>) => Promise<unknown>;
  /** Für öffentliche Routen */
  rateLimited: MiddlewareHandler<Env>;
}

export function registerApprovalRoutes(admin: Hono<Env>, d: Omit<Deps, "rateLimited">) {
  const { db, formFor, audit, json } = d;

  admin.get("/forms/:id/approval", async (c) => c.json(approvalOf(await formFor(c, "responses"))));

  admin.put("/forms/:id/approval", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "manage");
    const body = ((await json(c)) ?? {}) as Partial<ApprovalConfig>;
    const steps: ApprovalStep[] = [];
    const members = await db
      .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name, role: schema.memberships.role })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.memberships.workspaceId, user.workspaceId));
    for (const s of Array.isArray(body.steps) ? body.steps.slice(0, 5) : []) {
      const name = String(s?.name ?? "").trim().slice(0, 60);
      const ids = Array.isArray(s?.approverIds) ? [...new Set(s.approverIds.filter((x): x is string => typeof x === "string"))].slice(0, 20) : [];
      if (!name) throw new HttpError(400, uiText("Jeder Schritt braucht einen Namen."));
      if (!ids.length) throw new HttpError(400, uiText("Schritt „{0}“: mindestens eine Person auswählen.", name));
      for (const id of ids) {
        const m = members.find((x) => x.id === id);
        if (!m) throw new HttpError(400, uiText("Freigebende müssen zum Team gehören."));
        // Freigebende müssen die Antworten sehen dürfen – sonst bleibt der Prozess hängen.
        const lvl = formLevel(await loadAccess(db, { id: m.id, email: m.email, name: m.name, role: m.role, workspaceId: user.workspaceId }), form);
        if (!lvl || rank(lvl) < rank("responses")) throw new HttpError(400, uiText("{0} darf die Antworten dieses Formulars nicht sehen. Bitte zuerst unter „Teilen“ mindestens „Antworten“ freigeben.", m.name || m.email));
      }
      const days = Number(s?.deadlineDays);
      steps.push({ id: typeof s?.id === "string" && s.id ? s.id.slice(0, 32) : newId(), name, approverIds: ids, deadlineDays: Number.isFinite(days) && days >= 1 ? Math.min(Math.round(days), 365) : null });
    }
    const def = (form.draft ?? {}) as FormDefinition;
    const emailField = typeof body.applicantEmailFieldId === "string" && def.pages?.some((p) => p.blocks.some((b) => b.id === body.applicantEmailFieldId && b.type === "email")) ? body.applicantEmailFieldId : null;
    const next: ApprovalConfig = { enabled: body.enabled === true && steps.length > 0, steps, applicantEmailFieldId: emailField, notifyApplicant: body.notifyApplicant !== false };
    if (body.enabled === true && !steps.length) throw new HttpError(400, uiText("Mindestens ein Freigabeschritt nötig."));
    await db.update(schema.forms).set({ approval: next }).where(eq(schema.forms.id, form.id));
    await audit(c, "form.approval", { type: "form", id: form.id, label: form.title }, { enabled: next.enabled, steps: steps.length });
    // Laufende Vorgänge behalten ihren Ablauf – Umstellen nur ausdrücklich (mit Protokoll).
    let migrated = 0;
    if ((body as { applyToOpen?: unknown }).applyToOpen === true) {
      if (!next.enabled) throw new HttpError(400, uiText("Zum Umstellen muss der Freigabeprozess eingeschaltet sein."));
      migrated = await migrateOpen(form, next.steps, user.id);
      await audit(c, "form.approval_migrate", { type: "form", id: form.id, label: form.title }, { migrated });
    }
    return c.json({ ...next, openOutdated: (await openOutdated(form.id, next.steps)).length, migrated });
  });

  /** Offene Vorgänge mit älterem Ablauf: Vorschau, was eine Umstellung bewirken würde. */
  async function openOutdated(formId: string, steps: ApprovalStep[]) {
    const open = await db.select().from(schema.approvals).where(and(eq(schema.approvals.formId, formId), inArray(schema.approvals.status, ["pending", "query"])));
    return open
      .map((a) => ({ a, old: stepsOf(a, { approval: { steps } }) }))
      .filter((x) => !sameFlow(x.old, steps))
      .map((x) => ({ ...x, to: mapStep(x.old, x.a.step, steps) }));
  }

  async function migrateOpen(form: Form, steps: ApprovalStep[], userId: string) {
    const list = await openOutdated(form.id, steps);
    const now = new Date();
    for (const { a, old, to } of list) {
      await db.transaction(async (tx) => {
        const [ok] = await tx
          .update(schema.approvals)
          .set({ flow: { steps }, step: to, ...(to !== a.step || old[a.step]?.id !== steps[to]?.id ? { dueAt: due(steps[to], now), remindedAt: null } : {}), updatedAt: now })
          .where(and(eq(schema.approvals.id, a.id), eq(schema.approvals.step, a.step), eq(schema.approvals.status, a.status)))
          .returning({ id: schema.approvals.id });
        if (!ok) return;
        await tx.insert(schema.approvalEvents).values({ id: newId(), approvalId: a.id, userId, action: "migrated", step: to, comment: uiText("Ablauf geändert: „{0}“ → „{1}“", old[a.step]?.name ?? uiText("Schritt {0}", a.step + 1), steps[to]?.name ?? uiText("Schritt {0}", to + 1)) });
        if (a.status === "pending") await tx.insert(schema.jobs).values(job({ type: "approval", kind: "request", approvalId: a.id }));
      });
    }
    return list.length;
  }

  admin.get("/forms/:id/approval/open", async (c) => {
    const form = await formFor(c, "manage");
    const steps = approvalOf(form).steps;
    const list = await openOutdated(form.id, steps);
    const groups = new Map<string, { from: string; to: string; count: number }>();
    for (const { a, old, to } of list) {
      const from = old[a.step]?.name ?? uiText("Schritt {0}", a.step + 1);
      const target = steps[to]?.name ?? uiText("Schritt {0}", to + 1);
      const k = `${from}→${target}`;
      groups.set(k, { from, to: target, count: (groups.get(k)?.count ?? 0) + 1 });
    }
    return c.json({ count: list.length, moves: [...groups.values()] });
  });

  const loadFor = async (c: Context<Env>) => {
    const form = await formFor(c, "responses");
    const [a] = await db.select().from(schema.approvals).where(and(eq(schema.approvals.submissionId, c.req.param("sid")!), eq(schema.approvals.formId, form.id)));
    return { form, a: a ?? null };
  };

  admin.get("/forms/:id/submissions/:sid/approval", async (c) => {
    const user = c.get("user");
    const { form, a } = await loadFor(c);
    const cfg = approvalOf(form);
    if (!a) return c.json({ approval: null, events: [], steps: cfg.steps, canDecide: false });
    const steps = stepsOf(a, form);
    const events = await db
      .select({ id: schema.approvalEvents.id, action: schema.approvalEvents.action, step: schema.approvalEvents.step, comment: schema.approvalEvents.comment, createdAt: schema.approvalEvents.createdAt, author: schema.users.name, authorEmail: schema.users.email })
      .from(schema.approvalEvents)
      .leftJoin(schema.users, eq(schema.users.id, schema.approvalEvents.userId))
      .where(eq(schema.approvalEvents.approvalId, a.id))
      .orderBy(asc(schema.approvalEvents.createdAt));
    return c.json({
      approval: { status: a.status, step: a.step, dueAt: a.dueAt, decidedAt: a.decidedAt, createdAt: a.createdAt },
      events,
      steps,
      // Läuft mit einem älteren Ablauf als dem aktuell eingestellten
      outdated: (a.status === "pending" || a.status === "query") && !sameFlow(steps, cfg.steps),
      canDecide: (a.status === "pending" || a.status === "query") && (await mayDecide(c, form, steps, a.step, user)),
    });
  });

  async function mayDecide(c: Context<Env>, form: Form, steps: ApprovalStep[], step: number, user: SessionUser) {
    if (steps[step]?.approverIds.includes(user.id)) return true;
    // Wer das Formular verwaltet, kann einspringen (z. B. Vertretung) – das Protokoll zeigt, wer entschieden hat.
    try {
      await formFor(c, "manage");
      return true;
    } catch {
      return false;
    }
  }

  admin.post("/forms/:id/submissions/:sid/approval", async (c) => {
    const user = c.get("user");
    const { form, a } = await loadFor(c);
    if (!a) throw new HttpError(404, uiText("Für diese Antwort läuft keine Freigabe."));
    const cfg = { steps: stepsOf(a, form) };
    const body = ((await json(c)) ?? {}) as { action?: unknown; comment?: unknown };
    const action = body.action;
    const comment = typeof body.comment === "string" ? body.comment.trim().slice(0, 4000) : "";
    if (action !== "approve" && action !== "reject" && action !== "query") throw new HttpError(400, uiText("Unbekannte Aktion"));
    if (a.status === "withdrawn") throw new HttpError(409, uiText("Die Antwort wurde zurückgezogen – es gibt nichts mehr zu entscheiden."));
    if (a.status === "approved" || a.status === "rejected") throw new HttpError(409, uiText("Darüber wurde bereits entschieden."));
    if (!(await mayDecide(c, form, cfg.steps, a.step, user))) throw new HttpError(403, uiText("Du bist für diesen Schritt nicht als freigebende Person eingetragen."));
    if (action === "query" && !comment) throw new HttpError(400, uiText("Bitte die Rückfrage formulieren."));

    const now = new Date();
    const result = await db.transaction(async (tx) => {
      // Gleichzeitige Entscheidungen: nur wer den Stand von eben sieht, darf ändern.
      const guard = and(eq(schema.approvals.id, a.id), eq(schema.approvals.step, a.step), eq(schema.approvals.status, a.status));
      let next: { status: ApprovalStatus; step: number; dueAt: Date | null; decidedAt: Date | null; queryTokenHash: string | null; remindedAt: Date | null };
      const jobs: ApprovalJob[] = [];
      if (action === "approve") {
        const last = a.step >= cfg.steps.length - 1;
        next = last
          ? { status: "approved", step: a.step, dueAt: null, decidedAt: now, queryTokenHash: null, remindedAt: a.remindedAt }
          : { status: "pending", step: a.step + 1, dueAt: due(cfg.steps[a.step + 1], now), decidedAt: null, queryTokenHash: null, remindedAt: null };
        jobs.push(last ? { type: "approval", kind: "approved", approvalId: a.id, ...(comment ? { comment } : {}) } : { type: "approval", kind: "request", approvalId: a.id });
      } else if (action === "reject") {
        next = { status: "rejected", step: a.step, dueAt: null, decidedAt: now, queryTokenHash: null, remindedAt: a.remindedAt };
        jobs.push({ type: "approval", kind: "rejected", approvalId: a.id, ...(comment ? { comment } : {}) });
      } else {
        next = { status: "query", step: a.step, dueAt: a.dueAt, decidedAt: null, queryTokenHash: null, remindedAt: a.remindedAt };
        jobs.push({ type: "approval", kind: "query", approvalId: a.id, comment });
      }
      const [ok] = await tx
        .update(schema.approvals)
        .set({ ...next, updatedAt: now })
        .where(guard)
        .returning({ id: schema.approvals.id });
      if (!ok) throw new HttpError(409, uiText("Jemand anderes hat gerade entschieden. Bitte neu laden."));
      await tx.insert(schema.approvalEvents).values({ id: newId(), approvalId: a.id, userId: user.id, action: action === "approve" ? "approved" : action === "reject" ? "rejected" : "query", step: a.step, comment: comment || null });
      await tx.insert(schema.jobs).values(jobs.map(job));
      return next;
    });
    await audit(c, `approval.${action}`, { type: "submission", id: a.submissionId, label: form.title }, { step: a.step });
    return c.json({ ok: true, status: result.status, step: result.step });
  });

  /** Offene Freigaben, bei denen ich im aktuellen Schritt eingetragen bin (über alle Formulare). */
  admin.get("/approvals/mine", async (c) => {
    const user = c.get("user");
    const rows = await db
      .select({ a: schema.approvals, formTitle: schema.forms.title, approval: schema.forms.approval })
      .from(schema.approvals)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.approvals.formId))
      .where(and(eq(schema.forms.workspaceId, user.workspaceId), inArray(schema.approvals.status, ["pending", "query"])))
      .orderBy(asc(schema.approvals.createdAt))
      .limit(1000);
    const mine = rows.filter((r) => stepsOf(r.a, { approval: r.approval })[r.a.step]?.approverIds.includes(user.id));
    return c.json(
      mine.map((r) => ({
        formId: r.a.formId,
        formTitle: r.formTitle,
        submissionId: r.a.submissionId,
        status: r.a.status,
        stepName: stepsOf(r.a, { approval: r.approval })[r.a.step]?.name ?? "",
        dueAt: r.a.dueAt,
        overdue: !!r.a.dueAt && r.a.dueAt < new Date() && r.a.status === "pending",
        createdAt: r.a.createdAt,
      })),
    );
  });

}

/** Rückfrage: öffentliche Antwortseite (Link aus der Mail, nur Hash gespeichert). */
export function registerApprovalPublicRoutes(pub: Hono<Env>, d: Pick<Deps, "db" | "rateLimited">) {
  const { db } = d;

  const loadQuery = async (token: string) => {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new HttpError(404, uiText("Link ungültig"));
    const [row] = await db
      .select({ a: schema.approvals, form: schema.forms })
      .from(schema.approvals)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.approvals.formId))
      .where(eq(schema.approvals.queryTokenHash, sha256(token)));
    if (!row) throw new HttpError(404, uiText("Dieser Link ist ungültig oder die Rückfrage wurde schon beantwortet."));
    return row;
  };

  pub.get("/approval-query/:token", d.rateLimited, async (c) => {
    const { a, form } = await loadQuery(c.req.param("token"));
    const [ev] = await db
      .select({ comment: schema.approvalEvents.comment, createdAt: schema.approvalEvents.createdAt })
      .from(schema.approvalEvents)
      .where(and(eq(schema.approvalEvents.approvalId, a.id), eq(schema.approvalEvents.action, "query")))
      .orderBy(sql`${schema.approvalEvents.createdAt} desc`)
      .limit(1);
    let theme: unknown = null;
    try {
      theme = parseDefinition(form.draft).theme;
    } catch {
      /* Standardgestaltung */
    }
    c.header("Cache-Control", "no-store");
    return c.json({ title: form.title, theme, question: ev?.comment ?? "", askedAt: ev?.createdAt ?? a.updatedAt });
  });

  pub.post("/approval-query/:token", d.rateLimited, async (c) => {
    const { a } = await loadQuery(c.req.param("token"));
    let reply = "";
    try {
      const b = (await c.req.json()) as { reply?: unknown };
      reply = typeof b.reply === "string" ? b.reply.trim().slice(0, 4000) : "";
    } catch {
      /* leer */
    }
    if (!reply) throw new HttpError(400, uiText("Bitte eine Antwort eingeben."));
    await db.transaction(async (tx) => {
      const [ok] = await tx
        .update(schema.approvals)
        .set({ status: "pending", queryTokenHash: null, updatedAt: new Date() })
        .where(and(eq(schema.approvals.id, a.id), eq(schema.approvals.status, "query")))
        .returning({ id: schema.approvals.id });
      if (!ok) throw new HttpError(409, uiText("Die Rückfrage ist nicht mehr offen."));
      await tx.insert(schema.approvalEvents).values({ id: newId(), approvalId: a.id, userId: null, action: "answered", step: a.step, comment: reply });
      await tx.insert(schema.jobs).values(job({ type: "approval", kind: "request", approvalId: a.id }));
    });
    return c.json({ ok: true });
  });
}

/** Freigabestatus für eine Liste von Antworten (Antworttabelle). */
/** Antwort storniert/zurückgezogen: laufenden Vorgang beenden (unter der Transaktion des Aufrufers). */
export async function withdrawApproval(tx: Db, submissionId: string, userId: string | null) {
  const [a] = await tx
    .update(schema.approvals)
    .set({ status: "withdrawn", dueAt: null, queryTokenHash: null, decidedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(schema.approvals.submissionId, submissionId), inArray(schema.approvals.status, ["pending", "query"])))
    .returning({ id: schema.approvals.id, step: schema.approvals.step });
  if (a) await tx.insert(schema.approvalEvents).values({ id: newId(), approvalId: a.id, userId, action: "withdrawn", step: a.step });
}

/** Angaben geändert: im Freigabeverlauf festhalten, damit Freigebende sehen, worauf sich ihre Entscheidung bezieht. */
export async function noteApprovalEdit(tx: Db, submissionId: string, userId: string | null, source: "team" | "self", labels: string[]) {
  const [a] = await tx.select({ id: schema.approvals.id, step: schema.approvals.step }).from(schema.approvals).where(eq(schema.approvals.submissionId, submissionId));
  if (!a) return;
  const who = source === "self" ? uiText("Von der antwortenden Person geändert") : uiText("Vom Team geändert");
  await tx.insert(schema.approvalEvents).values({ id: newId(), approvalId: a.id, userId, action: "edited", step: a.step, comment: `${who}: ${labels.join(", ")}`.slice(0, 4000) });
}

/** Status der Freigabe einer Antwort (oder null ohne Prozess). */
export async function approvalStatusOf(db: Db, submissionId: string): Promise<ApprovalStatus | null> {
  const [a] = await db.select({ status: schema.approvals.status }).from(schema.approvals).where(eq(schema.approvals.submissionId, submissionId));
  return (a?.status as ApprovalStatus | undefined) ?? null;
}

export async function approvalsFor(db: Db, submissionIds: string[]) {
  if (!submissionIds.length) return new Map<string, { status: ApprovalStatus; step: number; dueAt: Date | null; stepName: string | null }>();
  const rows = await db
    .select({ sid: schema.approvals.submissionId, status: schema.approvals.status, step: schema.approvals.step, dueAt: schema.approvals.dueAt, flow: schema.approvals.flow })
    .from(schema.approvals)
    .where(inArray(schema.approvals.submissionId, submissionIds));
  const name = (flow: unknown, step: number) => ((flow as { steps?: ApprovalStep[] } | null)?.steps?.[step]?.name ?? null);
  return new Map(rows.map((r) => [r.sid, { status: r.status as ApprovalStatus, step: r.step, dueAt: r.dueAt, stepName: name(r.flow, r.step) }]));
}
