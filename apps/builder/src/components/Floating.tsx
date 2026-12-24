import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/*
 * Schwebende Menüs und Auswahllisten: immer im Portal mit fester Position am Knopf.
 * So schneidet sie kein Container mit `overflow` ab und keine Leiste mit eigener Ebene verdeckt sie.
 * Unter dem Knopf, wenn dort genug Platz ist – sonst darüber; nie aus dem Fenster heraus (sonst scrollt die Liste).
 */

const GAP = 6;
const EDGE = 8;

interface Pos {
  top: number;
  left: number;
  maxHeight: number;
}

function place(anchor: DOMRect, w: number, h: number, align: "start" | "end"): Pos {
  const below = window.innerHeight - anchor.bottom - GAP - EDGE;
  const above = anchor.top - GAP - EDGE;
  const down = h <= below || below >= above;
  const maxHeight = Math.max(120, down ? below : above);
  const top = down ? anchor.bottom + GAP : Math.max(EDGE, anchor.top - GAP - Math.min(h, maxHeight));
  const wanted = align === "end" ? anchor.right - w : anchor.left;
  const left = Math.min(Math.max(EDGE, wanted), Math.max(EDGE, window.innerWidth - w - EDGE));
  return { top, left, maxHeight };
}

export function Floating({
  anchor,
  onClose,
  children,
  align = "end",
  className = "",
  role,
  label,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  children: ReactNode;
  align?: "start" | "end";
  className?: string;
  role?: string;
  label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);

  const update = () => {
    if (!anchor || !ref.current) return;
    setPos(place(anchor.getBoundingClientRect(), ref.current.offsetWidth, ref.current.scrollHeight, align));
  };
  useLayoutEffect(update, [anchor]);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor?.contains(t)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
      anchor?.focus();
    };
    // Beim Scrollen mitwandern (Liste/Seite), bei Größenänderung neu ausrichten.
    const reflow = (e: Event) => {
      if (e.type === "scroll" && ref.current?.contains(e.target as Node)) return;
      update();
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", reflow);
    window.addEventListener("scroll", reflow, true);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", reflow);
      window.removeEventListener("scroll", reflow, true);
    };
  });

  // Erster Eintrag bekommt den Fokus (Tastaturbedienung), sobald das Menü steht.
  useEffect(() => {
    if (pos && role === "menu") ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
  }, [!!pos]);

  return createPortal(
    <div
      ref={ref}
      role={role}
      aria-label={label}
      className={`fixed z-50 overflow-y-auto rounded-lg border border-line bg-paper p-1 shadow-xl ${className}`}
      style={pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight } : { top: 0, left: 0, visibility: "hidden" }}
    >
      {children}
    </div>,
    document.body,
  );
}
