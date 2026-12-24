import { afterEach, describe, expect, it } from "vitest";
import { FormDefinition, isField } from "@fobu/schema";
import { workshop } from "@fobu/examples";
import type { AiClient, ToolCall } from "../src/ai/client";
import { applyOperations } from "../src/ai/edit";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
const base = () => FormDefinition.parse(workshop);
const fields = (d: FormDefinition) => d.pages.flatMap((p) => p.blocks.filter(isField));

describe("KI-Operationen anwenden", () => {
  it("fügt ein, ändert, entfernt und behält IDs, Keys und Kontingente", () => {
    const def = base();
    const before = fields(def).find((f) => f.id === "f_termin") as { choices: Array<{ id: string; label: string }> };
    const { definition, applied, skipped } = applyOperations(def, [
      { op: "add_fields", after_field_id: "f_telefon", fields: [{ type: "short_text", label: "Name des Notfallkontakts", required: true }, { type: "short_text", label: "Vorname", required: true }] },
      { op: "update_field", field_id: "f_termin", label: "Welcher Termin?", choices: [before.choices[0]!.label, "Montag, 16. November"] },
      { op: "remove_field", field_id: "f_foto" },
      { op: "remove_field", field_id: "gibt_es_nicht" },
      { op: "set_title", title: "Anmeldung Robotik" },
    ]);
    const f = fields(definition);
    const idx = f.findIndex((x) => x.id === "f_telefon");
    expect(f[idx + 1]!.label).toBe("Name des Notfallkontakts");
    // Doppelter Key bekommt ein Suffix statt bestehende Antworten zu überschreiben
    expect(f[idx + 2]!.key).toBe("vorname_2");
    const termin = f.find((x) => x.id === "f_termin") as { label: string; choices: Array<{ id: string; label: string }> };
    expect(termin.label).toBe("Welcher Termin?");
    expect(termin.choices[0]!.id).toBe(before.choices[0]!.id);
    expect(termin.choices).toHaveLength(2);
    expect(f.some((x) => x.id === "f_foto")).toBe(false);
    expect(definition.title).toBe("Anmeldung Robotik");
    expect(applied).toHaveLength(4);
    expect(skipped).toEqual(["Feld gibt_es_nicht nicht gefunden"]);
  });

  it("übersetzt nur gültige Pfade und aktiviert die Sprache", () => {
    const { definition } = applyOperations(base(), [{ op: "translate", language: "EN", texts: [{ path: "title", text: "Robotics workshop" }, { path: "erfunden.pfad", text: "x" }] }]);
    expect(definition.settings.languages).toEqual(["en"]);
    expect(definition.translations.en).toEqual({ title: "Robotics workshop" });
  });
});

describe("Route /ai/edit", () => {
  let t: Awaited<ReturnType<typeof setup>>;
  afterEach(() => t.close());
  it("schickt Übersicht und – nur bei Übersetzungswunsch – die Texte an die KI", async () => {
    const calls: ToolCall[] = [];
    const fake: AiClient = {
      enabled: true,
      async tool<T>(c: ToolCall) {
        calls.push(c);
        return { summary: "Notfallkontakt ergänzt.", operations: [{ op: "add_fields", page_id: "p_person", fields: [{ type: "phone", label: "Notfallnummer" }] }] } as T;
      },
    };
    t = await setup({}, { ai: fake });
    await t.login();
    const r = await body(await t.req("/v1/ai/edit", { method: "POST", json: { definition: workshop, instruction: "Füge einen Notfallkontakt hinzu" } }));
    expect(r.summary).toBe("Notfallkontakt ergänzt.");
    expect(fields(r.definition).some((f) => f.label === "Notfallnummer")).toBe(true);
    expect(calls[0]!.user).toContain('"field_id":"f_vorname"');
    expect(calls[0]!.user).not.toContain("Übersetzbare Texte");
    await t.req("/v1/ai/edit", { method: "POST", json: { definition: workshop, instruction: "Übersetze alles ins Englische" } });
    expect(calls[1]!.user).toContain("Übersetzbare Texte");
  });
});
