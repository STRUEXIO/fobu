import { describe, expect, it } from "vitest";
import { FormDefinition, OTHER_CHOICE_ID } from "@fobu/schema";
import { feedback, survey, workshop } from "../src";
import { summarize } from "@fobu/engine";

const at = (d: string) => new Date(`${d}T10:00:00+02:00`);
const field = <K extends string>(s: ReturnType<typeof summarize>, key: string) => s.fields.find((f) => f.key === key)! as Extract<ReturnType<typeof summarize>["fields"][number], { kind: K }>;

describe("summarize", () => {
  it("zählt Auswahlen, Sonstiges und Ja/Nein", () => {
    const def = FormDefinition.parse(workshop);
    const s = summarize(def, [
      { createdAt: at("2026-10-01"), answers: { f_termin: "c_sa", f_essen: ["c_veg", OTHER_CHOICE_ID], f_laptop: true }, other: { f_essen: "Glutenfrei" } },
      { createdAt: at("2026-10-01"), answers: { f_termin: "c_sa", f_essen: ["c_veg"], f_laptop: false } },
      { createdAt: at("2026-10-03"), answers: { f_termin: "c_so" } },
    ]);
    expect(s.total).toBe(3);
    expect(s.perDay).toEqual([
      { day: "2026-10-01", count: 2 },
      { day: "2026-10-02", count: 0 },
      { day: "2026-10-03", count: 1 },
    ]);
    const termin = field<"choice">(s, "termin");
    expect(termin.rows.map((r) => [r.id, r.count, r.share])).toEqual([
      ["c_sa", 2, 0.6667],
      ["c_so", 1, 0.3333],
    ]);
    const essen = field<"choice">(s, "verpflegung");
    expect(essen.multiple).toBe(true);
    expect(essen.answered).toBe(2);
    expect(essen.rows.find((r) => r.id === "c_veg")!.share).toBe(1);
    expect(essen.otherTexts).toEqual(["Glutenfrei"]);
    expect(field<"choice">(s, "laptop").rows.map((r) => r.count)).toEqual([1, 1]);
  });

  it("berechnet NPS, Skalen und Kennzahlen", () => {
    const def = FormDefinition.parse(feedback);
    const subs = [10, 9, 8, 7, 6, 3, 10].map((n, i) => ({ createdAt: at("2026-10-01"), answers: { f_nps: n, f_rating: (i % 5) + 1, f_tempo: 3 } }));
    const s = summarize(def, subs);
    const nps = field<"nps">(s, "nps");
    expect(nps).toMatchObject({ promoters: 3, passives: 2, detractors: 2, score: 14 });
    expect(nps.rows).toHaveLength(11);
    expect(nps.stats).toMatchObject({ min: 3, max: 10, median: 8 });
    const rating = field<"scale">(s, "kursleitung");
    expect(rating.rows.map((r) => r.count)).toEqual([2, 2, 1, 1, 1]);
    expect(rating.stats!.mean).toBe(2.57);
  });

  it("wertet Matrix, Ranking, Zahlen und Freitext aus", () => {
    const def = FormDefinition.parse(survey);
    const s = summarize(def, [
      { createdAt: at("2026-10-01"), answers: { f_matrix: { r_wlan: "c1", r_geraete: "c4" }, f_ranking: ["zeit", "geraete", "material", "fortbildung"], f_stunden: 4, f_klassen: 3 } },
      { createdAt: at("2026-10-02"), answers: { f_matrix: { r_wlan: "c2" }, f_ranking: ["zeit", "material", "geraete", "fortbildung"], f_stunden: 10, f_klassen: 5 } },
    ]);
    const m = field<"matrix">(s, "zufriedenheit");
    expect(m.rows[0]).toMatchObject({ id: "r_wlan", counts: [1, 1, 0, 0], answered: 2, mean: 1.5 });
    expect(m.rows[2]).toMatchObject({ answered: 0, mean: null });
    const r = field<"ranking">(s, "prioritaeten");
    expect(r.rows[0]).toMatchObject({ id: "zeit", meanPosition: 1, firstPlace: 2 });
    expect(r.rows.at(-1)!.id).toBe("fortbildung");
    expect(field<"number">(s, "stunden").stats).toMatchObject({ mean: 7, median: 7 });
  });

  it("findet häufige Wörter ohne Füllwörter", () => {
    const def = FormDefinition.parse(feedback);
    const s = summarize(def, [
      { createdAt: at("2026-10-01"), answers: { f_kritik: "Mehr Pausen und mehr Pausen bitte" } },
      { createdAt: at("2026-10-01"), answers: { f_kritik: "Pausen waren zu kurz" } },
      { createdAt: at("2026-10-01"), answers: { f_kritik: "Der Raum war zu warm, kurz gesagt" } },
    ]);
    const t = field<"text">(s, "verbesserung");
    expect(t.topWords).toEqual([
      { word: "kurz", count: 2 },
      { word: "pausen", count: 2 },
    ]);
    expect(t.samples[0]).toBe("Der Raum war zu warm, kurz gesagt");
  });
});
