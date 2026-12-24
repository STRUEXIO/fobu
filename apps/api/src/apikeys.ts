import { createHash, randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { SessionUser } from "./auth";
import { type Db, schema } from "./db/client";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function newApiKey() {
  const key = `fobu_${randomBytes(24).toString("base64url")}`;
  return { key, prefix: key.slice(0, 10), hash: sha256(key) };
}

/**
 * Bearer-Schlüssel → Benutzerkontext. Schlüssel handeln höchstens mit Bearbeiten-Rechten
 * (nie als Inhaber*in: kein Team-, Passwort- oder Schlüsselmanagement).
 */
export async function userFromApiKey(db: Db, header: string | undefined): Promise<(SessionUser & { viaApiKey: true }) | null> {
  const m = /^Bearer\s+(fobu_[A-Za-z0-9_-]{20,64})$/.exec(header ?? "");
  if (!m) return null;
  const [row] = await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.keyHash, sha256(m[1]!))).limit(1);
  if (!row) return null;
  // Schlüssel handeln im Namen der Person, die sie erstellt hat – mit deren Rechten, gedeckelt auf die Schlüsselstufe.
  if (!row.createdBy) return null;
  const [owner] = await db
    .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name, role: schema.memberships.role, disabledAt: schema.users.disabledAt })
    .from(schema.users)
    .innerJoin(schema.memberships, and(eq(schema.memberships.userId, schema.users.id), eq(schema.memberships.workspaceId, row.workspaceId)))
    .where(eq(schema.users.id, row.createdBy))
    .limit(1);
  if (!owner || owner.disabledAt) return null;
  // „Zuletzt benutzt“ höchstens minütlich schreiben.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await db.update(schema.apiKeys).set({ lastUsedAt: sql`now()` }).where(eq(schema.apiKeys.id, row.id));
  }
  return { id: owner.id, email: owner.email, name: `${owner.name || owner.email} (API-Schlüssel „${row.name}“)`, workspaceId: row.workspaceId, role: owner.role, cap: row.scope === "write" ? "edit" : "responses", viaApiKey: true };
}

/** Pfade, die mit API-Schlüsseln grundsätzlich nicht erreichbar sind. */
export const KEY_FORBIDDEN = [/^\/api\/v1\/admin/, /^\/api\/v1\/privacy/, /^\/api\/v1\/system/, /^\/api\/v1\/api-keys/, /^\/api\/v1\/members/, /^\/api\/v1\/me\/password/, /^\/api\/v1\/ai\//, /\/ai\/summarize$/];
