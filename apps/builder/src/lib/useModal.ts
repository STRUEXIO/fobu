import { type RefObject, useEffect, useRef } from "react";

/*
 * Gemeinsames Verhalten modaler Dialoge nach dem W3C-Dialogmuster
 * (https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/):
 * - Fokus bleibt im Dialog (Tab/Umschalt+Tab laufen im Kreis),
 * - Escape schließt den obersten Dialog,
 * - der Hintergrund ist inaktiv (`inert`) – auch für Screenreader,
 * - beim Schließen kehrt der Fokus zum auslösenden Element zurück.
 * Verschachtelte Dialoge (z. B. Freigabe aus der Medienbibliothek) werden als Stapel behandelt.
 */

const FOCUSABLE = 'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),iframe,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';

const stack: Array<{ el: HTMLElement; close: () => void }> = [];

/*
 * Auslöser zuverlässig erkennen: Safari (und iOS) fokussieren Schaltflächen beim Klicken nicht –
 * `document.activeElement` ist dann `body`. Deshalb das zuletzt angeklickte bzw. angetippte
 * bedienbare Element merken und nutzen, wenn kurz darauf ein Dialog aufgeht.
 */
let lastPointer: { el: HTMLElement; at: number } | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (e) => {
      const el = e.target instanceof Element ? e.target.closest<HTMLElement>(FOCUSABLE) : null;
      lastPointer = el ? { el, at: Date.now() } : null;
    },
    true,
  );
}

/** Element, das den Dialog geöffnet hat: Tastaturfokus, sonst der eben angeklickte/angetippte Knopf. */
function currentOpener(): HTMLElement | null {
  const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  if (active) return active;
  return lastPointer && Date.now() - lastPointer.at < 2000 && lastPointer.el.isConnected ? lastPointer.el : null;
}
const madeInert = new Set<Element>();

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest("[inert]") && (el.offsetParent !== null || el === document.activeElement));
}

function applyInert() {
  for (const el of madeInert) el.removeAttribute("inert");
  madeInert.clear();
  const top = stack[stack.length - 1];
  if (!top) return;
  for (const child of [...document.body.children]) {
    if (child.contains(top.el) || child.tagName === "SCRIPT" || child.hasAttribute("inert")) continue;
    child.setAttribute("inert", "");
    madeInert.add(child);
  }
}

function onKeyDown(e: KeyboardEvent) {
  const top = stack[stack.length - 1];
  if (!top) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    top.close();
    return;
  }
  if (e.key !== "Tab") return;
  const items = focusables(top.el);
  if (!items.length) {
    e.preventDefault();
    top.el.focus();
    return;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = document.activeElement as HTMLElement | null;
  if (e.shiftKey && (active === first || !top.el.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !top.el.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}

/** Ref an das Element mit `role="dialog"` hängen. */
export function useModal<T extends HTMLElement = HTMLDivElement>(onClose: () => void, opener?: HTMLElement | null): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // Auslöser schon beim ersten Rendern merken – `autoFocus` im Dialog verschiebt den Fokus noch vor dem Effekt.
  const openerRef = useRef<HTMLElement | null | undefined>(undefined);
  if (openerRef.current === undefined) openerRef.current = opener ?? (typeof document !== "undefined" ? currentOpener() : null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const opener = openerRef.current ?? null;
    const entry = { el, close: () => closeRef.current() };
    if (!stack.length) document.addEventListener("keydown", onKeyDown, true);
    stack.push(entry);
    applyInert();
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    // Fokus in den Dialog – ein vorhandenes autoFocus-Element hat Vorrang.
    if (!el.contains(document.activeElement)) (focusables(el)[0] ?? el).focus();

    return () => {
      const i = stack.indexOf(entry);
      if (i >= 0) stack.splice(i, 1);
      applyInert();
      if (!stack.length) document.removeEventListener("keydown", onKeyDown, true);
      // Fokus zurück zum Auslöser, sofern er noch existiert und nicht inaktiv ist.
      // Erst nach dem Aufheben von `inert` (gleicher Tick) – sonst ignoriert der Browser den Fokus.
      if (opener && opener.isConnected && !opener.closest("[inert]")) opener.focus({ preventScroll: true });
    };
  }, []);

  return ref;
}
