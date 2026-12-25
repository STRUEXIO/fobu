import { uiText } from "../lib/editorLanguage";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { X } from "lucide-react";

/*
 * Datum/Uhrzeit, das sich wieder leeren lässt – auch auf iPhone und iPad.
 *
 * iOS-Safari trägt beim Fokussieren eines leeren Datumsfelds sofort das heutige Datum ein, und ein
 * Tipp irgendwo in einem <label> öffnet den Kalender des Felds darin. Deshalb:
 * - Leer zeigt das Feld einen Knopf („Kein Anmeldeschluss“ o. Ä.); erst ein Tipp darauf öffnet den Kalender.
 * - Die Beschriftung ist ein <label for>, das nur das Feld umfasst – der ×-Knopf liegt außerhalb.
 * - × leert, verlässt das Feld und zeigt wieder den Knopf. iOS meldet beim Verlassen noch den Wert aus dem
 *   Kalender und schickt den Tipp teils ein zweites Mal an das, was danach an der Stelle liegt. Darum werden
 *   kurz nach dem Leeren Eingaben und „festlegen“ ignoriert.
 */
const QUIET_MS = 700;
export function DateInput({
  type = "date",
  value,
  onChange,
  label,
  emptyText = uiText("Kein Datum"),
  className = "input",
  clearLabel = uiText("Leeren"),
  min,
  max,
  "aria-label": ariaLabel,
}: {
  type?: "date" | "time" | "datetime-local";
  value: string;
  onChange: (v: string) => void;
  /** Sichtbare Beschriftung über dem Feld (sonst `aria-label`). */
  label?: string;
  /** Text im leeren Zustand, z. B. „Kein Anmeldeschluss“. */
  emptyText?: string;
  className?: string;
  clearLabel?: string;
  min?: string | undefined;
  max?: string | undefined;
  "aria-label"?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const clearedAt = useRef(0);
  const focusEmpty = useRef(false);
  const quiet = () => Date.now() - clearedAt.current < QUIET_MS;

  useEffect(() => {
    if (focusEmpty.current && !value && !editing) {
      focusEmpty.current = false;
      btnRef.current?.focus({ preventScroll: true });
    }
  });
  const name = label ?? ariaLabel ?? "";

  const start = () => {
    if (quiet()) return;
    // Im selben Tipp fokussieren – nur dann öffnet iOS den Kalender direkt.
    flushSync(() => setEditing(true));
    ref.current?.focus();
    try {
      ref.current?.showPicker?.();
    } catch {
      /* nicht überall erlaubt – Fokus genügt */
    }
  };
  const clear = () => {
    clearedAt.current = Date.now();
    focusEmpty.current = true;
    ref.current?.blur();
    setEditing(false);
    onChange("");
  };

  const field =
    value || editing ? (
      <input
        ref={ref}
        id={id}
        className={`${className} min-w-0 flex-1`}
        type={type}
        value={value}
        min={min}
        max={max}
        aria-label={label ? undefined : ariaLabel}
        onChange={(e) => {
          if (!quiet()) onChange(e.target.value);
        }}
        onBlur={() => !value && setEditing(false)}
      />
    ) : (
      <button ref={btnRef} type="button" id={id} className={`${className} min-w-0 flex-1 cursor-pointer text-left text-mute`} aria-label={uiText("{0}: {1} – festlegen", name, emptyText)} onClick={start}>
        {emptyText}
      </button>
    );

  return (
    <div className="min-w-0">
      {label && (
        <label htmlFor={id} className="label">
          {label}
        </label>
      )}
      <div className="flex min-w-0 items-center gap-1">
        {field}
        {value && (
          <button
            type="button"
            className="icon-btn size-8 shrink-0 text-mute hover:text-ink"
            aria-label={clearLabel}
            title={clearLabel}
            onClick={clear}
          >
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
