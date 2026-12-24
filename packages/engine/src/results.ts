import type { Field, FormDefinition } from "@fobu/schema";
import { indexForm } from "./form-index";

/** Fragen, deren Antworten sich anonym zusammenfassen lassen. */
const SUMMARY_TYPES = new Set<Field["type"]>(["single_choice", "multiple_choice", "dropdown", "yes_no", "rating", "scale", "nps", "slider", "number", "ranking", "matrix", "poll"]);
/** In der Detailansicht zusätzlich möglich (nur wenn ausdrücklich ausgewählt). Kontaktdaten, Dateien und Unterschriften nie. */
const DETAIL_EXTRA = new Set<Field["type"]>(["short_text", "long_text", "date", "time", "datetime", "lookup"]);

export const canShowPublicly = (f: Field, mode: "summary" | "detailed") => SUMMARY_TYPES.has(f.type) || (mode === "detailed" && DETAIL_EXTRA.has(f.type));

/** Fragen der Ergebnis-Übersicht für Teilnehmende, in Formularreihenfolge. */
export function publicResultFields(def: FormDefinition): Field[] {
  const pr = def.settings.publicResults;
  if (pr.mode === "off") return [];
  const mode = pr.mode;
  const fields = indexForm(def).fields.filter((f) => f.id !== pr.nameFieldId);
  if (!pr.fieldIds.length) return fields.filter((f) => SUMMARY_TYPES.has(f.type));
  const chosen = new Set(pr.fieldIds);
  return fields.filter((f) => chosen.has(f.id) && canShowPublicly(f, mode));
}
