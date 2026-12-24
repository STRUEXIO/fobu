import { z } from "zod";
import { Id } from "./common";

export const FileRef = z.object({
  fileId: z.string().min(1),
  name: z.string().max(500),
  size: z.number().int().nonnegative(),
  mimeType: z.string().max(200),
});
export type FileRef = z.infer<typeof FileRef>;

/**
 * Antwortwert je Feldtyp:
 * - Text, E-Mail, Telefon, URL: `string`
 * - Zahl, Bewertung, NPS, Skala, Slider: `number`
 * - Datum `YYYY-MM-DD`, Zeit `HH:MM`, Datum+Zeit `YYYY-MM-DDTHH:MM`: `string`
 * - Einfachauswahl, Dropdown: Choice-ID `string`
 * - Mehrfachauswahl, Ranking (geordnet): `string[]`
 * - Ja/Nein, Einwilligung: `boolean`
 * - Matrix: `{ [rowId]: columnId | columnId[] }`
 * - Datei-Upload, Unterschrift: `FileRef[]`
 * - Wiederholbare Gruppe: `Array<{ [subFieldId]: Wert }>`
 * - Bestellliste: `{ [artikelId]: Menge }`; Adresse/Zeitraum/Terminumfrage: Objekte mit Texten
 */
export const AnswerValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.record(z.string(), z.union([z.string(), z.array(z.string())])),
  // Bestellliste: Artikel → Menge
  z.record(z.string(), z.number().int().min(0).max(100_000)),
  // SEPA-Mandat: Texte plus Zustimmung
  z.object({ holder: z.string().max(140), iban: z.string().max(40), bic: z.string().max(20).optional(), accepted: z.boolean(), reference: z.string().max(35).optional(), date: z.string().max(10).optional() }).strict(),
  z.array(FileRef),
  z.array(z.record(Id, z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]))).max(50),
  z.null(),
]);
export type AnswerValue = z.infer<typeof AnswerValue>;

export const Answers = z.record(Id, AnswerValue);
export type Answers = z.infer<typeof Answers>;

/** Was der Client beim Absenden schickt. */
export const SubmissionInput = z.object({
  answers: Answers,
  other: z.record(Id, z.string().max(10_000)).default({}),
  hidden: z.record(z.string(), z.string().max(2000)).default({}),
  language: z.string().max(10).optional(),
});
export type SubmissionInput = z.infer<typeof SubmissionInput>;
