import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { richTextPlain } from "@fobu/engine";
import { editorJsonToMarkdown, escapeText, markdownToEditorHtml, type PMNode } from "../src/lib/richtext";
import { PlaceholderNode } from "../src/editor/PlaceholderNode";

const roundTrip = (md: string) => {
  const ed = new Editor({ extensions: [StarterKit.configure({ undoRedo: false, link: { autolink: false } }), PlaceholderNode], content: markdownToEditorHtml(md) });
  const out = editorJsonToMarkdown(ed.getJSON() as PMNode);
  ed.destroy();
  return out;
};

describe("Text-Editor ↔ Formular-Markdown", () => {
  it.each([
    "Einfacher Text",
    "Hallo **{{name}}**,\nschön, dass du da bist.",
    "**fett** und _kursiv_ und ~~weg~~",
    "**_beides_** zusammen",
    "Mehr unter [team.example.org](https://team.example.org) oder [Mail](mailto:info@team.example.org).",
    "[**fetter Link**](https://team.example.org/a_b)",
    "Erster Absatz\n\nZweiter Absatz",
    "Mitbringen:\n\n- Laptop\n- **Ladekabel**\n\n1. Anmelden\n2. Bezahlen",
    "3. drei\n4. vier",
    "Sternchen \\* bleiben \\[wörtlich\\] und snake_case auch",
    "2024\\. war ein gutes Jahr\n\\- kein Listenpunkt",
    "Hallo {{field:vorname}}, deine Nummer: **{{var:nummer}}**",
    "Danke, {{field:vorname|du}}! Quelle: {{hidden:quelle}}",
    "[Weiter zu {{field:ort}}](https://team.example.org/?ort={{field:ort}})",
  ])("%s", (md) => {
    expect(roundTrip(md)).toBe(md);
  });

  it("alte Schreibweise *kursiv* wird zu _kursiv_, Inhalt bleibt gleich", () => {
    const out = roundTrip("Das ist *wichtig*");
    expect(out).toBe("Das ist _wichtig_");
    expect(richTextPlain(out)).toBe("Das ist wichtig");
  });

  it("Leerzeichen am Rand einer Auszeichnung wandern nach außen", () => {
    const doc: PMNode = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Das " }, { type: "text", text: "ist fett ", marks: [{ type: "bold" }] }, { type: "text", text: "hier" }] }] };
    expect(editorJsonToMarkdown(doc)).toBe("Das **ist fett** hier");
  });

  it("Platzhalter und Wort-Unterstriche bleiben unescaped", () => {
    expect(escapeText("{{field_name}} a_b _c_ [x]")).toBe("{{field_name}} a_b \\_c\\_ \\[x\\]");
  });
});

describe("Platzhalter als Bausteine", () => {
  it("werden im Editor zu Bausteinen mit Ersatztext", () => {
    expect(markdownToEditorHtml("Hallo {{field:vorname|du}}!")).toContain('<span data-ph="field:vorname|du"></span>');
    const ed = new Editor({ extensions: [StarterKit, PlaceholderNode], content: markdownToEditorHtml("Hallo {{field:vorname}}") });
    const para = (ed.getJSON() as PMNode).content![0]!;
    expect(para.content!.map((n) => n.type)).toEqual(["text", "placeholder"]);
    expect(para.content![1]!.attrs).toMatchObject({ scope: "field", name: "vorname", fallback: null });
    ed.chain().focus("end").insertContent({ type: "placeholder", attrs: { scope: "var", name: "preis", fallback: "0" } }).run();
    expect(editorJsonToMarkdown(ed.getJSON() as PMNode)).toBe("Hallo {{field:vorname}}{{var:preis|0}}");
    ed.destroy();
  });
});
