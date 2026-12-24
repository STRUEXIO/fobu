import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { workshop } from "@fobu/examples";
import { buildIcs, escapeText, fold } from "../src/ics";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
});
afterEach(() => t.close());

const answers = (vorname: string, email: string) => ({
  f_vorname: vorname,
  f_nachname: "Test",
  f_geburt: "2013-04-02",
  f_email: email,
  f_telefon: "06271 12345",
  f_termin: "c_sa",
  f_laptop: true,
  f_foto: true,
  f_datenschutz: true,
});

async function setupWorkshop() {
  await t.login();
  const input = structuredClone(workshop);
  const termin = input.pages[1]!.blocks[0] as { choices: Array<Record<string, unknown>>; waitlist?: boolean };
  termin.choices[0] = { ...termin.choices[0], capacity: 1, startsAt: "2026-11-14T10:00", endsAt: "2026-11-14T16:00", location: "linde Labor, Karlsruhe" };
  termin.waitlist = true;
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: input.title, definition: input } }));
  const pub = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  await t.req(`/v1/forms/${created.id}/automations`, { method: "PUT", json: { confirmation: { enabled: true, emailFieldId: "f_email", allowCancel: true } } });
  return { formId: created.id as string, slug: created.slug as string, versionId: pub.versionId as string };
}

const worker = () => processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
const tokenFrom = (text: string) => /verwalten#([A-Za-z0-9_-]+)/.exec(text)![1]!;

describe("Kalenderdatei", () => {
  it("erzeugt gültiges iCalendar mit Zeitzone, Maskierung und Zeilenfaltung", () => {
    const ics = buildIcs([{ uid: "a@fobu", start: "2026-11-14T10:00", end: "2026-11-14T16:00", summary: "Robotik; Teil 1, Grundlagen", location: "Labor" }], { now: new Date("2026-10-01T12:00:00Z") });
    expect(ics).toContain("DTSTART;TZID=Europe/Berlin:20261114T100000");
    expect(ics).toContain("DTEND;TZID=Europe/Berlin:20261114T160000");
    expect(ics).toContain("SUMMARY:Robotik\\; Teil 1\\, Grundlagen");
    expect(ics).toContain("DTSTAMP:20261001T120000Z");
    expect(ics).toContain("BEGIN:VTIMEZONE");
    expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(escapeText("a\nb")).toBe("a\\nb");
    expect(fold("x".repeat(160)).split("\r\n ")).toHaveLength(3);
    // Ohne Ende: eine Stunde
    expect(buildIcs([{ uid: "b", start: "2026-12-31T23:30", summary: "Silvester" }])).toContain("DTEND;TZID=Europe/Berlin:20270101T003000");
  });
});

describe("Warteliste & Storno", () => {
  it("setzt auf die Warteliste, schickt Kalender und Storno-Link, lässt nach Storno nachrücken", async () => {
    const { formId, slug, versionId } = await setupWorkshop();
    const post = (a: Record<string, unknown>) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: a } });

    expect(await body(await post(answers("Ada", "ada@example.de")))).toMatchObject({ ok: true, waitlisted: false });
    expect(await body(await post(answers("Ben", "ben@example.de")))).toMatchObject({ ok: true, waitlisted: true });
    expect((await body(await t.req(`/v1/public/forms/${slug}`))).remaining["f_termin:c_sa"]).toBe(0);

    await worker();
    const ada = t.mailer.sent.find((m) => m.to === "ada@example.de")!;
    const ben = t.mailer.sent.find((m) => m.to === "ben@example.de")!;
    expect(ada.attachments?.[0]?.filename).toBe("termin.ics");
    expect(ada.attachments?.[0]?.content).toContain("LOCATION:linde Labor\\, Karlsruhe");
    expect(ada.text).toContain(`https://fobu.example/f/${slug}/verwalten#`);
    expect(ben.text).toContain("Warteliste");
    expect(ben.attachments).toBeUndefined();

    // Ada storniert selbst über den Link
    const token = tokenFrom(ada.text);
    const view = await body(await t.req(`/v1/public/manage/${token}`));
    expect(view).toMatchObject({ status: "confirmed", cancellable: true, title: "Anmeldung Robotik-Workshop" });
    expect(view.items.find((i: { label: string }) => i.label === "Vorname").value).toBe("Ada");
    expect(await body(await t.req(`/v1/public/manage/${token}/cancel`, { method: "POST", json: {} }))).toMatchObject({ ok: true, alreadyCancelled: false });
    expect((await body(await t.req(`/v1/public/manage/${token}`))).status).toBe("cancelled");
    expect(await body(await t.req(`/v1/public/manage/${token}/cancel`, { method: "POST", json: {} }))).toMatchObject({ alreadyCancelled: true });

    // Ben rückt nach und bekommt eine Mail mit Kalender
    t.mailer.sent.length = 0;
    await worker();
    const promoted = t.mailer.sent.find((m) => m.to === "ben@example.de")!;
    expect(promoted.subject).toContain("nachgerückt");
    expect(promoted.attachments?.[0]?.filename).toBe("termin.ics");
    expect((await body(await t.req(`/v1/public/forms/${slug}`))).remaining["f_termin:c_sa"]).toBe(0);

    const list = await body(await t.req(`/v1/forms/${formId}/submissions`));
    expect(list.items.map((s: { status: string }) => s.status).sort()).toEqual(["cancelled", "confirmed"]);
    const csv = await (await t.req(`/v1/forms/${formId}/export.csv`)).text();
    expect(csv).toContain("storniert");
    expect(csv).toContain("bestätigt");
  });

  it("lässt die Verwaltung stornieren und lehnt ungültige Links ab", async () => {
    const { formId, versionId } = await setupWorkshop();
    const sub = await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: answers("Ada", "ada@example.de") } }));
    const res = await t.req(`/v1/forms/${formId}/submissions/${sub.submissionId}/cancel`, { method: "POST", json: {} });
    expect(await body(res)).toMatchObject({ ok: true, cancelled: true });
    expect((await t.req("/v1/public/manage/ungueltiger-token-1234567890")).status).toBe(404);
  });
});

describe("Duplikatschutz", () => {
  it("lässt pro E-Mail-Adresse nur eine Antwort zu, Stornierte zählen nicht", async () => {
    await t.login();
    const input = structuredClone(workshop);
    input.settings = { ...input.settings, uniqueFieldId: "f_email" };
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: input.title, definition: input } }));
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const post = (email: string) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: answers("Ada", email) } });
    const first = await body(await post("ada@example.de"));
    const dup = await post("  ADA@example.de ");
    expect(dup.status).toBe(409);
    expect((await body(dup)).errors.f_email[0].code).toBe("duplicate");
    expect((await post("ben@example.de")).status).toBe(201);
    await t.req(`/v1/forms/${created.id}/submissions/${first.submissionId}/cancel`, { method: "POST", json: {} });
    expect((await post("ada@example.de")).status).toBe(201);

    // Auch beim Ändern: kein Wechsel auf eine Adresse, die schon eine andere Antwort hat.
    const list = await body(await t.req(`/v1/forms/${created.id}/submissions`));
    const ben = list.items.find((x: { answers: Record<string, unknown> }) => x.answers.f_email === "ben@example.de");
    const clash = await t.req(`/v1/forms/${created.id}/submissions/${ben.id}`, { method: "PATCH", json: { answers: { f_email: "Ada@Example.de" } } });
    expect(clash.status).toBe(409);
    expect((await body(clash)).errors.f_email[0].code).toBe("duplicate");
    expect((await t.req(`/v1/forms/${created.id}/submissions/${ben.id}`, { method: "PATCH", json: { answers: { f_email: "ben2@example.de" } } })).status).toBe(200);
    expect((await post("ben@example.de")).status).toBe(201);
    expect((await post("BEN2@example.de")).status).toBe(409);

    // Duplikatfeld aus- und wieder einschalten: Schlüssel werden beim Veröffentlichen nachgezogen.
    const republish = async (unique: string | undefined) => {
      const d = await body(await t.req(`/v1/forms/${created.id}`));
      const settings = { ...d.draft.settings };
      if (unique) settings.uniqueFieldId = unique;
      else delete settings.uniqueFieldId;
      await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft: { ...d.draft, settings } } });
      return (await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }))).versionId as string;
    };
    const v2 = await republish(undefined);
    const post2 = (v: string, email: string) => t.req(`/v1/public/versions/${v}/submissions`, { method: "POST", json: { answers: answers("Cem", email) } });
    expect((await post2(v2, "cem@example.de")).status).toBe(201);
    expect((await post2(v2, "cem@example.de")).status).toBe(201);
    const v3 = await republish("f_email");
    expect((await post2(v3, "ada@example.de")).status).toBe(409);
    expect((await post2(v3, "cem@example.de")).status).toBe(409);
    expect((await post2(v3, "dora@example.de")).status).toBe(201);
  });
});

describe("E-Mails in der Sprache der Antwort", () => {
  it("schickt die Bestätigung auf Englisch, wenn auf Englisch ausgefüllt wurde", async () => {
    await t.login();
    const input = structuredClone(workshop);
    input.settings = { ...input.settings, languages: ["en"] };
    input.translations = { en: { title: "Robotics workshop", "block.f_vorname.label": "First name" } };
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: input.title, definition: input } }));
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    await t.req(`/v1/forms/${created.id}/automations`, {
      method: "PUT",
      json: { confirmation: { enabled: true, emailFieldId: "f_email", subject: "Danke!", body: "Hallo {{field:vorname}}", translations: { en: { subject: "Thanks, {{field:vorname}}!", body: "Hi {{field:vorname}}" } } } },
    });
    const send = (email: string, language?: string) =>
      t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: answers("Ada", email), ...(language ? { language } : {}) } });
    await send("en@example.de", "en");
    await send("de@example.de");
    await send("xx@example.de", "fr"); // nicht angeboten → Grundsprache
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
    const en = t.mailer.sent.find((m) => m.to === "en@example.de")!;
    expect(en.subject).toBe("Thanks, Ada!");
    expect(en.text).toContain("Hi Ada");
    expect(en.text).toContain("Your answers:");
    expect(en.text).toContain("First name: Ada");
    const de = t.mailer.sent.find((m) => m.to === "de@example.de")!;
    expect(de.subject).toBe("Danke!");
    expect(de.text).toContain("Deine Angaben:");
    expect(t.mailer.sent.find((m) => m.to === "xx@example.de")!.subject).toBe("Danke!");
  });
});

describe("Kontingente über Versionen (N07)", () => {
  it("Änderung und Nachrücken nutzen die Kontingente der aktuellen Veröffentlichung", async () => {
    await t.login();
    const input = structuredClone(workshop);
    const termin = input.pages[1]!.blocks[0] as { choices: Array<Record<string, unknown>>; waitlist?: boolean };
    termin.waitlist = true;
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: input.title, definition: input } }));
    const v1 = (await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }))).versionId;
    const send = async (versionId: string, vorname: string, termin: string) => {
      const r = await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...answers(vorname, `${vorname.toLowerCase()}@example.org`), f_termin: termin } } });
      expect(r.status).toBe(201);
      return (await body(r)).submissionId as string;
    };
    await send(v1, "Ben", "c_so");
    const ada = await send(v1, "Ada", "c_sa");

    // Version 2: Sonntag nur noch ein Platz – und der ist belegt
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    draft.pages[1].blocks[0].choices[1].capacity = 1;
    await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
    await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} });

    // Adas alte Antwort (Version 1) auf Sonntag ändern: abgelehnt, obwohl Version 1 noch 12 Plätze hatte
    const r = await t.req(`/v1/forms/${created.id}/submissions/${ada}`, { method: "PATCH", json: { answers: { f_termin: "c_so" } } });
    expect(r.status).toBe(409);
    expect((await body(r)).errors.f_termin[0].code).toBe("capacity");

    // Warteliste: Cleo will Sonntag (Version 1 offen ausgefüllt) → wartet; Ben storniert → Cleo rückt nach (aktuelles Limit 1)
    const cleo = await send(v1, "Cleo", "c_so");
    const list = async () => (await body(await t.req(`/v1/forms/${created.id}/submissions`))).items as Array<{ id: string; status: string }>;
    expect((await list()).find((s) => s.id === cleo)!.status).toBe("waitlist");
    const ben = (await list()).find((s) => s.id !== ada && s.id !== cleo)!.id;
    await t.req(`/v1/forms/${created.id}/submissions/${ben}/cancel`, { method: "POST", json: {} });
    const after = await list();
    expect(after.find((s) => s.id === cleo)!.status).toBe("confirmed");
    // Nur einer passt aufs aktuelle Limit
    expect(after.filter((s) => s.status === "confirmed").length).toBe(2);
  });
});
