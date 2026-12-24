import { describe, expect, it } from "vitest";
import { FormDefinition, type FormDefinitionInput } from "@fobu/schema";
import { columnField, formatAnswer, lintForm, versionedColumns } from "../src";

const def = (blocks: FormDefinitionInput["pages"][number]["blocks"]) =>
  FormDefinition.parse({ schemaVersion: 1, title: "T", pages: [{ id: "p1", blocks }], endings: [{ id: "e1", title: "Danke" }] } satisfies FormDefinitionInput);

describe("versionedColumns", () => {
  const v1 = def([
    { id: "f_name", type: "short_text", key: "name", label: "Name" },
    { id: "f_farbe", type: "single_choice", key: "farbe", label: "Farbe", choices: [{ id: "c_rot", label: "Rot" }, { id: "c_blau", label: "Blau" }] },
  ]);
  const v2 = def([
    { id: "f_name", type: "short_text", key: "name", label: "Vor- und Nachname" },
    { id: "f_mail", type: "email", key: "mail", label: "E-Mail" },
  ]);
  const cols = versionedColumns([
    { id: "v1", version: 1, definition: v1 },
    { id: "v2", version: 2, definition: v2 },
  ]);

  it("behält entfernte und umbenannte Fragen und folgt der aktuellen Reihenfolge", () => {
    expect(cols.map((c) => [c.id, c.label, c.current])).toEqual([
      ["f_name", "Vor- und Nachname", true],
      ["f_mail", "E-Mail", true],
      ["f_farbe", "Farbe", false],
    ]);
    expect(cols[0]!.previousLabels).toEqual(["Name"]);
  });

  it("formatiert alte Antworten mit ihrer eigenen Fassung", () => {
    const farbe = cols.find((c) => c.id === "f_farbe")!;
    expect(formatAnswer(columnField(farbe, "v1"), "c_blau", undefined)).toBe("Blau");
  });

  it("nimmt den Entwurf als aktuellen Stand, wenn übergeben", () => {
    const draft = def([{ id: "f_neu", type: "short_text", key: "neu", label: "Neu" }]);
    const c = versionedColumns([{ id: "v1", version: 1, definition: v1 }], draft);
    expect(c.filter((x) => x.current).map((x) => x.id)).toEqual(["f_neu"]);
  });
});

describe("nicht unterstützte Optionen", () => {
  it("blockieren das Veröffentlichen statt still ignoriert zu werden", () => {
    const d = def([{ id: "f_mail", type: "email", key: "mail", label: "E-Mail", verify: true }]);
    d.settings.limitOnePer = "login";
    const issues = lintForm(d).filter((i) => i.code === "unsupported_setting");
    // E-Mail-Bestätigung per Code wird inzwischen unterstützt – nur „je Anmeldung“ bleibt gesperrt.
    expect(issues).toHaveLength(1);
    expect(issues[0]!.path).toBe("settings.limitOnePer");
    expect(issues.every((i) => i.severity === "error")).toBe(true);
  });
});
