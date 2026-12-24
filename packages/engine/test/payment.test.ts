import { describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { computeFlow, computePayment, formatMoney, lintForm, priceFieldIds, validIban } from "../src";

const def = (payment: Record<string, unknown>) =>
  FormDefinition.parse({
    schemaVersion: 1,
    title: "Sommercamp",
    variables: [{ name: "rabatt", type: "number", initial: 0 }],
    pages: [
      {
        id: "p1",
        blocks: [
          { id: "f_tickets", type: "number", key: "tickets", label: "Anzahl Kinder", required: true },
          { id: "f_essen", type: "yes_no", key: "essen", label: "Mittagessen?" },
        ],
        rules: [{ id: "r1", actions: [{ type: "set_variable", variable: "rabatt", expression: "answers.tickets >= 2 ? -10 : 0" }] }],
      },
    ],
    endings: [{ id: "e1", title: "Danke" }],
    payment,
  });

const pay = {
  enabled: true,
  description: "Sommercamp",
  methods: ["transfer"],
  transfer: { holder: "linde e.V.", iban: "DE89 3704 0044 0532 0130 00" },
  amountVariable: "rabatt",
  items: [
    { id: "i1", label: "Teilnahme", price: 120, quantityFieldId: "f_tickets" },
    { id: "i2", label: "Mittagessen", price: 25.5, quantityFieldId: "f_tickets", when: { type: "comparison", left: { kind: "field", fieldId: "f_essen" }, operator: "equals", right: { kind: "value", value: true } } },
  ],
};

describe("Zahlung", () => {
  it("berechnet Positionen, Bedingungen und Betrags-Variable", () => {
    const d = def(pay);
    const flow = computeFlow(d, { answers: { f_tickets: 2, f_essen: true } });
    const p = computePayment(d, flow);
    expect(p.lines.map((l) => [l.label, l.quantity, l.totalCents])).toEqual([
      ["Teilnahme", 2, 24000],
      ["Mittagessen", 2, 5100],
      ["Sommercamp", 1, -1000],
    ]);
    expect(p.totalCents).toBe(28100);
    expect(formatMoney(p.totalCents)).toBe("281,00 €");
    expect(computePayment(d, computeFlow(d, { answers: { f_tickets: 1 } })).totalCents).toBe(12000);
  });

  it("IBAN-Prüfsumme und Lint", () => {
    expect(validIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(validIban("DE89 3704 0044 0532 0130 01")).toBe(false);
    const codes = (p: Record<string, unknown>) => lintForm(def(p)).filter((i) => i.code.startsWith("payment")).map((i) => i.code);
    expect(codes(pay)).toEqual([]);
    expect(codes({ enabled: true })).toEqual(["payment_methods", "payment_amount"]);
    expect(codes({ ...pay, transfer: { holder: "", iban: "DE00" }, amountVariable: "gibtsnicht", items: [{ id: "x", label: "X", price: 1, quantityFieldId: "f_essen" }] })).toEqual(["payment_amount", "payment_quantity", "payment_transfer", "payment_transfer"]);
  });

  it("kennt die preisrelevanten Felder (Menge, Bedingung, Ausdruck der Betrags-Variable)", () => {
    expect(priceFieldIds(def(pay)).sort()).toEqual(["f_essen", "f_tickets"]);
    expect(priceFieldIds(def({ ...pay, amountVariable: undefined, items: [pay.items[0]] }))).toEqual(["f_tickets"]);
    expect(priceFieldIds(def({ ...pay, enabled: false }))).toEqual([]);
  });
});
