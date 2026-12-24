import { describe, expect, it } from "vitest";
import { answerPartValues, cleanAnswer, formatAnswer, mandateReference, mandateText, maskIban, validateAnswer, validCreditorId } from "../src";

const sepa = { id: "s", key: "lastschrift", type: "sepa" as const, label: "Lastschrift", required: true, creditorName: "linde e.V.", creditorId: "DE98ZZZ09999999999", recurring: true, askBic: false };
const ok = { holder: "Ada Lovelace", iban: "de89 3704 0044 0532 0130 00", accepted: true };

describe("SEPA-Mandat", () => {
  it("prüft Kontoinhaber, IBAN-Prüfsumme und Zustimmung", () => {
    expect(validateAnswer(sepa, cleanAnswer(sepa, ok))).toEqual([]);
    expect(validateAnswer(sepa, { ...ok, iban: "DE89370400440532013001" })[0]!.code).toBe("invalid_iban");
    expect(validateAnswer(sepa, { ...ok, holder: "" })[0]!.code).toBe("incomplete_sepa");
    expect(validateAnswer(sepa, { ...ok, accepted: false })[0]!.code).toBe("consent_required");
    expect(validateAnswer({ ...sepa, askBic: true }, { ...ok, bic: "COBA" })[0]!.code).toBe("invalid_bic");
  });

  it("Referenz und Datum nie vom Browser, Darstellung und Spalten", () => {
    const v = cleanAnswer(sepa, { ...ok, reference: "GEFAELSCHT", date: "2000-01-01" }) as Record<string, unknown>;
    expect(v).toEqual({ holder: "Ada Lovelace", iban: "DE89370400440532013000", accepted: true });
    const stored = { ...v, reference: mandateReference("ab12cd34"), date: "2026-10-08" };
    expect(formatAnswer(sepa, stored)).toBe("Ada Lovelace, DE89 3704 0044 0532 0130 00, Mandatsreferenz FOBU-AB12CD34, erteilt am 08.10.2026");
    expect(maskIban("DE89370400440532013000")).toBe("DE89 •••• •••• •••• •••• 00");
    expect(answerPartValues(sepa, stored)).toMatchObject({ iban: "DE89370400440532013000", reference: "FOBU-AB12CD34" });
  });

  it("Gläubiger-ID und Mandatstext", () => {
    expect(validCreditorId("DE98ZZZ09999999999")).toBe(true);
    expect(validCreditorId("DE99ZZZ09999999999")).toBe(false);
    expect(mandateText(sepa)).toContain("Ich ermächtige linde e.V., Zahlungen von meinem Konto mittels Lastschrift einzuziehen.");
    expect(mandateText({ ...sepa, recurring: false })).toContain("eine Zahlung");
  });
});
