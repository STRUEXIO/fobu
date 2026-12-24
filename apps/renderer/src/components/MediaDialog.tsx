import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { t } from "../lib/i18n";

/** Große Ansicht im nativen <dialog>: Fokusfalle, Esc und Hintergrund-Sperre liefert der Browser. */
export function MediaDialog({ label, onClose, children, extra }: { label: string; onClose: () => void; children: ComponentChildren; extra?: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
    return () => d.open && d.close();
  }, []);
  return (
    <dialog ref={ref} class="fb-dialog" aria-label={label} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <div class="fb-dialog-bar">
        <span class="fb-dialog-title">{label}</span>
        {extra}
        <button type="button" class="fb-dialog-close" aria-label={t.dialogClose} onClick={() => ref.current?.close()}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <div class="fb-dialog-body">{children}</div>
    </dialog>
  );
}

