/*
 * Aus einer Markenfarbe abgeleitete Farbpaare für Hell- und Dunkelmodus.
 * Jedes Paar wird gegen WCAG 2.x geprüft (≥ 4,5:1 für normale Schrift) und so lange aufgehellt bzw.
 * abgedunkelt, bis es reicht – die Markenfarbe bleibt erkennbar, Kontraste sind aber garantiert.
 */

type Rgb = [number, number, number];

export interface BrandPalette {
  /** Akzent: Primärknöpfe (mit `text-white` bzw. dunkler Schrift im Dunkelmodus), Links, Fokus. */
  fobu: string;
  /** Kräftige Schriftfarbe auf `tint` (aktiver Ordner, Statuschips). */
  deep: string;
  /** Zarte Hintergrundfläche. */
  tint: string;
}

const MIN = 4.5;

export function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

export const toHex = (c: Rgb) => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;

const lin = (v: number) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
export const luminance = (c: Rgb) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
export function contrast(a: Rgb, b: Rgb) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
/** `t` = Anteil von `b` (0 … 1). */
export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Schiebt `c` schrittweise Richtung `towards`, bis der Kontrast zu allen `against` reicht. */
function ensure(c: Rgb, towards: Rgb, against: Rgb[], min = MIN): Rgb {
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const cand = mix(c, towards, t);
    if (against.every((bg) => contrast(cand, bg) >= min)) return cand;
  }
  return towards;
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** Muss zu den Flächenfarben in index.css passen. */
export const SURFACES = {
  light: { paper: WHITE, desk: parseHex("#eceef2")!, onAccent: WHITE },
  dark: { paper: parseHex("#181b22")!, desk: parseHex("#0e1014")!, onAccent: parseHex("#0b1110")! },
};

export function brandPalette(primary: string, scheme: "light" | "dark"): BrandPalette | null {
  const base = parseHex(primary);
  if (!base) return null;
  const s = SURFACES[scheme];
  const toward = scheme === "light" ? BLACK : WHITE;
  // Akzent: lesbar als Schrift auf Papier/Schreibtisch und mit der Knopfschrift darauf.
  const fobu = ensure(base, toward, [s.paper, s.desk, s.onAccent]);
  const tint = mix(fobu, s.paper, scheme === "light" ? 0.87 : 0.82);
  const deep = ensure(mix(fobu, toward, scheme === "light" ? 0.22 : 0.35), toward, [tint, s.paper]);
  return { fobu: toHex(fobu), deep: toHex(deep), tint: toHex(tint) };
}
