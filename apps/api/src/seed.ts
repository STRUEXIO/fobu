import { uiText } from "./uiLanguage";
import { eq } from "drizzle-orm";
import { EXAMPLES } from "@fobu/examples";
import { hashPassword } from "./auth";
import type { Config } from "./config";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import { createForm, publishForm } from "./services";

/** Erster Start: Admin-Konto, Arbeitsbereich und (optional) die Beispielformulare anlegen. */
export async function seed(db: Db, cfg: Config, log: (m: string) => void = console.log) {
  const email = cfg.ADMIN_EMAIL.toLowerCase();
  let [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if ((!user || cfg.ADMIN_RESET_PASSWORD) && cfg.NODE_ENV === "production" &&
      (cfg.ADMIN_PASSWORD.trim().length < 12 || /^(admin12345|change-?me|dev-secret)/i.test(cfg.ADMIN_PASSWORD.trim()))) {
    throw new Error(uiText("ADMIN_PASSWORD muss bei Ersteinrichtung oder Passwort-Reset in Produktion ein eigener Wert mit mindestens 12 Zeichen sein."));
  }
  if (!user) {
    const row = { id: newId(), email, name: "Admin", passwordHash: await hashPassword(cfg.ADMIN_PASSWORD) };
    await db.insert(schema.users).values(row);
    [user] = await db.select().from(schema.users).where(eq(schema.users.id, row.id));
    log(`Admin-Konto angelegt: ${email}`);
  } else if (cfg.ADMIN_RESET_PASSWORD) {
    await db.update(schema.users).set({ passwordHash: await hashPassword(cfg.ADMIN_PASSWORD) }).where(eq(schema.users.id, user.id));
    await db.delete(schema.sessions).where(eq(schema.sessions.userId, user.id));
    log(`ADMIN_RESET_PASSWORD: Passwort für ${email} zurückgesetzt – Variable danach wieder entfernen!`);
  }

  let [member] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, user!.id)).limit(1);
  if (!member) {
    const ws = { id: newId(), name: "Mein Arbeitsbereich" };
    await db.insert(schema.workspaces).values(ws);
    await db.insert(schema.memberships).values({ workspaceId: ws.id, userId: user!.id, role: "admin" });
    [member] = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, user!.id)).limit(1);
  }

  if (!cfg.SEED_EXAMPLES) return;
  const existing = await db.select({ id: schema.forms.id }).from(schema.forms).where(eq(schema.forms.workspaceId, member!.workspaceId)).limit(1);
  if (existing.length) return;
  for (const ex of EXAMPLES) {
    const [taken] = await db.select({ id: schema.forms.id }).from(schema.forms).where(eq(schema.forms.slug, ex.slug)).limit(1);
    if (taken) continue;
    const form = await createForm(db, member!.workspaceId, { title: ex.title, definition: ex.input, slug: ex.slug });
    const [row] = await db.select().from(schema.forms).where(eq(schema.forms.id, form.id));
    await publishForm(db, row!, user!.id);
  }
  log(`Beispielformulare veröffentlicht: ${EXAMPLES.map((e) => `/f/${e.slug}`).join(", ")}`);
}
