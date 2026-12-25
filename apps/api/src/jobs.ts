import { normalizeStored } from "./services";
import { buildDocument, documentApplies } from "./documents";
import { pdfFileName, readStored, submissionPdf } from "./pdf";
import type { Storage } from "./storage";
import { integrationJobs, runIntegration } from "./integrations";
import { selfEditUntil } from "./resume";
import { type ApprovalJob, runApprovalJob, scheduleApprovalReminders } from "./approvals";
import { and, eq, lt, sql } from "drizzle-orm";
import { Automations, type FileRef, type FormDefinition } from "@fobu/schema";
import { evaluateCondition, formatMoney, formatPollOption, indexForm, localize, validateAnswer, type PaymentLine } from "@fobu/engine";
import type { Config } from "./config";
import { type Db, schema } from "./db/client";
import { confirmationMail, mailTexts, paymentReceivedMail, pollDecidedMail, type SubmissionView, teamNotification } from "./emails";
import { resultsEnabled, resultsUrl } from "./liveresults";
import { expireAttempt, paymentToken } from "./payments";
import { newId } from "./ids";
import type { Mailer } from "./mail";
import { buildPayload, deliver, type WebhookPolicy } from "./webhooks";
import { createHash, randomBytes } from "node:crypto";
import { buildIcs } from "./ics";
import { eventsFor } from "./registrations";
import { qrGifBase64 } from "./checkin";
import { fullChoices, inviteMail, mailLogoUrl, questionFor, scheduleReminders } from "./invites";
import { buildReport, type Period, reportMail, scheduleReports } from "./reports";

export type JobPayload =
  | { type: "email"; kind: "team"; formId: string; submissionId: string; notificationId: string }
  | { type: "email"; kind: "confirmation" | "promoted" | "updated"; formId: string; submissionId: string }
  | { type: "email"; kind: "report"; formId: string; period: Period; to?: string[] }
  | { type: "email"; kind: "invite"; formId: string; inviteeId: string; reminder: boolean; scheduled?: boolean }
  | { type: "webhook"; formId: string; submissionId: string; webhookId: string; event?: "submission.created" | "submission.cancelled" | "submission.promoted" }
  | { type: "integration"; formId: string; submissionId: string; integrationId: string }
  | ApprovalJob
  | { type: "payment"; kind: "paid"; paymentId: string }
  | { type: "payment"; kind: "expire_attempt"; attemptId: string }
  | { type: "poll"; kind: "decided"; formId: string; submissionId: string; decisionId: string };

/** Wartezeiten zwischen Versuchen: 30 s, 2 min, 10 min, 30 min, 2 h, 6 h, 12 h – dann aufgeben. */
const BACKOFF_S = [30, 120, 600, 1800, 7200, 21600, 43200];
export const MAX_ATTEMPTS = BACKOFF_S.length + 1;

/** Legt die passenden Jobs für eine neue Einreichung an – in derselben Transaktion (Outbox). */
export async function enqueueForSubmission(
  tx: Db,
  opts: { formId: string; submissionId: string; automations: unknown; def: FormDefinition; answers: Record<string, unknown>; hidden: Record<string, string>; variables: Record<string, number | string>; test?: boolean },
) {
  const a = Automations.safeParse(opts.automations ?? {});
  if (!a.success) return;
  const ctx = { answers: opts.answers, hidden: opts.hidden, vars: opts.variables };
  const rows: Array<{ id: string; type: string; payload: JobPayload }> = [];
  for (const n of a.data.notifications) {
    if (n.enabled && evaluateCondition(n.when, ctx)) rows.push({ id: newId(), type: "email", payload: { type: "email", kind: "team", formId: opts.formId, submissionId: opts.submissionId, notificationId: n.id } });
  }
  const c = a.data.confirmation;
  if (c.enabled && c.emailFieldId && typeof opts.answers[c.emailFieldId] === "string") {
    rows.push({ id: newId(), type: "email", payload: { type: "email", kind: "confirmation", formId: opts.formId, submissionId: opts.submissionId } });
  }
  for (const w of a.data.webhooks) {
    if (w.enabled && evaluateCondition(w.when, ctx)) rows.push({ id: newId(), type: "webhook", payload: { type: "webhook", formId: opts.formId, submissionId: opts.submissionId, webhookId: w.id } });
  }
  // Verbindungen (Tabellen, CRM) nur für echte Antworten – Testantworten landen nicht in Fremdsystemen.
  if (!opts.test) rows.push(...(await integrationJobs(tx, opts.formId, opts.submissionId)));
  if (rows.length) await tx.insert(schema.jobs).values(rows);
}

export interface WorkerDeps {
  db: Db;
  mailer: Mailer;
  config: Config;
  policy: WebhookPolicy;
  /** Für Tests: HTTP-Zugriffe der Verbindungen abfangen. */
  fetch?: typeof fetch;
  /** Dateispeicher – für Unterschriften in der PDF-Antwortkopie (ohne: nur Hinweis). */
  storage?: Storage;
}

/** PDF der Antwort als Mail-Anhang. */
async function pdfAttachment(deps: WorkerDeps, ctx: NonNullable<Awaited<ReturnType<typeof loadContext>>>, template?: { title?: string; intro?: string; includeAnswers?: boolean; fileName?: string }) {
  const bytes = await submissionPdf({
    def: ctx.def,
    sub: ctx.sub,
    ...(ctx.lang ? { lang: ctx.lang } : {}),
    ...(template ? { template } : {}),
    ...(deps.storage ? { loadFile: (ref: FileRef) => fileBytes(deps, ref) } : {}),
  });
  return { filename: pdfFileName(ctx.def.title, ctx.sub.createdAt, template?.fileName), content: Buffer.from(bytes).toString("base64"), contentType: "application/pdf", encoding: "base64" as const };
}

async function fileBytes(deps: WorkerDeps, ref: FileRef): Promise<Uint8Array | null> {
  const [row] = await deps.db.select({ key: schema.files.storageKey }).from(schema.files).where(eq(schema.files.id, ref.fileId));
  return row && deps.storage ? readStored(deps.storage.stream(row.key)) : null;
}

async function loadContext(db: Db, formId: string, submissionId: string) {
  const [row] = await db
    .select({ form: schema.forms, sub: schema.submissions, version: schema.formVersions })
    .from(schema.submissions)
    .innerJoin(schema.forms, eq(schema.forms.id, schema.submissions.formId))
    .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
    .where(and(eq(schema.submissions.id, submissionId), eq(schema.forms.id, formId)))
    .limit(1);
  if (!row) return null;
  const sub: SubmissionView & { endingId: string | null } = {
    id: row.sub.id,
    createdAt: row.sub.createdAt,
    status: row.sub.status,
    answers: row.sub.answers as Record<string, unknown>,
    other: row.sub.other as Record<string, string>,
    hidden: row.sub.hidden as Record<string, string>,
    variables: row.sub.variables as Record<string, number | string>,
    endingId: row.sub.endingId,
  };
  const lang = typeof (row.sub.meta as { lang?: unknown })?.lang === "string" ? ((row.sub.meta as { lang: string }).lang) : undefined;
  return { checkinCode: row.sub.checkinCode, form: row.form, def: normalizeStored(row.version.definition), versionId: row.version.id, automations: Automations.parse(row.form.automations ?? {}), sub, lang, isTest: row.sub.isTest };
}

/** Führt einen Job aus. Wirft bei vorübergehenden Fehlern (→ Wiederholung). */
export async function runJob(deps: WorkerDeps, payload: JobPayload): Promise<void> {
  if (payload.type === "email" && payload.kind === "invite") {
    const [row] = await deps.db
      .select({ inv: schema.invitees, form: schema.forms })
      .from(schema.invitees)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.invitees.formId))
      .where(eq(schema.invitees.id, payload.inviteeId));
    // Inzwischen beantwortet, abgemeldet oder gelöscht → nichts senden.
    if (!row || row.inv.completedAt || (payload.reminder && row.inv.optedOut)) return;
    // Geplanter Versand: inzwischen aufgehoben oder schon verschickt → nichts tun. Formular nicht (mehr) online → wieder „neu“.
    if (payload.scheduled) {
      if (!row.inv.scheduledAt || row.inv.sentAt) return;
      if (row.form.status !== "live") {
        await deps.db.update(schema.invitees).set({ scheduledAt: null }).where(eq(schema.invitees.id, row.inv.id));
        return;
      }
    }
    const [version] = row.form.publishedVersionId ? await deps.db.select().from(schema.formVersions).where(eq(schema.formVersions.id, row.form.publishedVersionId)) : [];
    const def = normalizeStored(version?.definition ?? row.form.draft);
    const inv = Automations.parse(row.form.automations ?? {}).invitations;
    const data = (row.inv.data ?? {}) as Record<string, string>;
    // Aus einer Empfängerliste: Abmeldelink nur, wenn die Liste ihn erlaubt.
    const [list] = row.inv.recipientId
      ? await deps.db
          .select({ name: schema.recipientLists.name, allow: schema.recipientLists.allowUnsubscribe, unsubscribedAt: schema.recipients.unsubscribedAt })
          .from(schema.recipients)
          .innerJoin(schema.recipientLists, eq(schema.recipientLists.id, schema.recipients.listId))
          .where(eq(schema.recipients.id, row.inv.recipientId))
      : [];
    // Inzwischen von der Liste abgemeldet → keine Einladung mehr.
    if (list?.allow && list.unsubscribedAt) {
      if (payload.scheduled) await deps.db.update(schema.invitees).set({ scheduledAt: null }).where(eq(schema.invitees.id, row.inv.id));
      return;
    }
    const base = deps.config.PUBLIC_BASE_URL;
    const footer = list ? (list.allow ? { kind: "unsubscribe" as const, url: `${base}/api/v1/public/invites/${row.inv.token}/unsubscribe`, listName: list.name } : { kind: "none" as const }) : { kind: "stop" as const };
    // Spalten, die wie ein Hidden Field heißen, landen im Link (z. B. „schule“).
    const params = def.hiddenFields.filter((h) => data[h.name]).map((h) => `&${encodeURIComponent(h.name)}=${encodeURIComponent(data[h.name]!)}`).join("");
    await deps.mailer.send(
      inviteMail({
        def,
        to: row.inv.email,
        name: row.inv.name,
        data,
        footer,
        subject: inv.subject,
        body: inv.body,
        link: `${base}/f/${row.form.slug}?i=${row.inv.token}${params}`,
        stopUrl: `${deps.config.PUBLIC_BASE_URL}/api/v1/public/invites/${row.inv.token}/stop`,
        reminder: payload.reminder,
        question: questionFor(def, inv, row.inv, { full: inv.questionInMail ? await fullChoices(deps.db, row.form.id, def) : new Set() }),
        direct: inv.answerOnClick === "direct",
        teaseNext: inv.teaseNext,
        logoUrl: await mailLogoUrl(deps.db, def.theme.logoUrl, deps.config.PUBLIC_BASE_URL).catch(() => null),
      }),
    );
    if (payload.scheduled) await deps.db.update(schema.invitees).set({ sentAt: new Date(), scheduledAt: null }).where(eq(schema.invitees.id, row.inv.id));
    return;
  }
  if (payload.type === "email" && payload.kind === "report") {
    const r = await buildReport(deps.db, payload.formId, payload.period);
    if (!r) return;
    const to = payload.to ?? r.automations.report.to;
    if (!to.length) return;
    await deps.mailer.send(reportMail({ def: r.def, summary: r.summary, prevTotal: r.prevTotal, period: payload.period, to, url: `${deps.config.PUBLIC_BASE_URL}/app/forms/${r.form.id}/antworten` }));
    return;
  }
  if (payload.type === "payment" && payload.kind === "expire_attempt") {
    await expireAttempt(deps, payload.attemptId);
    return;
  }
  if (payload.type === "payment") {
    const [p] = await deps.db.select().from(schema.payments).where(eq(schema.payments.id, payload.paymentId));
    if (!p || p.status !== "paid") return;
    const ctx = await loadContext(deps.db, p.formId, p.submissionId);
    if (!ctx) return;
    const fieldId = ctx.automations.confirmation.emailFieldId ?? indexForm(ctx.def).fields.find((f) => f.type === "email")?.id;
    const field = fieldId ? indexForm(ctx.def).fieldById.get(fieldId) : undefined;
    const to = fieldId ? ctx.sub.answers[fieldId] : undefined;
    if (!field || field.type !== "email" || typeof to !== "string" || validateAnswer(field, to).length) return;
    await deps.mailer.send(paymentReceivedMail({ def: localize(ctx.def, ctx.lang), to, amount: formatMoney(p.amountCents, p.currency, (ctx.lang ?? ctx.def.settings.language).startsWith("en") ? "en-GB" : "de-DE"), reference: p.reference }));
    return;
  }
  if (payload.type === "poll") {
    const [d] = await deps.db.select().from(schema.pollDecisions).where(eq(schema.pollDecisions.id, payload.decisionId));
    // Inzwischen anders entschieden oder zurückgenommen → diese Nachricht nicht mehr senden.
    if (!d) return;
    const ctx = await loadContext(deps.db, payload.formId, payload.submissionId);
    if (!ctx || ctx.isTest || ctx.sub.status === "cancelled") return;
    const fieldId = ctx.automations.confirmation.emailFieldId ?? indexForm(ctx.def).fields.find((f) => f.type === "email")?.id;
    const emailField = fieldId ? indexForm(ctx.def).fieldById.get(fieldId) : undefined;
    const to = fieldId ? ctx.sub.answers[fieldId] : undefined;
    if (!emailField || emailField.type !== "email" || typeof to !== "string" || validateAnswer(emailField, to).length) return;
    // Termin aus der aktuell veröffentlichten Fassung (dort wurde festgelegt).
    const [pv] = ctx.form.publishedVersionId ? await deps.db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, ctx.form.publishedVersionId)) : [];
    const lang = ctx.lang ?? ctx.def.settings.language;
    const def = localize(normalizeStored(pv?.definition ?? ctx.form.draft), lang);
    const poll = indexForm(def).fieldById.get(d.fieldId);
    const option = poll?.type === "poll" ? poll.options.find((o) => o.id === d.optionId) : undefined;
    if (!poll || poll.type !== "poll" || !option) return;
    const ics = option.date
      ? buildIcs([
          {
            uid: `${d.id}@fobu`,
            ...(option.start ? { start: `${option.date}T${option.start}`, ...(option.end ? { end: `${option.date}T${option.end}` } : {}) } : { start: option.date, allDay: true }),
            summary: [def.title, option.label].filter(Boolean).join(" – "),
            ...(poll.location ? { location: poll.location } : {}),
            url: `${deps.config.PUBLIC_BASE_URL}/f/${ctx.form.slug}`,
          },
        ])
      : undefined;
    await deps.mailer.send(
      pollDecidedMail({
        def,
        to,
        lang,
        option: formatPollOption(option, lang),
        ...(poll.location ? { location: poll.location } : {}),
        message: d.message,
        ...(ics ? { ics } : {}),
        ...(resultsEnabled(def) ? { resultsUrl: resultsUrl(deps.config, ctx.form.slug, ctx.sub.id) } : {}),
      }),
    );
    return;
  }
  if (payload.type === "approval") {
    await runApprovalJob(deps, payload, (formId, submissionId) => loadContext(deps.db, formId, submissionId));
    return;
  }
  if (payload.type === "integration") {
    await runIntegration({ db: deps.db, config: deps.config, ...(deps.fetch ? { fetch: deps.fetch } : {}) }, payload.integrationId, payload.submissionId);
    return;
  }
  const ctx = await loadContext(deps.db, payload.formId, payload.submissionId);
  // Antwort inzwischen gelöscht (z. B. DSGVO-Löschung) → nichts mehr zu tun.
  if (!ctx) return;
  const { form, def, sub, automations } = ctx;
  // Testantworten aus der Vorschau: Mails mit „[Test]“ im Betreff, Webhooks mit `test: true`.
  const mark = <M extends { subject: string }>(m: M): M => (ctx.isTest ? { ...m, subject: `[Test] ${m.subject}` } : m);

  if (payload.type === "webhook") {
    const hook = automations.webhooks.find((w) => w.id === payload.webhookId);
    if (!hook || !hook.enabled) return;
    const event = payload.event ?? "submission.created";
    // Stabiler Zustellschlüssel: bei Wiederholungen gleich – Empfänger können Doppelte erkennen.
    const deliveryId = `${sub.id}.${event}.${hook.id}`;
    const res = await deliver(hook.url, hook.secret, { ...buildPayload(event, form, ctx.versionId, def, sub), ...(ctx.isTest ? { test: true } : {}) }, deps.policy, 10_000, deliveryId);
    await deps.db.insert(schema.webhookDeliveries).values({
      id: newId(),
      formId: form.id,
      webhookId: hook.id,
      submissionId: sub.id,
      event,
      statusCode: res.statusCode,
      ok: res.ok ? 1 : 0,
      error: res.error,
      durationMs: res.durationMs,
    });
    if (!res.ok) throw new Error(res.error ?? "Webhook fehlgeschlagen");
    return;
  }

  if (payload.kind === "team") {
    const n = automations.notifications.find((x) => x.id === payload.notificationId);
    if (!n || !n.enabled) return;
    const replyTo = n.replyToFieldId && typeof sub.answers[n.replyToFieldId] === "string" ? (sub.answers[n.replyToFieldId] as string) : undefined;
    const msg = mark(teamNotification({ def, sub, to: n.to, ...(n.subject ? { subject: n.subject } : {}), ...(replyTo ? { replyTo } : {}), adminUrl: `${deps.config.PUBLIC_BASE_URL}/app/forms/${form.id}/antworten` }));
    if (n.attachPdf) msg.attachments = [...(msg.attachments ?? []), await pdfAttachment(deps, ctx)];
    await deps.mailer.send(msg);
    return;
  }

  const c = automations.confirmation;
  if (!c.enabled || !c.emailFieldId) return;
  const field = indexForm(def).fieldById.get(c.emailFieldId);
  const to = sub.answers[c.emailFieldId];
  // Nur an geprüfte Adressen schicken – Formulare dürfen kein Spam-Relay werden.
  if (!field || field.type !== "email" || typeof to !== "string" || validateAnswer(field, to).length) return;
  if (sub.status === "cancelled") return;

  // Storno-Link: Token wird erst beim Versand erzeugt; gespeichert ist nur sein Hash.
  let manageUrl: string | undefined;
  const editUntil = selfEditUntil(def, sub, form);
  if (c.allowCancel || editUntil) {
    const token = randomBytes(24).toString("base64url");
    await deps.db.update(schema.submissions).set({ manageTokenHash: createHash("sha256").update(token).digest("hex") }).where(eq(schema.submissions.id, sub.id));
    manageUrl = `${deps.config.PUBLIC_BASE_URL}/f/${form.slug}/verwalten#${token}`;
  }
  // Mail in der Sprache, in der das Formular ausgefüllt wurde.
  const lang = ctx.lang ?? def.settings.language;
  const ldef = localize(def, lang);
  const L = mailTexts(lang);
  const own = lang !== def.settings.language ? c.translations[lang] : undefined;
  const events = sub.status === "confirmed" && c.attachCalendar ? eventsFor(ldef, sub, `${deps.config.PUBLIC_BASE_URL}/f/${form.slug}?lang=${lang}`) : [];
  const promoted = payload.kind === "promoted";
  const updated = payload.kind === "updated";
  const notice = promoted ? L.promoted : updated ? L.updated : sub.status === "waitlist" ? L.waitlist : undefined;
  // Offene Zahlung: Betrag und Link zur Bezahlseite.
  // Warteliste zahlt erst nach dem Nachrücken – dann kommt der Link mit der Nachrück-Mail.
  const [pay] = sub.status === "confirmed" && !ctx.isTest ? await deps.db.select().from(schema.payments).where(eq(schema.payments.submissionId, sub.id)) : [];
  const payment =
    pay && ["open", "pending", "failed", "expired"].includes(pay.status)
      ? {
          amount: formatMoney(pay.amountCents, pay.currency),
          lines: (pay.lines as PaymentLine[]).map((l) => ({ label: l.quantity > 1 ? `${l.label} × ${l.quantity}` : l.label, value: formatMoney(l.totalCents, pay.currency) })),
          url: `${deps.config.PUBLIC_BASE_URL}/f/${form.slug}/zahlung#${paymentToken(deps.config.SESSION_SECRET, pay.id)}`,
        }
      : undefined;
  const confirmation = mark(confirmationMail({
      ...(payment ? { payment } : {}),
      def: ldef,
      sub,
      to,
      lang,
      subject: promoted ? L.promotedSubject(ldef.title) : updated ? L.updatedSubject(ldef.title) : (own?.subject || c.subject),
      body: own?.body || c.body,
      includeAnswers: c.includeAnswers,
      ...(c.replyTo ? { replyTo: c.replyTo } : {}),
      ...(manageUrl ? { manageUrl, manage: { cancel: c.allowCancel, ...(editUntil ? { editUntil } : {}) } } : {}),
      ...(notice ? { notice } : {}),
      ...(resultsEnabled(def) && !ctx.isTest ? { resultsUrl: resultsUrl(deps.config, form.slug, sub.id) } : {}),
      ...(events.length ? { ics: buildIcs(events) } : {}),
      ...(c.includeTicket && sub.status === "confirmed" && ctx.checkinCode
        ? { ticket: { code: ctx.checkinCode, gifBase64: qrGifBase64(`${deps.config.PUBLIC_BASE_URL}/app/c/${ctx.checkinCode}`) } }
        : {}),
    }));
  // PDF: Antwortkopie bzw. einfaches Dokument aus der Vorlage (z. B. Teilnahmebestätigung).
  if (c.pdf.enabled && !promoted) {
    const tpl = { ...(c.pdf.title ? { title: c.pdf.title } : {}), ...(c.pdf.intro ? { intro: c.pdf.intro } : {}), includeAnswers: c.pdf.includeAnswers, ...(c.pdf.fileName ? { fileName: c.pdf.fileName } : {}) };
    confirmation.attachments = [...(confirmation.attachments ?? []), await pdfAttachment(deps, ctx, tpl)];
  }
  // Dokumentvorlagen, die mit der Bestätigung verschickt werden (z. B. Rechnung, Teilnahmebescheinigung) –
  // nur für bestätigte Plätze; wer von der Warteliste nachrückt, bekommt sie mit der Nachrück-Mail.
  if (sub.status === "confirmed" && !ctx.isTest) {
    for (const t of ctx.automations.documents) {
      if (!t.attachToConfirmation || !documentApplies(t, ctx.sub)) continue;
      const d = await buildDocument({ db: deps.db, ...(deps.storage ? { storage: deps.storage } : {}) }, { formId: ctx.form.id, def: ctx.def, sub: ctx.sub, template: t, ...(ctx.lang ? { lang: ctx.lang } : {}) });
      confirmation.attachments = [...(confirmation.attachments ?? []), { filename: d.fileName, content: Buffer.from(d.bytes).toString("base64"), contentType: "application/pdf", encoding: "base64" as const }];
    }
  }
  await deps.mailer.send(confirmation);
}

const rowsOf = (r: unknown) => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;

/** Holt den nächsten fälligen Job (SKIP LOCKED: mehrere API-Instanzen sind sicher). */
async function claim(db: Db) {
  const res = await db.execute(sql`
    update ${schema.jobs} set status = 'running', attempts = attempts + 1, run_at = now()
    where id = (
      select id from ${schema.jobs}
      where status = 'pending' and run_at <= now()
      order by run_at
      limit 1
      for update skip locked
    )
    returning id, payload, attempts`);
  const row = rowsOf(res)[0];
  return row ? { id: String(row.id), payload: row.payload as JobPayload, attempts: Number(row.attempts) } : null;
}

/** Arbeitet fällige Jobs ab. Gibt die Anzahl erledigter Jobs zurück. */
export async function processDueJobs(deps: WorkerDeps, max = 20): Promise<number> {
  let n = 0;
  for (; n < max; n++) {
    const job = await claim(deps.db);
    if (!job) break;
    try {
      await runJob(deps, job.payload);
      await deps.db.update(schema.jobs).set({ status: "done", lastError: null }).where(eq(schema.jobs.id, job.id));
    } catch (e) {
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      const giveUp = job.attempts >= MAX_ATTEMPTS;
      const delay = BACKOFF_S[Math.min(job.attempts - 1, BACKOFF_S.length - 1)]!;
      await deps.db
        .update(schema.jobs)
        .set({ status: giveUp ? "failed" : "pending", lastError: msg, runAt: new Date(Date.now() + delay * 1000) })
        .where(eq(schema.jobs.id, job.id));
      console.error(`[jobs] ${job.payload.type} fehlgeschlagen (Versuch ${job.attempts}${giveUp ? ", aufgegeben" : ""}): ${msg}`);
    }
  }
  return n;
}

/** Hängengebliebene Jobs (Absturz mitten in der Arbeit) wieder freigeben, alte erledigte aufräumen. */
export async function maintainJobs(db: Db) {
  await db.update(schema.jobs).set({ status: "pending" }).where(and(eq(schema.jobs.status, "running"), lt(schema.jobs.runAt, new Date(Date.now() - 15 * 60_000))));
  await db.delete(schema.jobs).where(and(eq(schema.jobs.status, "done"), lt(schema.jobs.createdAt, new Date(Date.now() - 7 * 864e5))));
}

export function startWorker(deps: WorkerDeps, intervalMs = 2000) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await processDueJobs(deps);
    } catch (e) {
      console.error("[jobs] Worker-Fehler", e);
    } finally {
      busy = false;
    }
  };
  const t = setInterval(tick, intervalMs);
  const m = setInterval(() => void maintainJobs(deps.db).catch(() => {}), 5 * 60_000);
  // Berichte: alle 30 Minuten prüfen, ob einer fällig ist (versendet wird ab 7 Uhr).
  const reports = () => {
    void scheduleReports(deps.db).catch((e) => console.error("[reports]", e));
    void scheduleReminders(deps.db).catch((e) => console.error("[reminders]", e));
    void scheduleApprovalReminders(deps.db).catch((e) => console.error("[approvals]", e));
    // Protokoll ein Jahr aufbewahren.
    void deps.db.delete(schema.auditLog).where(lt(schema.auditLog.createdAt, new Date(Date.now() - 365 * 864e5))).catch((e) => console.error("[audit]", e));
  };
  reports();
  const r = setInterval(reports, 30 * 60_000);
  return () => (clearInterval(t), clearInterval(m), clearInterval(r));
}
