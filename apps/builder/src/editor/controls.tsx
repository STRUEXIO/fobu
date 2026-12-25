import { uiText } from "../lib/editorLanguage";
import { type ReactNode } from "react";
import { X } from "lucide-react";
import type { Draft } from "immer";
import { type Block, type FormDefinition } from "@fobu/schema";
import { locate, useEditor } from "../lib/store";

/* Bausteine des Seitenpanels: Abschnitt, Schalter, Eingaben, Auswahl, Panel-Rahmen. */

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-4 last:border-0">
      <h3 className="mb-3 text-xs font-bold text-ink-soft">{title}</h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}
export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-3">
      <span>
        <span className="block text-sm">{label}</span>
        {hint && <span className="block text-xs text-mute">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span
        aria-hidden="true"
        className="relative mt-0.5 h-5 w-9 shrink-0 rounded-full bg-line-strong transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-fobu peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-fobu/50"
      />
    </label>
  );
}
export function NumberInput({ label, value, onChange, min, max, step, placeholder, hint }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void; min?: number; max?: number; step?: number; placeholder?: string; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <input
        className="input"
        type="number"
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
      />
      {hint && <span className="mt-1 block text-xs text-mute">{hint}</span>}
    </label>
  );
}
export function TextInput({ label, value, onChange, placeholder, hint }: { label: string; value: string | undefined; onChange: (v: string | undefined) => void; placeholder?: string; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <input className="input" value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)} />
      {hint && <span className="mt-1 block text-xs text-mute">{hint}</span>}
    </label>
  );
}
/** Auswahl mit kurzer Erklärung je Option (Radiogruppe). */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string, string]>; onChange: (v: T) => void }) {
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="grid gap-1.5">
        {options.map(([v, l, hint]) => (
          <label key={v} className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-2 text-sm ${value === v ? "border-fobu bg-fobu-tint/50" : "border-line hover:border-line-strong"}`}>
            <input type="radio" className="mt-1 accent-[var(--color-fobu)]" checked={value === v} onChange={() => onChange(v)} />
            <span>
              <span className="block font-semibold">{l}</span>
              <span className="block text-xs text-mute">{hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Panel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <aside aria-label={title} className="flex h-full w-full flex-col border-l border-line bg-paper">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
        <h2 className="text-sm font-bold">{title}</h2>
        <button className="btn-ghost h-8 px-2 md:w-8 md:px-0" onClick={onClose}>
          <X size={16} aria-hidden="true" />
          {/* Mobil sichtbar beschriftet, am Desktop nur für Screenreader */}
          <span className="md:sr-only">{uiText("Zurück zum Formular")}</span>
        </button>
      </header>
      <div className="flex-1 overflow-y-auto">{children}</div>
    </aside>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div>
      <span className="label">{label}</span>
      <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1 rounded-lg bg-desk p-0.5">
        {options.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} className={`btn h-8 flex-1 px-2 text-xs ${value === v ? "bg-paper shadow-sm" : "text-mute"}`} onClick={() => onChange(v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}
export function useBlockPatch(blockId: string) {
  const change = useEditor((s) => s.change);
  return (patch: (b: Draft<Block> & Record<string, unknown>) => void, scope?: string) =>
    change((d) => {
      const loc = locate(d as FormDefinition, blockId);
      if (loc) patch(d.pages[loc.pageIndex]!.blocks[loc.blockIndex] as Draft<Block> & Record<string, unknown>);
    }, scope);
}
