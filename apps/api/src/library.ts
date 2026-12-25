import { uiText } from "./uiLanguage";
import type { Context, Hono } from "hono";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { Block, Theme } from "@fobu/schema";
import { themeContrastWarnings } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import type { SessionUser } from "./auth";
import { HttpError, parseDefinition } from "./services";

/*
 * Wiederverwendung im Arbeitsbereich (Audit F11):
 * - Markenpakete: zentrale Gestaltung; Formulare sind entweder verknüpft (Änderungen am Paket
 *   lassen sich bewusst übernehmen) oder haben eine eigene Kopie.
 * - Eigene Vorlagen: Momentaufnahme eines Formulars; neue Formulare daraus sind immer Kopien.
 * - Bausteine: Seiten oder einzelne Fragen zum Einfügen (als Kopie).
 */

type Env = { Variables: { user: SessionUser } };
type Form = typeof schema.forms.$inferSelect;
type Level = "view" | "responses" | "edit" | "manage";
interface Deps {
  db: Db;
  formFor: (c: Context<Env>, need: Level) => Promise<Form>;
  audit: (c: Context<Env>, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown) => Promise<void>;
  json: (c: Context<Env>) => Promise<unknown>;
}

const Name = z.string().trim().min(1, "Name fehlt").max(80);

/** Wer darf ein gemeinsames Element ändern oder löschen? Wer es angelegt hat – oder Admins. */
function mayChange(user: SessionUser, createdBy: string | null) {
  if (user.cap && user.cap !== "manage") return false;
  return user.role === "admin" || createdBy === user.id;
}

/** Gestaltung eines Pakets prüfen: gültig und ausreichend kontrastreich. */
export function kitTheme(raw: unknown) {
  const parsed = Theme.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, uiText("Ungültige Gestaltung"));
  const { brandKitId: _ignored, ...theme } = parsed.data;
  const warnings = themeContrastWarnings(parsed.data);
  if (warnings.length) {
    const message = uiText("Zu wenig Kontrast: {0}. Markenpakete müssen gut lesbar sein.", warnings.map((w) => uiText("{0} ({1}:1, nötig {2}:1)", w.pair, w.ratio, w.required)).join(", "));
    throw new HttpError(400, message, { ok: false, message, warnings });
  }
  return theme;
}

const linkedTo = (kitId: string) => sql`${schema.forms.draft} -> 'theme' ->> 'brandKitId' = ${kitId}`;

/** Paket in alle verknüpften Formulare übernehmen: Entwurf und aktuelle veröffentlichte Fassung (nur die Gestaltung). */
export async function propagateKit(db: Db, workspaceId: string, kitId: string, theme: Record<string, unknown>) {
  const forms = await db
    .select({ id: schema.forms.id, draft: schema.forms.draft, publishedVersionId: schema.forms.publishedVersionId })
    .from(schema.forms)
    .where(and(eq(schema.forms.workspaceId, workspaceId), linkedTo(kitId)));
  const next = { ...theme, brandKitId: kitId };
  for (const f of forms) {
    await db
      .update(schema.forms)
      .set({ draft: { ...(f.draft as Record<string, unknown>), theme: next }, revision: sql`${schema.forms.revision} + 1`, updatedAt: new Date() })
      .where(eq(schema.forms.id, f.id));
    if (f.publishedVersionId) {
      const [v] = await db.select({ definition: schema.formVersions.definition }).from(schema.formVersions).where(eq(schema.formVersions.id, f.publishedVersionId));
      const vt = (v?.definition as { theme?: { brandKitId?: string } } | undefined)?.theme;
      // Nur, wenn auch die live-Fassung mit dem Paket veröffentlicht wurde.
      if (v && vt?.brandKitId === kitId) await db.update(schema.formVersions).set({ definition: { ...(v.definition as Record<string, unknown>), theme: next } }).where(eq(schema.formVersions.id, f.publishedVersionId));
    }
  }
  return forms.length;
}

export function registerLibraryRoutes(admin: Hono<Env>, d: Deps) {
  const { db, formFor, audit, json } = d;

  const kitFor = async (c: Context<Env>) => {
    const [k] = await db.select().from(schema.brandKits).where(and(eq(schema.brandKits.id, c.req.param("id")!), eq(schema.brandKits.workspaceId, c.get("user").workspaceId)));
    if (!k) throw new HttpError(404, uiText("Markenpaket nicht gefunden"));
    return k;
  };

  /* ---------- Markenpakete ---------- */

  admin.get("/brand-kits", async (c) => {
    const user = c.get("user");
    const kits = await db.select().from(schema.brandKits).where(eq(schema.brandKits.workspaceId, user.workspaceId)).orderBy(schema.brandKits.name);
    const counts = await db
      .select({ kit: sql<string>`${schema.forms.draft} -> 'theme' ->> 'brandKitId'`, n: sql<number>`count(*)::int` })
      .from(schema.forms)
      .where(and(eq(schema.forms.workspaceId, user.workspaceId), sql`${schema.forms.draft} -> 'theme' ->> 'brandKitId' is not null`))
      .groupBy(sql`1`);
    const n = new Map(counts.map((r) => [r.kit, Number(r.n)]));
    return c.json(kits.map((k) => ({ id: k.id, name: k.name, theme: k.theme, updatedAt: k.updatedAt, forms: n.get(k.id) ?? 0, canChange: mayChange(user, k.createdBy) })));
  });

  admin.post("/brand-kits", async (c) => {
    const user = c.get("user");
    if (user.cap && user.cap !== "manage" && user.cap !== "edit") throw new HttpError(403, uiText("Keine Berechtigung"));
    const body = z.object({ name: Name, theme: z.unknown() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
    const theme = kitTheme(body.data.theme);
    const row = { id: newId(), workspaceId: user.workspaceId, name: body.data.name, theme, createdBy: user.id };
    await db.insert(schema.brandKits).values(row);
    await audit(c, "brand_kit.create", { type: "brand_kit", id: row.id, label: row.name });
    return c.json({ id: row.id, name: row.name, theme, forms: 0, canChange: true }, 201);
  });

  admin.put("/brand-kits/:id", async (c) => {
    const user = c.get("user");
    const kit = await kitFor(c);
    if (!mayChange(user, kit.createdBy)) throw new HttpError(403, uiText("Nur wer das Paket angelegt hat oder Admins dürfen es ändern."));
    const body = z.object({ name: Name.optional(), theme: z.unknown().optional(), propagate: z.boolean().optional() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
    const theme = body.data.theme !== undefined ? kitTheme(body.data.theme) : (kit.theme as Record<string, unknown>);
    await db
      .update(schema.brandKits)
      .set({ name: body.data.name ?? kit.name, theme, updatedAt: new Date() })
      .where(eq(schema.brandKits.id, kit.id));
    const updated = body.data.propagate ? await propagateKit(db, user.workspaceId, kit.id, theme) : 0;
    await audit(c, "brand_kit.update", { type: "brand_kit", id: kit.id, label: body.data.name ?? kit.name }, { propagated: updated });
    return c.json({ ok: true, updated });
  });

  admin.delete("/brand-kits/:id", async (c) => {
    const user = c.get("user");
    const kit = await kitFor(c);
    if (!mayChange(user, kit.createdBy)) throw new HttpError(403, uiText("Nur wer das Paket angelegt hat oder Admins dürfen es löschen."));
    // Verknüpfte Formulare behalten die Gestaltung als eigene Kopie.
    await db
      .update(schema.forms)
      .set({ draft: sql`jsonb_set(${schema.forms.draft}, '{theme}', (${schema.forms.draft} -> 'theme') - 'brandKitId')`, revision: sql`${schema.forms.revision} + 1` })
      .where(and(eq(schema.forms.workspaceId, user.workspaceId), linkedTo(kit.id)));
    await db.delete(schema.brandKits).where(eq(schema.brandKits.id, kit.id));
    await audit(c, "brand_kit.delete", { type: "brand_kit", id: kit.id, label: kit.name });
    return c.json({ ok: true });
  });

  /* ---------- Eigene Vorlagen ---------- */

  admin.get("/templates", async (c) => {
    const user = c.get("user");
    const rows = await db
      .select({ t: schema.formTemplates, author: schema.users.name })
      .from(schema.formTemplates)
      .leftJoin(schema.users, eq(schema.users.id, schema.formTemplates.createdBy))
      .where(eq(schema.formTemplates.workspaceId, user.workspaceId))
      .orderBy(desc(schema.formTemplates.updatedAt))
      .limit(200);
    return c.json(
      rows.map(({ t, author }) => ({ id: t.id, name: t.name, description: t.description, definition: parseDefinition(t.definition), author, updatedAt: t.updatedAt, sourceFormId: t.sourceFormId, canChange: mayChange(user, t.createdBy) })),
    );
  });

  /** Formular als Vorlage speichern – neu oder als neue Fassung einer bestehenden Vorlage. */
  admin.post("/forms/:id/template", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "edit");
    const body = z.object({ name: Name, description: z.string().max(300).default(""), replaceId: z.string().max(64).optional(), definition: z.unknown().optional() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
    // Der Editor schickt seinen aktuellen Stand mit (auch ungespeicherte Änderungen).
    const definition = parseDefinition(body.data.definition ?? form.draft);
    if (body.data.replaceId) {
      const [t] = await db.select().from(schema.formTemplates).where(and(eq(schema.formTemplates.id, body.data.replaceId), eq(schema.formTemplates.workspaceId, user.workspaceId)));
      if (!t) throw new HttpError(404, uiText("Vorlage nicht gefunden"));
      if (!mayChange(user, t.createdBy)) throw new HttpError(403, uiText("Nur wer die Vorlage angelegt hat oder Admins dürfen sie ersetzen."));
      await db
        .update(schema.formTemplates)
        .set({ name: body.data.name, description: body.data.description, definition, sourceFormId: form.id, updatedAt: new Date() })
        .where(eq(schema.formTemplates.id, t.id));
      await audit(c, "template.update", { type: "template", id: t.id, label: body.data.name });
      return c.json({ id: t.id, replaced: true });
    }
    const row = { id: newId(), workspaceId: user.workspaceId, name: body.data.name, description: body.data.description, definition, sourceFormId: form.id, createdBy: user.id };
    await db.insert(schema.formTemplates).values(row);
    await audit(c, "template.create", { type: "template", id: row.id, label: row.name });
    return c.json({ id: row.id, replaced: false }, 201);
  });

  admin.patch("/templates/:id", async (c) => {
    const user = c.get("user");
    const [t] = await db.select().from(schema.formTemplates).where(and(eq(schema.formTemplates.id, c.req.param("id")), eq(schema.formTemplates.workspaceId, user.workspaceId)));
    if (!t) throw new HttpError(404, uiText("Vorlage nicht gefunden"));
    if (!mayChange(user, t.createdBy)) throw new HttpError(403, uiText("Keine Berechtigung"));
    const body = z.object({ name: Name.optional(), description: z.string().max(300).optional() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
    await db
      .update(schema.formTemplates)
      .set({ name: body.data.name ?? t.name, description: body.data.description ?? t.description, updatedAt: new Date() })
      .where(eq(schema.formTemplates.id, t.id));
    return c.json({ ok: true });
  });

  admin.delete("/templates/:id", async (c) => {
    const user = c.get("user");
    const [t] = await db.select().from(schema.formTemplates).where(and(eq(schema.formTemplates.id, c.req.param("id")), eq(schema.formTemplates.workspaceId, user.workspaceId)));
    if (!t) throw new HttpError(404, uiText("Vorlage nicht gefunden"));
    if (!mayChange(user, t.createdBy)) throw new HttpError(403, uiText("Keine Berechtigung"));
    await db.delete(schema.formTemplates).where(eq(schema.formTemplates.id, t.id));
    await audit(c, "template.delete", { type: "template", id: t.id, label: t.name });
    return c.json({ ok: true });
  });

  /* ---------- Bausteine (Fragen-/Abschnittsbibliothek) ---------- */

  const Content = z.object({ title: z.string().max(200).optional(), blocks: z.array(Block).min(1).max(100) });

  admin.get("/library", async (c) => {
    const user = c.get("user");
    const rows = await db
      .select({ i: schema.libraryItems, author: schema.users.name })
      .from(schema.libraryItems)
      .leftJoin(schema.users, eq(schema.users.id, schema.libraryItems.createdBy))
      .where(eq(schema.libraryItems.workspaceId, user.workspaceId))
      .orderBy(schema.libraryItems.name)
      .limit(500);
    return c.json(rows.map(({ i, author }) => ({ id: i.id, name: i.name, kind: i.kind, content: i.content, author, createdAt: i.createdAt, canChange: mayChange(user, i.createdBy) })));
  });

  admin.post("/library", async (c) => {
    const user = c.get("user");
    if (user.cap && user.cap !== "manage" && user.cap !== "edit") throw new HttpError(403, uiText("Keine Berechtigung"));
    const body = z.object({ name: Name, kind: z.enum(["page", "blocks"]), content: Content }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültiger Baustein"));
    const row = { id: newId(), workspaceId: user.workspaceId, name: body.data.name, kind: body.data.kind, content: body.data.content, createdBy: user.id };
    await db.insert(schema.libraryItems).values(row);
    await audit(c, "library.create", { type: "library_item", id: row.id, label: row.name });
    return c.json({ id: row.id, name: row.name, kind: row.kind, content: row.content, canChange: true }, 201);
  });

  admin.delete("/library/:id", async (c) => {
    const user = c.get("user");
    const [i] = await db.select().from(schema.libraryItems).where(and(eq(schema.libraryItems.id, c.req.param("id")), eq(schema.libraryItems.workspaceId, user.workspaceId)));
    if (!i) throw new HttpError(404, uiText("Baustein nicht gefunden"));
    if (!mayChange(user, i.createdBy)) throw new HttpError(403, uiText("Keine Berechtigung"));
    await db.delete(schema.libraryItems).where(eq(schema.libraryItems.id, i.id));
    await audit(c, "library.delete", { type: "library_item", id: i.id, label: i.name });
    return c.json({ ok: true });
  });
}
