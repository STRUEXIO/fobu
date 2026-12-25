import { uiText } from "../uiLanguage";
import { and, eq, isNull } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { type Env, json, type RouteCtx } from "./shared";
import { assetFolderLevel, folderLevel, formLevel, LEVELS, listLevel, requireLevel, visibleFolderIds } from "../permissions";
import { type Db, schema } from "../db/client";
import { newId } from "../ids";
import { HttpError } from "../services";
import type { AccessContext } from "../permissions";

/** Ordner im eigenen Arbeitsbereich laden (sonst 404). */
export const folderFinder = (db: Db) => async (c: Context<Env>, id: string) => {
  const [f] = await db.select().from(schema.folders).where(and(eq(schema.folders.id, id), eq(schema.folders.workspaceId, c.get("user").workspaceId))).limit(1);
  if (!f) throw new HttpError(404, uiText("Ordner nicht gefunden"));
  return f;
};

/*
 * Ordner und Freigaben: Ordner anlegen/umbenennen/löschen, Formulare einsortieren, Rechte für Personen und Gruppen.
 */
export function registerAccessRoutes(admin: Hono<Env>, ctx: RouteCtx & { accessOf: (c: Context<Env>) => Promise<AccessContext> }) {
  const { db, audit, accessOf, formFor } = ctx;
    /* ------------------------- Ordner ------------------------- */

    /** Ordner laden (gehört zum Arbeitsbereich?). */
    const folderFor = folderFinder(db);

    admin.get("/folders", async (c) => {
      const user = c.get("user");
      const a = await accessOf(c);
      const all = await db.select().from(schema.folders).where(eq(schema.folders.workspaceId, user.workspaceId)).orderBy(schema.folders.name);
      const forms = await db.select({ id: schema.forms.id, folderId: schema.forms.folderId, createdBy: schema.forms.createdBy }).from(schema.forms).where(eq(schema.forms.workspaceId, user.workspaceId));
      const formFolders = forms.filter((f) => formLevel(a, f)).map((f) => f.folderId);
      const visible = visibleFolderIds(a, all.map((f) => f.id), formFolders);
      return c.json({
        rootAccess: folderLevel(a, null),
        folders: all.filter((f) => visible.has(f.id)).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId && visible.has(f.parentId) ? f.parentId : null, access: folderLevel(a, f.id) })),
      });
    });

    admin.post("/folders", async (c) => {
      const user = c.get("user");
      const body = z.object({ name: z.string().trim().min(1).max(120), parentId: z.string().max(64).nullish() }).safeParse(await json(c));
      if (!body.success) throw new HttpError(400, uiText("Name fehlt"));
      const parentId = body.data.parentId ?? null;
      if (parentId) await folderFor(c, parentId);
      requireLevel(folderLevel(await accessOf(c), parentId), "manage", parentId ? uiText("diesen Ordner") : uiText("die oberste Ebene"), false);
      const row = { id: newId(), workspaceId: user.workspaceId, parentId, name: body.data.name, createdBy: user.id };
      await db.insert(schema.folders).values(row);
      // Wer einen Ordner anlegt, verwaltet ihn.
      if (user.role !== "admin") await db.insert(schema.grants).values({ id: newId(), workspaceId: user.workspaceId, resourceType: "folder", resourceId: row.id, subjectType: "user", subjectId: user.id, level: "manage" });
      await audit(c, "folder.create", { type: "folder", id: row.id, label: row.name });
      return c.json(row, 201);
    });

    admin.put("/folders/:fid", async (c) => {
      const f = await folderFor(c, c.req.param("fid"));
      const a = await accessOf(c);
      requireLevel(folderLevel(a, f.id), "manage", uiText("diesen Ordner"));
      const body = z.object({ name: z.string().trim().min(1).max(120).optional(), parentId: z.string().max(64).nullish() }).safeParse(await json(c));
      if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
      const patch: { name?: string; parentId?: string | null } = {};
      if (body.data.name) patch.name = body.data.name;
      if (body.data.parentId !== undefined) {
        const target = body.data.parentId ?? null;
        if (target) await folderFor(c, target);
        // Keine Schleifen: Ziel darf nicht der Ordner selbst oder ein Unterordner sein.
        for (let p: string | null = target; p; p = a.parentOf.get(p) ?? null) if (p === f.id) throw new HttpError(409, uiText("Ein Ordner kann nicht in sich selbst verschoben werden."));
        requireLevel(folderLevel(a, target), "manage", uiText("den Zielordner"));
        patch.parentId = target;
      }
      await db.update(schema.folders).set(patch).where(eq(schema.folders.id, f.id));
      await audit(c, "folder.update", { type: "folder", id: f.id, label: patch.name ?? f.name }, patch);
      return c.json({ ok: true });
    });

    /** Ordner löschen: Inhalt (Formulare, Unterordner) wandert eine Ebene nach oben. */
    admin.delete("/folders/:fid", async (c) => {
      const f = await folderFor(c, c.req.param("fid"));
      requireLevel(folderLevel(await accessOf(c), f.id), "manage", uiText("diesen Ordner"));
      await db.transaction(async (tx) => {
        await tx.update(schema.forms).set({ folderId: f.parentId }).where(eq(schema.forms.folderId, f.id));
        await tx.update(schema.folders).set({ parentId: f.parentId }).where(eq(schema.folders.parentId, f.id));
        await tx.delete(schema.grants).where(and(eq(schema.grants.resourceType, "folder"), eq(schema.grants.resourceId, f.id)));
        await tx.delete(schema.folders).where(eq(schema.folders.id, f.id));
      });
      await audit(c, "folder.delete", { type: "folder", id: f.id, label: f.name });
      return c.json({ ok: true });
    });

    /** Formular in einen Ordner verschieben. */
    admin.put("/forms/:id/folder", async (c) => {
      const form = await formFor(c, "manage");
      const target = ((await json(c)) as { folderId?: string | null })?.folderId ?? null;
      if (target) await folderFor(c, target);
      requireLevel(folderLevel(await accessOf(c), target), "edit", target ? uiText("den Zielordner") : uiText("die oberste Ebene"), false);
      await db.update(schema.forms).set({ folderId: target }).where(eq(schema.forms.id, form.id));
      await audit(c, "form.move", { type: "form", id: form.id, label: form.title }, { folderId: target });
      return c.json({ ok: true });
    });

    /* ------------------------- Freigaben ------------------------- */

    /** Wer darf an dieser Stelle was? Inklusive geerbter Freigaben (zur Anzeige). */
    const resourceCheck = async (c: Context<Env>, type: string, id: string) => {
      const a = await accessOf(c);
      if (type === "root") {
        if (!a.isAdmin) throw new HttpError(403, uiText("Freigaben für alle Formulare setzen nur Administratoren."));
        return { label: uiText("Alle Formulare"), chain: [] as string[] };
      }
      if (type === "folder") {
        const f = await folderFor(c, id);
        requireLevel(folderLevel(a, f.id), "manage", uiText("diesen Ordner"));
        const chain: string[] = [];
        for (let p = f.parentId; p; p = a.parentOf.get(p) ?? null) chain.push(p);
        return { label: f.name, chain };
      }
      if (type === "asset_folder") {
        const [f] = await db.select().from(schema.assetFolders).where(and(eq(schema.assetFolders.id, id), eq(schema.assetFolders.workspaceId, c.get("user").workspaceId))).limit(1);
        if (!f) throw new HttpError(404, uiText("Ordner nicht gefunden"));
        requireLevel(assetFolderLevel(a, f.id), "manage", uiText("diesen Ordner"));
        const chain: string[] = [];
        for (let p = f.parentId; p; p = a.assetParentOf.get(p) ?? null) chain.push(p);
        return { label: f.name, chain };
      }
      if (type === "recipient_list") {
        const [l] = await db.select().from(schema.recipientLists).where(and(eq(schema.recipientLists.id, id), eq(schema.recipientLists.workspaceId, c.get("user").workspaceId))).limit(1);
        if (!l) throw new HttpError(404, uiText("Liste nicht gefunden"));
        requireLevel(listLevel(a, l), "manage", uiText("diese Empfängerliste"));
        return { label: l.name, chain: [] as string[] };
      }
      if (type === "form") {
        const form = await formFor(c, "manage", id);
        const chain: string[] = [];
        for (let p = form.folderId; p; p = a.parentOf.get(p) ?? null) chain.push(p);
        return { label: form.title, chain };
      }
      throw new HttpError(400, uiText("Unbekannter Bereich"));
    };

    const subjectLabels = async (workspaceId: string) => {
      const users = await db
        .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
        .from(schema.users)
        .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id))
        .where(eq(schema.memberships.workspaceId, workspaceId));
      const groups = await db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups).where(eq(schema.groups.workspaceId, workspaceId));
      return new Map<string, string>([...users.map((u) => [`user:${u.id}`, u.name || u.email] as const), ...groups.map((g) => [`group:${g.id}`, g.name] as const)]);
    };

    admin.get("/grants", async (c) => {
      const user = c.get("user");
      const type = c.req.query("type") ?? "";
      const id = type === "root" ? user.workspaceId : (c.req.query("id") ?? "");
      const { chain } = await resourceCheck(c, type, id);
      const labels = await subjectLabels(user.workspaceId);
      const folderNames = new Map((await db.select({ id: schema.folders.id, name: schema.folders.name }).from(schema.folders).where(eq(schema.folders.workspaceId, user.workspaceId))).map((f) => [f.id, f.name]));
      const rows = await db.select().from(schema.grants).where(eq(schema.grants.workspaceId, user.workspaceId));
      const view = (g: (typeof rows)[number], from: string | null) => ({ id: g.id, subjectType: g.subjectType, subjectId: g.subjectId, subjectLabel: labels.get(`${g.subjectType}:${g.subjectId}`) ?? uiText("(gelöscht)"), level: g.level, inheritedFrom: from });
      const direct = rows.filter((g) => g.resourceType === type && g.resourceId === id).map((g) => view(g, null));
      const assetNames = new Map((await db.select({ id: schema.assetFolders.id, name: schema.assetFolders.name }).from(schema.assetFolders).where(eq(schema.assetFolders.workspaceId, user.workspaceId))).map((f) => [f.id, f.name]));
      const inherited =
        type === "root"
          ? []
          : type === "recipient_list"
            ? []
            : type === "asset_folder"
            ? rows.filter((g) => g.resourceType === "asset_folder" && chain.includes(g.resourceId)).map((g) => view(g, uiText("Ordner „{0}“", assetNames.get(g.resourceId) ?? "")))
            : [
                ...rows.filter((g) => g.resourceType === "folder" && chain.includes(g.resourceId)).map((g) => view(g, uiText("Ordner „{0}“", folderNames.get(g.resourceId) ?? ""))),
                ...rows.filter((g) => g.resourceType === "root").map((g) => view(g, uiText("Alle Formulare"))),
              ];
      return c.json({ direct, inherited });
    });

    admin.put("/grants", async (c) => {
      const user = c.get("user");
      const body = z
        .object({ type: z.enum(["root", "folder", "form", "asset_folder", "recipient_list"]), id: z.string().max(64).optional(), subjectType: z.enum(["user", "group"]), subjectId: z.string().max(64), level: z.enum(LEVELS).nullable() })
        .safeParse(await json(c));
      if (!body.success) throw new HttpError(400, uiText("Ungültige Freigabe"));
      const d = body.data;
      const resourceId = d.type === "root" ? user.workspaceId : (d.id ?? "");
      const { label } = await resourceCheck(c, d.type, resourceId);
      const labels = await subjectLabels(user.workspaceId);
      if (!labels.has(`${d.subjectType}:${d.subjectId}`)) throw new HttpError(404, uiText("Person oder Gruppe nicht gefunden"));
      const match = and(eq(schema.grants.resourceType, d.type), eq(schema.grants.resourceId, resourceId), eq(schema.grants.subjectType, d.subjectType), eq(schema.grants.subjectId, d.subjectId));
      if (d.level === null) await db.delete(schema.grants).where(match);
      else
        await db
          .insert(schema.grants)
          .values({ id: newId(), workspaceId: user.workspaceId, resourceType: d.type, resourceId, subjectType: d.subjectType, subjectId: d.subjectId, level: d.level })
          .onConflictDoUpdate({ target: [schema.grants.resourceType, schema.grants.resourceId, schema.grants.subjectType, schema.grants.subjectId], set: { level: d.level } });
      await audit(c, d.level ? "grant.set" : "grant.remove", { type: d.type, id: resourceId, label }, { subject: labels.get(`${d.subjectType}:${d.subjectId}`), level: d.level });
      return c.json({ ok: true });
    });

    /** Personen und Gruppen für die Freigabe-Auswahl. */
    admin.get("/directory", async (c) => {
      const user = c.get("user");
      const users = await db
        .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
        .from(schema.users)
        .innerJoin(schema.memberships, eq(schema.memberships.userId, schema.users.id))
        .where(and(eq(schema.memberships.workspaceId, user.workspaceId), isNull(schema.users.disabledAt)))
        .orderBy(schema.users.name);
      const groups = await db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups).where(eq(schema.groups.workspaceId, user.workspaceId)).orderBy(schema.groups.name);
      return c.json({ users, groups });
    });
}
