import { describe, expect, it } from "vitest";
import { Automations, FormDefinition, type FormDefinitionInput } from "@fobu/schema";
import { blocksPublish, diffDefinitions, qualityCheck } from "../src";

const base = (): FormDefinitionInput => ({
  schemaVersion: 1,
  title: "Anmeldung",
  pages: [
    {
      id: "p1",
      blocks: [
        { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
        { id: "f_mail", type: "email", key: "mail", label: "E-Mail", required: true },
        { id: "f_kurs", type: "single_choice", key: "kurs", label: "Kurs", choices: [{ id: "a", label: "A", capacity: 10 }, { id: "b", label: "B" }] },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Danke" }],
});
const parse = (d: FormDefinitionInput) => FormDefinition.parse(d);

describe("diffDefinitions", () => {
  it("beschreibt Änderungen verständlich", () => {
    const next = base();
    next.title = "Anmeldung 2027";
    (next.pages[0]!.blocks[0] as { label: string }).label = "Vor- und Nachname";
    (next.pages[0]!.blocks[1] as { required: boolean }).required = false;
    const kurs = next.pages[0]!.blocks[2] as { choices: Array<{ id: string; label: string; capacity?: number }> };
    kurs.choices[0]!.capacity = 12;
    kurs.choices.push({ id: "c", label: "C" });
    next.pages[0]!.blocks.push({ id: "f_neu", type: "long_text", key: "neu", label: "Anmerkungen" });
    next.settings = { maxSubmissions: 50 };
    const texts = diffDefinitions(parse(base()), parse(next)).map((c) => c.text);
    expect(texts).toContain("Titel: „Anmeldung“ → „Anmeldung 2027“");
    expect(texts).toContain("Frage umbenannt: „Name“ → „Vor- und Nachname“");
    expect(texts).toContain("„E-Mail“ ist jetzt optional");
    expect(texts).toContain("„Kurs“: Option(en) „C“ hinzugefügt");
    expect(texts).toContain("„Kurs“: Plätze für „A“ 10 → 12");
    expect(texts).toContain("Neu: „Anmerkungen“");
    expect(texts).toContain("Antwortlimit: – → 50");
  });

  it("meldet nichts bei identischen Fassungen", () => {
    expect(diffDefinitions(parse(base()), parse(base()))).toEqual([]);
  });

  it("meldet Entferntes mit Hinweis auf erhaltene Antworten", () => {
    const next = base();
    next.pages[0]!.blocks.splice(2, 1);
    expect(diffDefinitions(parse(base()), parse(next))[0]).toMatchObject({ kind: "removed", ref: "f_kurs" });
  });
});

describe("qualityCheck", () => {
  it("findet Datenhaltung, Plätze ohne Warteliste und fehlende Bestätigung", () => {
    const codes = qualityCheck(parse(base()), Automations.parse({})).map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(["no_retention", "no_privacy_notice", "capacity_no_waitlist", "no_confirmation"]));
  });

  it("blockiert eine Bestätigung ohne E-Mail-Feld und meldet Kontrastprobleme", () => {
    const d = base();
    d.theme = { colors: { primary: "#4F46E5", background: "#FFFFFF", text: "#BBBBBB", muted: "#6B7280", surface: "#F9FAFB", danger: "#DC2626" } };
    const issues = qualityCheck(parse(d), Automations.parse({ confirmation: { enabled: true, emailFieldId: "weg" } }));
    expect(issues.find((i) => i.code === "confirmation_field")?.severity).toBe("error");
    expect(issues.some((i) => i.code === "contrast" && i.path === "theme")).toBe(true);
    expect(blocksPublish(issues)).toBe(true);
  });

  it("ist mit Löschfrist, Einwilligung und Bestätigung ruhig", () => {
    const d = base();
    d.settings = { retentionDays: 180 };
    d.pages[0]!.blocks.push({ id: "f_ok", type: "consent", key: "ok", label: "Datenschutz", consentText: "Ich stimme der Datenschutzerklärung zu", required: true });
    (d.pages[0]!.blocks[2] as { waitlist?: boolean }).waitlist = true;
    const issues = qualityCheck(parse(d), Automations.parse({ confirmation: { enabled: true, emailFieldId: "f_mail" } }));
    expect(issues).toEqual([]);
  });
});
