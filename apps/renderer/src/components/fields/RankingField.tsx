import { useMemo, useRef, useState } from "preact/hooks";
import type { FieldOf } from "@fobu/schema";
import { seededShuffle } from "@fobu/engine";
import { useFormEnv } from "../../lib/context";
import { tx } from "./ranking-texts";
import type { FieldProps } from "./types";

/**
 * Ranking ohne Drag-Zwang (WCAG 2.2, 2.5.7 „Ziehbewegungen“): Hoch/Runter-Schaltflächen,
 * Alt+Pfeiltasten am fokussierten Eintrag, Ansage der neuen Position.
 */
export function Ranking({ field, value, onChange, a11y }: FieldProps<FieldOf<"ranking">>) {
  const { ctl } = useFormEnv();
  const initial = useMemo(() => (field.randomize ? seededShuffle(field.choices, ctl.seed + field.id) : field.choices).map((c) => c.id), [field, ctl.seed]);
  const order = Array.isArray(value) && value.length === field.choices.length ? (value as string[]) : initial;
  const touched = Array.isArray(value) && value.length > 0;
  const labelOf = (id: string) => field.choices.find((c) => c.id === id)?.label ?? id;
  const [announce, setAnnounce] = useState("");
  const listRef = useRef<HTMLOListElement>(null);

  const move = (from: number, to: number, focusDir?: "up" | "down") => {
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    onChange(next);
    setAnnounce(tx().rankingMoved(labelOf(item!), to + 1, next.length));
    // Fokus folgt dem verschobenen Eintrag; ist die Schaltfläche am Rand, auf die andere wechseln.
    requestAnimationFrame(() => {
      const li = listRef.current?.children[to] as HTMLElement | undefined;
      const prefer = focusDir === "up" && to === 0 ? "down" : focusDir === "down" && to === next.length - 1 ? "up" : focusDir;
      (li?.querySelector(`[data-dir="${prefer}"]`) as HTMLElement | null)?.focus();
    });
  };

  return (
    <div class="fb-ranking">
      <p class="fb-hint" id={`${a11y.id}-help`}>
        {tx().rankingHelp}
      </p>
      <ol class="fb-ranking-list" ref={listRef} aria-describedby={`${a11y.id}-help`}>
        {order.map((id, i) => (
          <li
            key={id}
            class="fb-ranking-item"
            onKeyDown={(e) => {
              if (e.altKey && e.key === "ArrowUp") (e.preventDefault(), move(i, i - 1, "up"));
              if (e.altKey && e.key === "ArrowDown") (e.preventDefault(), move(i, i + 1, "down"));
            }}
          >
            <span class="fb-ranking-pos" aria-hidden="true">
              {i + 1}
            </span>
            <span class="fb-ranking-label">{labelOf(id)}</span>
            <span class="fb-ranking-actions">
              <button type="button" class="fb-iconbtn" data-dir="up" disabled={i === 0} onClick={() => move(i, i - 1, "up")} aria-label={tx().moveUp(labelOf(id))}>
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.5 10l4.5-4.5 4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </button>
              <button type="button" class="fb-iconbtn" data-dir="down" disabled={i === order.length - 1} onClick={() => move(i, i + 1, "down")} aria-label={tx().moveDown(labelOf(id))}>
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.5 6l4.5 4.5 4.5-4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </button>
            </span>
          </li>
        ))}
      </ol>
      {!touched && (
        <button type="button" class="fb-linkbtn" onClick={() => onChange([...order])}>
          {tx().rankingKeep}
        </button>
      )}
      <p class="fb-sr" aria-live="polite">
        {announce}
      </p>
    </div>
  );
}
