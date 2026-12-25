import { uiText } from "../uiLanguage";
import type { Hono } from "hono";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { bookedOptions, displayName, isCheckinCode } from "../checkin";
import { hashPassword } from "../auth";
import { schema } from "../db/client";
import { HttpError, versionDefinitions, realSubmission, normalizeStored } from "../services";
import { type FormDefinition } from "@fobu/schema";
import { type Env, type RouteCtx, json } from "./shared";

/** Check-in: Teilnehmerliste, Einchecken per Code/QR, Rückgängig. */
export function registerCheckinRoutes(admin: Hono<Env>, ctx: RouteCtx) {
  const { db, config, audit, formFor } = ctx;
  /* ------------------------- Check-in ------------------------- */

  const attendeeView = (def: FormDefinition, sub: typeof schema.submissions.$inferSelect) => ({
    id: sub.id,
    name: displayName(def, sub.answers as Record<string, unknown>) || "(ohne Namen)",
    options: bookedOptions(def, sub.answers as Record<string, unknown>),
    status: sub.status,
    checkedInAt: sub.checkedInAt,
    code: sub.checkinCode,
    createdAt: sub.createdAt,
  });

  /**
   * Gemeinsame Fachregel für alle Check-in-Wege (QR-Code und Teilnehmerliste):
   * Stornierte nie; Warteliste nur mit ausdrücklicher Bestätigung (wird protokolliert); Zurücknehmen immer.
   */
  function assertCheckinAllowed(status: string, checkedIn: boolean, allowWaitlist: boolean) {
    if (!checkedIn) return;
    if (status === "cancelled") throw new HttpError(409, uiText("Diese Anmeldung wurde storniert."), { reason: "cancelled" });
    if (status === "waitlist" && !allowWaitlist) throw new HttpError(409, uiText("Diese Person steht auf der Warteliste. Einchecken nur mit ausdrücklicher Bestätigung."), { reason: "waitlist" });
  }

  async function setCheckin(subId: string, checkedIn: boolean) {
    const [row] = await db
      .update(schema.submissions)
      .set({ checkedInAt: checkedIn ? sql`coalesce(${schema.submissions.checkedInAt}, now())` : null })
      .where(eq(schema.submissions.id, subId))
      .returning();
    return row!;
  }

  /** Landeseite eines gescannten Tickets – nur für angemeldete Teammitglieder. */
  admin.get("/checkin/:code", async (c) => {
    const code = c.req.param("code").toUpperCase();
    if (!isCheckinCode(code)) throw new HttpError(404, uiText("Ungültiger Code"));
    const [row] = await db
      .select({ sub: schema.submissions, form: schema.forms, version: schema.formVersions })
      .from(schema.submissions)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.submissions.formId))
      .innerJoin(schema.formVersions, eq(schema.formVersions.id, schema.submissions.versionId))
      .where(and(eq(schema.submissions.checkinCode, code), eq(schema.forms.workspaceId, c.get("user").workspaceId)))
      .limit(1);
    if (!row) throw new HttpError(404, uiText("Zu diesem Code gibt es keine Anmeldung (oder sie gehört zu einem anderen Arbeitsbereich)."));
    await formFor(c, "responses", row.form.id);
    const def = normalizeStored(row.version.definition);
    return c.json({ formId: row.form.id, formTitle: def.title, ...attendeeView(def, row.sub) });
  });

  admin.post("/checkin/:code", async (c) => {
    const code = c.req.param("code").toUpperCase();
    const body = (await json(c)) as { checkedIn?: boolean; allowWaitlist?: boolean };
    const [row] = await db
      .select({ id: schema.submissions.id, status: schema.submissions.status, checkedInAt: schema.submissions.checkedInAt, formId: schema.submissions.formId })
      .from(schema.submissions)
      .innerJoin(schema.forms, eq(schema.forms.id, schema.submissions.formId))
      .where(and(eq(schema.submissions.checkinCode, code), eq(schema.forms.workspaceId, c.get("user").workspaceId)))
      .limit(1);
    if (!row) throw new HttpError(404, uiText("Code nicht gefunden"));
    await formFor(c, "responses", row.formId);
    const checkedIn = body?.checkedIn !== false;
    assertCheckinAllowed(row.status, checkedIn, body?.allowWaitlist === true);
    const already = !!row.checkedInAt && checkedIn;
    const updated = await setCheckin(row.id, checkedIn);
    if (checkedIn && !already && row.status === "waitlist") await audit(c, "submission.checkin_waitlist", { type: "submission", id: row.id });
    return c.json({ ok: true, alreadyCheckedIn: already, checkedInAt: updated.checkedInAt });
  });

  /** Teilnehmerliste fürs Einchecken und Ausdrucken. */
  admin.get("/forms/:id/attendees", async (c) => {
    const form = await formFor(c, "responses");
    // Versionen einmal laden statt die Definition per Join an jede Zeile zu hängen (bei Tausenden Anmeldungen spürbar).
    const defs = await versionDefinitions(db, form.id);
    const rows = await db
      .select()
      .from(schema.submissions)
      .where(and(eq(schema.submissions.formId, form.id), realSubmission()));
    const list = rows.map((sub) => attendeeView(defs.get(sub.versionId)!, sub));
    const collator = new Intl.Collator("de");
    list.sort((a, b) => collator.compare(a.name, b.name));
    return c.json(list);
  });

  admin.post("/forms/:id/submissions/:sid/checkin", async (c) => {
    const form = await formFor(c, "responses");
    const [row] = await db
      .select({ id: schema.submissions.id, status: schema.submissions.status, checkedInAt: schema.submissions.checkedInAt })
      .from(schema.submissions)
      .where(and(eq(schema.submissions.id, c.req.param("sid")), eq(schema.submissions.formId, form.id)));
    if (!row) throw new HttpError(404, uiText("Antwort nicht gefunden"));
    const body = (await json(c)) as { checkedIn?: boolean; allowWaitlist?: boolean };
    const checkedIn = body?.checkedIn !== false;
    assertCheckinAllowed(row.status, checkedIn, body?.allowWaitlist === true);
    const updated = await setCheckin(row.id, checkedIn);
    if (checkedIn && !row.checkedInAt && row.status === "waitlist") await audit(c, "submission.checkin_waitlist", { type: "submission", id: row.id });
    return c.json({ ok: true, checkedInAt: updated.checkedInAt });
  });

  /** Eigene Domain setzen oder entfernen. DNS und Reverse-Proxy richtet der Betreiber ein (siehe Doku). */
  admin.put("/forms/:id/domain", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "manage");
    const raw = ((await json(c)) as { domain?: unknown })?.domain;
    let domain: string | null = null;
    if (typeof raw === "string" && raw.trim()) {
      domain = raw
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, "");
      if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) throw new HttpError(400, uiText("Bitte eine gültige Domain angeben, z. B. anmeldung.example.org"));
      if (domain === new URL(config.PUBLIC_BASE_URL).hostname) throw new HttpError(400, uiText("Das ist die Hauptadresse von Fobu – bitte eine eigene (Sub-)Domain wählen."));
      const [taken] = await db.select({ id: schema.forms.id }).from(schema.forms).where(eq(schema.forms.customDomain, domain)).limit(1);
      if (taken && taken.id !== form.id) throw new HttpError(409, uiText("Diese Domain ist schon einem anderen Formular zugeordnet."));
    }
    await db.update(schema.forms).set({ customDomain: domain }).where(eq(schema.forms.id, form.id));
    await audit(c, "form.domain", { type: "form", id: form.id, label: form.title }, undefined);
    return c.json({ ok: true, domain });
  });

  /** Passwortschutz setzen (password) oder entfernen (null). Das Passwort selbst wird nie zurückgegeben. */
  admin.put("/forms/:id/password", async (c) => {
    const user = c.get("user");
    const form = await formFor(c, "manage");
    const body = z.object({ password: z.string().min(4, "Mindestens 4 Zeichen").max(200).nullable() }).safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültiges Passwort"));
    await db
      .update(schema.forms)
      .set({ accessPasswordHash: body.data.password ? await hashPassword(body.data.password) : null })
      .where(eq(schema.forms.id, form.id));
    await audit(c, "form.password", { type: "form", id: form.id, label: form.title }, undefined);
    return c.json({ ok: true, protected: !!body.data.password });
  });
}
