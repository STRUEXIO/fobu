import { uiText } from "../lib/editorLanguage";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { type CatalogEntry, CATALOG, catalogFor, searchCatalog } from "../lib/catalog";
import { guessFieldType } from "../lib/field-type";

/** Häufig genutzte Feldtypen (nur in diesem Browser gezählt). */
const USAGE_KEY = "fobu.fieldUsage";
function usage(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(USAGE_KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}
function countUse(type: string) {
  try {
    const u = usage();
    u[type] = (u[type] ?? 0) + 1;
    localStorage.setItem(USAGE_KEY, JSON.stringify(u));
  } catch {
    /* egal */
  }
}
function favorites(): CatalogEntry[] {
  const u = usage();
  return Object.entries(u)
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([type]) => CATALOG.find((c) => c.type === type))
    .filter((c): c is CatalogEntry => !!c)
    .map((c) => ({ ...c, group: "Häufig genutzt" as const }));
}

/**
 * Tally-Prinzip: Frage einfach eintippen + Enter → passender Fragetyp (E-Mail, Telefon, Datum … erraten, sonst Text).
 * „/“ öffnet die Typauswahl (filterbar, Pfeiltasten, Enter, Esc).
 */
export function SlashInsert({ onInsert, autoFocus, compact }: { onInsert: (entry: CatalogEntry, label: string) => void; autoFocus?: boolean; compact?: boolean }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(t);
  }, [note]);
  const inputRef = useRef<HTMLInputElement>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const listId = useId();

  const query = text.startsWith("/") ? text.slice(1) : "";
  const results = useMemo(() => (query.trim() ? searchCatalog(query) : [...favorites(), ...CATALOG]), [query, open]);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);
  useEffect(() => setActive(0), [query]);

  const choose = (entry: CatalogEntry | undefined, label = "") => {
    if (!entry) return;
    countUse(entry.type);
    onInsert(entry, label);
    setText("");
    setOpen(false);
  };

  return (
    <div className={`relative ${compact ? "" : "mt-2"}`}>
      <div className="flex items-center gap-2 rounded-md px-1 text-mute focus-within:text-ink">
        <button
          type="button"
          className="icon-btn"
          aria-label={uiText("Element hinzufügen")}
          // Fokus im Eingabefeld lassen – sonst schließt dessen onBlur das gerade geöffnete Menü wieder.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            clearTimeout(blurTimer.current);
            setText("/");
            setOpen(true);
            inputRef.current?.focus();
          }}
        >
          <Plus size={18} />
        </button>
        <input
          ref={inputRef}
          className="ghost-input h-10 text-[15px]"
          placeholder={uiText("Frage eintippen oder / für Feldtypen")}
          value={text}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(e.target.value.startsWith("/"));
          }}
          onFocus={() => clearTimeout(blurTimer.current)}
          onBlur={() => (blurTimer.current = setTimeout(() => setOpen(false), 120))}
          onKeyDown={(e) => {
            if (open) {
              if (e.key === "ArrowDown") (e.preventDefault(), setActive((a) => Math.min(a + 1, results.length - 1)));
              else if (e.key === "ArrowUp") (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
              else if (e.key === "Enter") (e.preventDefault(), choose(results[active]));
              else if (e.key === "Escape") (e.preventDefault(), setOpen(false), setText(""));
              return;
            }
            if (e.key === "Enter" && text.trim()) {
              e.preventDefault();
              const entry = catalogFor(guessFieldType(text));
              choose(entry, text.trim());
              setNote(entry.type === "short_text" ? null : uiText("Als „{0}“ angelegt – Fragetyp im Seitenpanel änderbar.", entry.label));
            }
          }}
        />
      </div>
      <p role="status" className="ml-11 mt-1 text-xs text-mute">
        {note}
      </p>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={uiText("Feldtypen")}
          className="absolute left-10 top-11 z-30 max-h-80 w-72 overflow-auto rounded-lg border border-line bg-paper p-1 shadow-xl"
        >
          {results.length === 0 && <li className="px-3 py-2 text-sm text-mute">{uiText("Kein Feldtyp gefunden")}</li>}
          {results.map((r, i) => {
            const Icon = r.icon;
            const showGroup = i === 0 || results[i - 1]!.group !== r.group;
            return (
              <li key={`${r.group}:${r.type}:${r.label}`} role="presentation">
                {showGroup && <div className="px-2.5 pb-1 pt-2 text-[11px] font-semibold text-mute">{uiText(r.group)}</div>}
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm ${i === active ? "bg-fobu-tint text-fobu-deep" : ""}`}
                  onMouseEnter={() => setActive(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(r);
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                  {r.label}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
