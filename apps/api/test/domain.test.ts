import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example.org" });
});
afterEach(() => t.close());

describe("Eigene Domain", () => {
  it("ordnet eine Domain einem Formular zu und löst sie über den Host auf", async () => {
    await t.login();
    const forms = (await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>;
    const ws = forms.find((f) => f.slug === "workshop")!;
    const fb = forms.find((f) => f.slug === "feedback")!;

    expect(await body(await t.req(`/v1/forms/${ws.id}/domain`, { method: "PUT", json: { domain: "https://Anmeldung.Linde.example/" } }))).toEqual({ ok: true, domain: "anmeldung.linde.example" });
    expect((await t.req(`/v1/forms/${fb.id}/domain`, { method: "PUT", json: { domain: "anmeldung.linde.example" } })).status).toBe(409);
    expect((await t.req(`/v1/forms/${fb.id}/domain`, { method: "PUT", json: { domain: "fobu.example.org" } })).status).toBe(400);
    expect((await t.req(`/v1/forms/${fb.id}/domain`, { method: "PUT", json: { domain: "kein domain" } })).status).toBe(400);

    const hit = await t.app.request("/api/v1/public/by-host", { headers: { host: "anmeldung.linde.example:443" } });
    expect(await body(hit)).toEqual({ slug: "workshop" });
    const viaProxy = await t.app.request("/api/v1/public/by-host", { headers: { host: "fobu-web", "x-forwarded-host": "ANMELDUNG.linde.example" } });
    expect((await body(viaProxy)).slug).toBe("workshop");
    expect((await t.app.request("/api/v1/public/by-host", { headers: { host: "fobu.example.org" } })).status).toBe(404);
    expect((await body(await t.req(`/v1/forms/${ws.id}`))).customDomain).toBe("anmeldung.linde.example");

    await t.req(`/v1/forms/${ws.id}/domain`, { method: "PUT", json: { domain: null } });
    expect((await t.app.request("/api/v1/public/by-host", { headers: { host: "anmeldung.linde.example" } })).status).toBe(404);
  });
});
