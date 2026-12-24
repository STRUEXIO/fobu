import { describe, expect, it } from "vitest";
import { FormDefinition, type FormDefinitionInput } from "@fobu/schema";
import { hasLintErrors, lintForm, seededShuffle } from "../src";
import { quiz, registration, registrationInput } from "./fixtures";

const codesOf = (input: FormDefinitionInput) => lintForm(FormDefinition.parse(input)).map((i) => i.code);
const clone = (): FormDefinitionInput => structuredClone(registrationInput);

describe("lintForm", () => {
  it("akzeptiert die Beispielformulare", () => {
    expect(lintForm(registration)).toEqual([]);
    expect(lintForm(quiz)).toEqual([]);
  });

  it("blockiert in Gruppen angenommene, aber nicht ausgewertete Einstellungen (N12)", () => {
    const def = clone();
    def.pages[0]!.blocks.push({
      id: "f_begl",
      type: "group",
      key: "begleitung",
      label: "Begleitung",
      fields: [
        { id: "g_mail", type: "email", key: "mail", label: "E-Mail", verify: true },
        { id: "g_slot", type: "single_choice", key: "slot", label: "Termin", allowOther: true, choices: [{ id: "a", label: "A", capacity: 3 }] },
      ],
    } as never);
    const issues = lintForm(FormDefinition.parse(def)).filter((i) => i.code === "group_unsupported");
    expect(issues.map((i) => i.severity)).toEqual(["error", "error", "error"]);
    expect(issues.map((i) => i.message).join(" ")).toMatch(/E-Mail-Bestätigung.*Plätze.*Sonstiges/s);
    expect(hasLintErrors(issues)).toBe(true);
  });

  it("findet doppelte Keys und IDs", () => {
    const def = clone();
    def.pages[0]!.blocks.push({ id: "f_vorname", type: "short_text", key: "vorname", label: "Doppelt" });
    const codes = codesOf(def);
    expect(codes).toContain("duplicate_id");
    expect(codes).toContain("duplicate_key");
  });

  it("findet Vorwärtsreferenzen und unbekannte Ziele", () => {
    const def = clone();
    def.pages[0]!.blocks[0]!.visibleIf = { type: "comparison", left: { kind: "field", fieldId: "f_essen" }, operator: "is_not_empty" };
    def.pages[0]!.rules!.push({ id: "r_x", actions: [{ type: "jump", to: { kind: "page", pageId: "p_person" } }] });
    def.pages[0]!.rules!.push({ id: "r_y", actions: [{ type: "set_variable", variable: "fehlt", expression: "answers.essen + vars.preis" }] });
    const codes = codesOf(def);
    expect(codes).toContain("forward_reference");
    expect(codes).toContain("backward_jump");
    expect(codes).toContain("unknown_variable");
  });

  it("findet Syntaxfehler, unbekannte Funktionen und Platzhalter", () => {
    const def = clone();
    def.pages[0]!.rules![0]!.actions[0] = { type: "set_variable", variable: "preis", expression: "25 +" };
    def.pages[0]!.rules!.push({ id: "r_f", actions: [{ type: "set_variable", variable: "preis", expression: "hack(1)" }] });
    def.endings[0]!.title = "Hallo {{field:gibtsnicht}} {{hidden:nope}}";
    const codes = codesOf(def);
    expect(codes).toContain("expression_syntax");
    expect(codes).toContain("unknown_function");
    expect(codes).toContain("unknown_field");
    expect(codes).toContain("unknown_hidden");
  });

  it("findet unerreichbare Seiten und ungültige Optionswerte", () => {
    const def = clone();
    def.pages[0]!.rules!.push({ id: "r_end", actions: [{ type: "jump", to: { kind: "ending", endingId: "e_danke" } }] });
    def.pages[1]!.blocks[0]!.visibleIf = { type: "comparison", left: { kind: "field", fieldId: "f_termin" }, operator: "equals", right: { kind: "value", value: "montag" } };
    const issues = lintForm(FormDefinition.parse(def));
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(["unreachable_page", "unknown_choice"]));
    expect(hasLintErrors(issues)).toBe(false);
  });

  it("warnt vor Recall auf noch nicht beantwortete Felder", () => {
    const def = clone();
    (def.pages[0]!.blocks[0] as { label: string }).label = "Hallo {{field:email}}";
    expect(codesOf(def)).toContain("forward_recall");
  });
});

describe("seededShuffle", () => {
  it("ist deterministisch und verliert nichts", () => {
    const items = ["a", "b", "c", "d", "e", "f"];
    expect(seededShuffle(items, "sitzung-1")).toEqual(seededShuffle(items, "sitzung-1"));
    expect([...seededShuffle(items, "x")].sort()).toEqual(items);
  });
});

describe("Vollständigkeit", () => {
  it("erlaubt unfertige Entwürfe im Schema, blockiert sie aber beim Lint", () => {
    const def = FormDefinition.parse({
      schemaVersion: 1,
      title: "",
      pages: [{ id: "p", blocks: [{ id: "f", type: "single_choice", key: "f", label: "", choices: [{ id: "a", label: "" }] }, { id: "t", type: "paragraph", text: " " }] }],
      endings: [{ id: "e", title: "" }],
    });
    const codes = lintForm(def).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["empty_title", "empty_label", "empty_choice", "empty_text"]));
    expect(hasLintErrors(lintForm(def))).toBe(true);
  });
});
