import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { mergeMailClick, parseRecipients, scheduleReminders } from "../src/invites";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
});
afterEach(() => t.close());

const fb = { f_nps: 9, f_rating: 4, f_tempo: 3, f_wieder: "c_ja" };
const worker = () => processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });

describe("Empfängerliste", () => {
  it("erkennt gängige Formate und meldet Ungültiges", () => {
    const r = parseRecipients(`ada@example.de
Ben Bauer <BEN@example.de>
Cleo Klein; cleo@example.de
dora@example.de, Dora D.
Emil\temil@example.de
ada@example.de
kein-name
`);
    expect(r.people).toEqual([
      { email: "ada@example.de", name: null },
      { email: "ben@example.de", name: "Ben Bauer" },
      { email: "cleo@example.de", name: "Cleo Klein" },
      { email: "dora@example.de", name: "Dora D." },
      { email: "emil@example.de", name: "Emil" },
    ]);
    expect(r.invalid).toEqual(["kein-name"]);
  });
});

describe("Einladungen", () => {
  it("verschickt persönliche Links, verfolgt den Status und erinnert nur, wer nicht geantwortet hat", async () => {
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    await t.req(`/v1/forms/${id}/automations`, { method: "PUT", json: { invitations: { subject: "Feedback zum Kurs", body: "Hallo {{invite:name|du}}!", reminders: { enabled: true, afterDays: 3, max: 1 } } } });
    const add = await body(await t.req(`/v1/forms/${id}/invitees`, { method: "POST", json: { text: "Ada <ada@example.de>\nben@example.de\nkaputt" } }));
    expect(add).toMatchObject({ added: 2, skipped: 0, invalid: ["kaputt"] });
    expect((await body(await t.req(`/v1/forms/${id}/invitees`, { method: "POST", json: { text: "ada@example.de" } }))).skipped).toBe(1);

    expect((await body(await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: {} }))).sent).toBe(2);
    expect((await body(await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: {} }))).sent).toBe(0); // nicht doppelt
    await worker();
    const ada = t.mailer.sent.find((m) => m.to === "ada@example.de")!;
    expect(ada.subject).toBe("Feedback zum Kurs");
    expect(ada.text).toContain("Hallo Ada!");
    expect(t.mailer.sent.find((m) => m.to === "ben@example.de")!.text).toContain("Hallo du!");
    const link = /https:\/\/fobu\.example\/f\/feedback\?i=([A-Za-z0-9_-]+)/.exec(ada.text)!;
    const token = link[1]!;

    // Öffnen füllt vor und markiert als geöffnet
    const opened = await body(await t.req(`/v1/public/forms/feedback?i=${token}`));
    expect(opened.invite).toEqual({ name: "Ada", email: "ada@example.de", completed: false });
    // Antworten schließt die Einladung ab – ein zweites Mal geht nicht
    const versionId = opened.versionId;
    expect((await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: fb, inviteToken: token } })).status).toBe(201);
    const again = await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: fb, inviteToken: token } });
    expect(again.status).toBe(409);

    const list = await body(await t.req(`/v1/forms/${id}/invitees`));
    const adaRow = list.find((r: { email: string }) => r.email === "ada@example.de");
    expect(adaRow.openedAt).toBeTruthy();
    expect(adaRow.completedAt).toBeTruthy();
    expect(adaRow.submissionId).toBeTruthy();
    expect(adaRow.token).toBeUndefined();

    // Erinnerung: Ben (offen) ja, Ada (beantwortet) nein; höchstens einmal
    t.mailer.sent.length = 0;
    await t.db.update(schema.invitees).set({ sentAt: new Date(Date.now() - 4 * 864e5) }).where(eq(schema.invitees.formId, id));
    expect(await scheduleReminders(t.db)).toBe(1);
    expect(await scheduleReminders(t.db, new Date(Date.now() + 10 * 864e5))).toBe(0);
    await worker();
    expect(t.mailer.sent.map((m) => [m.to, m.subject])).toEqual([["ben@example.de", "Erinnerung: Feedback zum Kurs"]]);
  });

  it("sperrt das Formular auf Einladungen und respektiert Abmeldungen", async () => {
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    await t.req(`/v1/forms/${id}/automations`, { method: "PUT", json: { invitations: { onlyInvited: true, reminders: { enabled: true, afterDays: 1, max: 3 } } } });
    const { versionId } = await body(await t.req(`/v1/forms/${id}`)).then(async () => ({ versionId: (await t.db.select().from(schema.forms).where(eq(schema.forms.id, id)))[0]!.publishedVersionId }));
    const locked = await t.req("/v1/public/forms/feedback");
    expect(locked.status).toBe(403);
    expect((await body(locked)).inviteRequired).toBe(true);
    expect((await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: fb } })).status).toBe(403);

    await t.req(`/v1/forms/${id}/invitees`, { method: "POST", json: { text: "ben@example.de" } });
    await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: {} });
    await worker();
    const token = /\?i=([A-Za-z0-9_-]+)/.exec(t.mailer.sent[0]!.text)![1]!;
    const stop = await t.app.request(`/api/v1/public/invites/${token}/stop`);
    expect(await stop.text()).toContain("keine Erinnerungen mehr");
    await t.db.update(schema.invitees).set({ sentAt: new Date(Date.now() - 5 * 864e5) }).where(eq(schema.invitees.formId, id));
    expect(await scheduleReminders(t.db)).toBe(0);
    expect((await t.req(`/v1/public/forms/feedback?i=${token}`)).status).toBe(200);
  });

  it("zeigt auf Wunsch die erste Frage zum Anklicken und deutet Folgefragen an", async () => {
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    const invitations = { subject: "Wie war der Kurs?", body: "Hallo {{invite:name|du}}!", questionInMail: true };
    await t.req(`/v1/forms/${id}/automations`, { method: "PUT", json: { invitations } });
    await t.req(`/v1/forms/${id}/invitees`, { method: "POST", json: { text: "Ada <ada@example.de>" } });
    await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: {} });
    await worker();
    const mail = t.mailer.sent[0]!;
    const token = /\?i=([A-Za-z0-9_-]+)/.exec(mail.text)![1]!;
    // NPS 0–10: je Wert ein Link mit Vorbelegung und Herkunft „Mail“
    for (const n of [0, 9, 10]) expect(mail.html).toContain(`/f/feedback?i=${token}&amp;nps=${n}&amp;fbm=nps`);
    expect(mail.html).toContain("Wie wahrscheinlich ist es, dass du den Kurs weiterempfiehlst?");
    expect(mail.html).toContain("0 = Sehr unwahrscheinlich");
    // Folgefragen ohne die bedingten (Kritik/Lob) und ohne das vorbelegte E-Mail-Feld
    expect(mail.html).toContain("Wie bewertest du die Kursleitung?");
    expect(mail.html).toContain("Wie war das Tempo?");
    expect(mail.html).toContain("+ 1 weitere Frage");
    expect(mail.html).not.toContain("Schade!");

    // Ein Klick speichert nichts: die Einladung bleibt offen, bis abgeschickt wird.
    expect((await t.req(`/v1/public/forms/feedback?i=${token}&nps=9&fbm=nps`)).status).toBe(200);
    const row = (await body(await t.req(`/v1/forms/${id}/invitees`)))[0];
    expect(row.openedAt).toBeTruthy();
    expect(row.completedAt).toBeNull();

    // Ohne Folgefragen-Andeutung; Vorschau meldet, ob die Frage passt
    const pv = await body(await t.req(`/v1/forms/${id}/invitees/preview`, { method: "POST", json: { invitations: { ...invitations, teaseNext: false } } }));
    expect(pv.question).toMatchObject({ ok: true });
    expect(pv.html).not.toContain("Wie war das Tempo?");
    expect(pv.html).toContain("nps=9");

    // Testmail an das eigene Konto
    t.mailer.sent.length = 0;
    const test = await body(await t.req(`/v1/forms/${id}/invitees/test`, { method: "POST", json: { invitations } }));
    expect(test.ok).toBe(true);
    expect(t.mailer.sent[0]!.subject).toBe("[Test] Wie war der Kurs?");
    expect(t.mailer.sent[0]!.text).toContain("Testmail");
  });

  it("plant den Versand für später, hebt ihn auf und verschickt nur, was noch geplant ist", async () => {
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    await t.req(`/v1/forms/${id}/invitees`, { method: "POST", json: { text: "ada@example.de\nben@example.de" } });
    expect((await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: { at: new Date(Date.now() + 1000).toISOString() } })).status).toBe(400);
    const at = new Date(Date.now() + 2 * 3600e3).toISOString();
    const r = await body(await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: { at } }));
    expect(r).toMatchObject({ sent: 2, scheduledAt: at, live: true });
    // Noch nichts verschickt, Status „geplant“; „Neue einladen“ greift die Geplanten nicht noch einmal
    await worker();
    expect(t.mailer.sent).toHaveLength(0);
    let list = await body(await t.req(`/v1/forms/${id}/invitees`));
    expect(list.every((i: { sentAt: string | null; scheduledAt: string | null }) => !i.sentAt && i.scheduledAt === at)).toBe(true);
    expect((await body(await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: {} }))).sent).toBe(0);

    // Zeitpunkt erreicht → verschickt, sentAt = tatsächlicher Versand
    await t.db.update(schema.jobs).set({ runAt: new Date(Date.now() - 1000) });
    await worker();
    expect(t.mailer.sent.map((m) => m.to).sort()).toEqual(["ada@example.de", "ben@example.de"]);
    list = await body(await t.req(`/v1/forms/${id}/invitees`));
    expect(list.every((i: { sentAt: string | null; scheduledAt: string | null }) => i.sentAt && !i.scheduledAt)).toBe(true);

    // Aufheben: wieder neu, keine wartenden Jobs; Formular offline beim Versand → nichts, wieder neu
    t.mailer.sent.length = 0;
    await t.req(`/v1/forms/${id}/invitees`, { method: "POST", json: { text: "cleo@example.de\ndora@example.de" } });
    await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: { at } });
    expect((await body(await t.req(`/v1/forms/${id}/invitees/unschedule`, { method: "POST", json: {} }))).unscheduled).toBe(2);
    await t.db.update(schema.jobs).set({ runAt: new Date(Date.now() - 1000) });
    await worker();
    expect(t.mailer.sent).toHaveLength(0);
    await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: { at } });
    await t.db.update(schema.forms).set({ status: "closed" }).where(eq(schema.forms.id, id));
    await t.db.update(schema.jobs).set({ runAt: new Date(Date.now() - 1000) });
    await worker();
    expect(t.mailer.sent).toHaveLength(0);
    list = await body(await t.req(`/v1/forms/${id}/invitees`));
    expect(list.filter((i: { email: string }) => i.email >= "c").every((i: { sentAt: string | null; scheduledAt: string | null }) => !i.sentAt && !i.scheduledAt)).toBe(true);
  });

  it("„sofort werten“: Klick legt die Antwort an, weitere Klicks ändern sie; Folgefragen führen ins Formular", async () => {
    await t.login();
    const def = {
      schemaVersion: 1,
      title: "Kommst du?",
      pages: [
        {
          id: "p1",
          blocks: [
            { id: "f_name", type: "short_text", key: "name", label: "Name" },
            { id: "f_da", type: "single_choice", key: "dabei", label: "Bist du dabei?", required: true, choices: [{ id: "c_ja", label: "Ja, ich komme" }, { id: "c_nein", label: "Leider nein" }] },
            { id: "f_n", type: "number", key: "begleitung", label: "Begleitpersonen?", visibleIf: { type: "comparison", left: { kind: "field", fieldId: "f_da" }, operator: "equals", right: { kind: "value", value: "c_ja" } } },
          ],
        },
      ],
      endings: [{ id: "e1", title: "Danke!" }],
    };
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: def.title, definition: def } }));
    const id = created.id as string;
    expect((await t.req(`/v1/forms/${id}/publish`, { method: "POST", json: {} })).status).toBe(201);
    await t.req(`/v1/forms/${id}/automations`, { method: "PUT", json: { invitations: { questionInMail: true, answerOnClick: "direct" } } });
    const pv = await body(await t.req(`/v1/forms/${id}/invitees/preview`, { method: "POST", json: {} }));
    expect(pv.question).toMatchObject({ ok: true, direct: "some", notDirect: ["Ja, ich komme"] });

    await t.req(`/v1/forms/${id}/invitees`, { method: "POST", json: { text: "Ada <ada@example.de>" } });
    await t.req(`/v1/forms/${id}/invitees/send`, { method: "POST", json: {} });
    await worker();
    const mail = t.mailer.sent[0]!;
    const token = /\?i=([A-Za-z0-9_-]+)/.exec(mail.text)![1]!;
    // „Leider nein“ beantwortet alles → direkt; „Ja“ hat Folgefragen → Formular
    expect(mail.html).toContain(`?i=${token}&amp;dabei=c_nein&amp;fbm=dabei&amp;fbd=1`);
    expect(mail.html).toContain(`?i=${token}&amp;dabei=c_ja&amp;fbm=dabei"`);

    const answer = (value: string) => t.app.request(`/api/v1/public/invites/${token}/answer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "dabei", value }) });
    expect((await answer("c_ja")).status).toBe(409); // braucht das Formular
    const first = await answer("c_nein");
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, created: true });
    const subs = await t.db.select().from(schema.submissions).where(eq(schema.submissions.formId, id));
    expect(subs).toHaveLength(1);
    expect(subs[0]!.answers).toMatchObject({ f_name: "Ada", f_da: "c_nein" });
    expect((subs[0]!.meta as { via?: string }).via).toBe("mail");
    // Nochmal „nein“: keine zweite Antwort, nichts geändert
    expect(await (await answer("c_nein")).json()).toMatchObject({ ok: true, updated: true, changed: false });
    expect(await t.db.select().from(schema.submissions).where(eq(schema.submissions.formId, id))).toHaveLength(1);
    // Ohne „sofort werten“ geht gar nichts per Klick
    await t.req(`/v1/forms/${id}/automations`, { method: "PUT", json: { invitations: { questionInMail: true, answerOnClick: "confirm" } } });
    expect((await answer("c_nein")).status).toBe(409);
  });

  it("Terminumfrage und Zeitfenster erscheinen als Knöpfe in der Mail", async () => {
    await t.login();
    const def = {
      schemaVersion: 1,
      title: "Wann passt es?",
      pages: [{ id: "p1", blocks: [{ id: "f_p", type: "poll", key: "termine", label: "Welche Termine passen dir?", required: true, options: [{ id: "o1", date: "2030-03-04", start: "18:00", end: "20:00" }, { id: "o2", date: "2030-03-06", start: "18:00" }] }] }],
      endings: [{ id: "e1", title: "Danke!" }],
    };
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: def.title, definition: def } }));
    await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} });
    const inv = { questionInMail: true };
    const pv = await body(await t.req(`/v1/forms/${created.id}/invitees/preview`, { method: "POST", json: { invitations: inv } }));
    expect(pv.question).toMatchObject({ ok: true, direct: "none" });
    expect(pv.html).toContain("Mo, 04.03.2030, 18:00–20:00 Uhr");
    expect(pv.html).toContain("termine=o1%3Ayes&amp;fbm=termine");
    expect(pv.html).toContain("Passt nicht");

    // Zeitfenster mit Plätzen: ausgebuchte fehlen in der Mail
    const slots = { ...def, title: "Sprechstunde", pages: [{ id: "p1", blocks: [{ id: "f_z", type: "single_choice", key: "zeit", label: "Wann?", layout: "slots", required: true, choices: [{ id: "c1", label: "Mo., 04.03.2030, 09:00–09:30", startsAt: "2030-03-04T09:00", endsAt: "2030-03-04T09:30", capacity: 1 }, { id: "c2", label: "Mo., 04.03.2030, 09:30–10:00", startsAt: "2030-03-04T09:30", endsAt: "2030-03-04T10:00", capacity: 1 }] }] }] };
    const s2 = await body(await t.req("/v1/forms", { method: "POST", json: { title: slots.title, definition: slots } }));
    const pub = await body(await t.req(`/v1/forms/${s2.id}/publish`, { method: "POST", json: {} }));
    const sr = await t.req(`/v1/public/versions/${pub.versionId}/submissions`, { method: "POST", json: { answers: { f_z: "c1" } } });
    expect(sr.status).toBe(201);
    const pv2 = await body(await t.req(`/v1/forms/${s2.id}/invitees/preview`, { method: "POST", json: { invitations: inv } }));
    expect(pv2.question).toMatchObject({ ok: true, direct: "all" });
    expect(pv2.html).toContain("zeit=c2");
    expect(pv2.html).not.toContain("zeit=c1");
  });

  it("„sofort werten“ mit Terminumfrage: weitere Klicks ergänzen Termine, die Seite schickt den ganzen Wert", async () => {
    await t.login();
    const def = { schemaVersion: 1, title: "Termin", pages: [{ id: "p1", blocks: [{ id: "f_p", type: "poll", key: "wann", label: "Wann?", options: [{ id: "o1", date: "2030-10-21" }, { id: "o2", date: "2030-10-22" }, { id: "o3", date: "2030-10-23" }] }] }], endings: [{ id: "e1", title: "Danke!" }] };
    const f = await body(await t.req("/v1/forms", { method: "POST", json: { title: def.title, definition: def } }));
    await t.req(`/v1/forms/${f.id}/publish`, { method: "POST", json: {} });
    await t.req(`/v1/forms/${f.id}/automations`, { method: "PUT", json: { invitations: { questionInMail: true, answerOnClick: "direct" } } });
    await t.req(`/v1/forms/${f.id}/invitees`, { method: "POST", json: { text: "ada@example.de" } });
    await t.req(`/v1/forms/${f.id}/invitees/send`, { method: "POST", json: {} });
    await worker();
    const token = /\?i=([A-Za-z0-9_-]+)/.exec(t.mailer.sent[0]!.text)![1]!;
    const post = (json: unknown) => t.app.request(`/api/v1/public/invites/${token}/answer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(json) });
    expect(await (await post({ key: "wann", value: "o3:yes" })).json()).toMatchObject({ created: true, value: { o3: "yes" } });
    expect(await (await post({ key: "wann", value: "o1:maybe" })).json()).toMatchObject({ updated: true, value: { o1: "maybe", o3: "yes" } });
    expect(await (await post({ key: "wann", answer: { o1: "yes", o2: "no", o3: "yes" } })).json()).toMatchObject({ updated: true, changed: true });
    const [sub] = await t.db.select().from(schema.submissions).where(eq(schema.submissions.formId, f.id));
    expect(sub!.answers).toEqual({ f_p: { o1: "yes", o2: "no", o3: "yes" } });
    expect((await post({ key: "wann", answer: { o1: "vielleicht" } })).status).toBe(409);
  });

  it("weitere Klicks ergänzen Mehrfachauswahl, Terminumfrage und Matrix", () => {
    const multi = { type: "multiple_choice" } as Parameters<typeof mergeMailClick>[0];
    expect(mergeMailClick(multi, ["c1"], ["c3"])).toEqual(["c1", "c3"]);
    expect(mergeMailClick({ type: "poll" } as Parameters<typeof mergeMailClick>[0], { o1: "yes" }, { o1: "no", o2: "yes" })).toEqual({ o1: "no", o2: "yes" });
    expect(mergeMailClick({ type: "matrix", multiple: true } as Parameters<typeof mergeMailClick>[0], { r1: ["k1"] }, { r1: ["k2"] })).toEqual({ r1: ["k1", "k2"] });
    expect(mergeMailClick({ type: "single_choice" } as Parameters<typeof mergeMailClick>[0], "c1", "c2")).toBe("c2");
  });
});
