import { z } from "zod";

/** Stabile, interne ID (z. B. nanoid). Ändert sich nie, auch wenn Label oder Key geändert werden. */
export const Id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, "Ungültige ID");
export type Id = z.infer<typeof Id>;

/**
 * Sprechender Schlüssel für Export, API, Hidden Fields und Formeln (z. B. `vorname`).
 * Muss mit einem Buchstaben beginnen; nur a–z, 0–9 und Unterstrich.
 */
export const Key = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z][a-z0-9_]*$/, "Key: Kleinbuchstaben, Ziffern, Unterstrich; Start mit Buchstabe");
export type Key = z.infer<typeof Key>;

/**
 * Text mit optionalen Recall-Platzhaltern:
 * `{{field:key}}`, `{{var:name}}`, `{{hidden:name}}`.
 */
export const RichText = z.string().max(20_000);

/** Mehrsprachigkeit: Übersetzungen pro Sprache, Basistext liegt im Feld selbst. */
export const Translations = z.record(z.string().min(2).max(10), z.record(z.string(), z.string()));
