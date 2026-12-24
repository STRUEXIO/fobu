// Erzeugt src/postal-data.ts aus GeoNames-Postleitzahlen (CC BY 4.0, https://www.geonames.org/).
// Aufruf: node scripts/postal-data.mjs <Ordner mit DE.txt, AT.txt, CH.txt>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2];
if (!dir) throw new Error("Ordner mit DE.txt/AT.txt/CH.txt angeben");
// Großkunden-Postleitzahlen (Firmen, Behörden) sind keine Orte.
const NOT_A_PLACE = /GmbH|\bAG\b|\bKG\b|\bSE\b|e\.\s?V\.|Vertrieb|Versicherung|Versand|Bank|Sparkasse|Kasse\b|Rundfunk|Landesfunkhaus|Fernsehen|Postbank|Telekom|Finanzamt|Bundes|Ministerium|Universität|Hochschule|Postfach|Großkunde|Verlag|Service|Zentrale|Verwaltung|Stadtwerke|Lotto|Messe|Klinik|Krankenhaus|\bHUK\b|\bAOK\b|\bDAK\b|\bBKK\b|\bIKK\b|Allianz|Volkswagen|Daimler|Siemens|Bosch|\bBMW\b|Behörde|Amt für|Landesamt|Landratsamt|Polizei|Agentur|Generali|Signal Iduna|Debeka|Bertelsmann|Springer|\bZDF\b|\bARD\b|\bSWR\b|\bWDR\b|\bNDR\b|\bMDR\b/i;
const out = {};
for (const cc of ["DE", "AT", "CH"]) {
  const map = new Map();
  for (const line of readFileSync(join(dir, `${cc}.txt`), "utf8").split("\n")) {
    const [, zip, place] = line.split("\t");
    if (!zip || !place || NOT_A_PLACE.test(place)) continue;
    const list = map.get(zip) ?? [];
    if (!list.includes(place)) list.push(place);
    map.set(zip, list);
  }
  out[cc] = [...map].sort((a, b) => a[0].localeCompare(b[0])).map(([z, p]) => `${z}=${p.join(";")}`).join("\n");
}
writeFileSync(
  new URL("../src/postal-data.ts", import.meta.url),
  `/* Erzeugt von scripts/postal-data.mjs – Daten: GeoNames (CC BY 4.0, https://www.geonames.org/). Nicht von Hand ändern. */\n` +
    `export const POSTAL: Record<"DE" | "AT" | "CH", string> = ${JSON.stringify(out)};\n`,
);
console.log(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.split("\n").length])));
