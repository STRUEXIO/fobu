import { uiText, withLanguage, uiRegion } from "./uiLanguage";
import { and, desc, eq, inArray, sql, isNull } from "drizzle-orm";
import { pdfFileName, readStored, submissionPdf } from "./pdf";
import { registerIntegrationRoutes } from "./integrations/routes";
import { registerWorkbenchRoutes } from "./workbench";
import { registerLibraryRoutes } from "./library";
import { APPROVAL_CLOSED, approvalStatusOf, registerApprovalPublicRoutes, registerApprovalRoutes } from "./approvals";
import { checkLookups, registerDataSourceRoutes, registerLookupPublicRoutes } from "./lookups";
import { registerLiveResultPublicRoutes, registerPollRoutes, resultsEnabled, resultsToken } from "./liveresults";
import { registerPostalRoutes } from "./postal";
import { PAYMENT_LOCKED, paymentToken, registerPaymentPublicRoutes, registerPaymentRoutes } from "./payments";
import { existingAnswers, updateExisting } from "./update-existing";
import { deleteResume, loadResume, saveResume, selfEditChanges, selfEditDefinition, selfEditMode, selfEditUntil } from "./resume";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import { blocksPublish, diffDefinitions, formatAnswer, indexForm, inviteAnswers, isMailQuestion, completesWith, lintForm, mailQuestion, parseUrlValue, priceFieldIds, qualityCheck } from "@fobu/engine";
import { cancelSubmission } from "./registrations";
import { readTable } from "./xlsx";
import { registerAssetRoutes, registerPublicAssetRoutes } from "./assets";
import { cardPreview, InstanceSettings, parseInstance } from "./instance";
import { type Env, json, pick, publicFormRow, type RouteCtx } from "./routes/shared";
import { registerCheckinRoutes } from "./routes/checkin";
import { registerDocumentRoutes } from "./routes/documents";
import { analysisModule } from "./routes/analysis";
import { registerSubmissionRoutes } from "./routes/submissions";
import { folderFinder, registerAccessRoutes } from "./routes/access";
import { registerRecipientRoutes } from "./routes/recipients";
import { ownerOnly, registerTeamRoutes } from "./routes/team";
import { addInvitees, fullChoices, mergeMailClick, inviteMail, isInviteToken, mailLogoUrl, parseRecipients, sendInvites, unscheduleInvites } from "./invites";
import { KEY_FORBIDDEN, userFromApiKey } from "./apikeys";
import { folderLevel, formLevel, isLevel, type Level, loadAccess, rank, requireLevel } from "./permissions";
import { editSubmission } from "./inbox";
import { countDaily, durationFrom, issueAccessToken, spamReason, verifyAccessToken } from "./access";
import { createHash } from "node:crypto";
import { createSession, currentUser, destroySession, hashPassword, NO_PASSWORD, verifyPassword } from "./auth";
import type { Config } from "./config";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import { clientIp, rateLimit } from "./ratelimit";
import { registerEmailVerifyRoutes, unverifiedEmails } from "./emailverify";
import { registerLiveAdminRoutes, registerLivePublicRoutes } from "./live";
import { ssoModule } from "./routes/sso";
import { checkUpload, countSubmissions, createForm, formClosedReason, HttpError, loadPublished, loadVersion, parseDefinition, publishForm, remainingSeats, testVersion, realSubmission, savePartial, submit, normalizeStored } from "./services";
import type { Storage } from "./storage";
import { Automations, type FormDefinition, Invitations } from "@fobu/schema";
import type { Mailer } from "./mail";
import { type AiClient, disabledAi } from "./ai/client";
import { generateForm, specToDefinition } from "./ai/generate";
import { parseQuestionText } from "./import/text";
import { extractLoadData, fetchGoogleForm, googleToSpec } from "./import/google";
import { editWithAi } from "./ai/edit";
import { buildPayload, checkTarget, deliver, newWebhookSecret, parseAllowedHosts, type WebhookPolicy } from "./webhooks";

export interface AppDeps {
  db: Db;
  storage: Storage;
  config: Config;
  mailer?: Mailer;
  ai?: AiClient;
  /** Überschreibbar für Tests; sonst aus der Konfiguration. */
  webhookPolicy?: WebhookPolicy;
  /** Für Tests: HTTP-Zugriffe der Verbindungen (Google, Microsoft, HubSpot, Brevo) abfangen. */
  fetch?: typeof fetch;
}

export function policyFromConfig(config: Config): WebhookPolicy {
  return { allowPrivate: config.WEBHOOK_ALLOW_PRIVATE, allowedHosts: parseAllowedHosts(config.WEBHOOK_ALLOWED_HOSTS) };
}

export function createApp({ db, storage, config, mailer, webhookPolicy, ai = disabledAi, fetch: integrationFetch }: AppDeps) {
  const app = new Hono<Env>().basePath("/api");
  const policy = webhookPolicy ?? policyFromConfig(config);

  /** Passwortgeschützte Formulare: Einreichen, Hochladen, Zwischenspeichern nur mit gültigem Zugangs-Token. */
  async function requireAccess(versionId: string, token: string | undefined) {
    const [target] = await db
      .select({ formId: schema.forms.id, hash: schema.forms.accessPasswordHash })
      .from(schema.formVersions)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.formVersions.formId))
      .where(eq(schema.formVersions.id, versionId))
      .limit(1);
    if (target?.hash && !verifyAccessToken(config.SESSION_SECRET, target.formId, token)) throw new HttpError(401, uiText("Für dieses Formular ist ein Passwort nötig."));
  }
  const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

  async function openInvitation(token: string) {
    const [inv] = await db.select().from(schema.invitations).where(eq(schema.invitations.id, sha256(token))).limit(1);
    if (!inv || inv.acceptedAt || inv.expiresAt < new Date()) throw new HttpError(410, uiText("Diese Einladung ist ungültig oder abgelaufen. Bitte um eine neue."));
    return inv;
  }

  const secure = secureHeaders({ crossOriginResourcePolicy: "same-origin" });
  // Bibliotheksdateien dürfen eingebettet und von Formularen auf anderen Domains geladen werden.
  app.use("*", (c, next) => withLanguage(c.req.query("lang") || c.req.header("x-fobu-language") || c.req.header("accept-language"), next));
  app.use("*", (c, next) => (c.req.path.startsWith("/api/v1/public/assets/") ? next() : secure(c, next)));
  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json(err.body ?? { ok: false, message: err.message }, err.status);
    console.error(err);
    return c.json({ ok: false, message: uiText("Interner Fehler") }, 500);
  });

  app.get("/health", async (c) => {
    await db.execute(sql`select 1`);
    return c.json({ ok: true });
  });

  /* ------------------------- Öffentlich ------------------------- */
  const pub = new Hono<Env>();
  const ipKey = (c: Parameters<Parameters<typeof rateLimit>[0]["key"]>[0]) => clientIp(c, config.TRUST_PROXY_HOPS);
  /** Protokolleintrag (Fehler beim Schreiben brechen nie die eigentliche Aktion ab). */
  const auditRaw = async (workspaceId: string | null, userId: string | null, userLabel: string | null, action: string, target: { type?: string; id?: string; label?: string | null } = {}, details?: unknown, ip?: string) => {
    try {
      await db.insert(schema.auditLog).values({
        id: newId(),
        workspaceId: workspaceId ?? "-",
        userId,
        userLabel,
        action,
        targetType: target.type ?? null,
        targetId: target.id ?? null,
        targetLabel: target.label ?? null,
        details: details === undefined ? null : (details as object),
        ip: ip ?? null,
      });
    } catch (e) {
      console.error("[audit]", e);
    }
  };
  const audit = (c: Context<Env>, action: string, target: { type?: string; id?: string; label?: string | null } = {}, details?: unknown) => {
    const u = c.get("user");
    return auditRaw(u.workspaceId, u.id, u.cap ? u.name : u.email, action, target, details, ipKey(c));
  };

  const analysis = analysisModule({ db, config, mailer, ai, ipKey, audit });

  pub.get("/forms/:slug", async (c) => {
    const { form, version, def } = await loadPublished(db, c.req.param("slug"));
    c.header("Cache-Control", "no-store");
    // Passwortschutz: ohne gültiges Token nur Titel und Design – keine Fragen.
    if (form.accessPasswordHash && !verifyAccessToken(config.SESSION_SECRET, form.id, c.req.header("x-fobu-access"))) {
      return c.json({ passwordRequired: true, title: def.title, theme: def.theme }, 401);
    }
    const reason = formClosedReason(form, def, await countSubmissions(db, form.id, { excludeCancelled: true }));
    // Persönlicher Link: als geöffnet markieren und Name/E-Mail zum Vorausfüllen mitgeben.
    const token = c.req.query("i");
    let invite: { name: string | null; email: string; completed: boolean } | null = null;
    if (isInviteToken(token)) {
      const [inv] = await db.select().from(schema.invitees).where(and(eq(schema.invitees.token, token), eq(schema.invitees.formId, form.id))).limit(1);
      if (inv) {
        invite = { name: inv.name, email: inv.email, completed: !!inv.completedAt };
        if (!inv.openedAt) await db.update(schema.invitees).set({ openedAt: new Date() }).where(eq(schema.invitees.id, inv.id));
      }
    }
    if (!invite && (def.settings.limitOnePer === "token" || Automations.parse(form.automations ?? {}).invitations.onlyInvited)) {
      return c.json({ inviteRequired: true, title: def.title, theme: def.theme }, 403);
    }
    if (c.req.query("count") !== "0") await countDaily(db, form.id, "views").catch(() => {});
    // Fortsetzungslink (?r=…): gespeicherten Zwischenstand mitgeben.
    const resume = def.settings.resumeLinks ? await loadResume(db, form.id, c.req.query("r")) : null;
    return c.json({ versionId: version.id, definition: def, remaining: await remainingSeats(db, form.id, def), closed: reason !== null, ...(invite ? { invite } : {}), ...(resume ? { resume } : {}) });
  });

  pub.post("/forms/:slug/unlock", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
    const { form } = await loadPublished(db, c.req.param("slug"));
    const body = (await json(c)) as { password?: unknown };
    if (!form.accessPasswordHash) return c.json({ token: issueAccessToken(config.SESSION_SECRET, form.id) });
    if (typeof body?.password !== "string" || !(await verifyPassword(body.password, form.accessPasswordHash))) {
      throw new HttpError(403, uiText("Das Passwort stimmt nicht."));
    }
    return c.json({ token: issueAccessToken(config.SESSION_SECRET, form.id) });
  });

  /** Abmeldung von Erinnerungen – direkt aus der Mail, ohne Anmeldung. */
  pub.get("/invites/:token/stop", async (c) => {
    const token = c.req.param("token");
    if (isInviteToken(token)) await db.update(schema.invitees).set({ optedOut: 1 }).where(eq(schema.invitees.token, token));
    return c.html(
      `<!doctype html><html lang="${uiRegion().slice(0, 2)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${uiText("Abgemeldet")}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem;line-height:1.5"><h1 style="font-size:1.4rem">${uiText("Erledigt")}</h1><p>${uiText("Du bekommst zu diesem Formular keine Erinnerungen mehr. Dein persönlicher Link funktioniert weiterhin.")}</p></body></html>`,
    );
  });

  /**
   * Abmeldung von einer Empfängerliste. GET zeigt nur eine Bestätigung mit Knopf – Virenscanner, die Links in Mails
   * vorab öffnen, melden so niemanden ab. POST meldet ab (auch die Ein-Klick-Abmeldung des Mailprogramms, RFC 8058).
   */
  const page = (title: string, body: string) =>
    `<!doctype html><html lang="${uiRegion().slice(0, 2)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem;line-height:1.5">${body}</body></html>`;
  const listOfInvite = async (token: string) => {
    if (!isInviteToken(token)) return null;
    const [r] = await db
      .select({ invId: schema.invitees.id, recipientId: schema.recipients.id, listName: schema.recipientLists.name, allow: schema.recipientLists.allowUnsubscribe, done: schema.recipients.unsubscribedAt })
      .from(schema.invitees)
      .innerJoin(schema.recipients, eq(schema.recipients.id, schema.invitees.recipientId))
      .innerJoin(schema.recipientLists, eq(schema.recipientLists.id, schema.recipients.listId))
      .where(eq(schema.invitees.token, token))
      .limit(1);
    return r && r.allow ? r : null;
  };
  pub.get("/invites/:token/unsubscribe", async (c) => {
    const r = await listOfInvite(c.req.param("token"));
    if (!r) return c.html(page(uiText("Nicht gefunden"), `<h1 style="font-size:1.4rem">Link ungültig</h1><p>Dieser Abmeldelink ist nicht (mehr) gültig.</p>`), 404);
    const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
    if (r.done) return c.html(page(uiText("Abgemeldet"), `<h1 style="font-size:1.4rem">${uiText("Schon erledigt")}</h1><p>${esc(uiText("Du bekommst keine Einladungen mehr aus „{0}“.", r.listName))}</p>`));
    return c.html(
      page(
        uiText("Abmelden"),
        `<h1 style="font-size:1.4rem">${uiText("Keine Einladungen mehr?")}</h1><p>${esc(uiText("Du bekommst dann keine Einladungen mehr aus „{0}“. Dein persönlicher Link zu diesem Formular funktioniert weiterhin.", r.listName))}</p><form method="post"><button style="font:inherit;font-weight:600;padding:.7rem 1.1rem;border-radius:.5rem;border:0;background:#111827;color:#fff;cursor:pointer">${uiText("Abmelden")}</button></form>`,
      ),
    );
  });
  pub.post("/invites/:token/unsubscribe", async (c) => {
    const r = await listOfInvite(c.req.param("token"));
    if (r) {
      await db.update(schema.recipients).set({ unsubscribedAt: new Date() }).where(and(eq(schema.recipients.id, r.recipientId), isNull(schema.recipients.unsubscribedAt)));
      await db.update(schema.invitees).set({ optedOut: 1 }).where(eq(schema.invitees.recipientId, r.recipientId));
    }
    return c.html(page(uiText("Abgemeldet"), `<h1 style="font-size:1.4rem">${uiText("Erledigt")}</h1><p>${uiText("Du bekommst aus dieser Liste keine Einladungen mehr.")}</p>`));
  });

  /**
   * „Sofort werten“: Antwortknopf der Einladungsmail. Der Renderer ruft das erst auf, wenn die Seite sichtbar ist
   * (nie per GET – Mailfilter, die Links vorab öffnen, lösen so nichts aus). Erste Antwort legt die Antwort an,
   * spätere Klicks ändern genau diese eine Angabe. Passt der Klick nicht (mehr) für eine Sofort-Antwort → needsForm.
   */
  // Grenzen je Einladung (Tippen auf der Antwortseite) und großzügig je Adresse – Schulen und Firmen teilen sich oft eine IP.
  pub.post("/invites/:token/answer", rateLimit({ perMinute: 600, key: ipKey }), rateLimit({ perMinute: 40, key: (c) => `inv:${c.req.param("token")}` }), async (c) => {
    const token = c.req.param("token");
    const needsForm = () => c.json({ ok: false, needsForm: true }, 409);
    if (!isInviteToken(token)) throw new HttpError(404, uiText("Einladung nicht gefunden"));
    const [row] = await db.select({ inv: schema.invitees, form: schema.forms }).from(schema.invitees).innerJoin(schema.forms, eq(schema.forms.id, schema.invitees.formId)).where(eq(schema.invitees.token, token)).limit(1);
    if (!row) throw new HttpError(404, uiText("Einladung nicht gefunden"));
    const { form } = row;
    const inv = Automations.parse(form.automations ?? {}).invitations;
    if (form.status !== "live" || !form.publishedVersionId || !inv.questionInMail || inv.answerOnClick !== "direct") return needsForm();
    const [version] = await db.select().from(schema.formVersions).where(eq(schema.formVersions.id, form.publishedVersionId));
    const def = normalizeStored(version!.definition);
    const body = (await json(c)) as { key?: unknown; value?: unknown; answer?: unknown; hidden?: unknown; language?: unknown };
    if (typeof body?.key !== "string" || (typeof body.value !== "string" && body.answer === undefined)) throw new HttpError(400, uiText("Antwort fehlt"));
    const field = indexForm(def).fieldByKey.get(body.key);
    if (!field) throw new HttpError(400, uiText("Unbekannte Frage"));
    const prefill = inviteAnswers(def, { email: row.inv.email, name: row.inv.name });
    const q = mailQuestion(def, prefill, { full: await fullChoices(db, form.id, def) });
    if (!isMailQuestion(q) || q.field.id !== field.id || !q.completes.length) return needsForm();
    // Knopf aus der Mail (Text wie im Link) oder ganzer Wert von der Antwortseite (z. B. alle Termine).
    let answer: unknown = typeof body.value === "string" ? parseUrlValue(field, body.value) : body.answer;
    const [prev] = row.inv.submissionId ? await db.select({ answers: schema.submissions.answers }).from(schema.submissions).where(eq(schema.submissions.id, row.inv.submissionId)) : [];
    const before = (prev?.answers as Record<string, unknown> | undefined)?.[field.id];
    // Ein weiterer Klick in der Mail ergänzt statt zu ersetzen: Terminumfrage/Matrix je Zeile, Mehrfachauswahl um die Option.
    if (typeof body.value === "string" && before !== undefined && answer !== undefined) {
      const merged = mergeMailClick(field, before, answer);
      if (completesWith(def, prefill, field, merged)) answer = merged;
    }
    if (answer === undefined || !completesWith(def, prefill, field, answer)) return needsForm();
    const hidden = body.hidden && typeof body.hidden === "object" ? Object.fromEntries(Object.entries(body.hidden as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string").slice(0, 50)) : {};
    if (!row.inv.completedAt) {
      try {
        const res = await submit(db, form.publishedVersionId, { answers: { ...prefill, [field.id]: answer }, hidden, ...(typeof body.language === "string" ? { language: body.language.slice(0, 10) } : {}) }, {
          inviteToken: token,
          via: "mail",
          userAgent: c.req.header("user-agent"),
          language: c.req.header("accept-language"),
          ...(typeof body.language === "string" ? { formLanguage: body.language.slice(0, 10) } : {}),
        });
        return c.json({ ok: true, created: true, endingId: res.endingId, waitlisted: res.waitlisted, value: answer });
      } catch (e) {
        // Angaben reichen doch nicht (z. B. bestätigte E-Mail nötig) → im Formular weiter.
        if (e instanceof HttpError && e.status === 422) return needsForm();
        throw e;
      }
    }
    if (!row.inv.submissionId) return c.json({ ok: false, message: uiText("Mit diesem Link wurde schon geantwortet.") }, 409);
    const res = await editSubmission(db, { formId: form.id, submissionId: row.inv.submissionId, userId: null, changes: { [field.id]: answer }, source: "mail" });
    return c.json({ ok: true, updated: true, changed: res.changed, value: answer });
  });

  /** Eigene Domains: Welches Formular gehört zu diesem Host? (Renderer fragt das auf „/“.) */
  pub.get("/by-host", async (c) => {
    const raw = (c.req.header("x-forwarded-host") ?? c.req.header("host") ?? "").split(",")[0]!.trim().toLowerCase();
    const host = raw.replace(/:\d+$/, "");
    if (!host) throw new HttpError(404, uiText("Kein Formular für diese Adresse"));
    const [row] = await db
      .select({ slug: schema.forms.slug })
      .from(schema.forms)
      .where(and(eq(schema.forms.customDomain, host), inArray(schema.forms.status, ["live", "closed"])))
      .limit(1);
    c.header("Cache-Control", "no-store");
    if (!row) throw new HttpError(404, uiText("Kein Formular für diese Adresse"));
    return c.json(row);
  });

  /** Erste Interaktion mit dem Formular – für den Trichter. */
  pub.post("/versions/:id/start", rateLimit({ perMinute: 60, key: ipKey }), async (c) => {
    const [v] = await db.select({ formId: schema.formVersions.formId }).from(schema.formVersions).where(eq(schema.formVersions.id, c.req.param("id"))).limit(1);
    if (v) await countDaily(db, v.formId, "starts").catch(() => {});
    return c.body(null, 204);
  });

  pub.post(
    "/versions/:id/submissions",
    rateLimit({ perMinute: config.RATE_LIMIT_SUBMIT_PER_MINUTE, key: ipKey }),
    bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ ok: false, message: "too_large" }, 413) }),
    async (c) => {
      const body = (await json(c)) as Record<string, unknown>;
      await requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
      // Bots bekommen eine scheinbar erfolgreiche Antwort – so lernen sie nichts über den Filter.
      if (spamReason({ honeypot: body?._hp, startedAt: body?.startedAt })) {
        return c.json({ ok: true, submissionId: `x${newId()}`, endingId: null, waitlisted: false }, 201);
      }
      // „Vorhandene Antwort aktualisieren“: bestätigte Adresse mit bestehender Antwort → diese ändern.
      const upd = await updateExisting(db, config, c.req.param("id"), body);
      if (upd) {
        for (const key of upd.removedFiles) await storage.remove(key).catch(() => {});
        if (body?.resumeToken) await deleteResume(db, upd.formId, body.resumeToken);
        return c.json({ ok: true, submissionId: upd.submissionId, endingId: upd.endingId, waitlisted: upd.status === "waitlist", updated: true }, 200);
      }
      const res = await submit(db, c.req.param("id"), body, {
        durationMs: durationFrom(body?.startedAt),
        userAgent: c.req.header("user-agent"),
        language: c.req.header("accept-language"),
        sessionId: typeof body?.sessionId === "string" ? body.sessionId : undefined,
        idempotencyKey: body?.submissionKey,
        formLanguage: typeof body?.language === "string" ? body.language.slice(0, 10) : undefined,
        inviteToken: body?.inviteToken,
        extraCheck: (formId, def, answers) => unverifiedEmails(config.SESSION_SECRET, formId, def, answers, body?.verifications),
      });
      // Abgeschickt: gespeicherten Zwischenstand des Fortsetzungslinks entfernen.
      const [v] = await db.select({ formId: schema.formVersions.formId }).from(schema.formVersions).where(eq(schema.formVersions.id, c.req.param("id")));
      if (v && body?.resumeToken) await deleteResume(db, v.formId, body.resumeToken);
      // Zahlung fällig? Dann Link-Token und Betrag mitgeben (auch bei wiederholtem Absenden).
      const [pay] = await db.select().from(schema.payments).where(eq(schema.payments.submissionId, res.submissionId));
      // Ergebnisse für Teilnehmende: Zugang über ein signiertes Token zur eigenen Antwort.
      // (Antworten aus dem Spam-Filter kommen hier nie an – sie kehren oben schon zurück. Echte IDs dürfen mit „x“ beginnen.)
      const [ver] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, c.req.param("id")));
      const results = ver && resultsEnabled(normalizeStored(ver.definition)) ? { resultsToken: resultsToken(config.SESSION_SECRET, res.submissionId) } : {};
      // Warteliste: keine Zahlungsaufforderung – der Bezahllink kommt mit der Nachrück-Mail.
      if (pay && !res.waitlisted) return c.json({ ...res, ...results, payment: { token: paymentToken(config.SESSION_SECRET, pay.id), amountCents: pay.amountCents, currency: pay.currency, status: pay.status } }, 201);
      return c.json({ ...res, ...results }, 201);
    },
  );

  /** Bisherige Angaben zur bestätigten E-Mail-Adresse („Vorhandene Antwort aktualisieren“). */
  pub.post("/versions/:id/existing", rateLimit({ perMinute: 20, key: ipKey }), async (c) => {
    await requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
    const b = ((await json(c)) ?? {}) as { email?: unknown; proof?: unknown };
    c.header("Cache-Control", "no-store");
    return c.json(await existingAnswers(db, config, c.req.param("id"), b));
  });

  /** „Später weitermachen“: Zwischenstand sichern und Fortsetzungslink ausgeben (optional per E-Mail). */
  pub.post(
    "/versions/:id/resume",
    rateLimit({ perMinute: 20, key: ipKey }),
    bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ ok: false, message: "too_large" }, 413) }),
    async (c) => {
      await requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
      const r = await saveResume(db, c.req.param("id"), ((await json(c)) ?? {}) as Record<string, unknown>);
      const url = `${config.PUBLIC_BASE_URL}/f/${r.slug}?r=${r.token}`;
      let emailed = false;
      if (r.email && mailer?.configured) {
        const until = new Intl.DateTimeFormat("de-DE", { dateStyle: "long", timeZone: "Europe/Berlin" }).format(r.expiresAt);
        const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
        try {
          await mailer!.send({
            to: r.email,
            subject: uiText("Später weitermachen: {0}", r.def.title),
            text: uiText("Hier kannst du „{0}“ fortsetzen:\n{1}\n\nDer Link ist bis zum {2} gültig und persönlich – bitte nicht weitergeben.", r.def.title, url, until),
            html: `<p>${esc(uiText("Hier kannst du „{0}“ fortsetzen:", r.def.title))}</p><p><a href="${esc(url)}">${uiText("Formular fortsetzen")}</a></p><p style="color:#6b7280;font-size:13px">${esc(uiText("Der Link ist bis zum {0} gültig und persönlich – bitte nicht weitergeben.", until))}</p>`,
          });
          emailed = true;
        } catch (e) {
          console.error("[resume] Mail fehlgeschlagen", e);
        }
      }
      c.header("Cache-Control", "no-store");
      return c.json({ ok: true, token: r.token, url, expiresAt: r.expiresAt, emailed });
    },
  );

  pub.post(
    "/versions/:id/partials",
    rateLimit({ perMinute: 120, key: ipKey }),
    bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ ok: false }, 413) }),
    async (c) => {
      await requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
      await savePartial(db, c.req.param("id"), (await json(c)) as Record<string, unknown>);
      return c.body(null, 204);
    },
  );

  pub.post(
    "/versions/:id/uploads",
    rateLimit({ perMinute: 30, key: ipKey }),
    bodyLimit({ maxSize: 105 * 1024 * 1024, onError: (c) => c.json({ ok: false, message: "too_large" }, 413) }),
    async (c) => {
      const { form, def } = await loadVersion(db, c.req.param("id"));
      if (form.status !== "live") throw new HttpError(410, uiText("Dieses Formular nimmt keine Antworten mehr an."));
      if (form.accessPasswordHash && !verifyAccessToken(config.SESSION_SECRET, form.id, c.req.header("x-fobu-access"))) throw new HttpError(401, uiText("Für dieses Formular ist ein Passwort nötig."));
      return c.json(await storeUpload(c, form.id, def), 201);
    },
  );

  /** Datei für ein Upload-Feld speichern (noch keiner Antwort zugeordnet – das passiert beim Absenden bzw. Ändern). */
  async function storeUpload(c: Context<Env>, formId: string, def: FormDefinition, allowField?: (fieldId: string) => boolean) {
    const data = await c.req.formData();
    const file = data.get("file");
    const fieldId = data.get("fieldId");
    if (!(file instanceof File) || typeof fieldId !== "string") throw new HttpError(400, uiText("Datei fehlt"));
    if (allowField && !allowField(fieldId)) throw new HttpError(403, uiText("Diese Angabe lässt sich nicht selbst ändern."));
    const name = file.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 200) || "datei";
    checkUpload(def, fieldId, { name, size: file.size, type: file.type });
    const id = newId();
    const storageKey = `${formId}/${id}`;
    await storage.put(storageKey, new Uint8Array(await file.arrayBuffer()));
    await db.insert(schema.files).values({ id, formId, fieldId, name, size: file.size, mimeType: file.type || "application/octet-stream", storageKey });
    return { fileId: id, name, size: file.size, mimeType: file.type || "application/octet-stream" };
  }

  /* Selbstverwaltung per Link aus der Bestätigung (Storno). */
  const loadManaged = async (token: string) => {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new HttpError(404, uiText("Link ungültig"));
    const [row] = await db
      .select({ sub: schema.submissions, form: schema.forms, version: schema.formVersions })
      .from(schema.submissions)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.submissions.formId))
      .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
      .where(eq(schema.submissions.manageTokenHash, sha256(token)))
      .limit(1);
    if (!row) throw new HttpError(404, uiText("Dieser Link ist ungültig oder die Anmeldung wurde gelöscht."));
    return row;
  };

  /** Bezahlte (oder laufende) Zahlung: preisrelevante Angaben in der Selbstbearbeitung sichtbar gesperrt. */
  const paymentLocks = async (submissionId: string, def: FormDefinition) => {
    const [p] = await db.select({ status: schema.payments.status }).from(schema.payments).where(eq(schema.payments.submissionId, submissionId));
    if (!p || !PAYMENT_LOCKED.has(p.status)) return [];
    const idx = indexForm(def);
    return priceFieldIds(def).map((id) => idx.fieldById.get(id)).filter((f): f is NonNullable<typeof f> => !!f);
  };

  pub.get("/manage/:token", rateLimit({ perMinute: 30, key: ipKey }), async (c) => {
    const { sub, form, version } = await loadManaged(c.req.param("token"));
    const def = normalizeStored(version.definition);
    const idx = indexForm(def);
    // Ausgeblendete Felder (Feldfreigabe „ausblenden“) erscheinen hier gar nicht.
    const items = idx.fields
      .filter((f) => (sub.answers as Record<string, unknown>)[f.id] !== undefined && f.type !== "consent" && f.type !== "signature" && selfEditMode(f) !== "hidden")
      .map((f) => ({ label: f.label, value: formatAnswer(f, (sub.answers as Record<string, unknown>)[f.id], (sub.other as Record<string, string>)[f.id]) }));
    const allowCancel = Automations.parse(form.automations ?? {}).confirmation.allowCancel;
    // Freigabe entschieden: keine Selbstbearbeitung mehr (die Entscheidung bezieht sich auf diese Angaben).
    const approval = await approvalStatusOf(db, sub.id);
    const decided = !!approval && APPROVAL_CLOSED.has(approval) && approval !== "withdrawn";
    const editUntil = decided ? null : selfEditUntil(def, sub, form);
    const priceLocked = editUntil ? await paymentLocks(sub.id, def) : [];
    const locked = new Set(priceLocked.map((f) => f.id));
    const answers = sub.answers as Record<string, unknown>;
    const other = sub.other as Record<string, string>;
    // Nur die Angaben mitschicken, die in der Selbstbearbeitung sichtbar sind.
    const visible = (rec: Record<string, unknown>) => Object.fromEntries(Object.entries(rec).filter(([id]) => { const f = idx.fieldById.get(id); return !f || selfEditMode(f) !== "hidden"; }));
    c.header("Cache-Control", "no-store");
    return c.json({
      title: def.title,
      theme: def.theme,
      status: sub.status,
      createdAt: sub.createdAt,
      items,
      cancellable: allowCancel && sub.status !== "cancelled",
      ...(resultsEnabled(def) && sub.status !== "cancelled" ? { resultsToken: resultsToken(config.SESSION_SECRET, sub.id) } : {}),
      // Selbstbearbeitung: Fassung, mit der geantwortet wurde, plus aktuelle Angaben.
      ...(editUntil
        ? {
            editable: true,
            editUntil,
            revision: sub.revision,
            versionId: sub.versionId,
            definition: selfEditDefinition(def, answers, other, locked),
            answers: visible(answers),
            other: visible(other),
            hidden: sub.hidden,
            ...(priceLocked.length ? { lockedFields: priceLocked.map((f) => ({ id: f.id, label: f.label })) } : {}),
          }
        : { editable: false, ...(decided ? { decided: true } : {}) }),
    });
  });

  /** Eigene Angaben als PDF über den Verwaltungslink. */
  pub.get("/manage/:token/pdf", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
    const { sub, version } = await loadManaged(c.req.param("token"));
    const def = normalizeStored(version.definition);
    return pdfResponse(c, await renderSubmissionPdf(def, sub), pdfFileName(def.title, sub.createdAt));
  });

  /** Selbstbearbeitung über den Link aus der Bestätigung: komplette Neufassung, Prüfung wie beim Ausfüllen. */
  pub.post(
    "/manage/:token/edit",
    rateLimit({ perMinute: 20, key: ipKey }),
    bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ ok: false, message: "too_large" }, 413) }),
    async (c) => {
      const { sub, form, version } = await loadManaged(c.req.param("token"));
      const def = normalizeStored(version.definition);
      if (!selfEditUntil(def, sub, form)) throw new HttpError(403, uiText("Die Angaben lassen sich nicht mehr ändern. Bitte wende dich an die Veranstaltenden."));
      const body = (await json(c)) as { answers?: unknown; other?: unknown; revision?: unknown };
      if (!body?.answers || typeof body.answers !== "object" || typeof body.revision !== "number") throw new HttpError(400, uiText("Angaben fehlen"));
      const locked = new Set((await paymentLocks(sub.id, def)).map((f) => f.id));
      const changes = selfEditChanges(
        def,
        sub.answers as Record<string, unknown>,
        {
          answers: body.answers as Record<string, unknown>,
          other: (body.other && typeof body.other === "object" ? body.other : {}) as Record<string, string>,
          hidden: sub.hidden as Record<string, string>,
        },
        sub.other as Record<string, string>,
        locked,
      );
      // Bestätigte E-Mail-Adressen lassen sich nur mit neuem Code ändern.
      const verifyErrors = unverifiedEmails(config.SESSION_SECRET, form.id, def, changes, (body as { verifications?: unknown }).verifications);
      if (Object.keys(verifyErrors).length) throw new HttpError(422, uiText("Bitte prüfe deine Angaben."), { ok: false, errors: verifyErrors });
      const lookupErrors = await checkLookups(db, form.workspaceId, def, { ...(sub.answers as Record<string, unknown>), ...changes });
      if (Object.keys(lookupErrors).length) throw new HttpError(422, uiText("Bitte prüfe deine Angaben."), { ok: false, errors: lookupErrors });
      const res = await editSubmission(db, { formId: form.id, submissionId: sub.id, userId: null, changes, source: "self", baseRevision: body.revision });
      for (const key of res.removedFiles) await storage.remove(key).catch(() => {});
      return c.json({ ok: true, changed: res.changed, revision: res.revision });
    },
  );

  /** Selbstbearbeitung: neue Datei hochladen (der Verwaltungslink ersetzt das Formularpasswort). */
  pub.post(
    "/manage/:token/uploads",
    rateLimit({ perMinute: 20, key: ipKey }),
    bodyLimit({ maxSize: 105 * 1024 * 1024, onError: (c) => c.json({ ok: false, message: "too_large" }, 413) }),
    async (c) => {
      const { sub, form, version } = await loadManaged(c.req.param("token"));
      const def = normalizeStored(version.definition);
      if (!selfEditUntil(def, sub, form)) throw new HttpError(403, uiText("Die Angaben lassen sich nicht mehr ändern. Bitte wende dich an die Veranstaltenden."));
      const approval = await approvalStatusOf(db, sub.id);
      if (approval && APPROVAL_CLOSED.has(approval)) throw new HttpError(403, uiText("Über deine Angaben wurde bereits entschieden – Änderungen bitte direkt beim Team anfragen."));
      // Nur für Felder, die die Person selbst ändern darf.
      const idx = indexForm(def);
      return c.json(await storeUpload(c, form.id, def, (fid) => { const f = idx.fieldById.get(fid); return !!f && selfEditMode(f) === "edit"; }), 201);
    },
  );

  pub.post("/manage/:token/cancel", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
    const { sub, form } = await loadManaged(c.req.param("token"));
    if (!Automations.parse(form.automations ?? {}).confirmation.allowCancel) throw new HttpError(403, uiText("Stornieren ist für dieses Formular nicht freigeschaltet."));
    const res = await cancelSubmission(db, sub.id);
    return c.json({ ok: true, alreadyCancelled: !res.cancelled });
  });

  analysis.registerPublic(pub);

  registerPublicAssetRoutes(pub, { db, storage });

  /** Öffentliche Startseite: Erscheinungsbild + ausdrücklich markierte, laufende Formulare. */
  pub.get("/instance", async (c) => {
    const [ws] = await db.select().from(schema.workspaces).orderBy(schema.workspaces.createdAt).limit(1);
    const settings = parseInstance(ws?.settings);
    const listed =
      ws && settings.showListed
        ? await db
            .select({ slug: schema.forms.slug, title: schema.forms.title, draft: schema.forms.draft, status: schema.forms.status })
            .from(schema.forms)
            .where(and(eq(schema.forms.workspaceId, ws.id), eq(schema.forms.listed, true), eq(schema.forms.status, "live"), isNull(schema.forms.archivedAt), isNull(schema.forms.accessPasswordHash)))
            .orderBy(desc(schema.forms.updatedAt))
        : [];
    c.header("Cache-Control", "no-store"); // Änderungen am Erscheinungsbild sofort sichtbar
    return c.json({ ...settings, forms: listed.map((f) => ({ slug: f.slug, title: f.title, ...pick(cardPreview(f.draft), ["description", "colors", "background", "logoUrl", "mode"]) })) });
  });
  registerApprovalPublicRoutes(pub, { db, rateLimited: rateLimit({ perMinute: 20, key: ipKey }) });
  registerEmailVerifyRoutes(pub, { db, config, mailer, rateLimited: rateLimit({ perMinute: 10, key: ipKey }), verifyLimited: rateLimit({ perMinute: 30, key: ipKey }), requireAccess });
  // Live-Abstimmung: viele Handys im selben WLAN teilen eine IP – begrenzt wird je Teilnehmenden-Token.
  registerLivePublicRoutes(pub, { db, rateLimited: rateLimit({ perMinute: 150, key: (c) => { const t = c.req.header("x-fobu-live"); return t && /^[A-Za-z0-9_-]{16,64}$/.test(t) ? `live:${t}` : ipKey(c); } }), requireAccess });
  registerPostalRoutes(pub, { rateLimited: rateLimit({ perMinute: 120, key: ipKey }) });
  registerLiveResultPublicRoutes(pub, { db, config, rateLimited: rateLimit({ perMinute: 60, key: ipKey }), requireAccess });
  registerPaymentPublicRoutes(pub, { db, config, ...(integrationFetch ? { fetch: integrationFetch } : {}), rateLimited: rateLimit({ perMinute: 60, key: ipKey }) });
  registerLookupPublicRoutes(pub, {
    db,
    rateLimited: rateLimit({ perMinute: 240, key: ipKey }),
    mayAccess: (form, token) => !form.accessPasswordHash || verifyAccessToken(config.SESSION_SECRET, form.id, token),
  });
  app.route("/v1/public", pub);

  /* ------------------------- Anmeldung ------------------------- */
  const auth = new Hono<Env>();
  const sso = ssoModule({ db, config, audit, ipKey, auditRaw, ...(integrationFetch ? { fetch: integrationFetch } : {}) });
  sso.registerAuth(auth);
  auth.post("/login", rateLimit({ perMinute: config.RATE_LIMIT_LOGIN_PER_MINUTE, key: ipKey }), async (c) => {
    const body = z.object({ email: z.string().email(), password: z.string().min(1).max(500) }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("E-Mail und Passwort angeben"));
    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, body.data.email.toLowerCase())).limit(1);
    // Gleiche Antwortzeit auch ohne Konto, damit E-Mails nicht erratbar sind.
    const ok = await verifyPassword(body.data.password, user?.passwordHash ?? "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    if (!user || !ok) {
      await auditRaw(null, null, body.data.email.toLowerCase(), "auth.login_failed", {}, undefined, ipKey(c));
      throw new HttpError(401, uiText("E-Mail oder Passwort ist falsch."));
    }
    if (user.disabledAt) throw new HttpError(403, uiText("Dieses Konto ist deaktiviert. Wende dich an einen Administrator."));
    // Passwort-Anmeldung nur für Administratoren (Notzugang), wenn so eingestellt
    const [mem] = await db.select({ role: schema.memberships.role, settings: schema.workspaces.settings }).from(schema.memberships).innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.memberships.workspaceId)).where(eq(schema.memberships.userId, user.id)).limit(1);
    if (parseInstance(mem?.settings).passwordLogin === "admins" && mem?.role !== "admin") throw new HttpError(403, uiText("Bitte melde dich über die Schaltfläche des Anmeldedienstes an."));
    await createSession(c, db, config, user.id);
    await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, user.id));
    const [m] = await db.select({ ws: schema.memberships.workspaceId }).from(schema.memberships).where(eq(schema.memberships.userId, user.id)).limit(1);
    await auditRaw(m?.ws ?? null, user.id, user.email, "auth.login", {}, undefined, ipKey(c));
    return c.json({ ok: true });
  });
  /** Passwort über einen Link vom Administrator neu setzen. */
  const openReset = async (token: string) => {
    const [r] = await db.select().from(schema.passwordResets).where(eq(schema.passwordResets.id, sha256(token))).limit(1);
    if (!r || r.usedAt || r.expiresAt < new Date()) throw new HttpError(410, uiText("Dieser Link ist abgelaufen oder wurde schon benutzt."));
    return r;
  };
  auth.get("/reset/:token", rateLimit({ perMinute: 30, key: ipKey }), async (c) => {
    const r = await openReset(c.req.param("token"));
    const [u] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, r.userId));
    return c.json({ email: u?.email ?? "" });
  });
  auth.post("/reset/:token", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
    const r = await openReset(c.req.param("token"));
    const body = z.object({ password: z.string().min(10, uiText("Mindestens 10 Zeichen")).max(500) }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Passwort angeben"));
    await db.update(schema.users).set({ passwordHash: await hashPassword(body.data.password) }).where(eq(schema.users.id, r.userId));
    await db.update(schema.passwordResets).set({ usedAt: new Date() }).where(eq(schema.passwordResets.id, r.id));
    // Alle bisherigen Sitzungen beenden, dann neu anmelden.
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, r.userId));
    await createSession(c, db, config, r.userId);
    const [m] = await db.select({ ws: schema.memberships.workspaceId }).from(schema.memberships).where(eq(schema.memberships.userId, r.userId)).limit(1);
    await auditRaw(m?.ws ?? null, r.userId, null, "auth.password_reset", {}, undefined, ipKey(c));
    return c.json({ ok: true });
  });

  /** Einladung annehmen: Konto anlegen, dem Arbeitsbereich beitreten, anmelden. */
  auth.get("/invitation/:token", rateLimit({ perMinute: 30, key: ipKey }), async (c) => {
    const inv = await openInvitation(c.req.param("token"));
    const [ws] = await db.select({ name: schema.workspaces.name }).from(schema.workspaces).where(eq(schema.workspaces.id, inv.workspaceId));
    return c.json({ email: inv.email, role: inv.role, workspace: ws?.name ?? "" });
  });
  auth.post("/invitation/:token", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
    const inv = await openInvitation(c.req.param("token"));
    const body = z.object({ name: z.string().trim().min(1).max(200), password: z.string().min(10, uiText("Mindestens 10 Zeichen")).max(500) }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Name und Passwort angeben"));
    const [exists] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, inv.email)).limit(1);
    if (exists) throw new HttpError(409, uiText("Für diese E-Mail-Adresse gibt es schon ein Konto."));
    const userId = newId();
    await db.transaction(async (tx) => {
      await tx.insert(schema.users).values({ id: userId, email: inv.email, name: body.data.name, passwordHash: await hashPassword(body.data.password) });
      await tx.insert(schema.memberships).values({ workspaceId: inv.workspaceId, userId, role: inv.role === "admin" ? "admin" : "member" });
      if (inv.rootLevel && isLevel(inv.rootLevel))
        await tx.insert(schema.grants).values({ id: newId(), workspaceId: inv.workspaceId, resourceType: "root", resourceId: inv.workspaceId, subjectType: "user", subjectId: userId, level: inv.rootLevel });
      const gids = (inv.groupIds as string[]) ?? [];
      if (gids.length) {
        const valid = await tx.select({ id: schema.groups.id }).from(schema.groups).where(and(eq(schema.groups.workspaceId, inv.workspaceId), inArray(schema.groups.id, gids)));
        if (valid.length) await tx.insert(schema.groupMembers).values(valid.map((g) => ({ groupId: g.id, userId })));
      }
      await tx.update(schema.invitations).set({ acceptedAt: new Date() }).where(eq(schema.invitations.id, inv.id));
    });
    await createSession(c, db, config, userId);
    return c.json({ ok: true });
  });

  auth.post("/logout", async (c) => {
    const session = await destroySession(c, db);
    // Über einen Anbieter angemeldet: auch dort abmelden (sonst meldet Keycloak sofort wieder an)
    const logoutUrl = await sso.providerLogout(session);
    return c.json({ ok: true, ...(logoutUrl ? { logoutUrl } : {}) });
  });
  app.route("/v1/auth", auth);

  /* ------------------------- Verwaltung ------------------------- */
  const admin = new Hono<Env>();
  admin.use("*", async (c, next) => {
    // API-Schlüssel (Authorization: Bearer fobu_…) – für Skripte und n8n.
    const keyUser = await userFromApiKey(db, c.req.header("authorization"));
    if (keyUser) {
      if (KEY_FORBIDDEN.some((re) => re.test(c.req.path))) throw new HttpError(403, uiText("Mit API-Schlüsseln nicht erlaubt."));
      c.set("user", keyUser);
      return next();
    }
    if (c.req.header("authorization")?.startsWith("Bearer ")) throw new HttpError(401, uiText("API-Schlüssel ungültig oder zurückgezogen."));
    const user = await currentUser(c, db);
    if (!user) throw new HttpError(401, uiText("Bitte melde dich an."));
    // CSRF-Schutz: Änderungen nur als JSON bzw. mit eigenem Header (SameSite=Lax deckt den Rest).
    if (!["GET", "HEAD"].includes(c.req.method)) {
      const ct = c.req.header("content-type") ?? "";
      if (!ct.startsWith("application/json") && c.req.header("x-fobu-request") !== "1") throw new HttpError(415, "JSON erwartet");
    }
    c.set("user", user);
    await next();
  });

  /** Rechte der angemeldeten Person – einmal pro Anfrage geladen. */
  const accessOf = (c: Context<Env>) => {
    let p = c.get("acl");
    if (!p) {
      p = loadAccess(db, c.get("user"));
      c.set("acl", p);
    }
    return p;
  };
  /** PDF einer gespeicherten Antwort – Unterschriften werden aus dem Dateispeicher eingebettet. */
  const renderSubmissionPdf = (def: FormDefinition, sub: typeof schema.submissions.$inferSelect, template?: { title?: string | undefined; intro?: string | undefined; includeAnswers?: boolean }) =>
    submissionPdf({
      def,
      sub: { id: sub.id, createdAt: sub.createdAt, status: sub.status, answers: sub.answers as Record<string, unknown>, other: sub.other as Record<string, string>, hidden: sub.hidden as Record<string, string>, variables: sub.variables as Record<string, number | string> },
      ...(typeof (sub.meta as { lang?: unknown })?.lang === "string" ? { lang: (sub.meta as { lang: string }).lang } : {}),
      ...(template ? { template: { ...(template.title ? { title: template.title } : {}), ...(template.intro ? { intro: template.intro } : {}), includeAnswers: template.includeAnswers !== false } } : {}),
      loadFile: async (ref) => {
        const [f] = await db.select({ key: schema.files.storageKey }).from(schema.files).where(and(eq(schema.files.id, ref.fileId), eq(schema.files.submissionId, sub.id)));
        return f ? readStored(storage.stream(f.key)) : null;
      },
    });
  const pdfResponse = (c: Context, bytes: Uint8Array, name: string) =>
    c.body(bytes as unknown as ArrayBuffer, 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="antwort.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
    });

  /** Formular laden und Recht prüfen. Ohne jedes Recht: 404 (Existenz wird nicht verraten). */
  const formFor = async (c: Context<Env>, need: Level, id: string = c.req.param("id")!) => {
    const user = c.get("user");
    const [form] = await db.select().from(schema.forms).where(and(eq(schema.forms.id, id), eq(schema.forms.workspaceId, user.workspaceId))).limit(1);
    if (!form) throw new HttpError(404, uiText("Formular nicht gefunden"));
    requireLevel(formLevel(await accessOf(c), form), need);
    return form;
  };
  const folderFor = folderFinder(db);
  const routeCtx: RouteCtx = { db, storage, config, mailer, ai, sha256, ipKey, audit, formFor };
  /** Darf irgendwo Formulare anlegen (Import, KI-Entwürfe)? */
  const canCreateSomewhere = async (c: Context<Env>) => {
    const a = await accessOf(c);
    if (a.isAdmin || rank(a.rootLevel) >= rank("edit") || [...a.folderGrants.values()].some((l) => rank(l) >= rank("edit"))) return;
    throw new HttpError(403, uiText("Du darfst keine Formulare anlegen."));
  };

  admin.get("/me", async (c) => {
    const user = c.get("user");
    const [u] = await db.select({ hash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, user.id));
    // Konten nur über einen Anmeldedienst haben kein Passwort (Passwort ändern entfällt).
    return c.json({ ...user, hasPassword: !!u && u.hash !== NO_PASSWORD });
  });

  admin.get("/forms", async (c) => {
    const user = c.get("user");
    const a = await accessOf(c);
    const rows = await db
      .select({
        id: schema.forms.id,
        slug: schema.forms.slug,
        title: schema.forms.title,
        status: schema.forms.status,
        updatedAt: schema.forms.updatedAt,
        folderId: schema.forms.folderId,
        createdBy: schema.forms.createdBy,
        listed: schema.forms.listed,
        archivedAt: schema.forms.archivedAt,
        draft: schema.forms.draft,
        // Bewusst ausgeschrieben: in Unterabfragen qualifiziert drizzle Spalten nicht mit dem Tabellennamen.
        submissions: sql<number>`(select count(*) from "submissions" s where s."form_id" = "forms"."id" and not s."is_test")`.mapWith(Number),
        recent: sql<number>`(select count(*) from "submissions" s where s."form_id" = "forms"."id" and not s."is_test" and s."created_at" > now() - interval '7 days')`.mapWith(Number),
        lastSubmissionAt: sql<string | null>`(select max(s."created_at") from "submissions" s where s."form_id" = "forms"."id" and not s."is_test")`,
      })
      .from(schema.forms)
      .where(eq(schema.forms.workspaceId, user.workspaceId))
      .orderBy(desc(schema.forms.updatedAt));
    const favs = new Set((await db.select({ id: schema.favorites.formId }).from(schema.favorites).where(eq(schema.favorites.userId, user.id))).map((f) => f.id));
    // Nur Formulare mit mindestens „Ansehen“; Zahlen zu Antworten erst ab „Antworten“.
    const out = [];
    for (const { draft, ...r } of rows) {
      const access = formLevel(a, r);
      if (!access) continue;
      const counts = rank(access) >= rank("responses");
      out.push({
        ...r,
        access,
        favorite: favs.has(r.id),
        submissions: r.submissions,
        recent: counts ? r.recent : 0,
        lastSubmissionAt: counts ? r.lastSubmissionAt : null,
        preview: cardPreview(draft),
      });
    }
    return c.json(out);
  });

  /** Favorit (nur für mich) */
  admin.put("/forms/:id/favorite", async (c) => {
    const form = await formFor(c, "view");
    const fav = ((await json(c)) as { favorite?: boolean })?.favorite === true;
    const user = c.get("user");
    if (fav) await db.insert(schema.favorites).values({ userId: user.id, formId: form.id }).onConflictDoNothing();
    else await db.delete(schema.favorites).where(and(eq(schema.favorites.userId, user.id), eq(schema.favorites.formId, form.id)));
    return c.json({ ok: true, favorite: fav });
  });

  /** Auf der öffentlichen Startseite zeigen */
  admin.put("/forms/:id/listing", async (c) => {
    const form = await formFor(c, "manage");
    const listed = ((await json(c)) as { listed?: boolean })?.listed === true;
    await db.update(schema.forms).set({ listed }).where(eq(schema.forms.id, form.id));
    await audit(c, "form.listing", { type: "form", id: form.id, label: form.title }, { listed });
    return c.json({ ok: true, listed });
  });

  /** Archivieren: aus der Übersicht ausblenden und keine Antworten mehr annehmen. */
  admin.put("/forms/:id/archive", async (c) => {
    const form = await formFor(c, "manage");
    const archived = ((await json(c)) as { archived?: boolean })?.archived === true;
    await db
      .update(schema.forms)
      .set(archived ? { archivedAt: new Date(), listed: false, ...(form.status === "live" ? { status: "closed" } : {}) } : { archivedAt: null })
      .where(eq(schema.forms.id, form.id));
    await audit(c, archived ? "form.archive" : "form.unarchive", { type: "form", id: form.id, label: form.title });
    return c.json({ ok: true });
  });

  /* ------------------------- Erscheinungsbild der Instanz ------------------------- */
  admin.get("/instance", async (c) => {
    const [ws] = await db.select({ settings: schema.workspaces.settings }).from(schema.workspaces).where(eq(schema.workspaces.id, c.get("user").workspaceId));
    return c.json(parseInstance(ws?.settings));
  });
  admin.put("/admin/instance", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const body = InstanceSettings.safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
    await db.update(schema.workspaces).set({ settings: body.data }).where(eq(schema.workspaces.id, user.workspaceId));
    await audit(c, "instance.update", { type: "instance", label: body.data.name });
    return c.json(body.data);
  });

  admin.post("/forms", async (c) => {
    const user = c.get("user");
    const body = z.object({ title: z.string().min(1).max(500), definition: z.unknown().optional(), folderId: z.string().max(64).nullish() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Titel fehlt"));
    const folderId = body.data.folderId ?? null;
    if (folderId) await folderFor(c, folderId);
    requireLevel(folderLevel(await accessOf(c), folderId), "edit", folderId ? uiText("diesen Ordner") : uiText("die oberste Ebene"), false);
    const form = await createForm(db, user.workspaceId, { title: body.data.title, definition: body.data.definition, folderId, createdBy: user.id });
    await audit(c, "form.create", { type: "form", id: form.id, label: form.title });
    return c.json({ ...publicFormRow(form), access: "manage" }, 201);
  });

  admin.get("/forms/:id", async (c) => {
    const form = await formFor(c, "view");
    const def = parseDefinition(form.draft);
    // Entwurf normalisiert ausliefern – ältere Entwürfe bekommen neue Standardwerte (Editor & Vorschau stolpern sonst).
    return c.json({ ...publicFormRow(form), draft: def, lint: lintForm(def), access: formLevel(await accessOf(c), form) });
  });

  admin.put("/forms/:id", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "edit");
    const body = z
      .object({
        draft: z.unknown().optional(),
        /** Revision, auf der der Entwurf beruht. Passt sie nicht mehr, hat jemand anderes (oder ein anderer Tab) inzwischen gespeichert. */
        baseRevision: z.number().int().nonnegative().optional(),
        slug: z.string().regex(/^[A-Za-z0-9_-]{3,64}$/).optional(),
        status: z.enum(["live", "closed"]).optional(),
      })
      .safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    const patch: Partial<typeof schema.forms.$inferInsert> = { updatedAt: new Date() };
    let lint;
    if (body.data.draft !== undefined) {
      const def = parseDefinition(body.data.draft);
      patch.draft = def;
      patch.title = def.title;
      lint = lintForm(def);
    }
    if (body.data.slug) {
      const [taken] = await db.select({ id: schema.forms.id }).from(schema.forms).where(eq(schema.forms.slug, body.data.slug)).limit(1);
      if (taken && taken.id !== form.id) throw new HttpError(409, uiText("Diese Adresse ist schon vergeben."));
      patch.slug = body.data.slug;
    }
    if (body.data.status) {
      if (!form.publishedVersionId) throw new HttpError(409, uiText("Bitte zuerst veröffentlichen."));
      patch.status = body.data.status;
    }
    if (patch.draft === undefined) {
      await db.update(schema.forms).set(patch).where(eq(schema.forms.id, form.id));
      return c.json({ ok: true });
    }
    // Entwurf: nur speichern, wenn er auf dem aktuellen Stand beruht (atomar per Bedingung auf die Revision).
    const base = body.data.baseRevision;
    const [saved] = await db
      .update(schema.forms)
      .set({ ...patch, revision: sql`${schema.forms.revision} + 1` })
      .where(base === undefined ? eq(schema.forms.id, form.id) : and(eq(schema.forms.id, form.id), eq(schema.forms.revision, base)))
      .returning({ revision: schema.forms.revision });
    if (!saved) {
      const [cur] = await db.select({ revision: schema.forms.revision, updatedAt: schema.forms.updatedAt }).from(schema.forms).where(eq(schema.forms.id, form.id));
      throw new HttpError(409, uiText("Das Formular wurde inzwischen an anderer Stelle geändert."), { conflict: true, revision: cur?.revision, updatedAt: cur?.updatedAt });
    }
    return c.json({ ok: true, revision: saved.revision, ...(lint ? { lint } : {}) });
  });

  admin.delete("/forms/:id", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "manage");
    const fileRows = await db.select({ key: schema.files.storageKey }).from(schema.files).where(eq(schema.files.formId, form.id));
    await db.delete(schema.forms).where(eq(schema.forms.id, form.id));
    for (const f of fileRows) await storage.remove(f.key);
    await audit(c, "form.delete", { type: "form", id: form.id, label: form.title });
    return c.json({ ok: true });
  });

  /**
   * Vor dem Veröffentlichen: Änderungen seit der letzten Version und Qualitätscheck
   * (Linter, Gestaltung, Datenhaltung, Bestätigung, Integrationen).
   */
  admin.get("/forms/:id/publish-check", async (c) => {
    const form = await formFor(c, "edit");
    const draft = parseDefinition(form.draft);
    const [last] = form.publishedVersionId
      ? await db.select({ version: schema.formVersions.version, definition: schema.formVersions.definition, publishedAt: schema.formVersions.publishedAt }).from(schema.formVersions).where(eq(schema.formVersions.id, form.publishedVersionId))
      : [];
    const issues = qualityCheck(draft, Automations.parse(form.automations ?? {}));
    return c.json({
      lastVersion: last ? { version: last.version, publishedAt: last.publishedAt } : null,
      changes: last ? diffDefinitions(normalizeStored(last.definition), draft) : null,
      issues,
      blocked: blocksPublish(issues),
    });
  });

  /** Ältere Version als neuen Entwurf übernehmen (veröffentlicht wird erst auf Wunsch). */
  admin.post("/forms/:id/versions/:vid/restore", async (c) => {
    const form = await formFor(c, "edit");
    const [v] = await db
      .select()
      .from(schema.formVersions)
      .where(and(eq(schema.formVersions.id, c.req.param("vid")), eq(schema.formVersions.formId, form.id), sql`${schema.formVersions.version} > 0`));
    if (!v) throw new HttpError(404, uiText("Version nicht gefunden"));
    const def = normalizeStored(v.definition);
    const [saved] = await db
      .update(schema.forms)
      .set({ draft: def, title: def.title, updatedAt: new Date(), revision: sql`${schema.forms.revision} + 1` })
      .where(eq(schema.forms.id, form.id))
      .returning({ revision: schema.forms.revision });
    await audit(c, "form.restore_version", { type: "form", id: form.id, label: form.title }, { version: v.version });
    return c.json({ ok: true, draft: def, revision: saved!.revision, lint: lintForm(def) });
  });

  /* ---------- Testantworten aus der Vorschau ---------- */

  admin.post("/forms/:id/test-submissions", bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ ok: false, message: "too_large" }, 413) }), async (c) => {
    const form = await formFor(c, "edit");
    const body = (await json(c)) as Record<string, unknown>;
    const versionId = await testVersion(db, form);
    const res = await submit(db, versionId, body, {
      test: true,
      idempotencyKey: body?.submissionKey,
      formLanguage: typeof body?.language === "string" ? body.language.slice(0, 10) : undefined,
      userAgent: c.req.header("user-agent"),
    });
    return c.json(res, 201);
  });

  admin.post("/forms/:id/test-uploads", bodyLimit({ maxSize: 105 * 1024 * 1024, onError: (c) => c.json({ ok: false, message: "too_large" }, 413) }), async (c) => {
    const form = await formFor(c, "edit");
    const def = parseDefinition(form.draft);
    const data = await c.req.formData();
    const file = data.get("file");
    const fieldId = data.get("fieldId");
    if (!(file instanceof File) || typeof fieldId !== "string") throw new HttpError(400, uiText("Datei fehlt"));
    const name = file.name.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 200) || "datei";
    checkUpload(def, fieldId, { name, size: file.size, type: file.type });
    const id = newId();
    const storageKey = `${form.id}/${id}`;
    await storage.put(storageKey, new Uint8Array(await file.arrayBuffer()));
    await db.insert(schema.files).values({ id, formId: form.id, fieldId, name, size: file.size, mimeType: file.type || "application/octet-stream", storageKey });
    return c.json({ fileId: id, name, size: file.size, mimeType: file.type || "application/octet-stream" }, 201);
  });

  admin.delete("/forms/:id/test-submissions", async (c) => {
    const form = await formFor(c, "edit");
    const rows = await db.select({ id: schema.submissions.id }).from(schema.submissions).where(and(eq(schema.submissions.formId, form.id), eq(schema.submissions.isTest, true)));
    const ids = rows.map((r) => r.id);
    if (ids.length) {
      const fileRows = await db.select({ key: schema.files.storageKey }).from(schema.files).where(inArray(schema.files.submissionId, ids));
      for (const f of fileRows) await storage.remove(f.key);
      await db.delete(schema.submissions).where(inArray(schema.submissions.id, ids));
    }
    return c.json({ ok: true, deleted: ids.length });
  });

  admin.post("/forms/:id/publish", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "edit");
    // Qualitätscheck: Fehler (z. B. Bestätigungsmail ohne E-Mail-Feld) blockieren wie Linterfehler.
    const quality = qualityCheck(parseDefinition(form.draft), Automations.parse(form.automations ?? {}));
    if (blocksPublish(quality)) throw new HttpError(422, uiText("Das Formular enthält Fehler und kann nicht veröffentlicht werden."), { lint: quality.filter((q) => q.severity === "error") });
    await audit(c, "form.publish", { type: "form", id: form.id, label: form.title }, undefined);
    return c.json(await publishForm(db, form, user.id), 201);
  });

  /** Veröffentlichte Versionen (neueste zuerst) – für versionsfeste Antworttabelle und Versionsfilter. */
  admin.get("/forms/:id/versions", async (c) => {
    const form = await formFor(c, "responses");
    const rows = await db
      .select({ id: schema.formVersions.id, version: schema.formVersions.version, publishedAt: schema.formVersions.publishedAt, definition: schema.formVersions.definition })
      .from(schema.formVersions)
      .where(and(eq(schema.formVersions.formId, form.id), sql`${schema.formVersions.version} > 0`))
      .orderBy(desc(schema.formVersions.version));
    const counts = await db
      .select({ versionId: schema.submissions.versionId, n: sql<number>`count(*)::int` })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.formId, form.id), realSubmission()))
      .groupBy(schema.submissions.versionId);
    const n = new Map(counts.map((r) => [r.versionId, Number(r.n)]));
    return c.json(rows.map((r) => ({ ...r, definition: normalizeStored(r.definition), submissions: n.get(r.id) ?? 0, current: r.id === form.publishedVersionId })));
  });

  registerSubmissionRoutes(admin, { ...routeCtx, accessOf, renderSubmissionPdf, pdfResponse });

  analysis.registerAdmin(admin, { formFor, accessOf });

  admin.get("/files/:id", async (c) => {
    const user = c.get("user");
    const [row] = await db
      .select({ file: schema.files })
      .from(schema.files)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.files.formId))
      .where(and(eq(schema.files.id, c.req.param("id")), eq(schema.forms.workspaceId, user.workspaceId)))
      .limit(1);
    if (!row) throw new HttpError(404, uiText("Datei nicht gefunden"));
    await formFor(c, "responses", row.file.formId);
    // Immer als Download – hochgeladene Inhalte werden nie im App-Ursprung ausgeführt.
    return c.body(storage.stream(row.file.storageKey), 200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.file.name)}`,
      "X-Content-Type-Options": "nosniff",
    });
  });

  /* ------------------------- Einladungen ------------------------- */

  admin.get("/forms/:id/invitees", async (c) => {
    const form = await formFor(c, "responses");
    const rows = await db.select().from(schema.invitees).where(eq(schema.invitees.formId, form.id)).orderBy(schema.invitees.createdAt);
    return c.json(rows.map(({ token, ...r }) => ({ ...r, link: `${config.PUBLIC_BASE_URL}/f/${form.slug}?i=${token}` })));
  });

  admin.post("/forms/:id/invitees", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "edit");
    const text = ((await json(c)) as { text?: unknown })?.text;
    if (typeof text !== "string" || text.length > 500_000) throw new HttpError(400, uiText("Liste fehlt"));
    const { people, invalid } = parseRecipients(text);
    if (people.length > 5000) throw new HttpError(413, uiText("Höchstens 5000 Personen auf einmal"));
    const added = await addInvitees(db, form.id, people);
    return c.json({ ok: true, added, skipped: people.length - added, invalid });
  });

  admin.post("/forms/:id/invitees/send", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "edit");
    const body = (await json(c)) as { ids?: unknown; at?: unknown };
    let at: Date | undefined;
    if (body?.at !== undefined && body.at !== null) {
      at = new Date(String(body.at));
      if (Number.isNaN(at.getTime())) throw new HttpError(400, uiText("Ungültiger Zeitpunkt"));
      if (at.getTime() < Date.now() + 60_000) throw new HttpError(400, uiText("Der Zeitpunkt muss in der Zukunft liegen."));
      if (at.getTime() > Date.now() + 366 * 864e5) throw new HttpError(400, uiText("Höchstens ein Jahr im Voraus planen."));
    } else if (form.status !== "live") throw new HttpError(409, uiText("Bitte das Formular zuerst veröffentlichen."));
    const ids = body?.ids;
    const sent = await sendInvites(db, form.id, Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string").slice(0, 5000) : undefined, at);
    if (at) await audit(c, "invitees.schedule", { type: "form", id: form.id, label: form.title }, { at: at.toISOString(), count: sent });
    return c.json({ ok: true, sent, ...(at ? { scheduledAt: at.toISOString() } : {}), live: form.status === "live", mailConfigured: mailer?.configured ?? false });
  });

  admin.post("/forms/:id/invitees/unschedule", async (c) => {
    const form = await formFor(c, "edit");
    const n = await unscheduleInvites(db, form.id);
    await audit(c, "invitees.unschedule", { type: "form", id: form.id, label: form.title }, { count: n });
    return c.json({ ok: true, unscheduled: n });
  });

  /** Einladungsmail so, wie sie mit diesen (ggf. noch ungespeicherten) Einstellungen verschickt würde. */
  async function invitePreview(c: Context<Env>, test: boolean) {
    const user = c.get("user");
    const form = await formFor(c, "edit");
    const parsed = Invitations.safeParse(((await json(c)) as { invitations?: unknown })?.invitations ?? Automations.parse(form.automations ?? {}).invitations);
    if (!parsed.success) throw new HttpError(400, uiText("Ungültige Einstellungen"));
    const inv = parsed.data;
    const [version] = form.publishedVersionId ? await db.select().from(schema.formVersions).where(eq(schema.formVersions.id, form.publishedVersionId)) : [];
    const def = normalizeStored(version?.definition ?? form.draft);
    const person = { email: user.email, name: user.name || null };
    const q = mailQuestion(def, inviteAnswers(def, person), { full: await fullChoices(db, form.id, def) });
    const mail = inviteMail({
      def,
      to: user.email,
      name: person.name,
      subject: inv.subject,
      body: inv.body,
      link: `${config.PUBLIC_BASE_URL}/f/${form.slug}`,
      stopUrl: `${config.PUBLIC_BASE_URL}/f/${form.slug}`,
      reminder: false,
      question: inv.questionInMail && isMailQuestion(q) ? q : null,
      teaseNext: inv.teaseNext,
      direct: inv.answerOnClick === "direct",
      logoUrl: await mailLogoUrl(db, def.theme.logoUrl, config.PUBLIC_BASE_URL).catch(() => null),
      test,
    });
    if (!isMailQuestion(q)) return { mail, question: { ok: false as const, reason: q.reason } };
    // Wo genügt ein Klick? (Nur dort kann „sofort werten“ greifen.)
    const all = q.rows ? q.rows.flatMap((r) => r.options) : q.options;
    const direct = q.completes.length === all.length ? ("all" as const) : q.completes.length ? ("some" as const) : ("none" as const);
    const notDirect = q.kind === "rows" ? [] : all.filter((o) => !q.completes.includes(o.value)).map((o) => o.label);
    return { mail, question: { ok: true as const, label: q.field.label, direct, notDirect } };
  }

  admin.post("/forms/:id/invitees/preview", async (c) => {
    const { mail, question } = await invitePreview(c, false);
    return c.json({ subject: mail.subject, html: mail.html, question });
  });

  admin.post("/forms/:id/invitees/test", rateLimit({ perMinute: 5, key: ipKey }), async (c) => {
    if (!c.get("user").email) throw new HttpError(400, uiText("Für eine Testmail braucht dein Konto eine E-Mail-Adresse."));
    const { mail } = await invitePreview(c, true);
    if (!mailer) throw new HttpError(503, uiText("Mailversand ist nicht eingerichtet."));
    await mailer.send(mail);
    return c.json({ ok: true, to: mail.to, mailConfigured: mailer.configured });
  });

  admin.delete("/forms/:id/invitees/:iid", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "edit");
    await db.delete(schema.invitees).where(and(eq(schema.invitees.id, c.req.param("iid")), eq(schema.invitees.formId, form.id)));
    return c.json({ ok: true });
  });

  registerCheckinRoutes(admin, routeCtx);
  registerDocumentRoutes(admin, routeCtx);

  /* ------------------------- Automationen ------------------------- */

  admin.get("/forms/:id/automations", async (c) => {
    const form = await formFor(c, "manage");
    return c.json({ automations: Automations.parse(form.automations ?? {}), mailConfigured: mailer?.configured ?? false });
  });

  admin.put("/forms/:id/automations", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "manage");
    const raw = (await json(c)) as { webhooks?: Array<Record<string, unknown>> };
    // Neue Webhooks bekommen serverseitig einen Schlüssel; bestehende behalten ihren.
    const previous = Automations.parse(form.automations ?? {});
    for (const w of raw.webhooks ?? []) {
      if (typeof w.secret !== "string" || w.secret.length < 16) w.secret = previous.webhooks.find((p) => p.id === w.id)?.secret ?? newWebhookSecret();
    }
    const parsed = Automations.safeParse(raw);
    if (!parsed.success) {
      throw new HttpError(422, uiText("Ungültige Automationen"), { issues: parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    // Ziele früh prüfen, damit Tippfehler/Netzsperren sofort sichtbar werden statt erst bei der ersten Antwort.
    const targetIssues: Array<{ id: string; message: string }> = [];
    for (const w of parsed.data.webhooks) {
      const problem = await checkTarget(w.url, policy);
      if (problem) targetIssues.push({ id: w.id, message: problem });
    }
    await db.update(schema.forms).set({ automations: parsed.data, updatedAt: new Date() }).where(eq(schema.forms.id, form.id));
    await audit(c, "form.automations", { type: "form", id: form.id, label: form.title }, undefined);
    return c.json({ ok: true, automations: parsed.data, targetIssues });
  });

  admin.post("/forms/:id/webhooks/:wid/test", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "manage");
    const hook = Automations.parse(form.automations ?? {}).webhooks.find((w) => w.id === c.req.param("wid"));
    if (!hook) throw new HttpError(404, uiText("Webhook nicht gefunden – erst speichern."));
    const def = normalizeStored(form.draft);
    const sample = buildPayload("test", form, form.publishedVersionId ?? "entwurf", def, {
      id: `test_${newId(8)}`,
      createdAt: new Date(),
      status: "confirmed",
      endingId: def.endings[0]?.id ?? null,
      answers: {},
      other: {},
      hidden: {},
      variables: {},
    });
    const res = await deliver(hook.url, hook.secret, sample, policy);
    await db.insert(schema.webhookDeliveries).values({ id: newId(), formId: form.id, webhookId: hook.id, event: "test", statusCode: res.statusCode, ok: res.ok ? 1 : 0, error: res.error, durationMs: res.durationMs });
    return c.json(res);
  });

  /* ------------------------- Import ------------------------- */

  /** Vorschau eines Imports – legt nichts an; der Editor speichert erst nach Bestätigung. */
  /** Tabelle (Excel/CSV) lesen – für Listen-Import im Editor (Antwortmöglichkeiten, Matrix …). Nichts wird gespeichert. */
  admin.post("/tools/table", rateLimit({ perMinute: 30, key: ipKey }), async (c) => {
    const body = z.object({ name: z.string().max(200), data: z.string().max(4_000_000, uiText("Datei zu groß (höchstens 3 MB)")) }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Datei fehlt"));
    try {
      return c.json({ rows: await readTable(body.data.name, Buffer.from(body.data.data, "base64")) });
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : uiText("Datei nicht lesbar"));
    }
  });

  admin.post("/import", rateLimit({ perMinute: 20, key: ipKey }), async (c) => {
    await canCreateSomewhere(c);
    const body = (await json(c)) as { source?: string; text?: unknown; url?: unknown; definition?: unknown };
    let result: { definition: FormDefinition; warnings: string[] };
    if (body.source === "text") {
      if (typeof body.text !== "string" || !body.text.trim()) throw new HttpError(400, uiText("Text fehlt"));
      if (body.text.length > 100_000) throw new HttpError(413, uiText("Text zu lang"));
      const r = parseQuestionText(body.text);
      result = { definition: specToDefinition(r.spec), warnings: r.warnings };
    } else if (body.source === "google") {
      if (typeof body.url !== "string") throw new HttpError(400, uiText("Link fehlt"));
      const r = googleToSpec(extractLoadData(await fetchGoogleForm(body.url)));
      result = { definition: specToDefinition(r.spec), warnings: r.warnings };
    } else if (body.source === "json") {
      // Fobu-Datei (z. B. aus einer anderen Installation) – wird vollständig geprüft.
      result = { definition: parseDefinition(body.definition), warnings: [] };
    } else throw new HttpError(400, uiText("Quelle: text, google oder json"));
    return c.json({ ...result, issues: lintForm(result.definition) });
  });

  /* ------------------------- KI (optional) ------------------------- */

  admin.get("/ai/status", (c) => c.json({ enabled: ai.enabled }));

  /** Formular-Entwurf aus einer Beschreibung. Legt nichts an – der Editor speichert erst nach Bestätigung. */
  admin.post("/ai/forms", rateLimit({ perMinute: 6, key: ipKey }), async (c) => {
    await canCreateSomewhere(c);
    const body = z.object({ prompt: z.string().trim().min(10, uiText("Beschreibe das Formular in ein, zwei Sätzen.")).max(4000) }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Beschreibung fehlt"));
    return c.json(await generateForm(ai, body.data.prompt));
  });

  /** KI-Befehl im Editor: ändert den übergebenen Entwurf (gespeichert wird erst im Editor, rückgängig mit Strg+Z). */
  admin.post("/ai/edit", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
    await canCreateSomewhere(c);
    const body = (await json(c)) as { definition?: unknown; instruction?: unknown };
    if (typeof body.instruction !== "string" || body.instruction.trim().length < 3 || body.instruction.length > 2000) throw new HttpError(400, uiText("Was soll geändert werden?"));
    const def = parseDefinition(body.definition);
    return c.json(await editWithAi(ai, def, body.instruction.trim()));
  });

  admin.get("/forms/:id/webhooks/deliveries", async (c) => {
    const form = await formFor(c, "manage");
    const rows = await db
      .select()
      .from(schema.webhookDeliveries)
      .where(eq(schema.webhookDeliveries.formId, form.id))
      .orderBy(desc(schema.webhookDeliveries.createdAt))
      .limit(50);
    return c.json(rows);
  });

  /* ------------------------- Dateibibliothek ------------------------- */
  registerAssetRoutes(admin, { db, storage, accessOf, audit, json: (c) => json(c) });
  registerIntegrationRoutes(admin, { db, config, formFor, audit, json: (c) => json(c), ...(integrationFetch ? { fetch: integrationFetch } : {}) });
  registerWorkbenchRoutes(admin, { db, storage, formFor, audit, json: (c) => json(c) });
  registerLibraryRoutes(admin, { db, formFor, audit, json: (c) => json(c) });
  registerApprovalRoutes(admin, { db, formFor, audit, json: (c) => json(c) });
  registerDataSourceRoutes(admin, { db, audit, json: (c) => json(c) });
  registerPaymentRoutes(admin, { db, config, formFor, audit, json: (c) => json(c), ...(integrationFetch ? { fetch: integrationFetch } : {}) });
  registerPollRoutes(admin, { db, formFor, audit, json: (c) => json(c) });
  registerLiveAdminRoutes(admin, { db, formFor, audit, json: (c) => json(c) });

  registerAccessRoutes(admin, { ...routeCtx, accessOf });
  registerRecipientRoutes(admin, { ...routeCtx, accessOf });
  registerTeamRoutes(admin, routeCtx);
  sso.registerAdmin(admin);

  app.route("/v1", admin);
  return app;
}
