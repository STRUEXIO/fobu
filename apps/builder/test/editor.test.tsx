import { beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FormDefinition, isField } from "@fobu/schema";
import { lintForm } from "@fobu/engine";
import { workshop } from "@fobu/examples";
import { slugifyKey, uniqueKey } from "../src/lib/ids";
import { CATALOG, searchCatalog } from "../src/lib/catalog";
import { ops, useEditor } from "../src/lib/store";
import { Canvas } from "../src/editor/Canvas";
import { parseList } from "../src/lib/listImport";

const fresh = () =>
  FormDefinition.parse({
    schemaVersion: 1,
    title: "Test",
    pages: [{ id: "p1", blocks: [] }],
    endings: [{ id: "e1", title: "Danke" }],
  });

beforeEach(() => {
  cleanup();
  useEditor.getState().load(fresh());
});

const def = () => useEditor.getState().def!;
const fields = () => def().pages.flatMap((p) => p.blocks.filter(isField));

describe("Keys", () => {
  it("leitet Keys aus Labels ab", () => {
    expect(slugifyKey("Wie heißt du?")).toBe("wie_heisst_du");
    expect(slugifyKey("Größe (cm)")).toBe("groesse_cm");
    expect(slugifyKey("123 Start")).toBe("f_123_start");
    expect(slugifyKey("???")).toBe("feld");
    expect(uniqueKey("name", new Set(["name", "name_2"]))).toBe("name_3");
  });
});

describe("Katalog", () => {
  it("erzeugt für jeden Typ ein schemagültiges Element", () => {
    for (const entry of CATALOG) {
      const block = entry.create();
      if (isField(block) && !block.label) (block as { label: string }).label = entry.label;
      const parsed = FormDefinition.safeParse({ ...fresh(), pages: [{ id: "p1", blocks: [block] }] });
      expect(parsed.success, `${entry.type}: ${parsed.success ? "" : JSON.stringify(parsed.error.issues[0])}`).toBe(true);
    }
  });

  it("findet Typen über Suchbegriffe", () => {
    expect(searchCatalog("dsgvo")[0]!.type).toBe("consent");
    expect(searchCatalog("sterne")[0]!.type).toBe("rating");
    expect(searchCatalog("xyz")).toHaveLength(0);
  });
});

describe("Store", () => {
  const add = (type: string, label = "") => {
    const block = CATALOG.find((c) => c.type === type)!.create();
    if (label && "label" in block) (block as { label: string }).label = label;
    useEditor.getState().change((d) => ops.insertBlock(d, block, 0, d.pages[0]!.blocks.length));
    return block.id;
  };

  it("vergibt eindeutige Keys und folgt dem Label, bis der Key bewusst geändert wird", () => {
    const a = add("short_text", "Name");
    add("short_text", "Name");
    expect(fields().map((f) => f.key)).toEqual(["name", "name_2"]);
    useEditor.getState().change((d) => ops.setLabel(d, a, "Vorname"));
    expect(fields()[0]!.key).toBe("vorname");
    useEditor.getState().change((d) => {
      (d.pages[0]!.blocks[0] as { key: string }).key = "eigener_key";
    });
    useEditor.getState().change((d) => ops.setLabel(d, a, "Rufname"));
    expect(fields()[0]!.key).toBe("eigener_key");
  });

  it("dupliziert mit neuen IDs und verschiebt Blöcke", () => {
    const a = add("single_choice", "Termin");
    add("email");
    let copy: string | null = null;
    useEditor.getState().change((d) => {
      copy = ops.duplicateBlock(d, a);
    });
    const blocks = def().pages[0]!.blocks;
    expect(blocks.map((b) => b.id)).toEqual([a, copy, blocks[2]!.id]);
    const [orig, dup] = blocks as Array<{ choices: Array<{ id: string }>; key: string }>;
    expect(dup!.choices[0]!.id).not.toBe(orig!.choices[0]!.id);
    expect(dup!.key).not.toBe(orig!.key);
    useEditor.getState().change((d) => ops.moveBlock(d, a, 0, 3));
    expect(def().pages[0]!.blocks.at(-1)!.id).toBe(a);
  });

  it("verliert beim Entfernen einer Seite keine Inhalte", () => {
    add("short_text", "A");
    useEditor.getState().change((d) => void ops.addPage(d, 0));
    const p2 = def().pages[1]!.id;
    const b = CATALOG[0]!.create();
    useEditor.getState().change((d) => ops.insertBlock(d, b, 1, 0));
    useEditor.getState().change((d) => ops.removePage(d, p2));
    expect(def().pages).toHaveLength(1);
    expect(def().pages[0]!.blocks).toHaveLength(2);
  });

  it("bündelt Tipp-Serien zu einem Undo-Schritt und kann wiederholen", () => {
    const a = add("short_text", "");
    for (const label of ["W", "Wi", "Wie", "Wie alt"]) useEditor.getState().change((d) => ops.setLabel(d, a, label), `label:${a}`);
    expect(fields()[0]!.label).toBe("Wie alt");
    useEditor.getState().undo();
    expect(fields()[0]!.label).toBe("");
    useEditor.getState().undo();
    expect(fields()).toHaveLength(0);
    useEditor.getState().redo();
    useEditor.getState().redo();
    expect(fields()[0]!.label).toBe("Wie alt");
  });

  it("hält eine Beispiel-Definition lint-sauber, wenn nur umsortiert wird", () => {
    useEditor.getState().load(FormDefinition.parse(workshop));
    const first = def().pages[1]!.blocks[0]!.id;
    useEditor.getState().change((d) => ops.moveBlock(d, first, 1, d.pages[1]!.blocks.length));
    expect(lintForm(def()).filter((i) => i.severity === "error")).toEqual([]);
  });
});

describe("Editor-Bedienung", () => {
  it("legt per Tippen + Enter eine Frage an und per / einen anderen Typ", async () => {
    const user = userEvent.setup();
    render(<Canvas />);
    const insert = screen.getByRole("combobox");
    await user.type(insert, "Wie heißt du?{Enter}");
    expect(fields()).toHaveLength(1);
    expect(fields()[0]).toMatchObject({ type: "short_text", label: "Wie heißt du?" });
    // Eindeutige Fragen bekommen gleich den passenden Typ – mit Hinweis
    await user.type(insert, "Wie alt bist du?{Enter}");
    expect(fields()[1]).toMatchObject({ type: "number", label: "Wie alt bist du?", key: "wie_alt_bist_du" });
    expect(screen.getByText(/Als „Zahl“ angelegt/)).toBeTruthy();

    await user.type(insert, "/ja nein");
    const listbox = screen.getByRole("listbox", { name: "Feldtypen" });
    expect(within(listbox).getByRole("option", { name: /Ja \/ Nein/ })).toBeTruthy();
    await user.keyboard("{Enter}");
    expect(fields()[2]!.type).toBe("yes_no");
    // Der neue Block holt sich den Fokus für die Frage
    expect(document.activeElement).toBe(screen.getAllByRole("textbox", { name: "Frage" })[2]);
  });

  it("bearbeitet Optionen inline mit Enter und Rücktaste", async () => {
    const user = userEvent.setup();
    render(<Canvas />);
    await user.type(screen.getByRole("combobox"), "/einfach{Enter}");
    const opt1 = screen.getByRole("textbox", { name: "Option 1" });
    await user.clear(opt1);
    await user.type(opt1, "Samstag{Enter}");
    expect((def().pages[0]!.blocks[0] as { choices: unknown[] }).choices).toHaveLength(3);
    // Fokus liegt auf der neuen Option; leer + Rücktaste entfernt sie wieder
    await user.keyboard("{Backspace}");
    const choices = (def().pages[0]!.blocks[0] as { choices: Array<{ label: string }> }).choices;
    expect(choices.map((c) => c.label)).toEqual(["Samstag", "Option 2"]);
  });

  it("Listen: Alle löschen, mehrzeilig einfügen, Liste per Dialog ersetzen", async () => {
    const user = userEvent.setup();
    render(<Canvas />);
    await user.type(screen.getByRole("combobox"), "/einfach{Enter}");
    const labels = () => (def().pages[0]!.blocks[0] as { choices: Array<{ id: string; label: string }> }).choices.map((c) => c.label);
    await user.click(screen.getByRole("button", { name: "Alle löschen" }));
    expect(labels()).toEqual([""]);
    // Mehrere Zeilen in die leere Option einfügen → je Zeile eine Option
    await user.click(screen.getByRole("textbox", { name: "Option 1" }));
    await user.paste("Die Vorträge\nDie Workshops\n\n- Der Austausch\nDie Workshops");
    expect(labels()).toEqual(["Die Vorträge", "Die Workshops", "Der Austausch"]);
    // Einzelne Zeile bleibt normales Einfügen
    await user.click(screen.getByRole("textbox", { name: "Option 3" }));
    await user.paste(" & Essen");
    expect(labels()[2]).toBe("Der Austausch & Essen");

    // Mehrzeilig in eine Vorgabe („Option 4“) einfügen ersetzt sie
    await user.click(screen.getByRole("button", { name: "Option hinzufügen" }));
    expect(labels()[3]).toBe("");
    // Dialog: ersetzen, gleich benannte behalten ihre ID
    const keepId = (def().pages[0]!.blocks[0] as { choices: Array<{ id: string; label: string }> }).choices[0]!.id;
    await user.click(screen.getByRole("button", { name: "Liste einfügen" }));
    const dialog = await screen.findByRole("dialog", { name: "Optionen einfügen" });
    await user.type(within(dialog).getByRole("textbox"), "1. Das Essen{Enter}2. Die Vorträge");
    await user.click(within(dialog).getByLabelText("Vorhandene ersetzen"));
    expect(within(dialog).getByRole("status").textContent).toContain("2 Einträge");
    await user.click(within(dialog).getByRole("button", { name: "2 übernehmen" }));
    expect(labels()).toEqual(["Das Essen", "Die Vorträge"]);
    expect((def().pages[0]!.blocks[0] as { choices: Array<{ id: string }> }).choices[1]!.id).toBe(keepId);
  });

  it("zeigt Seiten, wenn eine zweite Seite angelegt wird", async () => {
    const user = userEvent.setup();
    render(<Canvas />);
    await user.click(screen.getByRole("button", { name: "Neue Seite" }));
    expect(screen.getByRole("textbox", { name: "Titel von Seite 2" })).toBeTruthy();
    act(() => useEditor.getState().undo());
    expect(screen.queryByRole("textbox", { name: "Titel von Seite 2" })).toBeNull();
  });
});

describe("Übersetzungen", () => {
  it("fügt eine Sprache hinzu und speichert Übersetzungen pro Textpfad", async () => {
    const { TranslationsPanel } = await import("../src/editor/TranslationsPanel");
    useEditor.getState().load(FormDefinition.parse(workshop));
    const user = userEvent.setup();
    render(<TranslationsPanel slug="workshop" />);
    await user.selectOptions(screen.getByRole("combobox", { name: "Sprache hinzufügen" }), "en");
    expect(def().settings.languages).toEqual(["en"]);
    await user.type(screen.getByRole("textbox", { name: "Englisch: Vorname" }), "First name");
    expect(def().translations.en!["block.f_vorname.label"]).toBe("First name");
    await user.click(screen.getByRole("checkbox", { name: "Nur fehlende zeigen" }));
    expect(screen.queryByRole("textbox", { name: "Englisch: Vorname" })).toBeNull();
  });
});

describe("Listen einfügen", () => {
  it("zerlegt Text aus Word, Excel und Aufzählungen", () => {
    expect(parseList("Rot\r\nGrün\n\nBlau\nrot")).toEqual(["Rot", "Grün", "Blau"]);
    expect(parseList("• Rot\n– Grün\n* Blau")).toEqual(["Rot", "Grün", "Blau"]);
    expect(parseList("1. Rot\n2) Grün\n3. Blau")).toEqual(["Rot", "Grün", "Blau"]);
    // Nummer gehört zum Text, wenn nicht alle Zeilen nummeriert sind
    expect(parseList("3D-Druck\n1. Hilfe-Kurs")).toEqual(["3D-Druck", "1. Hilfe-Kurs"]);
    // Waagrecht aus Excel kopiert (Tabulatoren) und mehrere Spalten (erste Zelle)
    expect(parseList("Mo\tDi\tMi")).toEqual(["Mo", "Di", "Mi"]);
    expect(parseList("Ada\t12\nBen\t9")).toEqual(["Ada", "Ben"]);
  });
});
