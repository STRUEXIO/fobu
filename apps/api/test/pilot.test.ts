import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { processDueJobs } from "../src/jobs";
import { applyRetention } from "../src/services";
import { setup } from "./helpers";

/*
 * Pilot-Abnahme (docs/08, Schritt 5): vollständige Anwendungsfälle über mehrere Bereiche hinweg –
 * jeweils mit Abbruch, Wiederholung, Korrektur und Auswertung.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());
const worker = () => processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
const days = (n: number) => new Date(Date.now() - n * 864e5);

type Call = { url: string; method: string; body: string };
function fakeFetch(handler: (call: Call) => { status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(input), method: init.method ?? "GET", body: typeof init.body === "string" ? init.body : "" };
    calls.push(call);
    const r = handler(call);
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}

async function make(definition: unknown, automations?: unknown, approval?: (meId: string) => unknown) {
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Pilot", definition } }));
  if (automations) expect((await t.req(`/v1/forms/${created.id}/automations`, { method: "PUT", json: automations })).status).toBe(200);
  if (approval) {
    const me = await body(await t.req("/v1/me"));
    expect((await t.req(`/v1/forms/${created.id}/approval`, { method: "PUT", json: approval(me.id) })).status).toBe(200);
  }
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const submit = (answers: Record<string, unknown>, extra: Record<string, unknown> = {}) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers, ...extra } });
  return { id: created.id as string, slug: created.slug as string, versionId: versionId as string, submit };
}

/** Verwaltungslink aus der letzten Bestätigung an `to`. */
function manageToken(to: string) {
  const mail = t.mailer.sent.filter((m) => m.to === to).at(-1);
  expect(mail, `Bestätigung an ${to}`).toBeTruthy();
  return /verwalten#([A-Za-z0-9_-]+)/.exec(mail!.text)![1]!;
}

describe("Pilot: Bewerbung mit Anlagen und Fortsetzen", () => {
  const definition = {
    schemaVersion: 1,
    title: "Bewerbung Jugendforscht-Betreuung",
    settings: { resumeLinks: true, selfEditDays: 14 },
    pages: [
      {
        id: "p1",
        blocks: [
          { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
          { id: "f_mail", type: "email", key: "email", label: "E-Mail", required: true },
          { id: "f_cv", type: "file_upload", key: "lebenslauf", label: "Lebenslauf", required: true, accept: ["application/pdf"], maxFiles: 1 },
          { id: "f_motiv", type: "long_text", key: "motivation", label: "Motivation" },
        ],
      },
    ],
    endings: [{ id: "e1", title: "Danke für deine Bewerbung" }],
  };
  const automations = { confirmation: { enabled: true, emailFieldId: "f_mail", allowCancel: true } };
  const upload = async (versionId: string, name: string, text: string) => {
    const fd = new FormData();
    fd.set("fieldId", "f_cv");
    fd.set("file", new File([text], name, { type: "application/pdf" }));
    const r = await t.req(`/v1/public/versions/${versionId}/uploads`, { method: "POST", body: fd });
    expect(r.status).toBe(201);
    return body(r);
  };

  it("Anlage überlebt einen Fortsetzungslink über mehrere Tage", async () => {
    t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
    await t.login();
    const f = await make(definition, automations);
    const cv = await upload(f.versionId, "cv.pdf", "%PDF-1 Lebenslauf");
    const saved = await body(await t.req(`/v1/public/versions/${f.versionId}/resume`, { method: "POST", json: { answers: { f_name: "Ada", f_cv: [cv] }, position: "p1" } }));

    // Fünf Tage später: Aufräumen läuft dazwischen.
    await t.db.update(schema.files).set({ createdAt: days(5) }).where(eq(schema.files.id, cv.fileId));
    await applyRetention(t.db, async (key) => t.storage.remove(key));

    const loaded = await body(await t.req(`/v1/public/forms/${f.slug}?r=${saved.token}`));
    expect(loaded.resume.answers.f_cv[0].fileId).toBe(cv.fileId);
    const res = await f.submit({ ...loaded.resume.answers, f_mail: "ada@example.org" }, { resumeToken: saved.token });
    expect(res.status).toBe(201);
    const sid = (await body(res)).submissionId;
    const file = await t.req(`/v1/files/${cv.fileId}`);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe("%PDF-1 Lebenslauf");

    // Nach dem Absenden ist der Zwischenstand weg; die Datei hängt an der Antwort.
    const [row] = await t.db.select().from(schema.files).where(eq(schema.files.id, cv.fileId));
    expect(row!.submissionId).toBe(sid);
  });

  it("nicht mehr gebrauchte Uploads werden weiterhin aufgeräumt", async () => {
    t = await setup();
    await t.login();
    const f = await make(definition, automations);
    const orphan = await upload(f.versionId, "alt.pdf", "%PDF-1 alt");
    await t.db.update(schema.files).set({ createdAt: days(3) }).where(eq(schema.files.id, orphan.fileId));
    expect((await applyRetention(t.db, async (key) => t.storage.remove(key))).staleFiles).toBe(1);
  });

  it("Korrektur: Anlage über den Verwaltungslink austauschen, danach zurückziehen", async () => {
    t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
    await t.login();
    const f = await make(definition, automations);
    const v1 = await upload(f.versionId, "cv-alt.pdf", "%PDF-1 alt");
    const sid = (await body(await f.submit({ f_name: "Ben", f_mail: "ben@example.org", f_cv: [v1] }))).submissionId;
    await worker();
    const token = manageToken("ben@example.org");

    const view = await body(await t.req(`/v1/public/manage/${token}`));
    expect(view.editable).toBe(true);
    // Neue Datei über den Verwaltungslink hochladen (geht auch bei Formularen mit Passwort).
    const fd = new FormData();
    fd.set("fieldId", "f_cv");
    fd.set("file", new File(["%PDF-1 neu"], "cv-neu.pdf", { type: "application/pdf" }));
    const up = await t.req(`/v1/public/manage/${token}/uploads`, { method: "POST", body: fd });
    expect(up.status).toBe(201);
    const v2 = await body(up);
    const edit = await t.req(`/v1/public/manage/${token}/edit`, { method: "POST", json: { answers: { ...view.answers, f_cv: [v2], f_motiv: "Ich mag Robotik." }, revision: view.revision } });
    expect(edit.status).toBe(200);
    const detail = await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}`));
    expect(detail.submission.answers.f_cv).toEqual([v2]);
    expect(detail.submission.answers.f_motiv).toBe("Ich mag Robotik.");
    // Alte Datei ist weg, neue hängt an der Antwort.
    expect((await t.req(`/v1/files/${v1.fileId}`)).status).toBe(404);
    expect(await (await t.req(`/v1/files/${v2.fileId}`)).text()).toBe("%PDF-1 neu");
    expect(detail.edits.at(-1).source).toBe("self");
    expect(Object.keys(detail.edits.at(-1).changes)).toEqual(expect.arrayContaining(["f_cv", "f_motiv"]));

    // Fremde oder schon vergebene Dateien lassen sich nicht unterschieben.
    const again = await body(await t.req(`/v1/public/manage/${token}`));
    const other = (await body(await f.submit({ f_name: "Cem", f_mail: "cem@example.org", f_cv: [await upload(f.versionId, "c.pdf", "%PDF c")] }))).submissionId;
    const cemFile = (await body(await t.req(`/v1/forms/${f.id}/submissions/${other}`))).submission.answers.f_cv;
    const steal = await t.req(`/v1/public/manage/${token}/edit`, { method: "POST", json: { answers: { ...again.answers, f_cv: cemFile }, revision: again.revision } });
    expect(steal.status).toBe(422);

    // Abbruch: Bewerbung zurückziehen.
    expect((await t.req(`/v1/public/manage/${token}/cancel`, { method: "POST", json: {} })).status).toBe(200);
    expect((await body(await t.req(`/v1/public/manage/${token}`))).status).toBe("cancelled");
  });
});

describe("Pilot: interner Antrag mit Freigabe", () => {
  const definition = {
    schemaVersion: 1,
    title: "Beschaffungsantrag",
    settings: { selfEditDays: 30 },
    pages: [
      {
        id: "p1",
        blocks: [
          { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
          { id: "f_mail", type: "email", key: "email", label: "E-Mail", required: true },
          { id: "f_betrag", type: "number", key: "betrag", label: "Betrag in Euro", required: true, decimals: 2 },
          { id: "f_zweck", type: "long_text", key: "zweck", label: "Zweck" },
        ],
      },
    ],
    endings: [{ id: "e1", title: "Antrag eingegangen" }],
  };
  const automations = { confirmation: { enabled: true, emailFieldId: "f_mail", allowCancel: true } };
  const flow = (me: string) => ({ enabled: true, applicantEmailFieldId: "f_mail", steps: [{ name: "Leitung", approverIds: [me] }, { name: "Kasse", approverIds: [me] }] });
  const decide = (f: { id: string }, sid: string, action: string, comment?: string) => t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`, { method: "POST", json: { action, ...(comment ? { comment } : {}) } });

  it("Korrektur während der Prüfung landet im Verlauf; nach der Entscheidung ist sie gesperrt", async () => {
    t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
    await t.login();
    const f = await make(definition, automations, flow);
    const sid = (await body(await f.submit({ f_name: "Anna", f_mail: "anna@example.org", f_betrag: 120 }))).submissionId;
    await worker();
    const token = manageToken("anna@example.org");

    // Rückfrage → Antragstellerin korrigiert den Betrag selbst.
    expect((await decide(f, sid, "query", "Bitte Betrag inkl. MwSt.")).status).toBe(200);
    const v = await body(await t.req(`/v1/public/manage/${token}`));
    const e1 = await t.req(`/v1/public/manage/${token}/edit`, { method: "POST", json: { answers: { ...v.answers, f_betrag: 142.8 }, revision: v.revision } });
    expect(e1.status, JSON.stringify(await e1.clone().json())).toBe(200);
    const events = (await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`))).events;
    expect(events.at(-1)).toMatchObject({ action: "edited" });
    expect(events.at(-1).comment).toContain("Betrag in Euro");

    expect((await decide(f, sid, "approve")).status).toBe(200);
    expect(await body(await decide(f, sid, "approve"))).toMatchObject({ status: "approved" });

    // Freigegeben → keine stillen Änderungen mehr über den Link.
    const after = await body(await t.req(`/v1/public/manage/${token}`));
    expect(after.editable).toBe(false);
    expect((await t.req(`/v1/public/manage/${token}/edit`, { method: "POST", json: { answers: { ...v.answers, f_betrag: 999 }, revision: after.revision ?? 1 } })).status).toBe(403);
    // Team darf korrigieren – das steht dann im Freigabeverlauf.
    const team = await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}`));
    expect((await t.req(`/v1/forms/${f.id}/submissions/${sid}`, { method: "PATCH", json: { answers: { f_zweck: "Laptop" }, revision: team.submission.revision } })).status).toBe(200);
    const ev2 = (await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`))).events;
    expect(ev2.at(-1)).toMatchObject({ action: "edited" });

    // Auswertung: Export enthält den korrigierten Betrag.
    expect(await (await t.req(`/v1/forms/${f.id}/export.csv`)).text()).toContain("142,8");
  });

  it("zurückgezogener Antrag verschwindet aus „Meine Freigaben“ und lässt sich nicht mehr entscheiden", async () => {
    t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
    await t.login();
    const f = await make(definition, automations, flow);
    const sid = (await body(await f.submit({ f_name: "Ben", f_mail: "ben@example.org", f_betrag: 50 }))).submissionId;
    await worker();
    expect(await body(await t.req("/v1/approvals/mine"))).toHaveLength(1);

    expect((await t.req(`/v1/public/manage/${manageToken("ben@example.org")}/cancel`, { method: "POST", json: {} })).status).toBe(200);
    expect(await body(await t.req("/v1/approvals/mine"))).toEqual([]);
    const d = await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`));
    expect(d.approval.status).toBe("withdrawn");
    expect(d.canDecide).toBe(false);
    expect(d.events.at(-1).action).toBe("withdrawn");
    expect((await decide(f, sid, "approve")).status).toBe(409);
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?approval=pending`))).total).toBe(0);

    // Wiederholung: neuer Antrag startet einen neuen Vorgang.
    const sid2 = (await body(await f.submit({ f_name: "Ben", f_mail: "ben@example.org", f_betrag: 55 }))).submissionId;
    expect((await body(await t.req("/v1/approvals/mine"))).map((a: { submissionId: string }) => a.submissionId)).toEqual([sid2]);
  });
});

describe("Pilot: Bestellung mit Zahlung und Warteliste", () => {
  const ENV = { PUBLIC_BASE_URL: "https://fobu.example", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_test" };
  const definition = {
    schemaVersion: 1,
    title: "Werkstatt-Wochenende",
    pages: [
      {
        id: "p1",
        blocks: [
          { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
          { id: "f_mail", type: "email", key: "email", label: "E-Mail", required: true },
          { id: "f_termin", type: "single_choice", key: "termin", label: "Termin", required: true, waitlist: true, choices: [{ id: "sa", label: "Samstag", capacity: 1 }] },
        ],
      },
    ],
    endings: [{ id: "e1", title: "Danke" }],
    payment: { enabled: true, description: "Werkstatt", methods: ["stripe", "transfer"], items: [{ id: "i1", label: "Teilnahme", price: 40 }], transfer: { holder: "linde e.V.", iban: "DE89370400440532013000", bic: "COBADEFFXXX", dueDays: 10 } },
  };
  const automations = { confirmation: { enabled: true, emailFieldId: "f_mail", allowCancel: true } };
  const stripe = () =>
    fakeFetch((c) => {
      if (c.url.endsWith("/v1/checkout/sessions") && c.method === "POST") return { json: { id: "cs_1", url: "https://checkout.stripe.test/cs_1" } };
      if (/\/v1\/checkout\/sessions\/cs_1$/.test(c.url)) return { json: { id: "cs_1", status: "open", payment_status: "unpaid" } };
      if (c.url.endsWith("/expire")) return { json: { id: "cs_1", status: "expired" } };
      return { status: 404, json: { error: { message: "unerwartet" } } };
    });

  it("Storno macht eine offene Zahlung unbezahlbar und beendet die Bezahlseite", async () => {
    const fake = stripe();
    t = await setup(ENV, { fetch: fake.f });
    await t.login();
    const f = await make(definition, automations);
    const res = await body(await f.submit({ f_name: "Ada", f_mail: "ada@example.org", f_termin: "sa" }));
    expect(res.payment.status).toBe("open");
    expect((await t.req(`/v1/public/payments/${res.payment.token}/checkout`, { method: "POST", json: { method: "stripe" } })).status).toBe(200);
    await worker();

    expect((await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/cancel`, { method: "POST", json: {} })).status).toBe(200);
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: fake.f });
    expect(fake.calls.some((c) => c.url.endsWith("/v1/checkout/sessions/cs_1/expire"))).toBe(true);
    const view = await body(await t.req(`/v1/public/payments/${res.payment.token}`));
    expect(view.status).toBe("canceled");
    expect(view.cancelled).toBe(true);
    expect((await t.req(`/v1/public/payments/${res.payment.token}/checkout`, { method: "POST", json: { method: "transfer" } })).status).toBe(409);
    // Auswertung: in der Liste nicht als „offen“ zu verfolgen.
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?payment=open`))).total).toBe(0);
  });

  it("bezahlte Bestellung storniert → Hinweis zur Erstattung im Verlauf", async () => {
    t = await setup(ENV, { fetch: stripe().f });
    await t.login();
    const f = await make(definition, automations);
    const res = await body(await f.submit({ f_name: "Ben", f_mail: "ben@example.org", f_termin: "sa" }));
    await t.req(`/v1/public/payments/${res.payment.token}/checkout`, { method: "POST", json: { method: "transfer" } });
    expect((await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/payment/mark`, { method: "POST", json: { paid: true } })).status).toBe(200);
    const c = await body(await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/cancel`, { method: "POST", json: {} }));
    expect(c.refundDue).toBe(true);
    const p = await body(await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/payment`));
    expect(p.status).toBe("paid");
    expect(p.events.map((e: { type: string }) => e.type)).toContain("refund_due");
  });

  it("Warteliste zahlt erst nach dem Nachrücken", async () => {
    t = await setup(ENV, { fetch: stripe().f });
    await t.login();
    const f = await make(definition, automations);
    const first = await body(await f.submit({ f_name: "Ada", f_mail: "ada@example.org", f_termin: "sa" }));
    const wait = await body(await f.submit({ f_name: "Cem", f_mail: "cem@example.org", f_termin: "sa" }));
    expect(wait.waitlisted).toBe(true);
    // Keine Zahlungsaufforderung für die Warteliste – weder im Browser noch per Mail.
    expect(wait.payment).toBeUndefined();
    await worker();
    const waitMail = t.mailer.sent.find((m) => m.to === "cem@example.org")!;
    expect(waitMail.text).not.toContain("/zahlung#");

    // Ada storniert → Cem rückt nach und bekommt jetzt den Bezahllink.
    await t.req(`/v1/forms/${f.id}/submissions/${first.submissionId}/cancel`, { method: "POST", json: {} });
    await worker();
    const promo = t.mailer.sent.filter((m) => m.to === "cem@example.org").at(-1)!;
    expect(promo.subject).toContain("nachgerückt");
    const link = /zahlung#([A-Za-z0-9._-]+)/.exec(promo.text);
    expect(link).toBeTruthy();
    const view = await body(await t.req(`/v1/public/payments/${link![1]}`));
    expect(view).toMatchObject({ status: "open", amountCents: 4000 });
    expect(view.waitlisted).toBeUndefined();
    expect((await t.req(`/v1/public/payments/${link![1]}/checkout`, { method: "POST", json: { method: "transfer" } })).status).toBe(200);
  });
});

describe("Pilot: Kontaktformular mit Bearbeitung im Team", () => {
  it("Eingang, Schlagwort, Notiz, Korrektur, Suche, Export und Löschen", async () => {
    t = await setup();
    await t.login();
    const f = await make({
      schemaVersion: 1,
      title: "Kontakt",
      pages: [
        {
          id: "p1",
          blocks: [
            { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
            { id: "f_mail", type: "email", key: "email", label: "E-Mail", required: true },
            { id: "f_thema", type: "dropdown", key: "thema", label: "Thema", required: true, choices: [{ id: "kurs", label: "Kurse" }, { id: "presse", label: "Presse" }] },
            { id: "f_text", type: "long_text", key: "nachricht", label: "Nachricht", required: true },
          ],
        },
      ],
      endings: [{ id: "e1", title: "Danke" }],
    });
    const key = "k_00000000000000000000";
    const first = await body(await f.submit({ f_name: "Ada", f_mail: "ada@example.org", f_thema: "kurs", f_text: "Gibt es Herbstkurse?" }, { submissionKey: key }));
    // Wiederholung (Doppelklick, verlorene Antwort) erzeugt keinen zweiten Eintrag.
    const again = await f.submit({ f_name: "Ada", f_mail: "ada@example.org", f_thema: "kurs", f_text: "Gibt es Herbstkurse?" }, { submissionKey: key });
    expect((await body(again)).submissionId).toBe(first.submissionId);
    const sid = first.submissionId as string;
    await f.submit({ f_name: "Ben", f_mail: "ben@example.org", f_thema: "presse", f_text: "Interview?" });
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions`))).total).toBe(2);

    await t.req(`/v1/forms/${f.id}/submissions/${sid}/tags`, { method: "PUT", json: { tags: ["Rückruf"] } });
    await t.req(`/v1/forms/${f.id}/submissions/${sid}/notes`, { method: "POST", json: { text: "Angerufen, Kursliste geschickt." } });
    const d = await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}`));
    expect((await t.req(`/v1/forms/${f.id}/submissions/${sid}`, { method: "PATCH", json: { answers: { f_thema: "presse" }, revision: d.submission.revision } })).status).toBe(200);
    // Veralteter Stand → Konflikt statt stillem Überschreiben.
    expect((await t.req(`/v1/forms/${f.id}/submissions/${sid}`, { method: "PATCH", json: { answers: { f_thema: "kurs" }, revision: d.submission.revision } })).status).toBe(409);

    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?tag=R%C3%BCckruf`))).total).toBe(1);
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?q=herbstkurse`))).items[0].id).toBe(sid);
    const summary = await body(await t.req(`/v1/forms/${f.id}/summary`));
    const thema = summary.fields.find((x: { fieldId: string }) => x.fieldId === "f_thema");
    expect(thema.answered).toBe(2);
    expect(thema.rows.find((r: { id: string }) => r.id === "presse")?.count).toBe(2);
    const csv = await (await t.req(`/v1/forms/${f.id}/export.csv`)).text();
    expect(csv).toContain("Presse");
    expect(csv).toContain("Rückruf");

    // Auskunft und Löschung auf Anfrage.
    expect((await body(await t.req("/v1/privacy/search?email=ada@example.org"))).submissions).toHaveLength(1);
    expect((await t.req(`/v1/forms/${f.id}/submissions/${sid}`, { method: "DELETE", json: {} })).status).toBe(200);
    expect((await body(await t.req("/v1/privacy/search?email=ada@example.org"))).submissions).toHaveLength(0);
  });
});

describe("Pilot: Umfrage mit wiederholbaren Gruppen", () => {
  it("Abbruch, Wiederholung, Korrektur und Auswertung nach Segmenten", async () => {
    t = await setup();
    await t.login();
    const f = await make({
      schemaVersion: 1,
      title: "Kursumfrage Herbst",
      settings: { collectPartials: true },
      pages: [
        {
          id: "p1",
          blocks: [
            { id: "f_art", type: "single_choice", key: "schulart", label: "Schulart", required: true, choices: [{ id: "gs", label: "Grundschule" }, { id: "gym", label: "Gymnasium" }] },
          ],
        },
        {
          id: "p2",
          blocks: [
            {
              id: "f_kurse",
              type: "group",
              key: "kurse",
              label: "Besuchte Kurse",
              required: true,
              itemLabel: "Kurs",
              maxItems: 5,
              fields: [
                { id: "k_kurs", type: "dropdown", key: "kurs", label: "Kurs", required: true, choices: [{ id: "robo", label: "Robotik" }, { id: "code", label: "Coding" }] },
                { id: "k_note", type: "rating", key: "note", label: "Bewertung", required: true },
              ],
            },
          ],
        },
      ],
      endings: [{ id: "e1", title: "Danke" }],
    });
    // Abbruch nach Seite 1 – zählt als abgebrochen, nicht als Antwort.
    await t.req(`/v1/public/versions/${f.versionId}/partials`, { method: "POST", json: { sessionId: "sess000001", pageId: "p1", answers: { f_art: "gs" } } });
    const a = await body(await f.submit({ f_art: "gs", f_kurse: [{ k_kurs: "robo", k_note: 5 }, { k_kurs: "code", k_note: 3 }] }, { sessionId: "sess000002", submissionKey: "umfrage-key-0001" }));
    // Wiederholung mit demselben Schlüssel → keine zweite Antwort.
    expect((await body(await f.submit({ f_art: "gs", f_kurse: [{ k_kurs: "robo", k_note: 5 }] }, { submissionKey: "umfrage-key-0001" }))).submissionId).toBe(a.submissionId);
    await f.submit({ f_art: "gym", f_kurse: [{ k_kurs: "robo", k_note: 2 }] });
    const stats = await body(await t.req(`/v1/forms/${f.id}/stats`));
    expect(stats).toMatchObject({ completed: 2, abandoned: 1, abandonedAtPage: { p1: 1 } });

    // Korrektur durch das Team: zweiten Kurs umbewerten.
    const d = await body(await t.req(`/v1/forms/${f.id}/submissions/${a.submissionId}`));
    const fixed = [{ k_kurs: "robo", k_note: 5 }, { k_kurs: "code", k_note: 4 }];
    expect((await t.req(`/v1/forms/${f.id}/submissions/${a.submissionId}`, { method: "PATCH", json: { answers: { f_kurse: fixed }, revision: d.submission.revision } })).status).toBe(200);
    // Ungültiger Gruppeneintrag wird abgelehnt.
    expect((await t.req(`/v1/forms/${f.id}/submissions/${a.submissionId}`, { method: "PATCH", json: { answers: { f_kurse: [{ k_kurs: "robo" }] } } })).status).toBe(422);

    const sum = await body(await t.req(`/v1/forms/${f.id}/summary`));
    const g = sum.fields.find((x: { fieldId: string }) => x.fieldId === "f_kurse");
    expect(g).toMatchObject({ kind: "group", items: 3, answered: 2 });
    const note = g.fields.find((x: { fieldId: string }) => x.fieldId === "k_note");
    expect(note.stats.mean).toBeCloseTo((5 + 4 + 2) / 3, 2);

    // Segment: nur Grundschule.
    const gs = await body(await t.req(`/v1/forms/${f.id}/summary?field=f_art&value=gs`));
    expect(gs.fields.find((x: { fieldId: string }) => x.fieldId === "f_kurse")).toMatchObject({ items: 2, answered: 1 });
    // Vergleich nach Schulart.
    const cmp = await body(await t.req(`/v1/forms/${f.id}/summary/compare?by=field:f_art`));
    expect(cmp.groups.map((x: { label: string; summary: { total: number } }) => [x.label, x.summary.total])).toEqual([
      ["Grundschule", 1],
      ["Gymnasium", 1],
    ]);
    // Export: Gruppeneinträge lesbar.
    expect(await (await t.req(`/v1/forms/${f.id}/export.csv`)).text()).toContain("Kurs 2: Kurs: Coding, Bewertung: 4");
  });
});
