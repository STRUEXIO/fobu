import { t } from "../../lib/i18n";
import { useEffect, useRef, useState } from "preact/hooks";
import type { AddressValue, DateRangeValue, FieldOf } from "@fobu/schema";
import { ADDRESS_COUNTRIES } from "@fobu/schema";
import { COUNTRY_NAMES, rangeDays } from "@fobu/engine";
import { useFormEnv } from "../../lib/context";
import { useClearGuard } from "../../lib/clear-guard";
import type { FieldProps } from "./types";
import "./composite.css";

/** Texte nur in diesem nachgeladenen Teil (Größenbudget des Formulars). */
const TEXT = {
  de: {
    street: "Straße und Hausnummer",
    line2: "Adresszusatz (optional)",
    zip: "PLZ",
    city: "Ort",
    country: "Land",
    from: "von",
    to: "bis",
    days: (n: number) => (n === 1 ? "1 Tag" : `${n} Tage`),
  },
  en: {
    street: "Street and number",
    line2: "Address line 2 (optional)",
    zip: "Postcode",
    city: "City",
    country: "Country",
    from: "from",
    to: "to",
    days: (n: number) => (n === 1 ? "1 day" : `${n} days`),
  },
};
const texts = (lang: string) => (lang.startsWith("de") ? TEXT.de : TEXT.en);

/**
 * Anschrift: eigene Eingaben mit passenden autocomplete-Werten (Browser füllt aus),
 * PLZ → Ort-Vorschlag für Deutschland, Österreich und die Schweiz.
 */
export function AddressField({
  field,
  value,
  onChange,
  a11y,
}: FieldProps<FieldOf<"address">>) {
  const { ctl } = useFormEnv();
  const lang = ctl.def.settings.language;
  const L = texts(lang);
  const v = (
    value && typeof value === "object" ? value : {}
  ) as Partial<AddressValue>;
  const country =
    (field.country !== "hidden" && v.country) || field.defaultCountry;
  const [places, setPlaces] = useState<string[]>([]);
  const asked = useRef("");

  const set = (patch: Partial<AddressValue>) => {
    const next = { ...v, ...patch };
    const empty =
      !next.street &&
      !next.zip &&
      !next.city &&
      !next.line2 &&
      !(field.country !== "hidden" && next.country);
    onChange(empty ? undefined : next);
  };

  // PLZ → Ort (nur DE/AT/CH, sobald die PLZ vollständig ist)
  useEffect(() => {
    const zip = (v.zip ?? "").trim();
    const len = country === "DE" ? 5 : 4;
    const key = `${country}:${zip}`;
    if (
      !["DE", "AT", "CH"].includes(country) ||
      zip.length !== len ||
      !/^\d+$/.test(zip) ||
      asked.current === key
    ) {
      if (zip.length !== len) setPlaces([]);
      return;
    }
    asked.current = key;
    void fetch(`/api/v1/public/postal/${country}/${zip}`)
      .then((r) =>
        r.ok ? (r.json() as Promise<{ places: string[] }>) : { places: [] },
      )
      .then(({ places: list }) => {
        setPlaces(list);
        if (list.length === 1 && !(v.city ?? "").trim())
          set({ zip, city: list[0] });
      })
      .catch(() => {});
  }, [v.zip, country]);

  const common = (part: string) => ({
    "aria-invalid": a11y.invalid || undefined,
    "aria-describedby": a11y.describedBy,
    id: part === "street" ? a11y.id : `${a11y.id}-${part}`,
  });
  return (
    <div class="fb-address">
      <label class="fb-sublabel" for={a11y.id}>
        {L.street}
      </label>
      <input
        class="fb-input"
        {...common("street")}
        autoComplete="address-line1"
        value={v.street ?? ""}
        maxLength={200}
        onInput={(e) => set({ street: e.currentTarget.value })}
        aria-required={field.required}
      />
      {field.line2 && (
        <>
          <label class="fb-sublabel" for={`${a11y.id}-line2`}>
            {L.line2}
          </label>
          <input
            class="fb-input"
            {...common("line2")}
            autoComplete="address-line2"
            value={v.line2 ?? ""}
            maxLength={200}
            onInput={(e) => set({ line2: e.currentTarget.value })}
          />
        </>
      )}
      <div class="fb-address-row">
        <div class="fb-address-zip">
          <label class="fb-sublabel" for={`${a11y.id}-zip`}>
            {L.zip}
          </label>
          <input
            class="fb-input"
            {...common("zip")}
            autoComplete="postal-code"
            inputMode={
              ["DE", "AT", "CH", "LI", "BE", "FR", "IT", "DK"].includes(country)
                ? "numeric"
                : undefined
            }
            value={v.zip ?? ""}
            maxLength={10}
            onInput={(e) => set({ zip: e.currentTarget.value })}
            aria-required={field.required}
          />
        </div>
        <div class="fb-address-city">
          <label class="fb-sublabel" for={`${a11y.id}-city`}>
            {L.city}
          </label>
          <input
            class="fb-input"
            {...common("city")}
            autoComplete="address-level2"
            list={places.length > 1 ? `${a11y.id}-places` : undefined}
            value={v.city ?? ""}
            maxLength={200}
            onInput={(e) => set({ city: e.currentTarget.value })}
            aria-required={field.required}
          />
          {places.length > 1 && (
            <datalist id={`${a11y.id}-places`}>
              {places.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          )}
        </div>
      </div>
      {field.country !== "hidden" && (
        <>
          <label class="fb-sublabel" for={`${a11y.id}-country`}>
            {L.country}
          </label>
          <div class="fb-select-wrap">
            <select
              class="fb-input fb-select"
              {...common("country")}
              autoComplete="country"
              value={v.country ?? field.defaultCountry}
              onChange={(e) => set({ country: e.currentTarget.value })}
            >
              {ADDRESS_COUNTRIES.map((c) => (
                <option key={c} value={c}>
                  {COUNTRY_NAMES[c]?.[lang.startsWith("de") ? "de" : "en"] ?? c}
                </option>
              ))}
            </select>
          </div>
        </>
      )}
    </div>
  );
}

/** Zeitraum: zwei Datumsfelder; „bis“ startet beim gewählten „von“, die Dauer steht daneben. */
export function DateRangeField({
  field,
  value,
  onChange,
  a11y,
}: FieldProps<FieldOf<"date_range">>) {
  const { ctl } = useFormEnv();
  const L = texts(ctl.def.settings.language);
  const v = (
    value && typeof value === "object" ? value : {}
  ) as Partial<DateRangeValue>;
  const quiet = useClearGuard();
  const set = (patch: Partial<DateRangeValue>) => {
    const next = { from: v.from ?? "", to: v.to ?? "", ...patch };
    // Ende vor Anfang? Dann Ende mitziehen – angenehmer als eine Fehlermeldung.
    if (patch.from && next.to && next.to < patch.from) next.to = patch.from;
    onChange(!next.from && !next.to ? undefined : next);
  };
  const days =
    v.from && v.to && v.to >= v.from
      ? rangeDays({ from: v.from, to: v.to })
      : 0;
  const attrs = {
    "aria-invalid": a11y.invalid || undefined,
    "aria-describedby": a11y.describedBy,
    "aria-required": field.required,
  };
  return (
    <div class="fb-range">
      <div>
        <label class="fb-sublabel" for={a11y.id}>
          {L.from}
        </label>
        <input
          class="fb-input"
          type="date"
          id={a11y.id}
          value={v.from ?? ""}
          min={field.minDate}
          max={field.maxDate}
          onInput={(e) => (quiet.active() ? (e.currentTarget.value = v.from ?? "") : set({ from: e.currentTarget.value }))}
          {...attrs}
        />
      </div>
      <span class="fb-range-sep" aria-hidden="true">
        –
      </span>
      <div>
        <label class="fb-sublabel" for={`${a11y.id}-to`}>
          {L.to}
        </label>
        <input
          class="fb-input"
          type="date"
          id={`${a11y.id}-to`}
          value={v.to ?? ""}
          min={v.from || field.minDate}
          max={field.maxDate}
          onInput={(e) => (quiet.active() ? (e.currentTarget.value = v.to ?? "") : set({ to: e.currentTarget.value }))}
          {...attrs}
        />
      </div>
      <p class="fb-range-days" aria-live="polite">
        {days > 0 ? L.days(days) : ""}
      </p>
      {/* Freiwillig: wieder leeren können (iPhone/iPad setzen beim Antippen sofort ein Datum). */}
      {!field.required && (v.from || v.to) && (
        <button type="button" class="fb-linkbtn" onClick={(e) => quiet.clear(e, () => onChange(undefined))}>
          {t.clearValue}
        </button>
      )}
    </div>
  );
}
