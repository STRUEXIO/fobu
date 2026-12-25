import { uiText } from "../uiLanguage";
import { createHash, createSign } from "node:crypto";
import type { Config } from "../config";
import { parseCredentials, type MsCredentials as OAuthCredentials } from "./excel";
import { type Adapter, type AdapterContext, AdapterError, readJson } from "./types";

/*
 * Google Sheets: bevorzugt mit Anmeldung des Teams („Mit Google anmelden“, OAuth 2.0 + PKCE) – dann schreibt
 * Fobu mit den Rechten dieses Kontos, ohne Freigabe für ein Dienstkonto. Gespeichert wird nur das
 * Refresh-Token (verschlüsselt). Ohne Anmeldung bleibt das Dienstkonto des Betreibers als Weg.
 */

export const GOOGLE_SCOPES = "openid email https://www.googleapis.com/auth/spreadsheets";
export const googleConfigured = (env: Config) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
export const googleRedirectUri = (env: Config) => `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/api/v1/integrations/google/callback`;

export function googleAuthorizeUrl(env: Config, state: string, challenge: string) {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    response_type: "code",
    redirect_uri: googleRedirectUri(env),
    scope: GOOGLE_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    // Refresh-Token nur mit Offline-Zugriff und Zustimmung; Kontoauswahl immer anbieten.
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function googleToken(env: Config, f: typeof fetch, params: Record<string, string>) {
  if (!googleConfigured(env)) throw new AdapterError(uiText("Google-Anmeldung ist nicht eingerichtet (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET)."));
  const res = await f("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 400 || res.status === 401) {
    const b = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string };
    if (b.error === "invalid_grant") throw new AdapterError(uiText("Die Google-Anmeldung ist abgelaufen oder wurde widerrufen – bitte im Editor neu verbinden."), 401);
    throw new AdapterError(uiText("Google-Anmeldung: {0}", b.error_description ?? b.error ?? res.status), res.status);
  }
  return (await readJson(res, "Google-Anmeldung")) as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
}

/** Rückkehr von der Google-Anmeldung: Code einlösen, Konto ermitteln. */
export async function googleExchangeCode(env: Config, f: typeof fetch, code: string, verifier: string): Promise<OAuthCredentials> {
  const t = await googleToken(env, f, { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: googleRedirectUri(env) });
  if (!t.refresh_token) throw new AdapterError(uiText("Google hat kein Refresh-Token geliefert – bitte erneut anmelden und dem Zugriff zustimmen."));
  if (t.scope && !t.scope.split(" ").includes("https://www.googleapis.com/auth/spreadsheets")) throw new AdapterError(uiText("Ohne Zugriff auf Google Tabellen kann Fobu nichts übertragen – bitte erneut anmelden und den Haken setzen."));
  const me = (await readJson(await f("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(15_000) }), "Google-Konto")) as { email?: string };
  oauthCache.set(hash(t.refresh_token), { token: t.access_token, until: Date.now() + t.expires_in * 1000 });
  return { refreshToken: t.refresh_token, account: me.email ?? "Google-Konto" };
}

const oauthCache = new Map<string, { token: string; until: number }>();
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Dienstkonto aus der Umgebung (JSON roh oder Base64). */
export function serviceAccount(env: Config): ServiceAccount | null {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
    const sa = JSON.parse(json) as ServiceAccount;
    return sa.client_email && sa.private_key ? sa : null;
  } catch {
    return null;
  }
}

const tokenCache = new Map<string, { token: string; until: number }>();

async function accessToken(ctx: AdapterContext): Promise<string> {
  // Angemeldetes Konto der Verbindung hat Vorrang vor dem Dienstkonto.
  const creds = parseCredentials(ctx.secret);
  if (creds) {
    const hit = oauthCache.get(hash(creds.refreshToken));
    if (hit && hit.until > Date.now() + 60_000) return hit.token;
    const t = await googleToken(ctx.env, ctx.fetch, { grant_type: "refresh_token", refresh_token: creds.refreshToken });
    oauthCache.set(hash(creds.refreshToken), { token: t.access_token, until: Date.now() + t.expires_in * 1000 });
    return t.access_token;
  }
  const sa = serviceAccount(ctx.env);
  if (!sa) throw new AdapterError(googleConfigured(ctx.env) ? uiText("Noch nicht mit Google verbunden – im Editor „Mit Google anmelden“.") : uiText("Google-Dienstkonto ist nicht eingerichtet (GOOGLE_SERVICE_ACCOUNT_JSON)."));
  const hit = tokenCache.get(sa.client_email);
  if (hit && hit.until > Date.now() + 60_000) return hit.token;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: sa.token_uri ?? "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const signature = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const res = await ctx.fetch(sa.token_uri ?? "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await readJson(res, "Google-Anmeldung")) as { access_token: string; expires_in: number };
  tokenCache.set(sa.client_email, { token: body.access_token, until: Date.now() + body.expires_in * 1000 });
  return body.access_token;
}

/** Tabellenblatt-Namen für A1-Notation quoten. */
const sheetRef = (name: string) => `'${name.replace(/'/g, "''")}'`;

/** Tabellen-ID aus einem Link (…/spreadsheets/d/<id>/…) oder die ID selbst. */
export function spreadsheetIdOf(input: string): string | null {
  const s = input.trim();
  const m = /\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/.exec(s);
  if (m) return m[1]!;
  return /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : null;
}

/** Link zur Google-Tabelle → ID, Titel und Tabellenblätter (geführte Einrichtung). */
export async function googleResolve(ctx: AdapterContext, link: string) {
  const id = spreadsheetIdOf(link);
  if (!id) throw new AdapterError(uiText("Das sieht nicht nach einem Link zu einer Google-Tabelle aus (…/spreadsheets/d/…)."));
  const token = await accessToken(ctx);
  const res = await ctx.fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}?fields=properties.title,sheets.properties.title`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  if (res.status === 403 || res.status === 404) throw new AdapterError(uiText("Die Tabelle ist mit diesem Google-Konto nicht erreichbar – Link und Freigabe prüfen."), res.status);
  const body = (await readJson(res, "Tabelle öffnen")) as { properties: { title: string }; sheets: Array<{ properties: { title: string } }> };
  return { spreadsheetId: id, name: body.properties.title, sheets: body.sheets.map((x) => x.properties.title) };
}

function target(ctx: AdapterContext) {
  const raw = ctx.config.spreadsheetId?.trim();
  const id = raw ? (spreadsheetIdOf(raw) ?? raw) : "";
  if (!id) throw new AdapterError(uiText("Keine Tabelle angegeben."));
  return { base: `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`, sheet: ctx.config.sheet?.trim() || "Antworten" };
}

/** 0 → A, 25 → Z, 26 → AA */
export function columnLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export const googleSheets: Adapter = {
  type: "google_sheets",
  label: "Google Sheets",
  table: true,
  needsSecret: false,
  available(env) {
    if (googleConfigured(env)) return { ok: true, hint: uiText("Mit dem Google-Konto anmelden, das die Tabelle bearbeiten darf, dann den Link zur Tabelle einfügen.") };
    const sa = serviceAccount(env);
    return sa ? { ok: true, hint: uiText("Tabelle für {0} als Bearbeiter freigeben.", sa.client_email) } : { ok: false, hint: uiText("Der Betreiber muss die Google-Anmeldung (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) oder ein Dienstkonto (GOOGLE_SERVICE_ACCOUNT_JSON) einrichten.") };
  },
  async check(ctx) {
    const token = await accessToken(ctx);
    const account = parseCredentials(ctx.secret)?.account;
    const { base, sheet } = target(ctx);
    const res = await ctx.fetch(`${base}?fields=properties.title,sheets.properties.title`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
    const body = (await readJson(res, "Tabelle öffnen")) as { properties: { title: string }; sheets: Array<{ properties: { title: string } }> };
    const has = body.sheets.some((s) => s.properties.title === sheet);
    const who = account ? `Angemeldet als ${account} · ` : "";
    return { ok: true, statusCode: res.status, error: null, note: has ? `${who}„${body.properties.title}“ › ${sheet} erreichbar` : `${who}„${body.properties.title}“ erreichbar – Blatt „${sheet}“ fehlt, bitte anlegen` };
  },
  async deliver(ctx, row, key) {
    const token = await accessToken(ctx);
    const { base, sheet } = target(ctx);
    const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const get = async (range: string, what: string) =>
      (await readJson(await ctx.fetch(`${base}/values/${encodeURIComponent(`${sheetRef(sheet)}!${range}`)}`, { headers: auth, signal: AbortSignal.timeout(15_000) }), what)) as { values?: string[][] };
    // Kopfzeile lesen; fehlende Spalten hinten anfügen (vorhandene bleiben unangetastet).
    const head = await get("1:1", "Kopfzeile lesen");
    const headers = [...(head.values?.[0] ?? [])];
    const added = Object.keys(row).filter((k) => !headers.includes(k));
    if (added.length) {
      headers.push(...added);
      await readJson(
        await ctx.fetch(`${base}/values/${encodeURIComponent(`${sheetRef(sheet)}!A1`)}?valueInputOption=RAW`, { method: "PUT", headers: auth, body: JSON.stringify({ values: [headers] }), signal: AbortSignal.timeout(15_000) }),
        "Kopfzeile schreiben",
      );
    }
    // RAW: Texte werden nie als Formel ausgewertet.
    const values = [headers.map((h) => row[h] ?? "")];
    const note = added.length && head.values?.length ? `Neue Spalten: ${added.join(", ")}` : null;
    // Schon da (frühere Zustellung, deren Bestätigung verloren ging, oder Korrektur)? Dann diese Zeile überschreiben.
    const col = key ? headers.indexOf(key.column) : -1;
    if (key && col >= 0) {
      const letter = columnLetter(col);
      const ids = await get(`${letter}:${letter}`, "Antwort-IDs lesen");
      const at = (ids.values ?? []).findIndex((r, i) => i > 0 && r[0] === key.id);
      if (at > 0) {
        const range = `A${at + 1}:${columnLetter(headers.length - 1)}${at + 1}`;
        const res = await ctx.fetch(`${base}/values/${encodeURIComponent(`${sheetRef(sheet)}!${range}`)}?valueInputOption=RAW`, { method: "PUT", headers: auth, body: JSON.stringify({ values }), signal: AbortSignal.timeout(15_000) });
        await readJson(res, "Zeile aktualisieren");
        return { ok: true, statusCode: res.status, error: null, note: note ?? "Vorhandene Zeile aktualisiert", targetRef: `${sheet}!A${at + 1}` };
      }
    }
    const res = await ctx.fetch(`${base}/values/${encodeURIComponent(`${sheetRef(sheet)}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ values }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await readJson(res, "Zeile anfügen")) as { updates?: { updatedRange?: string } };
    return { ok: true, statusCode: res.status, error: null, note, targetRef: body?.updates?.updatedRange ?? null };
  },
};
