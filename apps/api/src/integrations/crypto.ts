import { uiText } from "../uiLanguage";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/*
 * Zugangsdaten von Verbindungen (API-Schlüssel) verschlüsselt speichern: AES-256-GCM,
 * Schlüssel aus SESSION_SECRET abgeleitet. Format: v1.<iv>.<tag>.<daten> (base64url).
 */
const key = (secret: string) => createHash("sha256").update(`fobu-integrations:${secret}`).digest();

export function seal(secret: string, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(secret), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function open(secret: string, sealed: string): string {
  const [v, iv, tag, data] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error(uiText("Unbekanntes Format"));
  const d = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

/** Nur die letzten Zeichen zeigen – zur Wiedererkennung im Editor. */
export const mask = (s: string) => (s.length <= 4 ? "••••" : `••••${s.slice(-4)}`);
