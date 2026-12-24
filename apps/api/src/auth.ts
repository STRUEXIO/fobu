import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Config } from "./config";
import { type Db, schema } from "./db/client";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, keylen: number, opts: object) => Promise<Buffer>;
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** scrypt-Hash im Format `scrypt$N$r$p$salt$hash` (Base64url). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password.normalize("NFKC"), salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, n, r, p, salt, hash] = stored.split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = await scrypt(password.normalize("NFKC"), Buffer.from(salt, "base64url"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export const SESSION_COOKIE = "fobu_session";
const SESSION_DAYS = 14;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function secureCookie(c: Context, cfg: Config): boolean {
  if (cfg.COOKIE_SECURE !== "auto") return cfg.COOKIE_SECURE === "true";
  const proto = c.req.header("x-forwarded-proto") ?? new URL(c.req.url).protocol.replace(":", "");
  return proto === "https";
}

export async function createSession(c: Context, db: Db, cfg: Config, userId: string, sso?: { providerId: string; idToken: string | null }) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db.insert(schema.sessions).values({ id: sha256(token), userId, expiresAt, ...(sso ? { ssoProviderId: sso.providerId, ssoIdToken: sso.idToken } : {}) });
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    secure: secureCookie(c, cfg),
    path: "/",
    expires: expiresAt,
  });
}

/** Sitzung beenden; liefert bei SSO-Sitzungen Anbieter und ID-Token (für die Abmeldung beim Anbieter). */
export async function destroySession(c: Context, db: Db): Promise<{ ssoProviderId: string | null; ssoIdToken: string | null } | null> {
  const token = getCookie(c, SESSION_COOKIE);
  let row: { ssoProviderId: string | null; ssoIdToken: string | null } | null = null;
  if (token) [row = null] = await db.delete(schema.sessions).where(eq(schema.sessions.id, sha256(token))).returning({ ssoProviderId: schema.sessions.ssoProviderId, ssoIdToken: schema.sessions.ssoIdToken });
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return row;
}

/** Konten ohne Passwort (nur Anmeldung über einen Identitätsanbieter). Kann nie zu einem Passwort passen. */
export const NO_PASSWORD = "sso-only";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  workspaceId: string;
  /** admin | member */
  role: string;
  /** Nur bei API-Schlüsseln: Obergrenze der Rechte. */
  cap?: "view" | "responses" | "edit" | "manage";
}

export async function currentUser(c: Context, db: Db): Promise<SessionUser | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const rows = await db
    .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name, workspaceId: schema.memberships.workspaceId, role: schema.memberships.role })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id))
    .where(and(eq(schema.sessions.id, sha256(token)), gt(schema.sessions.expiresAt, new Date()), isNull(schema.users.disabledAt)))
    .limit(1);
  return rows[0] ?? null;
}
