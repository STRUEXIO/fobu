import { engineRegion } from "./uiLanguage";
import { uiText } from "./uiLanguage";
import { addressValue, dateRangeValue } from "./composite";
import { amountValue, orderQuantities } from "./money";
import { pollTally } from "./poll";
import { type Field, type FormDefinition, OTHER_CHOICE_ID } from "@fobu/schema";
import { isEmptyValue, toText } from "./expression";
import { indexForm } from "./form-index";

/** Minimale Sicht auf eine Antwort für die Auswertung. */
export interface SummaryInput {
  createdAt: Date | string;
  answers: Record<string, unknown>;
  other?: Record<string, string>;
  hidden?: Record<string, string>;
}

export interface CountRow {
  id: string;
  label: string;
  count: number;
  /** Anteil an den Antwortenden dieser Frage (0–1). Bei Mehrfachauswahl kann die Summe > 1 sein. */
  share: number;
}

export interface NumberStats {
  mean: number;
  median: number;
  min: number;
  max: number;
}

export type FieldSummary = FieldSummaryBase & {
  /** Frage gibt es nur in älteren Versionen (Auswertung über Versionen hinweg). */
  removed?: boolean;
};

type FieldSummaryBase =
  | { kind: "choice"; fieldId: string; key: string; label: string; type: Field["type"]; answered: number; multiple: boolean; rows: CountRow[]; otherTexts: string[] }
  | { kind: "scale"; fieldId: string; key: string; label: string; type: Field["type"]; answered: number; rows: CountRow[]; stats: NumberStats | null; minLabel?: string; maxLabel?: string }
  | {
      kind: "nps";
      fieldId: string;
      key: string;
      label: string;
      type: "nps";
      answered: number;
      rows: CountRow[];
      stats: NumberStats | null;
      /** −100 … 100 */
      score: number | null;
      promoters: number;
      passives: number;
      detractors: number;
    }
  | { kind: "number"; fieldId: string; key: string; label: string; type: Field["type"]; answered: number; stats: NumberStats | null; buckets: CountRow[] }
  | { kind: "matrix"; fieldId: string; key: string; label: string; type: "matrix"; answered: number; columns: Array<{ id: string; label: string }>; rows: Array<{ id: string; label: string; counts: number[]; answered: number; mean: number | null }> }
  | {
      kind: "poll";
      fieldId: string;
      key: string;
      label: string;
      type: "poll";
      answered: number;
      allowMaybe: boolean;
      rows: Array<{ id: string; label: string; date?: string; start?: string; end?: string; optionLabel: string; yes: number; maybe: number; no: number; score: number }>;
      /** Termine mit den meisten Zusagen (Vielleicht zählt halb). */
      best: string[];
    }
  | { kind: "ranking"; fieldId: string; key: string; label: string; type: "ranking"; answered: number; rows: Array<{ id: string; label: string; meanPosition: number | null; firstPlace: number }> }
  | { kind: "text"; fieldId: string; key: string; label: string; type: Field["type"]; answered: number; samples: string[]; topWords: Array<{ word: string; count: number }> }
  | { kind: "date"; fieldId: string; key: string; label: string; type: Field["type"]; answered: number; earliest: string | null; latest: string | null; buckets: CountRow[] }
  | { kind: "files"; fieldId: string; key: string; label: string; type: Field["type"]; answered: number; files: number }
  | {
      kind: "group";
      fieldId: string;
      key: string;
      label: string;
      type: "group";
      answered: number;
      itemLabel: string;
      /** Einträge insgesamt (z. B. angemeldete Kinder über alle Antworten). */
      items: number;
      /** Einträge je Antwort: Verteilung 1, 2, 3 … */
      perAnswer: CountRow[];
      /** Auswertung jeder Unterfrage über alle Einträge. */
      fields: FieldSummary[];
    };

export interface FormSummary {
  total: number;
  /** Antworten pro Tag (YYYY-MM-DD, Europe/Berlin) – lückenlos vom ersten bis zum letzten Tag. */
  perDay: Array<{ day: string; count: number }>;
  fields: FieldSummary[];
  /** Werte der URL-Parameter (z. B. Kurs, Quelle) mit Häufigkeit – für Vergleiche nach Herkunft. */
  hidden: Array<{ name: string; values: Array<{ value: string; count: number }> }>;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function stats(values: number[]): NumberStats | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return { mean: round(values.reduce((s, v) => s + v, 0) / values.length), median: round(median), min: sorted[0]!, max: sorted[sorted.length - 1]! };
}

const plain = (s: string) => s.replace(/\{\{[^}]*\}\}/g, "…").replace(/\*\*|\*/g, "");

/* Häufige Füllwörter, die in der Wortliste nichts aussagen. */
const STOPWORDS = new Set(
  "und oder aber auch der die das den dem des ein eine einer eines einem einen ich du er sie es wir ihr mir mich dir dich uns euch mein meine dein deine sein seine ist sind war waren bin bist wird werden wurde hat haben hatte hatten nicht kein keine noch nur schon sehr mehr viel viele man mit von zu zum zur im in an am auf aus bei für über unter nach vor um als wie was wer wo wenn dass da so ja nein mal einfach gut etwas alles immer dann denn doch weil also gibt gab kann können könnte würde müssen soll sollte the and to of a is it for".split(
    " ",
  ),
);

// Formatierer einmal anlegen – je Aufruf neu erzeugt kostete das bei 5.000 Antworten den Großteil der Rechenzeit.
let dayFormat: Intl.DateTimeFormat | null = null;
const berlinDay = (d: Date | string) => (dayFormat ??= new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" })).format(new Date(d));

function perDay(counts: Map<string, number>) {
  const days = [...counts.keys()].sort();
  if (!days.length) return [];
  const out: Array<{ day: string; count: number }> = [];
  const cur = new Date(`${days[0]}T12:00:00Z`);
  const end = new Date(`${days[days.length - 1]}T12:00:00Z`);
  // Höchstens ~3 Jahre lückenlos, damit ein Ausreißer-Datum nichts sprengt.
  for (let i = 0; cur <= end && i < 1100; i++, cur.setUTCDate(cur.getUTCDate() + 1)) {
    const d = cur.toISOString().slice(0, 10);
    out.push({ day: d, count: counts.get(d) ?? 0 });
  }
  return out;
}

const share = (count: number, answered: number) => (answered ? round(count / answered, 4) : 0);

/** Zählt numerische Werte je ganzzahliger Stufe von `from` bis `to`. */
function levelRows(values: number[], from: number, to: number, label: (n: number) => string): CountRow[] {
  const rows: CountRow[] = [];
  for (let n = from; n <= to; n++) {
    const count = values.filter((v) => v === n).length;
    rows.push({ id: String(n), label: label(n), count, share: share(count, values.length) });
  }
  return rows;
}

/** Bis zu 8 gleich breite Klassen für freie Zahlen. */
function numberBuckets(values: number[]): CountRow[] {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (min === max) return [{ id: "0", label: String(min).replace(".", ","), count: values.length, share: 1 }];
  const distinct = new Set(values).size;
  if (distinct <= 8 && values.every(Number.isInteger)) {
    return [...new Set(values)].sort((a, b) => a - b).map((v) => ({ id: String(v), label: String(v), count: values.filter((x) => x === v).length, share: share(values.filter((x) => x === v).length, values.length) }));
  }
  // Ganzzahlen (Anzahl, Alter …) in ganzzahlige Klassen: „1–2“, „3–4“ statt „1–2,4“.
  if (values.every(Number.isInteger)) {
    const w = Math.ceil((max - min + 1) / 8);
    const out: CountRow[] = [];
    for (let lo = min; lo <= max; lo += w) {
      const hi = Math.min(lo + w - 1, max);
      const count = values.filter((v) => v >= lo && v <= hi).length;
      out.push({ id: String(lo), label: lo === hi ? String(lo) : `${lo}–${hi}`, count, share: share(count, values.length) });
    }
    return out;
  }
  const n = 8;
  const width = (max - min) / n;
  const fmt = (x: number) => round(x, 1).toLocaleString(engineRegion());
  return Array.from({ length: n }, (_, i) => {
    const lo = min + i * width;
    const hi = i === n - 1 ? max : lo + width;
    const count = values.filter((v) => v >= lo && (i === n - 1 ? v <= hi : v < hi)).length;
    return { id: String(i), label: `${fmt(lo)}–${fmt(hi)}`, count, share: share(count, values.length) };
  });
}

/*
 * Auswertung als Strom: Jede Frage hat einen kleinen Zähler, dem die Antworten nacheinander
 * (zeitlich aufsteigend) übergeben werden. So muss der Server nicht alle Antworten gleichzeitig
 * im Speicher halten. Zahlenwerte werden gesammelt (für Median und Klassen), Texte nur die letzten Beispiele.
 */

interface FieldAcc {
  add(value: unknown, sub: SummaryInput): void;
  result(): FieldSummary;
}

/** Hält nur die letzten `n` Einträge (für Beispiele). */
class Tail<T> {
  private items: T[] = [];
  constructor(private readonly n: number) {}
  push(x: T) {
    this.items.push(x);
    if (this.items.length > this.n * 2) this.items = this.items.slice(-this.n);
  }
  /** Neueste zuerst. */
  newest() {
    return this.items.slice(-this.n).reverse();
  }
}

const bump = (m: Map<string, number>, k: string, by = 1) => m.set(k, (m.get(k) ?? 0) + by);

/** Wortzählung je Antwort (jedes Wort pro Antwort einmal). */
function countWords(counts: Map<string, number>, t: string) {
  const seen = new Set<string>();
  for (const w of t.toLocaleLowerCase("de").match(/[\p{L}][\p{L}\p{N}-]{2,}/gu) ?? []) {
    if (STOPWORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    bump(counts, w);
  }
}

function topWordsOf(counts: Map<string, number>, limit = 12) {
  return [...counts]
    .filter(([, c]) => c > 1)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"))
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

function monthBuckets(byMonth: Map<string, number>, answered: number): CountRow[] {
  const months = [...byMonth.keys()].sort();
  return months.length <= 24 ? months.map((m) => ({ id: m, label: `${m.slice(5, 7)}/${m.slice(0, 4)}`, count: byMonth.get(m)!, share: share(byMonth.get(m)!, answered) })) : [];
}

const topRows = (counts: Map<string, number>, limit: number, answered: number): CountRow[] =>
  [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([id, count]) => ({ id, label: id, count, share: share(count, answered) }));

function fieldAcc(field: Field): FieldAcc {
  const base = { fieldId: field.id, key: field.key, label: plain(field.label) };
  let answered = 0;
  const nonEmpty = (fn: (v: unknown, sub: SummaryInput) => void, always?: (sub: SummaryInput) => void) => (v: unknown, sub: SummaryInput) => {
    always?.(sub);
    if (isEmptyValue(v)) return;
    answered++;
    fn(v, sub);
  };

  switch (field.type) {
    case "single_choice":
    case "dropdown":
    case "multiple_choice": {
      const multiple = field.type === "multiple_choice";
      const counts = new Map<string, number>();
      const other = new Tail<string>(50);
      return {
        add: nonEmpty(
          (v) => {
            for (const id of Array.isArray(v) ? v.map(String) : [toText(v)]) bump(counts, id);
          },
          (sub) => {
            const o = sub.other?.[field.id];
            if (o && o.trim() !== "") other.push(o);
          },
        ),
        result: () => {
          const rows: CountRow[] = field.choices.map((c) => ({ id: c.id, label: c.label, count: counts.get(c.id) ?? 0, share: share(counts.get(c.id) ?? 0, answered) }));
          if ("allowOther" in field && field.allowOther) rows.push({ id: OTHER_CHOICE_ID, label: uiText("Sonstiges"), count: counts.get(OTHER_CHOICE_ID) ?? 0, share: share(counts.get(OTHER_CHOICE_ID) ?? 0, answered) });
          return { kind: "choice", ...base, type: field.type, answered, multiple, rows, otherTexts: other.newest() };
        },
      };
    }
    case "yes_no":
    case "consent": {
      let yes = 0;
      let no = 0;
      return {
        add: nonEmpty((v) => {
          if (v === true) yes++;
          else if (v === false) no++;
        }),
        result: () => {
          const rows: CountRow[] =
            field.type === "yes_no"
              ? [
                  { id: "yes", label: uiText("Ja"), count: yes, share: share(yes, answered) },
                  { id: "no", label: uiText("Nein"), count: no, share: share(no, answered) },
                ]
              : [{ id: "yes", label: uiText("Zugestimmt"), count: yes, share: share(yes, answered) }];
          return { kind: "choice", ...base, type: field.type, answered, multiple: false, rows, otherTexts: [] };
        },
      };
    }
    case "nps":
    case "rating":
    case "scale":
    case "number":
    case "slider":
    case "amount": {
      const nums: number[] = [];
      return {
        add: nonEmpty((v) => {
          const n = field.type === "amount" ? amountValue(v) : typeof v === "number" ? v : null;
          if (n !== null) nums.push(n);
        }),
        result: () => {
          if (field.type === "nps") {
            const promoters = nums.filter((n) => n >= 9).length;
            const detractors = nums.filter((n) => n <= 6).length;
            return {
              kind: "nps",
              ...base,
              type: "nps",
              answered: nums.length,
              rows: levelRows(nums, 0, 10, String),
              stats: stats(nums),
              score: nums.length ? Math.round(((promoters - detractors) / nums.length) * 100) : null,
              promoters,
              passives: nums.length - promoters - detractors,
              detractors,
            };
          }
          if (field.type === "rating" || field.type === "scale") {
            const [from, to] = field.type === "rating" ? [1, field.max] : [field.min, field.max];
            return {
              kind: "scale",
              ...base,
              type: field.type,
              answered: nums.length,
              rows: levelRows(nums, from, to, String),
              stats: stats(nums),
              ...(field.type === "scale" && field.minLabel ? { minLabel: field.minLabel } : {}),
              ...(field.type === "scale" && field.maxLabel ? { maxLabel: field.maxLabel } : {}),
            };
          }
          return { kind: "number", ...base, type: field.type, answered: nums.length, stats: stats(nums), buckets: numberBuckets(nums) };
        },
      };
    }
    case "matrix": {
      const cols = field.columns.map((c) => ({ id: c.id, label: c.label }));
      const acc = field.rows.map(() => ({ counts: cols.map(() => 0), sum: 0, n: 0, answered: 0 }));
      return {
        add: nonEmpty((v) => {
          field.rows.forEach((r, ri) => {
            const cell = (v as Record<string, string | string[]>)[r.id];
            if (cell === undefined) return;
            const a = acc[ri]!;
            a.answered++;
            for (const c of Array.isArray(cell) ? cell : [cell]) {
              const i = cols.findIndex((x) => x.id === c);
              if (i >= 0) {
                a.counts[i]!++;
                a.sum += i + 1;
                a.n++;
              }
            }
          });
        }),
        // Mittelwert der Spaltenposition – sinnvoll bei geordneten Skalen (z. B. „gar nicht … sehr“).
        result: () => ({
          kind: "matrix",
          ...base,
          type: "matrix",
          answered,
          columns: cols,
          rows: field.rows.map((r, ri) => ({ id: r.id, label: r.label, counts: acc[ri]!.counts, answered: acc[ri]!.answered, mean: field.multiple || !acc[ri]!.n ? null : round(acc[ri]!.sum / acc[ri]!.n) })),
        }),
      };
    }
    case "poll": {
      const values: unknown[] = [];
      return {
        add: nonEmpty((v) => void values.push(v)),
        result: () => {
          const t = pollTally(field, values);
          return {
            kind: "poll",
            ...base,
            type: "poll",
            answered: t.answered,
            allowMaybe: field.allowMaybe,
            rows: t.rows.map((r) => ({ id: r.id, label: r.label, ...(r.option.date ? { date: r.option.date } : {}), ...(r.option.start ? { start: r.option.start } : {}), ...(r.option.end ? { end: r.option.end } : {}), optionLabel: r.option.label, yes: r.yes, maybe: r.maybe, no: r.no, score: r.score })),
            best: t.best,
          };
        },
      };
    }
    case "ranking": {
      const acc = field.choices.map(() => ({ sum: 0, n: 0, first: 0 }));
      return {
        add: nonEmpty((v) => {
          field.choices.forEach((c, ci) => {
            const i = (v as string[]).indexOf(c.id);
            if (i < 0) return;
            acc[ci]!.sum += i + 1;
            acc[ci]!.n++;
            if (i === 0) acc[ci]!.first++;
          });
        }),
        result: () => {
          const rows = field.choices.map((c, ci) => ({ id: c.id, label: c.label, meanPosition: acc[ci]!.n ? round(acc[ci]!.sum / acc[ci]!.n) : null, firstPlace: acc[ci]!.first }));
          rows.sort((a, b) => (a.meanPosition ?? Infinity) - (b.meanPosition ?? Infinity));
          return { kind: "ranking", ...base, type: "ranking", answered, rows };
        },
      };
    }
    case "date":
    case "datetime":
    case "time":
    case "date_range": {
      let earliest: string | null = null;
      let latest: string | null = null;
      const byMonth = new Map<string, number>();
      const range = field.type === "date_range";
      return {
        add: nonEmpty((v) => {
          const from = range ? (dateRangeValue(v)?.from ?? "") : toText(v);
          const to = range ? (dateRangeValue(v)?.to ?? "") : from;
          if (range && !from && !to) return;
          if (from || !range) {
            if (earliest === null || from < earliest) earliest = from;
            if (field.type !== "time") bump(byMonth, from.slice(0, 7));
          }
          if (to || !range) {
            if (latest === null || to > latest) latest = to;
          }
        }),
        result: () => ({ kind: "date", ...base, type: field.type, answered, earliest, latest, buckets: monthBuckets(byMonth, answered) }),
      };
    }
    case "group": {
      const perCount = new Map<number, number>();
      let lists = 0;
      let items = 0;
      let max = 0;
      // Jeder Eintrag zählt wie eine eigene Antwort auf die Unterfragen.
      const subs = field.fields.map((f) => ({ f, acc: fieldAcc(f) }));
      return {
        add: (v, sub) => {
          if (!isEmptyValue(v)) answered++;
          if (!Array.isArray(v)) return;
          if (!isEmptyValue(v)) {
            lists++;
            items += v.length;
            max = Math.max(max, v.length);
            perCount.set(v.length, (perCount.get(v.length) ?? 0) + 1);
          }
          for (const e of v as Array<Record<string, unknown>>) {
            const entry: SummaryInput = { createdAt: sub.createdAt, answers: e };
            for (const s of subs) s.acc.add(e[s.f.id], entry);
          }
        },
        result: () => ({
          kind: "group",
          ...base,
          type: "group",
          answered,
          itemLabel: field.itemLabel,
          items,
          perAnswer: max ? Array.from({ length: max }, (_, i) => ({ id: String(i + 1), label: String(i + 1), count: perCount.get(i + 1) ?? 0, share: share(perCount.get(i + 1) ?? 0, lists) })) : [],
          fields: subs.map((s) => s.acc.result()),
        }),
      };
    }
    case "sepa":
      // Bankdaten nicht in die Auswertung – nur die Zahl der Mandate.
      return { add: nonEmpty(() => {}), result: () => ({ kind: "text", ...base, type: field.type, answered, samples: [], topWords: [] }) };
    case "order": {
      // Stückzahlen je Artikel (Anteil = Anteil der Bestellungen mit diesem Artikel)
      const qty = field.items.map(() => 0);
      const orders = field.items.map(() => 0);
      return {
        add: nonEmpty((v) => {
          const q = orderQuantities(field, v);
          field.items.forEach((it, i) => {
            const n = q[it.id] ?? 0;
            qty[i]! += n;
            if (n) orders[i]!++;
          });
        }),
        result: () => ({ kind: "choice", ...base, type: field.type, answered, multiple: true, rows: field.items.map((it, i) => ({ id: it.id, label: it.label, count: qty[i]!, share: share(orders[i]!, answered) })), otherTexts: [] }),
      };
    }
    case "address":
    case "lookup": {
      // Adresse: häufigste Orte; Nachschlagefeld: häufigste Werte aus der Datenquelle.
      const counts = new Map<string, number>();
      return {
        add: nonEmpty((v) => {
          if (field.type === "lookup") bump(counts, toText(v));
          else {
            const a = addressValue(v);
            if (a?.city) bump(counts, a.city);
          }
        }),
        result: () => ({ kind: "choice", ...base, type: field.type, answered, multiple: false, rows: topRows(counts, field.type === "lookup" ? 30 : 20, answered), otherTexts: [] }),
      };
    }
    case "file_upload":
    case "signature": {
      let files = 0;
      return {
        add: nonEmpty((v) => {
          if (Array.isArray(v)) files += v.length;
        }),
        result: () => ({ kind: "files", ...base, type: field.type, answered, files }),
      };
    }
    default: {
      const samples = new Tail<string>(30);
      const words = new Map<string, number>();
      const showWords = field.type === "long_text" || field.type === "short_text";
      return {
        add: nonEmpty((v) => {
          const t = toText(v);
          if (t.trim() === "") return;
          samples.push(t);
          if (showWords) countWords(words, t);
        }),
        result: () => ({ kind: "text", ...base, type: field.type, answered, samples: samples.newest(), topWords: showWords ? topWordsOf(words) : [] }),
      };
    }
  }
}

/** Auswertung schrittweise aufbauen: Antworten zeitlich aufsteigend mit `add` übergeben, am Ende `result`. */
export function createSummary(def: FormDefinition) {
  const fields = indexForm(def).fields.map((f) => ({ f, acc: fieldAcc(f) }));
  const days = new Map<string, number>();
  const hidden = def.hiddenFields.map((h) => ({ name: h.name, counts: new Map<string, number>() }));
  let total = 0;
  return {
    add(sub: SummaryInput) {
      total++;
      bump(days, berlinDay(sub.createdAt));
      for (const h of hidden) {
        const v = sub.hidden?.[h.name];
        if (v) bump(h.counts, v);
      }
      for (const x of fields) x.acc.add(sub.answers[x.f.id], sub);
    },
    result(): FormSummary {
      return {
        total,
        perDay: perDay(days),
        fields: fields.map((x) => x.acc.result()),
        hidden: hidden.map((h) => ({ name: h.name, values: [...h.counts].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([value, count]) => ({ value, count })) })),
      };
    },
  };
}

/** Auswertung aller Fragen eines Formulars. Rein und deterministisch – läuft auf Server und im Browser. */
export function summarize(def: FormDefinition, subs: SummaryInput[]): FormSummary {
  const s = createSummary(def);
  for (const x of subs
    .map((sub) => ({ sub, t: new Date(sub.createdAt).getTime() }))
    .sort((a, b) => a.t - b.t))
    s.add(x.sub);
  return s.result();
}

/**
 * Nur Zusammenfassungen, keine einzelnen Antworten: Freitext-Beispiele und „Sonstiges“-Texte
 * werden entfernt – auch in Unterfragen von Gruppen. Für Personen, die Antworten nicht einzeln sehen dürfen.
 */
export function aggregatesOnly(f: FieldSummary): FieldSummary {
  switch (f.kind) {
    case "text":
      return { ...f, samples: [] };
    case "choice":
      return { ...f, otherTexts: [] };
    case "group":
      return { ...f, fields: f.fields.map(aggregatesOnly) };
    default:
      return f;
  }
}

export function summaryAggregatesOnly<T extends { fields: FieldSummary[] }>(s: T): T {
  return { ...s, fields: s.fields.map(aggregatesOnly) };
}
