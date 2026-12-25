import { uiText } from "../lib/editorLanguage";
import { useState } from "react";
import { useModal } from "../lib/useModal";
import { createPortal } from "react-dom";
import { Library, X } from "lucide-react";
import type { Asset, AssetKind } from "../lib/api";
import { AssetBrowser } from "./AssetBrowser";

/** Auswahldialog: Datei aus der Bibliothek wählen (oder dort direkt hochladen). */
export function AssetPicker({ kind, title, onPick, onClose }: { kind: AssetKind | "any"; title: string; onPick: (a: Asset) => void; onClose: () => void }) {
  const dialogRef = useModal(onClose);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pick-h" className="flex max-h-full w-full max-w-5xl flex-col overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id="pick-h" className="font-bold">
            {title}
          </h2>
          <button className="icon-btn" aria-label={uiText("Schließen")} autoFocus onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="overflow-y-auto p-5">
          <AssetBrowser pick={kind} onPick={(a) => (onPick(a), onClose())} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Eingabe für Bild-/Datei-Adressen: Bibliothek oder eigener Link. */
export function MediaInput({ label, value, kind, onChange, onAsset }: { label: string; value: string | undefined; kind: AssetKind | "any"; onChange: (v: string | undefined) => void; onAsset?: (a: Asset) => void }) {
  const [open, setOpen] = useState(false);
  const fromLibrary = !!value?.startsWith("/api/v1/public/assets/");
  // Platzhalter neuer Blöcke (example.org) gelten als „noch keine Datei“.
  const empty = !value || value.startsWith("https://example.org/");
  return (
    <div className="space-y-1.5">
      <span className="label">{label}</span>
      {!empty && kind === "image" && <img src={value} alt="" className="max-h-24 rounded-md border border-line bg-desk object-contain p-1" />}
      <div className="flex gap-1.5">
        <button type="button" className={`${empty ? "btn-primary" : "btn-outline"} h-9 shrink-0`} onClick={() => setOpen(true)}>
          <Library size={15} /> {empty ? uiText("Aus Bibliothek") : uiText("Ändern")}
        </button>
        {!empty && (
          <button type="button" className="btn-ghost h-9 shrink-0" onClick={() => onChange(undefined)}>
            {uiText("Entfernen")}
          </button>
        )}
      </div>
      <details className="text-xs text-mute">
        <summary className="cursor-pointer">{fromLibrary ? uiText("Datei aus der Bibliothek") : uiText("Oder Adresse (https://…) eingeben")}</summary>
        <input className="input mt-1" aria-label={uiText("{0}: Adresse", label)} placeholder="https://…" value={empty ? "" : (value ?? "")} onChange={(e) => onChange(e.target.value.trim() || undefined)} />
      </details>
      {open && (
        <AssetPicker
          kind={kind}
          title={label}
          onPick={(a) => {
            onChange(a.url);
            onAsset?.(a);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
