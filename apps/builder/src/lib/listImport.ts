/*
 * Listen einfügen: aus Text (eine Zeile = ein Eintrag, auch aus Excel kopiert) oder einer Tabellenspalte.
 * Aufzählungszeichen und einheitliche Nummerierung werden entfernt, Leerzeilen und Doppelte ignoriert.
 */

const BULLET = /^\s*(?:[-–—•*·▪◦●○]|\[\s?[xX ]?\s?\])\s+/;
const NUMBER = /^\s*(?:\d{1,3}|[a-zA-Z])[.)]\s+/;

/** Text in Einträge zerlegen. Eine einzelne Zeile mit Tabulatoren (waagrecht aus Excel kopiert) zählt als Liste. */
export function parseList(text: string): string[] {
  let lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.filter((l) => l.trim()).length === 1 && lines.join("").includes("\t")) lines = lines.join("").split("\t");
  // Aus Excel kopierte Zeilen mit mehreren Spalten: erste nicht leere Zelle
  lines = lines.map((l) => (l.includes("\t") ? (l.split("\t").find((c) => c.trim()) ?? "") : l));
  const filled = lines.map((l) => l.trim()).filter(Boolean);
  // Nummerierung nur entfernen, wenn alle Zeilen nummeriert sind („1. Rot“, „2. Blau“) – sonst gehört sie zum Text („3D-Druck“).
  const numbered = filled.length > 1 && filled.every((l) => NUMBER.test(l));
  return dedupe(filled.map((l) => (numbered ? l.replace(NUMBER, "") : l).replace(BULLET, "").trim().replace(/^"(.*)"$/, "$1")).filter(Boolean));
}

/** Doppelte (ohne Groß-/Kleinschreibung) entfernen, Reihenfolge behalten, auf 200 Zeichen kürzen. */
export function dedupe(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const v = raw.trim().slice(0, 200);
    const k = v.toLocaleLowerCase("de");
    if (!v || seen.has(k)) continue;
    seen.add(k);
    out.push(v);
  }
  return out;
}

/** Unveränderte Vorgabe wie „Option 1“, „Zeile 2“ – zählt beim Einfügen als leer. */
export const isDefaultLabel = (s: string) => !s.trim() || /^(Option|Zeile|Spalte|Antwort|Eintrag) \d+$/.test(s.trim());

/** Hat der eingefügte Text mehrere Einträge? (dann als Liste übernehmen statt in ein Feld) */
export const isMultiline = (text: string) => parseList(text).length > 1 && /[\n\t]/.test(text.trim());
