import { useMemo, useState } from "preact/hooks";
import type { FieldOf } from "@fobu/schema";
import type { Option } from "./ChoiceFields";
import type { A11y } from "./types";
import "./slots.css";

type Slot = Option & { start: string; end?: string };
const TEXT = {
  de: { day: "Tag wählen", time: "Uhrzeit wählen", none: "Keine freien Zeitfenster mehr.", free: (n: number) => (n === 1 ? "1 frei" : `${n} frei`), other: "Weitere" },
  en: { day: "Choose a day", time: "Choose a time", none: "No free time slots left.", free: (n: number) => `${n} free`, other: "Other" },
};
/** Jetzt in Europe/Berlin als „YYYY-MM-DDTHH:MM“ (Termine sind lokale Berliner Zeit). */
const nowBerlin = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date()).replace(" ", "T");

/** Zeitfenster buchen: erst den Tag, dann die Uhrzeit. Ausgebuchte und vergangene Zeitfenster sind gesperrt bzw. ausgeblendet. */
export function SlotPicker({ field, options, lang, value, onChange, a11y }: { field: FieldOf<"single_choice">; options: Option[]; lang: string; value: unknown; onChange: (v: unknown) => void; a11y: A11y }) {
  const L = lang.startsWith("de") ? TEXT.de : TEXT.en;
  const days = useMemo(() => {
    const now = nowBerlin();
    const byId = new Map(field.choices.map((c) => [c.id, c]));
    const map = new Map<string, Slot[]>();
    for (const o of options) {
      const c = byId.get(o.id);
      const start = c?.startsAt ?? "";
      if (start && start < now && o.id !== value) continue;
      const day = start.slice(0, 10) || "";
      const slot: Slot = { ...o, start, ...(c?.endsAt ? { end: c.endsAt } : {}) };
      map.set(day, [...(map.get(day) ?? []), slot]);
    }
    for (const list of map.values()) list.sort((a, b) => a.start.localeCompare(b.start));
    return [...map.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
  }, [options, field.choices, value]);

  const current = days.find(([, slots]) => slots.some((s) => s.id === value))?.[0];
  const firstFree = days.find(([, slots]) => slots.some((s) => !s.disabled))?.[0];
  const [day, setDay] = useState<string | undefined>(current ?? firstFree ?? days[0]?.[0]);
  const shown = days.find(([d]) => d === day) ?? days[0];

  const fmtDay = (d: string, style: "short" | "long") => {
    if (!d) return L.other;
    const date = new Date(`${d}T12:00:00Z`);
    return new Intl.DateTimeFormat(lang, style === "short" ? { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" } : { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(date);
  };
  const time = (s: Slot) => (s.start ? `${s.start.slice(11, 16)}${s.end ? `–${s.end.slice(11, 16)}` : ""}` : s.label);

  if (!days.length) return <p class="fb-hint">{L.none}</p>;
  return (
    <div class="fb-slots">
      {days.length > 1 && (
        <div class="fb-slot-days" role="group" aria-label={L.day}>
          {days.map(([d, slots]) => {
            const free = slots.filter((s) => !s.disabled).length;
            return (
              <button key={d} type="button" class={`fb-slot-day${d === shown?.[0] ? " is-active" : ""}${free ? "" : " is-full"}`} aria-pressed={d === shown?.[0]} onClick={() => setDay(d)}>
                <span class="fb-slot-day-name">{fmtDay(d, "short")}</span>
                <span class="fb-slot-day-free">{free ? L.free(free) : "–"}</span>
                {slots.some((s) => s.id === value) && <span class="fb-slot-dot" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
      {shown && (
        <fieldset class="fb-slot-times" aria-describedby={a11y.describedBy}>
          <legend class="fb-slot-legend">{fmtDay(shown[0], "long")}</legend>
          <div class="fb-slot-grid" role="radiogroup" aria-label={L.time} aria-invalid={a11y.invalid || undefined}>
            {shown[1].map((s, i) => (
              <label key={s.id} class={`fb-slot${s.id === value ? " is-checked" : ""}${s.disabled ? " is-disabled" : ""}`} title={s.label}>
                <input
                  class="fb-sr"
                  type="radio"
                  name={a11y.id}
                  id={i === 0 ? a11y.id : undefined}
                  value={s.id}
                  checked={s.id === value}
                  disabled={s.disabled}
                  aria-label={`${s.label}${s.badge ? ` (${s.badge})` : ""}`}
                  onChange={() => onChange(s.id)}
                />
                <span class="fb-slot-time">{time(s)}</span>
                {s.badge && <span class="fb-slot-badge">{s.badge}</span>}
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}
