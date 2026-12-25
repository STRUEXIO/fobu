import { uiText } from "../uiLanguage";
import type { Hono } from "hono";
import { and, eq, inArray } from "drizzle-orm";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { createSession, NO_PASSWORD } from "../auth";
import { type Db, schema } from "../db/client";
import { newId } from "../ids";
import { open, seal } from "../integrations/crypto";
import { parseInstance } from "../instance";
import { claimValues, discover, exchangeCode, logoutUrl, OidcError, pkceChallenge, randomToken, userinfo, verifyIdToken } from "../oidc";
import { rateLimit } from "../ratelimit";
import { HttpError } from "../services";
import { ownerOnly } from "./team";
import { type Env, json, type RouteCtx } from "./shared";

/*
 * Anmeldung über Identitätsanbieter (OpenID Connect) – z. B. Keycloak.
 * - Konten werden beim ersten Login angelegt (abschaltbar, Domains einschränkbar) oder per E-Mail verknüpft
 *   (nur bei bestätigter Adresse oder „E-Mail vertrauen“).
 * - Gruppen/Rollen aus dem Token steuern Fobu-Gruppen und die Rolle Administrator (bei jedem Login abgeglichen).
 * - Passwort-Login lässt sich für alle außer Administratoren abschalten.
 */

type Provider = typeof schema.identityProviders.$inferSelect;
export interface Mapping {
  value: string;
  groupId?: string;
  admin?: boolean;
}

const STATE_COOKIE = "fobu_sso";
const redirectUri = (base: string) => `${base}/api/v1/auth/sso/callback`;

const Mappings = z
  .array(z.object({ value: z.string().trim().min(1).max(200), groupId: z.string().max(64).optional(), admin: z.boolean().optional() }))
  .max(50);
const ProviderInput = z.object({
  label: z.string().trim().min(1).max(80),
  issuer: z.string().trim().url().max(500),
  clientId: z.string().trim().min(1).max(200),
  /** leer = unverändert, null = entfernen */
  clientSecret: z.string().max(500).nullable().optional(),
  scopes: z.string().trim().max(300).optional(),
  enabled: z.boolean().optional(),
  autoCreate: z.boolean().optional(),
  allowedDomains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, "Domain wie verein.de angeben")).max(20).optional(),
  trustEmail: z.boolean().optional(),
  groupsClaim: z.string().trim().max(100).optional(),
  mappings: Mappings.optional(),
});

export interface SsoDeps {
  db: Db;
  config: RouteCtx["config"];
  audit: RouteCtx["audit"];
  ipKey: RouteCtx["ipKey"];
  fetch?: typeof fetch;
  auditRaw: (ws: string | null, userId: string | null, label: string | null, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown, ip?: string) => Promise<void>;
}

/** Liefert die Registrierung für den Anmelde- und den Verwaltungsbereich sowie die Abmeldung beim Anbieter. */
export function ssoModule(ctx: SsoDeps) {
  const { db, config, audit, ipKey } = ctx;
  const f = ctx.fetch ?? fetch;
  const base = () => config.PUBLIC_BASE_URL.replace(/\/$/, "");
  const secretOf = (p: Provider) => {
    if (!p.clientSecretEnc) return null;
    try {
      return open(config.SESSION_SECRET, p.clientSecretEnc);
    } catch {
      return null;
    }
  };
  const workspace = async () => (await db.select().from(schema.workspaces).orderBy(schema.workspaces.createdAt).limit(1))[0];

  /* ---------- öffentlich: Anmeldeseite ---------- */
  const registerAuth = (auth: Hono<Env>) => {

  auth.get("/sso", async (c) => {
    const ws = await workspace();
    const rows = ws ? await db.select({ id: schema.identityProviders.id, label: schema.identityProviders.label }).from(schema.identityProviders).where(and(eq(schema.identityProviders.workspaceId, ws.id), eq(schema.identityProviders.enabled, true))) : [];
    return c.json({ providers: rows, passwordLogin: parseInstance(ws?.settings).passwordLogin });
  });

  auth.get("/sso/:id/start", rateLimit({ perMinute: 30, key: ipKey }), async (c) => {
    const [p] = await db.select().from(schema.identityProviders).where(and(eq(schema.identityProviders.id, c.req.param("id")), eq(schema.identityProviders.enabled, true)));
    if (!p) throw new HttpError(404, uiText("Anbieter nicht gefunden"));
    const d = await discover(f, p.issuer).catch((e) => {
      throw new HttpError(502, e instanceof Error ? e.message : uiText("Anbieter nicht erreichbar"));
    });
    const verifier = randomToken();
    const nonce = randomToken();
    const browser = randomToken();
    // Nur relative Rücksprungziele innerhalb der App (kein offener Redirect)
    const ret = c.req.query("return");
    const back = ret && /^\/app\/[^/\\]/.test(ret) ? ret : "/app/";
    const state = seal(config.SESSION_SECRET, JSON.stringify({ p: p.id, n: nonce, v: verifier, b: browser, r: back, exp: Date.now() + 10 * 60_000 }));
    setCookie(c, STATE_COOKIE, browser, { httpOnly: true, sameSite: "Lax", secure: base().startsWith("https://"), path: "/api/v1/auth/sso", maxAge: 600 });
    const q = new URLSearchParams({ response_type: "code", client_id: p.clientId, redirect_uri: redirectUri(base()), scope: p.scopes || uiText("openid profile email"), state, nonce, code_challenge: pkceChallenge(verifier), code_challenge_method: "S256" });
    return c.redirect(`${d.authorization_endpoint}?${q}`);
  });

  auth.get("/sso/callback", rateLimit({ perMinute: 30, key: ipKey }), async (c) => {
    const fail = (reason: string) => c.redirect(`${base()}/app/?sso_fehler=${encodeURIComponent(reason)}`);
    const q = c.req.query();
    let st: { p: string; n: string; v: string; b: string; r: string; exp: number };
    try {
      st = JSON.parse(open(config.SESSION_SECRET, q.state ?? ""));
    } catch {
      return fail(uiText("Ungültige Rückkehr vom Anbieter – bitte erneut anmelden."));
    }
    const cookie = getCookie(c, STATE_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: "/api/v1/auth/sso" });
    // Anmeldung muss in diesem Browser begonnen worden sein (Schutz vor untergeschobenen Logins)
    if (!cookie || cookie !== st.b || st.exp < Date.now()) return fail(uiText("Die Anmeldung ist abgelaufen – bitte erneut starten."));
    if (q.error) return fail(q.error === "access_denied" ? uiText("Anmeldung abgebrochen.") : uiText("Anbieter meldet: {0}", q.error_description ?? q.error));
    const [p] = await db.select().from(schema.identityProviders).where(eq(schema.identityProviders.id, st.p));
    if (!p || !p.enabled || !q.code) return fail(uiText("Dieser Anbieter ist nicht mehr aktiv."));
    try {
      const d = await discover(f, p.issuer);
      const tokens = await exchangeCode(f, d, { clientId: p.clientId, clientSecret: secretOf(p), code: q.code, verifier: st.v, redirectUri: redirectUri(base()) });
      const idClaims = await verifyIdToken(f, tokens.id_token, { discovery: d, clientId: p.clientId, nonce: st.n });
      // Gruppen stehen bei Keycloak oft nur im Access-Token/Userinfo – zusammenführen (ID-Token hat Vorrang).
      const claims = { ...(await userinfo(f, d, tokens.access_token)), ...idClaims };
      const user = await signIn(p, claims);
      await createSession(c, db, config, user.id, { providerId: p.id, idToken: seal(config.SESSION_SECRET, tokens.id_token) });
      await db.update(schema.users).set({ lastLoginAt: new Date() }).where(eq(schema.users.id, user.id));
      await ctx.auditRaw(p.workspaceId, user.id, user.email, "auth.login_sso", { type: "provider", id: p.id, label: p.label }, user.created ? { created: true } : undefined, ipKey(c));
      return c.redirect(`${base()}${st.r}`);
    } catch (e) {
      const msg = e instanceof OidcError || e instanceof HttpError ? e.message : uiText("Anmeldung fehlgeschlagen.");
      if (!(e instanceof OidcError || e instanceof HttpError)) console.error("[sso]", e);
      await ctx.auditRaw(p.workspaceId, null, null, "auth.login_sso_failed", { type: "provider", id: p.id, label: p.label }, { error: msg }, ipKey(c));
      return fail(msg);
    }
  });

  };

  /** Konto finden, verknüpfen oder anlegen; Gruppen und Admin-Rolle abgleichen. */
  async function signIn(p: Provider, claims: Record<string, unknown> & { sub: string }) {
    const email = typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
    const verified = claims.email_verified === true || p.trustEmail;
    const name = typeof claims.name === "string" && claims.name ? claims.name : [claims.given_name, claims.family_name].filter((x) => typeof x === "string").join(" ") || (typeof claims.preferred_username === "string" ? claims.preferred_username : "");
    const domains = (p.allowedDomains as string[]) ?? [];
    const domainOk = !domains.length || (email && domains.includes(email.split("@")[1] ?? ""));

    return db.transaction(async (tx) => {
      let created = false;
      const [link] = await tx.select().from(schema.userIdentities).where(and(eq(schema.userIdentities.providerId, p.id), eq(schema.userIdentities.subject, claims.sub)));
      let userId = link?.userId;
      if (!userId) {
        if (!domainOk) throw new HttpError(403, uiText("Mit dieser E-Mail-Domain ist die Anmeldung nicht freigegeben."));
        const [existing] = email ? await tx.select().from(schema.users).where(eq(schema.users.email, email)) : [];
        if (existing) {
          // Vorhandenes Konto nur über eine bestätigte Adresse übernehmen – sonst ließe sich ein fremdes Konto kapern.
          if (!verified) throw new HttpError(403, uiText("Für diese E-Mail-Adresse gibt es schon ein Konto. Die Adresse ist beim Anbieter nicht bestätigt – bitte an einen Administrator wenden."));
          userId = existing.id;
        } else {
          if (!p.autoCreate) throw new HttpError(403, uiText("Für dich gibt es noch kein Konto. Bitte an einen Administrator wenden."));
          if (!email) throw new HttpError(403, uiText("Der Anbieter liefert keine E-Mail-Adresse (Scope „email“ freigeben)."));
          userId = newId();
          created = true;
          await tx.insert(schema.users).values({ id: userId, email, name, passwordHash: NO_PASSWORD });
          await tx.insert(schema.memberships).values({ workspaceId: p.workspaceId, userId, role: "member" });
        }
        await tx.insert(schema.userIdentities).values({ providerId: p.id, subject: claims.sub, userId });
      }
      const [u] = await tx.select().from(schema.users).where(eq(schema.users.id, userId));
      if (!u) throw new HttpError(403, uiText("Konto nicht gefunden."));
      if (u.disabledAt) throw new HttpError(403, uiText("Dieses Konto ist deaktiviert. Wende dich an einen Administrator."));
      await tx.update(schema.userIdentities).set({ lastLoginAt: new Date() }).where(and(eq(schema.userIdentities.providerId, p.id), eq(schema.userIdentities.subject, claims.sub)));
      if (!u.name && name) await tx.update(schema.users).set({ name }).where(eq(schema.users.id, u.id));
      await syncGroups(tx as Db, p, u.id, claimValues(claims, p.groupsClaim, p.clientId));
      return { id: u.id, email: u.email, created };
    });
  }

  /** Zugeordnete Gruppen und Administratorrolle an die Claims angleichen (nur zugeordnete Gruppen werden verändert). */
  async function syncGroups(tx: Db, p: Provider, userId: string, values: Set<string>) {
    const maps = (p.mappings as Mapping[]) ?? [];
    if (!maps.length) return;
    const managed = [...new Set(maps.filter((m) => m.groupId).map((m) => m.groupId!))];
    const wanted = new Set(maps.filter((m) => m.groupId && values.has(m.value)).map((m) => m.groupId!));
    if (managed.length) {
      const valid = new Set((await tx.select({ id: schema.groups.id }).from(schema.groups).where(and(eq(schema.groups.workspaceId, p.workspaceId), inArray(schema.groups.id, managed)))).map((g) => g.id));
      const drop = managed.filter((g) => valid.has(g) && !wanted.has(g));
      if (drop.length) await tx.delete(schema.groupMembers).where(and(eq(schema.groupMembers.userId, userId), inArray(schema.groupMembers.groupId, drop)));
      const add = [...wanted].filter((g) => valid.has(g));
      if (add.length) await tx.insert(schema.groupMembers).values(add.map((groupId) => ({ groupId, userId }))).onConflictDoNothing();
    }
    if (maps.some((m) => m.admin)) {
      const admin = maps.some((m) => m.admin && values.has(m.value));
      const [m] = await tx.select().from(schema.memberships).where(and(eq(schema.memberships.workspaceId, p.workspaceId), eq(schema.memberships.userId, userId)));
      if (m && admin && m.role !== "admin") await tx.update(schema.memberships).set({ role: "admin" }).where(and(eq(schema.memberships.workspaceId, p.workspaceId), eq(schema.memberships.userId, userId)));
      if (m && !admin && m.role === "admin") {
        // Nie den letzten Administrator entziehen
        const admins = await tx.select({ id: schema.memberships.userId }).from(schema.memberships).where(and(eq(schema.memberships.workspaceId, p.workspaceId), eq(schema.memberships.role, "admin")));
        if (admins.length > 1) await tx.update(schema.memberships).set({ role: "member" }).where(and(eq(schema.memberships.workspaceId, p.workspaceId), eq(schema.memberships.userId, userId)));
      }
    }
  }

  /** Abmelden beim Anbieter (Keycloak beendet sonst die eigene Sitzung nicht). */
  async function providerLogout(session: { ssoProviderId: string | null; ssoIdToken: string | null } | null) {
    if (!session?.ssoProviderId) return null;
    const [p] = await db.select().from(schema.identityProviders).where(eq(schema.identityProviders.id, session.ssoProviderId));
    if (!p) return null;
    try {
      const d = await discover(f, p.issuer);
      let idToken: string | null = null;
      try {
        idToken = session.ssoIdToken ? open(config.SESSION_SECRET, session.ssoIdToken) : null;
      } catch {
        /* ohne Hinweis abmelden */
      }
      return logoutUrl(d, { idToken, clientId: p.clientId, postLogout: `${base()}/app/` });
    } catch {
      return null;
    }
  }

  /* ---------- Administration ---------- */

  const view = (p: Provider) => ({
    id: p.id,
    label: p.label,
    issuer: p.issuer,
    clientId: p.clientId,
    hasSecret: !!p.clientSecretEnc,
    scopes: p.scopes,
    enabled: p.enabled,
    autoCreate: p.autoCreate,
    allowedDomains: p.allowedDomains as string[],
    trustEmail: p.trustEmail,
    groupsClaim: p.groupsClaim,
    mappings: p.mappings as Mapping[],
    createdAt: p.createdAt,
  });

  const registerAdmin = (admin: Hono<Env>) => {
  admin.get("/admin/sso", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const rows = await db.select().from(schema.identityProviders).where(eq(schema.identityProviders.workspaceId, user.workspaceId)).orderBy(schema.identityProviders.createdAt);
    const [ws] = await db.select({ settings: schema.workspaces.settings }).from(schema.workspaces).where(eq(schema.workspaces.id, user.workspaceId));
    const counts = await db.select({ providerId: schema.userIdentities.providerId, userId: schema.userIdentities.userId }).from(schema.userIdentities);
    return c.json({
      providers: rows.map((p) => ({ ...view(p), users: counts.filter((x) => x.providerId === p.id).length })),
      redirectUri: redirectUri(base()),
      postLogoutUri: `${base()}/app/`,
      passwordLogin: parseInstance(ws?.settings).passwordLogin,
    });
  });

  const clean = async (workspaceId: string, raw: unknown) => {
    const b = ProviderInput.safeParse(raw);
    if (!b.success) throw new HttpError(400, b.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
    const groupIds = (b.data.mappings ?? []).map((m) => m.groupId).filter((g): g is string => !!g);
    if (groupIds.length) {
      const ok = await db.select({ id: schema.groups.id }).from(schema.groups).where(and(eq(schema.groups.workspaceId, workspaceId), inArray(schema.groups.id, groupIds)));
      if (ok.length !== new Set(groupIds).size) throw new HttpError(400, uiText("Zuordnung zu einer unbekannten Gruppe."));
    }
    if ((b.data.mappings ?? []).some((m) => !m.groupId && !m.admin)) throw new HttpError(400, uiText("Jede Zuordnung braucht eine Gruppe oder „Administrator“."));
    return b.data;
  };

  admin.post("/admin/sso", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const d = await clean(user.workspaceId, await json(c));
    const row = {
      id: newId(),
      workspaceId: user.workspaceId,
      label: d.label,
      issuer: d.issuer.replace(/\/+$/, ""),
      clientId: d.clientId,
      clientSecretEnc: d.clientSecret ? seal(config.SESSION_SECRET, d.clientSecret) : null,
      scopes: d.scopes || uiText("openid profile email"),
      enabled: d.enabled ?? true,
      autoCreate: d.autoCreate ?? true,
      allowedDomains: d.allowedDomains ?? [],
      trustEmail: d.trustEmail ?? false,
      groupsClaim: d.groupsClaim || "groups",
      mappings: d.mappings ?? [],
    };
    await db.insert(schema.identityProviders).values(row);
    await audit(c, "sso.create", { type: "provider", id: row.id, label: row.label });
    return c.json(view({ ...row, createdAt: new Date() }), 201);
  });

  admin.put("/admin/sso/:id", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const [p] = await db.select().from(schema.identityProviders).where(and(eq(schema.identityProviders.id, c.req.param("id")), eq(schema.identityProviders.workspaceId, user.workspaceId)));
    if (!p) throw new HttpError(404, uiText("Anbieter nicht gefunden"));
    const d = await clean(user.workspaceId, await json(c));
    const [row] = await db
      .update(schema.identityProviders)
      .set({
        label: d.label,
        issuer: d.issuer.replace(/\/+$/, ""),
        clientId: d.clientId,
        ...(d.clientSecret ? { clientSecretEnc: seal(config.SESSION_SECRET, d.clientSecret) } : d.clientSecret === null ? { clientSecretEnc: null } : {}),
        ...(d.scopes ? { scopes: d.scopes } : {}),
        ...(d.enabled !== undefined ? { enabled: d.enabled } : {}),
        ...(d.autoCreate !== undefined ? { autoCreate: d.autoCreate } : {}),
        ...(d.allowedDomains ? { allowedDomains: d.allowedDomains } : {}),
        ...(d.trustEmail !== undefined ? { trustEmail: d.trustEmail } : {}),
        ...(d.groupsClaim ? { groupsClaim: d.groupsClaim } : {}),
        ...(d.mappings ? { mappings: d.mappings } : {}),
      })
      .where(eq(schema.identityProviders.id, p.id))
      .returning();
    await audit(c, "sso.update", { type: "provider", id: p.id, label: d.label });
    return c.json(view(row!));
  });

  admin.delete("/admin/sso/:id", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const [p] = await db.select().from(schema.identityProviders).where(and(eq(schema.identityProviders.id, c.req.param("id")), eq(schema.identityProviders.workspaceId, user.workspaceId)));
    if (!p) throw new HttpError(404, uiText("Anbieter nicht gefunden"));
    await db.delete(schema.identityProviders).where(eq(schema.identityProviders.id, p.id));
    await audit(c, "sso.delete", { type: "provider", id: p.id, label: p.label });
    return c.json({ ok: true });
  });

  /** Aussteller prüfen: Konfiguration abrufen, Endpunkte zeigen (ohne Anmeldung). */
  admin.post("/admin/sso/test", async (c) => {
    ownerOnly(c.get("user"));
    const issuer = z.object({ issuer: z.string().trim().url() }).safeParse(await json(c));
    if (!issuer.success) throw new HttpError(400, "Aussteller-URL angeben, z. B. https://login.example.org/realms/verein");
    try {
      const d = await discover(f, issuer.data.issuer, true);
      return c.json({ ok: true, issuer: d.issuer, authorization: d.authorization_endpoint, logout: d.end_session_endpoint ?? null });
    } catch (e) {
      return c.json({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });

  /** Passwort-Anmeldung: für alle oder nur für Administratoren (Notzugang). */
  admin.put("/admin/sso-settings", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const b = z.object({ passwordLogin: z.enum(["all", "admins"]) }).safeParse(await json(c));
    if (!b.success) throw new HttpError(400, uiText("Ungültige Angabe"));
    const [ws] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, user.workspaceId));
    if (b.data.passwordLogin === "admins") {
      const active = await db.select({ id: schema.identityProviders.id }).from(schema.identityProviders).where(and(eq(schema.identityProviders.workspaceId, user.workspaceId), eq(schema.identityProviders.enabled, true)));
      if (!active.length) throw new HttpError(409, uiText("Erst einen aktiven Anbieter einrichten – sonst kann sich niemand außer Administratoren anmelden."));
    }
    await db.update(schema.workspaces).set({ settings: { ...((ws?.settings as object) ?? {}), passwordLogin: b.data.passwordLogin } }).where(eq(schema.workspaces.id, user.workspaceId));
    await audit(c, "sso.settings", {}, b.data);
    return c.json({ ok: true, ...b.data });
  });

  };

  return { registerAuth, registerAdmin, providerLogout };
}
