import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { type Db, schema } from "./db/client";

/*
 * Passwortgeschützte Formulare: Nach richtiger Eingabe gibt es ein kurzlebiges, signiertes Zugangs-Token
 * (kein Cookie – funktioniert auch eingebettet in fremden Seiten). Es gilt nur für dieses Formular.
 */
const TTL_S = 12 * 3600;

const sign = (secret: string, formId: string, exp: number) => createHmac("sha256", secret).update(`access:${formId}:${exp}`).digest("base64url");

export function issueAccessToken(secret: string, formId: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + TTL_S;
  return `${exp}.${sign(secret, formId, exp)}`;
}

export function verifyAccessToken(secret: string, formId: string, token: string | undefined | null, now = Date.now()): boolean {
  if (!token) return false;
  const [expS, mac] = token.split(".");
  const exp = Number(expS);
  if (!mac || !Number.isFinite(exp) || exp * 1000 < now) return false;
  const want = Buffer.from(sign(secret, formId, exp));
  const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}

/* ---------- Spam-Schutz ---------- */

/** Unter dieser Zeit (ab Laden des Formulars) schafft das kein Mensch. */
export const MIN_FILL_MS = 2500;

export interface SpamSignals {
  honeypot?: unknown;
  startedAt?: unknown;
}

/** Liefert einen Grund, wenn die Einreichung nach Bot aussieht – sonst null. */
export function spamReason(s: SpamSignals, now = Date.now()): string | null {
  if (typeof s.honeypot === "string" && s.honeypot.trim() !== "") return "honeypot";
  if (typeof s.startedAt === "number" && now - s.startedAt < MIN_FILL_MS && now - s.startedAt > -60_000) return "too_fast";
  return null;
}

/** Ausfüllzeit, plausibel begrenzt (0 … 24 h); ohne Startzeit unbekannt. */
export function durationFrom(startedAt: unknown, now = Date.now()): number | undefined {
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return undefined;
  const d = now - startedAt;
  return d >= 0 && d <= 864e5 ? Math.round(d) : undefined;
}

/* ---------- Trichter: Aufrufe & Starts je Tag ---------- */

const berlinDay = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());

export async function countDaily(db: Db, formId: string, what: "views" | "starts") {
  const day = berlinDay();
  const col = what === "views" ? sql`views` : sql`starts`;
  await db.execute(
    sql`insert into ${schema.formDaily} (form_id, day, ${col}) values (${formId}, ${day}, 1)
        on conflict (form_id, day) do update set ${col} = ${schema.formDaily}.${col} + 1`,
  );
}
