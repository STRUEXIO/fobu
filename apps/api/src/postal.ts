import type { Hono, MiddlewareHandler } from "hono";
import { POSTAL } from "./postal-data";

/** PLZ → Orte (DE, AT, CH). Daten: GeoNames, CC BY 4.0 (https://www.geonames.org/). */
type Country = keyof typeof POSTAL;
const cache = new Map<Country, Map<string, string[]>>();

function table(cc: Country) {
  let t = cache.get(cc);
  if (!t) {
    t = new Map(POSTAL[cc].split("\n").map((l) => {
      const [zip, places] = l.split("=") as [string, string];
      return [zip, places.split(";")];
    }));
    cache.set(cc, t);
  }
  return t;
}

export function placesFor(country: string, zip: string): string[] {
  const cc = country.toUpperCase();
  if (!(cc in POSTAL)) return [];
  return table(cc as Country).get(zip.trim()) ?? [];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerPostalRoutes(pub: Hono<any>, d: { rateLimited: MiddlewareHandler }) {
  pub.get("/postal/:country/:zip", d.rateLimited, (c) => {
    const zip = c.req.param("zip");
    if (!/^[0-9]{4,5}$/.test(zip)) return c.json({ places: [] });
    c.header("Cache-Control", "public, max-age=604800");
    return c.json({ places: placesFor(c.req.param("country"), zip).slice(0, 12) });
  });
}
