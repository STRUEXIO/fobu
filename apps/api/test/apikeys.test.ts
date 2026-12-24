import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

const withKey = (key: string, path: string, init: RequestInit = {}) =>
  t.app.request(`/api${path}`, { ...init, headers: { authorization: `Bearer ${key}`, ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers as Record<string, string>) } });

describe("API-Schlüssel", () => {
  it("erlaubt Lesen per Bearer-Schlüssel, zeigt den Schlüssel nur einmal und lässt sich zurückziehen", async () => {
    await t.login();
    const created = await body(await t.req("/v1/api-keys", { method: "POST", json: { name: "n8n Auswertung" } }));
    expect(created.key).toMatch(/^fobu_[A-Za-z0-9_-]{32}$/);
    const list = await body(await t.req("/v1/api-keys"));
    expect(list[0]).toMatchObject({ name: "n8n Auswertung", scope: "read", prefix: created.key.slice(0, 10) });
    expect(JSON.stringify(list)).not.toContain(created.key);

    const forms = await body(await withKey(created.key, "/v1/forms"));
    expect(forms.length).toBeGreaterThan(0);
    // Nur lesen: Anlegen verboten
    expect((await withKey(created.key, "/v1/forms", { method: "POST", body: JSON.stringify({ title: "x" }) })).status).toBe(403);
    // Nie erlaubt: Team, Schlüssel, Passwort
    expect((await withKey(created.key, "/v1/api-keys")).status).toBe(403);
    expect((await withKey(created.key, "/v1/members")).status).toBe(403);

    await t.req(`/v1/api-keys/${created.id}`, { method: "DELETE", headers: { "x-fobu-request": "1" } });
    expect((await withKey(created.key, "/v1/forms")).status).toBe(401);
    expect((await withKey("fobu_ungueltigungueltigungueltig12", "/v1/forms")).status).toBe(401);
    expect((await body(await t.req("/v1/api-keys")))[0]).toBeUndefined();
  });

  it("schreibt mit write-Schlüssel und liefert neue Antworten nach Key für n8n", async () => {
    await t.login();
    const { key } = await body(await t.req("/v1/api-keys", { method: "POST", json: { name: "Skript", scope: "write" } }));
    const created = await withKey(key, "/v1/forms", { method: "POST", body: JSON.stringify({ title: "Per API" }) });
    expect(created.status).toBe(201);

    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    const id = ((await body(await withKey(key, "/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { f_nps: 9, f_rating: 4, f_tempo: 3, f_wieder: "c_ja" } } });
    const cut = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 20));
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { f_nps: 3, f_rating: 2, f_tempo: 5, f_wieder: "c_nein" } } });

    const res = await body(await withKey(key, `/v1/forms/${id}/submissions?since=${encodeURIComponent(cut)}&format=keyed`));
    expect(res.total).toBe(1);
    expect(res.items[0]).toMatchObject({ answers: { nps: 3, wieder: "c_nein" }, display: { wieder: "Eher nicht" }, status: "confirmed" });
    expect((await withKey(key, `/v1/forms/${id}/submissions?since=gestern`)).status).toBe(400);
    // Consume the stream before the test database closes.
    const file = await withKey(key, `/v1/forms/${id}/export.xlsx`);
    expect(file.status).toBe(200);
    const bytes = Buffer.from(await file.arrayBuffer());
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
  });
});
