import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
  await t.login();
});
afterEach(() => t.close());

async function newForm() {
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Versionen" } }));
  const detail = await body(await t.req(`/v1/forms/${created.id}`));
  const [nameId, emailId] = detail.draft.pages[0].blocks.map((b: { id: string }) => b.id);
  return { id: created.id as string, draft: detail.draft, nameId, emailId };
}
const put = (id: string, draft: unknown) => t.req(`/v1/forms/${id}`, { method: "PUT", json: { draft } });
const publish = (id: string) => t.req(`/v1/forms/${id}/publish`, { method: "POST", json: {} });

describe("Veröffentlichen mit Qualitätscheck (F12)", () => {
  it("zeigt Änderungen seit der letzten Version und Hinweise", async () => {
    const f = await newForm();
    let check = await body(await t.req(`/v1/forms/${f.id}/publish-check`));
    expect(check.lastVersion).toBeNull();
    expect(check.changes).toBeNull();
    // Name + E-Mail ohne Löschfrist → Hinweis zur Datenhaltung
    expect(check.issues.map((i: { code: string }) => i.code)).toContain("no_retention");
    expect(check.blocked).toBe(false);

    expect((await publish(f.id)).status).toBe(201);
    const draft = structuredClone(f.draft);
    draft.title = "Versionen 2";
    draft.pages[0].blocks[0].label = "Vollständiger Name";
    draft.pages[0].blocks[1].required = false;
    draft.pages[0].blocks.push({ id: "f_neu", type: "short_text", key: "neu", label: "Neue Frage" });
    draft.settings.retentionDays = 90;
    await put(f.id, draft);
    check = await body(await t.req(`/v1/forms/${f.id}/publish-check`));
    expect(check.lastVersion.version).toBe(1);
    const texts = check.changes.map((c: { text: string }) => c.text).join("\n");
    expect(texts).toMatch(/Titel: „Versionen“ → „Versionen 2“/);
    expect(texts).toMatch(/umbenannt.*Vollständiger Name/);
    expect(texts).toMatch(/optional/);
    expect(texts).toMatch(/Neu: „Neue Frage“/);
    expect(texts).toMatch(/Löschfrist: – → 90/);
    expect(check.issues.map((i: { code: string }) => i.code)).not.toContain("no_retention");
  });

  it("blockiert, wenn die Bestätigungsmail kein E-Mail-Feld mehr hat", async () => {
    const f = await newForm();
    await t.req(`/v1/forms/${f.id}/automations`, { method: "PUT", json: { confirmation: { enabled: true, emailFieldId: f.emailId } } });
    const draft = structuredClone(f.draft);
    draft.pages[0].blocks = draft.pages[0].blocks.filter((b: { id: string }) => b.id !== f.emailId);
    await put(f.id, draft);
    const check = await body(await t.req(`/v1/forms/${f.id}/publish-check`));
    expect(check.blocked).toBe(true);
    const res = await publish(f.id);
    expect(res.status).toBe(422);
    expect((await body(res)).lint[0].code).toBe("confirmation_field");
  });
});

describe("Versionshistorie (F01)", () => {
  it("übernimmt eine ältere Version als Entwurf", async () => {
    const f = await newForm();
    await publish(f.id);
    const v2 = { ...structuredClone(f.draft), title: "Zweite Fassung" };
    await put(f.id, v2);
    await publish(f.id);
    const versions = await body(await t.req(`/v1/forms/${f.id}/versions`));
    expect(versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    const before = (await body(await t.req(`/v1/forms/${f.id}`))).revision;
    const r = await body(await t.req(`/v1/forms/${f.id}/versions/${versions[1].id}/restore`, { method: "POST", json: {} }));
    expect(r.draft.title).toBe("Versionen");
    expect(r.revision).toBe(before + 1);
    const detail = await body(await t.req(`/v1/forms/${f.id}`));
    expect(detail.draft.title).toBe("Versionen");
    // Veröffentlicht bleibt Version 2, bis bewusst veröffentlicht wird.
    expect((await body(await t.req(`/v1/forms/${f.id}/versions`))).find((v: { current: boolean }) => v.current).version).toBe(2);
  });
});

describe("Testantworten aus der Vorschau", () => {
  it("funktionieren schon vor dem Veröffentlichen und zählen nirgends mit", async () => {
    const f = await newForm();
    await t.req(`/v1/forms/${f.id}/automations`, { method: "PUT", json: { confirmation: { enabled: true, emailFieldId: f.emailId } } });
    const res = await t.req(`/v1/forms/${f.id}/test-submissions`, { method: "POST", json: { answers: { [f.nameId]: "Testerin", [f.emailId]: "test@example.de" } } });
    expect(res.status).toBe(201);
    // Feldprüfung gilt auch im Test
    expect((await t.req(`/v1/forms/${f.id}/test-submissions`, { method: "POST", json: { answers: { [f.nameId]: "X" } } })).status).toBe(422);

    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
    expect(t.mailer.sent.find((m) => m.to === "test@example.de")!.subject).toMatch(/^\[Test\] /);

    expect((await body(await t.req(`/v1/forms/${f.id}/submissions`))).total).toBe(0);
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?test=1`))).total).toBe(1);
    expect((await body(await t.req(`/v1/forms/${f.id}/summary`))).total).toBe(0);
    const csv = await (await t.req(`/v1/forms/${f.id}/export.csv`)).text();
    expect(csv).not.toContain("Testerin");
    // Testfassung taucht in keiner Versionsliste auf und ist öffentlich nicht erreichbar
    expect(await body(await t.req(`/v1/forms/${f.id}/versions`))).toEqual([]);

    const del = await body(await t.req(`/v1/forms/${f.id}/test-submissions`, { method: "DELETE", json: {} }));
    expect(del.deleted).toBe(1);
  });

  it("die interne Testfassung nimmt keine öffentlichen Antworten an", async () => {
    const f = await newForm();
    await t.req(`/v1/forms/${f.id}/test-submissions`, { method: "POST", json: { answers: { [f.nameId]: "T", [f.emailId]: "t@example.de" } } });
    const sub = (await body(await t.req(`/v1/forms/${f.id}/submissions?test=1`))).items[0];
    const res = await t.req(`/v1/public/versions/${sub.versionId}/submissions`, { method: "POST", json: { answers: { [f.nameId]: "Fremd", [f.emailId]: "f@example.de" } } });
    expect(res.status).toBe(404);
  });
});
