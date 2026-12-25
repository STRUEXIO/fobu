import { uiText } from "../uiLanguage";
import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { type Env, json, type RouteCtx } from "./shared";
import { type AccessContext, type Level, listLevel, requireLevel } from "../permissions";
import { schema } from "../db/client";
import { newId } from "../ids";
import { addInvitees, parseRecipientTable } from "../invites";
import { HttpError } from "../services";

type Column = { key: string; label: string };

/*
 * Empfängerlisten (Adressbuch für Einladungen). Rechte wie Ordner: privat, bis freigegeben; wer anlegt, verwaltet.
 * Ansehen = Adressen sehen und zum Einladen nutzen, Bearbeiten = Adressen ändern, Verwalten = Einstellungen, Freigaben, Löschen.
 */
export function registerRecipientRoutes(admin: Hono<Env>, ctx: RouteCtx & { accessOf: (c: Context<Env>) => Promise<AccessContext> }) {
  const { db, audit, accessOf, formFor } = ctx;

  const listFor = async (c: Context<Env>, need: Level, id = c.req.param("lid")) => {
    const [l] = await db
      .select()
      .from(schema.recipientLists)
      .where(and(eq(schema.recipientLists.id, id ?? ""), eq(schema.recipientLists.workspaceId, c.get("user").workspaceId)))
      .limit(1);
    if (!l) throw new HttpError(404, uiText("Liste nicht gefunden"));
    const level = listLevel(await accessOf(c), l);
    requireLevel(level, need, "diese Empfängerliste");
    return { list: l, level: level! };
  };

  const counts = async (ids: string[]) => {
    if (!ids.length) return new Map<string, { total: number; unsubscribed: number }>();
    const rows = await db
      .select({ listId: schema.recipients.listId, total: count(), unsubscribed: sql<number>`count(${schema.recipients.unsubscribedAt})::int` })
      .from(schema.recipients)
      .where(inArray(schema.recipients.listId, ids))
      .groupBy(schema.recipients.listId);
    return new Map(rows.map((r) => [r.listId, { total: Number(r.total), unsubscribed: Number(r.unsubscribed) }]));
  };

  admin.get("/recipient-lists", async (c) => {
    const user = c.get("user");
    const a = await accessOf(c);
    const all = await db.select().from(schema.recipientLists).where(eq(schema.recipientLists.workspaceId, user.workspaceId)).orderBy(schema.recipientLists.name);
    const visible = all.map((l) => ({ l, access: listLevel(a, l) })).filter((x) => x.access);
    const n = await counts(visible.map((x) => x.l.id));
    return c.json(
      visible.map(({ l, access }) => ({
        id: l.id,
        name: l.name,
        description: l.description,
        columns: l.columns as Column[],
        allowUnsubscribe: !!l.allowUnsubscribe,
        count: n.get(l.id)?.total ?? 0,
        unsubscribed: n.get(l.id)?.unsubscribed ?? 0,
        updatedAt: l.updatedAt,
        lastUsedAt: l.lastUsedAt,
        access,
      })),
    );
  });

  admin.post("/recipient-lists", async (c) => {
    const user = c.get("user");
    const body = z.object({ name: z.string().trim().min(1).max(120), description: z.string().trim().max(500).optional(), allowUnsubscribe: z.boolean().optional() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Name fehlt"));
    const row = { id: newId(), workspaceId: user.workspaceId, name: body.data.name, description: body.data.description || null, allowUnsubscribe: body.data.allowUnsubscribe === false ? 0 : 1, createdBy: user.id };
    await db.insert(schema.recipientLists).values(row);
    await audit(c, "recipients.create", { type: "recipient_list", id: row.id, label: row.name });
    return c.json({ id: row.id }, 201);
  });

  admin.put("/recipient-lists/:lid", async (c) => {
    const { list } = await listFor(c, "manage");
    const body = z.object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().trim().max(500).nullable().optional(), allowUnsubscribe: z.boolean().optional() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, uiText("Ungültige Angaben"));
    const patch: Partial<typeof schema.recipientLists.$inferInsert> = { updatedAt: new Date() };
    if (body.data.name) patch.name = body.data.name;
    if (body.data.description !== undefined) patch.description = body.data.description || null;
    if (body.data.allowUnsubscribe !== undefined) patch.allowUnsubscribe = body.data.allowUnsubscribe ? 1 : 0;
    await db.update(schema.recipientLists).set(patch).where(eq(schema.recipientLists.id, list.id));
    await audit(c, "recipients.update", { type: "recipient_list", id: list.id, label: patch.name ?? list.name }, body.data);
    return c.json({ ok: true });
  });

  admin.delete("/recipient-lists/:lid", async (c) => {
    const { list } = await listFor(c, "manage");
    await db.transaction(async (tx) => {
      await tx.delete(schema.grants).where(and(eq(schema.grants.resourceType, "recipient_list"), eq(schema.grants.resourceId, list.id)));
      await tx.delete(schema.recipientLists).where(eq(schema.recipientLists.id, list.id));
    });
    await audit(c, "recipients.delete", { type: "recipient_list", id: list.id, label: list.name });
    return c.json({ ok: true });
  });

  admin.get("/recipient-lists/:lid/recipients", async (c) => {
    const { list } = await listFor(c, "view");
    const rows = await db.select().from(schema.recipients).where(eq(schema.recipients.listId, list.id)).orderBy(schema.recipients.email);
    return c.json(rows.map((r) => ({ id: r.id, email: r.email, name: r.name, data: r.data, unsubscribedAt: r.unsubscribedAt, createdAt: r.createdAt })));
  });

  /** Adressen einfügen: neue anlegen, bekannte (gleiche E-Mail) aktualisieren. Abmeldungen bleiben bestehen. */
  admin.post("/recipient-lists/:lid/recipients", async (c) => {
    const { list } = await listFor(c, "edit");
    const text = ((await json(c)) as { text?: unknown })?.text;
    if (typeof text !== "string" || text.length > 2_000_000) throw new HttpError(400, uiText("Liste fehlt"));
    const { people, columns, invalid } = parseRecipientTable(text);
    if (people.length > 20_000) throw new HttpError(413, uiText("Höchstens 20 000 Adressen auf einmal"));
    const known = new Set(
      (await db.select({ email: schema.recipients.email }).from(schema.recipients).where(eq(schema.recipients.listId, list.id))).map((r) => r.email),
    );
    for (let i = 0; i < people.length; i += 500) {
      const chunk = people.slice(i, i + 500);
      await db
        .insert(schema.recipients)
        .values(chunk.map((p) => ({ id: newId(), listId: list.id, email: p.email, name: p.name, data: p.data })))
        .onConflictDoUpdate({
          target: [schema.recipients.listId, schema.recipients.email],
          // Leere Angaben überschreiben nichts: Name bleibt, Spalten werden ergänzt.
          set: { name: sql`coalesce(excluded.name, ${schema.recipients.name})`, data: sql`${schema.recipients.data} || excluded.data` },
        });
    }
    const merged = [...(list.columns as Column[])];
    for (const col of columns) if (!merged.some((m) => m.key === col.key)) merged.push(col);
    await db.update(schema.recipientLists).set({ columns: merged.slice(0, 40), updatedAt: new Date() }).where(eq(schema.recipientLists.id, list.id));
    const added = people.filter((p) => !known.has(p.email)).length;
    await audit(c, "recipients.import", { type: "recipient_list", id: list.id, label: list.name }, { added, updated: people.length - added });
    return c.json({ ok: true, added, updated: people.length - added, invalid, columns: merged });
  });

  admin.delete("/recipient-lists/:lid/recipients/:rid", async (c) => {
    const { list } = await listFor(c, "edit");
    await db.delete(schema.recipients).where(and(eq(schema.recipients.id, c.req.param("rid")), eq(schema.recipients.listId, list.id)));
    return c.json({ ok: true });
  });

  /** Abmeldung zurücknehmen – nur, wenn die Person das ausdrücklich wieder möchte (Verwalten). */
  admin.post("/recipient-lists/:lid/recipients/:rid/resubscribe", async (c) => {
    const { list } = await listFor(c, "manage");
    await db.update(schema.recipients).set({ unsubscribedAt: null }).where(and(eq(schema.recipients.id, c.req.param("rid")), eq(schema.recipients.listId, list.id)));
    await audit(c, "recipients.resubscribe", { type: "recipient_list", id: list.id, label: list.name }, { recipientId: c.req.param("rid") });
    return c.json({ ok: true });
  });

  /** Empfängerlisten in die Einladungen eines Formulars übernehmen (Kopie; Abgemeldete werden übersprungen). */
  admin.post("/forms/:id/invitees/from-lists", async (c) => {
    const form = await formFor(c, "edit");
    const ids = z.array(z.string().max(64)).min(1).max(20).safeParse(((await json(c)) as { listIds?: unknown })?.listIds);
    if (!ids.success) throw new HttpError(400, uiText("Bitte mindestens eine Liste wählen"));
    const lists = [];
    for (const id of ids.data) lists.push((await listFor(c, "view", id)).list);
    const rows = await db
      .select()
      .from(schema.recipients)
      .where(and(inArray(schema.recipients.listId, lists.map((l) => l.id)), isNull(schema.recipients.unsubscribedAt)))
      .orderBy(schema.recipients.createdAt);
    const unsubscribed = (
      await db
        .select({ n: count() })
        .from(schema.recipients)
        .where(and(inArray(schema.recipients.listId, lists.map((l) => l.id)), sql`${schema.recipients.unsubscribedAt} is not null`))
    )[0]!.n;
    // Dieselbe Adresse in mehreren Listen: einmal einladen, Angaben der ersten Liste.
    const seen = new Set<string>();
    const people = rows.filter((r) => !seen.has(r.email) && seen.add(r.email)).map((r) => ({ email: r.email, name: r.name, recipientId: r.id, data: r.data as Record<string, string> }));
    const added = await addInvitees(db, form.id, people);
    await db.update(schema.recipientLists).set({ lastUsedAt: new Date() }).where(inArray(schema.recipientLists.id, lists.map((l) => l.id)));
    await audit(c, "invitees.from_lists", { type: "form", id: form.id, label: form.title }, { lists: lists.map((l) => l.name), added });
    return c.json({ ok: true, added, skipped: people.length - added, unsubscribed: Number(unsubscribed) });
  });
}
