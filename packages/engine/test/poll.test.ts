import { describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { formatAnswer, formatPollOption, lintForm, pollTally, publicResultFields, validateAnswer } from "../src";

const poll = {
  id: "p",
  key: "termin",
  type: "poll" as const,
  label: "Termin",
  required: true,
  allowMaybe: true,
  options: [
    { id: "a", date: "2027-06-04", start: "18:00", end: "20:00", label: "" },
    { id: "b", date: "2027-06-05", label: "" },
    { id: "c", label: "Online" },
  ],
};

describe("Terminumfrage", () => {
  it("prüft Antworten", () => {
    expect(validateAnswer(poll, { a: "yes", b: "maybe", c: "no" })).toEqual([]);
    expect(validateAnswer(poll, { a: "yes" })[0]!.code).toBe("incomplete_poll");
    expect(validateAnswer({ ...poll, required: false }, { a: "yes" })).toEqual([]);
    expect(validateAnswer(poll, { a: "yes", b: "yes", c: "vielleicht" })[0]!.code).toBe("invalid_choice");
    expect(validateAnswer({ ...poll, allowMaybe: false }, { a: "maybe", b: "no", c: "no" })[0]!.code).toBe("invalid_choice");
    expect(validateAnswer(poll, { x: "yes" })[0]!.code).toBe("invalid_choice");
  });

  it("formatiert Termine und Antworten", () => {
    expect(formatPollOption(poll.options[0]!)).toBe("Fr, 04.06.2027, 18:00–20:00 Uhr");
    expect(formatPollOption(poll.options[1]!, "en")).toBe("Sat, 2027-06-05");
    expect(formatPollOption(poll.options[2]!)).toBe("Online");
    expect(formatAnswer(poll, { a: "yes", b: "maybe", c: "no" })).toBe("Fr, 04.06.2027, 18:00–20:00 Uhr: ja; Sa, 05.06.2027: vielleicht; Online: nein");
  });

  it("zählt Stimmen, Vielleicht halb, fehlend = nein", () => {
    const t = pollTally(poll, [{ a: "yes", b: "maybe" }, { a: "maybe", b: "yes", c: "yes" }, {}]);
    expect(t.answered).toBe(2);
    expect(t.rows.map((r) => [r.yes, r.maybe, r.no])).toEqual([
      [1, 1, 0],
      [1, 1, 0],
      [1, 0, 1],
    ]);
    expect(t.best).toEqual(["a", "b"]);
  });

  it("Ergebnis-Übersicht: geeignete Fragen, Prüfungen", () => {
    const def = FormDefinition.parse({
      schemaVersion: 1,
      title: "T",
      pages: [{ id: "s1", blocks: [{ id: "n", key: "name", type: "short_text", label: "Name" }, { id: "e", key: "email", type: "email", label: "E-Mail" }, poll] }],
      endings: [{ id: "e1", title: "Danke" }],
      settings: { publicResults: { mode: "detailed", nameFieldId: "n" } },
    });
    expect(publicResultFields(def).map((f) => f.id)).toEqual(["p"]);
    const withEmail = { ...def, settings: { ...def.settings, publicResults: { ...def.settings.publicResults, fieldIds: ["e", "p"] } } };
    expect(publicResultFields(withEmail).map((f) => f.id)).toEqual(["p"]);
    const broken = { ...def, settings: { ...def.settings, publicResults: { ...def.settings.publicResults, nameFieldId: "weg" } } };
    expect(lintForm(broken).some((i) => i.path === "settings.publicResults.nameFieldId")).toBe(true);
  });
});
