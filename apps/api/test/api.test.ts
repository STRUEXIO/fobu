import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FormDefinition, type FormDefinitionInput } from "@fobu/schema";
import { workshop } from "@fobu/examples";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
beforeEach(async () => {
  t = await setup();
});
afterEach(async () => {
  await t.close();
});

const workshopAnswers = {
  f_vorname: "Ada",
  f_nachname: "Lovelace",
  f_geburt: "2013-04-02",
  f_email: "eltern@example.de",
  f_telefon: "06271 12345",
  f_termin: "c_sa",
  f_laptop: false,
  f_foto: true,
  f_datenschutz: true,
};

async function publishedVersion(slug: string) {
  const res = await t.req(`/v1/public/forms/${slug}`);
  expect(res.status).toBe(200);
  return (await res.json()) as { versionId: string; definition: FormDefinition; remaining: Record<string, number>; closed: boolean };
}

async function createPublished(input: FormDefinitionInput) {
  await t.login();
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: input.title, definition: input } }));
  const pub = await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} });
  expect(pub.status).toBe(201);
  return { formId: created.id as string, slug: created.slug as string, versionId: ((await pub.json()) as { versionId: string }).versionId };
}

describe("Öffentliche API", () => {
  it("liefert Gesundheit und veröffentlichte Beispielformulare", async () => {
    expect((await t.req("/health")).status).toBe(200);
    const form = await publishedVersion("workshop");
    expect(form.definition.title).toBe("Anmeldung Robotik-Workshop");
    expect(form.remaining).toEqual({ "f_termin:c_sa": 12, "f_termin:c_so": 12 });
    expect((await t.req("/v1/public/forms/gibtsnicht")).status).toBe(404);
  });

  it("nimmt gültige Einreichungen an und zählt Kontingente herunter", async () => {
    const { versionId } = await publishedVersion("workshop");
    const res = await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: workshopAnswers, hidden: { quelle: "nl" } } });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ ok: true, endingId: "e_danke" });
    expect((await publishedVersion("workshop")).remaining["f_termin:c_sa"]).toBe(11);
  });

  it("lehnt ungültige Einreichungen mit Feldfehlern ab", async () => {
    const { versionId } = await publishedVersion("workshop");
    const res = await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...workshopAnswers, f_email: "kaputt" } } });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { errors: Record<string, Array<{ code: string }>> };
    expect(body.errors.f_email![0]!.code).toBe("invalid_email");
  });

  it("hält Kontingente und Antwortlimits ein", async () => {
    const input = structuredClone(workshop);
    (input.pages[1]!.blocks[0] as { choices: Array<{ capacity?: number }> }).choices[0]!.capacity = 1;
    input.settings = { ...input.settings, maxSubmissions: 2 };
    const { versionId } = await createPublished(input);
    const post = () => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: workshopAnswers } });
    expect((await post()).status).toBe(201);
    const full = await post();
    expect(full.status).toBe(409);
    expect(((await full.json()) as { errors: Record<string, unknown> }).errors).toHaveProperty("f_termin");
    expect((await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...workshopAnswers, f_termin: "c_so" } } })).status).toBe(201);
    expect((await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...workshopAnswers, f_termin: "c_so" } } })).status).toBe(410);
  });

  it("verarbeitet Uploads und verknüpft sie mit der Einreichung", async () => {
    const { versionId } = await publishedVersion("umfrage");
    const upload = (name: string, type: string, fieldId = "f_datei") => {
      const fd = new FormData();
      fd.append("file", new File(["inhalt"], name, { type }));
      fd.append("fieldId", fieldId);
      return t.req(`/v1/public/versions/${versionId}/uploads`, { method: "POST", body: fd });
    };
    expect((await upload("boese.exe", "application/x-msdownload")).status).toBe(415);
    expect((await upload("x.svg", "image/svg+xml")).status).toBe(415);
    expect((await upload("a.pdf", "application/pdf", "f_rolle")).status).toBe(400);
    const ok = await upload("konzept.pdf", "application/pdf");
    expect(ok.status).toBe(201);
    const ref = await body(ok);
    expect(t.storage.files.size).toBe(1);

    const answers = { f_rolle: "eltern", f_schulart: "gs", f_ranking: ["zeit", "geraete", "material", "fortbildung"] };
    const bad = await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...answers, f_datei: [{ ...ref, fileId: "fremd" }] } } });
    expect(bad.status).toBe(422);
    const good = await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...answers, f_datei: [ref] } } });
    expect(good.status).toBe(201);
  });

  it("speichert Teilantworten für die Abbruchanalyse und räumt beim Absenden auf", async () => {
    const { versionId } = await publishedVersion("workshop");
    const partial = await t.req(`/v1/public/versions/${versionId}/partials`, { method: "POST", json: { sessionId: "abc123def", pageId: "p_person", answers: { f_vorname: "Ada" } } });
    expect(partial.status).toBe(204);
    await t.login();
    const forms = (await (await t.req("/v1/forms")).json()) as Array<{ id: string; slug: string }>;
    const id = forms.find((f) => f.slug === "workshop")!.id;
    expect(await (await t.req(`/v1/forms/${id}/stats`)).json()).toMatchObject({ completed: 0, abandoned: 1, abandonedAtPage: { p_person: 1 } });
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: workshopAnswers, sessionId: "abc123def" } });
    expect(await (await t.req(`/v1/forms/${id}/stats`)).json()).toMatchObject({ completed: 1, abandoned: 0 });
  });
});

describe("Verwaltung", () => {
  it("verlangt eine Anmeldung", async () => {
    expect((await t.req("/v1/forms")).status).toBe(401);
    expect((await t.req("/v1/auth/login", { method: "POST", json: { email: "admin@test.de", password: "falsch" } })).status).toBe(401);
    const res = await t.login();
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    const forms = (await (await t.req("/v1/forms")).json()) as unknown[];
    expect(forms).toHaveLength(4);
  });

  it("schützt Änderungen gegen CSRF", async () => {
    await t.login();
    const res = await t.req("/v1/forms", { method: "POST", body: "title=x", headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect(res.status).toBe(415);
  });

  it("legt an, speichert Entwürfe, prüft und veröffentlicht", async () => {
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Neues Formular" } }));
    expect(created.draft.pages[0].blocks).toHaveLength(2);

    expect((await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft: { schemaVersion: 1 } } })).status).toBe(422);

    const broken = structuredClone(created.draft);
    broken.pages[0].rules = [{ id: "r1", actions: [{ type: "jump", to: { kind: "page", pageId: "gibtsnicht" } }] }];
    const saved = await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft: broken } });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as { lint: Array<{ code: string }> }).lint.map((l) => l.code)).toContain("unknown_page");
    expect((await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} })).status).toBe(422);

    await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft: created.draft, slug: "mein-formular" } });
    const pub = await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} });
    expect(pub.status).toBe(201);
    expect(((await pub.json()) as { version: number }).version).toBe(1);
    expect((await t.req("/v1/public/forms/mein-formular")).status).toBe(200);

    // Schließen
    await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { status: "closed" } });
    expect(((await (await t.req("/v1/public/forms/mein-formular")).json()) as { closed: boolean }).closed).toBe(true);
  });

  it("exportiert CSV für Excel ohne Formel-Injection", async () => {
    const { versionId } = await publishedVersion("workshop");
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...workshopAnswers, f_vorname: "=HYPERLINK(1)" } } });
    await t.login();
    const forms = (await (await t.req("/v1/forms")).json()) as Array<{ id: string; slug: string; submissions: number }>;
    const wf = forms.find((f) => f.slug === "workshop")!;
    expect(wf.submissions).toBe(1);
    const bytes = new Uint8Array(await (await t.req(`/v1/forms/${wf.id}/export.csv`)).arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const [header, row] = new TextDecoder().decode(bytes).split("\r\n");
    expect(header).toContain("Vorname");
    expect(header).toContain("URL: quelle");
    expect(row).toContain("'=HYPERLINK(1)");
    expect(row).toContain("Samstag, 14. November");
  });
});
