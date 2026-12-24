import { afterEach, describe, expect, it, vi } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(async () => {
  vi.useRealTimers();
  await t?.close();
});

const tok = (n: number) => `teilnehmer-token-${String(n).padStart(4, "0")}`;

async function liveForm(opts: { quiz?: boolean; pacing?: "presenter" | "self"; textDisplay?: Record<string, string>; resultsView?: string; pollTimer?: number; topCount?: number; podium?: boolean } = {}) {
  t = await setup();
  await t.login();
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Live" } }));
  const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
  draft.pages[0].blocks = [
    { id: "q1", key: "beste", type: "single_choice", label: "Was war am besten?", required: false, choices: [{ id: "a", label: "Roboter", points: opts.quiz ? 1 : undefined }, { id: "b", label: "Löten" }] },
    { id: "q2", key: "wort", type: "short_text", label: "Ein Wort?", required: false },
    { id: "q3", key: "note", type: "rating", label: "Wie war's?", required: false, max: 5 },
  ];
  draft.endings[0].title = "Danke!";
  draft.settings.live = { enabled: true, pacing: opts.pacing ?? "presenter", timeLimit: 10, textDisplay: opts.textDisplay ?? {}, ...(opts.resultsView ? { resultsView: opts.resultsView } : {}), ...(opts.pollTimer ? { pollTimer: opts.pollTimer } : {}), ...(opts.topCount ? { topCount: opts.topCount } : {}), ...(opts.podium ? { podium: true } : {}) };
  if (opts.quiz) draft.scoring = { enabled: true, variable: "score" };
  const put = await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
  const pr = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  if (!pr.versionId) console.log("PUB", put.status, JSON.stringify(pr).slice(0, 600));
  const versionId = pr.versionId;
  const pub = (path: string, token?: string, json?: unknown) =>
    t.req(`/v1/public/versions/${versionId}/live${path}`, { method: json ? "POST" : "GET", ...(json ? { json } : {}), headers: token ? { "x-fobu-live": token } : {} });
  const control = (sid: string, action: string, index?: number) => t.req(`/v1/forms/${created.id}/live/${sid}/control`, { method: "POST", json: { action, ...(index !== undefined ? { index } : {}) } });
  return { id: created.id as string, versionId: versionId as string, pub, control };
}

describe("Live-Abstimmung", () => {
  it("Moderation Frage für Frage: Lobby, Antworten, Ergebnisse, Wortwolke, Export", async () => {
    const f = await liveForm();
    expect((await body(await f.pub(""))).state).toBeNull();
    const { id: sid } = await body(await t.req(`/v1/forms/${f.id}/live/start`, { method: "POST", json: {} }));
    // 30 Handys im selben WLAN
    for (let i = 0; i < 30; i++) expect((await f.pub("/join", tok(i), { token: tok(i) })).status).toBe(200);
    const lobby = await body(await f.pub("", tok(0)));
    expect(lobby.state).toMatchObject({ status: "lobby", index: -1, total: 3, participants: 30 });
    expect((await f.pub("/answer", tok(0), { token: tok(0), fieldId: "q1", value: "a" })).status).toBe(409);

    await f.control(sid, "next");
    const q = await body(await f.pub("", tok(0)));
    expect(q.state).toMatchObject({ status: "question", index: 0, fieldId: "q1" });
    expect(q.question).toMatchObject({ id: "q1", choices: [{ id: "a", label: "Roboter" }, { id: "b", label: "Löten" }] });
    expect(JSON.stringify(q.question)).not.toContain("points");
    for (let i = 0; i < 30; i++) expect((await f.pub("/answer", tok(i), { token: tok(i), fieldId: "q1", value: i < 20 ? "a" : "b" })).status).toBe(200);
    // Antwort ändern ist erlaubt (kein Quiz)
    expect((await f.pub("/answer", tok(0), { token: tok(0), fieldId: "q1", value: "b" })).status).toBe(200);
    // falsche Frage / ungültiger Wert
    expect((await f.pub("/answer", tok(0), { token: tok(0), fieldId: "q2", value: "x" })).status).toBe(409);
    expect((await f.pub("/answer", tok(0), { token: tok(0), fieldId: "q1", value: "zz" })).status).toBe(422);

    const beamer = await body(await t.req(`/v1/forms/${f.id}/live`));
    expect(beamer.state.participants).toBe(30);
    expect(beamer.results.answered).toBe(30);
    expect(beamer.results.summary.rows.map((r: { count: number }) => r.count)).toEqual([19, 11]);

    await f.control(sid, "next");
    for (const [i, w] of ["Roboter", "roboter", "Löten", "3D-Druck"].entries()) await f.pub("/answer", tok(i), { token: tok(i), fieldId: "q2", value: w });
    const words = await body(await t.req(`/v1/forms/${f.id}/live`));
    expect(words.results.display).toBe("cloud");
    expect(words.results.cloud[0]).toEqual({ text: "Roboter", count: 2 });

    await f.control(sid, "next");
    await f.control(sid, "next");
    expect((await body(await f.pub(""))).state.status).toBe("ended");
    const csv = await (await t.req(`/v1/forms/${f.id}/live/${sid}/export.csv`)).text();
    const [head, first] = csv.replace(/^﻿/, "").split("\r\n");
    expect(head).toBe("Person;Was war am besten?;Ein Wort?;Wie war's?");
    expect(first).toBe("Person 1;Löten;Roboter;");
    const list = await body(await t.req(`/v1/forms/${f.id}/live/sessions`));
    expect(list[0]).toMatchObject({ id: sid, participants: 30, answers: 34 });
  });

  it("Quiz: Spitzname, erste Antwort zählt, Zeitlimit, Punkte und Rangliste", async () => {
    const f = await liveForm({ quiz: true });
    const { id: sid } = await body(await t.req(`/v1/forms/${f.id}/live/start`, { method: "POST", json: {} }));
    expect((await f.pub("/join", tok(1), { token: tok(1) })).status).toBe(422);
    await f.pub("/join", tok(1), { token: tok(1), nickname: "  Ada  " });
    await f.pub("/join", tok(2), { token: tok(2), nickname: "Ben" });
    await f.pub("/join", tok(3), { token: tok(3), nickname: "Cem" });
    expect((await f.pub("/answer", tok(9), { token: tok(9), fieldId: "q1", value: "a" })).status).toBe(409);
    await f.control(sid, "next");
    expect((await f.pub("/answer", tok(9), { token: tok(9), fieldId: "q1", value: "a" })).status).toBe(403);
    expect((await f.pub("/answer", tok(1), { token: tok(1), fieldId: "q1", value: "a" })).status).toBe(200);
    expect((await f.pub("/answer", tok(1), { token: tok(1), fieldId: "q1", value: "b" })).status).toBe(409);
    expect((await f.pub("/answer", tok(2), { token: tok(2), fieldId: "q1", value: "b" })).status).toBe(200);
    const during = await body(await f.pub("", tok(1)));
    expect(during.correct).toBeUndefined();
    expect(during.me.last).toBeUndefined();
    expect(during.state.remainingMs).toBeGreaterThan(8000);
    await f.control(sid, "reveal");
    const after = await body(await f.pub("", tok(1)));
    expect(after.correct).toEqual(["a"]);
    expect(after.me).toMatchObject({ nickname: "Ada", rank: 1, last: { correct: true } });
    expect(after.me.last.points).toBeGreaterThan(900);
    const beamer = await body(await t.req(`/v1/forms/${f.id}/live`));
    expect(beamer.leaderboard.map((r: { nickname: string }) => r.nickname)).toEqual(["Ada", "Ben", "Cem"]);
    expect(beamer.leaderboard[1].points).toBe(0);

    // Zeitlimit
    await f.control(sid, "next");
    const sessRow = await body(await t.req(`/v1/forms/${f.id}/live`));
    expect(sessRow.state.fieldId).toBe("q2");
    vi.useFakeTimers({ now: Date.now() + 15_000, toFake: ["Date"] });
    expect((await f.pub("/answer", tok(3), { token: tok(3), fieldId: "q2", value: "spät" })).status).toBe(409);
  });

  it("Eigenes Tempo: alle Fragen offen", async () => {
    const f = await liveForm({ pacing: "self" });
    await t.req(`/v1/forms/${f.id}/live/start`, { method: "POST", json: {} });
    const s = await body(await f.pub("", tok(5)));
    expect(s.state.status).toBe("question");
    expect(s.questions.map((q: { id: string }) => q.id)).toEqual(["q1", "q2", "q3"]);
    expect((await f.pub("/answer", tok(5), { token: tok(5), fieldId: "q3", value: 4 })).status).toBe(200);
    expect((await f.pub("/answer", tok(5), { token: tok(5), fieldId: "q1", value: "b" })).status).toBe(200);
    expect((await body(await f.pub("", tok(5)))).me.answered.sort()).toEqual(["q1", "q3"]);
  });

  it("Pinnwand mit Freigabe", async () => {
    const f = await liveForm({ textDisplay: { q2: "moderated" } });
    const { id: sid } = await body(await t.req(`/v1/forms/${f.id}/live/start`, { method: "POST", json: {} }));
    await f.control(sid, "goto", 1);
    await f.pub("/answer", tok(1), { token: tok(1), fieldId: "q2", value: "Super Workshop!" });
    await f.pub("/answer", tok(2), { token: tok(2), fieldId: "q2", value: "doof" });
    let r = (await body(await t.req(`/v1/forms/${f.id}/live`))).results;
    expect(r.display).toBe("moderated");
    expect(r.wall.map((w: { approved: boolean | null }) => w.approved)).toEqual([null, null]);
    const doof = r.wall.find((w: { text: string }) => w.text === "doof").id;
    await t.req(`/v1/forms/${f.id}/live/${sid}/moderate`, { method: "POST", json: { answerIds: [doof], approved: false } });
    await t.req(`/v1/forms/${f.id}/live/${sid}/approve-all`, { method: "POST", json: { fieldId: "q2" } });
    r = (await body(await t.req(`/v1/forms/${f.id}/live`))).results;
    expect(Object.fromEntries(r.wall.map((w: { text: string; approved: boolean }) => [w.text, w.approved]))).toEqual({ "Super Workshop!": true, doof: false });
  });

  it("Ergebnisse verpixelt starten, in der Steuerung umschalten und freigeben", async () => {
    const f = await liveForm({ resultsView: "blur" });
    const { id: sid } = await body(await t.req(`/v1/forms/${f.id}/live/start`, { method: "POST", json: {} }));
    const view = async () => (await body(await t.req(`/v1/forms/${f.id}/live`))).state.resultsView;
    expect(await view()).toBe("blur");
    await f.control(sid, "next");
    await f.control(sid, "next");
    expect(await view()).toBe("blur"); // gilt für die ganze Runde
    const set = (v: string) => t.req(`/v1/forms/${f.id}/live/${sid}/control`, { method: "POST", json: { action: "view", view: v } });
    expect((await set("hide")).status).toBe(200);
    expect(await view()).toBe("hide");
    expect((await set("show")).status).toBe(200);
    expect(await view()).toBe("show");
    expect((await set("bunt")).status).toBe(400);
    expect((await f.control(sid, "view")).status).toBe(400);
  });

  it("Umfrage mit Zeitlimit: Countdown, danach geschlossen; Aufdecken und wieder öffnen ohne Zeitlimit", async () => {
    const f = await liveForm({ pollTimer: 30, topCount: 5, podium: true, resultsView: "blur" });
    const { id: sid } = await body(await t.req(`/v1/forms/${f.id}/live/start`, { method: "POST", json: {} }));
    await f.control(sid, "next");
    const q = await body(await f.pub("", tok(1)));
    expect(q.state).toMatchObject({ status: "question", quiz: false, timeLimitMs: 30_000 });
    expect(q.state.remainingMs).toBeGreaterThan(25_000);
    const beamer = await body(await t.req(`/v1/forms/${f.id}/live`));
    expect(beamer).toMatchObject({ topCount: 5, podium: true });
    expect((await f.pub("/answer", tok(1), { token: tok(1), fieldId: "q1", value: "a" })).status).toBe(200);
    // Nach Ablauf (plus Kulanz) nimmt der Server nichts mehr an.
    vi.useFakeTimers({ now: Date.now() + 33_000, toFake: ["Date"] });
    expect((await body(await f.pub("", tok(2)))).state.remainingMs).toBe(0);
    const late = await f.pub("/answer", tok(2), { token: tok(2), fieldId: "q1", value: "b" });
    expect(late.status).toBe(409);
    expect((await body(late)).message).toContain("beendet");
    // Aufdecken schließt, wieder öffnen läuft ohne Zeitlimit weiter.
    await f.control(sid, "reveal");
    expect((await f.pub("/answer", tok(2), { token: tok(2), fieldId: "q1", value: "b" })).status).toBe(409);
    await f.control(sid, "hide");
    const reopened = await body(await f.pub("", tok(2)));
    expect(reopened.state).toMatchObject({ status: "question", remainingMs: null });
    expect((await f.pub("/answer", tok(2), { token: tok(2), fieldId: "q1", value: "b" })).status).toBe(200);
    // Nächste Frage startet wieder mit vollem Zeitlimit.
    await f.control(sid, "next");
    expect((await body(await f.pub("", tok(2)))).state.remainingMs).toBeGreaterThan(25_000);
  });

  it("Umfrage ohne Zeitlimit: kein Countdown", async () => {
    const f = await liveForm();
    const { id: sid } = await body(await t.req(`/v1/forms/${f.id}/live/start`, { method: "POST", json: {} }));
    await f.control(sid, "next");
    const q = await body(await f.pub("", tok(1)));
    expect(q.state).toMatchObject({ remainingMs: null, timeLimitMs: null });
    const beamer = await body(await t.req(`/v1/forms/${f.id}/live`));
    expect(beamer).toMatchObject({ topCount: 0, podium: false });
  });

  it("Start nur veröffentlicht und eingeschaltet", async () => {
    t = await setup();
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Normal" } }));
    expect((await t.req(`/v1/forms/${created.id}/live/start`, { method: "POST", json: {} })).status).toBe(409);
    await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} });
    expect((await t.req(`/v1/forms/${created.id}/live/start`, { method: "POST", json: {} })).status).toBe(409);
  });
});
