import { uiText } from "./uiLanguage";
import { createHash, createPublicKey, type JsonWebKey, randomBytes, verify as cryptoVerify } from "node:crypto";

/*
 * OpenID Connect (Autorisierungscode + PKCE) – ohne externe Bibliothek, für jeden standardkonformen
 * Anbieter (Keycloak, Entra ID, Google, Authentik …). Geprüft werden Signatur (JWKS), Aussteller,
 * Zielgruppe, Ablauf und Nonce des ID-Tokens.
 */

export interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  userinfo_endpoint?: string;
  end_session_endpoint?: string;
}

export class OidcError extends Error {}

const trimSlash = (s: string) => s.replace(/\/+$/, "");
const discoveryCache = new Map<string, { at: number; d: Discovery }>();
const jwksCache = new Map<string, { at: number; keys: Array<JsonWebKey & { kid?: string; alg?: string; use?: string }> }>();

async function getJson(f: typeof fetch, url: string, what: string): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    throw new OidcError(uiText("{0} nicht erreichbar ({1})", what, e instanceof Error ? e.message : String(e)));
  }
  if (!res.ok) throw new OidcError(`${what}: HTTP ${res.status}`);
  return res.json();
}

/** `…/.well-known/openid-configuration` des Ausstellers (10 Minuten zwischengespeichert). */
export async function discover(f: typeof fetch, issuer: string, fresh = false): Promise<Discovery> {
  const key = trimSlash(issuer);
  const hit = discoveryCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 10 * 60_000) return hit.d;
  const d = (await getJson(f, `${key}/.well-known/openid-configuration`, "Anbieter")) as Discovery;
  if (!d?.authorization_endpoint || !d.token_endpoint || !d.jwks_uri) throw new OidcError(uiText("Die Adresse liefert keine gültige OpenID-Connect-Konfiguration."));
  if (trimSlash(d.issuer ?? "") !== key) throw new OidcError(uiText("Aussteller passt nicht: erwartet {0}, gemeldet {1}", key, d.issuer));
  discoveryCache.set(key, { at: Date.now(), d });
  return d;
}

async function jwks(f: typeof fetch, uri: string, fresh = false) {
  const hit = jwksCache.get(uri);
  if (!fresh && hit && Date.now() - hit.at < 60 * 60_000) return hit.keys;
  const body = (await getJson(f, uri, "Schlüssel des Anbieters")) as { keys?: Array<JsonWebKey & { kid?: string }> };
  const keys = body.keys ?? [];
  jwksCache.set(uri, { at: Date.now(), keys });
  return keys;
}

export const randomToken = () => randomBytes(32).toString("base64url");
export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

const ALGS: Record<string, { hash: string; ec?: boolean; pss?: boolean }> = {
  RS256: { hash: "sha256" },
  RS384: { hash: "sha384" },
  RS512: { hash: "sha512" },
  PS256: { hash: "sha256", pss: true },
  ES256: { hash: "sha256", ec: true },
  ES384: { hash: "sha384", ec: true },
};

export type Claims = Record<string, unknown> & { sub: string; iss: string; aud: string | string[]; exp: number; nonce?: string; email?: string; email_verified?: boolean; name?: string };

/** ID-Token prüfen und Claims liefern. */
export async function verifyIdToken(f: typeof fetch, token: string, opts: { discovery: Discovery; clientId: string; nonce: string; now?: number }): Promise<Claims> {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw new OidcError(uiText("ID-Token hat kein gültiges Format."));
  const header = JSON.parse(Buffer.from(h, "base64url").toString("utf8")) as { alg?: string; kid?: string };
  const alg = ALGS[header.alg ?? ""];
  if (!alg) throw new OidcError(uiText("Signaturverfahren {0} wird nicht unterstützt.", header.alg));
  const pick = (keys: Array<JsonWebKey & { kid?: string; use?: string }>) => keys.find((k) => (header.kid ? k.kid === header.kid : true) && (!k.use || k.use === "sig"));
  const check = (jwk: JsonWebKey) => {
    const key = createPublicKey({ key: jwk, format: "jwk" });
    return cryptoVerify(alg.hash, Buffer.from(`${h}.${p}`), alg.ec ? { key, dsaEncoding: "ieee-p1363" } : alg.pss ? { key, padding: 6, saltLength: 32 } : key, Buffer.from(s, "base64url"));
  };
  let jwk = pick(await jwks(f, opts.discovery.jwks_uri));
  let ok = !!jwk && check(jwk);
  // Schlüsselwechsel beim Anbieter: einmal frisch laden und erneut prüfen
  if (!ok) {
    jwk = pick(await jwks(f, opts.discovery.jwks_uri, true));
    if (!jwk) throw new OidcError(uiText("Kein passender Schlüssel des Anbieters gefunden."));
    ok = check(jwk);
  }
  if (!ok) throw new OidcError(uiText("Signatur des ID-Tokens ist ungültig."));
  const c = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as Claims;
  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (trimSlash(c.iss ?? "") !== trimSlash(opts.discovery.issuer)) throw new OidcError(uiText("ID-Token stammt von einem anderen Aussteller."));
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(opts.clientId)) throw new OidcError(uiText("ID-Token ist nicht für diese Anwendung ausgestellt."));
  if (aud.length > 1 && c.azp && c.azp !== opts.clientId) throw new OidcError(uiText("ID-Token: falscher berechtigter Empfänger (azp)."));
  if (typeof c.exp !== "number" || c.exp < now - 60) throw new OidcError(uiText("ID-Token ist abgelaufen."));
  if (typeof c.iat === "number" && c.iat > now + 300) throw new OidcError(uiText("ID-Token stammt aus der Zukunft – Uhrzeit prüfen."));
  if (c.nonce !== opts.nonce) throw new OidcError(uiText("ID-Token gehört nicht zu dieser Anmeldung (Nonce)."));
  if (typeof c.sub !== "string" || !c.sub) throw new OidcError(uiText("ID-Token ohne Benutzerkennung."));
  return c;
}

/** Code gegen Tokens tauschen (Client-Secret per POST; ohne Secret: öffentlicher Client mit PKCE). */
export async function exchangeCode(f: typeof fetch, d: Discovery, o: { clientId: string; clientSecret: string | null; code: string; verifier: string; redirectUri: string }) {
  const body = new URLSearchParams({ grant_type: "authorization_code", code: o.code, redirect_uri: o.redirectUri, client_id: o.clientId, code_verifier: o.verifier });
  if (o.clientSecret) body.set("client_secret", o.clientSecret);
  let res: Response;
  try {
    res = await f(d.token_endpoint, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    throw new OidcError(uiText("Anbieter nicht erreichbar ({0})", e instanceof Error ? e.message : String(e)));
  }
  const json = (await res.json().catch(() => ({}))) as { id_token?: string; access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !json.id_token) throw new OidcError(uiText("Anmeldung beim Anbieter fehlgeschlagen: {0}", json.error_description ?? json.error ?? `HTTP ${res.status}`));
  return json as { id_token: string; access_token?: string };
}

/** Zusätzliche Claims vom Userinfo-Endpunkt (z. B. wenn Gruppen nur dort stehen). */
export async function userinfo(f: typeof fetch, d: Discovery, accessToken: string | undefined): Promise<Record<string, unknown>> {
  if (!d.userinfo_endpoint || !accessToken) return {};
  try {
    const res = await f(d.userinfo_endpoint, { headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    return res.ok ? ((await res.json()) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Gruppen und Rollen aus den Claims: konfigurierter Gruppen-Claim (auch verschachtelt, z. B. `resource_access.app.roles`),
 * Keycloak-Realm-Rollen und Client-Rollen. Keycloak-Gruppenpfade („/team/leitung“) zählen mit und ohne führenden Schrägstrich.
 */
export function claimValues(claims: Record<string, unknown>, groupsClaim: string, clientId: string): Set<string> {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string" && v) {
      out.add(v);
      if (v.startsWith("/")) {
        out.add(v.slice(1));
        out.add(v.split("/").pop()!);
      }
    } else if (Array.isArray(v)) v.forEach(add);
  };
  const at = (path: string) => path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), claims);
  add(at(groupsClaim || "groups"));
  add((claims.realm_access as { roles?: unknown } | undefined)?.roles);
  add(((claims.resource_access as Record<string, { roles?: unknown }> | undefined)?.[clientId])?.roles);
  add(claims.roles);
  return out;
}

export function logoutUrl(d: Discovery, o: { idToken: string | null; clientId: string; postLogout: string }) {
  if (!d.end_session_endpoint) return null;
  const q = new URLSearchParams({ client_id: o.clientId, post_logout_redirect_uri: o.postLogout });
  if (o.idToken) q.set("id_token_hint", o.idToken);
  return `${d.end_session_endpoint}?${q}`;
}
