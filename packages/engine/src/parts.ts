import type { Field } from "@fobu/schema";
import { addressValue, dateRangeValue, rangeDays } from "./composite";
import { orderQuantities, orderTotalCents } from "./money";
import { sepaValue } from "./sepa";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (d: string) => DATE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/* ---------------- Aufgeteilte Spalten für Export ---------------- */

/** Felder, deren Antwort im Export in mehrere Spalten zerfällt (Straße, PLZ, Ort … / von, bis). */
export function answerParts(field: Field): Array<{ key: string; label: string }> | null {
  switch (field.type) {
    case "address":
      return [
        { key: "street", label: "Straße" },
        ...(field.line2 ? [{ key: "line2", label: "Adresszusatz" }] : []),
        { key: "zip", label: "PLZ" },
        { key: "city", label: "Ort" },
        ...(field.country !== "hidden" ? [{ key: "country", label: "Land" }] : []),
      ];
    case "sepa":
      return [
        { key: "holder", label: "Kontoinhaber" },
        { key: "iban", label: "IBAN" },
        ...(field.askBic ? [{ key: "bic", label: "BIC" }] : []),
        { key: "reference", label: "Mandatsreferenz" },
        { key: "date", label: "Datum" },
      ];
    case "order":
      return [...field.items.map((it) => ({ key: it.id, label: it.label })), { key: "total", label: "Summe" }];
    case "date_range":
      return [
        { key: "from", label: "von" },
        { key: "to", label: "bis" },
        { key: "days", label: "Tage" },
      ];
    default:
      return null;
  }
}

/** Werte der Teilspalten; Datumsangaben als YYYY-MM-DD (der Export formatiert sie). */
export function answerPartValues(field: Field, value: unknown): Record<string, string | number> {
  if (field.type === "address") {
    const v = addressValue(value);
    if (!v) return {};
    return { street: v.street, line2: v.line2 ?? "", zip: v.zip, city: v.city, country: v.country ?? (field.country !== "hidden" ? field.defaultCountry : "") };
  }
  if (field.type === "sepa") {
    const v = sepaValue(value);
    if (!v) return {};
    return { holder: v.holder, iban: v.iban, bic: v.bic ?? "", reference: v.reference ?? "", date: v.date ?? "" };
  }
  if (field.type === "order") {
    const q = orderQuantities(field, value);
    if (!Object.keys(q).length) return {};
    return { ...q, total: orderTotalCents(field, value) / 100 };
  }
  if (field.type === "date_range") {
    const r = dateRangeValue(value);
    if (!r?.from) return {};
    return { from: r.from, to: r.to, ...(validDay(r.from) && validDay(r.to) ? { days: rangeDays(r) } : {}) };
  }
  return {};
}

