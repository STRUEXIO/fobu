import type { Field, FormDefinition } from "@fobu/schema";
import { indexForm } from "./form-index";

/** Feldtypen, die in der Live-Abstimmung gestellt werden können. */
export const LIVE_TYPES = new Set<Field["type"]>(["single_choice", "multiple_choice", "dropdown", "yes_no", "rating", "scale", "nps", "slider", "number", "short_text", "long_text"]);

export const isLiveEnabled = (def: FormDefinition) => def.settings.live?.enabled === true;
/** Quiz = Punkte zählen ist eingeschaltet. */
export const isLiveQuiz = (def: FormDefinition) => isLiveEnabled(def) && def.scoring.enabled;

/** Fragen der Live-Abstimmung in Reihenfolge (nur oberste Ebene, nur geeignete Typen). */
export function liveQuestions(def: FormDefinition): Field[] {
  return indexForm(def).fields.filter((f) => LIVE_TYPES.has(f.type) && !f.visibleIf && def.pages.some((p) => p.blocks.some((b) => b.id === f.id)));
}

/** Richtige Optionen einer Quizfrage (Punkte > 0). Leer = keine Wertung. */
export function correctChoices(field: Field): string[] {
  return "choices" in field ? field.choices.filter((c) => (c.points ?? 0) > 0).map((c) => c.id) : [];
}

/** Ist die Antwort richtig? Einfachauswahl: eine richtige Option; Mehrfachauswahl: genau die richtigen. */
export function isCorrect(field: Field, value: unknown): boolean | null {
  const right = correctChoices(field);
  if (!right.length) return null;
  const picked = Array.isArray(value) ? value.map(String) : typeof value === "string" ? [value] : [];
  if (field.type === "multiple_choice") return picked.length === right.length && picked.every((p) => right.includes(p));
  return picked.length === 1 && right.includes(picked[0]!);
}

/** Punkte: 500 für richtig plus bis zu 500 für Schnelligkeit. */
export function quizPoints(correct: boolean, elapsedMs: number, limitMs: number): number {
  if (!correct) return 0;
  const speed = Math.max(0, Math.min(1, 1 - elapsedMs / Math.max(1, limitMs)));
  return Math.round(500 + 500 * speed);
}

const STOP = new Set("und oder aber auch der die das den dem des ein eine einer eines einem einen ich du er sie es wir ihr mir mich dir dich uns euch mein meine ist sind war bin wird hat haben nicht kein keine noch nur sehr mehr viel mit von zu zum zur im in an am auf aus bei für über nach vor um als wie was da so ja mal gut etwas alles dann the and to of a is it for".split(" "));

/**
 * Wortwolke: kurze Antworten (bis drei Wörter) zählen als Ganzes („3D-Druck“, „Roboter bauen“),
 * längere werden in Wörter zerlegt. Groß-/Kleinschreibung wird zusammengefasst; die häufigste Schreibweise bleibt.
 */
export function wordCloud(texts: string[], limit = 40): Array<{ text: string; count: number }> {
  const counts = new Map<string, { count: number; forms: Map<string, number> }>();
  const add = (raw: string) => {
    const t = raw.trim().replace(/[.!?,;:]+$/, "");
    if (t.length < 2) return;
    const k = t.toLocaleLowerCase("de");
    if (STOP.has(k)) return;
    const e = counts.get(k) ?? { count: 0, forms: new Map() };
    e.count++;
    e.forms.set(t, (e.forms.get(t) ?? 0) + 1);
    counts.set(k, e);
  };
  for (const text of texts) {
    const clean = text.trim();
    if (!clean) continue;
    const words = clean.split(/\s+/);
    if (words.length <= 3 && clean.length <= 40) add(clean);
    else {
      const seen = new Set<string>();
      for (const w of clean.match(/[\p{L}][\p{L}\p{N}-]{2,}/gu) ?? []) {
        const k = w.toLocaleLowerCase("de");
        if (seen.has(k)) continue;
        seen.add(k);
        add(w);
      }
    }
  }
  return [...counts.values()]
    .map((e) => ({ text: [...e.forms].sort((a, b) => b[1] - a[1])[0]![0], count: e.count }))
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "de"))
    .slice(0, limit);
}

/** Zustand einer Live-Sitzung, wie ihn Teilnehmende und Beamer sehen. */
export interface LiveState {
  sessionId: string;
  status: "lobby" | "question" | "reveal" | "ended";
  pacing: "presenter" | "self";
  quiz: boolean;
  /** Index in liveQuestions (−1 = Lobby). */
  index: number;
  total: number;
  fieldId: string | null;
  /** Restzeit in ms (Quiz oder Umfrage mit Zeitlimit, laufende Frage). */
  remainingMs: number | null;
  timeLimitMs: number | null;
  participants: number;
  /** Ergebnisse am Beamer: zeigen, verpixelt oder ausgeblendet (gilt für die ganze Runde, bis umgeschaltet wird). */
  resultsView: "show" | "blur" | "hide";
}

/**
 * Siegertreppchen einer Umfrage: Plätze 1–3 nach Stimmen (ohne Optionen mit 0 Stimmen).
 * Gleich viele Stimmen teilen sich den Platz, der nächste Platz folgt direkt (1, 1, 2, 3).
 */
export function podiumPlaces(rows: ReadonlyArray<{ id: string; label: string; count: number }>) {
  const places: Array<{ rank: number; count: number; labels: string[] }> = [];
  for (const r of [...rows].filter((x) => x.count > 0).sort((a, b) => b.count - a.count)) {
    const last = places[places.length - 1];
    if (last && last.count === r.count) last.labels.push(r.label);
    else if (places.length < 3) places.push({ rank: places.length + 1, count: r.count, labels: [r.label] });
    else break;
  }
  return places;
}
