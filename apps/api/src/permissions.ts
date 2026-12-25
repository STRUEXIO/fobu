import { uiText } from "./uiLanguage";
import { and, eq, inArray, or } from "drizzle-orm";
import type { SessionUser } from "./auth";
import { type Db, schema } from "./db/client";
import { HttpError } from "./services";

/** Stufen in aufsteigender Reihenfolge. */
export const LEVELS = ["view", "responses", "edit", "manage"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABELS: Record<Level, string> = { view: "Ansehen", responses: "Antworten", edit: "Bearbeiten", manage: "Verwalten" };
export const isLevel = (v: unknown): v is Level => typeof v === "string" && (LEVELS as readonly string[]).includes(v);
export const rank = (l: Level | null | undefined) => (l ? LEVELS.indexOf(l) : -1);
const max = (a: Level | null, b: Level | null): Level | null => (rank(a) >= rank(b) ? a : b);
const min = (a: Level | null, b: Level | null): Level | null => (rank(a) <= rank(b) ? a : b);

export interface AccessContext {
  isAdmin: boolean;
  userId: string;
  /** Obergrenze für API-Schlüssel */
  cap: Level | null;
  rootLevel: Level | null;
  folderGrants: Map<string, Level>;
  formGrants: Map<string, Level>;
  parentOf: Map<string, string | null>;
  /** Dateibibliothek */
  assetFolderGrants: Map<string, Level>;
  assetParentOf: Map<string, string | null>;
  assetFolderCreator: Map<string, string | null>;
  /** Empfängerlisten */
  listGrants: Map<string, Level>;
}

/** Lädt alles, was für Rechteentscheidungen einer Person nötig ist (klein: eigene Freigaben + Ordnerbaum). */
export async function loadAccess(db: Db, user: SessionUser & { cap?: Level }): Promise<AccessContext> {
  const groupRows = await db.select({ id: schema.groupMembers.groupId }).from(schema.groupMembers).where(eq(schema.groupMembers.userId, user.id));
  const subjects = [and(eq(schema.grants.subjectType, "user"), eq(schema.grants.subjectId, user.id))];
  if (groupRows.length) subjects.push(and(eq(schema.grants.subjectType, "group"), inArray(schema.grants.subjectId, groupRows.map((g) => g.id))));
  const rows = await db.select().from(schema.grants).where(and(eq(schema.grants.workspaceId, user.workspaceId), or(...subjects)));
  const folders = await db.select({ id: schema.folders.id, parentId: schema.folders.parentId }).from(schema.folders).where(eq(schema.folders.workspaceId, user.workspaceId));
  const assetFolders = await db
    .select({ id: schema.assetFolders.id, parentId: schema.assetFolders.parentId, createdBy: schema.assetFolders.createdBy })
    .from(schema.assetFolders)
    .where(eq(schema.assetFolders.workspaceId, user.workspaceId));
  const ctx: AccessContext = {
    isAdmin: user.role === "admin",
    userId: user.id,
    cap: user.cap ?? null,
    rootLevel: null,
    folderGrants: new Map(),
    formGrants: new Map(),
    parentOf: new Map(folders.map((f) => [f.id, f.parentId])),
    assetFolderGrants: new Map(),
    assetParentOf: new Map(assetFolders.map((f) => [f.id, f.parentId])),
    assetFolderCreator: new Map(assetFolders.map((f) => [f.id, f.createdBy])),
    listGrants: new Map(),
  };
  for (const g of rows) {
    if (!isLevel(g.level)) continue;
    if (g.resourceType === "root") ctx.rootLevel = max(ctx.rootLevel, g.level);
    else if (g.resourceType === "folder") ctx.folderGrants.set(g.resourceId, max(ctx.folderGrants.get(g.resourceId) ?? null, g.level)!);
    else if (g.resourceType === "form") ctx.formGrants.set(g.resourceId, max(ctx.formGrants.get(g.resourceId) ?? null, g.level)!);
    else if (g.resourceType === "asset_folder") ctx.assetFolderGrants.set(g.resourceId, max(ctx.assetFolderGrants.get(g.resourceId) ?? null, g.level)!);
    else if (g.resourceType === "recipient_list") ctx.listGrants.set(g.resourceId, max(ctx.listGrants.get(g.resourceId) ?? null, g.level)!);
  }
  return ctx;
}

const capped = (ctx: AccessContext, l: Level | null) => (ctx.cap ? min(l, ctx.cap) : l);

/** Recht an einem Ordner: eigene Freigaben auf dem Ordner, allen Elternordnern und „alle Formulare“. */
export function folderLevel(ctx: AccessContext, folderId: string | null): Level | null {
  if (ctx.isAdmin) return capped(ctx, "manage");
  let l = ctx.rootLevel;
  const seen = new Set<string>();
  for (let f = folderId; f && !seen.has(f); f = ctx.parentOf.get(f) ?? null) {
    seen.add(f);
    l = max(l, ctx.folderGrants.get(f) ?? null);
  }
  return capped(ctx, l);
}

export function formLevel(ctx: AccessContext, form: { id: string; folderId: string | null; createdBy: string | null }): Level | null {
  if (ctx.isAdmin || (form.createdBy && form.createdBy === ctx.userId)) return capped(ctx, "manage");
  return capped(ctx, max(folderLevel(ctx, form.folderId), ctx.formGrants.get(form.id) ?? null));
}

/** Ordner, die jemand sehen soll: mit eigenem Recht oder als Weg zu Freigegebenem. */
export function visibleFolderIds(ctx: AccessContext, allFolderIds: string[], visibleFormFolders: Array<string | null>): Set<string> {
  const out = new Set<string>();
  for (const id of allFolderIds) if (folderLevel(ctx, id)) out.add(id);
  const addChain = (id: string | null) => {
    for (let f = id; f && !out.has(f); f = ctx.parentOf.get(f) ?? null) out.add(f);
  };
  for (const id of ctx.folderGrants.keys()) addChain(id);
  for (const id of visibleFormFolders) addChain(id);
  return out;
}

export function requireLevel(have: Level | null, need: Level, what = "dieses Formular", hideMissing = true) {
  if (!have && hideMissing) throw new HttpError(404, uiText("Nicht gefunden"));
  if (rank(have) < rank(need)) throw new HttpError(403, uiText("Dafür fehlt dir das Recht „{0}“ für {1}.", LEVEL_LABELS[need], what));
}

/*
 * Dateibibliothek: Die oberste Ebene ist für alle gemeinsam (alle sehen und verwenden, alle laden hoch).
 * Ordner sind privat, bis sie freigegeben werden; wer einen Ordner anlegt, verwaltet ihn.
 */
export function assetFolderLevel(ctx: AccessContext, folderId: string | null): Level | null {
  if (ctx.isAdmin) return capped(ctx, "manage");
  if (!folderId) return capped(ctx, "edit");
  let l: Level | null = null;
  const seen = new Set<string>();
  for (let f: string | null = folderId; f && !seen.has(f); f = ctx.assetParentOf.get(f) ?? null) {
    seen.add(f);
    if (ctx.assetFolderCreator.get(f) === ctx.userId) return capped(ctx, "manage");
    l = max(l, ctx.assetFolderGrants.get(f) ?? null);
  }
  return capped(ctx, l);
}

export function assetLevel(ctx: AccessContext, a: { folderId: string | null; createdBy: string | null }): Level | null {
  if (ctx.isAdmin || (a.createdBy && a.createdBy === ctx.userId)) return capped(ctx, "manage");
  if (!a.folderId) return capped(ctx, "view");
  return assetFolderLevel(ctx, a.folderId);
}

export function visibleAssetFolderIds(ctx: AccessContext): Set<string> {
  const out = new Set<string>();
  for (const id of ctx.assetParentOf.keys()) {
    if (!assetFolderLevel(ctx, id)) continue;
    for (let f: string | null = id; f && !out.has(f); f = ctx.assetParentOf.get(f) ?? null) out.add(f);
  }
  return out;
}

/*
 * Empfängerlisten: privat, bis sie freigegeben werden; wer eine Liste anlegt, verwaltet sie.
 * Ansehen = Adressen sehen und für Einladungen nutzen, Bearbeiten = Adressen ändern, Verwalten = Einstellungen, Freigaben, Löschen.
 */
export function listLevel(ctx: AccessContext, list: { id: string; createdBy: string | null }): Level | null {
  if (ctx.isAdmin || (list.createdBy && list.createdBy === ctx.userId)) return capped(ctx, "manage");
  return capped(ctx, ctx.listGrants.get(list.id) ?? null);
}
