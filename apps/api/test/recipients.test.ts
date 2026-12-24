import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { parseRecipientTable } from "../src/invites";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
});
afterEach(() => t.close());
const worker = () => processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });

async function person(email: string, extra: Record<string, unknown> = {}) {
  const inv = await body(await t.req("/v1/members/invite", { method: "POST", json: { email, ...extra } }));
  const token = inv.inviteUrl.split("#")[1];
  const res = await t.app.request(`/api/v1/auth/invitation/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: email.split("@")[0], password: "test-000000000" }) });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  const me = await body(await t.app.request("/api/v1/me", { headers: { cookie } }));
  const req = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("cookie", cookie);
    headers.set("x-fobu-request", "1");
    if (init.json !== undefined) headers.set("content-type", "application/json");
    return t.app.request(`/api${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  };
  return { id: me.id as string, req };
}

const TABLE = `E-Mail\tVorname\tNachname\tKurs
ada@example.de\tAda\tLovelace\tRobotik
ben@example.de\tBen\tBauer\t
kaputt\tX\tY\tZ`;

describe("Empfängerlisten", () => {
  it("liest Tabellen mit Kopfzeile (Excel, CSV mit Anführungszeichen)", () => {
    const r = parseRecipientTable(TABLE);
    expect(r.people).toEqual([
      { email: "ada@example.de", name: "Ada Lovelace", data: { vorname: "Ada", nachname: "Lovelace", kurs: "Robotik" } },
      { email: "ben@example.de", name: "Ben Bauer", data: { vorname: "Ben", nachname: "Bauer" } },
    ]);
    expect(r.columns.map((c) => c.key)).toEqual(["vorname", "nachname", "kurs"]);
    expect(r.invalid).toEqual(["kaputt\tX\tY\tZ"]);
    const csv = parseRecipientTable(`Name;E-Mail;Schule/Ort\n"Müller; Eva";EVA@example.de;"Gymnasium Eberbach"`);
    expect(csv.people[0]).toEqual({ email: "eva@example.de", name: "Müller; Eva", data: { schule_ort: "Gymnasium Eberbach" } });
    // Ohne Kopfzeile wie bisher
    expect(parseRecipientTable("Ada <ada@example.de>").people).toEqual([{ email: "ada@example.de", name: "Ada", data: {} }]);
  });

  it("Freigabe an eine Gruppe: Ansehen heißt nutzen, nicht ändern; andere sehen nichts", async () => {
    await t.login();
    const fb = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    const list = await body(await t.req("/v1/recipient-lists", { method: "POST", json: { name: "Kursleitungen" } }));
    const imp = await body(await t.req(`/v1/recipient-lists/${list.id}/recipients`, { method: "POST", json: { text: TABLE } }));
    expect(imp).toMatchObject({ added: 2, updated: 0, invalid: ["kaputt\tX\tY\tZ"] });
    // Erneut einfügen aktualisiert und ergänzt, ohne Leeres zu überschreiben
    expect(await body(await t.req(`/v1/recipient-lists/${list.id}/recipients`, { method: "POST", json: { text: "E-Mail\tKurs\nben@example.de\tFotografie" } }))).toMatchObject({ added: 0, updated: 1 });
    const rows = await body(await t.req(`/v1/recipient-lists/${list.id}/recipients`));
    expect(rows.find((r: { email: string }) => r.email === "ben@example.de")).toMatchObject({ name: "Ben Bauer", data: { vorname: "Ben", kurs: "Fotografie" } });

    const team = await body(await t.req("/v1/admin/groups", { method: "POST", json: { name: "Kursteam" } }));
    const lea = await person("lea@example.de", { groupIds: [team.id] });
    const max = await person("max@example.de");
    expect(await body(await lea.req("/v1/recipient-lists"))).toEqual([]);
    await t.req("/v1/grants", { method: "PUT", json: { type: "recipient_list", id: list.id, subjectType: "group", subjectId: team.id, level: "view" } });
    await t.req("/v1/grants", { method: "PUT", json: { type: "form", id: fb, subjectType: "user", subjectId: lea.id, level: "edit" } });

    const seen = await body(await lea.req("/v1/recipient-lists"));
    expect(seen.map((l: { name: string; access: string; count: number }) => [l.name, l.access, l.count])).toEqual([["Kursleitungen", "view", 2]]);
    expect((await lea.req(`/v1/recipient-lists/${list.id}/recipients`, { method: "POST", json: { text: "x@example.de" } })).status).toBe(403);
    expect((await lea.req(`/v1/recipient-lists/${list.id}`, { method: "DELETE" })).status).toBe(403);
    expect(await body(await max.req("/v1/recipient-lists"))).toEqual([]);
    expect((await max.req(`/v1/recipient-lists/${list.id}/recipients`)).status).toBe(404);

    // Lea übernimmt die Liste in ihr Formular
    const r = await body(await lea.req(`/v1/forms/${fb}/invitees/from-lists`, { method: "POST", json: { listIds: [list.id] } }));
    expect(r).toMatchObject({ added: 2, skipped: 0 });
    expect((await body(await lea.req(`/v1/forms/${fb}/invitees/from-lists`, { method: "POST", json: { listIds: [list.id] } }))).skipped).toBe(2);
  });

  it("Einladung aus einer Liste: Platzhalter, Hidden Field im Link, Abmeldung nur per Bestätigung – oder gar nicht", async () => {
    await t.login();
    const fb = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    await t.req(`/v1/forms/${fb}/automations`, { method: "PUT", json: { invitations: { subject: "Feedback {{invite:kurs|Kurs}}", body: "Hallo {{invite:vorname|du}}!" } } });
    const list = await body(await t.req("/v1/recipient-lists", { method: "POST", json: { name: "Kursleitungen" } }));
    await t.req(`/v1/recipient-lists/${list.id}/recipients`, { method: "POST", json: { text: TABLE } });
    const members = await body(await t.req("/v1/recipient-lists", { method: "POST", json: { name: "Mitglieder", allowUnsubscribe: false } }));
    await t.req(`/v1/recipient-lists/${members.id}/recipients`, { method: "POST", json: { text: "E-Mail\tName\ncleo@example.de\tCleo Klein\nada@example.de\tAda L." } });

    const r = await body(await t.req(`/v1/forms/${fb}/invitees/from-lists`, { method: "POST", json: { listIds: [list.id, members.id] } }));
    expect(r.added).toBe(3); // Ada nur einmal
    await t.req(`/v1/forms/${fb}/invitees/send`, { method: "POST", json: {} });
    await worker();
    const ada = t.mailer.sent.find((m) => m.to === "ada@example.de")!;
    expect(ada.subject).toBe("Feedback Robotik");
    expect(ada.text).toContain("Hallo Ada!");
    expect(ada.text).toMatch(/\/f\/feedback\?i=[A-Za-z0-9_-]+&kurs=Robotik/);
    expect(ada.html).toContain("Keine Einladungen mehr aus „Kursleitungen“");
    expect(ada.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(t.mailer.sent.find((m) => m.to === "ben@example.de")!.subject).toBe("Feedback Kurs");
    // Mitgliederliste ohne Abmeldung: kein Abmelde- und kein Erinnerungs-Stopplink
    const cleo = t.mailer.sent.find((m) => m.to === "cleo@example.de")!;
    expect(cleo.html).not.toContain("Keine Einladungen mehr");
    expect(cleo.html).not.toContain("Keine Erinnerungen mehr");
    expect(cleo.headers).toBeUndefined();

    // Abmelden: GET (z. B. Virenscanner) ändert nichts, erst der Knopf (POST)
    const url = /Keine Einladungen mehr aus „Kursleitungen“: (\S+)/.exec(ada.text)![1]!.replace("https://fobu.example", "");
    expect(await (await t.app.request(url)).text()).toContain("Abmelden");
    const recipient = async () => (await t.db.select().from(schema.recipients).where(eq(schema.recipients.email, "ada@example.de"))).find((x) => x.listId === list.id)!;
    expect((await recipient()).unsubscribedAt).toBeNull();
    expect(await (await t.app.request(url, { method: "POST" })).text()).toContain("Erledigt");
    expect((await recipient()).unsubscribedAt).toBeTruthy();
    // Bei der nächsten Übernahme wird Ada übersprungen und gezählt
    const form2 = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "workshop")!.id;
    expect(await body(await t.req(`/v1/forms/${form2}/invitees/from-lists`, { method: "POST", json: { listIds: [list.id] } }))).toMatchObject({ added: 1, unsubscribed: 1 });
    // Ohne erlaubte Abmeldung gibt es den Link nicht
    const cleoToken = /\?i=([A-Za-z0-9_-]+)/.exec(cleo.text)![1]!;
    expect((await t.app.request(`/api/v1/public/invites/${cleoToken}/unsubscribe`, { method: "GET" })).status).toBe(404);

    // Datenschutz: Auskunft und Löschung finden die Einträge
    const found = await body(await t.req("/v1/privacy/search?email=ada@example.de"));
    expect(found.recipientLists.map((x: { listName: string }) => x.listName).sort()).toEqual(["Kursleitungen", "Mitglieder"]);
    const del = await body(await t.req("/v1/privacy/delete", { method: "POST", json: { email: "ada@example.de", confirm: "ada@example.de" } }));
    expect(del.recipients).toBe(2);
  });
});
