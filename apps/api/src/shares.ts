import { randomBytes } from "node:crypto";
import type { FieldSummary, FormSummary } from "@fobu/engine";

/** Unter dieser Zahl werden keine Ergebnisse gezeigt – sonst ließen sich Einzelne zurückrechnen. */
export const MIN_RESPONSES = 5;

export interface ShareOptions {
  /** Freitextfragen zeigen – aber nur als häufige Begriffe, nie einzelne Antworten. */
  includeText?: boolean;
  /** Nur diese Fragen (sonst alle geeigneten). */
  fieldIds?: string[];
  /** Zeitraum YYYY-MM-DD (Europe/Berlin), inklusive. */
  from?: string;
  to?: string;
}

export const newShareToken = () => randomBytes(18).toString("base64url");

/** Welche Fragen sich für eine öffentliche, aggregierte Ansicht eignen. */
function publicField(f: FieldSummary, opts: ShareOptions): FieldSummary | null {
  if (opts.fieldIds?.length && !opts.fieldIds.includes(f.fieldId)) return null;
  switch (f.kind) {
    case "choice":
      // „Sonstiges“-Texte sind Freitext und bleiben intern.
      return { ...f, otherTexts: [] };
    case "scale":
    case "nps":
    case "matrix":
    case "ranking":
      return f;
    case "number":
      return f;
    case "text":
      // Kontaktfelder nie; Freitext nur als Begriffe und nur auf Wunsch.
      if (!opts.includeText || !["long_text", "short_text"].includes(f.type)) return null;
      return { ...f, samples: [] };
    default:
      // Datum (z. B. Geburtstage), Dateien, Unterschriften: nicht öffentlich.
      return null;
  }
}

export function publicSummary(summary: FormSummary, opts: ShareOptions) {
  if (summary.total < MIN_RESPONSES) return { total: summary.total, tooFew: true as const, minResponses: MIN_RESPONSES };
  return {
    total: summary.total,
    perDay: summary.perDay,
    fields: summary.fields.map((f) => publicField(f, opts)).filter((f): f is FieldSummary => f !== null && f.answered > 0),
  };
}
