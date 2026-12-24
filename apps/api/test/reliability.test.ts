import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { schema } from "../src/db/client";
import { applyRetention } from "../src/services";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
  await t.login();
});
afterEach(() => t.close());

/** Neues Formular (Name + E-Mail) anlegen und veröffentlichen. */
async function newForm(patch?: (d: Record<string, any>) => void) {
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Zuverlässigkeit" } }));
  const detail = await body(await t.req(`/v1/forms/${created.id}`));
  const draft = detail.draft;
  patch?.(draft);
  await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
  const pub = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const [nameId, emailId] = draft.pages[0].blocks.map((b: { id: string }) => b.id);
  return { id: created.id as string, slug: created.slug as string, versionId: pub.versionId as string, nameId, emailId, draft };
}

const send = (versionId: string, answers: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers, ...extra } });

describe("Entwurf speichern mit Revision (B02)", () => {
  it("lehnt einen Speicherstand ab, der auf einer veralteten Revision beruht", async () => {
    const f = await newForm();
    const { revision, draft } = await body(await t.req(`/v1/forms/${f.id}`));
    const newer = await body(await t.req(`/v1/forms/${f.id}`, { method: "PUT", json: { draft: { ...draft, title: "Neuer Titel" }, baseRevision: revision } }));
    expect(newer.revision).toBe(revision + 1);

    // Ein zweiter Tab speichert noch auf der alten Revision → Konflikt, der neuere Stand bleibt erhalten.
    const stale = await t.req(`/v1/forms/${f.id}`, { method: "PUT", json: { draft: { ...draft, title: "Älterer Titel" }, baseRevision: revision } });
    expect(stale.status).toBe(409);
    expect(await body(stale)).toMatchObject({ conflict: true, revision: revision + 1 });
    expect((await body(await t.req(`/v1/forms/${f.id}`))).draft.title).toBe("Neuer Titel");
  });
});

describe("Betriebsregeln aus der aktuellen Version (B03)", () => {
  it("setzt ein neu veröffentlichtes Antwortlimit auch für ältere Versionen durch", async () => {
    const f = await newForm();
    const draft = { ...f.draft, settings: { ...f.draft.settings, maxSubmissions: 2 } };
    await t.req(`/v1/forms/${f.id}`, { method: "PUT", json: { draft } });
    const v2 = (await body(await t.req(`/v1/forms/${f.id}/publish`, { method: "POST", json: {} }))).versionId;

    expect((await send(v2, { [f.nameId]: "A", [f.emailId]: "a@example.de" })).status).toBe(201);
    expect((await send(v2, { [f.nameId]: "B", [f.emailId]: "b@example.de" })).status).toBe(201);
    expect((await send(v2, { [f.nameId]: "C", [f.emailId]: "c@example.de" })).status).toBe(410);
    // Derselbe Versuch über die alte, noch offene Version darf das Limit nicht umgehen.
    expect((await send(f.versionId, { [f.nameId]: "D", [f.emailId]: "d@example.de" })).status).toBe(410);
  });

  it("nimmt Antworten auf eine ältere Version weiter an, solange die aktuellen Regeln es erlauben", async () => {
    const f = await newForm();
    await t.req(`/v1/forms/${f.id}`, { method: "PUT", json: { draft: { ...f.draft, title: "Version 2" } } });
    await t.req(`/v1/forms/${f.id}/publish`, { method: "POST", json: {} });
    const res = await send(f.versionId, { [f.nameId]: "Alt", [f.emailId]: "alt@example.de" });
    expect(res.status).toBe(201);
    const [row] = await t.db.select().from(schema.submissions).where(eq(schema.submissions.id, (await body(res)).submissionId));
    expect(row!.versionId).toBe(f.versionId);
  });
});

describe("Wiederholungssicheres Absenden (B04)", () => {
  it("liefert bei gleichem Schlüssel dieselbe Antwort statt einer zweiten", async () => {
    const f = await newForm();
    const answers = { [f.nameId]: "Ada", [f.emailId]: "ada@example.de" };
    const first = await send(f.versionId, answers, { submissionKey: "test-000000000" });
    const again = await send(f.versionId, answers, { submissionKey: "test-000000000" });
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    const a = await body(first);
    const b = await body(again);
    expect(b.submissionId).toBe(a.submissionId);
    expect(b.replayed).toBe(true);
    const count = await t.db.select({ n: sql<number>`count(*)::int` }).from(schema.submissions).where(eq(schema.submissions.formId, f.id));
    expect(count[0]!.n).toBe(1);
    // Keine doppelten Automationen
    const jobs = await t.db.select().from(schema.jobs);
    expect(jobs.filter((j) => (j.payload as { submissionId?: string }).submissionId === a.submissionId).length).toBeLessThanOrEqual(1);

    // Bewusst neuer Vorgang (neuer Schlüssel) bleibt möglich.
    const other = await body(await send(f.versionId, answers, { submissionKey: "key-abcdefghij" }));
    expect(other.submissionId).not.toBe(a.submissionId);
  });

  it("gibt die Wiederholung auch dann zurück, wenn das Formular inzwischen voll ist", async () => {
    const f = await newForm((d) => (d.settings.maxSubmissions = 1));
    const answers = { [f.nameId]: "Ada", [f.emailId]: "ada@example.de" };
    const a = await body(await send(f.versionId, answers, { submissionKey: "full-0123456789" }));
    const again = await send(f.versionId, answers, { submissionKey: "full-0123456789" });
    expect(again.status).toBe(201);
    expect((await body(again)).submissionId).toBe(a.submissionId);
  });
});

describe("Teilantworten im Datenlebenszyklus (B06)", () => {
  it("werden bei Auskunft gefunden und bei Löschung entfernt", async () => {
    const f = await newForm();
    const pageId = f.draft.pages[0].id;
    const r = await t.req(`/v1/public/versions/${f.versionId}/partials`, { method: "POST", json: { sessionId: "sess123456", pageId, answers: { [f.emailId]: "Eva@Example.de" } } });
    expect(r.status).toBe(204);
    const found = await body(await t.req("/v1/privacy/search?email=eva@example.de"));
    expect(found.partials).toHaveLength(1);
    const exp = await body(await t.req("/v1/privacy/export?email=eva@example.de"));
    expect(exp.nichtAbgeschickteZwischenstaende[0].angaben[0].antwort).toBe("Eva@Example.de");
    const del = await body(await t.req("/v1/privacy/delete", { method: "POST", json: { email: "eva@example.de", confirm: "eva@example.de" } }));
    expect(del.partials).toBe(1);
    expect(await t.db.select().from(schema.partials)).toHaveLength(0);
  });

  it("werden nach der Löschfrist bzw. spätestens nach 30 Tagen bereinigt", async () => {
    const short = await newForm((d) => (d.settings.retentionDays = 7));
    const plain = await newForm();
    const old = new Date(Date.now() - 10 * 864e5);
    const veryOld = new Date(Date.now() - 40 * 864e5);
    await t.db.insert(schema.partials).values([
      { id: "p_short_old", formId: short.id, versionId: short.versionId, pageId: "x", answers: {}, updatedAt: old },
      { id: "p_short_new", formId: short.id, versionId: short.versionId, pageId: "x", answers: {} },
      { id: "p_plain_old", formId: plain.id, versionId: plain.versionId, pageId: "x", answers: {}, updatedAt: old },
      { id: "p_plain_vold", formId: plain.id, versionId: plain.versionId, pageId: "x", answers: {}, updatedAt: veryOld },
    ]);
    const res = await applyRetention(t.db, async () => {});
    expect(res.partials).toBe(2);
    const left = (await t.db.select({ id: schema.partials.id }).from(schema.partials)).map((p) => p.id).sort();
    expect(left).toEqual(["p_plain_old", "p_short_new"]);
  });

  it("Löschfrist gilt erst nach dem Veröffentlichen", async () => {
    const f = await newForm();
    const sub = await body(await send(f.versionId, { [f.nameId]: "Alt", [f.emailId]: "alt@example.de" }));
    await t.db.update(schema.submissions).set({ createdAt: new Date(Date.now() - 10 * 864e5) }).where(eq(schema.submissions.id, sub.submissionId));
    // Nur im Entwurf gesetzt → noch keine Löschung.
    await t.req(`/v1/forms/${f.id}`, { method: "PUT", json: { draft: { ...f.draft, settings: { ...f.draft.settings, retentionDays: 3 } } } });
    expect((await applyRetention(t.db, async () => {})).deleted).toBe(0);
    await t.req(`/v1/forms/${f.id}/publish`, { method: "POST", json: {} });
    expect((await applyRetention(t.db, async () => {})).deleted).toBe(1);
  });

  it("sammelt keine Zwischenstände, wenn die Abbruchanalyse aus ist", async () => {
    const f = await newForm((d) => (d.settings.collectPartials = false));
    await t.req(`/v1/public/versions/${f.versionId}/partials`, { method: "POST", json: { sessionId: "sess999999", pageId: f.draft.pages[0].id, answers: {} } });
    expect(await t.db.select().from(schema.partials)).toHaveLength(0);
  });
});

describe("Einmal je Einladungslink (B14)", () => {
  it("verlangt bei limitOnePer=token einen gültigen persönlichen Link", async () => {
    const f = await newForm((d) => (d.settings.limitOnePer = "token"));
    expect((await t.req(`/v1/public/forms/${f.slug}`)).status).toBe(403);
    expect((await send(f.versionId, { [f.nameId]: "X", [f.emailId]: "x@example.de" })).status).toBe(403);
  });
});

describe("Auswertung über Versionen (B11)", () => {
  it("zeigt Fragen aus älteren Versionen mit Antworten als „entfernt“", async () => {
    const f = await newForm();
    await send(f.versionId, { [f.nameId]: "Ada", [f.emailId]: "ada@example.de" });
    // Version 2 ohne E-Mail-Frage
    const draft = structuredClone(f.draft);
    draft.pages[0].blocks = draft.pages[0].blocks.filter((b: { id: string }) => b.id !== f.emailId);
    await t.req(`/v1/forms/${f.id}`, { method: "PUT", json: { draft } });
    await t.req(`/v1/forms/${f.id}/publish`, { method: "POST", json: {} });
    const sum = await body(await t.req(`/v1/forms/${f.id}/summary`));
    const email = sum.fields.find((x: { fieldId: string }) => x.fieldId === f.emailId);
    expect(email).toMatchObject({ removed: true, answered: 1 });
    expect(sum.fields.find((x: { fieldId: string }) => x.fieldId === f.nameId).removed).toBeUndefined();
    // Export enthält die alte Frage ebenfalls
    const csv = await (await t.req(`/v1/forms/${f.id}/export.csv`)).text();
    expect(csv).toContain("ada@example.de");
  });
});
