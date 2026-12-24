import type { FieldOf, PollVote } from "@fobu/schema";
import { pollOptionParts } from "@fobu/engine";
import { useFormEnv } from "../../lib/context";
import { live } from "../liveText";
import type { FieldProps } from "./types";
import "../live.css";

const ICON: Record<PollVote, string> = { yes: "M5 12.5l4.5 4.5L19 7.5", maybe: "M8.6 8.8a3.5 3.5 0 1 1 4.9 3.3c-.9.4-1.5 1.1-1.5 2.1v.6M12 18.6h.01", no: "M7 7l10 10M17 7L7 17" };

/** Ein Symbol je Antwort – Bedeutung steckt zusätzlich im Text (nicht nur in der Farbe). */
export const VoteIcon = ({ v }: { v: PollVote }) => (
  <svg class={`fb-vote-icon fb-vote-icon--${v}`} viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
    <path d={ICON[v]} />
  </svg>
);

/**
 * Terminumfrage: je Termin „passt“, „wenn nötig“, „passt nicht“ (Radiogruppe).
 * Als Liste statt Tabelle – funktioniert auf dem Handy ohne seitliches Scrollen.
 */
export function PollField({ field, value, onChange, a11y }: FieldProps<FieldOf<"poll">>) {
  const { ctl } = useFormEnv();
  const lang = ctl.def.settings.language;
  const L = live(lang);
  const current = (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, PollVote>;
  const votes: PollVote[] = field.allowMaybe ? ["yes", "maybe", "no"] : ["yes", "no"];
  const set = (id: string, v: PollVote) => onChange({ ...current, [id]: v });
  const allYes = () => onChange(Object.fromEntries(field.options.map((o) => [o.id, current[o.id] ?? "yes"])));

  return (
    <div class="fb-poll">
      <ul class="fb-poll-list">
        {field.options.map((o) => {
          const p = pollOptionParts(o, lang);
          const v = current[o.id];
          const missing = a11y.invalid && field.required && !v;
          const id = `${a11y.id}-${o.id}`;
          return (
            <li key={o.id} class={`fb-poll-row${v ? ` is-${v}` : ""}${missing ? " is-invalid" : ""}`}>
              <div class="fb-poll-when" id={`${id}-label`}>
                {o.date ? (
                  <span class="fb-poll-date" aria-hidden="true">
                    <span>{p.weekday}</span>
                    <strong>{p.day}</strong>
                    <span>{p.month}</span>
                  </span>
                ) : null}
                <span class="fb-poll-text">
                  {/* Für Screenreader das vollständige Datum */}
                  {o.date && <span class="fb-sr">{`${p.weekday}, ${p.day}. ${p.month} ${p.year}`}</span>}
                  {p.time && <strong>{p.time}</strong>}
                  {p.label && <span>{p.label}</span>}
                  {!p.time && !p.label && o.date && <span aria-hidden="true">{L.allDay}</span>}
                </span>
              </div>
              <div class="fb-poll-votes" role="radiogroup" aria-labelledby={`${a11y.labelId} ${id}-label`} aria-invalid={missing || undefined}>
                {votes.map((x) => (
                  <label key={x} class={`fb-vote fb-vote--${x}${v === x ? " is-checked" : ""}`}>
                    <input class="fb-option-input" type="radio" name={id} checked={v === x} onChange={() => set(o.id, x)} />
                    <VoteIcon v={x} />
                    <span>{L.vote[x]}</span>
                  </label>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      {field.options.length > 2 && field.options.some((o) => !current[o.id]) && (
        <button type="button" class="fb-linkbtn" onClick={allYes}>
          {L.allYes}
        </button>
      )}
    </div>
  );
}
