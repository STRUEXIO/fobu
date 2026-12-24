import { describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { lintForm, localize, pickLanguage, translatableTexts, translationProgress } from "@fobu/engine";
import { workshop } from "../src";

describe("Mehrsprachigkeit", () => {
  const base = FormDefinition.parse(workshop);
  const def = FormDefinition.parse({
    ...workshop,
    settings: { ...workshop.settings, languages: ["en"] },
    translations: { en: { title: "Robotics workshop", "block.f_vorname.label": "First name", "choice.f_termin.c_sa": "Saturday", "ending.e_danke.title": "Thanks!" } },
  });

  it("sammelt alle sichtbaren Texte mit stabilen Pfaden", () => {
    const paths = translatableTexts(base).map((t) => t.path);
    expect(paths).toContain("block.f_vorname.label");
    expect(paths).toContain("choice.f_termin.c_so");
    expect(paths).toContain("block.f_datenschutz.consentText");
    expect(paths).toContain("ending.e_danke.body");
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("übersetzt mit Rückfall auf die Basissprache und lässt Struktur unverändert", () => {
    const en = localize(def, "en");
    expect(en.title).toBe("Robotics workshop");
    const vorname = en.pages[0]!.blocks[0] as { label: string; key: string; id: string };
    expect(vorname).toMatchObject({ label: "First name", key: "vorname", id: "f_vorname" });
    const termin = en.pages[1]!.blocks[0] as { choices: Array<{ id: string; label: string }> };
    expect(termin.choices.map((c) => c.label)).toEqual(["Saturday", "Sonntag, 15. November, 10–16 Uhr"]);
    expect(en.settings.language).toBe("en");
    expect(def.title).toBe("Anmeldung Robotik-Workshop");
    expect(localize(def, "de")).toBe(def);
  });

  it("wählt die Sprache aus URL, Browser oder Basis", () => {
    expect(pickLanguage(def, "en", [])).toBe("en");
    expect(pickLanguage(def, null, ["en-GB", "de"])).toBe("en");
    expect(pickLanguage(def, "fr", ["fr-FR"])).toBe("de");
  });

  it("meldet fehlende Übersetzungen als Hinweis", () => {
    const p = translationProgress(def, "en");
    expect(p.done).toBe(4);
    expect(p.total).toBeGreaterThan(20);
    const issue = lintForm(def).find((i) => i.code === "missing_translation")!;
    expect(issue.severity).toBe("warning");
  });
});
