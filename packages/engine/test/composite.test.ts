import { describe, expect, it } from "vitest";
import { answerPartValues, cleanAnswer, formatAnswer, validateAnswer } from "../src";

const address = { id: "a", key: "adresse", type: "address" as const, label: "Adresse", required: true, line2: true, country: "optional" as const, defaultCountry: "DE" as const };
const range = { id: "r", key: "zeitraum", type: "date_range" as const, label: "Zeitraum", required: true, minDate: "2027-07-01", maxDate: "2027-08-31", maxDays: 14 };

describe("Adresse", () => {
  it("prüft Pflichtteile und PLZ je Land", () => {
    expect(validateAnswer(address, { street: "Neckarstr. 1", zip: "69412", city: "Eberbach" })).toEqual([]);
    expect(validateAnswer(address, { street: "Neckarstr. 1", zip: "", city: "Eberbach" })[0]).toMatchObject({ code: "incomplete_address", message: "Bitte noch angeben: PLZ." });
    expect(validateAnswer(address, { street: "A 1", zip: "6941", city: "X" })[0]!.code).toBe("invalid_zip");
    expect(validateAnswer(address, { street: "A 1", zip: "6020", city: "Innsbruck", country: "AT" })).toEqual([]);
    expect(cleanAnswer({ ...address, country: "required" }, { street: "A 1", zip: "69412", city: "X" })).toMatchObject({ country: "DE" });
  });

  it("leere Adresse gilt als nicht beantwortet, Darstellung und Spalten", () => {
    expect(cleanAnswer(address, { street: " ", zip: "", city: "" })).toBeUndefined();
    expect(validateAnswer({ ...address, required: false }, cleanAnswer(address, { street: "", zip: "", city: "" }))).toEqual([]);
    const v = { street: "Neckarstr. 1", line2: "c/o Schmidt", zip: "69412", city: "Eberbach" };
    expect(formatAnswer(address, v)).toBe("Neckarstr. 1, c/o Schmidt, 69412 Eberbach");
    expect(formatAnswer(address, { ...v, country: "AT", zip: "6020" })).toBe("Neckarstr. 1, c/o Schmidt, 6020 Eberbach, Österreich");
    expect(answerPartValues(address, v)).toMatchObject({ street: "Neckarstr. 1", zip: "69412", city: "Eberbach", country: "DE" });
  });
});

describe("Zeitraum", () => {
  it("prüft Reihenfolge, Grenzen und Dauer", () => {
    expect(validateAnswer(range, { from: "2027-07-05", to: "2027-07-09" })).toEqual([]);
    expect(validateAnswer(range, { from: "2027-07-09", to: "2027-07-05" })[0]!.code).toBe("invalid_range");
    expect(validateAnswer(range, { from: "2027-06-30", to: "2027-07-02" })[0]!.code).toBe("date_too_early");
    expect(validateAnswer(range, { from: "2027-08-30", to: "2027-09-02" })[0]!.code).toBe("date_too_late");
    expect(validateAnswer(range, { from: "2027-07-01", to: "2027-07-15" })[0]!.code).toBe("range_too_long");
    expect(validateAnswer(range, { from: "2027-07-01", to: "" })[0]!.code).toBe("invalid_date");
    expect(validateAnswer(range, { from: "2027-02-30", to: "2027-03-01" })[0]!.code).toBe("invalid_date");
  });

  it("Darstellung mit Tagen", () => {
    expect(formatAnswer(range, { from: "2027-07-05", to: "2027-07-09" })).toBe("05.07.2027 – 09.07.2027 (5 Tage)");
    expect(formatAnswer(range, { from: "2027-07-05", to: "2027-07-05" })).toBe("05.07.2027");
    expect(answerPartValues(range, { from: "2027-07-05", to: "2027-07-09" })).toEqual({ from: "2027-07-05", to: "2027-07-09", days: 5 });
  });
});
