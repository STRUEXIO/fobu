import { uiText } from "../uiLanguage";
import { createHash, randomBytes } from "node:crypto";
import type { Config } from "../config";
import { type Adapter, type AdapterContext, AdapterError, readJson } from "./types";

/*
 * Excel 365 über Microsoft Graph mit delegierter Anmeldung (OAuth 2.0 Autorisierungscode + PKCE).
 * Die Workbook-APIs für Tabellen (Spalten lesen, Zeilen hinzufügen/ändern) unterstützen nur delegierte
 * Berechtigungen – ein App-Token (client_credentials) reicht nicht. Jemand aus dem Team meldet sich
 * einmal an; gespeichert wird nur das Refresh-Token (verschlüsselt). Microsoft erneuert es bei
 * jeder Nutzung – das neue wird zurückgeschrieben. Abmelden = Token löschen.
 */

export const MS_SCOPES = "offline_access User.Read Files.ReadWrite.All";
const GRAPH = "https://graph.microsoft.com/v1.0";

export interface MsCredentials {
  refreshToken: string;
  /** Angemeldetes Konto (Anzeige im Editor). */
  account: string;
}

export const msConfigured = (env: Config) => !!(env.MS_CLIENT_ID && env.MS_CLIENT_SECRET);
const authority = (env: Config) => `https://login.microsoftonline.com/${encodeURIComponent(env.MS_TENANT_ID?.trim() || "organizations")}/oauth2/v2.0`;
export const msRedirectUri = (env: Config) => `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/api/v1/integrations/microsoft/callback`;

export function parseCredentials(secret: string | null): MsCredentials | null {
  if (!secret) return null;
  try {
    const c = JSON.parse(secret) as MsCredentials;
    return typeof c.refreshToken === "string" && c.refreshToken ? c : null;
  } catch {
    return null;
  }
}

/** PKCE: Prüfwert und Herausforderung (S256). */
export function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export function msAuthorizeUrl(env: Config, state: string, challenge: string) {
  const q = new URLSearchParams({
    client_id: env.MS_CLIENT_ID!,
    response_type: "code",
    redirect_uri: msRedirectUri(env),
    response_mode: "query",
    scope: MS_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${authority(env)}/authorize?${q}`;
}

async function tokenRequest(env: Config, f: typeof fetch, params: Record<string, string>) {
  if (!msConfigured(env)) throw new AdapterError(uiText("Microsoft-Anbindung ist nicht eingerichtet (MS_CLIENT_ID, MS_CLIENT_SECRET)."));
  const res = await f(`${authority(env)}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.MS_CLIENT_ID!, client_secret: env.MS_CLIENT_SECRET!, scope: MS_SCOPES, ...params }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 400 || res.status === 401) {
    const b = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string };
    if (b.error === "invalid_grant" || b.error === "interaction_required") throw new AdapterError(uiText("Die Microsoft-Anmeldung ist abgelaufen oder wurde widerrufen – bitte im Editor neu verbinden."), 401);
    throw new AdapterError(uiText("Microsoft-Anmeldung: {0}", b.error_description?.split("\r\n")[0] ?? b.error ?? res.status), res.status);
  }
  return (await readJson(res, "Microsoft-Anmeldung")) as { access_token: string; refresh_token?: string; expires_in: number };
}

/** Rückkehr von der Microsoft-Anmeldung: Code einlösen, Konto ermitteln. */
export async function msExchangeCode(env: Config, f: typeof fetch, code: string, verifier: string): Promise<MsCredentials> {
  const t = await tokenRequest(env, f, { grant_type: "authorization_code", code, redirect_uri: msRedirectUri(env), code_verifier: verifier });
  if (!t.refresh_token) throw new AdapterError(uiText("Microsoft hat kein Refresh-Token geliefert (Berechtigung offline_access fehlt)."));
  const me = (await readJson(await f(`${GRAPH}/me?$select=displayName,mail,userPrincipalName`, { headers: { authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(15_000) }), "Microsoft-Konto")) as {
    displayName?: string;
    mail?: string;
    userPrincipalName?: string;
  };
  tokenCache.set(key(t.refresh_token), { token: t.access_token, until: Date.now() + t.expires_in * 1000 });
  return { refreshToken: t.refresh_token, account: me.mail || me.userPrincipalName || me.displayName || "Microsoft-Konto" };
}

const tokenCache = new Map<string, { token: string; until: number }>();
const key = (refresh: string) => createHash("sha256").update(refresh).digest("hex");

async function accessToken(ctx: AdapterContext): Promise<string> {
  const creds = parseCredentials(ctx.secret);
  if (!creds) throw new AdapterError(uiText("Noch nicht mit Microsoft verbunden – im Editor „Mit Microsoft anmelden“."));
  const hit = tokenCache.get(key(creds.refreshToken));
  if (hit && hit.until > Date.now() + 60_000) return hit.token;
  const t = await tokenRequest(ctx.env, ctx.fetch, { grant_type: "refresh_token", refresh_token: creds.refreshToken });
  const refresh = t.refresh_token ?? creds.refreshToken;
  tokenCache.set(key(refresh), { token: t.access_token, until: Date.now() + t.expires_in * 1000 });
  // Microsoft erneuert das Refresh-Token – das neue sichern, sonst läuft die Verbindung irgendwann ab.
  if (refresh !== creds.refreshToken) await ctx.saveSecret?.(JSON.stringify({ ...creds, refreshToken: refresh }));
  return t.access_token;
}

/** Berechtigungen aus dem Zugriffstoken (JWT, Feld `scp`) – ohne Signaturprüfung, nur zur Diagnose. */
function scopesOf(token: string): string[] {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { scp?: string };
    return (payload.scp ?? "").split(" ").filter(Boolean);
  } catch {
    return [];
  }
}

function tableUrl(ctx: AdapterContext) {
  const { driveId, itemId, table } = ctx.config;
  if (!driveId?.trim() || !itemId?.trim() || !table?.trim()) throw new AdapterError(uiText("Datei und Tabelle angeben (Link zur Datei einfügen und Tabelle wählen)."));
  return `${GRAPH}/drives/${encodeURIComponent(driveId.trim())}/items/${encodeURIComponent(itemId.trim())}/workbook/tables/${encodeURIComponent(table.trim())}`;
}

const get = async (ctx: AdapterContext, token: string, url: string, what: string) =>
  readJson(await ctx.fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }), what);

async function columns(ctx: AdapterContext, token: string) {
  const body = (await get(ctx, token, `${tableUrl(ctx)}/columns?$select=name`, "Tabelle öffnen")) as { value: Array<{ name: string }> };
  return body.value.map((c) => c.name);
}

/** Link zur Excel-Datei (OneDrive/SharePoint) → Laufwerk, Datei und vorhandene Tabellen. */
export async function msResolveFile(ctx: AdapterContext, link: string) {
  const token = await accessToken(ctx);
  const shareId = `u!${Buffer.from(link.trim()).toString("base64url")}`;
  const item = (await get(ctx, token, `${GRAPH}/shares/${shareId}/driveItem?$select=id,name,parentReference`, "Datei öffnen")) as { id: string; name: string; parentReference: { driveId: string } };
  const tables = (await get(ctx, token, `${GRAPH}/drives/${encodeURIComponent(item.parentReference.driveId)}/items/${encodeURIComponent(item.id)}/workbook/tables?$select=name`, "Tabellen lesen")) as { value: Array<{ name: string }> };
  return { driveId: item.parentReference.driveId, itemId: item.id, name: item.name, tables: tables.value.map((t) => t.name) };
}

// Führendes = + - @ würde Excel als Formel lesen.
const safe = (v: string) => (/^[=+\-@]/.test(v) ? `'${v}` : v);

export const excel: Adapter = {
  type: "excel",
  label: "Excel 365",
  needsSecret: false,
  table: true,
  available(env) {
    return msConfigured(env)
      ? { ok: true, hint: uiText("Mit dem Microsoft-Konto anmelden, das die Datei bearbeiten darf. Die Excel-Datei braucht eine formatierte Tabelle (Einfügen › Tabelle) mit Spaltenüberschriften, darunter „Antwort-ID“.") }
      : { ok: false, hint: uiText("Der Betreiber muss eine Microsoft-App-Registrierung hinterlegen (MS_CLIENT_ID, MS_CLIENT_SECRET, optional MS_TENANT_ID).") };
  },
  async check(ctx) {
    const token = await accessToken(ctx);
    const account = parseCredentials(ctx.secret)?.account;
    const scopes = scopesOf(token);
    // Die Prüfung schreibt nichts, stellt aber sicher, dass das Token schreiben darf.
    if (scopes.length && !scopes.some((s) => /^Files\.ReadWrite/.test(s))) throw new AdapterError(uiText("Dem Konto {0} fehlt die Berechtigung Files.ReadWrite – bitte neu verbinden und zustimmen.", account ?? ""));
    const names = await columns(ctx, token);
    const missing = ctx.config.mapping.map((m) => m.target).filter((t) => !names.includes(t));
    return {
      ok: true,
      statusCode: 200,
      error: null,
      note: `${account ? `Angemeldet als ${account} · ` : ""}${missing.length ? `In der Tabelle fehlen Spalten: ${missing.join(", ")}` : `Tabelle erreichbar (${names.length} Spalten), Schreibrecht vorhanden`}`,
    };
  },
  async deliver(ctx, row, rowKey) {
    const token = await accessToken(ctx);
    const names = await columns(ctx, token);
    // Excel-Tabellen haben feste Spalten: zuordnen, was passt; Fehlendes melden.
    const missing = Object.keys(row).filter((k) => !names.includes(k));
    const values = [names.map((n) => safe(row[n] ?? ""))];
    const note = missing.length ? `Nicht übertragen (Spalte fehlt): ${missing.join(", ")}` : null;
    const json = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    if (rowKey) {
      if (!names.includes(rowKey.column)) throw new AdapterError(uiText("Die Excel-Tabelle braucht eine Spalte „{0}“ – daran erkennt Fobu bereits übertragene Antworten (keine doppelten Zeilen).", rowKey.column));
      // Spalte mit Antwort-IDs: erster Wert ist die Überschrift.
      const col = (await get(ctx, token, `${tableUrl(ctx)}/columns/${encodeURIComponent(rowKey.column)}?$select=values`, "Antwort-IDs lesen")) as { values: unknown[][] };
      const at = col.values.findIndex((r, i) => i > 0 && String(r[0]) === rowKey.id);
      if (at > 0) {
        const res = await ctx.fetch(`${tableUrl(ctx)}/rows/${at - 1}`, { method: "PATCH", headers: json, body: JSON.stringify({ values }), signal: AbortSignal.timeout(15_000) });
        await readJson(res, "Zeile aktualisieren");
        return { ok: true, statusCode: res.status, error: null, note: note ?? "Vorhandene Zeile aktualisiert", targetRef: `Zeile ${at}` };
      }
    }
    const res = await ctx.fetch(`${tableUrl(ctx)}/rows/add`, { method: "POST", headers: json, body: JSON.stringify({ values }), signal: AbortSignal.timeout(15_000) });
    const body = (await readJson(res, "Zeile hinzufügen")) as { index?: number };
    return { ok: true, statusCode: res.status, error: null, note, targetRef: typeof body?.index === "number" ? `Zeile ${body.index + 1}` : null };
  },
};
