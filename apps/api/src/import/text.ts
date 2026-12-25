import { uiText } from "../uiLanguage";
import type { FormSpec, SpecField } from "../ai/generate";

/*
 * Fragen als Text einfügen (z. B. aus Word, E-Mail, Notizen):
 *
 *   # Anmeldung Sommerfest            ← Titel
 *   Vorname *                          ← Frage, * = Pflicht
 *   E-Mail (email) *                   ← Typ in Klammern (optional, sonst erraten)
 *   Welcher Termin?
 *   - Samstag                          ← Optionen: „-“ Einfachauswahl, „[]“ Mehrfachauswahl
 *   - Sonntag
 *   ---                                ← neue Seite (oder „## Seitentitel“)
 *   > Hinweistext                      ← Absatz
 */

const TYPE_HINTS: Array<[RegExp, SpecField["type"]]> = [
  [/^(e-?mail|email)$/, "email"],
  [/^(telefon|tel|phone|handy)$/, "phone"],
  [/^(zahl|nummer|number|anzahl)$/, "number"],
  [/^(datum|date)$/, "date"],
  [/^(uhrzeit|zeit|time)$/, "time"],
  [/^(text|kurz|kurztext)$/, "short_text"],
  [/^(lang|langtext|absatz|long|freitext)$/, "long_text"],
  [/^(ja\/nein|ja-nein|janein|yes\/no)$/, "yes_no"],
  [/^(bewertung|sterne|rating)$/, "rating"],
  [/^nps$/, "nps"],
  [/^(skala|scale)$/, "scale"],
  [/^(datei|upload|dateien|file)$/, "file_upload"],
  [/^(unterschrift|signatur|signature)$/, "signature"],
  [/^(einwilligung|zustimmung|consent)$/, "consent"],
  [/^(dropdown|auswahlliste)$/, "dropdown"],
  [/^(url|link|webseite)$/, "url"],
];

/** Typ aus dem Fragetext erraten, wenn nichts angegeben ist. */
function guessType(label: string): SpecField["type"] {
  const l = label.toLowerCase();
  if (/e-?mail/.test(l)) return "email";
  if (/telefon|handy|mobilnummer|phone|mobile/.test(l)) return "phone";
  if (/geburtsdatum|birthday|\bdate\b|\bdatum\b/.test(l)) return "date";
  if (/comments?|message|describe|anmerkung|kommentar|nachricht|bemerkung|was möchtest du uns|sonst noch|beschreib/.test(l)) return "long_text";
  if (/likely.*recommend|weiterempfehl/.test(l)) return "nps";
  return "short_text";
}

export interface ImportResult {
  spec: FormSpec;
  warnings: string[];
}

export function parseQuestionText(text: string): ImportResult {
  const warnings: string[] = [];
  const spec: FormSpec = { title: "", pages: [{ fields: [] }], ending: { title: uiText("Danke!") } };
  let page = spec.pages[0]!;
  let current: SpecField | null = null;

  const newPage = (title?: string) => {
    current = null;
    if (page.fields.length === 0 && !page.title) {
      if (title) page.title = title;
      return;
    }
    page = { ...(title ? { title } : {}), fields: [] };
    spec.pages.push(page);
  };

  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) {
      current = null;
      continue;
    }
    if (/^#\s+/.test(line) && !spec.title) {
      spec.title = line.replace(/^#\s+/, "").trim();
      continue;
    }
    if (/^##+\s+/.test(line)) {
      newPage(line.replace(/^##+\s+/, "").trim());
      continue;
    }
    if (/^(-{3,}|_{3,}|\*{3,})$/.test(line)) {
      newPage();
      continue;
    }
    if (/^>\s?/.test(line)) {
      page.fields.push({ type: "paragraph", label: line.replace(/^>\s?/, "") });
      current = null;
      continue;
    }
    // Leere Aufzählungszeichen ignorieren
    if (/^(-|\*|•|○|\(\s?\)|\[\s?\]|☐|□)$/.test(line)) continue;
    // Optionen unter einer Frage
    const opt = /^(?:(-|\*|•|○|\(\s?\))|(\[\s?\]|☐|□))\s+(.+)$/.exec(line);
    if (opt && current) {
      const multi = !!opt[2];
      const label = opt[3]!.trim();
      const cur: SpecField = current;
      if (!["single_choice", "multiple_choice", "dropdown", "ranking"].includes(cur.type)) cur.type = multi ? "multiple_choice" : "single_choice";
      else if (multi && cur.type === "single_choice") cur.type = "multiple_choice";
      if (/^(sonstige[s]?|andere[s]?|other)\b/i.test(label)) cur.allowOther = true;
      else (cur.choices ??= []).push({ label });
      continue;
    }
    if (opt && !current) {
      warnings.push(uiText("Option ohne Frage übersprungen: „{0}“", opt[3]));
      continue;
    }
    // Neue Frage
    let label = line.replace(/^\d+[.)]\s+/, "");
    let required = false;
    if (/\*\s*$/.test(label)) {
      required = true;
      label = label.replace(/\s*\*\s*$/, "");
    }
    let type: SpecField["type"] | null = null;
    const hint = /\(([^()]+)\)\s*$/.exec(label);
    if (hint) {
      const h = hint[1]!.trim().toLowerCase();
      const found = TYPE_HINTS.find(([re]) => re.test(h));
      if (found) {
        type = found[1];
        label = label.slice(0, hint.index).trim();
      }
    }
    if (/\*\s*$/.test(label)) {
      required = true;
      label = label.replace(/\s*\*\s*$/, "");
    }
    const field: SpecField = { type: type ?? guessType(label), label, required };
    if (field.type === "consent") field.consentText = label;
    page.fields.push(field);
    current = field;
  }

  // Auswahlfragen ohne Optionen gehen nicht – zu Text machen und melden.
  for (const p of spec.pages)
    for (const f of p.fields)
      if (["single_choice", "multiple_choice", "dropdown"].includes(f.type) && !(f.choices?.length)) {
        warnings.push(uiText("„{0}“ hat keine Optionen – als Textfrage angelegt.", f.label));
        f.type = "short_text";
      }
  spec.pages = spec.pages.filter((p) => p.fields.length);
  if (!spec.pages.length) spec.pages = [{ fields: [] }];
  if (!spec.title) spec.title = uiText("Importiertes Formular");
  return { spec, warnings };
}
