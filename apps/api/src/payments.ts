import { uiText } from "./uiLanguage";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { FormDefinition } from "@fobu/schema";
import { computeFlow, computePayment, formatMoney, type PaymentLine } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import type { Config } from "./config";
import type { SessionUser } from "./auth";
import { HttpError, normalizeStored } from "./services";

/*
 * Zahlungen (Audit F08): Stripe Checkout, Mollie und Überweisung mit Verwendungszweck.
 * Grundsätze:
 * - Der Betrag wird auf dem Server aus der gespeicherten Antwort berechnet (Fassung der Antwort).
 * - „Bezahlt“ setzt nur eine geprüfte Anbieter-Rückmeldung (Stripe: signierter Webhook bzw.
 *   Abruf beim Anbieter; Mollie: Abruf beim Anbieter) oder das Team – nie die Rückleitung im Browser.
 * - Anbieter-Ereignisse werden über einen eindeutigen Schlüssel genau einmal verarbeitet.
 */

export type PaymentStatus = "open" | "pending" | "paid" | "failed" | "canceled" | "expired" | "refunded" | "partially_refunded";
type Payment = typeof schema.payments.$inferSelect;
type Provider = "stripe" | "mollie" | "transfer";

/* ---------- Link-Token (HMAC, nichts gespeichert) ---------- */

const mac = (secret: string, id: string) => createHmac("sha256", secret).update(`payment:${id}`).digest("base64url").slice(0, 32);
export const paymentToken = (secret: string, id: string) => `${id}.${mac(secret, id)}`;
export function verifyPaymentToken(secret: string, token: string): string | null {
  const [id, sig] = token.split(".");
  if (!id || !sig || !/^[A-Za-z0-9_-]{4,64}$/.test(id)) return null;
  const want = Buffer.from(mac(secret, id));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? id : null;
}

/** Verwendungszweck ohne verwechselbare Zeichen. */
function newReference() {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return `FOBU-${Array.from(randomBytes(6), (b) => alphabet[b % alphabet.length]).join("")}`;
}

/** Beim Absenden (gleiche Transaktion): Zahlung anlegen, wenn das Formular kassiert und ein Betrag anfällt. */
export async function createPayment(tx: Db, opts: { formId: string; submissionId: string; def: FormDefinition; answers: Record<string, unknown>; hidden: Record<string, string> }) {
  if (!opts.def.payment.enabled) return null;
  const flow = computeFlow(opts.def, { answers: opts.answers, hidden: opts.hidden });
  const amount = computePayment(opts.def, flow);
  if (amount.totalCents <= 0) return null;
  const row = { id: newId(), submissionId: opts.submissionId, formId: opts.formId, amountCents: amount.totalCents, currency: amount.currency, lines: amount.lines, reference: newReference(), status: "open" };
  await tx.insert(schema.payments).values(row);
  await tx.insert(schema.paymentEvents).values({ id: newId(), paymentId: row.id, type: "created", amountCents: row.amountCents });
  return row;
}

type Tx = Db;
type Attempt = typeof schema.paymentAttempts.$inferSelect;

/** Bezahlter oder laufender Vorgang – der Betrag darf sich dann nicht mehr still ändern. */
export const PAYMENT_LOCKED = new Set(["paid", "pending", "refunded", "partially_refunded"]);

/** Aktive Checkout-Versuche beenden (in der DB sofort, beim Anbieter über einen Job). */
async function retireAttempts(tx: Tx, paymentId: string, keep?: string) {
  const active = await tx.select().from(schema.paymentAttempts).where(and(eq(schema.paymentAttempts.paymentId, paymentId), eq(schema.paymentAttempts.status, "active")));
  const old = active.filter((a) => a.id !== keep);
  if (!old.length) return;
  await tx.update(schema.paymentAttempts).set({ status: "replaced" }).where(inArray(schema.paymentAttempts.id, old.map((a) => a.id)));
  await tx.insert(schema.jobs).values(old.map((a) => ({ id: newId(), type: "payment", payload: { type: "payment", kind: "expire_attempt", attemptId: a.id } })));
}

/**
 * Antwort storniert: Offene Zahlung schließen und laufende Bezahlseiten beenden. Bezahltes (oder gerade in
 * Bestätigung befindliches) Geld bleibt, wie es ist – dafür ein Hinweis zur Erstattung im Verlauf.
 */
export async function cancelPayment(tx: Tx, submissionId: string, userId: string | null): Promise<{ refundDue: boolean }> {
  const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.submissionId, submissionId)).for("update");
  if (!p) return { refundDue: false };
  if (p.status === "paid" || p.status === "partially_refunded" || p.status === "pending") {
    await tx.insert(schema.paymentEvents).values({ id: newId(), paymentId: p.id, type: "refund_due", userId, note: p.status === "pending" ? uiText("Storniert, während die Zahlung bestätigt wird – bitte prüfen und ggf. erstatten.") : uiText("Storniert – bitte prüfen und ggf. erstatten.") });
    return { refundDue: true };
  }
  if (p.status === "refunded" || p.status === "canceled") return { refundDue: false };
  await retireAttempts(tx, p.id);
  await tx.update(schema.payments).set({ status: "canceled", updatedAt: new Date() }).where(eq(schema.payments.id, p.id));
  await tx.insert(schema.paymentEvents).values({ id: newId(), paymentId: p.id, type: "canceled", userId, note: uiText("Antwort storniert") });
  return { refundDue: false };
}

/**
 * Antwort wurde geändert: Betrag neu berechnen (Preise aus der Fassung der Antwort).
 * Offene Zahlungen werden angepasst und laufende Bezahlseiten beendet; bezahlte oder laufende
 * Zahlungen werden nie still umgeschrieben – dann `locked` (der Aufrufer lehnt die Änderung ab).
 */
export async function repricePayment(tx: Tx, opts: { formId: string; submissionId: string; def: FormDefinition; answers: Record<string, unknown>; hidden: Record<string, string>; userId: string | null }): Promise<{ locked: boolean; changed: boolean }> {
  if (!opts.def.payment.enabled) return { locked: false, changed: false };
  const flow = computeFlow(opts.def, { answers: opts.answers, hidden: opts.hidden });
  const amount = computePayment(opts.def, flow);
  const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.submissionId, opts.submissionId)).for("update");
  if (!p) {
    if (amount.totalCents <= 0) return { locked: false, changed: false };
    await createPayment(tx, opts);
    return { locked: false, changed: true };
  }
  // jsonb ordnet Schlüssel um – nur die fachlichen Werte vergleichen.
  const key = (lines: PaymentLine[]) => JSON.stringify(lines.map((l) => [l.label, l.quantity, l.unitCents, l.totalCents]));
  if (p.amountCents === amount.totalCents && key(p.lines as PaymentLine[]) === key(amount.lines)) return { locked: false, changed: false };
  if (PAYMENT_LOCKED.has(p.status)) return { locked: true, changed: false };
  await retireAttempts(tx, p.id);
  const zero = amount.totalCents <= 0;
  await tx
    .update(schema.payments)
    .set({ amountCents: Math.max(0, amount.totalCents), lines: amount.lines, status: zero ? "canceled" : "open", providerRef: null, updatedAt: new Date() })
    .where(eq(schema.payments.id, p.id));
  await tx.insert(schema.paymentEvents).values({ id: newId(), paymentId: p.id, type: "repriced", userId: opts.userId, amountCents: Math.max(0, amount.totalCents), note: `vorher ${formatMoney(p.amountCents, p.currency)}` });
  return { locked: false, changed: true };
}

/* ---------- Anbieter ---------- */

export interface PayDeps {
  db: Db;
  config: Config;
  fetch?: typeof fetch;
}
const doFetch = (d: PayDeps) => d.fetch ?? fetch;

/** Stripe erwartet application/x-www-form-urlencoded mit verschachtelten Schlüsseln. */
function form(obj: Record<string, unknown>, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v === undefined || v === null) continue;
    if (typeof v === "object") form(v as Record<string, unknown>, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function stripe(d: PayDeps, method: "GET" | "POST", path: string, body?: Record<string, unknown>, idempotencyKey?: string) {
  if (!d.config.STRIPE_SECRET_KEY) throw new HttpError(503, uiText("Stripe ist nicht eingerichtet."));
  const res = await doFetch(d)(`${d.config.STRIPE_API_BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${d.config.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded", ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
    ...(body ? { body: form(body).toString() } : {}),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) throw new HttpError(502, uiText("Stripe: {0}", json.error?.message ?? res.status));
  return json;
}

async function mollie(d: PayDeps, method: "GET" | "POST" | "DELETE", path: string, body?: unknown) {
  if (!d.config.MOLLIE_API_KEY) throw new HttpError(503, uiText("Mollie ist nicht eingerichtet."));
  const res = await doFetch(d)(`${d.config.MOLLIE_API_BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${d.config.MOLLIE_API_KEY}`, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) throw new HttpError(502, uiText("Mollie: {0}", json.detail ?? json.title ?? res.status));
  return json;
}

/** Stripe-Webhook-Signatur: `t=…,v1=…` – HMAC-SHA256 über `${t}.${body}`, höchstens 5 Minuten alt. */
export function verifyStripeSignature(secret: string, rawBody: string, header: string | undefined, now = Date.now()) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]).filter((p) => p.length === 2));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex"));
  return header
    .split(",")
    .filter((p) => p.startsWith("v1="))
    .some((p) => {
      const got = Buffer.from(p.slice(3));
      return got.length === want.length && timingSafeEqual(got, want);
    });
}

/** Ist die Bezahlseite beim Anbieter noch offen (und damit wiederverwendbar)? */
async function attemptOpen(d: PayDeps, a: Attempt) {
  try {
    if (a.provider === "stripe") return (await stripe(d, "GET", `/v1/checkout/sessions/${encodeURIComponent(a.providerRef)}`)).status === "open";
    if (a.provider === "mollie") return (await mollie(d, "GET", `/v2/payments/${encodeURIComponent(a.providerRef)}`)).status === "open";
  } catch {
    /* Anbieter nicht erreichbar: neu anlegen */
  }
  return false;
}

/** Ersetzten Versuch beim Anbieter beenden (Job). Schon bezahlte/abgelaufene Versuche sind kein Fehler. */
export async function expireAttempt(d: PayDeps, attemptId: string) {
  const [a] = await d.db.select().from(schema.paymentAttempts).where(eq(schema.paymentAttempts.id, attemptId));
  if (!a || a.status !== "replaced") return;
  try {
    if (a.provider === "stripe") await stripe(d, "POST", `/v1/checkout/sessions/${encodeURIComponent(a.providerRef)}/expire`, {});
    if (a.provider === "mollie") await mollie(d, "DELETE", `/v2/payments/${encodeURIComponent(a.providerRef)}`);
  } catch (e) {
    // 4xx (bereits abgeschlossen, nicht mehr abbrechbar) ist erledigt; Netzwerkfehler → Wiederholung.
    if (!(e instanceof HttpError) || !/Stripe:|Mollie:/.test(e.message) || /\b5\d\d\b|fetch failed/.test(e.message)) throw e;
  }
  await d.db.update(schema.paymentAttempts).set({ status: "expired" }).where(and(eq(schema.paymentAttempts.id, a.id), eq(schema.paymentAttempts.status, "replaced")));
}

/**
 * Anbieter meldet „bezahlt“ für eine bestimmte Bezahlseite. Späte Zahlungen über ersetzte Seiten zählen
 * (das Geld ist da), werden aber markiert: abweichender Betrag oder doppelte Zahlung → Hinweis im Verlauf.
 */
async function providerPaid(d: PayDeps, paymentId: string, provider: Provider, ref: string | null, paidCents: number | null) {
  const [p] = await d.db.select().from(schema.payments).where(eq(schema.payments.id, paymentId));
  if (!p || !ref) return;
  const [a] = await d.db.select().from(schema.paymentAttempts).where(and(eq(schema.paymentAttempts.provider, provider), eq(schema.paymentAttempts.providerRef, ref)));
  if (a && a.status !== "paid") await d.db.update(schema.paymentAttempts).set({ status: "paid" }).where(eq(schema.paymentAttempts.id, a.id));
  const cents = paidCents ?? a?.amountCents ?? null;
  const note = (type: string, text: string) =>
    d.db.insert(schema.paymentEvents).values({ id: newId(), paymentId, eventKey: `${type}:${provider}:${ref}`, type, note: text, ...(cents !== null ? { amountCents: cents } : {}) }).onConflictDoNothing();
  if (FINAL_OK.has(p.status) && p.providerRef !== ref) {
    await note("duplicate_payment", uiText("Zusätzlich bezahlt über {0} ({1}) – bitte prüfen und erstatten.", provider === "stripe" ? "Stripe" : "Mollie", ref));
    return;
  }
  if (cents !== null && cents !== p.amountCents) await note("amount_mismatch", uiText("Bezahlt {0} statt {1} (Bezahlseite vor einer Änderung).", formatMoney(cents, p.currency), formatMoney(p.amountCents, p.currency)));
  if (p.providerRef !== ref) await d.db.update(schema.payments).set({ provider, providerRef: ref }).where(eq(schema.payments.id, paymentId));
}

export const providersAvailable = (config: Config) => ({ stripe: !!config.STRIPE_SECRET_KEY, mollie: !!config.MOLLIE_API_KEY, transfer: true });

/* ---------- Statuswechsel ---------- */

const FINAL_OK = new Set(["paid", "refunded", "partially_refunded"]);

/**
 * Status übernehmen – genau einmal je Ereignis (`eventKey`), ohne Rückschritte
 * (eine bezahlte Zahlung wird nicht wieder „offen“ oder „abgelaufen“).
 */
export async function applyStatus(db: Db, paymentId: string, next: { status: PaymentStatus; eventKey?: string | null; type?: string; refundedCents?: number; providerPaymentRef?: string | null; userId?: string | null; note?: string | null; force?: boolean }) {
  return db.transaction(async (tx) => {
    if (next.eventKey) {
      const ins = await tx
        .insert(schema.paymentEvents)
        .values({ id: newId(), paymentId, eventKey: next.eventKey, type: next.type ?? next.status, userId: next.userId ?? null, note: next.note ?? null, ...(next.refundedCents !== undefined ? { amountCents: next.refundedCents } : {}) })
        .onConflictDoNothing()
        .returning({ id: schema.paymentEvents.id });
      if (!ins.length) return { changed: false };
    }
    const [p] = await tx.select().from(schema.payments).where(eq(schema.payments.id, paymentId)).for("update");
    if (!p) return { changed: false };
    const refunds = next.status === "refunded" || next.status === "partially_refunded";
    if (!next.force && FINAL_OK.has(p.status) && !refunds) return { changed: false };
    if (refunds && !FINAL_OK.has(p.status)) return { changed: false };
    if (p.status === next.status && next.refundedCents === undefined) return { changed: false };
    const becamePaid = next.status === "paid" && p.status !== "paid";
    await tx
      .update(schema.payments)
      .set({
        status: next.status,
        updatedAt: new Date(),
        ...(becamePaid ? { paidAt: new Date() } : {}),
        ...(next.status === "open" ? { paidAt: null } : {}),
        ...(next.refundedCents !== undefined ? { refundedCents: next.refundedCents } : {}),
        ...(next.providerPaymentRef ? { providerPaymentRef: next.providerPaymentRef } : {}),
      })
      .where(eq(schema.payments.id, paymentId));
    if (!next.eventKey) await tx.insert(schema.paymentEvents).values({ id: newId(), paymentId, type: next.type ?? next.status, userId: next.userId ?? null, note: next.note ?? null, ...(next.refundedCents !== undefined ? { amountCents: next.refundedCents } : {}) });
    if (becamePaid) await tx.insert(schema.jobs).values({ id: newId(), type: "payment", payload: { type: "payment", kind: "paid", paymentId } });
    if (becamePaid) {
      // Zahlung kommt nach einem Storno doch noch an (z. B. Überweisung): Geld ist da, Team muss erstatten.
      const [sub] = await tx.select({ status: schema.submissions.status }).from(schema.submissions).where(eq(schema.submissions.id, p.submissionId));
      if (sub?.status === "cancelled") await tx.insert(schema.paymentEvents).values({ id: newId(), paymentId, type: "refund_due", note: uiText("Nach dem Storno bezahlt – bitte erstatten.") });
    }
    return { changed: true, becamePaid };
  });
}

const STRIPE_STATUS = (session: Record<string, any>): PaymentStatus | null =>
  session.payment_status === "paid" || session.payment_status === "no_payment_required" ? "paid" : session.status === "expired" ? "expired" : session.status === "complete" ? "pending" : null;
const MOLLIE_STATUS: Record<string, PaymentStatus> = { paid: "paid", failed: "failed", canceled: "canceled", expired: "expired", pending: "pending", authorized: "pending", open: "open" };

/** Stand beim Anbieter abrufen (Rückkehr aus dem Checkout, lokale Installationen ohne erreichbaren Webhook). */
export async function syncWithProvider(d: PayDeps, p: Payment) {
  if (!p.providerRef || FINAL_OK.has(p.status)) return;
  if (p.provider === "stripe" && d.config.STRIPE_SECRET_KEY) {
    const s = await stripe(d, "GET", `/v1/checkout/sessions/${encodeURIComponent(p.providerRef)}`);
    const st = STRIPE_STATUS(s);
    if (st === "paid") await providerPaid(d, p.id, "stripe", p.providerRef, typeof s.amount_total === "number" ? s.amount_total : null);
    if (st) await applyStatus(d.db, p.id, { status: st, eventKey: `stripe-sync:${p.providerRef}:${st}`, providerPaymentRef: typeof s.payment_intent === "string" ? s.payment_intent : null });
  }
  if (p.provider === "mollie" && d.config.MOLLIE_API_KEY) await mollieApply(d, p.id, p.providerRef);
}

async function mollieApply(d: PayDeps, paymentId: string, mollieId: string) {
  const m = await mollie(d, "GET", `/v2/payments/${encodeURIComponent(mollieId)}`);
  const refunded = Math.round(Number(m.amountRefunded?.value ?? 0) * 100);
  const [p] = await d.db.select().from(schema.payments).where(eq(schema.payments.id, paymentId));
  if (!p) return;
  if (refunded > 0) {
    await applyStatus(d.db, paymentId, { status: refunded >= p.amountCents ? "refunded" : "partially_refunded", eventKey: `mollie:${mollieId}:refund:${refunded}`, type: "refunded", refundedCents: refunded });
    return;
  }
  const st = MOLLIE_STATUS[String(m.status)];
  if (st === "paid") await providerPaid(d, paymentId, "mollie", mollieId, m.amount?.value !== undefined ? Math.round(Number(m.amount.value) * 100) : null);
  // Status einer ersetzten Bezahlseite (abgelaufen/abgebrochen) ändert die Zahlung nicht.
  const [cur] = await d.db.select({ ref: schema.payments.providerRef }).from(schema.payments).where(eq(schema.payments.id, paymentId));
  if (st && st !== "paid" && cur?.ref !== mollieId) return;
  if (st) await applyStatus(d.db, paymentId, { status: st, eventKey: `mollie:${mollieId}:${st}` });
}

/* ---------- Routen ---------- */

type Env = { Variables: { user: SessionUser } };
type Form = typeof schema.forms.$inferSelect;
type Level = "view" | "responses" | "edit" | "manage";

async function loadPayment(db: Db, id: string) {
  const [row] = await db
    .select({ p: schema.payments, form: schema.forms, version: schema.formVersions, subStatus: schema.submissions.status })
    .from(schema.payments)
    .innerJoin(schema.submissions, eq(schema.submissions.id, schema.payments.submissionId))
    .innerJoin(schema.forms, eq(schema.forms.id, schema.payments.formId))
    .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
    .where(eq(schema.payments.id, id));
  return row ? { ...row, def: normalizeStored(row.version.definition) } : null;
}

const dueDate = (p: Payment, def: FormDefinition) => new Date(p.createdAt.getTime() + def.payment.transfer.dueDays * 864e5);

function publicView(p: Payment, def: FormDefinition, form: Form, config: Config, subStatus?: string) {
  const avail = providersAvailable(config);
  return {
    status: p.status,
    // Storniert: nichts mehr zu bezahlen. Warteliste: erst nach dem Nachrücken.
    ...(subStatus === "cancelled" ? { cancelled: true } : {}),
    ...(subStatus === "waitlist" ? { waitlisted: true } : {}),
    amountCents: p.amountCents,
    currency: p.currency,
    amount: formatMoney(p.amountCents, p.currency),
    lines: (p.lines as PaymentLine[]).map((l) => ({ label: l.label, quantity: l.quantity, total: formatMoney(l.totalCents, p.currency) })),
    provider: p.provider,
    methods: def.payment.methods.filter((m) => avail[m]),
    title: form.title,
    slug: form.slug,
    theme: def.theme,
    ...(p.provider === "transfer" ? { transfer: { holder: def.payment.transfer.holder, iban: def.payment.transfer.iban, bic: def.payment.transfer.bic, reference: p.reference, dueDate: dueDate(p, def) } } : {}),
  };
}

export function registerPaymentPublicRoutes(pub: Hono<Env>, d: PayDeps & { rateLimited: MiddlewareHandler<Env> }) {
  const { db, config } = d;
  const base = () => config.PUBLIC_BASE_URL.replace(/\/$/, "");
  const byToken = async (token: string) => {
    const id = verifyPaymentToken(config.SESSION_SECRET, token);
    const row = id ? await loadPayment(db, id) : null;
    if (!row) throw new HttpError(404, uiText("Zahlung nicht gefunden"));
    return row;
  };

  pub.get("/payments/:token", d.rateLimited, async (c) => {
    let row = await byToken(c.req.param("token"));
    // Nach der Rückkehr aus dem Checkout: verbindlich beim Anbieter nachfragen (nicht der Weiterleitung trauen).
    if ((row.p.status === "open" || row.p.status === "pending") && row.p.providerRef) {
      await syncWithProvider(d, row.p).catch((e) => console.error("[payments] sync", e));
      row = (await loadPayment(db, row.p.id))!;
    }
    c.header("Cache-Control", "no-store");
    return c.json(publicView(row.p, row.def, row.form, config, row.subStatus));
  });

  pub.post("/payments/:token/checkout", d.rateLimited, async (c) => {
    const token = c.req.param("token");
    const { p, def, form, subStatus } = await byToken(token);
    const body = (await c.req.json().catch(() => ({}))) as { method?: unknown };
    const method = body.method as Provider;
    if (FINAL_OK.has(p.status)) throw new HttpError(409, uiText("Diese Zahlung ist bereits erledigt."));
    if (subStatus === "cancelled") throw new HttpError(409, uiText("Diese Anmeldung wurde storniert – es ist nichts mehr zu bezahlen."));
    if (subStatus === "waitlist") throw new HttpError(409, uiText("Du stehst auf der Warteliste. Bezahlen kannst du, sobald du nachrückst – wir schicken dir dann den Link."));
    if (!def.payment.methods.includes(method) || !providersAvailable(config)[method]) throw new HttpError(400, uiText("Diese Zahlart ist nicht verfügbar."));
    const returnUrl = `${base()}/f/${form.slug}/zahlung#${token}`;
    const description = (def.payment.description || form.title).slice(0, 140);
    if (p.status === "pending") throw new HttpError(409, uiText("Diese Zahlung wird gerade bestätigt."));
    if (p.amountCents <= 0) throw new HttpError(409, uiText("Es ist nichts zu bezahlen."));
    // Je Zahlung immer nur ein Checkout gleichzeitig: Doppelklick, zweiter Tab und verlorene Antwort
    // landen bei derselben Bezahlseite statt bei einer weiteren.
    const out = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`payment:${p.id}`}))`);
      // Zeilensperre: Storno (cancelPayment) und Checkout laufen nacheinander, nie verschränkt.
      const [fresh] = await tx.select().from(schema.payments).where(eq(schema.payments.id, p.id)).for("update");
      if (!fresh || FINAL_OK.has(fresh.status)) throw new HttpError(409, uiText("Diese Zahlung ist bereits erledigt."));
      const [sub] = await tx.select({ status: schema.submissions.status }).from(schema.submissions).where(eq(schema.submissions.id, fresh.submissionId));
      if (sub?.status === "cancelled") throw new HttpError(409, uiText("Diese Anmeldung wurde storniert – es ist nichts mehr zu bezahlen."));
      if (sub?.status === "waitlist") throw new HttpError(409, uiText("Du stehst auf der Warteliste. Bezahlen kannst du, sobald du nachrückst – wir schicken dir dann den Link."));
      if (method === "transfer") {
        await retireAttempts(tx, fresh.id);
        await tx.update(schema.payments).set({ provider: "transfer", providerRef: null, status: "open", updatedAt: new Date() }).where(eq(schema.payments.id, fresh.id));
        await tx.insert(schema.paymentEvents).values({ id: newId(), paymentId: fresh.id, type: "checkout", note: uiText("Überweisung") });
        return { transfer: publicView({ ...fresh, provider: "transfer" }, def, form, config) };
      }
      const [active] = await tx
        .select()
        .from(schema.paymentAttempts)
        .where(and(eq(schema.paymentAttempts.paymentId, fresh.id), eq(schema.paymentAttempts.status, "active")))
        .orderBy(sql`${schema.paymentAttempts.createdAt} desc`)
        .limit(1);
      if (active && active.provider === method && active.amountCents === fresh.amountCents && (await attemptOpen(d, active))) {
        return { url: active.url, reused: true };
      }
      const attemptId = newId();
      let ref: string;
      let url: string;
      if (method === "stripe") {
        const lines = fresh.lines as PaymentLine[];
        // Rabatte (negative Positionen) kennt Checkout nicht als Position → dann eine Gesamtposition.
        const items = lines.every((l) => l.unitCents > 0) ? lines : [{ label: description, unitCents: fresh.amountCents, quantity: 1 }];
        const s = await stripe(
          d,
          "POST",
          "/v1/checkout/sessions",
          {
            mode: "payment",
            client_reference_id: fresh.id,
            success_url: returnUrl,
            cancel_url: returnUrl,
            metadata: { payment_id: fresh.id, attempt_id: attemptId, reference: fresh.reference },
            payment_intent_data: { description: `${description} · ${fresh.reference}`, metadata: { payment_id: fresh.id } },
            line_items: Object.fromEntries(items.map((l, i) => [i, { quantity: l.quantity, price_data: { currency: fresh.currency.toLowerCase(), unit_amount: l.unitCents, product_data: { name: l.label.slice(0, 120) } } }])),
          },
          `${fresh.id}:${attemptId}`,
        );
        ref = String(s.id);
        url = String(s.url);
      } else {
        const local = /localhost|127\.0\.0\.1/.test(base());
        const m = await mollie(d, "POST", "/v2/payments", {
          amount: { currency: fresh.currency, value: (fresh.amountCents / 100).toFixed(2) },
          description: `${description} · ${fresh.reference}`.slice(0, 255),
          redirectUrl: returnUrl,
          // Mollie erreicht lokale Adressen nicht – dann gleicht die Rückkehrseite den Status ab.
          ...(local ? {} : { webhookUrl: `${base()}/api/v1/public/payments/mollie/webhook` }),
          metadata: { paymentId: fresh.id, attemptId },
        });
        ref = String(m.id);
        url = String(m._links?.checkout?.href ?? "");
      }
      await tx.insert(schema.paymentAttempts).values({ id: attemptId, paymentId: fresh.id, provider: method, providerRef: ref, url, amountCents: fresh.amountCents });
      await retireAttempts(tx, fresh.id, attemptId);
      await tx.update(schema.payments).set({ provider: method, providerRef: ref, status: "open", updatedAt: new Date() }).where(eq(schema.payments.id, fresh.id));
      await tx.insert(schema.paymentEvents).values({ id: newId(), paymentId: fresh.id, type: "checkout", note: method === "stripe" ? "Stripe" : "Mollie" });
      return { url };
    });
    if ("transfer" in out) return c.json(out.transfer);
    return c.json({ url: out.url });
  });

  /** Stripe-Webhook: nur mit gültiger Signatur; jedes Ereignis genau einmal. */
  pub.post("/payments/stripe/webhook", async (c) => {
    const secret = config.STRIPE_WEBHOOK_SECRET;
    const raw = await c.req.text();
    if (!secret || !verifyStripeSignature(secret, raw, c.req.header("stripe-signature"))) throw new HttpError(400, uiText("Ungültige Signatur"));
    const event = JSON.parse(raw) as { id: string; type: string; data: { object: Record<string, any> } };
    const o = event.data.object;
    const paymentId: string | undefined = o.metadata?.payment_id ?? o.client_reference_id;
    if (!paymentId) return c.json({ ok: true, ignored: true });
    const pi = typeof o.payment_intent === "string" ? o.payment_intent : null;
    const map: Record<string, PaymentStatus | undefined> = {
      "checkout.session.completed": STRIPE_STATUS(o) ?? undefined,
      "checkout.session.async_payment_succeeded": "paid",
      "checkout.session.async_payment_failed": "failed",
      "checkout.session.expired": "expired",
    };
    if (event.type === "charge.refunded") {
      const [p] = await db.select().from(schema.payments).where(eq(schema.payments.id, paymentId));
      if (p) await applyStatus(db, p.id, { status: o.amount_refunded >= p.amountCents ? "refunded" : "partially_refunded", eventKey: `stripe:${event.id}`, type: "refunded", refundedCents: Number(o.amount_refunded) });
    } else if (map[event.type]) {
      const st = map[event.type]!;
      const ref = typeof o.id === "string" ? o.id : null;
      if (st === "paid") await providerPaid(d, paymentId, "stripe", ref, typeof o.amount_total === "number" ? o.amount_total : null);
      else {
        // Ablauf/Fehler einer ersetzten Bezahlseite betrifft die Zahlung nicht.
        const [cur] = await db.select({ ref: schema.payments.providerRef }).from(schema.payments).where(eq(schema.payments.id, paymentId));
        if (ref && cur?.ref && cur.ref !== ref) return c.json({ ok: true, ignored: true });
      }
      await applyStatus(db, paymentId, { status: st, eventKey: `stripe:${event.id}`, providerPaymentRef: pi });
    }
    return c.json({ ok: true });
  });

  /** Mollie-Webhook: Inhalt ist nur die ID – der Status wird beim Anbieter abgefragt (so sieht Mollie es vor). */
  pub.post("/payments/mollie/webhook", d.rateLimited, async (c) => {
    const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const mollieId = typeof body.id === "string" ? body.id : "";
    if (!/^tr_[A-Za-z0-9]+$/.test(mollieId)) throw new HttpError(400, uiText("Unbekannte Zahlung"));
    const [a] = await db.select({ paymentId: schema.paymentAttempts.paymentId }).from(schema.paymentAttempts).where(and(eq(schema.paymentAttempts.provider, "mollie"), eq(schema.paymentAttempts.providerRef, mollieId)));
    const [p] = a ? [{ id: a.paymentId }] : await db.select({ id: schema.payments.id }).from(schema.payments).where(and(eq(schema.payments.provider, "mollie"), eq(schema.payments.providerRef, mollieId)));
    if (p) await mollieApply(d, p.id, mollieId);
    return c.json({ ok: true });
  });
}

export function registerPaymentRoutes(admin: Hono<Env>, d: PayDeps & { formFor: (c: Context<Env>, need: Level) => Promise<Form>; audit: (c: Context<Env>, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown) => Promise<void>; json: (c: Context<Env>) => Promise<unknown> }) {
  const { db, config, formFor, audit, json } = d;

  admin.get("/payments/available", (c) => c.json(providersAvailable(config)));

  const forSubmission = async (c: Context<Env>, need: Level) => {
    const form = await formFor(c, need);
    const [p] = await db.select().from(schema.payments).where(and(eq(schema.payments.submissionId, c.req.param("sid")!), eq(schema.payments.formId, form.id)));
    if (!p) throw new HttpError(404, uiText("Für diese Antwort gibt es keine Zahlung."));
    return { form, p };
  };

  admin.get("/forms/:id/submissions/:sid/payment", async (c) => {
    const { p } = await forSubmission(c, "responses");
    const events = await db
      .select({ id: schema.paymentEvents.id, type: schema.paymentEvents.type, note: schema.paymentEvents.note, amountCents: schema.paymentEvents.amountCents, createdAt: schema.paymentEvents.createdAt, author: schema.users.name })
      .from(schema.paymentEvents)
      .leftJoin(schema.users, eq(schema.users.id, schema.paymentEvents.userId))
      .where(eq(schema.paymentEvents.paymentId, p.id))
      .orderBy(asc(schema.paymentEvents.createdAt));
    return c.json({ ...p, payLink: `${config.PUBLIC_BASE_URL.replace(/\/$/, "")}/f/${(await formFor(c, "responses")).slug}/zahlung#${paymentToken(config.SESSION_SECRET, p.id)}`, events });
  });

  /** Zahlungseingang von Hand bestätigen (z. B. Überweisung) oder zurücknehmen. */
  admin.post("/forms/:id/submissions/:sid/payment/mark", async (c) => {
    const user = c.get("user");
    const { form, p } = await forSubmission(c, "edit");
    const body = ((await json(c)) ?? {}) as { paid?: unknown; note?: unknown };
    const note = typeof body.note === "string" ? body.note.slice(0, 500) : null;
    if (body.paid === true) await applyStatus(db, p.id, { status: "paid", type: "marked_paid", userId: user.id, note, force: true });
    else {
      if (p.provider && p.provider !== "transfer" && p.status === "paid") throw new HttpError(409, uiText("Online-Zahlungen lassen sich nicht von Hand zurücksetzen – bitte erstatten."));
      await applyStatus(db, p.id, { status: "open", type: "marked_open", userId: user.id, note, force: true });
    }
    await audit(c, body.paid === true ? "payment.mark_paid" : "payment.mark_open", { type: "submission", id: p.submissionId, label: form.title });
    const [now] = await db.select().from(schema.payments).where(eq(schema.payments.id, p.id));
    return c.json(now);
  });

  /** Erstattung über den Anbieter (ganz oder teilweise). */
  admin.post("/forms/:id/submissions/:sid/payment/refund", async (c) => {
    const user = c.get("user");
    const { form, p } = await forSubmission(c, "manage");
    const body = ((await json(c)) ?? {}) as { amountCents?: unknown };
    const left = p.amountCents - p.refundedCents;
    const amount = typeof body.amountCents === "number" && Number.isInteger(body.amountCents) ? body.amountCents : left;
    if (!(p.status === "paid" || p.status === "partially_refunded") || amount <= 0 || amount > left) throw new HttpError(400, uiText("Erstattung nicht möglich."));
    if (p.provider === "stripe") {
      if (!p.providerPaymentRef) await syncWithProvider(d, p);
      const [fresh] = await db.select().from(schema.payments).where(eq(schema.payments.id, p.id));
      if (!fresh?.providerPaymentRef) throw new HttpError(409, uiText("Stripe-Zahlung nicht gefunden."));
      await stripe(d, "POST", "/v1/refunds", { payment_intent: fresh.providerPaymentRef, amount }, `${p.id}:refund:${p.refundedCents + amount}`);
    } else if (p.provider === "mollie") {
      await mollie(d, "POST", `/v2/payments/${encodeURIComponent(p.providerRef!)}/refunds`, { amount: { currency: p.currency, value: (amount / 100).toFixed(2) } });
    }
    // Überweisungen erstattet das Team selbst; hier wird nur vermerkt.
    const total = p.refundedCents + amount;
    await applyStatus(db, p.id, { status: total >= p.amountCents ? "refunded" : "partially_refunded", type: "refunded", refundedCents: total, userId: user.id, eventKey: `refund:${p.id}:${total}` });
    await audit(c, "payment.refund", { type: "submission", id: p.submissionId, label: form.title }, { amountCents: amount });
    const [now] = await db.select().from(schema.payments).where(eq(schema.payments.id, p.id));
    return c.json(now);
  });
}

/** Zahlungsstand für die Antworttabelle. */
export async function paymentsFor(db: Db, submissionIds: string[]) {
  if (!submissionIds.length) return new Map<string, { status: PaymentStatus; amountCents: number; currency: string }>();
  const rows = await db
    .select({ sid: schema.payments.submissionId, status: schema.payments.status, amountCents: schema.payments.amountCents, currency: schema.payments.currency })
    .from(schema.payments)
    .where(inArray(schema.payments.submissionId, submissionIds));
  return new Map(rows.map((r) => [r.sid, { status: r.status as PaymentStatus, amountCents: r.amountCents, currency: r.currency }]));
}
