import { describe, expect, it } from "vitest";
import { parseInline, parseRichText, richTextPlain, richTextToHtml } from "../src";

describe("Formulartext (Markdown)", () => {
  it("fett, kursiv, durchgestrichen, verschachtelt", () => {
    expect(richTextToHtml("**fett** *kursiv* _auch_ ~~weg~~")).toBe("<p><strong>fett</strong> <em>kursiv</em> <em>auch</em> <s>weg</s></p>");
    expect(richTextToHtml("**_beides_** und *a **b** c*")).toBe("<p><strong><em>beides</em></strong> und <em>a <strong>b</strong> c</em></p>");
    expect(richTextToHtml("**[fetter Link](https://team.example.org)**")).toBe('<p><strong><a href="https://team.example.org">fetter Link</a></strong></p>');
  });

  it("keine Auszeichnung bei Leerzeichen, Unterstrichen in Wörtern und Escapes", () => {
    expect(richTextPlain("2 * 3 * 4")).toBe("2 * 3 * 4");
    expect(richTextPlain("snake_case_name")).toBe("snake_case_name");
    expect(richTextPlain("\\*kein\\* \\[Link\\](x)")).toBe("*kein* [Link](x)");
    expect(richTextPlain("**offen")).toBe("**offen");
  });

  it("Links nur http(s)/mailto, sicher escaped", () => {
    expect(richTextToHtml("[x](javascript:alert(1))")).toBe("<p>x)</p>");
    expect(richTextToHtml('<b>"</b> [a](https://x.de/?a=1&b=2)')).toBe('<p>&lt;b&gt;&quot;&lt;/b&gt; <a href="https://x.de/?a=1&amp;b=2">a</a></p>');
    expect(parseInline("[Mail](mailto:info@team.example.org)")).toEqual([{ t: "a", href: "mailto:info@team.example.org", c: [{ t: "text", v: "Mail" }] }]);
  });

  it("Absätze, Zeilenumbrüche und Listen", () => {
    expect(parseRichText("Eins\nzwei\n\nDrei").map((b) => b.t)).toEqual(["p", "p"]);
    expect(richTextToHtml("Mitbringen:\n- Laptop\n- **Ladekabel**\n\n1. Anmelden\n2. Bezahlen")).toBe(
      "<p>Mitbringen:</p><ul><li>Laptop</li><li><strong>Ladekabel</strong></li></ul><ol><li>Anmelden</li><li>Bezahlen</li></ol>",
    );
    expect(richTextToHtml("3. drei\n4. vier")).toBe('<ol start="3"><li>drei</li><li>vier</li></ol>');
    expect(richTextPlain("Text\n- a\n- [b](https://b.de)", "url")).toBe("Text\n\n• a\n• b (https://b.de)");
  });

  it("alte Inhalte bleiben gleich", () => {
    expect(richTextToHtml("Hallo **{{name}}**,\nschön dass du da bist.")).toBe("<p>Hallo <strong>{{name}}</strong>,<br>schön dass du da bist.</p>");
  });
});
