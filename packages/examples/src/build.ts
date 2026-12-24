import type { FormDefinitionInput } from "@fobu/schema";
import { generateSlots } from "@fobu/engine";

/*
 * Kompakte Schreibweise für Vorlagen:
 *   ["email", "E-Mail *"]                              – „*“ am Ende = Pflicht
 *   ["single_choice", "Termin *", { choices: ["Sa", "So|12"] }]   – „|12“ = 12 Plätze
 *   ["long_text", "Warum?", { showIf: ["Termin", "equals", "Sa"] }] – Bedingung über Beschriftung/Option
 * IDs sind stabil (aus Vorlagen-Slug + Position), Keys eindeutig aus der Beschriftung.
 */

type FieldType =
  | "short_text"
  | "long_text"
  | "email"
  | "phone"
  | "number"
  | "date"
  | "time"
  | "url"
  | "single_choice"
  | "multiple_choice"
  | "dropdown"
  | "yes_no"
  | "rating"
  | "scale"
  | "nps"
  | "slider"
  | "matrix"
  | "poll"
  | "address"
  | "date_range"
  | "amount"
  | "order"
  | "sepa"
  | "ranking"
  | "consent"
  | "file_upload"
  | "signature"
  | "heading"
  | "paragraph"
  | "banner"
  | "divider";

export interface FieldOpts {
  description?: string;
  placeholder?: string;
  choices?: string[];
  /** Matrix: Spalten (Zeilen kommen aus choices) */
  columns?: string[];
  other?: boolean;
  waitlist?: boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  minLabel?: string;
  maxLabel?: string;
  consent?: string;
  tone?: "info" | "success" | "warning" | "danger";
  /** Terminumfrage: „+7 18:00-20:00|Beschriftung“ (Tage ab heute) oder „|Online“ */
  slots?: string[];
  location?: string;
  /** Zeitfenster buchen (Einfachauswahl als Termin-Buchung): Zeitfenster relativ zu heute. */
  booking?: Array<{ fromDay: number; toDay: number; weekdays?: number[]; start: string; end: string; duration: number; gap?: number; capacity?: number; location?: string }>;
  /** E-Mail per Code bestätigen */
  verify?: boolean;
  /** Betrag: feste Beträge */
  presets?: number[];
  /** Bestellliste: „Artikel|Preis|Höchstmenge|Beschreibung“ */
  items?: string[];
  /** Betrag/Bestellliste: in die Online-Zahlung übernehmen (Standard: ja) */
  charge?: boolean;
  /** Quiz: richtige Option (bekommt 1 Punkt) */
  correct?: string;
  /** Zeitraum: längste Dauer in Tagen */
  maxDays?: number;
  /** Sichtbar nur wenn: [Beschriftung des Feldes, Operator, Wert/Optionstext] */
  showIf?: [string, "equals" | "not_equals" | "includes_any" | "gte" | "lte", string | number | boolean];
}
export type F = [FieldType, string, FieldOpts?];

export interface TemplateSpec {
  slug: string;
  title: string;
  description?: string;
  mode?: "classic" | "conversational";
  palette?: keyof typeof PALETTES;
  style?: keyof typeof STYLES;
  pages: Array<{ title?: string; fields: F[] }>;
  ending: { title: string; body?: string };
  settings?: Record<string, unknown>;
  /** Punkte zählen (Quiz). */
  quiz?: boolean;
  /** Ergebnisse für Teilnehmende; Namensfeld über seine Beschriftung. */
  results?: { mode: "summary" | "detailed"; nameLabel?: string; beforeSubmit?: boolean };
}

/** Kalendertag in n Tagen ab heute (Vorlagen sollen in der Zukunft liegen). */
const dayIn = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Farbwelten für Vorlagen – passend zum Bereich, alle mit gutem Kontrast. */
export const PALETTES = {
  teal: { primary: "#0F766E", background: "#F0FDFA", text: "#0F172A", muted: "#475569", surface: "#FFFFFF", danger: "#B91C1C" },
  indigo: { primary: "#4F46E5", background: "#EEF2FF", text: "#1E1B4B", muted: "#4B5563", surface: "#FFFFFF", danger: "#B91C1C" },
  violet: { primary: "#7C3AED", background: "#F5F3FF", text: "#1E1B4B", muted: "#5B5784", surface: "#FFFFFF", danger: "#BE123C" },
  orange: { primary: "#C2410C", background: "#FFF7ED", text: "#1C1917", muted: "#57534E", surface: "#FFFFFF", danger: "#B91C1C" },
  rose: { primary: "#BE123C", background: "#FFF1F2", text: "#1F2937", muted: "#4B5563", surface: "#FFFFFF", danger: "#9F1239" },
  sky: { primary: "#0369A1", background: "#F0F9FF", text: "#0F172A", muted: "#475569", surface: "#FFFFFF", danger: "#B91C1C" },
  green: { primary: "#15803D", background: "#F0FDF4", text: "#14261A", muted: "#4B5563", surface: "#FFFFFF", danger: "#B91C1C" },
  slate: { primary: "#334155", background: "#F8FAFC", text: "#0F172A", muted: "#475569", surface: "#FFFFFF", danger: "#B91C1C" },
  amber: { primary: "#B45309", background: "#FFFBEB", text: "#1C1917", muted: "#57534E", surface: "#FFFFFF", danger: "#B91C1C" },
  night: { primary: "#22D3EE", background: "#0B1026", text: "#E8ECFF", muted: "#A3ACD6", surface: "#141B3A", danger: "#FDA4AF" },
} as const;

/** Stil-Varianten für Vorlagen (wie die Stilvorlagen im Design-Panel) */
const STYLES = {
  modern: { preset: "modern", fieldStyle: "filled", choiceStyle: "pills", buttonShape: "pill", density: "airy" },
  soft: { preset: "soft", fieldStyle: "filled", choiceStyle: "tiles", buttonShape: "pill", density: "airy", shadow: "none", motion: "lively", fontHeading: "Rounded", fontBody: "Rounded" },
  minimal: { preset: "minimal", fieldStyle: "underlined", buttonStyle: "outline", buttonShape: "square", shadow: "none", card: "flat", progress: "percent", fontHeading: "Serif", fontBody: "Humanist" },
  futuristic: { preset: "futuristic", choiceStyle: "tiles", buttonShape: "pill", shadow: "strong", card: "glass", motion: "lively", glow: true, fontHeading: "Mono", fontBody: "Geometric" },
} as const;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "frage";

const CONTENT = new Set(["heading", "paragraph", "banner", "divider"]);

export function build(t: TemplateSpec): FormDefinitionInput {
  const keys = new Set<string>();
  const byLabel = new Map<string, { id: string; choices?: Array<{ id: string; label: string }> }>();
  let n = 0;
  const pending: Array<{ block: Record<string, unknown>; showIf: NonNullable<FieldOpts["showIf"]> }> = [];

  const pages = t.pages.map((p, pi) => ({
    id: `p_${pi + 1}`,
    ...(p.title ? { title: p.title } : {}),
    blocks: p.fields.map(([type, rawLabel, o = {}]) => {
      const id = `f_${++n}`;
      const required = /\s\*$/.test(rawLabel);
      const label = rawLabel.replace(/\s\*$/, "");
      let block: Record<string, unknown>;
      if (CONTENT.has(type)) {
        block =
          type === "heading"
            ? { id, type, text: label, level: 2 }
            : type === "divider"
              ? { id, type }
              : type === "banner"
                ? { id, type, text: label, tone: o.tone ?? "info" }
                : { id, type, text: label };
      } else {
        let key = slug(label);
        for (let i = 2; keys.has(key); i++) key = `${slug(label)}_${i}`;
        keys.add(key);
        block = { id, key, type, label, required, ...(o.description ? { description: o.description } : {}), ...(o.placeholder ? { placeholder: o.placeholder } : {}) };
        const choices = (o.choices ?? []).map((c, ci) => {
          const [l, cap] = c.split("|");
          return { id: `${id}_c${ci + 1}`, label: l!, ...(cap ? { capacity: Number(cap) } : {}) };
        });
        if (["single_choice", "multiple_choice", "dropdown", "ranking"].includes(type)) {
          block.choices = o.correct ? choices.map((c) => (c.label === o.correct ? { ...c, points: 1 } : c)) : choices;
          if (o.other) block.allowOther = true;
          if (o.waitlist) block.waitlist = true;
        }
        if (type === "matrix") {
          block.rows = choices;
          block.columns = (o.columns ?? []).map((c, ci) => ({ id: `${id}_k${ci + 1}`, label: c }));
        }
        if (type === "poll") {
          block.allowMaybe = true;
          if (o.location) block.location = o.location;
          block.options = (o.slots ?? []).map((sl, si) => {
            const [when, lbl = ""] = sl.split("|");
            const m = /^\+(\d+)(?:\s+(\d{2}:\d{2})(?:-(\d{2}:\d{2}))?)?$/.exec((when ?? "").trim());
            return { id: `${id}_t${si + 1}`, ...(m ? { date: dayIn(Number(m[1])) } : {}), ...(m?.[2] ? { start: m[2] } : {}), ...(m?.[3] ? { end: m[3] } : {}), label: lbl };
          });
        }
        if (type === "single_choice" && o.booking) {
          let k = 0;
          block.layout = "slots";
          block.autoAdvance = false;
          block.choices = o.booking
            .flatMap((b) => generateSlots({ from: dayIn(b.fromDay), to: dayIn(b.toDay), weekdays: b.weekdays ?? [1, 2, 3, 4, 5], start: b.start, end: b.end, duration: b.duration, gap: b.gap ?? 0, ...(b.capacity ? { capacity: b.capacity } : {}), ...(b.location ? { location: b.location } : {}) }, () => `${id}_s${++k}`))
            .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));
          if (o.waitlist) block.waitlist = true;
        }
        if (type === "email" && o.verify) block.verify = true;
        if (type === "amount") Object.assign(block, { presets: o.presets ?? [10, 25, 50], allowCustom: true, charge: o.charge ?? true, ...(o.min !== undefined ? { min: o.min } : {}), ...(o.max !== undefined ? { max: o.max } : {}) });
        if (type === "order") block.charge = o.charge ?? true;
        if (type === "order")
          block.items = (o.items ?? []).map((it, ii) => {
            const [l, price, max, desc] = it.split("|");
            return { id: `${id}_i${ii + 1}`, label: l!, price: Number(price ?? 0), max: Number(max || 20), description: desc ?? "" };
          });
        if (type === "date_range") Object.assign(block, { ...(o.maxDays ? { maxDays: o.maxDays } : {}), minDate: dayIn(0) });
        if (type === "address") Object.assign(block, { line2: false, country: "hidden", defaultCountry: "DE" });
        if (type === "sepa") Object.assign(block, { creditorName: "Musterverein e.V.", creditorId: "DE98ZZZ09999999999", recurring: true, askBic: false });
        if (type === "consent") block.consentText = o.consent ?? label;
        if (type === "rating") block.max = o.max ?? 5;
        if (type === "scale") Object.assign(block, { min: o.min ?? 1, max: o.max ?? 5, ...(o.minLabel ? { minLabel: o.minLabel } : {}), ...(o.maxLabel ? { maxLabel: o.maxLabel } : {}) });
        if (type === "slider") Object.assign(block, { min: o.min ?? 0, max: o.max ?? 100, step: o.step ?? 1, ...(o.unit ? { unit: o.unit } : {}) });
        if (type === "number") Object.assign(block, { ...(o.min !== undefined ? { min: o.min } : {}), ...(o.max !== undefined ? { max: o.max } : {}) });
        byLabel.set(label, { id, ...(choices.length ? { choices } : {}) });
      }
      if (o.showIf) pending.push({ block, showIf: o.showIf });
      return block;
    }),
  }));

  // Bedingungen auflösen (Beschriftung → Feld-ID, Optionstext → Options-ID)
  for (const { block, showIf } of pending) {
    const [label, operator, value] = showIf;
    const ref = byLabel.get(label);
    if (!ref) throw new Error(`Vorlage ${t.slug}: Bedingung verweist auf unbekanntes Feld „${label}“`);
    const choice = typeof value === "string" ? ref.choices?.find((c) => c.label.split("|")[0] === value) : undefined;
    if (typeof value === "string" && ref.choices && !choice) throw new Error(`Vorlage ${t.slug}: Option „${value}“ fehlt in „${label}“`);
    const right = operator === "includes_any" ? [choice!.id] : (choice?.id ?? value);
    block.visibleIf = { type: "comparison", left: { kind: "field", fieldId: ref.id }, operator, right: { kind: "value", value: right } };
  }

  const colors = PALETTES[t.palette ?? "teal"];
  return {
    schemaVersion: 1,
    title: t.title,
    ...(t.description ? { description: t.description } : {}),
    settings: {
      mode: t.mode ?? "classic",
      ...(t.settings ?? {}),
      ...(t.results
        ? { publicResults: { mode: t.results.mode, beforeSubmit: t.results.beforeSubmit ?? false, ...(t.results.nameLabel ? { nameFieldId: byLabel.get(t.results.nameLabel)!.id } : {}) } }
        : {}),
    },
    theme: {
      colors: { ...colors },
      radius: t.style === "soft" ? 22 : t.style === "minimal" ? 2 : t.mode === "conversational" ? 16 : 10,
      background: t.palette === "night" ? { kind: "gradient", from: "#0B1026", to: "#2A0E4A", angle: 145 } : { kind: "color" },
      ...(t.style ? STYLES[t.style] : {}),
    },
    pages,
    ...(t.quiz ? { scoring: { enabled: true, variable: "score" } } : {}),
    endings: [{ id: "e_1", title: t.ending.title, ...(t.ending.body ? { body: t.ending.body } : {}) }],
    defaultEndingId: "e_1",
  } as FormDefinitionInput;
}
