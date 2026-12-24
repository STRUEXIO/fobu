import { describe, expect, it } from "vitest";
import { computeFlow, indexForm, nextPageId, renderTemplate } from "../src";
import { quiz, registration } from "./fixtures";

describe("computeFlow", () => {
  it("blendet bedingte Felder ein und aus und verwirft Antworten unsichtbarer Felder", () => {
    const without = computeFlow(registration, { answers: { f_vorname: "Ada", f_begleitung: false, f_begleit_name: "Bob" } });
    expect(without.pages[0]!.visibleFieldIds).not.toContain("f_begleit_name");
    expect(without.answers).not.toHaveProperty("f_begleit_name");

    const withCompanion = computeFlow(registration, { answers: { f_begleitung: true, f_begleit_name: "Bob" } });
    expect(withCompanion.pages[0]!.visibleFieldIds).toContain("f_begleit_name");
    expect(withCompanion.answers.f_begleit_name).toBe("Bob");
  });

  it("berechnet Variablen über Regeln", () => {
    expect(computeFlow(registration, { answers: { f_begleitung: true } }).variables.preis).toBe(35);
    expect(computeFlow(registration, { answers: {} }).variables.preis).toBe(25);
  });

  it("übernimmt nur deklarierte Hidden Fields und nutzt Defaults", () => {
    expect(computeFlow(registration, { answers: {}, hidden: { quelle: "newsletter", boese: "x" } }).hidden).toEqual({ quelle: "newsletter" });
    expect(computeFlow(registration, { answers: {} }).hidden).toEqual({ quelle: "direkt" });
  });

  it("navigiert sequenziell bis zur Standard-Endseite", () => {
    const flow = computeFlow(registration, { answers: {} });
    expect(flow.pages.map((p) => p.pageId)).toEqual(["p_person", "p_extras"]);
    expect(nextPageId(flow, "p_person")).toBe("p_extras");
    expect(nextPageId(flow, "p_extras")).toBeNull();
    expect(flow.ending.id).toBe("e_danke");
    expect(flow.issues).toEqual([]);
  });

  it("summiert Quiz-Punkte, springt und wählt die Endseite", () => {
    const allRight = computeFlow(quiz, { answers: { f_q1: "a", f_q2: ["p2", "p7"], f_q3: true } });
    expect(allRight.pages.map((p) => p.pageId)).toEqual(["q1", "q2", "q3"]);
    expect(allRight.variables.score).toBe(3);
    expect(allRight.ending.id).toBe("e_gut");

    const wrong = computeFlow(quiz, { answers: { f_q1: "b", f_q2: ["p4"], f_q3: true } });
    expect(wrong.pages.map((p) => p.pageId)).toEqual(["q1", "q3"]);
    expect(wrong.answers).not.toHaveProperty("f_q3");
    expect(wrong.variables.score).toBe(-1);
    expect(wrong.ending.id).toBe("e_normal");
  });

  it("rendert Recall-Platzhalter mit Labels, Zahlformat und Ersatztext", () => {
    const idx = indexForm(quiz);
    const flow = computeFlow(quiz, { answers: { f_q1: "a", f_q2: ["p2", "p7"] } });
    const ctx = { answers: flow.answers, vars: flow.variables, hidden: flow.hidden };
    expect(renderTemplate("Antwort: {{field:q1}} / {{field:q2}}", idx, ctx)).toBe("Antwort: Wasser / 2, 7");
    expect(renderTemplate("{{var:score}} Punkte", idx, ctx)).toBe("3 Punkte");
    expect(renderTemplate("Hallo {{field:q3|Unbekannt}}", idx, ctx)).toBe("Hallo Unbekannt");
  });
});
