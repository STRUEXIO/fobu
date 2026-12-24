import { type FormDefinition, SubmissionInput } from "@fobu/schema";
import { checkSubmission, type SubmissionResult } from "./submission";

/**
 * Serverseitige Prüfung einer rohen Einreichung: Struktur per zod, dann Inhalt per `checkSubmission`.
 * Eigenes Modul, damit der Browser-Renderer zod nicht mitlädt.
 */
export function validateSubmission(def: FormDefinition, rawInput: unknown): SubmissionResult {
  const parsed = SubmissionInput.safeParse(rawInput);
  if (!parsed.success) return { ok: false, errors: {}, formErrors: ["Ungültiges Datenformat der Einreichung."] };
  return checkSubmission(def, parsed.data);
}

export type { SubmissionInput };
