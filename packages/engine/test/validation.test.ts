import { describe, expect, it } from "vitest";
import { type Field, Field as FieldSchema, OTHER_CHOICE_ID } from "@fobu/schema";
import { capacityClaims, validateAnswer, validatePage, validateSubmission } from "../src";
import { registration } from "./fixtures";

const field = (f: Record<string, unknown>): Field => FieldSchema.parse({ id: "f", key: "f", label: "F", ...f });
const codes = (f: Field, v: unknown, other?: string) => validateAnswer(f, v, other).map((i) => i.code);

describe("validateAnswer", () => {
  it("prüft Pflichtfelder", () => {
    expect(codes(field({ type: "short_text", required: true }), "  ")).toEqual(["required"]);
    expect(codes(field({ type: "short_text" }), "")).toEqual([]);
    expect(codes(field({ type: "consent", required: true, consentText: "x" }), false)).toEqual(["consent_required"]);
  });

  it("prüft Text, E-Mail, Telefon, URL", () => {
    expect(codes(field({ type: "short_text", maxLength: 3 }), "abcd")).toEqual(["too_long"]);
    expect(codes(field({ type: "email" }), "ada@example.de")).toEqual([]);
    expect(codes(field({ type: "email" }), "ada@example")).toEqual(["invalid_email"]);
    expect(codes(field({ type: "phone" }), "+49 6271 / 123-45")).toEqual([]);
    expect(codes(field({ type: "phone" }), "12")).toEqual(["invalid_phone"]);
    expect(codes(field({ type: "url" }), "team.example.org")).toEqual([]);
    expect(codes(field({ type: "url" }), "javascript:alert(1)")).toEqual(["invalid_url"]);
  });

  it("prüft Zahlen, Skalen und Slider", () => {
    expect(codes(field({ type: "number", min: 1, max: 10 }), 11)).toEqual(["too_large"]);
    expect(codes(field({ type: "number" }), 1.5)).toEqual(["too_many_decimals"]);
    expect(codes(field({ type: "number", decimals: 2 }), 1.25)).toEqual([]);
    expect(codes(field({ type: "nps" }), 10)).toEqual([]);
    expect(codes(field({ type: "nps" }), 11)).toEqual(["too_large"]);
    expect(codes(field({ type: "rating", max: 5 }), 0)).toEqual(["too_small"]);
    expect(codes(field({ type: "slider", min: 0, max: 100, step: 5 }), 7)).toEqual(["invalid_number"]);
  });

  it("prüft Datum und Zeit", () => {
    expect(codes(field({ type: "date" }), "2026-02-30")).toEqual(["invalid_date"]);
    expect(codes(field({ type: "date", minDate: "2026-01-01" }), "2025-12-31")).toEqual(["date_too_early"]);
    expect(codes(field({ type: "time" }), "24:00")).toEqual(["invalid_time"]);
    expect(codes(field({ type: "datetime" }), "2026-10-06T18:30")).toEqual([]);
  });

  it("prüft Auswahlfelder inkl. „Sonstiges“", () => {
    const mc = field({ type: "multiple_choice", allowOther: true, maxSelected: 2, choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }] });
    expect(codes(mc, ["a", "x"])).toEqual(["invalid_choice"]);
    expect(codes(mc, ["a", "a"])).toEqual(["duplicate_choice"]);
    expect(codes(mc, ["a", "b", "c"])).toEqual(["too_many_selected"]);
    expect(codes(mc, [OTHER_CHOICE_ID])).toEqual(["other_text_required"]);
    expect(codes(mc, [OTHER_CHOICE_ID], "Glutenfrei")).toEqual([]);
    const rk = field({ type: "ranking", choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    expect(codes(rk, ["a"])).toEqual(["incomplete_ranking"]);
  });

  it("prüft Matrix und Dateien", () => {
    const mx = field({ type: "matrix", required: true, rows: [{ id: "r1", label: "R1" }, { id: "r2", label: "R2" }], columns: [{ id: "c1", label: "1" }, { id: "c2", label: "2" }] });
    expect(codes(mx, { r1: "c1" })).toEqual(["incomplete_matrix"]);
    expect(codes(mx, { r1: "c1", r2: "c2" })).toEqual([]);
    expect(codes(mx, { r1: ["c1"], r2: "c2" })).toEqual(["invalid_type"]);
    const up = field({ type: "file_upload", maxSizeMb: 1, accept: [".pdf", "image/*"] });
    expect(codes(up, [{ fileId: "1", name: "cv.pdf", size: 1000, mimeType: "application/pdf" }])).toEqual([]);
    expect(codes(up, [{ fileId: "1", name: "a.exe", size: 1000, mimeType: "application/x-msdownload" }])).toEqual(["invalid_file_type"]);
    expect(codes(up, [{ fileId: "1", name: "a.png", size: 2_000_000, mimeType: "image/png" }])).toEqual(["file_too_large"]);
  });
});

describe("validateSubmission", () => {
  const valid = {
    answers: { f_vorname: "Ada", f_email: "ada@example.de", f_geburt: "2012-05-20", f_termin: "c_sa", f_begleitung: false, f_essen: [OTHER_CHOICE_ID], f_consent: true, f_unbekannt: "x" },
    other: { f_essen: "Laktosefrei", f_vorname: "ignorieren" },
    hidden: { quelle: "newsletter" },
  };

  it("akzeptiert gültige Einreichungen und bereinigt sie", () => {
    const res = validateSubmission(registration, valid);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.answers).not.toHaveProperty("f_unbekannt");
    expect(res.data.other).toEqual({ f_essen: "Laktosefrei" });
    expect(res.data.variables.preis).toBe(25);
    expect(res.data.endingId).toBe("e_danke");
    expect(res.data.redirectUrl).toBe("https://example.org/danke?name=Ada&q=newsletter");
  });

  it("verlangt nur sichtbare Pflichtfelder", () => {
    const res = validateSubmission(registration, { ...valid, answers: { ...valid.answers, f_begleitung: true } });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(Object.keys(res.errors)).toEqual(["f_begleit_name"]);
    expect(res.firstInvalidPageId).toBe("p_person");
  });

  it("lehnt kaputte Eingaben ab", () => {
    expect(validateSubmission(registration, { answers: "nope" }).ok).toBe(false);
    expect(validateSubmission(registration, null).ok).toBe(false);
  });

  it("validiert einzelne Seiten", () => {
    expect(Object.keys(validatePage(registration, "p_person", { answers: { f_vorname: "Ada" } }))).toEqual(["f_email", "f_geburt", "f_termin"]);
  });

  it("liefert Kontingent-Ansprüche", () => {
    expect(capacityClaims(registration, { f_termin: "c_sa" })).toEqual([{ fieldId: "f_termin", choiceId: "c_sa", capacity: 12 }]);
  });
});
