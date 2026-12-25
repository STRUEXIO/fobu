import { uiText } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { type FormDefinition, isField } from "@fobu/schema";
import { computeFlow, computePayment, formatMoney, validIban } from "@fobu/engine";
import { api } from "../lib/api";
import { shortId } from "../lib/ids";
import { useEditor } from "../lib/store";
import { ConditionEditor, fieldsBefore } from "./ConditionEditor";
import { Panel, Section, TextInput, Toggle } from "./controls";

type Pay = FormDefinition["payment"];
const METHODS: Array<[Pay["methods"][number], string, string]> = [
  ["stripe", uiText("Online über Stripe"), "Karte, Apple/Google Pay, SEPA-Lastschrift …"],
  ["mollie", uiText("Online über Mollie"), "PayPal, SEPA, Karte, Sofort …"],
  ["transfer", uiText("Überweisung"), uiText("Mit Bankdaten und eindeutigem Verwendungszweck")],
];

/** Zahlung einrichten: Positionen, Betrags-Variable, Zahlarten, Bankverbindung. */
export function PaymentSettings() {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const p = def.payment;
  const [avail, setAvail] = useState<{ stripe: boolean; mollie: boolean; transfer: boolean } | null>(null);
  useEffect(() => void api.paymentsAvailable().then(setAvail, () => setAvail({ stripe: false, mollie: false, transfer: true })), []);
  const set = (fn: (p: Pay) => void, scope?: string) => change((d) => void fn(d.payment as Pay), scope);
  const numberFields = def.pages.flatMap((pg) => pg.blocks.filter(isField)).filter((f) => f.type === "number");
  const numberVars = def.variables.filter((v) => v.type === "number");
  const chargeFields = def.pages.flatMap((pg) => pg.blocks.filter(isField)).filter((f) => (f.type === "amount" || f.type === "order") && f.charge);
  const sources = { fields: fieldsBefore(def, def.pages.length, 0), def };
  // Beispielbetrag mit leeren Antworten (Mengen aus Feldern zählen dann 0).
  const example = computePayment(def, computeFlow(def, { answers: {} }));
  const ibanBad = p.methods.includes("transfer") && p.transfer.iban.trim() !== "" && !validIban(p.transfer.iban);

  return (
    <Panel title={uiText("Zahlung")} onClose={() => select(null)}>
      <Section title={uiText("Zahlung")}>
        <Toggle label={uiText("Nach dem Absenden bezahlen lassen")} hint={uiText("Der Betrag wird auf dem Server aus den Antworten berechnet. Als bezahlt gilt eine Antwort erst nach Bestätigung durch den Anbieter oder durch euch.")} checked={p.enabled} onChange={(v) => set((x) => void (x.enabled = v))} />
        {p.enabled && (
          <>
            <TextInput label={uiText("Beschreibung (Checkout, Kontoauszug)")} value={p.description} placeholder={def.title} onChange={(v) => set((x) => void (x.description = v ?? ""), "pay:desc")} />
            <label className="block">
              <span className="label">{uiText("Währung")}</span>
              <select className="input" value={p.currency} onChange={(e) => set((x) => void (x.currency = e.target.value as Pay["currency"]))}>
                <option value="EUR">{uiText("Euro (EUR)")}</option>
                <option value="CHF">{uiText("Franken (CHF)")}</option>
              </select>
            </label>
          </>
        )}
      </Section>
      {p.enabled && (
        <>
          <Section title={uiText("Positionen")}>
            <ol className="space-y-3">
              {p.items.map((it, i) => (
                <li key={it.id} className="space-y-2 rounded-md border border-line p-2.5">
                  <div className="flex gap-2">
                    <input className="input flex-1" aria-label={uiText("Position {0}: Bezeichnung", i + 1)} value={it.label} placeholder={uiText("z. B. Teilnahme")} onChange={(e) => set((x) => void (x.items[i]!.label = e.target.value), `pay:label:${it.id}`)} />
                    <input
                      className="input w-24"
                      type="number"
                      min={0}
                      step="0.01"
                      aria-label={uiText("Position {0}: Preis", i + 1)}
                      value={it.price}
                      onChange={(e) => set((x) => void (x.items[i]!.price = Math.max(0, Number(e.target.value) || 0)), `pay:price:${it.id}`)}
                    />
                    <button className="icon-btn" aria-label={uiText("Position {0} entfernen", i + 1)} onClick={() => set((x) => void x.items.splice(i, 1))}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <label className="block">
                    <span className="label">{uiText("Menge")}</span>
                    <select
                      className="input"
                      value={it.quantityFieldId ?? ""}
                      onChange={(e) => set((x) => void (e.target.value ? (x.items[i]!.quantityFieldId = e.target.value) : delete x.items[i]!.quantityFieldId))}
                    >
                      <option value="">{uiText("fest: 1")}</option>
                      {numberFields.map((f) => (
                        <option key={f.id} value={f.id}>
                          {uiText("aus „{0}“", f.label || f.key)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <ConditionEditor value={it.when} onChange={(c) => set((x) => void (c ? (x.items[i]!.when = c) : delete x.items[i]!.when))} sources={sources} emptyLabel={uiText("Immer berechnen")} />
                </li>
              ))}
            </ol>
            {chargeFields.length > 0 && (
              <div className="rounded-md bg-desk/60 px-3 py-2 text-xs">
                <p className="font-semibold">{uiText("Außerdem aus Feldern")}</p>
                <ul className="mt-1 space-y-0.5">
                  {chargeFields.map((f) => (
                    <li key={f.id}>
                      <button className="text-left text-fobu underline-offset-2 hover:underline" onClick={() => select({ kind: "block", id: f.id })}>
                        {f.label || f.key}
                      </button>{" "}
                      <span className="text-mute">({f.type === "amount" ? uiText("Betrag") : uiText("Bestellliste")})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <button className="btn-ghost h-8 px-2 text-fobu" onClick={() => set((x) => void x.items.push({ id: shortId(), label: "", price: 0, quantity: 1 }))}>
              <Plus size={14} /> {uiText("Position hinzufügen")}
            </button>
            <label className="block">
              <span className="label">{uiText("Zusätzlich Betrag aus Variable (z. B. Preisberechnung)")}</span>
              <select className="input" value={p.amountVariable ?? ""} onChange={(e) => set((x) => void (e.target.value ? (x.amountVariable = e.target.value) : delete x.amountVariable))}>
                <option value="">–</option>
                {numberVars.map((v) => (
                  <option key={v.name} value={v.name}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            {example.totalCents > 0 && <p className="text-xs text-mute">{uiText("Ohne Antworten ergäbe sich:")} {formatMoney(example.totalCents, p.currency)}</p>}
          </Section>
          <Section title={uiText("Zahlarten")}>
            {METHODS.map(([m, label, hint]) => {
              const off = avail && !avail[m];
              return (
                <label key={m} className={`flex items-start gap-2 text-sm ${off ? "opacity-60" : ""}`}>
                  <input type="checkbox" className="mt-0.5" checked={p.methods.includes(m)} onChange={(e) => set((x) => void (x.methods = e.target.checked ? [...x.methods, m] : x.methods.filter((y) => y !== m)))} />
                  <span>
                    <span className="font-semibold">{label}</span>
                    <span className="block text-xs text-mute">{off ? uiText("Auf dieser Installation nicht eingerichtet (Administration: Schlüssel in der Konfiguration).") : hint}</span>
                  </span>
                </label>
              );
            })}
          </Section>
          {p.methods.includes("transfer") && (
            <Section title={uiText("Bankverbindung")}>
              <TextInput label={uiText("Kontoinhaber")} value={p.transfer.holder} onChange={(v) => set((x) => void (x.transfer.holder = v ?? ""), "pay:holder")} />
              <TextInput label="IBAN" value={p.transfer.iban} onChange={(v) => set((x) => void (x.transfer.iban = (v ?? "").toUpperCase()), "pay:iban")} />
              {ibanBad && <p className="text-xs text-danger">{uiText("Die IBAN ist ungültig (Prüfsumme).")}</p>}
              <TextInput label={uiText("BIC (optional)")} value={p.transfer.bic} onChange={(v) => set((x) => void (x.transfer.bic = (v ?? "").toUpperCase()), "pay:bic")} />
              <label className="block">
                <span className="label">{uiText("Zahlungsfrist (Tage)")}</span>
                <input className="input w-24" type="number" min={1} max={90} value={p.transfer.dueDays} onChange={(e) => set((x) => void (x.transfer.dueDays = Math.min(90, Math.max(1, Number(e.target.value) || 14))), "pay:due")} />
              </label>
              <p className="text-xs text-mute">{uiText("Jede Antwort bekommt einen eigenen Verwendungszweck (z. B. FOBU-7K3M9Q). Den Eingang bestätigt ihr in der Antwortansicht.")}</p>
            </Section>
          )}
        </>
      )}
    </Panel>
  );
}
