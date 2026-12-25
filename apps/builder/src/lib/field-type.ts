import type { Field } from "@fobu/schema";
import { type BlockType, catalogFor } from "./catalog";

/*
 * Schneller Einstieg: Fragetyp aus dem eingetippten Text erraten und Fragetyp nachträglich ändern.
 * Geraten wird nur, wo der Typ eindeutig ist; sonst bleibt es beim kurzen Text. Auswahlfragen werden
 * nie geraten (ihnen fehlen die Optionen).
 */

const RULES: Array<[RegExp, BlockType]> = [
  [/e-?mail/, "email"],
  [/\b(phone|mobile|telephone)\b/, "phone"],
  [/likely.*recommend/, "nps"],
  [/\bsignature\b/, "signature"],
  [/\b(upload|attachment|résumé|cv)\b/, "file_upload"],
  [/\baddress\b/, "address"],
  [/\bdate range\b/, "date_range"],
  [/\b(what time|start time|end time)\b/, "time"],
  [/\b(birthday|date|when were you born)\b/, "date"],
  [/\b(satisfied|rating|how would you rate)\b/, "rating"],
  [/\b(how many|how old|quantity|age)\b/, "number"],
  [/\b(comments?|describe|why|suggestions?|message|tell us)\b/, "long_text"],
  [/^(do you|did you|would you|are you|will you|can you|have you)\b/, "yes_no"],
  [/telefon|handy|mobilnummer|rufnummer/, "phone"],
  [/webseite|website|homepage|internetseite|\burl\b/, "url"],
  [/weiterempfehl/, "nps"],
  [/unterschrift|unterschreib/, "signature"],
  [/hochlad|lebenslauf|\bdatei|anhang/, "file_upload"],
  [/anschrift|postadresse|\badresse\b|wohnadresse/, "address"],
  [/zeitraum|von wann bis wann/, "date_range"],
  [/uhrzeit|um wie viel uhr/, "time"],
  [/geburtsdatum|geburtstag|\bdatum\b|an welchem tag|wann bist du geboren/, "date"],
  [/zufrieden|wie gut hat|wie hat (es |dir |ihnen )?.*gefallen|bewerte|bewertung|benote/, "rating"],
  [/^(wie viele|wie alt)|anzahl|stückzahl|\balter\b|wie viele/, "number"],
  [/nachricht|anmerkung|kommentar|bemerkung|beschreib|anliegen|mitteilung|erzähl|warum|wünsche|vorschl|sonstige|feedback|motivation|erfahrung/, "long_text"],
  [/^(bist|hast|kannst|möchtest|willst|darfst|dürfen|ist|sind|hat|kommst|nimmst|brauchst|wirst|würdest|benötigst|gibt es|soll|sollen|warst|wart|seid|habt|bringst|isst|fährst)\b/, "yes_no"],
];

/** Fragetyp zum eingetippten Fragetext (ohne Treffer: kurzer Text). */
export function guessFieldType(label: string): BlockType {
  const t = label.toLocaleLowerCase("de").replace(/\s+/g, " ").trim();
  for (const [re, type] of RULES) if (re.test(t)) return type;
  return "short_text";
}

/** Typen, zwischen denen sich eine Frage verlustarm umstellen lässt (gleiche Art von Antwort). */
const FAMILIES: BlockType[][] = [
  ["short_text", "long_text", "email", "phone", "url"],
  ["single_choice", "dropdown", "multiple_choice"],
  ["rating", "scale", "nps"],
];

/** Mögliche Zieltypen für eine Frage (inkl. des eigenen); leer, wenn sich der Typ nicht ändern lässt. */
export function convertibleTypes(field: Field): BlockType[] {
  // Terminbuchung (Zeitfenster) hat eigene Fachregeln – nicht umstellen.
  if (field.type === "single_choice" && field.layout === "slots") return [];
  return FAMILIES.find((f) => f.includes(field.type)) ?? [];
}

const KEEP_BASE = ["id", "key", "label", "description", "required", "visibleIf", "selfEdit"] as const;

/**
 * Neue Frage des Zieltyps mit allem, was gleich bleibt: Kennung und Datenkey (Antworten, Logik und
 * Platzhalter verweisen weiter darauf), Text, Pflicht, Bedingung, Selbstbearbeitung – je nach Art
 * auch Platzhalter, Optionen oder Skalenlänge.
 */
export function convertField(field: Field, to: BlockType): Field {
  const next = catalogFor(to).create() as unknown as Record<string, unknown>;
  const from = field as unknown as Record<string, unknown>;
  for (const k of KEEP_BASE) {
    if (from[k] !== undefined) next[k] = from[k];
    else delete next[k];
  }
  const has = (k: string) => from[k] !== undefined;
  // Text
  if (["short_text", "long_text", "email"].includes(to) && has("placeholder")) next.placeholder = from.placeholder;
  if (["short_text", "email", "phone", "url"].includes(to) && has("autocomplete")) next.autocomplete = from.autocomplete;
  if (to === "short_text" || to === "long_text") {
    if (has("minLength")) next.minLength = from.minLength;
    if (has("maxLength")) next.maxLength = from.maxLength;
  }
  // Auswahl
  if (has("choices")) {
    next.choices = from.choices;
    if (has("randomize")) next.randomize = from.randomize;
    if (to !== "dropdown" && has("allowOther")) next.allowOther = from.allowOther;
    if (to !== "dropdown" && (from.layout === "list" || from.layout === "cards" || (from.layout === "images" && to === "multiple_choice"))) next.layout = from.layout;
  }
  // Bewertung: Länge der Skala übernehmen, wo es passt
  if (to === "rating" && field.type === "scale") next.max = Math.min(10, Math.max(3, field.max));
  if (to === "scale" && field.type === "rating") next.max = field.max;
  return next as unknown as Field;
}
