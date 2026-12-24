import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
});
afterEach(() => t.close());

describe("Team", () => {
  it("lädt ein, die Einladung legt ein Konto an und gilt nur einmal", async () => {
    await t.login();
    const inv = await t.req("/v1/members/invite", { method: "POST", json: { email: "Lea@Example.de", role: "member" } });
    expect(inv.status).toBe(201);
    const { inviteUrl, mailed } = await body(inv);
    expect(mailed).toBe(true);
    expect(t.mailer.sent[0]!.to).toBe("lea@example.de");
    const token = inviteUrl.split("#")[1];
    expect(inviteUrl.startsWith("https://fobu.example/app/einladung#")).toBe(true);

    expect(await body(await t.req(`/v1/auth/invitation/${token}`))).toMatchObject({ email: "lea@example.de", role: "member" });
    expect((await t.req(`/v1/auth/invitation/${token}`, { method: "POST", json: { name: "Lea", password: "kurz" } })).status).toBe(400);
    const accept = await t.app.request(`/api/v1/auth/invitation/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Lea", password: "sehr-geheim-123" }) });
    expect(accept.status).toBe(200);
    const leaCookie = accept.headers.get("set-cookie")!.split(";")[0]!;
    // Lea sieht die Formulare, darf als Leserin aber nichts ändern
    const me = await body(await t.app.request("/api/v1/me", { headers: { cookie: leaCookie } }));
    expect(me).toMatchObject({ email: "lea@example.de", role: "member" });
    expect((await t.app.request("/api/v1/forms", { headers: { cookie: leaCookie } })).status).toBe(200);
    expect((await t.app.request("/api/v1/forms", { method: "POST", headers: { cookie: leaCookie, "content-type": "application/json" }, body: JSON.stringify({ title: "x" }) })).status).toBe(403);

    expect((await t.req(`/v1/auth/invitation/${token}`)).status).toBe(410);
    const list = await body(await t.req("/v1/members"));
    expect(list.members.map((m: { email: string }) => m.email)).toEqual(["admin@test.de", "lea@example.de"]);
  });

  it("schützt den letzten Inhaber und erlaubt nur Inhabern die Verwaltung", async () => {
    await t.login();
    const me = await body(await t.req("/v1/me"));
    expect((await t.req(`/v1/members/${me.id}`, { method: "PUT", json: { role: "member" } })).status).toBe(409);
    expect((await t.req(`/v1/members/${me.id}`, { method: "DELETE", headers: { "x-fobu-request": "1" } })).status).toBe(409);
  });

  it("ändert das Passwort nur mit dem aktuellen Passwort", async () => {
    await t.login();
    expect((await t.req("/v1/me/password", { method: "POST", json: { current: "falsch", next: "neues-passwort-1" } })).status).toBe(403);
    expect((await t.req("/v1/me/password", { method: "POST", json: { current: "geheim12345", next: "neues-passwort-1" } })).status).toBe(200);
    const login = await t.req("/v1/auth/login", { method: "POST", json: { email: "admin@test.de", password: "neues-passwort-1" } });
    expect(login.status).toBe(200);
  });
});
