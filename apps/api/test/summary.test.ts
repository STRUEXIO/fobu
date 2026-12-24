import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

describe("Auswertung", () => {
  it("fasst Antworten je Frage zusammen und filtert nach Segment, Zeitraum und Status", async () => {
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    const send = (nps: number, wieder: string, kurs = "Robotik") =>
      t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { f_nps: nps, f_rating: 4, f_tempo: 3, f_wieder: wieder }, hidden: { kurs } } });
    await send(10, "c_ja");
    await send(9, "c_ja");
    await send(3, "c_nein", "Elektronik");
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;

    const all = await body(await t.req(`/v1/forms/${id}/summary`));
    expect(all.total).toBe(3);
    const nps = all.fields.find((f: { key: string }) => f.key === "nps");
    expect(nps).toMatchObject({ kind: "nps", score: 33, promoters: 2, detractors: 1 });
    expect(all.perDay).toHaveLength(1);
    expect(all.hidden).toEqual([{ name: "kurs", values: [{ value: "Robotik", count: 2 }, { value: "Elektronik", count: 1 }] }]);
    expect((await body(await t.req(`/v1/forms/${id}/summary?hidden=kurs&hvalue=Elektronik`))).total).toBe(1);

    const seg = await body(await t.req(`/v1/forms/${id}/summary?field=f_wieder&value=c_ja`));
    expect(seg.total).toBe(2);
    expect(seg.fields.find((f: { key: string }) => f.key === "nps").score).toBe(100);

    const future = await body(await t.req(`/v1/forms/${id}/summary?from=2099-01-01`));
    expect(future.total).toBe(0);
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
    expect((await body(await t.req(`/v1/forms/${id}/summary?from=${today}&to=${today}`))).total).toBe(3);
    expect((await body(await t.req(`/v1/forms/${id}/summary?status=cancelled`))).total).toBe(0);
  });
});

describe("Vergleich", () => {
  it("wertet je Gruppe aus – nach Option und nach URL-Parameter", async () => {
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    const send = (nps: number, wieder: string, kurs: string) =>
      t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { f_nps: nps, f_rating: 4, f_tempo: 3, f_wieder: wieder }, hidden: { kurs } } });
    await send(10, "c_ja", "Robotik");
    await send(9, "c_ja", "Robotik");
    await send(2, "c_nein", "Elektronik");
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    const byKurs = await body(await t.req(`/v1/forms/${id}/summary/compare?by=hidden:kurs`));
    expect(byKurs.groups.map((g: { label: string; summary: { total: number } }) => [g.label, g.summary.total])).toEqual([
      ["Robotik", 2],
      ["Elektronik", 1],
    ]);
    const npsOf = (g: { summary: { fields: Array<{ key: string; score?: number }> } }) => g.summary.fields.find((f) => f.key === "nps")!.score;
    expect(byKurs.groups.map(npsOf)).toEqual([100, -100]);
    const byWieder = await body(await t.req(`/v1/forms/${id}/summary/compare?by=field:f_wieder`));
    expect(byWieder.groups.map((g: { key: string; summary: { total: number } }) => [g.key, g.summary.total])).toEqual([
      ["c_ja", 2],
      ["c_vielleicht", 0],
      ["c_nein", 1],
    ]);
    expect((await t.req(`/v1/forms/${id}/summary/compare?by=field:f_nps`)).status).toBe(400);
  });
});
