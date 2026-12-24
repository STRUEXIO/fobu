import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
});
afterEach(() => t.close());

async function feedback(n: number) {
  const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
  for (let i = 0; i < n; i++) {
    await t.req(`/v1/public/versions/${versionId}/submissions`, {
      method: "POST",
      json: { answers: { f_nps: i % 2 ? 10 : 4, f_rating: 4, f_tempo: 3, f_wieder: "c_ja", ...(i % 2 ? { f_lob: "Die Roboter waren super" } : { f_kritik: "Pausen zu kurz, Kontakt ada@example.de" }) }, hidden: { kurs: "Robotik" } },
    });
  }
  await t.login();
  return ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
}

describe("Ergebnisse teilen", () => {
  it("zeigt nur Zusammenfassungen – ohne Einzeltexte, Kontaktdaten oder URL-Parameter", async () => {
    const id = await feedback(6);
    const share = await body(await t.req(`/v1/forms/${id}/shares`, { method: "POST", json: { title: "Kursfeedback Herbst", includeText: true } }));
    expect(share.url).toMatch(/^https:\/\/fobu\.example\/r\/[A-Za-z0-9_-]+$/);
    const token = share.url.split("/r/")[1];

    const res = await t.req(`/v1/public/results/${token}`);
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    const r = await body(res);
    expect(r).toMatchObject({ title: "Kursfeedback Herbst", total: 6 });
    const raw = JSON.stringify(r);
    expect(raw).not.toContain("ada@example.de");
    expect(raw).not.toContain("Die Roboter waren super"); // keine Einzelantworten
    expect(raw).not.toContain("Robotik"); // keine URL-Parameter
    const nps = r.fields.find((f: { key: string }) => f.key === "nps");
    expect(nps.score).toBe(0);
    const kritik = r.fields.find((f: { key: string }) => f.key === "verbesserung");
    expect(kritik.samples).toEqual([]);
    expect(kritik.topWords.map((w: { word: string }) => w.word)).toContain("pausen");

    // Ohne Freitext-Option keine Textfragen
    const plain = await body(await t.req(`/v1/forms/${id}/shares`, { method: "POST", json: {} }));
    const r2 = await body(await t.req(`/v1/public/results/${plain.token}`));
    expect(r2.fields.some((f: { kind: string }) => f.kind === "text")).toBe(false);

    const list = await body(await t.req(`/v1/forms/${id}/shares`));
    expect(list.find((s: { id: string }) => s.id === share.id).views).toBe(1);
    await t.req(`/v1/forms/${id}/shares/${share.id}`, { method: "DELETE", headers: { "x-fobu-request": "1" } });
    expect((await t.req(`/v1/public/results/${token}`)).status).toBe(404);
  });

  it("zeigt bei weniger als 5 Antworten nichts, unterstützt Passwort und Ablauf", async () => {
    const id = await feedback(3);
    const s = await body(await t.req(`/v1/forms/${id}/shares`, { method: "POST", json: { password: "vorstand" } }));
    const locked = await t.req(`/v1/public/results/${s.token}`);
    expect(locked.status).toBe(401);
    expect((await body(locked)).passwordRequired).toBe(true);
    expect((await t.req(`/v1/public/results/${s.token}/unlock`, { method: "POST", json: { password: "falsch" } })).status).toBe(403);
    const { token } = await body(await t.req(`/v1/public/results/${s.token}/unlock`, { method: "POST", json: { password: "vorstand" } }));
    const r = await body(await t.req(`/v1/public/results/${s.token}`, { headers: { "x-fobu-access": token } }));
    expect(r).toMatchObject({ total: 3, tooFew: true });
    expect(r.fields).toBeUndefined();
    expect((await body(await t.req(`/v1/forms/${id}/shares`))).find((x: { id: string }) => x.id === s.id).passwordHash).toBeUndefined();

    const { schema } = await import("../src/db/client");
    const { eq } = await import("drizzle-orm");
    await t.db.update(schema.resultShares).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.resultShares.id, s.id));
    expect((await t.req(`/v1/public/results/${s.token}`)).status).toBe(404);
  });
});
