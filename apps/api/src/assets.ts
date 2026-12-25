import { uiText } from "./uiLanguage";
import { randomBytes } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { SessionUser } from "./auth";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import { type AccessContext, assetFolderLevel, assetLevel, type Level, rank, requireLevel, visibleAssetFolderIds } from "./permissions";
import { HttpError } from "./services";
import type { Storage } from "./storage";

/** Erlaubte Dateitypen der Bibliothek: Bilder, PDF, Office/Text-Dokumente, Schriften. */
const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  txt: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};
export const MAX_ASSET_BYTES = 25 * 1024 * 1024;
/** Videos dürfen größer sein (nginx im Image erlaubt 110 MB je Anfrage). */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const isVideoExt = (e: string) => ["mp4", "m4v", "mov", "webm"].includes(e);
const ext = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "").toLowerCase();
export const assetKind = (mime: string) =>
  mime.startsWith("image/") ? "image" : mime === "application/pdf" ? "pdf" : mime.startsWith("font/") ? "font" : mime.startsWith("video/") ? "video" : "document";

/** Prüft den Dateiinhalt grob gegen die Endung (Magic Bytes) – keine ausführbaren Dateien unter falschem Namen. */
function sniffOk(e: string, b: Uint8Array) {
  const s = (n: number) => String.fromCharCode(...b.slice(0, n));
  switch (e) {
    case "png":
      return b[0] === 0x89 && s(4).slice(1) === "PNG";
    case "jpg":
    case "jpeg":
      return b[0] === 0xff && b[1] === 0xd8;
    case "gif":
      return s(3) === "GIF";
    case "webp":
      return s(4) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP";
    case "avif":
      return String.fromCharCode(...b.slice(4, 8)) === "ftyp";
    case "pdf":
      return s(5) === "%PDF-";
    case "mp4":
    case "m4v":
    case "mov":
      return ["ftyp", "moov", "wide", "free", "mdat"].includes(String.fromCharCode(...b.slice(4, 8)));
    case "webm":
      return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    case "docx":
    case "xlsx":
    case "pptx":
    case "odt":
    case "ods":
      return b[0] === 0x50 && b[1] === 0x4b;
    case "svg": {
      const head = new TextDecoder().decode(b.slice(0, 2048)).toLowerCase();
      return head.includes("<svg") && !head.includes("<script");
    }
    default:
      return true;
  }
}

/**
 * Vorschaubild (vom Browser erzeugt) prüfen und ablegen. Das Format steckt im Schlüssel,
 * damit es mit dem richtigen Content-Type ausgeliefert wird („.thumb“ = WebP, ältere Dateien).
 */
async function storeThumb(storage: Storage, storageKey: string, thumb: unknown): Promise<string | null> {
  if (!(thumb instanceof File) || thumb.size === 0 || thumb.size >= 512 * 1024) return null;
  const tb = new Uint8Array(await thumb.arrayBuffer());
  const suffix = sniffOk("webp", tb) ? "" : sniffOk("png", tb) ? ".png" : sniffOk("jpg", tb) ? ".jpg" : null;
  if (suffix === null) return null;
  const key = `${storageKey}.thumb${suffix}`;
  await storage.put(key, tb);
  return key;
}
const thumbType = (key: string) => (key.endsWith(".png") ? "image/png" : key.endsWith(".jpg") ? "image/jpeg" : "image/webp");

/** Unterhalb dieser Größe erzeugt der Browser keine Web-Fassung (gleiche Grenze wie im Builder). */
export const WEB_MIN_BYTES = 300 * 1024;
const webable = (mime: string) => /^image\/(png|jpeg|webp|avif)$/.test(mime);

/**
 * Web-Fassung großer Bilder (vom Browser verkleinert) prüfen und ablegen – Formulare bekommen sie statt des Originals.
 * Ergebnis: Schlüssel und Größe; "" = geprüft, das Original genügt; undefined = nichts mitgeschickt.
 */
async function storeWeb(storage: Storage, storageKey: string, originalSize: number, mime: string, web: unknown, checked: unknown): Promise<{ webKey: string; webSize: number | null } | undefined> {
  if (!webable(mime)) return undefined;
  if (web instanceof File && web.size > 0 && web.size < originalSize && web.size <= MAX_ASSET_BYTES) {
    const b = new Uint8Array(await web.arrayBuffer());
    const suffix = sniffOk("webp", b) ? ".webp" : sniffOk("png", b) ? ".png" : sniffOk("jpg", b) ? ".jpg" : null;
    if (suffix) {
      const key = `${storageKey}.web${suffix}`;
      await storage.put(key, b);
      return { webKey: key, webSize: b.length };
    }
  }
  return checked === "1" ? { webKey: "", webSize: null } : undefined;
}
const webType = (key: string) => (key.endsWith(".png") ? "image/png" : key.endsWith(".jpg") ? "image/jpeg" : "image/webp");

export const publicAssetUrl = (token: string, fileName: string) => `/api/v1/public/assets/${token}/${encodeURIComponent(fileName)}`;

type Env = { Variables: { user: SessionUser; acl?: Promise<AccessContext> } };
interface Deps {
  db: Db;
  storage: Storage;
  accessOf: (c: Context<Env>) => Promise<AccessContext>;
  audit: (c: Context<Env>, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown) => Promise<void>;
  json: (c: Context<Env>) => Promise<unknown>;
}

export function registerAssetRoutes(admin: Hono<Env>, d: Deps) {
  const { db, storage, accessOf, audit, json } = d;

  const view = (a: typeof schema.assets.$inferSelect, access: Level | null) => ({
    id: a.id,
    folderId: a.folderId,
    name: a.name,
    fileName: a.fileName,
    mime: a.mime,
    kind: assetKind(a.mime),
    size: a.size,
    width: a.width,
    height: a.height,
    categories: a.categories as string[],
    url: publicAssetUrl(a.publicToken, a.fileName),
    thumbUrl: a.thumbKey ? `/api/v1/public/assets/${a.publicToken}/thumb` : null,
    webSize: a.webKey ? a.webSize : null,
    webChecked: a.webKey !== null || !webable(a.mime) || a.size <= WEB_MIN_BYTES,
    createdAt: a.createdAt,
    createdBy: a.createdBy,
    access,
  });

  const loadAsset = async (c: Context<Env>, need: Level) => {
    const [a] = await db.select().from(schema.assets).where(and(eq(schema.assets.id, c.req.param("aid")!), eq(schema.assets.workspaceId, c.get("user").workspaceId))).limit(1);
    if (!a) throw new HttpError(404, uiText("Datei nicht gefunden"));
    requireLevel(assetLevel(await accessOf(c), a), need, uiText("diese Datei"));
    return a;
  };
  const loadFolder = async (c: Context<Env>, id: string) => {
    const [f] = await db.select().from(schema.assetFolders).where(and(eq(schema.assetFolders.id, id), eq(schema.assetFolders.workspaceId, c.get("user").workspaceId))).limit(1);
    if (!f) throw new HttpError(404, uiText("Ordner nicht gefunden"));
    return f;
  };

  /* --------- Ordner --------- */
  admin.get("/asset-folders", async (c) => {
    const a = await accessOf(c);
    const all = await db.select().from(schema.assetFolders).where(eq(schema.assetFolders.workspaceId, c.get("user").workspaceId)).orderBy(schema.assetFolders.name);
    const visible = visibleAssetFolderIds(a);
    return c.json(all.filter((f) => a.isAdmin || visible.has(f.id)).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId, access: assetFolderLevel(a, f.id) })));
  });

  admin.post("/asset-folders", async (c) => {
    const user = c.get("user");
    const body = z.object({ name: z.string().trim().min(1).max(120), parentId: z.string().max(64).nullish() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Name fehlt"));
    const parentId = body.data.parentId ?? null;
    if (parentId) {
      await loadFolder(c, parentId);
      requireLevel(assetFolderLevel(await accessOf(c), parentId), "manage", uiText("diesen Ordner"), false);
    }
    const row = { id: newId(), workspaceId: user.workspaceId, parentId, name: body.data.name, createdBy: user.id };
    await db.insert(schema.assetFolders).values(row);
    await audit(c, "asset_folder.create", { type: "asset_folder", id: row.id, label: row.name });
    return c.json(row, 201);
  });

  admin.put("/asset-folders/:fid", async (c) => {
    const f = await loadFolder(c, c.req.param("fid"));
    const a = await accessOf(c);
    requireLevel(assetFolderLevel(a, f.id), "manage", uiText("diesen Ordner"));
    const body = z.object({ name: z.string().trim().min(1).max(120).optional(), parentId: z.string().max(64).nullish() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    const patch: { name?: string; parentId?: string | null } = {};
    if (body.data.name) patch.name = body.data.name;
    if (body.data.parentId !== undefined) {
      const target = body.data.parentId ?? null;
      if (target) {
        await loadFolder(c, target);
        for (let p: string | null = target; p; p = a.assetParentOf.get(p) ?? null) if (p === f.id) throw new HttpError(409, uiText("Ein Ordner kann nicht in sich selbst verschoben werden."));
        requireLevel(assetFolderLevel(a, target), "manage", uiText("den Zielordner"), false);
      }
      patch.parentId = target;
    }
    await db.update(schema.assetFolders).set(patch).where(eq(schema.assetFolders.id, f.id));
    return c.json({ ok: true });
  });

  admin.delete("/asset-folders/:fid", async (c) => {
    const f = await loadFolder(c, c.req.param("fid"));
    requireLevel(assetFolderLevel(await accessOf(c), f.id), "manage", uiText("diesen Ordner"));
    await db.transaction(async (tx) => {
      await tx.update(schema.assets).set({ folderId: f.parentId }).where(eq(schema.assets.folderId, f.id));
      await tx.update(schema.assetFolders).set({ parentId: f.parentId }).where(eq(schema.assetFolders.parentId, f.id));
      await tx.delete(schema.grants).where(and(eq(schema.grants.resourceType, "asset_folder"), eq(schema.grants.resourceId, f.id)));
      await tx.delete(schema.assetFolders).where(eq(schema.assetFolders.id, f.id));
    });
    await audit(c, "asset_folder.delete", { type: "asset_folder", id: f.id, label: f.name });
    return c.json({ ok: true });
  });

  /* --------- Dateien --------- */
  admin.get("/assets", async (c) => {
    const a = await accessOf(c);
    const q = c.req.query();
    const rows = await db.select().from(schema.assets).where(eq(schema.assets.workspaceId, c.get("user").workspaceId)).orderBy(desc(schema.assets.createdAt));
    const term = (q.q ?? "").trim().toLowerCase();
    const items = [];
    const categories = new Map<string, number>();
    for (const r of rows) {
      const access = assetLevel(a, r);
      if (!access) continue;
      for (const cat of r.categories as string[]) categories.set(cat, (categories.get(cat) ?? 0) + 1);
      if (q.folder !== undefined && q.folder !== "all" && (r.folderId ?? "") !== q.folder) continue;
      if (q.kind && assetKind(r.mime) !== q.kind) continue;
      if (q.category && !(r.categories as string[]).includes(q.category)) continue;
      if (term && !`${r.name} ${r.fileName} ${(r.categories as string[]).join(" ")}`.toLowerCase().includes(term)) continue;
      items.push(view(r, access));
    }
    return c.json({ items, categories: [...categories].map(([name, count]) => ({ name, count })).sort((x, y) => x.name.localeCompare(y.name, "de")) });
  });

  admin.post("/assets", bodyLimit({ maxSize: MAX_VIDEO_BYTES + 2 * 1024 * 1024, onError: (c) => c.json({ ok: false, message: uiText("Datei zu groß (höchstens 25 MB, Videos 100 MB).") }, 413) }), async (c) => {
    const user = c.get("user");
    const data = await c.req.formData();
    const file = data.get("file");
    if (!(file instanceof File)) throw new HttpError(400, uiText("Datei fehlt"));
    const folderId = (data.get("folderId") as string | null) || null;
    if (folderId) await loadFolder(c, folderId);
    requireLevel(assetFolderLevel(await accessOf(c), folderId), "edit", folderId ? uiText("diesen Ordner") : uiText("die Bibliothek"), false);
    const fileName = file.name.replace(/[\\/\u0000-\u001f"]/g, "_").slice(0, 200) || "datei";
    const e = ext(fileName);
    const mime = TYPES[e];
    if (!mime) throw new HttpError(415, uiText("Dateityp „.{0}“ ist in der Bibliothek nicht erlaubt.", e || "?"));
    if (file.size > (isVideoExt(e) ? MAX_VIDEO_BYTES : MAX_ASSET_BYTES)) throw new HttpError(413, isVideoExt(e) ? uiText("Video zu groß (höchstens 100 MB).") : uiText("Datei zu groß (höchstens 25 MB)."));
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!sniffOk(e, bytes)) throw new HttpError(415, e === "svg" ? uiText("SVG-Dateien mit Skripten sind nicht erlaubt.") : uiText("Der Inhalt passt nicht zur Dateiendung."));
    const id = newId();
    const storageKey = `assets/${user.workspaceId}/${id}`;
    await storage.put(storageKey, bytes);
    // Vorschaubild erzeugt der Browser beim Hochladen (kein Bildverarbeitungs-Paket auf dem Server nötig).
    const thumbKey = await storeThumb(storage, storageKey, data.get("thumb"));
    const web = await storeWeb(storage, storageKey, file.size, mime, data.get("web"), data.get("webChecked"));
    const num = (k: string) => {
      const v = Number(data.get(k));
      return Number.isFinite(v) && v > 0 && v < 100000 ? Math.round(v) : null;
    };
    let categories: string[] = [];
    try {
      categories = cleanCategories(JSON.parse(String(data.get("categories") ?? "[]")));
    } catch {
      /* keine Kategorien */
    }
    const row = {
      id,
      workspaceId: user.workspaceId,
      folderId,
      name: String(data.get("name") || fileName.replace(/\.[^.]+$/, "")).slice(0, 200),
      fileName,
      mime,
      size: file.size,
      storageKey,
      thumbKey,
      ...(web ?? {}),
      width: num("width"),
      height: num("height"),
      categories,
      publicToken: randomBytes(18).toString("base64url"),
      createdBy: user.id,
    };
    await db.insert(schema.assets).values(row);
    await audit(c, "asset.upload", { type: "asset", id, label: fileName }, { size: file.size });
    const [saved] = await db.select().from(schema.assets).where(eq(schema.assets.id, id));
    return c.json(view(saved!, "manage"), 201);
  });

  /** Vorschaubild und Web-Fassung nachreichen (ältere Dateien oder wenn es beim Hochladen nicht geklappt hat). */
  admin.put("/assets/:aid/thumb", bodyLimit({ maxSize: MAX_ASSET_BYTES + 1024 * 1024, onError: (c) => c.json({ ok: false, message: uiText("Vorschaubild zu groß") }, 413) }), async (c) => {
    const a = await loadAsset(c, "edit");
    const data = await c.req.formData();
    const key = await storeThumb(storage, a.storageKey, data.get("thumb"));
    const web = a.webKey ? undefined : await storeWeb(storage, a.storageKey, a.size, a.mime, data.get("web"), data.get("webChecked"));
    if (!key && !web) throw new HttpError(415, uiText("Ungültiges Vorschaubild"));
    if (key && a.thumbKey && a.thumbKey !== key) await storage.remove(a.thumbKey).catch(() => {});
    const num = (k: string) => {
      const v = Number(data.get(k));
      return Number.isFinite(v) && v > 0 && v < 100000 ? Math.round(v) : null;
    };
    await db
      .update(schema.assets)
      .set({ ...(key ? { thumbKey: key } : {}), ...(web ?? {}), ...(num("width") && !a.width ? { width: num("width"), height: num("height") } : {}) })
      .where(eq(schema.assets.id, a.id));
    const [saved] = await db.select().from(schema.assets).where(eq(schema.assets.id, a.id));
    return c.json(view(saved!, "edit"));
  });

  admin.put("/assets/:aid", async (c) => {
    const a = await loadAsset(c, "edit");
    const body = z
      .object({ name: z.string().trim().min(1).max(200).optional(), categories: z.array(z.string()).max(30).optional(), folderId: z.string().max(64).nullish() })
      .safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    const patch: Partial<typeof schema.assets.$inferInsert> = { updatedAt: new Date() };
    if (body.data.name) patch.name = body.data.name;
    if (body.data.categories) patch.categories = cleanCategories(body.data.categories);
    if (body.data.folderId !== undefined) {
      const target = body.data.folderId ?? null;
      if (target) await loadFolder(c, target);
      requireLevel(assetFolderLevel(await accessOf(c), target), "edit", uiText("den Zielordner"), false);
      patch.folderId = target;
    }
    await db.update(schema.assets).set(patch).where(eq(schema.assets.id, a.id));
    return c.json({ ok: true });
  });

  /** Wo wird die Datei verwendet? (Entwürfe und veröffentlichte Formulare) */
  const usage = async (workspaceId: string, token: string) =>
    db
      .select({ id: schema.forms.id, title: schema.forms.title })
      .from(schema.forms)
      .where(and(eq(schema.forms.workspaceId, workspaceId), sql`(${schema.forms.draft}::text like ${"%" + token + "%"} or exists (select 1 from "form_versions" v where v."form_id" = "forms"."id" and v."id" = "forms"."published_version_id" and v."definition"::text like ${"%" + token + "%"}))`));

  admin.get("/assets/:aid/usage", async (c) => {
    const a = await loadAsset(c, "view");
    return c.json(await usage(a.workspaceId, a.publicToken));
  });

  admin.delete("/assets/:aid", async (c) => {
    const a = await loadAsset(c, "manage");
    const used = await usage(a.workspaceId, a.publicToken);
    if (used.length && c.req.query("force") !== "1") throw new HttpError(409, uiText("Wird noch verwendet in: {0}", used.map((u) => `„${u.title}“`).join(", ")), { ok: false, usedIn: used });
    await db.delete(schema.assets).where(eq(schema.assets.id, a.id));
    await storage.remove(a.storageKey).catch(() => {});
    if (a.thumbKey) await storage.remove(a.thumbKey).catch(() => {});
    if (a.webKey) await storage.remove(a.webKey).catch(() => {});
    await audit(c, "asset.delete", { type: "asset", id: a.id, label: a.fileName });
    return c.json({ ok: true });
  });


}

/** Öffentliche Auslieferung (für Formulare) – muss vor dem Einhängen der öffentlichen Routen registriert werden. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerPublicAssetRoutes(pub: Hono<any>, { db, storage }: { db: Db; storage: Storage }) {
  /* --------- Öffentliche Auslieferung (für Formulare) --------- */
  const serve = async (token: string, thumb: boolean, rangeHeader?: string, original = false) => {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) throw new HttpError(404, uiText("Nicht gefunden"));
    const [a] = await db.select().from(schema.assets).where(eq(schema.assets.publicToken, token)).limit(1);
    if (!a || (thumb && !a.thumbKey)) throw new HttpError(404, uiText("Nicht gefunden"));
    const kind = assetKind(a.mime);
    const inline = kind === "image" || kind === "pdf" || kind === "font" || kind === "video";
    const headers: Record<string, string> = {
      "Content-Type": thumb ? thumbType(a.thumbKey!) : a.mime,
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.fileName)}`,
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Access-Control-Allow-Origin": "*",
    };
    // SVG nie als aktives Dokument ausführen lassen.
    if (a.mime === "image/svg+xml" && !thumb) headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    if (thumb) return { status: 200 as const, body: storage.stream(a.thumbKey!), headers };
    // Große Bilder: verkleinerte Web-Fassung statt des Originals („?original=1“ liefert das Original).
    if (a.webKey && !original) {
      const type = webType(a.webKey);
      headers["Content-Type"] = type;
      headers["Content-Disposition"] = `inline; filename*=UTF-8''${encodeURIComponent(a.fileName.replace(/\.[^.]+$/, "") + "." + type.slice(6).replace("jpeg", "jpg"))}`;
      if (a.webSize) headers["Content-Length"] = String(a.webSize);
      return { status: 200 as const, body: storage.stream(a.webKey), headers };
    }
    headers["Accept-Ranges"] = "bytes";
    // Teilbereiche (Videos spulen; Safari spielt ohne Range gar nicht ab). Nur ein Bereich.
    const m = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null;
    if (m && (m[1] || m[2])) {
      const size = a.size;
      let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (!m[1]) end = size - 1;
      if (start >= size || start > end) return { status: 416 as const, body: null, headers: { ...headers, "Content-Range": `bytes */${size}` } };
      start = Math.max(0, start);
      headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
      headers["Content-Length"] = String(end - start + 1);
      return { status: 206 as const, body: storage.stream(a.storageKey, { start, end }), headers };
    }
    headers["Content-Length"] = String(a.size);
    return { status: 200 as const, body: storage.stream(a.storageKey), headers };
  };
  pub.get("/assets/:token/thumb", async (c) => {
    const r = await serve(c.req.param("token"), true);
    return c.body(r.body ?? "", r.status, r.headers);
  });
  pub.get("/assets/:token/:name?", async (c) => {
    const r = await serve(c.req.param("token"), false, c.req.header("range"), c.req.query("original") !== undefined);
    return c.body(r.body ?? "", r.status, r.headers);
  });
}

export function cleanCategories(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out = new Map<string, string>();
  for (const x of v) {
    if (typeof x !== "string") continue;
    const t = x.trim().replace(/\s+/g, " ").slice(0, 40);
    if (t && !out.has(t.toLowerCase())) out.set(t.toLowerCase(), t);
  }
  return [...out.values()].slice(0, 30);
}

export { rank };
