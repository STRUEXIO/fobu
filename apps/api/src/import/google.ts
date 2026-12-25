import { uiText, uiRegion } from "../uiLanguage";
import type { FormSpec, SpecField } from "../ai/generate";
import { HttpError } from "../services";
import type { ImportResult } from "./text";

/*
 * Google Forms veröffentlicht die Formularstruktur in der Seite als `FB_PUBLIC_LOAD_DATA_`.
 * Wir lesen nur diese öffentlichen Daten (kein Login, keine Antworten) und bauen daraus eine Spezifikation.
 * Aufbau (inoffiziell, daher defensiv): data[1][1] = Elemente, data[1][0] = Beschreibung, data[1][8] / data[3] = Titel.
 * Element: [id, Titel, Beschreibung, Typ, Eingaben[], …]; Eingabe: [entryId, Optionen[[Text]], Pflicht(1/0), Skalenbeschriftungen, …].
 */

type Json = unknown;
const arr = (v: Json): Json[] => (Array.isArray(v) ? v : []);
const str = (v: Json): string => (typeof v === "string" ? v.trim() : "");

/** Google-Typnummern */
const T = { SHORT: 0, PARAGRAPH: 1, RADIO: 2, DROPDOWN: 3, CHECKBOX: 4, SCALE: 5, TEXT: 6, GRID: 7, SECTION: 8, DATE: 9, TIME: 10, IMAGE: 11, VIDEO: 12, UPLOAD: 13, RATING: 18 } as const;

export function extractLoadData(html: string): Json {
  const m = /FB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/.exec(html);
  if (!m) throw new HttpError(422, uiText("Keine Formulardaten gefunden. Ist das Formular öffentlich (ohne Google-Anmeldung) erreichbar?"));
  try {
    return JSON.parse(m[1]!);
  } catch {
    throw new HttpError(422, uiText("Die Formulardaten von Google konnten nicht gelesen werden."));
  }
}

export function googleToSpec(data: Json): ImportResult {
  const warnings: string[] = [];
  const root = arr(arr(data)[1]);
  const items = arr(root[1]);
  const title = str(root[8]) || str(arr(data)[3]) || uiText("Importiertes Google-Formular");
  const description = str(root[0]);
  const spec: FormSpec = { title, ...(description ? { description } : {}), pages: [{ fields: [] }], ending: { title: uiText("Danke!") } };
  let page = spec.pages[0]!;

  for (const raw of items) {
    const it = arr(raw);
    const label = str(it[1]);
    const desc = str(it[2]);
    const type = it[3];
    const inputs = arr(it[4]);
    const first = arr(inputs[0]);
    const required = first[2] === 1 || first[2] === true;
    const options = arr(first[1])
      .map((o) => str(arr(o)[0]))
      .filter((o) => o !== "");
    // Option mit leerem Text + Kennzeichen = „Sonstiges“
    const hasOther = arr(first[1]).some((o) => arr(o)[4] === 1);
    const base = { label, required, ...(desc ? { description: desc } : {}) };
    const push = (f: SpecField) => page.fields.push(f);

    switch (type) {
      case T.SHORT:
        push({ ...base, type: /e-?mail/i.test(label) ? "email" : "short_text" });
        break;
      case T.PARAGRAPH:
        push({ ...base, type: "long_text" });
        break;
      case T.RADIO:
      case T.DROPDOWN:
      case T.CHECKBOX:
        if (!options.length) {
          warnings.push(uiText("„{0}“ ohne Optionen übersprungen.", label));
          break;
        }
        push({ ...base, type: type === T.CHECKBOX ? "multiple_choice" : type === T.DROPDOWN ? "dropdown" : "single_choice", choices: options.map((l) => ({ label: l })), ...(hasOther ? { allowOther: true } : {}) });
        break;
      case T.SCALE: {
        const nums = options.map(Number).filter((n) => Number.isFinite(n));
        const labels = arr(first[3]);
        push({
          ...base,
          type: "scale",
          min: nums[0] === 0 ? 0 : 1,
          max: Math.max(2, Math.min(10, nums.at(-1) ?? 5)),
          ...(str(labels[0]) ? { minLabel: str(labels[0]) } : {}),
          ...(str(labels[1]) ? { maxLabel: str(labels[1]) } : {}),
        });
        break;
      }
      case T.RATING:
        push({ ...base, type: "rating", max: Math.max(3, Math.min(10, options.length || 5)) });
        break;
      case T.GRID: {
        const rows = inputs.map((r) => str(arr(arr(r)[3])[0])).filter(Boolean);
        const cols = arr(first[1])
          .map((o) => str(arr(o)[0]))
          .filter(Boolean);
        if (rows.length && cols.length >= 2) {
          push({ ...base, type: "matrix", choices: rows.map((l) => ({ label: l })), columns: cols });
          if (arr(first[11])[0] === 1) warnings.push(uiText("„{0}“: Kästchenraster als Einfachauswahl-Matrix übernommen.", label));
        } else warnings.push(uiText("Raster „{0}“ übersprungen.", label));
        break;
      }
      case T.TEXT:
        if (label) push({ type: "heading", label });
        if (desc) push({ type: "paragraph", label: desc });
        break;
      case T.SECTION:
        page = { ...(label ? { title: label } : {}), fields: desc ? [{ type: "paragraph", label: desc }] : [] };
        spec.pages.push(page);
        break;
      case T.DATE:
        push({ ...base, type: "date" });
        break;
      case T.TIME:
        push({ ...base, type: "time" });
        break;
      case T.UPLOAD:
        push({ ...base, type: "file_upload" });
        warnings.push(uiText("„{0}“: Datei-Upload übernommen – erlaubte Dateitypen und Größe bitte prüfen.", label));
        break;
      case T.IMAGE:
      case T.VIDEO:
        warnings.push(uiText("Bild/Video „{0}“ nicht übernommen – bitte bei Bedarf neu einfügen.", label || uiText("ohne Titel")));
        break;
      default:
        if (label) warnings.push(uiText("„{0}“: unbekannter Fragetyp ({1}) – übersprungen.", label, String(type)));
    }
  }
  spec.pages = spec.pages.filter((p) => p.fields.length);
  if (!spec.pages.length) spec.pages = [{ fields: [] }];
  warnings.push(uiText("Logik (Abschnittssprünge) und Design werden nicht übernommen."));
  return { spec, warnings };
}

/** Nur echte Google-Formular-Adressen; Kurzlinks werden aufgelöst, aber nur innerhalb von Google. */
export async function fetchGoogleForm(url: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  let target: URL;
  try {
    target = new URL(url.trim());
  } catch {
    throw new HttpError(400, uiText("Ungültige Adresse"));
  }
  for (let hop = 0; hop < 4; hop++) {
    const okHost = target.protocol === "https:" && (target.hostname === "docs.google.com" || target.hostname === "forms.gle");
    if (!okHost) throw new HttpError(400, uiText("Bitte den Link zu einem Google-Formular angeben (docs.google.com/forms/… oder forms.gle/…)."));
    if (target.hostname === "docs.google.com" && !target.pathname.startsWith("/forms/")) throw new HttpError(400, uiText("Das ist kein Google-Formular-Link."));
    if (target.hostname === "docs.google.com" && /\/edit$/.test(target.pathname)) target.pathname = target.pathname.replace(/\/edit$/, "/viewform");
    const res = await fetchImpl(target.toString(), { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { "accept-language": uiRegion(), "user-agent": "Mozilla/5.0 Fobu-Import" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      target = new URL(res.headers.get("location")!, target);
      continue;
    }
    if (!res.ok) throw new HttpError(422, uiText("Google antwortet mit HTTP {0}. Ist das Formular öffentlich?", res.status));
    const text = await res.text();
    if (text.length > 5_000_000) throw new HttpError(413, uiText("Formularseite zu groß"));
    return text;
  }
  throw new HttpError(422, uiText("Zu viele Weiterleitungen"));
}
