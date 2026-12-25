import { uiText } from "../lib/editorLanguage";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Braces } from "lucide-react";
import type { FormDefinition } from "@fobu/schema";
import { indexForm } from "@fobu/engine";
import { useEditor } from "../lib/store";

/*
 * Platzhalter verständlich machen: Statt `{{field:vorname}}` sehen Einsteiger „Vorname“ als Baustein,
 * wählen ihn aus einer Liste und können einen Ersatztext angeben. Gespeichert wird weiter die Syntax.
 */

export type PlaceholderScope = "field" | "var" | "hidden";
export interface PlaceholderOption {
  scope: PlaceholderScope;
  name: string;
  label: string;
  group: string;
}

export const PLACEHOLDER_RE = /\{\{\s*(field|var|hidden)\s*:\s*([a-z][a-z0-9_]*)\s*(?:\|([^}]*))?\}\}/g;

export const placeholderSyntax = (p: { scope: string; name: string; fallback?: string | null }) => `{{${p.scope}:${p.name}${p.fallback ? `|${p.fallback.replace(/[{}|]/g, "")}` : ""}}}`;

const plain = (s: string) => s.replace(/\{\{[^}]*\}\}/g, "…").replace(/\*\*|__|\*|_/g, "").trim();

/** Was eingesetzt wird: Fragen (in Formularreihenfolge), Variablen, URL-Parameter. */
export function placeholderOptions(def: FormDefinition | null): PlaceholderOption[] {
  if (!def) return [];
  const fields = indexForm(def).fields.map((f) => ({ scope: "field" as const, name: f.key, label: plain(f.label) || f.key, group: uiText("Antworten") }));
  const vars = [...def.variables.map((v) => v.name), ...(def.scoring.enabled ? [def.scoring.variable] : [])]
    .filter((v, i, a) => a.indexOf(v) === i)
    .map((name) => ({ scope: "var" as const, name, label: name, group: uiText("Variablen") }));
  const hidden = def.hiddenFields.map((h) => ({ scope: "hidden" as const, name: h.name, label: h.name, group: uiText("Aus dem Link (URL-Parameter)") }));
  return [...fields, ...vars, ...hidden];
}

/** Lesbarer Name eines Platzhalters; `null`, wenn es ihn im Formular nicht (mehr) gibt. */
export function placeholderLabel(def: FormDefinition | null, scope: string, name: string): string | null {
  return placeholderOptions(def).find((o) => o.scope === scope && o.name === name)?.label ?? null;
}

/** Text mit Platzhaltern so zeigen, wie Einsteiger ihn lesen: „Hallo «Vorname»!“ */
export function readablePlaceholders(def: FormDefinition | null, text: string): string {
  return text.replace(PLACEHOLDER_RE, (_m, scope: string, name: string, fb?: string) => {
    const label = placeholderLabel(def, scope, name) ?? uiText("unbekannt: {0}", name);
    return `«${label}${fb?.trim() ? (" " + uiText("– sonst „{0}“", fb.trim())) : ""}»`;
  });
}

/** Liste zum Auswählen (Popover am Knopf). */
export function PlaceholderMenu({ anchor, onPick, onClose }: { anchor: HTMLElement; onPick: (o: PlaceholderOption) => void; onClose: () => void }) {
  const def = useEditor((s) => s.def);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const options = placeholderOptions(def).filter((o) => !q || `${o.label} ${o.name}`.toLowerCase().includes(q.toLowerCase()));
  const r = anchor.getBoundingClientRect();
  const top = Math.min(r.bottom + 4, window.innerHeight - 320);
  const left = Math.max(8, Math.min(r.left, window.innerWidth - 300));

  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node) && onClose();
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [anchor, onClose]);

  let lastGroup = "";
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={uiText("Antwort einsetzen")}
      className="fixed z-[60] w-72 rounded-[var(--radius-card)] border border-line bg-paper p-2 text-sm shadow-xl"
      style={{ top, left }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose())}
    >
      <p className="mb-1.5 px-1 text-xs text-mute">{uiText("Setzt später die Angabe der ausfüllenden Person ein – z. B. ihren Vornamen.")}</p>
      <input className="input mb-1 h-8" autoFocus placeholder={uiText("Suchen …")} aria-label={uiText("Platzhalter suchen")} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="max-h-60 overflow-auto" role="listbox" aria-label={uiText("Platzhalter")}>
        {options.map((o) => {
          const head = o.group !== lastGroup ? ((lastGroup = o.group), o.group) : null;
          return (
            <li key={`${o.scope}:${o.name}`} role="presentation">
              {head && <p className="px-1 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wide text-mute">{head}</p>}
              <button type="button" role="option" aria-selected="false" className="flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-left hover:bg-desk focus:bg-desk focus:outline-none" onClick={() => onPick(o)}>
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                <code className="shrink-0 text-[11px] text-mute">{o.name}</code>
              </button>
            </li>
          );
        })}
        {!options.length && <li className="px-2 py-3 text-mute">{q ? uiText("Nichts gefunden.") : uiText("Noch keine Fragen im Formular.")}</li>}
      </ul>
    </div>,
    document.body,
  );
}

/**
 * Knopf „Antwort einsetzen“ für einfache Eingabefelder und Textbereiche: fügt die Syntax an der Cursorposition ein.
 */
export function InsertPlaceholderButton({ target, value, onChange, className = "" }: { target: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>; value: string; onChange: (v: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const caret = useRef<[number, number] | null>(null);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`inline-flex min-h-6 items-center gap-1 text-xs text-fobu-deep hover:underline ${className}`}
        onMouseDown={() => {
          const el = target.current;
          caret.current = el ? [el.selectionStart ?? value.length, el.selectionEnd ?? value.length] : null;
        }}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <Braces size={13} aria-hidden="true" /> {uiText("Antwort einsetzen")}
      </button>
      {open && btn.current && (
        <PlaceholderMenu
          anchor={btn.current}
          onClose={() => setOpen(false)}
          onPick={(o) => {
            setOpen(false);
            const [a, b] = caret.current ?? [value.length, value.length];
            const ins = placeholderSyntax(o);
            onChange(value.slice(0, a) + ins + value.slice(b));
            requestAnimationFrame(() => {
              const el = target.current;
              if (!el) return;
              el.focus();
              el.setSelectionRange(a + ins.length, a + ins.length);
            });
          }}
        />
      )}
    </>
  );
}

/** Unter einfachen Eingabefeldern: wie der Text mit eingesetzten Antworten gelesen wird. */
export function PlaceholderPreview({ text, className = "" }: { text: string; className?: string }) {
  const def = useEditor((s) => s.def);
  if (!text.includes("{{")) return null;
  return <p className={`text-xs text-mute ${className}`}>{uiText("Wird angezeigt als:")} {readablePlaceholders(def, text)}</p>;
}

/** Einzeiliges Feld mit „Antwort einsetzen“ und lesbarer Vorschau (z. B. Betreff einer E-Mail). */
export function PlaceholderInput({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <label className="label" htmlFor={`ph-${label}`}>
          {label}
        </label>
        <InsertPlaceholderButton target={ref} value={value} onChange={onChange} />
      </div>
      <input id={`ph-${label}`} ref={ref} className="input" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      <PlaceholderPreview text={value} className="mt-1" />
    </div>
  );
}
