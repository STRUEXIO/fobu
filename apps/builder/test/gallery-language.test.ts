import { expect, it, afterEach } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { lintForm, translatableTexts } from "@fobu/engine";
import { TEMPLATES, TEMPLATE_CATEGORIES } from "@fobu/examples";
import { setEditorLanguage } from "../src/lib/editorLanguage";
import { builtins } from "../src/lib/templates";
import { gallery, englishTemplateText } from "@fobu/examples";

afterEach(() => setEditorLanguage("de"));

it("translates all bundled templates without changing IDs, placeholders, links or source data", () => {
  const snapshot = JSON.stringify(TEMPLATES);
  setEditorLanguage("en");
  const { templates, categories } = builtins();
  expect(categories).toHaveLength(TEMPLATE_CATEGORIES.length);
  for (const [, label] of TEMPLATE_CATEGORIES) expect(gallery[label]).toBeTruthy();
  expect(templates).toHaveLength(TEMPLATES.length);
  for (const [index, t] of templates.entries()) {
    const original = TEMPLATES[index]!;
    const def = FormDefinition.parse(t.input);
    expect(def.settings.language).toBe("en");
    expect(t.slug).toBe(original.slug);
    expect(lintForm(def).filter(issue => issue.severity === "error"), t.slug).toEqual([]);
    const strings = translatableTexts(FormDefinition.parse(original.input));
    const local = new Map(translatableTexts(def).map(x => [x.path, x.source]));
    for (const text of [original.title, original.description, original.useCase, ...original.highlights ?? [], ...strings.map(x => x.source)]) {
      if (text) expect(englishTemplateText(text), text).toBeTruthy();
    }
    const tokens = (s: string) => s.match(/\{\{.*?\}\}|https?:\/\/[^\s)]+/g) ?? [];
    for (const { path, source } of strings) {
      expect(local.get(path), path).toBeTruthy();
      expect(tokens(local.get(path)!)).toEqual(tokens(source));
    }
  }
  expect(JSON.stringify(TEMPLATES)).toBe(snapshot);
});

it("formats future appointment dates without changing the wall time", () => {
  expect(englishTemplateText("Mo., 01.01.2035, 09:00–09:30")).toMatch(/^Mon,? 01\/01\/2035, 09:00–09:30$/);
  expect(englishTemplateText("12")).toBe("12");
});
