import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
  await t.login();
});
afterEach(() => t.close());

async function newForm(settings: Record<string, unknown>) {
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Fortsetzen" } }));
  const detail = await body(await t.req(`/v1/forms/${created.id}`));
  const draft = { ...detail.draft, settings: { ...detail.draft.settings, ...settings } };
  await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
  const [nameId, emailId] = draft.pages[0].blocks.map((b: { id: string }) => b.id);
  return { id: created.id as string, slug: created.slug as string, nameId, emailId };
}
const publish = async (id: string) => (await body(await t.req(`/v1/forms/${id}/publish`, { method: "POST", json: {} }))).versionId as string;

describe("Fortsetzungslinks (Gerätewechsel)", () => {
  it("speichert den Zwischenstand, schickt den Link und löscht ihn nach dem Absenden", async () => {
    const f = await newForm({ resumeLinks: true });
    const v = await publish(f.id);
    const r1 = await body(await t.req(`/v1/public/versions/${v}/resume`, { method: "POST", json: { answers: { [f.nameId]: "Ada" }, position: "p1", email: "ada@example.de" } }));
    expect(r1.url).toMatch(new RegExp(`^https://fobu.example/f/${f.slug}\\?r=`));
    expect(r1.emailed).toBe(true);
    expect(t.mailer.sent.at(-1)!.text).toContain(r1.url);

    // Auf dem anderen Gerät: Zwischenstand kommt mit dem Formular
    const loaded = await body(await t.req(`/v1/public/forms/${f.slug}?r=${r1.token}`));
    expect(loaded.resume.answers).toEqual({ [f.nameId]: "Ada" });
    expect(loaded.resume.position).toBe("p1");

    // Weiter speichern mit demselben Token → gleicher Link
    const r2 = await body(await t.req(`/v1/public/versions/${v}/resume`, { method: "POST", json: { token: r1.token, answers: { [f.nameId]: "Ada L." } } }));
    expect(r2.token).toBe(r1.token);
    expect((await t.db.select().from(schema.resumes)).length).toBe(1);

    // Auskunft findet ihn über die Adresse
    expect((await body(await t.req("/v1/privacy/search?email=ada@example.de"))).resumes).toHaveLength(1);

    const res = await t.req(`/v1/public/versions/${v}/submissions`, { method: "POST", json: { answers: { [f.nameId]: "Ada", [f.emailId]: "ada@example.de" }, resumeToken: r1.token } });
    expect(res.status).toBe(201);
    expect(await t.db.select().from(schema.resumes)).toHaveLength(0);
    expect((await body(await t.req(`/v1/public/forms/${f.slug}?r=${r1.token}`))).resume).toBeUndefined();
  });

  it("ist nur mit eingeschalteter Option verfügbar", async () => {
    const f = await newForm({});
    const v = await publish(f.id);
    expect((await t.req(`/v1/public/versions/${v}/resume`, { method: "POST", json: { answers: {} } })).status).toBe(403);
  });
});

describe("Selbstbearbeitung über den Link aus der Bestätigung", () => {
  async function submitted() {
    const f = await newForm({ selfEditDays: 7 });
    await t.req(`/v1/forms/${f.id}/automations`, { method: "PUT", json: { confirmation: { enabled: true, emailFieldId: f.emailId } } });
    const v = await publish(f.id);
    const sub = await body(await t.req(`/v1/public/versions/${v}/submissions`, { method: "POST", json: { answers: { [f.nameId]: "Ada", [f.emailId]: "ada@example.de" } } }));
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
    const mail = t.mailer.sent.find((m) => m.to === "ada@example.de")!;
    expect(mail.html).toContain("Angaben ändern");
    const token = /verwalten#([A-Za-z0-9_-]+)/.exec(mail.text)![1]!;
    return { f, token, subId: sub.submissionId as string };
  }

  it("ändert Angaben mit Prüfung, Versionsschutz und Protokoll", async () => {
    const { f, token, subId } = await submitted();
    const view = await body(await t.req(`/v1/public/manage/${token}`));
    expect(view).toMatchObject({ editable: true, revision: 0, cancellable: false });
    expect(view.answers[f.nameId]).toBe("Ada");

    // Pflichtfeld leeren → Fehler wie beim Ausfüllen
    const bad = await t.req(`/v1/public/manage/${token}/edit`, { method: "POST", json: { answers: { [f.nameId]: "" , [f.emailId]: "ada@example.de" }, revision: 0 } });
    expect(bad.status).toBe(422);

    const ok = await body(await t.req(`/v1/public/manage/${token}/edit`, { method: "POST", json: { answers: { [f.nameId]: "Ada Lovelace", [f.emailId]: "ada@example.de" }, revision: 0 } }));
    expect(ok).toMatchObject({ ok: true, changed: true, revision: 1 });

    // Veralteter Stand (z. B. zweiter Tab) überschreibt nichts
    const stale = await t.req(`/v1/public/manage/${token}/edit`, { method: "POST", json: { answers: { [f.nameId]: "Alt", [f.emailId]: "ada@example.de" }, revision: 0 } });
    expect(stale.status).toBe(409);

    const detail = await body(await t.req(`/v1/forms/${f.id}/submissions/${subId}`));
    expect(detail.submission.answers[f.nameId]).toBe("Ada Lovelace");
    expect(detail.edits[0]).toMatchObject({ source: "self" });
  });

  it("endet nach der Frist und lässt sich vom Team sperren", async () => {
    const { f, token, subId } = await submitted();
    await t.db.update(schema.submissions).set({ createdAt: new Date(Date.now() - 8 * 864e5) }).where(eq(schema.submissions.id, subId));
    expect((await body(await t.req(`/v1/public/manage/${token}`))).editable).toBe(false);
    expect((await t.req(`/v1/public/manage/${token}/edit`, { method: "POST", json: { answers: {}, revision: 0 } })).status).toBe(403);

    await t.req(`/v1/forms/${f.id}/submissions/${subId}/revoke-link`, { method: "POST", json: {} });
    expect((await t.req(`/v1/public/manage/${token}`)).status).toBe(404);
  });
});
