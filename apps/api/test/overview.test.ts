import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

describe("Übersicht und Startseite", () => {
  it("liefert Vorschau, Kennzahlen, Favoriten; Startseite zeigt nur markierte laufende Formulare", async () => {
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { f_nps: 9, f_rating: 4, f_tempo: 3, f_wieder: "c_ja" } } });
    await t.login();
    const list = await body(await t.req("/v1/forms"));
    const fb = list.find((f: { slug: string }) => f.slug === "feedback");
    expect(fb).toMatchObject({ submissions: 1, recent: 1, favorite: false, listed: false, archivedAt: null });
    expect(fb.preview.questions.length).toBeGreaterThan(0);
    expect(fb.preview.colors.primary).toMatch(/^#/);
    expect(fb.lastSubmissionAt).toBeTruthy();
    expect(fb.draft).toBeUndefined();

    await t.req(`/v1/forms/${fb.id}/favorite`, { method: "PUT", json: { favorite: true } });
    expect((await body(await t.req("/v1/forms"))).find((f: { id: string }) => f.id === fb.id).favorite).toBe(true);

    // Startseite: zunächst leer, nach Markieren sichtbar, Einstellungen änderbar
    expect((await body(await t.app.request("/api/v1/public/instance"))).forms).toEqual([]);
    await t.req(`/v1/forms/${fb.id}/listing`, { method: "PUT", json: { listed: true } });
    await t.req("/v1/admin/instance", { method: "PUT", json: { name: "linde Formulare", primaryColor: "#7c3aed", welcomeTitle: "Mitmachen!", welcomeText: "Hier findest du unsere Anmeldungen." } });
    const pub = await body(await t.app.request("/api/v1/public/instance"));
    expect(pub).toMatchObject({ name: "linde Formulare", primaryColor: "#7c3aed", welcomeTitle: "Mitmachen!" });
    expect(pub.forms.map((f: { slug: string }) => f.slug)).toEqual(["feedback"]);
    expect((await t.req("/v1/admin/instance", { method: "PUT", json: { primaryColor: "lila" } })).status).toBe(400);

    // Archivieren: schließt das Formular und nimmt es von der Startseite
    await t.req(`/v1/forms/${fb.id}/archive`, { method: "PUT", json: { archived: true } });
    expect((await body(await t.app.request("/api/v1/public/instance"))).forms).toEqual([]);
    const arch = (await body(await t.req("/v1/forms"))).find((f: { id: string }) => f.id === fb.id);
    expect(arch.status).toBe("closed");
    expect(arch.archivedAt).toBeTruthy();
    expect((await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { f_nps: 9, f_rating: 4, f_tempo: 3, f_wieder: "c_ja" } } })).status).toBe(410);
  });
});
