import { uiText } from "../uiLanguage";
import type { Hono } from "hono";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { retryJob, systemStatus } from "../system";
import { privacyDelete, privacyExport, privacySearch } from "../privacy";
import { newApiKey } from "../apikeys";
import { LEVELS } from "../permissions";
import { randomBytes } from "node:crypto";
import { createSession, hashPassword, type SessionUser, verifyPassword } from "../auth";
import { schema } from "../db/client";
import { newId } from "../ids";
import { rateLimit } from "../ratelimit";
import { HttpError } from "../services";
import { type Env, type RouteCtx, json } from "./shared";

/** Nur Administrator*innen (keine API-Schlüssel). */
export const ownerOnly = (u: SessionUser) => {
  if (u.role !== "admin" || u.cap) throw new HttpError(403, uiText("Nur Administratoren dürfen das."));
};

/** Administration: Benutzer, Gruppen, Protokoll, System & Datenschutz, API-Schlüssel, Team & Konto. */
export function registerTeamRoutes(admin: Hono<Env>, ctx: RouteCtx) {
  const { db, storage, config, mailer, ai, sha256, ipKey, audit } = ctx;
  /* ------------------------- Admin: Benutzer, Gruppen, Protokoll ------------------------- */

  admin.get("/admin/users", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const rows = await db
      .select({
        id: schema.users.id,
        email: schema.users.email,
        name: schema.users.name,
        role: schema.memberships.role,
        disabledAt: schema.users.disabledAt,
        lastLoginAt: schema.users.lastLoginAt,
        createdAt: schema.users.createdAt,
      })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.memberships.workspaceId, user.workspaceId))
      .orderBy(schema.users.name);
    const gm = await db
      .select({ userId: schema.groupMembers.userId, groupId: schema.groupMembers.groupId })
      .from(schema.groupMembers)
      .innerJoin(schema.groups, eq(schema.groups.id, schema.groupMembers.groupId))
      .where(eq(schema.groups.workspaceId, user.workspaceId));
    const roots = await db
      .select()
      .from(schema.grants)
      .where(and(eq(schema.grants.workspaceId, user.workspaceId), eq(schema.grants.resourceType, "root"), eq(schema.grants.subjectType, "user")));
    // Über welchen Anmeldedienst verknüpft (Gruppen können dann bei jedem Login abgeglichen werden)
    const ids = await db
      .select({ userId: schema.userIdentities.userId, label: schema.identityProviders.label })
      .from(schema.userIdentities)
      .innerJoin(schema.identityProviders, eq(schema.identityProviders.id, schema.userIdentities.providerId))
      .where(eq(schema.identityProviders.workspaceId, user.workspaceId));
    return c.json(rows.map((r) => ({ ...r, groupIds: gm.filter((g) => g.userId === r.id).map((g) => g.groupId), rootLevel: roots.find((g) => g.subjectId === r.id)?.level ?? null, sso: ids.filter((x) => x.userId === r.id).map((x) => x.label) })));
  });

  admin.put("/admin/users/:uid", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const target = c.req.param("uid");
    const body = z
      .object({ name: z.string().trim().max(200).optional(), role: Role.optional(), disabled: z.boolean().optional(), groupIds: z.array(z.string().max(64)).max(100).optional() })
      .safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    const [m] = await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.workspaceId, user.workspaceId), eq(schema.memberships.userId, target)))
      .limit(1);
    if (!m) throw new HttpError(404, uiText("Benutzer nicht gefunden"));
    const d = body.data;
    if ((d.role === "member" || d.disabled) && m.role === "admin" && (await otherOwners(user.workspaceId, target)) === 0)
      throw new HttpError(409, uiText("Es muss mindestens einen aktiven Administrator geben."));
    if (d.disabled && target === user.id) throw new HttpError(409, uiText("Du kannst dich nicht selbst deaktivieren."));
    if (d.name !== undefined) await db.update(schema.users).set({ name: d.name }).where(eq(schema.users.id, target));
    if (d.role)
      await db
        .update(schema.memberships)
        .set({ role: d.role })
        .where(and(eq(schema.memberships.workspaceId, user.workspaceId), eq(schema.memberships.userId, target)));
    if (d.disabled !== undefined) {
      await db
        .update(schema.users)
        .set({ disabledAt: d.disabled ? new Date() : null })
        .where(eq(schema.users.id, target));
      if (d.disabled) await db.delete(schema.sessions).where(eq(schema.sessions.userId, target));
    }
    if (d.groupIds) {
      const valid = await db.select({ id: schema.groups.id }).from(schema.groups).where(eq(schema.groups.workspaceId, user.workspaceId));
      const ids = d.groupIds.filter((g) => valid.some((v) => v.id === g));
      await db.delete(schema.groupMembers).where(and(eq(schema.groupMembers.userId, target), inArray(schema.groupMembers.groupId, valid.map((v) => v.id).concat("-"))));
      if (ids.length) await db.insert(schema.groupMembers).values(ids.map((groupId) => ({ groupId, userId: target })));
    }
    await audit(c, "user.update", { type: "user", id: target }, d);
    return c.json({ ok: true });
  });

  /** Link zum Zurücksetzen des Passworts (24 h). Mit SMTP auch per Mail. */
  admin.post("/admin/users/:uid/reset", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const [u] = await db
      .select({ id: schema.users.id, email: schema.users.email })
      .from(schema.users)
      .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id))
      .where(and(eq(schema.users.id, c.req.param("uid")), eq(schema.memberships.workspaceId, user.workspaceId)))
      .limit(1);
    if (!u) throw new HttpError(404, uiText("Benutzer nicht gefunden"));
    const token = randomBytes(24).toString("base64url");
    await db.insert(schema.passwordResets).values({ id: sha256(token), userId: u.id, expiresAt: new Date(Date.now() + 864e5) });
    const url = `${config.PUBLIC_BASE_URL}/app/passwort#${token}`;
    let mailed = false;
    if (mailer?.configured && ((await json(c)) as { mail?: boolean })?.mail) {
      await mailer.send({
        to: u.email,
        subject: uiText("Fobu: Neues Passwort festlegen"),
        text: uiText("Hallo,\n\nüber diesen Link legst du ein neues Passwort fest (24 Stunden gültig):\n{0}", url),
        html: `<p>${uiText("Hallo,")}</p><p><a href="${url}">${uiText("Neues Passwort festlegen")}</a> ${uiText("(24 Stunden gültig)")}</p>`,
      });
      mailed = true;
    }
    await audit(c, "user.reset_link", { type: "user", id: u.id, label: u.email }, { mailed });
    return c.json({ ok: true, url, mailed });
  });

  admin.get("/admin/groups", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const groups = await db.select().from(schema.groups).where(eq(schema.groups.workspaceId, user.workspaceId)).orderBy(schema.groups.name);
    const members = groups.length
      ? await db
          .select()
          .from(schema.groupMembers)
          .where(
            inArray(
              schema.groupMembers.groupId,
              groups.map((g) => g.id),
            ),
          )
      : [];
    return c.json(groups.map((g) => ({ ...g, memberIds: members.filter((m) => m.groupId === g.id).map((m) => m.userId) })));
  });

  admin.post("/admin/groups", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const body = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(500).optional() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Name fehlt"));
    const row = { id: newId(), workspaceId: user.workspaceId, name: body.data.name, description: body.data.description ?? null };
    try {
      await db.insert(schema.groups).values(row);
    } catch {
      throw new HttpError(409, uiText("Eine Gruppe mit diesem Namen gibt es schon."));
    }
    await audit(c, "group.create", { type: "group", id: row.id, label: row.name });
    return c.json(row, 201);
  });

  admin.put("/admin/groups/:gid", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const [g] = await db
      .select()
      .from(schema.groups)
      .where(and(eq(schema.groups.id, c.req.param("gid")), eq(schema.groups.workspaceId, user.workspaceId)));
    if (!g) throw new HttpError(404, uiText("Gruppe nicht gefunden"));
    const body = z
      .object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(500).optional(), memberIds: z.array(z.string().max(64)).max(1000).optional() })
      .safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    if (body.data.name || body.data.description !== undefined)
      await db
        .update(schema.groups)
        .set({ ...(body.data.name ? { name: body.data.name } : {}), ...(body.data.description !== undefined ? { description: body.data.description } : {}) })
        .where(eq(schema.groups.id, g.id));
    if (body.data.memberIds) {
      const valid = await db.select({ id: schema.memberships.userId }).from(schema.memberships).where(eq(schema.memberships.workspaceId, user.workspaceId));
      const ids = [...new Set(body.data.memberIds)].filter((id) => valid.some((v) => v.id === id));
      await db.delete(schema.groupMembers).where(eq(schema.groupMembers.groupId, g.id));
      if (ids.length) await db.insert(schema.groupMembers).values(ids.map((userId) => ({ groupId: g.id, userId })));
    }
    await audit(c, "group.update", { type: "group", id: g.id, label: body.data.name ?? g.name }, { members: body.data.memberIds?.length });
    return c.json({ ok: true });
  });

  admin.delete("/admin/groups/:gid", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const [g] = await db
      .select()
      .from(schema.groups)
      .where(and(eq(schema.groups.id, c.req.param("gid")), eq(schema.groups.workspaceId, user.workspaceId)));
    if (!g) throw new HttpError(404, uiText("Gruppe nicht gefunden"));
    await db.delete(schema.grants).where(and(eq(schema.grants.subjectType, "group"), eq(schema.grants.subjectId, g.id)));
    await db.delete(schema.groups).where(eq(schema.groups.id, g.id));
    await audit(c, "group.delete", { type: "group", id: g.id, label: g.name });
    return c.json({ ok: true });
  });

  admin.get("/admin/audit", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const q = c.req.query();
    const conds = [eq(schema.auditLog.workspaceId, user.workspaceId)];
    if (q.action) conds.push(sql`${schema.auditLog.action} like ${q.action.replace(/[%_]/g, "") + "%"}`);
    if (q.user) conds.push(eq(schema.auditLog.userId, q.user));
    if (q.q) conds.push(sql`(${schema.auditLog.targetLabel} ilike ${"%" + q.q.replace(/[%_]/g, "") + "%"} or ${schema.auditLog.userLabel} ilike ${"%" + q.q.replace(/[%_]/g, "") + "%"})`);
    const limit = Math.min(200, Number(q.limit) || 100);
    const offset = Math.max(0, Number(q.offset) || 0);
    const rows = await db
      .select()
      .from(schema.auditLog)
      .where(and(...conds))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(limit)
      .offset(offset);
    const [n] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.auditLog)
      .where(and(...conds));
    return c.json({ items: rows, total: n?.n ?? 0 });
  });

  /* ------------------------- System & Datenschutz (Inhaber*innen) ------------------------- */

  admin.get("/system/status", async (c) => {
    ownerOnly(c.get("user"));
    c.header("Cache-Control", "no-store");
    return c.json(await systemStatus({ db, config, ...(mailer ? { mailer } : {}), ai, quick: c.req.query("quick") === "1" }));
  });

  admin.post("/system/jobs/:jid/retry", async (c) => {
    ownerOnly(c.get("user"));
    if (!(await retryJob(db, c.req.param("jid")))) throw new HttpError(404, uiText("Kein fehlgeschlagener Job mit dieser ID"));
    return c.json({ ok: true });
  });

  admin.post("/system/test-mail", rateLimit({ perMinute: 5, key: ipKey }), async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    if (!mailer?.configured) throw new HttpError(409, uiText("Kein SMTP eingerichtet."));
    try {
      await mailer.send({
        to: user.email,
        subject: uiText("Fobu: Test-E-Mail"),
        text: uiText("Wenn du das liest, funktioniert der E-Mail-Versand."),
        html: `<p>${uiText("Wenn du das liest, funktioniert der E-Mail-Versand.")}</p>`,
      });
    } catch (e) {
      throw new HttpError(502, uiText("Versand fehlgeschlagen: {0}", e instanceof Error ? e.message.slice(0, 200) : String(e)));
    }
    return c.json({ ok: true, to: user.email });
  });

  const privacyEmail = (raw: unknown) => {
    const e = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)) throw new HttpError(400, uiText("Bitte eine gültige E-Mail-Adresse angeben."));
    return e;
  };

  admin.get("/privacy/search", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    return c.json(await privacySearch(db, user.workspaceId, privacyEmail(c.req.query("email"))));
  });

  admin.get("/privacy/export", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const email = privacyEmail(c.req.query("email"));
    const data = await privacyExport(db, user.workspaceId, email);
    await audit(c, "privacy.export", { type: "person", label: email });
    return c.body(JSON.stringify(data, null, 2), 200, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="auskunft-${email.replace(/[^a-z0-9]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
    });
  });

  admin.post("/privacy/delete", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const body = (await json(c)) as { email?: unknown; confirm?: unknown };
    const email = privacyEmail(body.email);
    if (body.confirm !== email) throw new HttpError(400, uiText("Zur Bestätigung die E-Mail-Adresse noch einmal angeben."));
    await audit(c, "privacy.delete", { type: "person", label: email });
    return c.json({ ok: true, ...(await privacyDelete(db, user.workspaceId, email, (k) => storage.remove(k))) });
  });

  /* ------------------------- API-Schlüssel ------------------------- */

  admin.get("/api-keys", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const rows = await db
      .select({
        id: schema.apiKeys.id,
        name: schema.apiKeys.name,
        prefix: schema.apiKeys.prefix,
        scope: schema.apiKeys.scope,
        lastUsedAt: schema.apiKeys.lastUsedAt,
        createdAt: schema.apiKeys.createdAt,
      })
      .from(schema.apiKeys)
      .where(eq(schema.apiKeys.workspaceId, user.workspaceId))
      .orderBy(desc(schema.apiKeys.createdAt));
    return c.json(rows);
  });

  admin.post("/api-keys", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const body = z.object({ name: z.string().trim().min(1).max(100), scope: z.enum(["read", "write"]).default("read") }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Name angeben"));
    const k = newApiKey();
    const id = newId();
    await db.insert(schema.apiKeys).values({ id, workspaceId: user.workspaceId, name: body.data.name, prefix: k.prefix, keyHash: k.hash, scope: body.data.scope, createdBy: user.id });
    // Der Schlüssel wird nur dieses eine Mal im Klartext gezeigt.
    return c.json({ id, name: body.data.name, scope: body.data.scope, prefix: k.prefix, key: k.key }, 201);
  });

  admin.delete("/api-keys/:kid", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    await db.delete(schema.apiKeys).where(and(eq(schema.apiKeys.id, c.req.param("kid")), eq(schema.apiKeys.workspaceId, user.workspaceId)));
    return c.json({ ok: true });
  });

  /* ------------------------- Team & Konto ------------------------- */

  const Role = z.enum(["admin", "member"]);

  admin.get("/members", async (c) => {
    const user = c.get("user");
    const members = await db
      .select({ id: schema.users.id, email: schema.users.email, name: schema.users.name, role: schema.memberships.role })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(eq(schema.memberships.workspaceId, user.workspaceId))
      .orderBy(schema.users.email);
    const invites =
      user.role === "admin"
        ? await db
            .select({ id: schema.invitations.id, email: schema.invitations.email, role: schema.invitations.role, expiresAt: schema.invitations.expiresAt })
            .from(schema.invitations)
            .where(and(eq(schema.invitations.workspaceId, user.workspaceId), sql`${schema.invitations.acceptedAt} is null`, sql`${schema.invitations.expiresAt} > now()`))
        : [];
    return c.json({ members, invites });
  });

  admin.post("/members/invite", rateLimit({ perMinute: 20, key: ipKey }), async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const body = z
      .object({ email: z.string().trim().toLowerCase().email(), role: Role.default("member"), rootLevel: z.enum(LEVELS).nullish(), groupIds: z.array(z.string().max(64)).max(50).default([]) })
      .safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Gültige E-Mail-Adresse angeben"));
    const [exists] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, body.data.email)).limit(1);
    if (exists) throw new HttpError(409, uiText("Diese Person hat schon ein Konto."));
    const token = randomBytes(24).toString("base64url");
    await db.insert(schema.invitations).values({
      id: sha256(token),
      workspaceId: user.workspaceId,
      email: body.data.email,
      role: body.data.role,
      rootLevel: body.data.rootLevel ?? null,
      groupIds: body.data.groupIds,
      invitedBy: user.id,
      expiresAt: new Date(Date.now() + 7 * 864e5),
    });
    await audit(c, "user.invite", { type: "user", label: body.data.email }, { role: body.data.role, rootLevel: body.data.rootLevel ?? null });
    const inviteUrl = `${config.PUBLIC_BASE_URL}/app/einladung#${token}`;
    let mailed = false;
    if (mailer?.configured) {
      await mailer.send({
        to: body.data.email,
        subject: uiText("Einladung zu Fobu"),
        text: uiText("Hallo,\n\n{0} lädt dich ein, gemeinsam Formulare in Fobu zu bearbeiten.\n\nKonto anlegen: {1}\n\nDer Link gilt 7 Tage.", user.name || user.email, inviteUrl),
        html: `<p>${uiText("Hallo,")}</p><p>${(user.name || user.email).replace(/[<>&]/g, "")} ${uiText("lädt dich ein, gemeinsam Formulare in Fobu zu bearbeiten.")}</p><p><a href="${inviteUrl}">${uiText("Konto anlegen")}</a></p><p style="color:#6b7280">${uiText("Der Link gilt 7 Tage.")}</p>`,
      });
      mailed = true;
    }
    return c.json({ ok: true, inviteUrl, mailed }, 201);
  });

  admin.delete("/members/invites/:id", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    await db.delete(schema.invitations).where(and(eq(schema.invitations.id, c.req.param("id")), eq(schema.invitations.workspaceId, user.workspaceId)));
    return c.json({ ok: true });
  });

  const otherOwners = async (workspaceId: string, exceptUserId: string) => {
    const rows = await db
      .select({ id: schema.memberships.userId })
      .from(schema.memberships)
      .where(and(eq(schema.memberships.workspaceId, workspaceId), eq(schema.memberships.role, "admin")));
    return rows.filter((r) => r.id !== exceptUserId).length;
  };

  admin.put("/members/:userId", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const body = z.object({ role: Role }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Rolle"));
    const target = c.req.param("userId");
    if (body.data.role !== "admin" && (await otherOwners(user.workspaceId, target)) === 0) throw new HttpError(409, uiText("Es muss mindestens einen Administrator geben."));
    await db
      .update(schema.memberships)
      .set({ role: body.data.role })
      .where(and(eq(schema.memberships.workspaceId, user.workspaceId), eq(schema.memberships.userId, target)));
    await audit(c, "user.role", { type: "user", id: target }, { role: body.data.role });
    return c.json({ ok: true });
  });

  admin.delete("/members/:userId", async (c) => {
    const user = c.get("user");
    ownerOnly(user);
    const target = c.req.param("userId");
    if (target === user.id) throw new HttpError(409, uiText("Du kannst dich nicht selbst entfernen."));
    const [m] = await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.workspaceId, user.workspaceId), eq(schema.memberships.userId, target)))
      .limit(1);
    if (!m) throw new HttpError(404, uiText("Nicht im Team"));
    // Konten gehören genau zu einem Arbeitsbereich – Entfernen löscht das Konto samt Sitzungen.
    const [gone] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, target));
    await db.delete(schema.grants).where(and(eq(schema.grants.subjectType, "user"), eq(schema.grants.subjectId, target)));
    await db.delete(schema.users).where(eq(schema.users.id, target));
    await audit(c, "user.delete", { type: "user", id: target, label: gone?.email });
    return c.json({ ok: true });
  });

  admin.post("/me/password", rateLimit({ perMinute: 10, key: ipKey }), async (c) => {
    const user = c.get("user");
    const body = z.object({ current: z.string().min(1), next: z.string().min(10, uiText("Das neue Passwort braucht mindestens 10 Zeichen")).max(500) }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
    const [row] = await db.select().from(schema.users).where(eq(schema.users.id, user.id));
    if (!row || !(await verifyPassword(body.data.current, row.passwordHash))) throw new HttpError(403, uiText("Das aktuelle Passwort stimmt nicht."));
    await db
      .update(schema.users)
      .set({ passwordHash: await hashPassword(body.data.next) })
      .where(eq(schema.users.id, user.id));
    // Alle anderen Sitzungen beenden, diese neu anlegen.
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
    await createSession(c, db, config, user.id);
    return c.json({ ok: true });
  });
}
