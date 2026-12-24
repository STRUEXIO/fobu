import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
  await t.login();
});
afterEach(() => t.close());

/** Konto per Einladung anlegen und als diese Person Anfragen stellen. */
async function person(email: string, extra: Record<string, unknown> = {}) {
  const inv = await body(await t.req("/v1/members/invite", { method: "POST", json: { email, ...extra } }));
  const token = inv.inviteUrl.split("#")[1];
  const res = await t.app.request(`/api/v1/auth/invitation/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: email.split("@")[0], password: "test-000000000" }) });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  return (path: string) => t.app.request(`/api${path}`, { headers: { cookie } });
}

const definition = {
  schemaVersion: 1,
  title: "Anmeldung mit Begleitung",
  pages: [
    {
      id: "p1",
      blocks: [
        { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
        { id: "f_mail", type: "email", key: "mail", label: "E-Mail", required: true },
        { id: "f_essen", type: "single_choice", key: "essen", label: "Essen", allowOther: true, choices: [{ id: "c_fleisch", label: "Fleisch" }, { id: "c_veggie", label: "Vegetarisch" }] },
        {
          id: "f_begl",
          type: "group",
          key: "begleitung",
          label: "Begleitpersonen",
          itemLabel: "Begleitperson",
          minItems: 0,
          fields: [
            { id: "b_name", type: "short_text", key: "name", label: "Name" },
            { id: "b_mail", type: "email", key: "mail", label: "E-Mail" },
            { id: "b_bem", type: "long_text", key: "bem", label: "Bemerkung" },
          ],
        },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Danke" }],
};

async function prepare() {
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Begleitung", definition } }));
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const send = async (answers: unknown, other: Record<string, string> = {}) => {
    const r = await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers, other } });
    expect(r.status).toBe(201);
    return (await body(r)).submissionId as string;
  };
  return { formId: created.id as string, send };
}

describe("Gruppen: Rechte und Datenschutz (N01, N02)", () => {
  it("gibt reinen Betrachtern auch in Unterfragen und Vergleichen keine Einzelantworten", async () => {
    const { formId, send } = await prepare();
    await send(
      { f_name: "Ada", f_mail: "ada@example.org", f_essen: "__other__", f_begl: [{ b_name: "Nestor", b_mail: "nested@example.org", b_bem: "Geheime Bemerkung" }] },
      { f_essen: "Glutenfrei für Ada" },
    );
    const viewer = await person("ida@example.de", { rootLevel: "view" });

    for (const path of [`/v1/forms/${formId}/summary`, `/v1/forms/${formId}/summary/compare?by=field:f_essen`]) {
      const r = await viewer(path);
      expect(r.status).toBe(200);
      const s = JSON.stringify(await body(r));
      expect(s).not.toContain("nested@example.org");
      expect(s).not.toContain("Geheime Bemerkung");
      expect(s).not.toContain("Glutenfrei für Ada");
      expect(s).not.toContain("ada@example.org");
    }
    // Volle Auswertung mit Antwortrechten weiterhin vollständig
    const full = JSON.stringify(await body(await t.req(`/v1/forms/${formId}/summary`)));
    expect(full).toContain("nested@example.org");
    expect(full).toContain("Glutenfrei für Ada");

    // Segment über Freitext/E-Mail wäre eine Ja/Nein-Abfrage auf eine Person
    expect((await viewer(`/v1/forms/${formId}/summary?field=f_mail&value=ada@example.org`)).status).toBe(400);
    expect((await viewer(`/v1/forms/${formId}/summary?field=f_essen&value=c_veggie`)).status).toBe(200);
  });

  it("findet Adressen in Gruppeneinträgen; Auskunft und Löschung betreffen nur diese Einträge", async () => {
    const { formId, send } = await prepare();
    const adaId = await send({
      f_name: "Ada",
      f_mail: "ada@example.org",
      f_begl: [
        { b_name: "Nestor", b_mail: "Nested@Example.org " },
        { b_name: "Olga", b_mail: "olga@example.org" },
      ],
    });
    const nestorOwn = await send({ f_name: "Nestor", f_mail: "nested@example.org" });

    const found = await body(await t.req("/v1/privacy/search?email=nested@example.org"));
    expect(found.submissions).toHaveLength(2);
    expect(found.submissions.find((s: { id: string }) => s.id === adaId)).toMatchObject({ scope: "entries", entries: 1 });
    expect(found.submissions.find((s: { id: string }) => s.id === nestorOwn)).toMatchObject({ scope: "submission" });

    const exp = await body(await t.req("/v1/privacy/export?email=nested@example.org"));
    const foreign = exp.antworten.find((a: { hinweis?: string }) => a.hinweis);
    const text = JSON.stringify(foreign);
    expect(text).toContain("Nestor");
    expect(text).not.toContain("Olga");
    expect(text).not.toContain("ada@example.org");

    const del = await body(await t.req("/v1/privacy/delete", { method: "POST", json: { email: "nested@example.org", confirm: "nested@example.org" } }));
    expect(del).toMatchObject({ ok: true, submissions: 1, entries: 1 });
    expect((await body(await t.req("/v1/privacy/search?email=nested@example.org"))).submissions).toHaveLength(0);

    // Adas Antwort bleibt – ohne Nestor, mit Olga
    const ada = await body(await t.req(`/v1/forms/${formId}/submissions/${adaId}`));
    expect(ada.answers ?? ada.submission?.answers).toMatchObject({ f_name: "Ada", f_begl: [{ b_name: "Olga", b_mail: "olga@example.org" }] });
    expect((await t.req(`/v1/forms/${formId}/submissions/${nestorOwn}`)).status).toBe(404);
  });
});
