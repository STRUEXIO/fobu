import { describe, expect, it } from "vitest";
import { ExpressionError, evaluateExpression, parseExpression, toNumber } from "../src";

const scope = { answers: { anzahl: 3, name: "Ada", essen: ["c_veg"], geburt: "2012-05-20" }, vars: { preis: 10 }, hidden: { quelle: "nl" } };
const ev = (s: string) => evaluateExpression(s, scope);

describe("Ausdruckssprache", () => {
  it("rechnet mit korrekter Priorität", () => {
    expect(ev("1 + 2 * 3")).toBe(7);
    expect(ev("(1 + 2) * 3")).toBe(9);
    expect(ev("-2 * -3")).toBe(6);
    expect(ev("10 % 4")).toBe(2);
    expect(ev("7 / 0")).toBe(0);
  });

  it("löst Referenzen auf", () => {
    expect(ev("vars.preis * answers.anzahl")).toBe(30);
    expect(ev('"Hallo " + answers.name')).toBe("Hallo Ada");
    expect(ev("hidden.quelle == 'nl'")).toBe(true);
    expect(ev("answers.gibtsnicht")).toBe(null);
  });

  it("unterstützt Logik und Bedingungen", () => {
    expect(ev("answers.anzahl > 2 && vars.preis <= 10")).toBe(true);
    expect(ev("!empty(answers.essen) ? 'ja' : 'nein'")).toBe("ja");
    expect(ev("if(answers.anzahl == 3, 'drei', 'andere')")).toBe("drei");
  });

  it("kennt Funktionen", () => {
    expect(ev("round(10 / 3, 2)")).toBe(3.33);
    expect(ev("max(1, 9, 4)")).toBe(9);
    expect(ev("sum(1, 2, 3)")).toBe(6);
    expect(ev("count(answers.essen)")).toBe(1);
    expect(ev("contains(answers.essen, 'c_veg')")).toBe(true);
    expect(ev("upper(answers.name)")).toBe("ADA");
    expect(ev("age(answers.geburt, '2026-10-06')")).toBe(14);
    expect(ev("age(answers.geburt, '2026-05-19')")).toBe(13);
  });

  it("wertet `if` und `&&` faul aus", () => {
    expect(() => ev("if(true, 1, unbekannt(1))")).not.toThrow();
    expect(ev("false && unbekannt()")).toBe(false);
  });

  it("lehnt unsichere oder fehlerhafte Ausdrücke ab", () => {
    expect(() => parseExpression("constructor")).toThrow(ExpressionError);
    expect(() => parseExpression("answers.__proto__.x")).toThrow(ExpressionError);
    expect(() => parseExpression("1 +")).toThrow(ExpressionError);
    expect(() => parseExpression("'offen")).toThrow(ExpressionError);
    expect(() => ev("unbekannt(1)")).toThrow(/Unbekannte Funktion/);
    expect(() => parseExpression("(".repeat(100) + "1" + ")".repeat(100))).toThrow(/verschachtelt/);
    expect(evaluateExpression("answers.constructor", { answers: {}, vars: {}, hidden: {} })).toBe(null);
  });

  it("versteht deutsche Zahlenschreibweise", () => {
    expect(toNumber("1.234,5")).toBe(1234.5);
    expect(toNumber("3,5")).toBe(3.5);
    expect(toNumber("1,234.5")).toBe(1234.5);
    expect(toNumber("abc")).toBe(0);
  });
});
