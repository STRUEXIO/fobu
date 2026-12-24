import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { workshop } from "@fobu/examples";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

const answers = (vorname: string, termin = "c_sa") => ({
  f_vorname: vorname, f_nachname: "Test", f_geburt: "2013-04-02", f_email: `${vorname.toLowerCase()}@example.de`, f_telefon: "06271 12345",
  f_termin: termin, f_laptop: true, f_foto: true, f_datenschutz: true,
});

async function setupForm(capacity?: number) {
  await t.login();
  const input = structuredClone(workshop);
  const termin = input.pages[1]!.blocks[0] as { choices: Array<Record<string, unknown>>; waitlist?: boolean };
  if (capacity) {
    termin.choices[0] = { ...termin.choices[0], capacity };
    termin.choices[1] = { ...termin.choices[1], capacity };
    termin.waitlist = true;
  }
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: input.title, definition: input } }));
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const post = async (a: Record<string, unknown>) => (await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: a } }))).submissionId as string;
  return { id: created.id as string, post };
}

describe("Antworten bearbeiten", () => {
  it("prüft Änderungen, protokolliert alt → neu und schützt Pflichtangaben", async () => {
    const { id, post } = await setupForm();
    const sid = await post(answers("Ada"));
    const bad = await t.req(`/v1/forms/${id}/submissions/${sid}`, { method: "PATCH", json: { answers: { f_email: "keine-mail", f_vorname: "" } } });
    expect(bad.status).toBe(422);
    const errs = (await body(bad)).errors;
    expect(errs.f_email[0].code).toBeTruthy();
    expect(errs.f_vorname[0].code).toBe("required");
    expect((await t.req(`/v1/forms/${id}/submissions/${sid}`, { method: "PATCH", json: { answers: { f_upload: [] } } })).status).toBe(400);

    const ok = await body(await t.req(`/v1/forms/${id}/submissions/${sid}`, { method: "PATCH", json: { answers: { f_vorname: "  Ada Marie ", f_laptop: false } } }));
    expect(ok).toMatchObject({ ok: true, changed: true });
    const detail = await body(await t.req(`/v1/forms/${id}/submissions/${sid}`));
    expect(detail.submission.answers.f_vorname).toBe("Ada Marie");
    expect(detail.edits[0].changes).toEqual({ f_vorname: { from: "Ada", to: "Ada Marie" }, f_laptop: { from: true, to: false } });
    expect(detail.edits[0].authorEmail).toBe("admin@test.de");
    expect(detail.editable).toContain("f_termin");
    expect(detail.submission.manageTokenHash).toBeUndefined();
    // Gleiche Werte → keine neue Änderung
    expect((await body(await t.req(`/v1/forms/${id}/submissions/${sid}`, { method: "PATCH", json: { answers: { f_vorname: "Ada Marie" } } }))).changed).toBe(false);
  });

  it("hält Kontingente ein und lässt die Warteliste nachrücken, wenn ein Platz frei wird", async () => {
    const { id, post } = await setupForm(1);
    const ada = await post(answers("Ada", "c_sa"));
    await post(answers("Ben", "c_so"));
    const cleo = await post(answers("Cleo", "c_sa")); // Warteliste
    // Ada auf Sonntag umbuchen geht nicht – voll
    const full = await t.req(`/v1/forms/${id}/submissions/${ada}`, { method: "PATCH", json: { answers: { f_termin: "c_so" } } });
    expect(full.status).toBe(409);
    expect((await body(full)).errors.f_termin[0].code).toBe("capacity");
    // Ben auf Samstag? Auch voll. Erst Ben storniert, dann kann Ada wechseln – und Cleo rückt auf Samstag nach.
    const ben = (await body(await t.req(`/v1/forms/${id}/submissions`))).items.find((s: { answers: { f_vorname: string } }) => s.answers.f_vorname === "Ben").id;
    await t.req(`/v1/forms/${id}/submissions/${ben}/cancel`, { method: "POST", json: {} });
    const moved = await body(await t.req(`/v1/forms/${id}/submissions/${ada}`, { method: "PATCH", json: { answers: { f_termin: "c_so" } } }));
    expect(moved.promoted).toEqual([cleo]);
    const status = (await body(await t.req(`/v1/forms/${id}/submissions/${cleo}`))).submission.status;
    expect(status).toBe("confirmed");
  });
});

describe("Notizen und Schlagwörter", () => {
  it("speichert Notizen, Schlagwörter, filtert danach und exportiert sie", async () => {
    const { id, post } = await setupForm();
    const a = await post(answers("Ada"));
    await post(answers("Ben"));
    expect(await body(await t.req(`/v1/forms/${id}/submissions/${a}/tags`, { method: "PUT", json: { tags: [" bezahlt ", "Bezahlt", "Rückfrage", 5] } }))).toEqual({ ok: true, tags: ["bezahlt", "Rückfrage"] });
    const n = await body(await t.req(`/v1/forms/${id}/submissions/${a}/notes`, { method: "POST", json: { text: "Hat Allergie gegen Nüsse – Küche informiert." } }));
    expect(n.notes).toHaveLength(1);
    expect((await t.req(`/v1/forms/${id}/submissions/${a}/notes`, { method: "POST", json: { text: "  " } })).status).toBe(400);

    const filtered = await body(await t.req(`/v1/forms/${id}/submissions?tag=bezahlt`));
    expect(filtered.total).toBe(1);
    expect(filtered.items[0].id).toBe(a);
    expect(await body(await t.req(`/v1/forms/${id}/tags`))).toEqual([
      { tag: "bezahlt", n: 1 },
      { tag: "Rückfrage", n: 1 },
    ]);
    const csv = await (await t.req(`/v1/forms/${id}/export.csv`)).text();
    expect(csv).toContain("Schlagwörter");
    expect(csv).toContain("bezahlt, Rückfrage");

    expect((await t.req(`/v1/forms/${id}/submissions/${a}/notes/${n.notes[0].id}`, { method: "DELETE", headers: { "x-fobu-request": "1" } })).status).toBe(200);
    expect((await body(await t.req(`/v1/forms/${id}/submissions/${a}`))).notes).toHaveLength(0);
  });
});
