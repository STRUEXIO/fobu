import { describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { correctChoices, isCorrect, liveQuestions, podiumPlaces, quizPoints, wordCloud } from "../src/live";

const def = FormDefinition.parse({
  schemaVersion: 1,
  title: "Live",
  scoring: { enabled: true, variable: "score" },
  settings: { live: { enabled: true } },
  pages: [
    {
      id: "p1",
      blocks: [
        { id: "h", type: "heading", text: "Hallo" },
        { id: "q1", key: "q1", type: "single_choice", label: "Hauptstadt?", choices: [{ id: "a", label: "Bonn" }, { id: "b", label: "Berlin", points: 1 }] },
        { id: "q2", key: "q2", type: "multiple_choice", label: "Primzahlen?", choices: [{ id: "x", label: "2", points: 1 }, { id: "y", label: "4" }, { id: "z", label: "5", points: 1 }] },
        { id: "q3", key: "q3", type: "short_text", label: "Bestes?" },
        { id: "q4", key: "q4", type: "file_upload", label: "Datei" },
      ],
    },
  ],
  endings: [{ id: "e", title: "Danke" }],
});

describe("Live-Abstimmung", () => {
  it("nimmt nur geeignete Fragen", () => {
    expect(liveQuestions(def).map((f) => f.id)).toEqual(["q1", "q2", "q3"]);
  });
  it("wertet Quizantworten", () => {
    const [q1, q2] = liveQuestions(def);
    expect(correctChoices(q1!)).toEqual(["b"]);
    expect(isCorrect(q1!, "b")).toBe(true);
    expect(isCorrect(q1!, "a")).toBe(false);
    expect(isCorrect(q2!, ["z", "x"])).toBe(true);
    expect(isCorrect(q2!, ["x"])).toBe(false);
    expect(quizPoints(true, 0, 20000)).toBe(1000);
    expect(quizPoints(true, 10000, 20000)).toBe(750);
    expect(quizPoints(true, 30000, 20000)).toBe(500);
    expect(quizPoints(false, 0, 20000)).toBe(0);
  });
  it("Wortwolke fasst kurze Antworten als Ganzes zusammen", () => {
    const c = wordCloud(["Roboter", "roboter", "3D-Druck", "Roboter bauen", "Das Löten mit den Robotern war richtig spannend und lustig"]);
    expect(c[0]).toEqual({ text: "Roboter", count: 2 });
    expect(c.map((x) => x.text)).toContain("3D-Druck");
    expect(c.map((x) => x.text)).toContain("Roboter bauen");
    expect(c.map((x) => x.text)).toContain("Löten");
    expect(c.map((x) => x.text)).not.toContain("den");
  });
});

describe("Siegertreppchen (Umfrage)", () => {
  const row = (id: string, count: number) => ({ id, label: id.toUpperCase(), count });
  it("Plätze 1–3 nach Stimmen, ohne Nullen", () => {
    expect(podiumPlaces([row("a", 2), row("b", 9), row("c", 0), row("d", 5), row("e", 1)])).toEqual([
      { rank: 1, count: 9, labels: ["B"] },
      { rank: 2, count: 5, labels: ["D"] },
      { rank: 3, count: 2, labels: ["A"] },
    ]);
  });
  it("gleich viele Stimmen teilen sich den Platz", () => {
    expect(podiumPlaces([row("a", 4), row("b", 4), row("c", 3), row("d", 1), row("e", 1), row("f", 0.5)])).toEqual([
      { rank: 1, count: 4, labels: ["A", "B"] },
      { rank: 2, count: 3, labels: ["C"] },
      { rank: 3, count: 1, labels: ["D", "E"] },
    ]);
  });
  it("leer ohne Stimmen", () => {
    expect(podiumPlaces([row("a", 0)])).toEqual([]);
  });
});
