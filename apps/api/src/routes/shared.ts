import { uiText } from "../uiLanguage";
import type { Context } from "hono";
import type { AccessContext, Level } from "../permissions";
import type { SessionUser } from "../auth";
import type { Config } from "../config";
import type { Db, schema } from "../db/client";
import type { Storage } from "../storage";
import type { Mailer } from "../mail";
import type { AiClient } from "../ai/client";
import type { rateLimit } from "../ratelimit";
import { HttpError } from "../services";

/*
 * Gemeinsame Bausteine der API-Routen. `app.ts` baut die App zusammen; größere, in sich
 * geschlossene Bereiche liegen als `registerXRoutes(admin, ctx)` in eigenen Dateien.
 */

export type Env = { Variables: { user: SessionUser; acl?: Promise<AccessContext> } };

export type AuditTarget = { type?: string; id?: string; label?: string | null };

/** Was die ausgelagerten Routen aus `createApp` brauchen. */
export interface RouteCtx {
  db: Db;
  storage: Storage;
  config: Config;
  mailer: Mailer | undefined;
  ai: AiClient;
  sha256: (s: string) => string;
  ipKey: (c: Parameters<Parameters<typeof rateLimit>[0]["key"]>[0]) => string;
  audit: (c: Context<Env>, action: string, target?: AuditTarget, details?: unknown) => Promise<void>;
  formFor: (c: Context<Env>, need: Level, id?: string) => Promise<typeof schema.forms.$inferSelect>;
}

export const pick = <T extends object, K extends keyof T>(o: T, keys: K[]) => Object.fromEntries(keys.map((k) => [k, o[k]])) as Pick<T, K>;

/** Formularzeile für den Editor – ohne Passwort-Hash. */
export function publicFormRow<T extends object>(form: T) {
  const { accessPasswordHash, ...rest } = form as T & { accessPasswordHash?: string | null };
  return { ...rest, passwordProtected: !!accessPasswordHash };
}

export const json = async (c: { req: { json: () => Promise<unknown> } }) => {
  try {
    return await c.req.json();
  } catch {
    throw new HttpError(400, uiText("Ungültiges JSON"));
  }
};
