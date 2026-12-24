import { describe, expect, it } from "vitest";
import { brandPalette, contrast, parseHex, SURFACES } from "../src/lib/brandPalette";

const c = (a: string, b: string | [number, number, number]) => contrast(parseHex(a)!, typeof b === "string" ? parseHex(b)! : b);

describe("Markenfarben je Farbschema", () => {
  // #0f766e war der Fall aus dem Audit (Dunkelmodus 4,08:1); dazu helle, dunkle und kräftige Farben.
  for (const primary of ["#0f766e", "#0b7a75", "#ffd400", "#1d4ed8", "#e11d48", "#111111", "#f5f5f5", "#7c3aed"]) {
    for (const scheme of ["light", "dark"] as const) {
      it(`${primary} im ${scheme === "light" ? "Hell" : "Dunkel"}modus erreicht ≥ 4,5:1`, () => {
        const p = brandPalette(primary, scheme)!;
        const s = SURFACES[scheme];
        expect(c(p.deep, p.tint)).toBeGreaterThanOrEqual(4.5); // aktiver Ordner, Statuschip
        expect(c(p.fobu, s.paper)).toBeGreaterThanOrEqual(4.5); // Akzentschrift auf Papier
        expect(c(p.fobu, s.onAccent)).toBeGreaterThanOrEqual(4.5); // Schrift auf Primärknopf
      });
    }
  }
  it("lehnt ungültige Farben ab", () => {
    expect(brandPalette("rot", "light")).toBeNull();
  });
});
