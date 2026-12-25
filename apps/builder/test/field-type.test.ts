import { describe, expect, it } from "vitest";
import { Field } from "@fobu/schema";
import { convertField, convertibleTypes, guessFieldType } from "../src/lib/field-type";

describe("Fragetyp erraten", () => {
  it.each([
    ["Email address", "email"],
    ["Your phone number", "phone"],
    ["How would you rate the workshop?", "rating"],
    ["Would you attend again?", "yes_no"],
    ["How many guests?", "number"],
    ["Deine E-Mail-Adresse", "email"],
    ["E-Mail", "email"],
    ["Telefonnummer", "phone"],
    ["Handynummer für Rückfragen", "phone"],
    ["Deine Nachricht", "long_text"],
    ["Anmerkungen", "long_text"],
    ["Warum möchtest du mitmachen?", "long_text"],
    ["Geburtsdatum", "date"],
    ["Wie zufrieden bist du mit dem Kurs?", "rating"],
    ["Würdest du uns weiterempfehlen?", "nps"],
    ["Wie viele Personen kommen mit?", "number"],
    ["Wie alt bist du?", "number"],
    ["Hast du schon einmal teilgenommen?", "yes_no"],
    ["Möchtest du den Newsletter?", "yes_no"],
    ["Lebenslauf hochladen", "file_upload"],
    ["Anschrift", "address"],
    ["Webseite deines Vereins", "url"],
    ["Wie heißt du?", "short_text"],
    ["Vorname", "short_text"],
    ["Schule", "short_text"],
  ])("„%s“ → %s", (label, type) => {
    expect(guessFieldType(label)).toBe(type);
  });
});

describe("Fragetyp ändern", () => {
  const short = Field.parse({ id: "f1", key: "kontakt", type: "short_text", label: "Kontakt", required: true, placeholder: "z. B. …", visibleIf: { type: "comparison", left: { kind: "field", fieldId: "x" }, operator: "is_not_empty" } });

  it("behält Kennung, Key, Text, Pflicht und Bedingung", () => {
    const mail = Field.parse(convertField(short, "email"));
    expect(mail).toMatchObject({ id: "f1", key: "kontakt", type: "email", label: "Kontakt", required: true, placeholder: "z. B. …" });
    expect(mail.visibleIf).toEqual(short.visibleIf);
    const long = Field.parse(convertField(mail, "long_text"));
    expect(long.type).toBe("long_text");
  });

  it("Auswahl: Optionen bleiben, „Sonstiges“ nur wo möglich", () => {
    const single = Field.parse({ id: "f2", key: "kurs", type: "single_choice", label: "Kurs", allowOther: true, choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    const multi = Field.parse(convertField(single, "multiple_choice"));
    expect(multi).toMatchObject({ type: "multiple_choice", allowOther: true });
    expect(multi.type === "multiple_choice" && multi.choices.map((c) => c.id)).toEqual(["a", "b"]);
    const drop = Field.parse(convertField(single, "dropdown"));
    expect(drop.type).toBe("dropdown");
  });

  it("nur verwandte Typen; Terminbuchung bleibt fest", () => {
    expect(convertibleTypes(short)).toContain("phone");
    expect(convertibleTypes(short)).not.toContain("number");
    const slots = Field.parse({ id: "f3", key: "t", type: "single_choice", label: "Termin", layout: "slots", choices: [{ id: "s", label: "Mo 9:00" }] });
    expect(convertibleTypes(slots)).toEqual([]);
    const rating = Field.parse({ id: "f4", key: "r", type: "rating", label: "Wie gut?", max: 7 });
    expect(Field.parse(convertField(rating, "scale"))).toMatchObject({ type: "scale", max: 7 });
  });
});
