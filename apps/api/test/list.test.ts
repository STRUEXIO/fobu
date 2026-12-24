import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

describe("Antwortliste", () => {
  it("blättert über alle Antworten und sucht serverseitig in lesbaren Werten", async () => {
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    for (let i = 0; i < 7; i++) {
      await t.req(`/v1/public/versions/${versionId}/submissions`, {
        method: "POST",
        json: { answers: { f_nps: 9, f_rating: 4, f_tempo: 3, f_wieder: i === 6 ? "c_nein" : "c_ja", f_lob: `Antwort Nummer ${i}` }, hidden: { kurs: i < 2 ? "Elektronik" : "Robotik" } },
      });
    }
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    const p1 = await body(await t.req(`/v1/forms/${id}/submissions?limit=3`));
    const p3 = await body(await t.req(`/v1/forms/${id}/submissions?limit=3&offset=6`));
    expect([p1.items.length, p3.items.length, p1.total]).toEqual([3, 1, 7]);
    // Optionstext (nicht die interne ID) ist durchsuchbar
    const nein = await body(await t.req(`/v1/forms/${id}/submissions?q=${encodeURIComponent("eher nicht")}`));
    expect(nein.total).toBe(1);
    expect(nein.items[0].answers.f_lob).toBe("Antwort Nummer 6");
    // URL-Parameter und Paging bei Suche
    const el = await body(await t.req(`/v1/forms/${id}/submissions?q=elektronik&limit=1`));
    expect([el.total, el.items.length]).toEqual([2, 1]);
  });
});
