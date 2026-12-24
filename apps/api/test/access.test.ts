import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { issueAccessToken, spamReason, verifyAccessToken } from "../src/access";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

const fb = { f_nps: 9, f_rating: 4, f_tempo: 3, f_wieder: "c_ja" };
const formId = async () => ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;

describe("Passwortschutz", () => {
  it("liefert Fragen erst nach dem Passwort und verlangt das Token beim Absenden", async () => {
    await t.login();
    const id = await formId();
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    expect(await body(await t.req(`/v1/forms/${id}/password`, { method: "PUT", json: { password: "linde2026" } }))).toEqual({ ok: true, protected: true });

    const locked = await t.req("/v1/public/forms/feedback");
    expect(locked.status).toBe(401);
    const lockedBody = await body(locked);
    expect(lockedBody.passwordRequired).toBe(true);
    expect(JSON.stringify(lockedBody)).not.toContain("f_nps");

    expect((await t.req("/v1/public/forms/feedback/unlock", { method: "POST", json: { password: "falsch" } })).status).toBe(403);
    const { token } = await body(await t.req("/v1/public/forms/feedback/unlock", { method: "POST", json: { password: "linde2026" } }));
    expect((await t.req("/v1/public/forms/feedback", { headers: { "x-fobu-access": token } })).status).toBe(200);

    expect((await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: fb } })).status).toBe(401);
    expect((await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: fb }, headers: { "x-fobu-access": token } })).status).toBe(201);

    await t.req(`/v1/forms/${id}/password`, { method: "PUT", json: { password: null } });
    expect((await t.req("/v1/public/forms/feedback")).status).toBe(200);
  });

  it("Tokens gelten nur für ein Formular und laufen ab", () => {
    const tok = issueAccessToken("s".repeat(32), "form-a", 0);
    expect(verifyAccessToken("s".repeat(32), "form-a", tok, 1000)).toBe(true);
    expect(verifyAccessToken("s".repeat(32), "form-b", tok, 1000)).toBe(false);
    expect(verifyAccessToken("s".repeat(32), "form-a", tok, 13 * 3600_000)).toBe(false);
    expect(verifyAccessToken("s".repeat(32), "form-a", "123.kaputt", 1000)).toBe(false);
  });
});

describe("Spam-Schutz", () => {
  it("verwirft Honeypot- und Blitz-Einreichungen still", async () => {
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    const post = (extra: Record<string, unknown>) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: fb, ...extra } });
    const hp = await post({ _hp: "http://spam.example" });
    expect(hp.status).toBe(201);
    expect((await body(hp)).ok).toBe(true);
    expect((await post({ startedAt: Date.now() - 500 })).status).toBe(201);
    expect((await post({ startedAt: Date.now() - 45_000 })).status).toBe(201);
    await t.login();
    const id = await formId();
    const list = await body(await t.req(`/v1/forms/${id}/submissions`));
    expect(list.items).toHaveLength(1); // nur die echte
    expect(spamReason({ honeypot: "" , startedAt: Date.now() - 10_000 })).toBeNull();
  });
});

describe("Trichter", () => {
  it("zählt Aufrufe, Starts, Abschlüsse und die mittlere Ausfüllzeit", async () => {
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    await t.req("/v1/public/forms/feedback");
    await t.req("/v1/public/forms/feedback?count=0"); // z. B. Neuladen nach Passwort – nicht doppelt zählen
    await t.req(`/v1/public/versions/${versionId}/start`, { method: "POST", json: {} });
    await t.req(`/v1/public/versions/${versionId}/start`, { method: "POST", json: {} });
    for (const ago of [60_000, 120_000]) {
      await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: fb, startedAt: Date.now() - ago } });
    }
    await t.login();
    const stats = await body(await t.req(`/v1/forms/${await formId()}/stats`));
    expect(stats).toMatchObject({ views: 2, starts: 2, completed: 2 });
    expect(stats.medianDurationMs).toBeGreaterThanOrEqual(89_000);
    expect(stats.medianDurationMs).toBeLessThan(95_000);
  });
});

describe("Ältere veröffentlichte Versionen", () => {
  it("werden beim Ausliefern mit neuen Standardwerten ergänzt", async () => {
    const { schema } = await import("../src/db/client");
    const { eq } = await import("drizzle-orm");
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    const [v] = await t.db.select().from(schema.formVersions).where(eq(schema.formVersions.id, versionId));
    const old = structuredClone(v!.definition) as { settings: Record<string, unknown> };
    delete old.settings.languages;
    delete old.settings.uniqueFieldId;
    await t.db.update(schema.formVersions).set({ definition: old }).where(eq(schema.formVersions.id, versionId));
    const res = await body(await t.req("/v1/public/forms/feedback"));
    expect(res.definition.settings.languages).toEqual([]);
  });
});
