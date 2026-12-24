import { describe, expect, it } from "vitest";
import { FormDefinition, type FormDefinitionInput } from "@fobu/schema";
import { inviteAnswers, isMailQuestion, mailQuestion, parseUrlValue } from "../src";

const form = (blocks: unknown[], more: unknown[][] = []): FormDefinition =>
  FormDefinition.parse({ schemaVersion: 1, title: "Test", endings: [{ id: "e1", title: "Danke" }], pages: [{ id: "p1", blocks }, ...more.map((b, i) => ({ id: `p${i + 2}`, blocks: b }))] } as FormDefinitionInput);

const zusage = { id: "f_da", type: "single_choice", key: "dabei", label: "Bist du dabei?", choices: [{ id: "c_ja", label: "Ja, ich komme" }, { id: "c_nein", label: "Leider nein" }] };

describe("Frage in der Einladungsmail", () => {
  it("überspringt Felder, die die Einladung schon füllt", () => {
    const def = form([{ id: "f_name", type: "short_text", key: "name", label: "Wie heißt du?" }], [[zusage]]);
    const q = mailQuestion(def, inviteAnswers(def, { email: "a@b.de", name: "Ada" }));
    expect(isMailQuestion(q) && q.field.id).toBe("f_da");
    expect(isMailQuestion(q) && q.options).toEqual([
      { label: "Ja, ich komme", value: "c_ja" },
      { label: "Leider nein", value: "c_nein" },
    ]);
    // Ohne Namen ist das Textfeld die erste offene Frage → passt nicht
    expect(isMailQuestion(mailQuestion(def, inviteAnswers(def, { email: "a@b.de", name: null })))).toBe(false);
  });

  it("nennt Folgefragen ohne bedingte und zählt den Rest", () => {
    const def = form([
      zusage,
      { id: "f_n", type: "number", key: "begleitung", label: "Wie viele Begleitpersonen?", visibleIf: { type: "comparison", left: { kind: "field", fieldId: "f_da" }, operator: "equals", right: { kind: "value", value: "c_ja" } } },
      { id: "f_a", type: "long_text", key: "a", label: "**Noch** etwas?" },
      { id: "f_b", type: "short_text", key: "b", label: "B" },
      { id: "f_c", type: "short_text", key: "c", label: "C" },
    ]);
    const q = mailQuestion(def);
    expect(isMailQuestion(q) && { following: q.following, more: q.more }).toEqual({ following: ["Noch etwas?", "B"], more: 1 });
  });

  it("lehnt ungeeignete Fragen mit Grund ab", () => {
    const many = { ...zusage, choices: Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, label: `O${i}` })) };
    expect(mailQuestion(form([many]))).toMatchObject({ reason: expect.stringContaining("Mehr als 8") });
    expect(mailQuestion(form([{ id: "f_t", type: "long_text", key: "t", label: "Text" }]))).toMatchObject({ reason: expect.stringContaining("nur im Formular") });
    expect(mailQuestion(form([{ ...zusage, key: "i" }]))).toMatchObject({ reason: expect.stringContaining("reserviert") });
  });

  it("liefert Zahlen für Bewertung und Skala", () => {
    const q = mailQuestion(form([{ id: "f_s", type: "scale", key: "s", label: "Skala", min: 0, max: 10, minLabel: "schlecht" }]));
    expect(isMailQuestion(q) && q.options.map((o) => o.value)).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    expect(isMailQuestion(q) && q.ends).toEqual({ min: "schlecht" });
  });

  it("Zeitfenster: vergangene und ausgebuchte weglassen, Warteliste kennzeichnen", () => {
    const slots = {
      id: "f_z", type: "single_choice", key: "zeit", label: "Wann passt es?", layout: "slots", required: true,
      choices: [
        { id: "c1", label: "", startsAt: "2026-10-01T09:00", endsAt: "2026-10-01T10:00" },
        { id: "c2", label: "", startsAt: "2026-10-20T09:00", endsAt: "2026-10-20T10:00", capacity: 2 },
        { id: "c3", label: "", startsAt: "2026-10-21T09:00", endsAt: "2026-10-21T10:00", capacity: 2 },
      ],
    };
    const now = new Date("2026-10-15T08:00:00Z");
    const q = mailQuestion(form([slots]), {}, { now, full: new Set(["c3"]) });
    expect(isMailQuestion(q) && q.options).toEqual([{ label: "Di., 20.10.2026, 09:00–10:00", value: "c2" }]);
    expect(isMailQuestion(q) && q.completes).toEqual(["c2"]);
    const wl = mailQuestion(form([{ ...slots, waitlist: true }]), {}, { now, full: new Set(["c3"]) });
    expect(isMailQuestion(wl) && wl.options.map((o) => o.label)).toEqual(["Di., 20.10.2026, 09:00–10:00", "Mi., 21.10.2026, 09:00–10:00 (Warteliste)"]);
    expect(mailQuestion(form([slots]), {}, { now: new Date("2026-11-01T00:00:00Z") })).toMatchObject({ reason: expect.stringContaining("vorbei") });
  });

  it("Terminumfrage und Matrix als Zeilen; Sofort-Antwort nur, wenn ein Klick genügt", () => {
    const poll = { id: "f_p", type: "poll", key: "termine", label: "Welche Termine passen?", required: true, options: [{ id: "o1", date: "2026-10-20", start: "18:00", end: "20:00" }, { id: "o2", date: "2026-10-22", start: "18:00" }] };
    const q = mailQuestion(form([poll]));
    expect(isMailQuestion(q) && q.kind).toBe("rows");
    expect(isMailQuestion(q) && q.rows!.map((r) => [r.label, r.options.map((o) => o.value)])).toEqual([
      ["Di, 20.10.2026, 18:00–20:00 Uhr", ["o1:yes", "o1:maybe", "o1:no"]],
      ["Do, 22.10.2026, 18:00 Uhr", ["o2:yes", "o2:maybe", "o2:no"]],
    ]);
    // Pflicht: alle Termine nötig → ein Klick reicht nicht
    expect(isMailQuestion(q) && q.completes).toEqual([]);
    const one = mailQuestion(form([{ ...poll, options: [poll.options[0]] }]));
    expect(isMailQuestion(one) && one.completes).toEqual(["o1:yes", "o1:maybe", "o1:no"]);
    const m = mailQuestion(form([{ id: "f_m", type: "matrix", key: "m", label: "Wie war …", rows: [{ id: "r1", label: "Essen" }], columns: [{ id: "k1", label: "gut" }, { id: "k2", label: "schlecht" }] }]));
    expect(isMailQuestion(m) && m.rows![0]!.options.map((o) => o.value)).toEqual(["r1:k1", "r1:k2"]);
  });

  it("Folgefragen je Antwort: „Ja“ führt weiter, „Nein“ beantwortet alles", () => {
    const def = form([
      zusage,
      { id: "f_n", type: "number", key: "begleitung", label: "Begleitpersonen?", visibleIf: { type: "comparison", left: { kind: "field", fieldId: "f_da" }, operator: "equals", right: { kind: "value", value: "c_ja" } } },
    ]);
    const q = mailQuestion(def);
    expect(isMailQuestion(q) && q.completes).toEqual(["c_nein"]);
    const slider = mailQuestion(form([{ id: "f_s", type: "slider", key: "s", label: "Wie viele Stunden?", min: 0, max: 5, step: 1, unit: "h" }]));
    expect(isMailQuestion(slider) && slider.options.map((o) => o.label)).toEqual(["0 h", "1 h", "2 h", "3 h", "4 h", "5 h"]);
  });
});

describe("URL-Werte", () => {
  it("liest Terminumfrage und Matrix", () => {
    const def = form([
      { id: "f_p", type: "poll", key: "t", label: "T", allowMaybe: false, options: [{ id: "o1", date: "2026-10-20" }, { id: "o2", date: "2026-10-21" }] },
      { id: "f_m", type: "matrix", key: "m", label: "M", rows: [{ id: "r1", label: "Essen" }], columns: [{ id: "k1", label: "gut" }, { id: "k2", label: "schlecht" }] },
    ]);
    const [poll, matrix] = def.pages[0]!.blocks as Parameters<typeof parseUrlValue>[0][];
    expect(parseUrlValue(poll!, "o1:yes,o2:maybe,x:yes")).toEqual({ o1: "yes" });
    expect(parseUrlValue(matrix!, "essen:Gut")).toEqual({ r1: "k1" });
  });
});
