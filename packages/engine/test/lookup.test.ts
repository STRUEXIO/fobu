import { describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { formatAnswer, indexForm, lintForm, summarize, validateAnswer } from "../src";

const def = (lookup: Record<string, unknown>) =>
  FormDefinition.parse({
    schemaVersion: 1,
    title: "Standort",
    pages: [
      {
        id: "p1",
        blocks: [
          { id: "f_land", type: "short_text", key: "land", label: "Land" },
          { id: "f_ort", type: "lookup", key: "ort", label: "Ort", required: true, ...lookup },
          { id: "f_plz", type: "short_text", key: "plz", label: "PLZ" },
        ],
      },
    ],
    endings: [{ id: "e1", title: "Danke" }],
  });

const codes = (d: ReturnType<typeof def>) => lintForm(d).filter((i) => i.code.startsWith("lookup")).map((i) => i.code);

describe("Auswahl aus Datenquelle", () => {
  it("Lint: Quelle nötig, Bezugsfrage muss vorher kommen, Vorbelegung auf bekannte Frage", () => {
    expect(codes(def({}))).toEqual(["lookup_source"]);
    expect(codes(def({ source: { sourceId: "s1", valueColumn: "Ort", filterColumn: "Land", filterFieldId: "f_land" }, fill: [{ column: "PLZ", fieldId: "f_plz" }] }))).toEqual([]);
    expect(codes(def({ source: { sourceId: "s1", valueColumn: "Ort", filterColumn: "Land", filterFieldId: "f_plz" } }))).toEqual(["lookup_filter"]);
    expect(codes(def({ source: { sourceId: "s1", valueColumn: "Ort", filterColumn: "Land" } }))).toEqual(["lookup_filter"]);
    expect(codes(def({ source: { sourceId: "s1", valueColumn: "Ort" }, fill: [{ column: "PLZ", fieldId: "weg" }] }))).toEqual(["lookup_fill"]);
  });

  it("Prüfung, Darstellung und Auswertung", () => {
    const d = def({ source: { sourceId: "s1", valueColumn: "Ort" } });
    const f = indexForm(d).fieldById.get("f_ort")!;
    expect(validateAnswer(f, "")).toHaveLength(1);
    expect(validateAnswer(f, "Eberbach")).toEqual([]);
    expect(validateAnswer(f, 5)).toHaveLength(1);
    expect(formatAnswer(f, "Eberbach")).toBe("Eberbach");
    const s = summarize(d, ["Eberbach", "Heidelberg", "Eberbach"].map((o, i) => ({ answers: { f_ort: o }, other: {}, hidden: {}, createdAt: `2026-10-0${i + 1}T10:00:00Z`, versionId: "v1", status: "confirmed" }) as never));
    const q = s.fields.find((x) => x.fieldId === "f_ort")!;
    expect(q.kind).toBe("choice");
    expect((q as { rows: Array<{ label: string; count: number }> }).rows.map((r) => [r.label, r.count])).toEqual([["Eberbach", 2], ["Heidelberg", 1]]);
  });
});
