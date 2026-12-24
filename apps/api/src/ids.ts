import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789abcdefghijkmnopqrstuvwxyz";

/** Kurze, URL-taugliche IDs (Kleinbuchstaben ohne „l“, 128 Bit ≈ 25 Zeichen). */
export function newId(len = 22): string {
  const bytes = randomBytes(len);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return out;
}

/** Lesbarer Slug für öffentliche Links. */
export function newSlug(): string {
  return newId(10);
}
