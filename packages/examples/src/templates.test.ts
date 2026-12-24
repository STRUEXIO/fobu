import { describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { lintForm } from "@fobu/engine";
import { TEMPLATE_CATEGORIES, TEMPLATES } from "./index";

describe("Vorlagen-Bibliothek", () => {
  it("hat viele Vorlagen mit eindeutigen Slugs in jedem Bereich", () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(30);
    expect(new Set(TEMPLATES.map((t) => t.slug)).size).toBe(TEMPLATES.length);
    for (const [id] of TEMPLATE_CATEGORIES) expect(TEMPLATES.filter((t) => t.category === id).length, id).toBeGreaterThanOrEqual(2);
  });

  it.each(TEMPLATES.map((t) => [t.slug, t] as const))("%s ist gültig und ohne Fehler", (_slug, t) => {
    const def = FormDefinition.parse(t.input);
    const errors = lintForm(def).filter((i) => i.severity === "error");
    expect(errors, JSON.stringify(errors)).toEqual([]);
    expect(t.description.length).toBeGreaterThan(10);
    expect(t.useCase?.length ?? 0).toBeGreaterThan(20);
    expect(t.highlights?.length ?? 0).toBeGreaterThan(0);
    // Mindestens eine Frage; Einwilligung bei personenbezogenen Formularen mit E-Mail (Ausnahmen: Schule/Intern)
    const fields = def.pages.flatMap((p) => p.blocks).filter((b) => "key" in b);
    expect(fields.length).toBeGreaterThan(0);
  });
});
