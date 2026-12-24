import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

/** Konto per Einladung anlegen und als diese Person Anfragen stellen. */
async function person(email: string, extra: Record<string, unknown> = {}) {
  const inv = await body(await t.req("/v1/members/invite", { method: "POST", json: { email, ...extra } }));
  const token = inv.inviteUrl.split("#")[1];
  const res = await t.app.request(`/api/v1/auth/invitation/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: email.split("@")[0], password: "test-000000000" }) });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  const me = await body(await t.app.request("/api/v1/me", { headers: { cookie } }));
  const req = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("cookie", cookie);
    if (init.json !== undefined) headers.set("content-type", "application/json");
    return t.app.request(`/api${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  };
  return { id: me.id as string, req };
}

describe("Rechte", () => {
  it("vergibt Stufen über Ordner, Gruppen und einzelne Formulare – mit Vererbung", async () => {
    await t.login();
    const forms = (await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>;
    const ws = forms.find((f) => f.slug === "workshop")!.id;
    const fb = forms.find((f) => f.slug === "feedback")!.id;

    const kurse = await body(await t.req("/v1/folders", { method: "POST", json: { name: "Kurse" } }));
    const robotik = await body(await t.req("/v1/folders", { method: "POST", json: { name: "Robotik", parentId: kurse.id } }));
    await t.req(`/v1/forms/${ws}/folder`, { method: "PUT", json: { folderId: robotik.id } });

    const team = await body(await t.req("/v1/admin/groups", { method: "POST", json: { name: "Kursteam" } }));
    const lea = await person("lea@example.de", { groupIds: [team.id] });
    const max = await person("max@example.de");

    // Ohne Freigabe: nichts sichtbar, Zugriff wie „gibt es nicht“
    expect(await body(await lea.req("/v1/forms"))).toEqual([]);
    expect((await lea.req(`/v1/forms/${ws}`)).status).toBe(404);

    // Gruppe bekommt „Ansehen“ auf den Oberordner → vererbt auf Unterordner und Formular
    await t.req("/v1/grants", { method: "PUT", json: { type: "folder", id: kurse.id, subjectType: "group", subjectId: team.id, level: "view" } });
    const seen = await body(await lea.req("/v1/forms"));
    expect(seen.map((f: { id: string; access: string }) => [f.id, f.access])).toEqual([[ws, "view"]]);
    expect((await lea.req(`/v1/forms/${ws}/summary`)).status).toBe(200);
    // „Ansehen“ heißt: keine Einzelantworten, kein Export, kein Bearbeiten
    expect((await lea.req(`/v1/forms/${ws}/submissions`)).status).toBe(403);
    expect((await lea.req(`/v1/forms/${ws}/export.csv`)).status).toBe(403);
    expect((await lea.req(`/v1/forms/${ws}`, { method: "PUT", json: { definition: {} } })).status).toBe(403);
    // Ordnerbaum: Lea sieht Kurse und Robotik
    expect((await body(await lea.req("/v1/folders"))).folders.map((f: { name: string }) => f.name).sort()).toEqual(["Kurse", "Robotik"]);

    // Persönlich mehr auf das einzelne Formular: höchste Stufe gewinnt
    await t.req("/v1/grants", { method: "PUT", json: { type: "form", id: ws, subjectType: "user", subjectId: lea.id, level: "responses" } });
    expect((await lea.req(`/v1/forms/${ws}/submissions`)).status).toBe(200);
    expect((await lea.req(`/v1/forms/${ws}/automations`)).status).toBe(403);

    // Geerbte Freigaben sind sichtbar
    const g = await body(await t.req(`/v1/grants?type=form&id=${ws}`));
    expect(g.direct.map((x: { subjectLabel: string; level: string }) => [x.subjectLabel, x.level])).toEqual([["lea", "responses"]]);
    expect(g.inherited[0]).toMatchObject({ subjectLabel: "Kursteam", level: "view", inheritedFrom: "Ordner „Kurse“" });

    // „Alle Formulare“ (root) für Max: Bearbeiten überall, aber keine Freigaben/Automationen
    await t.req("/v1/grants", { method: "PUT", json: { type: "root", subjectType: "user", subjectId: max.id, level: "edit" } });
    expect((await body(await max.req("/v1/forms"))).length).toBe(forms.length);
    expect((await max.req(`/v1/forms/${fb}/publish`, { method: "POST", json: {} })).ok).toBe(true);
    expect((await max.req(`/v1/forms/${fb}/shares`)).status).toBe(403);
    expect((await max.req("/v1/grants", { method: "PUT", json: { type: "form", id: fb, subjectType: "user", subjectId: lea.id, level: "manage" } })).status).toBe(403);
    // Max legt ein Formular an → er verwaltet es selbst
    const own = await body(await max.req("/v1/forms", { method: "POST", json: { title: "Max' Umfrage" } }));
    expect(own.access).toBe("manage");
    expect((await max.req(`/v1/forms/${own.id}/automations`)).status).toBe(200);

    // Gruppe verlassen → Ordnerrecht weg, persönliche Freigabe bleibt
    await t.req(`/v1/admin/users/${lea.id}`, { method: "PUT", json: { groupIds: [] } });
    expect((await body(await lea.req("/v1/forms"))).map((f: { access: string }) => f.access)).toEqual(["responses"]);

    // Ordner löschen: Formular wandert eine Ebene nach oben
    const del = await t.req(`/v1/folders/${robotik.id}`, { method: "DELETE", json: {} });
    expect((await body(await t.req("/v1/forms"))).find((f: { id: string }) => f.id === ws).folderId).toBe(kurse.id);
    expect((await t.req(`/v1/folders/${kurse.id}`, { method: "PUT", json: { parentId: kurse.id } })).status).toBe(409);
  });

  it("deaktiviert Konten, setzt Passwörter per Link zurück und protokolliert", async () => {
    await t.login();
    const ben = await person("ben@example.de", { rootLevel: "view" });
    expect((await ben.req("/v1/forms")).status).toBe(200);
    await t.req(`/v1/admin/users/${ben.id}`, { method: "PUT", json: { disabled: true } });
    expect((await ben.req("/v1/forms")).status).toBe(401);
    const login = await t.app.request("/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "ben@example.de", password: "test-000000000" }) });
    expect(login.status).toBe(403);
    await t.req(`/v1/admin/users/${ben.id}`, { method: "PUT", json: { disabled: false } });

    const reset = await body(await t.req(`/v1/admin/users/${ben.id}/reset`, { method: "POST", json: {} }));
    const token = reset.url.split("#")[1];
    expect((await body(await t.app.request(`/api/v1/auth/reset/${token}`))).email).toBe("ben@example.de");
    const set = await t.app.request(`/api/v1/auth/reset/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "ganz-neues-passwort" }) });
    expect(set.status).toBe(200);
    expect((await t.app.request(`/api/v1/auth/reset/${token}`)).status).toBe(410);

    // Letzter Administrator kann nicht herabgestuft werden; Mitglieder sehen den Admin-Bereich nicht
    const me = await body(await t.req("/v1/me"));
    expect((await t.req(`/v1/admin/users/${me.id}`, { method: "PUT", json: { role: "member" } })).status).toBe(409);
    expect((await ben.req("/v1/admin/users")).status).toBe(401); // Sitzung durch Reset beendet
    const log = await body(await t.req("/v1/admin/audit"));
    const actions = log.items.map((i: { action: string }) => i.action);
    expect(actions).toEqual(expect.arrayContaining(["auth.login", "user.invite", "user.update", "user.reset_link", "auth.password_reset"]));
    expect((await body(await t.req("/v1/admin/audit?action=user."))).items.every((i: { action: string }) => i.action.startsWith("user."))).toBe(true);
  });
});

describe("Ansehen ohne Einzelantworten", () => {
  it("liefert in der Auswertung keine einzelnen Freitexte", async () => {
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { f_nps: 9, f_rating: 4, f_tempo: 3, f_wieder: "c_ja", f_lob: "Geheimer Einzeltext von Ada" } } });
    await t.login();
    const fb = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    const ida = await person("ida@example.de", { rootLevel: "view" });
    const s = JSON.stringify(await body(await ida.req(`/v1/forms/${fb}/summary`)));
    expect(s).not.toContain("Geheimer Einzeltext");
    expect(s).toContain('"total":1');
    expect(JSON.stringify(await body(await t.req(`/v1/forms/${fb}/summary`)))).toContain("Geheimer Einzeltext");
  });
});
