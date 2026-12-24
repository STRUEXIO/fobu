import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workshop } from "@fobu/examples";
import { specToDefinition } from "../src/ai/generate";
import { extractLoadData, fetchGoogleForm, googleToSpec } from "../src/import/google";
import { parseQuestionText } from "../src/import/text";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

describe("Import aus Text", () => {
  it("versteht Titel, Pflicht, Typen, Optionen, Seiten und Absätze", () => {
    const { spec, warnings } = parseQuestionText(`# Anmeldung Sommerfest

> Wir freuen uns auf euch!

1. Vorname *
2. E-Mail *
Telefon für Rückfragen
Wie viele Personen? (Zahl) *

## Essen
Was möchtest du essen? *
- Vegetarisch
- Mit Fleisch
- Sonstiges

Was bringst du mit?
[] Salat
[] Kuchen

Darf das Fest fotografiert werden? (ja/nein)
---
Anmerkungen
Lieblingsfarbe?
- 
Leere Auswahl
`);
    expect(spec.title).toBe("Anmeldung Sommerfest");
    expect(spec.pages).toHaveLength(3);
    expect(spec.pages[1]!.title).toBe("Essen");
    const f = spec.pages.flatMap((p) => p.fields);
    expect(f.map((x) => [x.type, x.label, !!x.required])).toEqual([
      ["paragraph", "Wir freuen uns auf euch!", false],
      ["short_text", "Vorname", true],
      ["email", "E-Mail", true],
      ["phone", "Telefon für Rückfragen", false],
      ["number", "Wie viele Personen?", true],
      ["single_choice", "Was möchtest du essen?", true],
      ["multiple_choice", "Was bringst du mit?", false],
      ["yes_no", "Darf das Fest fotografiert werden?", false],
      ["long_text", "Anmerkungen", false],
      ["short_text", "Lieblingsfarbe?", false],
      ["short_text", "Leere Auswahl", false],
    ]);
    const essen = f.find((x) => x.label === "Was möchtest du essen?")!;
    expect(essen.choices!.map((c) => c.label)).toEqual(["Vegetarisch", "Mit Fleisch"]);
    expect(essen.allowOther).toBe(true);
    expect(warnings).toEqual([]);
    // Ergibt eine gültige Definition
    const def = specToDefinition(spec);
    expect(def.pages).toHaveLength(3);
  });
});

/* Nachbau der öffentlichen Google-Struktur */
const gData = [
  null,
  [
    "Bitte bis Freitag ausfüllen.",
    [
      [1, "Name", null, 0, [[11, null, 1]]],
      [2, "Kommentar", "Alles, was dir einfällt", 1, [[12, null, 0]]],
      [3, "Kurs", null, 2, [[13, [["Robotik"], ["Elektronik"], ["", null, null, null, 1]], 1]]],
      [4, "Interessen", null, 4, [[14, [["3D-Druck"], ["Löten"]], 0]]],
      [5, "Zufriedenheit", null, 5, [[15, [["1"], ["2"], ["3"], ["4"], ["5"]], 1, ["gar nicht", "sehr"]]]],
      [6, "Seite 2", "Zum Schluss", 8],
      [7, "Bewertung der Räume", null, 7, [[16, [["schlecht"], ["ok"], ["gut"]], 0, ["Licht"]], [17, [["schlecht"], ["ok"], ["gut"]], 0, ["Lautstärke"]]]],
      [8, "Wann geboren?", null, 9, [[18, null, 0]]],
      [9, "Logo", null, 11],
      [10, "Info", "Danke fürs Mitmachen!", 6],
    ],
    null, null, null, null, null, null,
    "Feedback Herbstkurs",
  ],
  "/forms",
  "Feedback Herbstkurs",
];

describe("Import aus Google Forms", () => {
  it("liest die öffentlichen Formulardaten aus der Seite", () => {
    const html = `<html><script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(gData)};</script></html>`;
    const { spec, warnings } = googleToSpec(extractLoadData(html));
    expect(spec.title).toBe("Feedback Herbstkurs");
    expect(spec.description).toBe("Bitte bis Freitag ausfüllen.");
    expect(spec.pages.map((p) => p.title)).toEqual([undefined, "Seite 2"]);
    const f = spec.pages.flatMap((p) => p.fields);
    expect(f.map((x) => x.type)).toEqual(["short_text", "long_text", "single_choice", "multiple_choice", "scale", "paragraph", "matrix", "date", "heading", "paragraph"]);
    expect(f[2]).toMatchObject({ required: true, allowOther: true, choices: [{ label: "Robotik" }, { label: "Elektronik" }] });
    expect(f[4]).toMatchObject({ min: 1, max: 5, minLabel: "gar nicht", maxLabel: "sehr" });
    expect(f[6]).toMatchObject({ choices: [{ label: "Licht" }, { label: "Lautstärke" }], columns: ["schlecht", "ok", "gut"] });
    expect(warnings.join(" ")).toContain("Logo");
    expect(specToDefinition(spec).pages).toHaveLength(2);
  });

  it("meldet nicht öffentliche Formulare verständlich", () => {
    expect(() => extractLoadData("<html>Anmelden</html>")).toThrow(/öffentlich/);
  });

  it("ruft nur Google-Adressen ab und folgt Kurzlinks nur innerhalb von Google", async () => {
    await expect(fetchGoogleForm("https://evil.example/forms/x")).rejects.toThrow(/Google-Formular/);
    await expect(fetchGoogleForm("https://docs.google.com/document/d/1")).rejects.toThrow(/kein Google-Formular/);
    const f = vi.fn(async (u: string) =>
      u.startsWith("https://forms.gle/") ? new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } }) : new Response("ok"),
    );
    await expect(fetchGoogleForm("https://forms.gle/abc", f as unknown as typeof fetch)).rejects.toThrow(/Google-Formular/);
    const g = vi.fn(async (u: string) =>
      u.startsWith("https://forms.gle/") ? new Response(null, { status: 302, headers: { location: "https://docs.google.com/forms/d/e/x/viewform" } }) : new Response("<html>daten</html>"),
    );
    expect(await fetchGoogleForm("https://forms.gle/abc", g as unknown as typeof fetch)).toContain("daten");
  });
});

describe("Import-Route", () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    t = await setup();
  });
  afterEach(() => t.close());

  it("liefert Vorschauen für Text und Fobu-Dateien und lehnt Kaputtes ab", async () => {
    await t.login();
    const txt = await body(await t.req("/v1/import", { method: "POST", json: { source: "text", text: "# Test\nName *\nE-Mail" } }));
    expect(txt.definition.title).toBe("Test");
    expect(Array.isArray(txt.issues)).toBe(true);
    const js = await body(await t.req("/v1/import", { method: "POST", json: { source: "json", definition: workshop } }));
    expect(js.definition.title).toBe(workshop.title);
    expect((await t.req("/v1/import", { method: "POST", json: { source: "json", definition: { title: 3 } } })).status).toBe(422);
    expect((await t.req("/v1/import", { method: "POST", json: { source: "ftp" } })).status).toBe(400);
  });
});
