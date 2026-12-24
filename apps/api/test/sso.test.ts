import { afterEach, describe, expect, it } from "vitest";
import { createSign, generateKeyPairSync } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

const ISSUER = "https://login.example.org/realms/verein";

/** Keycloak-Testdouble: Discovery, JWKS, Token-Endpunkt (signiertes ID-Token), Userinfo. */
function keycloak() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" };
  const state: { claims: Record<string, unknown>; nonce: string; tamper?: boolean; aud?: string } = { claims: {}, nonce: "" };
  const sign = (payload: Record<string, unknown>) => {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const data = `${b64({ alg: "RS256", kid: "k1", typ: "JWT" })}.${b64(payload)}`;
    const sig = createSign("RSA-SHA256").update(data).sign(privateKey).toString("base64url");
    return `${data}.${state.tamper ? sig.slice(0, -4) + "AAAA" : sig}`;
  };
  const calls: Array<{ url: string; body: string }> = [];
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, body: init.body ? String(init.body) : "" });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (url === `${ISSUER}/.well-known/openid-configuration`)
      return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/protocol/openid-connect/auth`, token_endpoint: `${ISSUER}/protocol/openid-connect/token`, jwks_uri: `${ISSUER}/protocol/openid-connect/certs`, userinfo_endpoint: `${ISSUER}/protocol/openid-connect/userinfo`, end_session_endpoint: `${ISSUER}/protocol/openid-connect/logout` });
    if (url.endsWith("/certs")) return json({ keys: [jwk] });
    if (url.endsWith("/token")) {
      const now = Math.floor(Date.now() / 1000);
      return json({ access_token: "at", id_token: sign({ iss: ISSUER, aud: state.aud ?? "fobu", exp: now + 300, iat: now, nonce: state.nonce, ...state.claims }) });
    }
    if (url.endsWith("/userinfo")) return json({ groups: (state.claims.groups as string[]) ?? [] });
    return json({ error: "unerwartet" }, 404);
  }) as typeof fetch;
  return { f, state, calls };
}

async function withProvider(extra: Record<string, unknown> = {}) {
  const kc = keycloak();
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" }, { fetch: kc.f });
  await t.login();
  const team = await body(await t.req("/v1/admin/groups", { method: "POST", json: { name: "Redaktion" } }));
  const p = await body(
    await t.req("/v1/admin/sso", {
      method: "POST",
      json: { label: "Mit Keycloak anmelden", issuer: ISSUER, clientId: "fobu", clientSecret: "geheim", mappings: [{ value: "fobu-redaktion", groupId: team.id }, { value: "fobu-admin", admin: true }], ...extra },
    }),
  );
  /** Kompletter Ablauf im Browser: Start → Anbieter → Rückkehr. Liefert Antwort der Rückkehr und Sitzungs-Cookie. */
  const login = async (claims: Record<string, unknown>, opts: { swapBrowser?: boolean } = {}) => {
    const start = await t.app.request(`/api/v1/auth/sso/${p.id}/start?return=${encodeURIComponent("/app/forms")}`);
    expect(start.status).toBe(302);
    const auth = new URL(start.headers.get("location")!);
    const browser = (start.headers.get("set-cookie") ?? "").split(";")[0]!;
    kc.state.nonce = auth.searchParams.get("nonce")!;
    kc.state.claims = claims;
    const back = await t.app.request(`/api/v1/auth/sso/callback?code=c1&state=${encodeURIComponent(auth.searchParams.get("state")!)}`, { headers: { cookie: opts.swapBrowser ? "fobu_sso=fremd" : browser } });
    const session = (back.headers.get("set-cookie") ?? "").split(", ").find((c) => c.startsWith("fobu_session="))?.split(";")[0] ?? null;
    return { auth, back, location: back.headers.get("location") ?? "", session };
  };
  return { kc, provider: p, team, login };
}

describe("Anmeldung über Keycloak (OpenID Connect)", () => {
  it("legt beim ersten Login ein Konto an, ordnet Gruppen zu und meldet beim Anbieter ab", async () => {
    const s = await withProvider();
    const opts = await body(await t.app.request("/api/v1/auth/sso"));
    expect(opts).toEqual({ providers: [{ id: s.provider.id, label: "Mit Keycloak anmelden" }], passwordLogin: "all" });

    const r = await s.login({ sub: "kc-1", email: "Lea@Verein.de", email_verified: true, name: "Lea Muster", groups: ["/fobu-redaktion"] });
    expect(r.auth.origin + r.auth.pathname).toBe(`${ISSUER}/protocol/openid-connect/auth`);
    expect(r.auth.searchParams.get("code_challenge_method")).toBe("S256");
    expect(r.auth.searchParams.get("redirect_uri")).toBe("https://fobu.example/api/v1/auth/sso/callback");
    expect(r.location).toBe("https://fobu.example/app/forms");
    expect(r.session).toBeTruthy();
    expect(s.kc.calls.find((c) => c.url.endsWith("/token"))!.body).toContain("code_verifier=");

    const me = await body(await t.app.request("/api/v1/me", { headers: { cookie: r.session! } }));
    expect(me).toMatchObject({ email: "lea@verein.de", name: "Lea Muster", role: "member", hasPassword: false });
    const [gm] = await t.db.select().from(schema.groupMembers).where(eq(schema.groupMembers.userId, me.id));
    expect(gm?.groupId).toBe(s.team.id);
    // Passwort-Login für SSO-Konten unmöglich
    expect((await t.app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "lea@verein.de", password: "sso-only" }) })).status).toBe(401);

    // Zweiter Login mit geänderten Gruppen: Redaktion weg, Administrator dazu – gleiches Konto
    const r2 = await s.login({ sub: "kc-1", email: "lea@verein.de", email_verified: true, groups: [], realm_access: { roles: ["fobu-admin"] } });
    const me2 = await body(await t.app.request("/api/v1/me", { headers: { cookie: r2.session! } }));
    expect(me2).toMatchObject({ id: me.id, role: "admin" });
    expect(await t.db.select().from(schema.groupMembers).where(eq(schema.groupMembers.userId, me.id))).toHaveLength(0);

    // Abmelden: auch beim Anbieter (mit id_token_hint)
    const out = await body(await t.app.request("/api/v1/auth/logout", { method: "POST", headers: { cookie: r2.session!, "content-type": "application/json" }, body: "{}" }));
    const logout = new URL(out.logoutUrl);
    expect(logout.pathname).toBe("/realms/verein/protocol/openid-connect/logout");
    expect(logout.searchParams.get("post_logout_redirect_uri")).toBe("https://fobu.example/app/");
    expect(logout.searchParams.get("id_token_hint")).toMatch(/^ey/);

    const audit = await body(await t.req("/v1/admin/audit?action=auth."));
    expect(audit.items.filter((i: { action: string }) => i.action === "auth.login_sso").length).toBe(2);
  });

  it("prüft Signatur, Browserbindung, Zielgruppe und schützt bestehende Konten", async () => {
    const s = await withProvider();
    // Manipulierte Signatur
    s.kc.state.tamper = true;
    expect((await s.login({ sub: "x", email: "x@verein.de", email_verified: true })).location).toContain("sso_fehler=Signatur");
    s.kc.state.tamper = false;
    // Für eine andere Anwendung ausgestellt
    s.kc.state.aud = "andere-app";
    expect((await s.login({ sub: "x", email: "x@verein.de", email_verified: true })).location).toContain("sso_fehler=ID-Token%20ist%20nicht%20f%C3%BCr");
    s.kc.state.aud = undefined;
    // Rückkehr in einem anderen Browser (untergeschobene Anmeldung)
    expect((await s.login({ sub: "x", email: "x@verein.de", email_verified: true }, { swapBrowser: true })).location).toContain("sso_fehler=Die%20Anmeldung%20ist%20abgelaufen");

    // Vorhandenes Konto (admin@test.de) nur mit bestätigter Adresse übernehmen
    const unverified = await s.login({ sub: "kc-admin", email: "admin@test.de", email_verified: false });
    expect(unverified.session).toBeNull();
    expect(decodeURIComponent(unverified.location)).toContain("nicht bestätigt");
    const ok = await s.login({ sub: "kc-admin", email: "admin@test.de", email_verified: true });
    const me = await body(await t.app.request("/api/v1/me", { headers: { cookie: ok.session! } }));
    expect(me).toMatchObject({ email: "admin@test.de", hasPassword: true });
    // Letzter Administrator wird durch fehlende Rolle nicht herabgestuft
    expect(me.role).toBe("admin");
  });

  it("Domains, kein automatisches Anlegen und Passwort-Anmeldung nur für Administratoren", async () => {
    const s = await withProvider({ allowedDomains: ["verein.de"], autoCreate: false });
    expect(decodeURIComponent((await s.login({ sub: "a", email: "a@fremd.de", email_verified: true })).location)).toContain("Domain");
    expect(decodeURIComponent((await s.login({ sub: "b", email: "b@verein.de", email_verified: true })).location)).toContain("noch kein Konto");

    // Mitglied mit Passwort anlegen
    const inv = await body(await t.req("/v1/members/invite", { method: "POST", json: { email: "ben@verein.de" } }));
    await t.app.request(`/api/v1/auth/invitation/${inv.inviteUrl.split("#")[1]}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Ben", password: "test-000000000" }) });
    const pw = (email: string, password: string) => t.app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
    expect((await pw("ben@verein.de", "test-000000000")).status).toBe(200);

    expect((await t.req("/v1/admin/sso-settings", { method: "PUT", json: { passwordLogin: "admins" } })).status).toBe(200);
    expect((await body(await t.app.request("/api/v1/auth/sso"))).passwordLogin).toBe("admins");
    const denied = await pw("ben@verein.de", "test-000000000");
    expect(denied.status).toBe(403);
    expect((await pw("admin@test.de", "geheim12345")).status).toBe(200); // Notzugang

    // Ohne aktiven Anbieter lässt sich der Passwort-Login nicht einschränken
    await t.req(`/v1/admin/sso/${s.provider.id}`, { method: "DELETE", json: {} });
    expect((await t.req("/v1/admin/sso-settings", { method: "PUT", json: { passwordLogin: "admins" } })).status).toBe(409);
  });

  it("Verwaltung: Secret verschlüsselt, Prüfen der Aussteller-URL, nur für Administratoren", async () => {
    const s = await withProvider();
    const list = await body(await t.req("/v1/admin/sso"));
    expect(list).toMatchObject({ redirectUri: "https://fobu.example/api/v1/auth/sso/callback", providers: [{ hasSecret: true, issuer: ISSUER }] });
    expect(JSON.stringify(list)).not.toContain("geheim");
    const [row] = await t.db.select().from(schema.identityProviders);
    expect(row!.clientSecretEnc).not.toContain("geheim");
    expect(await body(await t.req("/v1/admin/sso/test", { method: "POST", json: { issuer: ISSUER } }))).toMatchObject({ ok: true, logout: `${ISSUER}/protocol/openid-connect/logout` });
    expect((await body(await t.req("/v1/admin/sso/test", { method: "POST", json: { issuer: "https://nicht.da/realms/x" } }))).ok).toBe(false);
    const bad = await t.req("/v1/admin/sso", { method: "POST", json: { label: "X", issuer: ISSUER, clientId: "fobu", mappings: [{ value: "a", groupId: "gibtsnicht" }] } });
    expect(bad.status).toBe(400);
    void s;
  });
});
