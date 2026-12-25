import { uiText } from "./uiLanguage";
import type { Field, FormDefinition } from "@fobu/schema";
import { isEmptyValue } from "./expression";
import { computeFlow } from "./flow";
import { formatPollOption } from "./poll";
import { slotLabel } from "./slots";
import { parseUrlValue } from "./url-values";
import { validateAnswer } from "./validate-answer";
import { indexForm } from "./form-index";

/** URL-Parameter, die der Renderer selbst belegt – ein Feld mit diesem Key lässt sich nicht per Mail-Link vorbelegen. */
export const MAIL_RESERVED_PARAMS: ReadonlySet<string> = new Set(["i", "r", "lang", "fbm", "embed"]);
/** Höchstzahl an Optionen, die in einer Mail noch übersichtlich als Knöpfe passen. */
export const MAIL_MAX_CHOICES = 8;
/** Termine (Zeitfenster, Terminumfrage) sind kurz – davon passen mehr. */
export const MAIL_MAX_DATES = 12;

/** Eine anklickbare Antwort in der Mail: Beschriftung und URL-Wert für die Vorbelegung. */
export interface MailOption {
  label: string;
  value: string;
}

/** Eine Zeile mit eigenen Knöpfen (Terminumfrage: je Termin Ja/Vielleicht/Nein; Matrix: je Zeile die Spalten). */
export interface MailRow {
  label: string;
  options: MailOption[];
}

export interface MailQuestion {
  field: Field;
  /** choices = untereinander, yesno = nebeneinander, numbers = Zahlenknöpfe, rows = Zeilen mit eigenen Knöpfen */
  kind: "choices" | "yesno" | "numbers" | "rows";
  options: MailOption[];
  rows?: MailRow[];
  /** Beschriftung an den Enden einer Skala (NPS, Skala). */
  ends?: { min?: string; max?: string };
  /** Die nächsten (höchstens zwei) Fragen auf dem Pfad ohne Antwort aus der Mail. */
  following: string[];
  /** Wie viele Fragen danach noch kommen (ohne die gezeigten Folgefragen). */
  more: number;
  /** Werte, bei denen ein Klick das Formular vollständig beantwortet – nur dann ist „sofort werten“ möglich. */
  completes: string[];
}

export interface MailQuestionOptions {
  /** Jetzt (für vergangene Zeitfenster). */
  now?: Date;
  /** Ausgebuchte Optionen (Choice-IDs) zum Zeitpunkt des Versands. */
  full?: ReadonlySet<string>;
}

const plain = (s: string) =>
  s
    .replace(/\*\*|__|\*|_/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const berlinNow = (now: Date) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(now).replace(" ", "T");

type Shape = Pick<MailQuestion, "kind" | "options" | "rows">;

/** Antwortmöglichkeiten der Frage für die Mail – oder der Grund, warum sie nicht passt. */
function shapeOf(field: Field, lang: string, opts: MailQuestionOptions): Shape | string {
  const de = lang.startsWith("de");
  switch (field.type) {
    case "yes_no":
      return { kind: "yesno", options: [{ label: de ? "Ja" : "Yes", value: "ja" }, { label: de ? "Nein" : "No", value: "nein" }] };
    case "single_choice":
    case "multiple_choice":
    case "dropdown": {
      const slots = field.type === "single_choice" && field.layout === "slots";
      const now = berlinNow(opts.now ?? new Date());
      const waitlist = "waitlist" in field && !!field.waitlist;
      const list = field.choices
        // Vergangene Zeitfenster und ausgebuchte Optionen (ohne Warteliste) gar nicht erst anbieten.
        .filter((c) => !(c.startsAt && c.startsAt < now) && !(opts.full?.has(c.id) && !waitlist))
        .map((c) => {
          const label = plain(c.label) || (c.startsAt ? slotLabel(c.startsAt, c.endsAt, lang) : "");
          return { label: opts.full?.has(c.id) ? `${label} (${de ? "Warteliste" : "waiting list"})` : label, value: c.id, raw: c.label };
        });
      const max = slots ? MAIL_MAX_DATES : MAIL_MAX_CHOICES;
      if (!list.length) return slots ? uiText("Alle Zeitfenster sind vorbei oder ausgebucht.") : uiText("Alle Antworten sind ausgebucht.");
      if (list.length > max) return uiText("Mehr als {0} {1} passen nicht übersichtlich in eine Mail.", max, slots ? uiText("Zeitfenster") : uiText("Antworten"));
      if (list.some((c) => !c.label || c.raw.includes("{{"))) return uiText("Eine Antwort hat keine feste Beschriftung.");
      return { kind: "choices", options: list.map(({ label, value }) => ({ label, value })) };
    }
    case "rating":
      return { kind: "numbers", options: range(1, field.max).map((n) => ({ label: String(n), value: String(n) })) };
    case "nps":
      return { kind: "numbers", options: range(0, 10).map((n) => ({ label: String(n), value: String(n) })) };
    case "scale":
      return { kind: "numbers", options: range(field.min, field.max).map((n) => ({ label: String(n), value: String(n) })) };
    case "slider": {
      const steps = (field.max - field.min) / field.step;
      if (!Number.isInteger(steps) || steps + 1 > 11) return uiText("Der Schieberegler hat zu viele Stufen für Knöpfe in der Mail (höchstens 11).");
      return { kind: "numbers", options: range(0, steps).map((i) => +(field.min + i * field.step).toFixed(6)).map((n) => ({ label: `${de ? String(n).replace(".", ",") : String(n)}${field.unit ? ` ${field.unit}` : ""}`, value: String(n) })) };
    }
    case "poll": {
      if (field.options.length > MAIL_MAX_DATES) return uiText("Mehr als {0} Termine passen nicht übersichtlich in eine Mail.", MAIL_MAX_DATES);
      const votes = [
        { label: de ? "Passt" : "Yes", value: "yes" },
        ...(field.allowMaybe ? [{ label: de ? "Wenn nötig" : "If needed", value: "maybe" }] : []),
        { label: de ? "Passt nicht" : "No", value: "no" },
      ];
      return { kind: "rows", options: [], rows: field.options.map((o) => ({ label: formatPollOption(o, lang), options: votes.map((v) => ({ label: v.label, value: `${o.id}:${v.value}` })) })) };
    }
    case "matrix": {
      if (field.rows.length > MAIL_MAX_CHOICES || field.columns.length > 5) return uiText("Die Tabelle ist zu groß für die Mail (höchstens 8 Zeilen und 5 Spalten).");
      if ([...field.rows, ...field.columns].some((c) => !c.label.trim() || c.label.includes("{{"))) return uiText("Eine Zeile oder Spalte hat keine feste Beschriftung.");
      return { kind: "rows", options: [], rows: field.rows.map((r) => ({ label: plain(r.label), options: field.columns.map((c) => ({ label: plain(c.label), value: `${r.id}:${c.id}` })) })) };
    }
    default:
      return uiText("Dieser Fragetyp lässt sich nur im Formular beantworten.");
  }
}

/**
 * Welche Frage eine Einladungsmail zum Anklicken zeigen kann: die erste Frage auf dem Pfad,
 * die nicht schon aus der Einladung (Name, E-Mail) vorbelegt ist.
 * `prefilled`: Vorbelegung aus der Einladung (siehe `inviteAnswers`).
 */
export function mailQuestion(def: FormDefinition, prefilled: Record<string, unknown> = {}, opts: MailQuestionOptions = {}): MailQuestion | { reason: string } {
  const idx = indexForm(def);
  const flow = computeFlow(def, { answers: prefilled });
  const open = flow.pages.flatMap((p) => p.visibleFieldIds).filter((id) => isEmptyValue(flow.answers[id]));
  const field = open[0] ? idx.fieldById.get(open[0]) : undefined;
  if (!field) return { reason: uiText("Das Formular hat keine Frage.") };
  if (field.label.includes("{{")) return { reason: uiText("Die erste Frage enthält Platzhalter und lässt sich nur im Formular zeigen.") };
  if (MAIL_RESERVED_PARAMS.has(field.key)) return { reason: uiText("Der technische Name „{0}“ der ersten Frage ist reserviert – bitte umbenennen.", field.key) };
  const shape = shapeOf(field, def.settings.language, opts);
  if (typeof shape === "string") return { reason: shape };
  const rest = open.slice(1).map((id) => idx.fieldById.get(id)!);
  const following = rest
    .slice(0, 2)
    .map((f) => plain(f.label))
    .filter((l) => l && !l.includes("{{"));
  const ends =
    field.type === "nps" ? { min: field.minLabel, max: field.maxLabel } : field.type === "scale" ? { ...(field.minLabel ? { min: field.minLabel } : {}), ...(field.maxLabel ? { max: field.maxLabel } : {}) } : undefined;
  const all = shape.rows ? shape.rows.flatMap((r) => r.options) : shape.options;
  const completes = def.payment.enabled ? [] : all.filter((o) => completesForm(def, prefilled, field, o.value)).map((o) => o.value);
  return { field, ...shape, ...(ends ? { ends } : {}), following, more: Math.max(0, rest.length - following.length), completes };
}

/** Beantwortet dieser eine Klick das Formular vollständig (gültige Antwort, danach keine offene Frage)? */
export function completesForm(def: FormDefinition, prefilled: Record<string, unknown>, field: Field, raw: string): boolean {
  const value = parseUrlValue(field, raw);
  return value !== undefined && completesWith(def, prefilled, field, value);
}

/** Wie `completesForm`, aber mit fertigem Wert (z. B. die ganze Terminumfrage von der Antwortseite). */
export function completesWith(def: FormDefinition, prefilled: Record<string, unknown>, field: Field, value: unknown): boolean {
  if (validateAnswer(field, value).length) return false;
  const answers = { ...prefilled, [field.id]: value };
  const flow = computeFlow(def, { answers });
  return flow.pages.every((p) => p.visibleFieldIds.every((id) => !isEmptyValue(flow.answers[id])));
}

export const isMailQuestion = (q: MailQuestion | { reason: string }): q is MailQuestion => "field" in q;
