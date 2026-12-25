import { uiText } from "./uiLanguage";
import type { Hono, MiddlewareHandler } from "hono";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { createHash, createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { FormDefinition } from "@fobu/schema";
import { indexForm, validateAnswer } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import type { Config } from "./config";
import type { Mailer } from "./mail";
import { emailCodeMail } from "./emails";
import { HttpError, normalizeStored } from "./services";

/**
 * E-Mail-Adresse per Code bestätigen (Feld „E-Mail“ mit `verify`).
 * - Code: 6 Ziffern, 15 Minuten gültig, höchstens 5 Versuche; gespeichert nur als Hash.
 * - Höchstens 5 Codes je Adresse und Stunde (Schutz vor Mail-Bombing über das Formular).
 * - Nach erfolgreicher Eingabe: signierter Nachweis (HMAC über Formular, Feld, Adresse, Ablauf), den das Absenden mitschickt.
 */

const CODE_TTL_MS = 15 * 60 * 1000;
const PROOF_TTL_MS = 3 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_CODES_PER_HOUR = 5;

const norm = (email: string) => email.trim().toLowerCase();
const hashCode = (id: string, code: string) => createHash("sha256").update(`${id}:${code}`).digest("hex");
const proofMac = (secret: string, formId: string, fieldId: string, email: string, exp: number) =>
  createHmac("sha256", secret).update(`email-verify:${formId}:${fieldId}:${norm(email)}:${exp}`).digest("base64url").slice(0, 32);

export const verificationProof = (secret: string, formId: string, fieldId: string, email: string, now = Date.now()) => {
  const exp = Math.floor((now + PROOF_TTL_MS) / 1000);
  return `${exp}.${proofMac(secret, formId, fieldId, email, exp)}`;
};

export function checkProof(secret: string, formId: string, fieldId: string, email: string, proof: unknown, now = Date.now()): boolean {
  if (typeof proof !== "string") return false;
  const [expRaw, sig] = proof.split(".");
  const exp = Number(expRaw);
  if (!sig || !Number.isInteger(exp) || exp * 1000 < now) return false;
  const want = Buffer.from(proofMac(secret, formId, fieldId, email, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Beim Absenden: Für jede beantwortete E-Mail mit Bestätigung muss ein gültiger Nachweis vorliegen. */
export function unverifiedEmails(secret: string, formId: string, def: FormDefinition, answers: Record<string, unknown>, proofs: unknown): Record<string, Array<{ code: string; message: string }>> {
  const p = proofs && typeof proofs === "object" ? (proofs as Record<string, unknown>) : {};
  const errors: Record<string, Array<{ code: string; message: string }>> = {};
  for (const f of indexForm(def).fields) {
    if (f.type !== "email" || !f.verify) continue;
    const v = answers[f.id];
    if (typeof v !== "string" || !v.trim()) continue;
    if (!checkProof(secret, formId, f.id, v, p[f.id])) errors[f.id] = [{ code: "email_not_verified", message: uiText("Bitte bestätige deine E-Mail-Adresse mit dem Code, den wir dir geschickt haben.") }];
  }
  return errors;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerEmailVerifyRoutes(pub: Hono<any>, d: { db: Db; config: Config; mailer: Mailer | undefined; rateLimited: MiddlewareHandler; verifyLimited: MiddlewareHandler; requireAccess: (versionId: string, token: string | undefined) => Promise<unknown> }) {
  const { db, config } = d;

  const fieldFor = async (versionId: string, fieldId: string) => {
    const [row] = await db
      .select({ form: schema.forms, version: schema.formVersions })
      .from(schema.formVersions)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.formVersions.formId))
      .where(eq(schema.formVersions.id, versionId));
    if (!row || !row.form.publishedVersionId || row.form.status !== "live") throw new HttpError(404, uiText("Formular nicht gefunden"));
    const def = normalizeStored(row.version.definition);
    const field = indexForm(def).fieldById.get(fieldId);
    if (!field || field.type !== "email" || !field.verify) throw new HttpError(404, uiText("Feld nicht gefunden"));
    return { form: row.form, def, field };
  };

  pub.post("/versions/:id/email-code", d.rateLimited, async (c) => {
    const body = z.object({ fieldId: z.string().max(64), email: z.string().max(254), lang: z.string().max(10).optional() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    await d.requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
    const { form, def, field } = await fieldFor(c.req.param("id"), body.data.fieldId);
    if (validateAnswer({ ...field, required: true }, body.data.email.trim()).length) throw new HttpError(422, uiText("Bitte eine gültige E-Mail-Adresse eingeben."));
    const email = norm(body.data.email);
    const [recent] = await db
      .select({ n: sql<number>`count(*)` })
      .from(schema.emailCodes)
      .where(and(eq(schema.emailCodes.formId, form.id), eq(schema.emailCodes.email, email), gt(schema.emailCodes.createdAt, new Date(Date.now() - 3600_000))));
    if (Number(recent?.n ?? 0) >= MAX_CODES_PER_HOUR) throw new HttpError(429, uiText("Zu viele Codes für diese Adresse. Bitte später erneut versuchen."));
    const id = newId();
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await db.insert(schema.emailCodes).values({ id, formId: form.id, fieldId: field.id, email, codeHash: hashCode(id, code), expiresAt: new Date(Date.now() + CODE_TTL_MS) });
    const lang = body.data.lang && [def.settings.language, ...def.settings.languages].includes(body.data.lang) ? body.data.lang : def.settings.language;
    if (!d.mailer) throw new HttpError(503, uiText("E-Mail-Versand ist nicht eingerichtet."));
    await d.mailer.send(emailCodeMail({ def, to: body.data.email.trim(), code, lang }));
    return c.json({ ok: true, expiresInMinutes: CODE_TTL_MS / 60000 });
  });

  pub.post("/versions/:id/email-code/verify", d.verifyLimited, async (c) => {
    const body = z.object({ fieldId: z.string().max(64), email: z.string().max(254), code: z.string().max(12) }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    await d.requireAccess(c.req.param("id"), c.req.header("x-fobu-access"));
    const { form, field } = await fieldFor(c.req.param("id"), body.data.fieldId);
    const email = norm(body.data.email);
    const [row] = await db
      .select()
      .from(schema.emailCodes)
      .where(and(eq(schema.emailCodes.formId, form.id), eq(schema.emailCodes.fieldId, field.id), eq(schema.emailCodes.email, email), isNull(schema.emailCodes.verifiedAt), gt(schema.emailCodes.expiresAt, new Date())))
      .orderBy(desc(schema.emailCodes.createdAt))
      .limit(1);
    if (!row) throw new HttpError(410, uiText("Der Code ist abgelaufen. Bitte einen neuen anfordern."));
    if (row.attempts >= MAX_ATTEMPTS) throw new HttpError(429, uiText("Zu viele Versuche. Bitte einen neuen Code anfordern."));
    await db.update(schema.emailCodes).set({ attempts: row.attempts + 1 }).where(eq(schema.emailCodes.id, row.id));
    const want = Buffer.from(row.codeHash);
    const got = Buffer.from(hashCode(row.id, body.data.code.replace(/\D/g, "")));
    if (want.length !== got.length || !timingSafeEqual(want, got)) throw new HttpError(422, uiText("Der Code stimmt nicht."));
    await db.update(schema.emailCodes).set({ verifiedAt: new Date() }).where(eq(schema.emailCodes.id, row.id));
    return c.json({ ok: true, proof: verificationProof(config.SESSION_SECRET, form.id, field.id, email) });
  });
}

/** Alte Codes aufräumen (Wartungsjob). */
export async function purgeEmailCodes(db: Db) {
  await db.delete(schema.emailCodes).where(sql`${schema.emailCodes.createdAt} < now() - interval '1 day'`);
}
