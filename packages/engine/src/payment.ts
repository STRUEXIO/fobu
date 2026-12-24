import type { FormDefinition } from "@fobu/schema";
import { evaluateCondition } from "./conditions";
import { fieldPaymentLines } from "./money";
import { richTextPlain } from "./richtext";
import type { FlowState } from "./flow";

export interface PaymentLine {
  id: string;
  label: string;
  unitCents: number;
  quantity: number;
  totalCents: number;
}
export interface PaymentAmount {
  currency: string;
  lines: PaymentLine[];
  totalCents: number;
}

const cents = (n: number) => Math.round(n * 100);

/**
 * Betrag einer Antwort aus Positionen und optionaler Betrags-Variable.
 * Nur sichtbare Antworten (Flow) zählen – identisch im Browser (Anzeige) und auf dem Server (verbindlich).
 */
export function computePayment(def: FormDefinition, flow: Pick<FlowState, "answers" | "variables" | "hidden">): PaymentAmount {
  const p = def.payment;
  const lines: PaymentLine[] = [];
  if (!p.enabled) return { currency: p.currency, lines, totalCents: 0 };
  const ctx = { answers: flow.answers, hidden: flow.hidden, vars: flow.variables };
  for (const item of p.items) {
    if (item.when && !evaluateCondition(item.when, ctx)) continue;
    let quantity = item.quantity;
    if (item.quantityFieldId) {
      const v = Number(flow.answers[item.quantityFieldId]);
      quantity = Number.isFinite(v) ? Math.max(0, Math.min(1000, Math.floor(v))) : 0;
    }
    if (quantity <= 0) continue;
    const unitCents = cents(item.price);
    lines.push({ id: item.id, label: item.label, unitCents, quantity, totalCents: unitCents * quantity });
  }
  // Betrag/Spende und Bestellliste
  lines.push(...fieldPaymentLines(def, flow.answers, richTextPlain));
  if (p.amountVariable) {
    const v = Number(flow.variables[p.amountVariable]);
    if (Number.isFinite(v) && v !== 0) lines.push({ id: `var:${p.amountVariable}`, label: p.description || "Betrag", unitCents: cents(v), quantity: 1, totalCents: cents(v) });
  }
  const totalCents = Math.max(0, lines.reduce((s, l) => s + l.totalCents, 0));
  return { currency: p.currency, lines, totalCents };
}

export { validIban } from "./iban";

export { formatMoney } from "./money-format";

/**
 * Felder, deren Antwort den Betrag beeinflussen kann (vorsichtig: lieber eins zu viel).
 * Mengenfelder, Bedingungen der Positionen, Betrags-/Bestellfelder und – bei Betrag aus einer
 * Variable – alle Felder, die in Variablen oder Regeln vorkommen.
 */
export function priceFieldIds(def: FormDefinition): string[] {
  const p = def.payment;
  if (!p.enabled) return [];
  const ids = new Set<string>();
  const all = new Set<string>();
  const byKey = new Map<string, string>();
  for (const page of def.pages)
    for (const b of page.blocks)
      if ("type" in b) {
        all.add(b.id);
        if ("key" in b && typeof b.key === "string") byKey.set(b.key, b.id);
      }
  const scan = (v: unknown): void => {
    if (typeof v === "string") {
      if (all.has(v)) ids.add(v);
      // Ausdrücke greifen über den Schlüssel zu: answers.tickets
      for (const m of v.matchAll(/answers\.([A-Za-z_][\w]*)/g)) if (byKey.has(m[1]!)) ids.add(byKey.get(m[1]!)!);
    } else if (Array.isArray(v)) v.forEach(scan);
    else if (v && typeof v === "object") Object.values(v).forEach(scan);
  };
  scan(p.items);
  for (const page of def.pages)
    for (const b of page.blocks) if ((b.type === "amount" || b.type === "order") && "charge" in b && b.charge) ids.add(b.id);
  if (p.amountVariable) {
    scan(def.variables);
    for (const page of def.pages) scan(page.rules);
  }
  return [...ids];
}
