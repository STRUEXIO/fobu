import { afterEach, describe, expect, it } from "vitest";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());
const worker = () => processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });

async function pollForm(publicResults: Record<string, unknown>) {
  t = await setup();
  await t.login();
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Sommerfest" } }));
  const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
  const [nameId, emailId] = [draft.pages[0].blocks[0].id, draft.pages[0].blocks[1].id];
  draft.pages[0].blocks.push(
    {
      id: "f_termin",
      key: "termin",
      type: "poll",
      label: "Wann passt es dir?",
      required: true,
      location: "Vereinsheim",
      options: [
        { id: "o1", date: "2027-06-04", start: "18:00", end: "21:00", label: "" },
        { id: "o2", date: "2027-06-05", label: "" },
        { id: "o3", date: "2027-06-11", start: "18:00", label: "Ausweichtermin" },
      ],
    },
    { id: "f_essen", key: "essen", type: "single_choice", label: "Essen", required: false, allowOther: true, choices: [{ id: "c1", label: "Grillen" }, { id: "c2", label: "Buffet" }] },
  );
  draft.settings.publicResults = { nameFieldId: nameId, ...publicResults };
  const saved = await body(await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } }));
  expect(saved.lint.filter((i: { severity: string }) => i.severity === "error")).toEqual([]);
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const vote = async (name: string, termin: Record<string, string>, extra: Record<string, unknown> = {}) => {
    const other = extra.f_essen === "__other__" ? { f_essen: `Vegan bitte, ${name}` } : {};
    const r = await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [nameId]: name, [emailId]: `${name.toLowerCase()}@example.org`, f_termin: termin, ...extra }, other } });
    expect(r.status).toBe(201);
    return body(r);
  };
  return { id: created.id as string, versionId: versionId as string, vote };
}

describe("Ergebnisse für Teilnehmende und Terminumfrage", () => {
  it("Detailansicht: Namen, eigene Zeile, Zählung, bester Termin; Termin festlegen mit Mail und Kalender", async () => {
    const f = await pollForm({ mode: "detailed" });
    await f.vote("Ada", { o1: "yes", o2: "maybe", o3: "no" });
    // Unvollständig, ungültig
    expect((await t.req(`/v1/public/versions/${f.versionId}/submissions`, { method: "POST", json: { answers: { f_termin: { o1: "yes" } } } })).status).toBe(422);
    const res = await f.vote("Ben", { o1: "yes", o2: "no", o3: "maybe" }, { f_essen: "__other__" });
    expect(res.resultsToken).toMatch(/\./);

    const r = await body(await t.req(`/v1/public/live-results/${res.resultsToken}`));
    expect(r.mode).toBe("detailed");
    expect(r.people.map((p: { name: string; own: boolean }) => [p.name, p.own])).toEqual([
      ["Ada", false],
      ["Ben", true],
    ]);
    expect(r.people[0].answers.f_termin).toEqual({ o1: "yes", o2: "maybe", o3: "no" });
    // Kontaktdaten nie
    expect(JSON.stringify(r)).not.toContain("example.org");
    const poll = r.summaries.find((s: { fieldId: string }) => s.fieldId === "f_termin");
    expect(poll.rows.map((x: { yes: number; maybe: number }) => [x.yes, x.maybe])).toEqual([
      [2, 0],
      [0, 1],
      [0, 1],
    ]);
    expect(poll.best).toEqual(["o1"]);
    expect(r.fields.find((x: { fieldId: string }) => x.fieldId === "f_termin").options[0].label).toBe("Fr, 04.06.2027, 18:00–21:00 Uhr");

    expect((await t.req(`/v1/public/live-results/${res.resultsToken}x`)).status).toBe(404);
    // Vor dem Abstimmen nicht freigegeben
    expect((await t.req(`/v1/public/versions/${f.versionId}/live-results`)).status).toBe(404);

    // Termin festlegen, alle benachrichtigen
    expect((await t.req(`/v1/forms/${f.id}/poll-decisions/f_termin`, { method: "PUT", json: { optionId: "nope" } })).status).toBe(400);
    const dec = await body(await t.req(`/v1/forms/${f.id}/poll-decisions/f_termin`, { method: "PUT", json: { optionId: "o1", notify: true, message: "Bringt **gute Laune** mit." } }));
    expect(dec.notified).toBe(2);
    await worker();
    const mails = t.mailer.sent.filter((m) => m.subject === "Termin steht fest: Sommerfest");
    expect(mails.map((m) => m.to).sort()).toEqual(["ada@example.org", "ben@example.org"]);
    expect(mails[0]!.html).toContain("<strong>gute Laune</strong>");
    const ics = mails[0]!.attachments!.find((a) => a.filename === "termin.ics")!.content;
    expect(ics).toContain("DTSTART;TZID=Europe/Berlin:20270604T180000");
    expect(ics).toContain("LOCATION:Vereinsheim");
    expect(mails[0]!.text).toContain("/ergebnisse#");
    expect((await body(await t.req(`/v1/public/live-results/${res.resultsToken}`))).decisions).toEqual({ f_termin: "o1" });
    expect((await body(await t.req(`/v1/forms/${f.id}/poll-decisions`)))[0]).toMatchObject({ fieldId: "f_termin", optionId: "o1" });
  });

  it("anonym: erst ab Mindestzahl, ohne Namen und Freitexte; schon vor dem Abstimmen nur wenn freigegeben", async () => {
    const f = await pollForm({ mode: "summary", minResponses: 3, beforeSubmit: true });
    const a = await f.vote("Ada", { o1: "yes", o2: "yes", o3: "no" }, { f_essen: "__other__" });
    expect((await body(await t.req(`/v1/public/live-results/${a.resultsToken}`))).tooFew).toBe(true);
    await f.vote("Ben", { o1: "no", o2: "yes", o3: "no" });
    await f.vote("Cem", { o1: "maybe", o2: "yes", o3: "yes" });
    const r = await body(await t.req(`/v1/public/versions/${f.versionId}/live-results`));
    expect(r.tooFew).toBeUndefined();
    expect(r.people).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain("Ada");
    expect(r.summaries.find((s: { fieldId: string }) => s.fieldId === "f_termin").best).toEqual(["o2"]);
    expect(r.summaries.find((s: { fieldId: string }) => s.fieldId === "f_essen").otherTexts).toEqual([]);
    // Auch über den Verwaltungslink erreichbar: das Token steht in der Antwort darauf.
    expect(r.total).toBe(3);
  });

  it("ohne Freigabe kein Token und keine Ergebnisse", async () => {
    const f = await pollForm({ mode: "off" });
    const res = await f.vote("Ada", { o1: "yes", o2: "no", o3: "no" });
    expect(res.resultsToken).toBeUndefined();
  });
});
