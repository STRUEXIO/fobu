import type { FieldOf, SepaValue } from "@fobu/schema";
import { groupIban, mandateText, normalizeIban, validIban } from "@fobu/engine";
import { useFormEnv } from "../../lib/context";
import { Markdown } from "../../lib/markdown";
import type { FieldProps } from "./types";
import "./composite.css";

const TEXT = {
  de: { holder: "Kontoinhaber/in", iban: "IBAN", bic: "BIC", ibanOk: "IBAN geprüft", ibanBad: "Die IBAN stimmt nicht – bitte prüfen.", creditor: "Zahlungsempfänger", creditorId: "Gläubiger-ID", reference: "Mandatsreferenz: wird nach dem Absenden mitgeteilt", accept: "Ich erteile das SEPA-Lastschriftmandat.", title: "SEPA-Lastschriftmandat" },
  en: { holder: "Account holder", iban: "IBAN", bic: "BIC", ibanOk: "IBAN checked", ibanBad: "This IBAN is not valid – please check it.", creditor: "Creditor", creditorId: "Creditor ID", reference: "Mandate reference: sent after submitting", accept: "I grant the SEPA direct debit mandate.", title: "SEPA direct debit mandate" },
};

/** SEPA-Lastschriftmandat: Kontoinhaber, IBAN mit Prüfung beim Tippen, Mandatstext und Zustimmung. */
export function SepaField({ field, value, onChange, a11y }: FieldProps<FieldOf<"sepa">>) {
  const { ctl, tpl } = useFormEnv();
  const lang = ctl.def.settings.language;
  const L = lang.startsWith("de") ? TEXT.de : TEXT.en;
  const v = (value && typeof value === "object" ? value : {}) as Partial<SepaValue>;
  const set = (patch: Partial<SepaValue>) => {
    const next = { holder: "", iban: "", accepted: false, ...v, ...patch };
    onChange(!next.holder && !next.iban && !next.bic && !next.accepted ? undefined : next);
  };
  const iban = normalizeIban(v.iban ?? "");
  // Erst prüfen, wenn die IBAN vollständig sein könnte (DE: 22 Zeichen)
  const ibanState = iban.length < 15 ? null : validIban(iban) ? "ok" : "bad";
  const attrs = { "aria-invalid": a11y.invalid || undefined, "aria-describedby": a11y.describedBy };
  return (
    <div class="fb-address fb-sepa">
      <label class="fb-sublabel" for={a11y.id}>
        {L.holder}
      </label>
      <input class="fb-input" id={a11y.id} autoComplete="name" value={v.holder ?? ""} maxLength={140} onInput={(e) => set({ holder: e.currentTarget.value })} {...attrs} />
      <label class="fb-sublabel" for={`${a11y.id}-iban`}>
        {L.iban}
      </label>
      <input
        class="fb-input fb-iban"
        id={`${a11y.id}-iban`}
        autoComplete="off"
        autoCapitalize="characters"
        spellcheck={false}
        value={v.iban ?? ""}
        maxLength={42}
        placeholder="DE00 0000 0000 0000 0000 00"
        onInput={(e) => set({ iban: e.currentTarget.value.toUpperCase() })}
        onBlur={(e) => iban && set({ iban: groupIban(e.currentTarget.value) })}
        {...attrs}
        aria-invalid={a11y.invalid || ibanState === "bad" || undefined}
        aria-describedby={[a11y.describedBy, `${a11y.id}-ibanstate`].filter(Boolean).join(" ")}
      />
      <p id={`${a11y.id}-ibanstate`} class={`fb-iban-state${ibanState ? ` is-${ibanState}` : ""}`} aria-live="polite">
        {ibanState === "ok" ? `✓ ${L.ibanOk}` : ibanState === "bad" ? L.ibanBad : ""}
      </p>
      {field.askBic && (
        <>
          <label class="fb-sublabel" for={`${a11y.id}-bic`}>
            {L.bic}
          </label>
          <input class="fb-input" id={`${a11y.id}-bic`} autoComplete="off" autoCapitalize="characters" spellcheck={false} value={v.bic ?? ""} maxLength={11} onInput={(e) => set({ bic: e.currentTarget.value.toUpperCase() })} {...attrs} />
        </>
      )}
      <div class="fb-mandate">
        <p class="fb-mandate-title">{L.title}</p>
        <dl>
          <div>
            <dt>{L.creditor}</dt>
            <dd>{field.creditorName}</dd>
          </div>
          <div>
            <dt>{L.creditorId}</dt>
            <dd>{field.creditorId}</dd>
          </div>
        </dl>
        <p>{mandateText(field, lang)}</p>
        {field.note && (
          <div class="fb-mandate-note">
            <Markdown text={tpl(field.note)} as="p" />
          </div>
        )}
        <p class="fb-hint">{L.reference}</p>
      </div>
      <label class={`fb-option${v.accepted ? " is-checked" : ""}`}>
        <input class="fb-option-input" type="checkbox" checked={!!v.accepted} onChange={(e) => set({ accepted: e.currentTarget.checked })} aria-required={field.required} {...attrs} />
        <span class="fb-mark fb-mark--checkbox" aria-hidden="true" />
        <span class="fb-option-label">{L.accept}</span>
      </label>
    </div>
  );
}
