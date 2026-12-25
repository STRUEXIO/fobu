import { uiText, uiRegion } from "../uiLanguage";
import { FormDefinition, SCHEMA_VERSION } from "@fobu/schema";
import { lintForm } from "@fobu/engine";
import type { AiClient } from "./client";

/*
 * Formular aus einer Beschreibung: Die KI liefert eine vereinfachte Spezifikation
 * (ohne IDs, Logik, Design). Wir wandeln sie selbst in eine gültige Definition um –
 * so kann die KI keine kaputten Strukturen erzeugen, und alles läuft durch dieselbe Prüfung.
 */

const FIELD_TYPES = [
  "short_text", "long_text", "email", "phone", "url", "number", "date", "time", "datetime",
  "single_choice", "multiple_choice", "dropdown", "yes_no", "consent", "rating", "nps", "scale", "slider",
  "matrix", "ranking", "file_upload", "signature", "heading", "paragraph",
] as const;

export const SPEC_SCHEMA = {
  type: "object",
  required: ["title", "pages", "ending"],
  properties: {
    title: { type: "string", description: "Kurzer, klarer Titel" },
    description: { type: "string", description: "Ein bis zwei Sätze Einleitung (optional)" },
    mode: { type: "string", enum: ["classic", "conversational"], description: "conversational = eine Frage pro Bildschirm (gut für Feedback/Umfragen), classic = Seiten mit mehreren Fragen (gut für Anmeldungen)" },
    pages: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: {
        type: "object",
        required: ["fields"],
        properties: {
          title: { type: "string" },
          fields: {
            type: "array",
            minItems: 1,
            maxItems: 25,
            items: {
              type: "object",
              required: ["type", "label"],
              properties: {
                type: { type: "string", enum: FIELD_TYPES },
                label: { type: "string", description: "Frage bzw. Text (bei heading/paragraph der Inhalt)" },
                description: { type: "string" },
                required: { type: "boolean" },
                choices: {
                  type: "array",
                  description: "Für single_choice, multiple_choice, dropdown, ranking und als Zeilen für matrix",
                  items: {
                    type: "object",
                    required: ["label"],
                    properties: {
                      label: { type: "string" },
                      capacity: { type: "integer", minimum: 1, description: "Plätze, nur bei Anmeldungen mit Kontingent" },
                      startsAt: { type: "string", description: "YYYY-MM-DDTHH:MM, nur wenn ein konkreter Termin genannt wurde" },
                      endsAt: { type: "string", description: "YYYY-MM-DDTHH:MM" },
                    },
                  },
                },
                columns: { type: "array", items: { type: "string" }, description: "Nur für matrix: Spalten (z. B. Zustimmungsskala)" },
                allowOther: { type: "boolean", description: "Option „Sonstiges“ mit Freitext" },
                max: { type: "integer", description: "rating: 3–10, scale: 2–10, number/slider: Höchstwert" },
                min: { type: "integer", description: "scale: 0 oder 1, number/slider: Mindestwert" },
                minLabel: { type: "string" },
                maxLabel: { type: "string" },
                consentText: { type: "string", description: "Nur für consent: Text der Einwilligung" },
                waitlist: { type: "boolean", description: "Warteliste, wenn ausgebucht" },
              },
            },
          },
        },
      },
    },
    ending: {
      type: "object",
      required: ["title"],
      properties: { title: { type: "string" }, body: { type: "string" } },
    },
  },
} as const;

export interface SpecChoice {
  label: string;
  capacity?: number;
  startsAt?: string;
  endsAt?: string;
}
export interface SpecField {
  type: (typeof FIELD_TYPES)[number];
  label: string;
  description?: string;
  required?: boolean;
  choices?: SpecChoice[];
  columns?: string[];
  allowOther?: boolean;
  max?: number;
  min?: number;
  minLabel?: string;
  maxLabel?: string;
  consentText?: string;
  waitlist?: boolean;
}
export interface FormSpec {
  title: string;
  description?: string;
  mode?: "classic" | "conversational";
  pages: Array<{ title?: string; fields: SpecField[] }>;
  ending: { title: string; body?: string };
}

const SYSTEM = `Du entwirfst Online-Formulare für einen gemeinnützigen Träger außerschulischer MINT-Bildung in Deutschland (Kurse, Workshops, Ferienprogramme, Feedback, Umfragen).
Regeln:
- Schreibe auf Deutsch, freundlich, in Du-Form, kurz und eindeutig. Eine Frage pro Feld.
- Nur so viele Fragen wie nötig. Pflichtfelder nur, wo die Angabe wirklich gebraucht wird.
- Datensparsamkeit (DSGVO): keine unnötigen personenbezogenen Daten. Bei Anmeldungen mit Personendaten eine Einwilligung (consent) zur Datenverarbeitung am Ende.
- Bei Kindern/Jugendlichen: Kontakt der Erziehungsberechtigten, ggf. Foto-Einwilligung als yes_no.
- Termine mit Platzzahl als single_choice mit capacity; nur echte, genannte Daten als startsAt.
- Für Zufriedenheit rating oder scale, für Weiterempfehlung nps, für mehrere Aussagen matrix.
- Seiten logisch gruppieren (Anmeldungen: Person, Termin, Rechtliches). Feedback/Umfragen eher conversational.
- Keine Platzhalter wie „[Name]“ erfinden; keine Logik, kein Design.`;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "frage";

const rid = () => Math.random().toString(36).slice(2, 10);
const dt = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? v : undefined);
const clampInt = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);

/** Spezifikation → gültige, geprüfte Formulardefinition. Wirft nie wegen KI-Unsinn: Unbrauchbares wird ausgelassen. */
export function specToDefinition(spec: FormSpec): FormDefinition {
  const keys = new Set<string>();
  const uniqueKey = (label: string) => {
    const base = slug(label);
    let k = base;
    for (let i = 2; keys.has(k); i++) k = `${base}_${i}`;
    keys.add(k);
    return k;
  };
  const choices = (cs: SpecChoice[] | undefined) =>
    (cs ?? []).filter((c) => c?.label?.trim()).slice(0, 50).map((c) => ({
      id: `c_${rid()}`,
      label: c.label.trim().slice(0, 500),
      ...(c.capacity && c.capacity > 0 ? { capacity: Math.round(c.capacity) } : {}),
      ...(dt(c.startsAt) ? { startsAt: dt(c.startsAt) } : {}),
      ...(dt(c.endsAt) ? { endsAt: dt(c.endsAt) } : {}),
    }));

  const pages = spec.pages.slice(0, 12).map((p) => ({
    id: `p_${rid()}`,
    ...(p.title?.trim() ? { title: p.title.trim() } : {}),
    blocks: (p.fields ?? []).slice(0, 25).flatMap((f): unknown[] => {
      const label = (f.label ?? "").trim().slice(0, 1000);
      if (!label) return [];
      const id = `f_${rid()}`;
      if (f.type === "heading") return [{ id, type: "heading", text: label, level: 2 }];
      if (f.type === "paragraph") return [{ id, type: "paragraph", text: label }];
      const base = { id, key: uniqueKey(label), label, required: !!f.required, ...(f.description?.trim() ? { description: f.description.trim() } : {}) };
      switch (f.type) {
        case "single_choice":
        case "multiple_choice":
        case "dropdown":
        case "ranking": {
          const cs = choices(f.choices);
          if (cs.length < (f.type === "ranking" ? 2 : 1)) return [];
          return [{ ...base, type: f.type, choices: cs, ...(f.allowOther && f.type !== "ranking" && f.type !== "dropdown" ? { allowOther: true } : {}), ...(f.waitlist && cs.some((c) => c.capacity) && f.type !== "ranking" ? { waitlist: true } : {}) }];
        }
        case "matrix": {
          const rows = choices(f.choices);
          const cols = (f.columns ?? []).filter((c) => c?.trim()).slice(0, 10).map((c) => ({ id: `c_${rid()}`, label: c.trim() }));
          if (!rows.length || cols.length < 2) return [];
          return [{ ...base, type: "matrix", rows, columns: cols }];
        }
        case "consent":
          return [{ ...base, type: "consent", required: true, consentText: (f.consentText ?? label).trim() }];
        case "rating":
          return [{ ...base, type: "rating", max: clampInt(f.max, 3, 10, 5) }];
        case "scale":
          return [{ ...base, type: "scale", min: f.min === 0 ? 0 : 1, max: clampInt(f.max, 2, 10, 5), ...(f.minLabel ? { minLabel: f.minLabel.slice(0, 100) } : {}), ...(f.maxLabel ? { maxLabel: f.maxLabel.slice(0, 100) } : {}) }];
        case "nps":
          return [{ ...base, type: "nps" }];
        case "slider":
          return [{ ...base, type: "slider", min: f.min ?? 0, max: f.max ?? 100 }];
        case "number":
          return [{ ...base, type: "number", ...(typeof f.min === "number" ? { min: f.min } : {}), ...(typeof f.max === "number" ? { max: f.max } : {}) }];
        default:
          return FIELD_TYPES.includes(f.type) ? [{ ...base, type: f.type }] : [];
      }
    }),
  })).filter((p) => p.blocks.length);

  if (spec.description?.trim() && pages[0]) pages[0].blocks.unshift({ id: `b_${rid()}`, type: "paragraph", text: spec.description.trim() });
  const endingId = `e_${rid()}`;
  return FormDefinition.parse({
    schemaVersion: SCHEMA_VERSION,
    title: (spec.title ?? "").trim().slice(0, 200) || uiText("Neues Formular"),
    settings: { language: uiRegion() === "en-GB" ? "en" : "de", mode: spec.mode === "conversational" ? "conversational" : "classic" },
    pages: pages.length ? pages : [{ id: `p_${rid()}`, blocks: [] }],
    endings: [{ id: endingId, title: spec.ending?.title?.trim() || uiText("Danke!"), ...(spec.ending?.body?.trim() ? { body: spec.ending.body.trim() } : {}) }],
    defaultEndingId: endingId,
  });
}

export async function generateForm(ai: AiClient, prompt: string) {
  const spec = await ai.tool<FormSpec>({
    system: uiRegion() === "en-GB" ? SYSTEM.replace("auf Deutsch, freundlich, in Du-Form", "auf Englisch, freundlich") : SYSTEM,
    user: `Erstelle ein Formular für folgenden Zweck:\n\n${prompt}`,
    toolName: "formular_anlegen",
    description: "Legt das Formular nach der Beschreibung an.",
    schema: SPEC_SCHEMA as unknown as Record<string, unknown>,
  });
  const def = specToDefinition(spec);
  return { definition: def, issues: lintForm(def) };
}
