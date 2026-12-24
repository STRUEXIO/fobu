import { useState } from "preact/hooks";
import type { FieldOf } from "@fobu/schema";
import { formatMoney, orderQuantities, orderTotalCents } from "@fobu/engine";
import { useFormEnv } from "../../lib/context";
import type { FieldProps } from "./types";
import "./money.css";

const TEXT = {
  de: { custom: "Anderer Betrag", amount: "Betrag", total: "Summe", fewer: (x: string) => `${x}: eins weniger`, more: (x: string) => `${x}: eins mehr`, qty: (x: string) => `Anzahl ${x}`, max: (n: number) => `höchstens ${n}` },
  en: { custom: "Other amount", amount: "Amount", total: "Total", fewer: (x: string) => `${x}: one less`, more: (x: string) => `${x}: one more`, qty: (x: string) => `Quantity ${x}`, max: (n: number) => `max. ${n}` },
};
const texts = (lang: string) => (lang.startsWith("de") ? TEXT.de : TEXT.en);
const locale = (lang: string) => (lang.startsWith("de") ? "de-DE" : "en-GB");

/** Betrag / Spende: Beträge zum Antippen und optional ein eigener Betrag. */
export function AmountField({ field, value, onChange, a11y }: FieldProps<FieldOf<"amount">>) {
  const { ctl } = useFormEnv();
  const lang = ctl.def.settings.language;
  const L = texts(lang);
  const money = (n: number) => formatMoney(Math.round(n * 100), field.currency, locale(lang)).replace(/[.,]00(?=\D*$)/, "");
  const current = typeof value === "number" ? value : undefined;
  const isPreset = current !== undefined && field.presets.some((p) => Math.round(p * 100) === Math.round(current * 100));
  const [custom, setCustom] = useState(current !== undefined && !isPreset);
  const customId = field.presets.length ? `${a11y.id}-custom` : a11y.id;
  const [text, setText] = useState(current !== undefined && !isPreset ? String(current).replace(".", lang.startsWith("de") ? "," : ".") : "");
  return (
    <div class="fb-amount">
      <div class="fb-amount-presets" role="radiogroup" aria-labelledby={a11y.labelId}>
        {field.presets.map((p) => {
          const on = !custom && current !== undefined && Math.round(p * 100) === Math.round(current * 100);
          return (
            <label key={p} class={`fb-amount-preset${on ? " is-checked" : ""}`}>
              <input
                class="fb-option-input"
                type="radio"
                name={a11y.id}
                checked={on}
                onChange={() => {
                  setCustom(false);
                  onChange(p);
                }}
              />
              {money(p)}
            </label>
          );
        })}
        {field.allowCustom && field.presets.length > 0 && (
          <label class={`fb-amount-preset${custom ? " is-checked" : ""}`}>
            <input
              class="fb-option-input"
              type="radio"
              name={a11y.id}
              checked={custom}
              onChange={() => {
                setCustom(true);
                onChange(undefined);
                setTimeout(() => document.getElementById(customId)?.focus());
              }}
            />
            {L.custom}
          </label>
        )}
      </div>
      {field.allowCustom && (custom || field.presets.length === 0) && (
        <div class="fb-amount-custom">
          <label class="fb-sublabel" for={customId}>
            {L.amount} ({field.currency === "EUR" ? "€" : field.currency})
          </label>
          <input
            class="fb-input"
            id={customId}
            inputMode="decimal"
            autoComplete="off"
            value={text}
            aria-invalid={a11y.invalid || undefined}
            aria-describedby={a11y.describedBy}
            onInput={(e) => {
              const raw = e.currentTarget.value;
              setText(raw);
              const n = Number(raw.replace(/\s/g, "").replace(",", "."));
              onChange(raw.trim() === "" || !Number.isFinite(n) ? (raw.trim() ? raw : undefined) : n);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Bestellliste: Artikel mit Preis, Menge über − / + oder Eingabe, Summe live. */
export function OrderField({ field, value, onChange, a11y }: FieldProps<FieldOf<"order">>) {
  const { ctl } = useFormEnv();
  const lang = ctl.def.settings.language;
  const L = texts(lang);
  const money = (c: number) => formatMoney(c, field.currency, locale(lang));
  const q = orderQuantities(field, value);
  const set = (id: string, n: number, max: number) => {
    const next = { ...q, [id]: Math.max(0, Math.min(max, Math.floor(n) || 0)) };
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    onChange(Object.keys(next).length ? next : undefined);
  };
  const total = orderTotalCents(field, value);
  return (
    <div class="fb-order">
      <ul class="fb-order-list">
        {field.items.map((it) => {
          const n = q[it.id] ?? 0;
          return (
            <li key={it.id} class={`fb-order-item${n ? " is-active" : ""}`}>
              <div class="fb-order-text">
                <span class="fb-order-label" id={`${a11y.id}-${it.id}`}>
                  {it.label}
                </span>
                {it.description && <span class="fb-order-desc">{it.description}</span>}
                <span class="fb-order-price">{money(Math.round(it.price * 100))}</span>
              </div>
              <div class="fb-stepper">
                <button type="button" class="fb-stepper-btn" aria-label={L.fewer(it.label)} disabled={n === 0} onClick={() => set(it.id, n - 1, it.max)}>
                  −
                </button>
                <input
                  class="fb-input fb-stepper-input"
                  inputMode="numeric"
                  aria-label={L.qty(it.label)}
                  aria-describedby={a11y.describedBy}
                  aria-invalid={a11y.invalid || undefined}
                  title={L.max(it.max)}
                  value={String(n)}
                  onInput={(e) => set(it.id, Number(e.currentTarget.value.replace(/\D/g, "")), it.max)}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button type="button" class="fb-stepper-btn" aria-label={L.more(it.label)} disabled={n >= it.max} onClick={() => set(it.id, n + 1, it.max)}>
                  +
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <p class="fb-order-total" aria-live="polite">
        {L.total}: <strong>{money(total)}</strong>
      </p>
    </div>
  );
}
