import { createHmac, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { FormDefinition, WebhookPayload } from "@fobu/schema";
import { formatAnswer, indexForm } from "@fobu/engine";
import type { SubmissionView } from "./emails";

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString("base64url")}`;

export function buildPayload(event: WebhookPayload["event"], form: { id: string; slug: string; title: string }, versionId: string, def: FormDefinition, sub: SubmissionView & { endingId: string | null }): WebhookPayload {
  const idx = indexForm(def);
  const answers: Record<string, unknown> = {};
  const display: Record<string, string> = {};
  const labels: Record<string, string> = {};
  for (const f of idx.fields) {
    labels[f.key] = f.label;
    if (sub.answers[f.id] === undefined) continue;
    // Gruppen: Einträge mit Unterfeld-Keys statt interner IDs – so wie Empfänger die Felder kennen.
    answers[f.key] =
      f.type === "group" && Array.isArray(sub.answers[f.id])
        ? (sub.answers[f.id] as Array<Record<string, unknown>>).map((e) => Object.fromEntries(f.fields.filter((s) => e[s.id] !== undefined).map((s) => [s.key, e[s.id]])))
        : sub.answers[f.id];
    display[f.key] = formatAnswer(f, sub.answers[f.id], sub.other[f.id]);
    if (sub.other[f.id]) answers[`${f.key}_sonstiges`] = sub.other[f.id];
  }
  return {
    event,
    form: { id: form.id, slug: form.slug, title: form.title, versionId },
    submission: { id: sub.id, createdAt: sub.createdAt.toISOString(), endingId: sub.endingId, status: sub.status, answers, display, labels, hidden: sub.hidden, variables: sub.variables },
  };
}

/**
 * Signatur wie bei Stripe: `X-Fobu-Signature: t=<unix>,v1=<hex>` mit HMAC-SHA256 über `<t>.<body>`.
 * Empfänger prüfen Signatur und Alter (Replay-Schutz).
 */
export function sign(secret: string, body: string, t = Math.floor(Date.now() / 1000)): string {
  const v1 = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return `t=${t},v1=${v1}`;
}

/* ---------- SSRF-Schutz ---------- */

function isPrivateV4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number) as [number, number];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

function isPrivateV6(ip: string): boolean {
  const x = ip.toLowerCase();
  if (x === "::1" || x === "::") return true;
  if (x.startsWith("::ffff:")) return isPrivateV4(x.slice(7));
  return /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith("ff");
}

export const isPrivateAddress = (ip: string) => (isIP(ip) === 4 ? isPrivateV4(ip) : isIP(ip) === 6 ? isPrivateV6(ip) : true);

export interface WebhookPolicy {
  allowPrivate: boolean;
  /** Exakte Hosts oder „.suffix“. */
  allowedHosts: string[];
  /** Für Tests ersetzbar. */
  resolve?: (host: string) => Promise<string[]>;
}

export function parseAllowedHosts(s: string): string[] {
  return s.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
}

export async function checkTarget(url: string, policy: WebhookPolicy): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "Ungültige Adresse";
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "Nur http(s) erlaubt";
  if (u.username || u.password) return "Zugangsdaten in der URL sind nicht erlaubt – nutze die Signatur.";
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (policy.allowedHosts.some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h))) return null;
  if (policy.allowPrivate) return null;
  const resolve = policy.resolve ?? (async (h: string) => (await lookup(h, { all: true })).map((r) => r.address));
  let ips: string[];
  try {
    ips = isIP(host) ? [host] : await resolve(host);
  } catch {
    return `Host „${host}“ nicht auflösbar`;
  }
  if (!ips.length || ips.some(isPrivateAddress)) {
    return `„${host}“ liegt in einem privaten Netz. Freigabe über WEBHOOK_ALLOWED_HOSTS oder WEBHOOK_ALLOW_PRIVATE.`;
  }
  return null;
}

export interface DeliveryResult {
  ok: boolean;
  statusCode: number | null;
  error: string | null;
  durationMs: number;
}

export async function deliver(url: string, secret: string, payload: WebhookPayload, policy: WebhookPolicy, timeoutMs = 10_000, deliveryId?: string): Promise<DeliveryResult> {
  const started = Date.now();
  const blocked = await checkTarget(url, policy);
  if (blocked) return { ok: false, statusCode: null, error: blocked, durationMs: 0 };
  const body = JSON.stringify(payload);
  try {
    const res = await fetch(url, {
      method: "POST",
      // Weiterleitungen nicht folgen – sie könnten ins interne Netz zeigen.
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "content-type": "application/json",
        "user-agent": "Fobu-Webhook/1",
        "x-fobu-event": payload.event,
        // Gleich bei jeder Wiederholung derselben Zustellung – zum Erkennen von Doppelten (Idempotenz beim Empfänger).
        "x-fobu-delivery": deliveryId ?? payload.submission.id,
        "x-fobu-signature": sign(secret, body),
      },
      body,
    });
    await res.arrayBuffer().catch(() => undefined);
    const ok = res.status >= 200 && res.status < 300;
    return { ok, statusCode: res.status, error: ok ? null : `HTTP ${res.status}`, durationMs: Date.now() - started };
  } catch (e) {
    const msg = e instanceof Error && e.name === "TimeoutError" ? `Keine Antwort nach ${timeoutMs / 1000} s` : e instanceof Error ? e.message : String(e);
    return { ok: false, statusCode: null, error: msg, durationMs: Date.now() - started };
  }
}
