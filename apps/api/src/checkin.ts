import { randomInt } from "node:crypto";
import qrcode from "qrcode-generator";
import type { Field, FormDefinition } from "@fobu/schema";
import { formatAnswer, indexForm } from "@fobu/engine";

/** Ohne verwechselbare Zeichen (0/O, 1/I/L) – lässt sich zur Not auch vorlesen. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const newCheckinCode = () => Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
export const isCheckinCode = (s: string) => /^[A-HJ-NP-Z2-9]{10}$/.test(s);

const NAME_KEYS = /^(vorname|nachname|name|vor_und_nachname|first_?name|last_?name|teilnehmer|kind)/;

/** Felder, die eine Person benennen: bevorzugt Name-Felder, sonst die ersten Kurztexte. */
export function nameFields(def: FormDefinition): Field[] {
  const fields = indexForm(def).fields;
  const named = fields.filter((f) => f.type === "short_text" && NAME_KEYS.test(f.key));
  return (named.length ? named : fields.filter((f) => f.type === "short_text")).slice(0, 2);
}

export function displayName(def: FormDefinition, answers: Record<string, unknown>): string {
  const parts = nameFields(def)
    .map((f) => answers[f.id])
    .filter((v): v is string => typeof v === "string" && v.trim() !== "");
  return parts.join(" ").trim();
}

/** Gewählte Optionen von Auswahlfragen mit Kontingent oder Termin – z. B. „Samstag, 14. November“. */
export function bookedOptions(def: FormDefinition, answers: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const f of indexForm(def).fields) {
    if (!("choices" in f) || !f.choices.some((c) => c.capacity !== undefined || c.startsAt)) continue;
    if (answers[f.id] !== undefined) out.push(formatAnswer(f, answers[f.id]));
  }
  return out;
}

/** QR-Code als GIF (Base64) – wird in E-Mails als eingebettetes Bild verschickt. */
export function qrGifBase64(text: string): string {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q.createDataURL(6, 4).split(",")[1]!;
}
