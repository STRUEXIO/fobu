const ALPHABET = "abcdefghijkmnopqrstuvwxyz0123456789";

export function shortId(len = 10): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

const UMLAUTS: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss", Ä: "ae", Ö: "oe", Ü: "ue" };

/** „Wie heißt du?“ → `wie_heisst_du` – passend zum Key-Schema (a–z, 0–9, _; Start mit Buchstabe). */
export function slugifyKey(label: string, fallback = "feld"): string {
  const base = label
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/[äöüßÄÖÜ]/g, (c) => UMLAUTS[c] ?? c)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40)
    .replace(/_+$/, "");
  const key = /^[a-z]/.test(base) ? base : base ? `f_${base}` : fallback;
  return key;
}

export function uniqueKey(wanted: string, taken: Set<string>): string {
  if (!taken.has(wanted)) return wanted;
  for (let i = 2; ; i++) if (!taken.has(`${wanted}_${i}`)) return `${wanted}_${i}`;
}
