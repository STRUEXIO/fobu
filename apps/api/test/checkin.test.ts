import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { workshop } from "@fobu/examples";
import { isCheckinCode, newCheckinCode } from "../src/checkin";
import { processDueJobs } from "../src/jobs";
import { schema } from "../src/db/client";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
});
afterEach(() => t.close());

const answers = (vorname: string, nachname: string, email: string) => ({
  f_vorname: vorname,
  f_nachname: nachname,
  f_geburt: "2013-04-02",
  f_email: email,
  f_telefon: "06271 12345",
  f_termin: "c_sa",
  f_laptop: true,
  f_foto: true,
  f_datenschutz: true,
});

describe("Check-in", () => {
  it("erzeugt lesbare Codes ohne verwechselbare Zeichen", () => {
    for (let i = 0; i < 50; i++) {
      const c = newCheckinCode();
      expect(isCheckinCode(c)).toBe(true);
      expect(c).not.toMatch(/[01IOL]/);
    }
  });

  it("schickt ein QR-Ticket, checkt per Code ein und zeigt die Teilnehmerliste", async () => {
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "workshop")!.id;
    const { versionId } = await body(await t.req("/v1/public/forms/workshop"));
    await t.req(`/v1/forms/${id}/automations`, { method: "PUT", json: { confirmation: { enabled: true, emailFieldId: "f_email", includeTicket: true } } });
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: answers("Ada", "Lovelace", "ada@example.de") } });
    const ben = await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: answers("Ben", "Bauer", "ben@example.de") } }));
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });

    const mail = t.mailer.sent.find((m) => m.to === "ada@example.de")!;
    const qr = mail.attachments!.find((a) => a.cid === "ticket-qr")!;
    expect(qr).toMatchObject({ contentType: "image/gif", encoding: "base64" });
    expect(Buffer.from(qr.content, "base64").subarray(0, 3).toString()).toBe("GIF");
    expect(mail.html).toContain('src="cid:ticket-qr"');
    const code = /Dein Ticket: ([A-Z0-9]{10})/.exec(mail.text)![1]!;

    const view = await body(await t.req(`/v1/checkin/${code}`));
    expect(view).toMatchObject({ name: "Ada Lovelace", status: "confirmed", checkedInAt: null, formTitle: "Anmeldung Robotik-Workshop" });
    expect(view.options[0]).toContain("Samstag");

    const first = await body(await t.req(`/v1/checkin/${code.toLowerCase()}`, { method: "POST", json: {} }));
    expect(first).toMatchObject({ ok: true, alreadyCheckedIn: false });
    const again = await body(await t.req(`/v1/checkin/${code}`, { method: "POST", json: {} }));
    expect(again.alreadyCheckedIn).toBe(true);
    expect(again.checkedInAt).toBe(first.checkedInAt); // Zeitpunkt des ersten Eincheckens bleibt

    await t.req(`/v1/forms/${id}/submissions/${ben.submissionId}/checkin`, { method: "POST", json: {} });
    const list = await body(await t.req(`/v1/forms/${id}/attendees`));
    expect(list.map((a: { name: string; checkedInAt: string | null }) => [a.name, !!a.checkedInAt])).toEqual([
      ["Ada Lovelace", true],
      ["Ben Bauer", true],
    ]);
    await t.req(`/v1/checkin/${code}`, { method: "POST", json: { checkedIn: false } });
    expect((await body(await t.req(`/v1/checkin/${code}`))).checkedInAt).toBeNull();

    // Storno sperrt den Check-in
    await t.req(`/v1/forms/${id}/submissions/${ben.submissionId}/cancel`, { method: "POST", json: {} });
    const benCode = list.find((a: { name: string }) => a.name === "Ben Bauer").code;
    await t.req(`/v1/checkin/${benCode}`, { method: "POST", json: { checkedIn: false } });
    expect((await t.req(`/v1/checkin/${benCode}`, { method: "POST", json: {} })).status).toBe(409);
    // … auch über den direkten Listen-Endpunkt (vorher eine Lücke)
    expect((await t.req(`/v1/forms/${id}/submissions/${ben.submissionId}/checkin`, { method: "POST", json: {} })).status).toBe(409);
  });

  it("checkt Wartelistenplätze nur mit ausdrücklicher Bestätigung ein und protokolliert das", async () => {
    await t.login();
    const input = structuredClone(workshop);
    const termin = input.pages[1]!.blocks[0] as { choices: Array<Record<string, unknown>>; waitlist?: boolean };
    termin.choices[0] = { ...termin.choices[0], capacity: 1 };
    termin.waitlist = true;
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: input.title, definition: input } }));
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: answers("Ada", "L", "ada@example.de") } });
    const wait = await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: answers("Ben", "B", "ben@example.de") } }));
    expect(wait.waitlisted).toBe(true);
    const list = await body(await t.req(`/v1/forms/${created.id}/attendees`));
    const benCode = list.find((a: { name: string }) => a.name === "Ben B").code;

    for (const url of [`/v1/checkin/${benCode}`, `/v1/forms/${created.id}/submissions/${wait.submissionId}/checkin`]) {
      const r = await t.req(url, { method: "POST", json: {} });
      expect(r.status).toBe(409);
      expect((await body(r)).reason).toBe("waitlist");
    }
    expect((await t.req(`/v1/checkin/${benCode}`, { method: "POST", json: { allowWaitlist: true } })).status).toBe(200);
    const rows = await t.db.select().from(schema.auditLog);
    expect(rows.some((e) => e.action === "submission.checkin_waitlist")).toBe(true);
  });

  it("findet Codes nur im eigenen Arbeitsbereich und verlangt Anmeldung", async () => {
    expect((await t.req("/v1/checkin/ABCDEFGHJK")).status).toBe(401);
    await t.login();
    expect((await t.req("/v1/checkin/ABCDEFGHJK")).status).toBe(404);
    expect((await t.req("/v1/checkin/kaputt")).status).toBe(404);
  });
});
