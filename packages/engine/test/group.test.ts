import { describe, expect, it } from "vitest";
import { FormDefinition, type FormDefinitionInput } from "@fobu/schema";
import { checkSubmission, formatAnswer, indexForm, lintForm, localize, summarize, translatableTexts, validateAnswer } from "../src";

const input = (): FormDefinitionInput => ({
  schemaVersion: 1,
  title: "Familienanmeldung",
  pages: [
    {
      id: "p1",
      blocks: [
        { id: "f_eltern", type: "short_text", key: "eltern", label: "Name der Eltern", required: true },
        {
          id: "f_kinder",
          type: "group",
          key: "kinder",
          label: "Kinder",
          required: true,
          itemLabel: "Kind",
          minItems: 1,
          maxItems: 3,
          fields: [
            { id: "k_name", type: "short_text", key: "name", label: "Vorname", required: true },
            { id: "k_alter", type: "number", key: "alter", label: "Alter", min: 3, max: 17 },
            { id: "k_kurs", type: "single_choice", key: "kurs", label: "Kurs", choices: [{ id: "robo", label: "Robotik" }, { id: "code", label: "Coding" }] },
          ],
        },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Danke" }],
});
const def = FormDefinition.parse(input());
const group = indexForm(def).fieldById.get("f_kinder")!;

describe("Wiederholbare Gruppe", () => {
  it("prüft Anzahl und jede Angabe je Eintrag mit Zuordnung", () => {
    expect(validateAnswer(group, [])[0]!.code).toBe("required");
    expect(validateAnswer(group, [{ k_name: "A" }, { k_name: "B" }, { k_name: "C" }, { k_name: "D" }])[0]!.code).toBe("too_many_items");
    const issues = validateAnswer(group, [{ k_name: "Mia", k_alter: 9 }, { k_alter: 30 }]);
    expect(issues.map((i) => [i.code, i.params?.item, i.params?.fieldId])).toEqual([
      ["required", 1, "k_name"],
      ["too_large", 1, "k_alter"],
    ]);
    expect(issues[0]!.message).toMatch(/^Kind 2 – Vorname: /);
  });

  it("bereinigt beim Absenden: unbekannte Unterfelder und leere Angaben entfallen", () => {
    const res = checkSubmission(def, { answers: { f_eltern: "Familie Muster", f_kinder: [{ k_name: "Mia", k_kurs: "robo", hack: "x" }, { k_name: "Ben", k_alter: 12, k_kurs: "" }] } });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.answers.f_kinder).toEqual([{ k_name: "Mia", k_kurs: "robo" }, { k_name: "Ben", k_alter: 12 }]);
  });

  it("formatiert lesbar", () => {
    expect(formatAnswer(group, [{ k_name: "Mia", k_kurs: "robo" }, { k_name: "Ben", k_alter: 12 }])).toBe("Kind 1: Vorname: Mia, Kurs: Robotik; Kind 2: Vorname: Ben, Alter: 12");
  });

  it("wertet Einträge und Unterfragen aus", () => {
    const s = summarize(def, [
      { createdAt: "2026-10-01T10:00:00Z", answers: { f_kinder: [{ k_name: "Mia", k_kurs: "robo" }, { k_name: "Ben", k_kurs: "code" }] } },
      { createdAt: "2026-10-01T11:00:00Z", answers: { f_kinder: [{ k_name: "Lea", k_kurs: "robo" }] } },
    ]);
    const g = s.fields.find((f) => f.fieldId === "f_kinder")!;
    expect(g.kind).toBe("group");
    if (g.kind !== "group") return;
    expect(g.items).toBe(3);
    expect(g.perAnswer.map((r) => [r.label, r.count])).toEqual([["1", 1], ["2", 1]]);
    const kurs = g.fields.find((f) => f.fieldId === "k_kurs")!;
    if (kurs.kind === "choice") expect(kurs.rows.map((r) => [r.label, r.count])).toEqual([["Robotik", 2], ["Coding", 1]]);
  });

  it("Linter: leere Gruppe, doppelte Keys, IDs auch in Unterfragen", () => {
    const d = input();
    const g = d.pages[0]!.blocks[1] as { fields: Array<Record<string, unknown>> };
    g.fields.push({ id: "f_eltern", type: "short_text", key: "name", label: "Doppelt" });
    const codes = lintForm(FormDefinition.parse(d)).map((i) => i.code);
    expect(codes).toContain("duplicate_id");
    expect(codes).toContain("duplicate_key");
    const empty = input();
    (empty.pages[0]!.blocks[1] as { fields: unknown[] }).fields = [];
    expect(lintForm(FormDefinition.parse(empty)).map((i) => i.code)).toContain("group_no_fields");
  });

  it("übersetzt Unterfragen und Eintragsbezeichnung", () => {
    const paths = translatableTexts(def).map((t) => t.path);
    expect(paths).toEqual(expect.arrayContaining(["block.f_kinder.itemLabel", "block.k_name.label", "choice.k_kurs.robo"]));
    const d = FormDefinition.parse({ ...input(), settings: { languages: ["en"] }, translations: { en: { "block.f_kinder.itemLabel": "Child", "block.k_name.label": "First name" } } });
    const en = localize(d, "en");
    const g = indexForm(en).fieldById.get("f_kinder")!;
    if (g.type === "group") {
      expect(g.itemLabel).toBe("Child");
      expect(g.fields[0]!.label).toBe("First name");
    }
  });
});

describe("Logik je Gruppeneintrag", () => {
  const withLogic = () => {
    const i = input();
    const g = i.pages[0]!.blocks[1] as { fields: Array<Record<string, unknown>> };
    g.fields.push(
      // Nur für Kinder unter 10: Wer holt ab? (Pflicht)
      { id: "k_abholung", type: "short_text", key: "abholung", label: "Abholung durch", required: true, visibleIf: { type: "comparison", left: { kind: "field", fieldId: "k_alter" }, operator: "lt", right: { kind: "value", value: 10 } } },
      // Nur wenn die Eltern „Muster“ heißen (Bezug auf eine Frage außerhalb der Gruppe)
      { id: "k_rabatt", type: "yes_no", key: "rabatt", label: "Geschwisterrabatt", visibleIf: { type: "comparison", left: { kind: "field", fieldId: "f_eltern" }, operator: "equals", right: { kind: "value", value: "Familie Muster" } } },
    );
    return FormDefinition.parse(i);
  };

  it("prüft Pflichtangaben nur, wo sie im Eintrag sichtbar sind, und verwirft ausgeblendete Angaben", () => {
    const d = withLogic();
    const bad = checkSubmission(d, { answers: { f_eltern: "Familie Muster", f_kinder: [{ k_name: "Mia", k_alter: 8 }, { k_name: "Ben", k_alter: 12 }] } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.f_kinder!.map((i) => [i.params?.item, i.params?.fieldId])).toEqual([[0, "k_abholung"]]);

    const ok = checkSubmission(d, {
      answers: { f_eltern: "Familie Beispiel", f_kinder: [{ k_name: "Mia", k_alter: 8, k_abholung: "Oma" }, { k_name: "Ben", k_alter: 12, k_abholung: "versteckt", k_rabatt: true }] },
    });
    expect(ok.ok).toBe(true);
    // Ben ist 12 → keine Abholung; Rabatt nur bei „Familie Muster“ → verworfen.
    if (ok.ok) expect(ok.data.answers.f_kinder).toEqual([{ k_name: "Mia", k_alter: 8, k_abholung: "Oma" }, { k_name: "Ben", k_alter: 12 }]);
  });

  it("Qualitätscheck: Bedingungen je Eintrag sind erlaubt, Verweise nach vorn nicht", () => {
    const d = withLogic();
    expect(lintForm(d).filter((x) => x.path.includes("fields")).map((x) => x.code)).toEqual([]);
    const i = input();
    const g = i.pages[0]!.blocks[1] as { fields: Array<Record<string, unknown>> };
    g.fields[0]!.visibleIf = { type: "comparison", left: { kind: "field", fieldId: "k_kurs" }, operator: "is_not_empty" };
    expect(lintForm(FormDefinition.parse(i)).find((x) => x.path.endsWith("fields[0].visibleIf.left"))?.code).toBe("unknown_field");
  });
});
