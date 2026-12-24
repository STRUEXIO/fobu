import { useRef } from "preact/hooks";

/*
 * Datumsfeld leeren auf iPhone/iPad: Beim Verlassen meldet iOS noch den Wert aus dem offenen Kalender
 * nach, und manchmal landet der Tipp ein zweites Mal im Feld. Kurz nach dem Leeren werden Eingaben
 * deshalb ignoriert.
 */
const QUIET_MS = 700;

export function useClearGuard() {
  const at = useRef(0);
  return {
    active: () => Date.now() - at.current < QUIET_MS,
    clear: (e: Event, apply: () => void) => {
      at.current = Date.now();
      const active = document.activeElement as HTMLElement | null;
      const box = (e.currentTarget as HTMLElement | null)?.parentElement;
      if (active && box?.contains(active)) active.blur();
      apply();
    },
  };
}
