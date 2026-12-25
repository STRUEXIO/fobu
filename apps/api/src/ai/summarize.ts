import { uiText, uiRegion } from "../uiLanguage";
import type { AiClient } from "./client";

/*
 * Freitext-Antworten zu Themen bündeln. Vor dem Versand werden Kontaktdaten geschwärzt;
 * Zitate werden gegen die Originaltexte geprüft, damit die KI nichts „zitiert“, was niemand geschrieben hat.
 */

export interface Theme {
  title: string;
  description: string;
  /** Wie viele Antworten das Thema ansprechen (laut KI, gedeckelt auf die Gesamtzahl). */
  count: number;
  tone: "positiv" | "negativ" | "gemischt" | "neutral";
  quotes: string[];
}

export interface TextSummary {
  overview: string;
  themes: Theme[];
  analysed: number;
  total: number;
}

const SCHEMA = {
  type: "object",
  required: ["overview", "themes"],
  properties: {
    overview: { type: "string", description: "2–3 Sätze Gesamtbild, sachlich, ohne Wertung der Personen" },
    themes: {
      type: "array",
      maxItems: 8,
      items: {
        type: "object",
        required: ["title", "description", "count", "tone", "quotes"],
        properties: {
          title: { type: "string", description: "Kurzer Name des Themas (2–5 Wörter)" },
          description: { type: "string", description: "Ein Satz, was dazu gesagt wird" },
          count: { type: "integer", minimum: 1, description: "Anzahl der Antworten, die das Thema ansprechen" },
          tone: { type: "string", enum: ["positiv", "negativ", "gemischt", "neutral"] },
          quotes: { type: "array", maxItems: 3, items: { type: "string" }, description: "Wörtliche Ausschnitte aus Antworten (exakt kopiert, höchstens 20 Wörter)" },
        },
      },
    },
  },
} as const;

/** Kontaktdaten und lange Zahlenfolgen schwärzen – gehen nicht an die KI. */
export function redact(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[E-Mail]")
    .replace(/https?:\/\/\S+/g, "[Link]")
    .replace(/(\+?\d[\d\s/().-]{6,}\d)/g, "[Nummer]")
    .replace(/\bDE\d{2}[\d\s]{12,30}\b/gi, "[IBAN]");
}

const norm = (s: string) => s.toLowerCase().replace(/[„“"'»«]/g, "").replace(/\s+/g, " ").trim();

export async function summarizeTexts(ai: AiClient, opts: { question: string; texts: string[]; context?: string }): Promise<TextSummary> {
  const all = opts.texts.map((t) => t.trim()).filter(Boolean);
  // Neueste zuerst, gedeckelt: hält Kosten und Antwortzeit planbar.
  const picked = all.slice(0, 400).map((t) => redact(t).slice(0, 1200));
  if (picked.length === 0) return { overview: uiText("Keine Antworten im gewählten Zeitraum."), themes: [], analysed: 0, total: 0 };
  const list = picked.map((t, i) => `[${i + 1}] ${t.replace(/\n+/g, " ")}`).join("\n");
  const res = await ai.tool<{ overview: string; themes: Theme[] }>({
    system:
      "Du wertest offene Antworten aus Feedback- und Umfrageformularen eines gemeinnützigen MINT-Bildungsträgers aus. Bündle die Antworten zu den wichtigsten Themen (höchstens 8, nach Häufigkeit sortiert). Sei sachlich und konkret, erfinde nichts. Zitate müssen wörtlich aus den Antworten stammen. " + (uiRegion() === "en-GB" ? "Write the report in English. Keep quotes in the original language." : "Schreibe auf Deutsch."),
    user: `Frage: ${opts.question}\n${opts.context ? `Kontext: ${opts.context}\n` : ""}Anzahl Antworten: ${picked.length}\n\nAntworten:\n${list}`,
    toolName: "themen_melden",
    description: "Meldet die erkannten Themen der Antworten.",
    schema: SCHEMA as unknown as Record<string, unknown>,
    maxTokens: 4000,
  });
  const corpus = picked.map(norm);
  const themes = (res.themes ?? []).slice(0, 8).map((t) => ({
    title: String(t.title ?? "").slice(0, 80),
    description: String(t.description ?? "").slice(0, 400),
    count: Math.min(picked.length, Math.max(1, Math.round(Number(t.count) || 1))),
    tone: (["positiv", "negativ", "gemischt", "neutral"] as const).includes(t.tone) ? t.tone : "neutral",
    // Nur Zitate behalten, die wirklich (sinngemäß normalisiert) in einer Antwort stehen.
    quotes: (t.quotes ?? []).map((q) => String(q).trim()).filter((q) => q.length > 3 && corpus.some((c) => c.includes(norm(q)))).slice(0, 3),
  }));
  return { overview: String(res.overview ?? "").slice(0, 1000), themes, analysed: picked.length, total: all.length };
}
