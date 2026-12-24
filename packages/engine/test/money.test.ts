import { describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { answerPartValues, computeFlow, computePayment, formatAnswer, lintForm, validateAnswer } from "../src";

const amount = { id: "spende", key: "spende", type: "amount" as const, label: "Deine **Spende**", required: true, currency: "EUR" as const, presets: [10, 25, 50], allowCustom: true, min: 5, charge: true };
const order = {
  id: "shop",
  key: "shop",
  type: "order" as const,
  label: "T-Shirts",
  required: false,
  currency: "EUR" as const,
  charge: true,
  items: [
    { id: "m", label: "T-Shirt M", description: "", price: 15, max: 5 },
    { id: "l", label: "T-Shirt L", description: "", price: 15.5, max: 5 },
  ],
};

describe("Betrag und Bestellliste", () => {
  it("prüft Beträge", () => {
    expect(validateAnswer(amount, 25)).toEqual([]);
    expect(validateAnswer(amount, 7.5)).toEqual([]);
    expect(validateAnswer(amount, 2)[0]!.code).toBe("too_small");
    expect(validateAnswer(amount, 7.555)[0]!.code).toBe("invalid_number");
    expect(validateAnswer({ ...amount, allowCustom: false }, 30)[0]!.code).toBe("invalid_choice");
    expect(formatAnswer(amount, 25)).toBe("25,00\u00a0€");
  });

  it("prüft Bestellungen, Darstellung, Spalten", () => {
    expect(validateAnswer(order, { m: 2, l: 0 })).toEqual([]);
    expect(validateAnswer(order, { m: 6 })[0]!.code).toBe("too_many_items");
    expect(validateAnswer(order, { x: 1 })[0]!.code).toBe("invalid_choice");
    expect(validateAnswer({ ...order, required: true }, { m: 0 })[0]!.code).toBe("required");
    expect(formatAnswer(order, { m: 2, l: 1 })).toBe("2 × T-Shirt M, 1 × T-Shirt L (45,50\u00a0€)");
    expect(answerPartValues(order, { m: 2, l: 1 })).toEqual({ m: 2, l: 1, total: 45.5 });
  });

  it("fließt in die Zahlung (nur sichtbare Felder, abschaltbar)", () => {
    const def = FormDefinition.parse({
      schemaVersion: 1,
      title: "Fest",
      pages: [{ id: "p", blocks: [amount, order] }],
      endings: [{ id: "e", title: "Danke" }],
      payment: { enabled: true, methods: ["transfer"], items: [{ id: "eintritt", label: "Eintritt", price: 5 }] },
    });
    const pay = computePayment(def, computeFlow(def, { answers: { spende: 25, shop: { m: 2 } } }));
    expect(pay.lines.map((l) => [l.label, l.quantity, l.totalCents])).toEqual([
      ["Eintritt", 1, 500],
      ["Deine Spende", 1, 2500],
      ["T-Shirt M", 2, 3000],
    ]);
    expect(pay.totalCents).toBe(6000);
    const noCharge = { ...def, pages: [{ ...def.pages[0]!, blocks: [{ ...amount, charge: false }, order] }] } as FormDefinition;
    expect(computePayment(noCharge, computeFlow(noCharge, { answers: { spende: 25 } })).totalCents).toBe(500);
    expect(lintForm({ ...def, payment: { ...def.payment, currency: "CHF" } }).some((i) => i.code === "currency_mismatch")).toBe(true);
  });
});
