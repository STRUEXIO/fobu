import { uiText } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { type Field, type FormDefinition, isField } from "@fobu/schema";
import { api, type DataSource } from "../lib/api";
import { Link } from "../lib/router";
import { locate, useEditor } from "../lib/store";

type LookupField = Extract<Field, { type: "lookup" }>;
/** Felder, die sich aus einer Datenquelle vorbelegen lassen (Text). */
const FILLABLE = new Set(["short_text", "long_text", "email", "phone", "url"]);

/** Einstellungen „Auswahl aus Datenquelle“: Quelle, Spalten, abhängige Auswahl, Vorbelegung. */
export function LookupSettings({ field }: { field: LookupField }) {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const [sources, setSources] = useState<DataSource[] | null>(null);
  useEffect(() => void api.dataSources().then(setSources, () => setSources([])), []);
  const src = sources?.find((s) => s.id === field.source.sourceId);
  const cols = src?.columns ?? [];

  const patch = (fn: (f: LookupField) => void, scope?: string) =>
    change((d) => {
      const loc = locate(d as FormDefinition, field.id);
      if (loc) fn(d.pages[loc.pageIndex]!.blocks[loc.blockIndex] as LookupField);
    }, scope);
  const setSource = (k: keyof LookupField["source"], v: string) => patch((f) => void (v ? ((f.source as Record<string, string>)[k] = v) : delete (f.source as Record<string, string>)[k]));

  // Frühere Fragen (für abhängige Auswahl) und Ziele der Vorbelegung.
  const all = def.pages.flatMap((p) => p.blocks.filter(isField));
  const pos = all.findIndex((f) => f.id === field.id);
  const earlier = all.slice(0, pos).filter((f) => ["lookup", "dropdown", "single_choice", "short_text"].includes(f.type));
  const fillable = all.filter((f) => f.id !== field.id && FILLABLE.has(f.type));

  if (!sources) return <p className="text-xs text-mute">{uiText("Datenquellen werden geladen …")}</p>;
  if (!sources.length)
    return (
      <p className="text-sm text-ink-soft">
        {uiText("Noch keine Datenquelle. Unter")}{" "}
        <Link to="/bibliothek" className="text-fobu underline">
          {uiText("Bibliothek → Datenquellen")}
        </Link>{" "}
        {uiText("eine Tabelle (CSV, aus Excel gespeichert) hochladen.")}
      </p>
    );
  const sel = (label: string, value: string, options: string[], onChange: (v: string) => void, empty = "–") => (
    <label className="block">
      <span className="label">{label}</span>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{empty}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="space-y-3">
      <label className="block">
        <span className="label">{uiText("Datenquelle")}</span>
        <select className="input" value={field.source.sourceId} onChange={(e) => patch((f) => void (f.source = { sourceId: e.target.value, valueColumn: "" }))}>
          <option value="">{uiText("Bitte wählen …")}</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.rowCount} {uiText("Zeilen)")}
            </option>
          ))}
        </select>
      </label>
      {src && (
        <>
          {sel(uiText("Wert (wird gespeichert)"), field.source.valueColumn, cols, (v) => setSource("valueColumn", v), uiText("Spalte wählen …"))}
          {sel(uiText("Angezeigter Text"), field.source.labelColumn ?? "", cols, (v) => setSource("labelColumn", v), uiText("wie Wert"))}
          <fieldset className="space-y-2 rounded-md border border-line p-2.5">
            <legend className="px-1 text-xs font-semibold text-mute">{uiText("Abhängige Auswahl (optional)")}</legend>
            <p className="text-xs text-mute">{uiText("Zeigt nur Zeilen, deren Spalte zur Antwort einer früheren Frage passt – z. B. Orte zum gewählten Bundesland.")}</p>
            {sel(uiText("Spalte"), field.source.filterColumn ?? "", cols, (v) => setSource("filterColumn", v))}
            <label className="block">
              <span className="label">{uiText("muss passen zu Frage")}</span>
              <select className="input" value={field.source.filterFieldId ?? ""} onChange={(e) => setSource("filterFieldId", e.target.value)}>
                <option value="">–</option>
                {earlier.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label || f.key}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
          <fieldset className="space-y-2 rounded-md border border-line p-2.5">
            <legend className="px-1 text-xs font-semibold text-mute">{uiText("Andere Felder vorbelegen (optional)")}</legend>
            <p className="text-xs text-mute">{uiText("Nur diese Spalten werden an den Browser gegeben. Die Felder bleiben änderbar.")}</p>
            {field.fill.map((m, i) => (
              <div key={i} className="flex items-end gap-2">
                <div className="flex-1">{sel(uiText("Spalte {0}", i + 1), m.column, cols, (v) => patch((f) => void (f.fill[i]!.column = v)))}</div>
                <label className="block flex-1">
                  <span className="label">{uiText("→ Feld")}</span>
                  <select className="input" value={m.fieldId} onChange={(e) => patch((f) => void (f.fill[i]!.fieldId = e.target.value))}>
                    {fillable.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label || f.key}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="icon-btn mb-1" aria-label={uiText("Vorbelegung {0} entfernen", i + 1)} onClick={() => patch((f) => void f.fill.splice(i, 1))}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {fillable.length > 0 && field.fill.length < 10 && (
              <button className="btn-ghost h-8 px-2 text-fobu" onClick={() => patch((f) => void f.fill.push({ column: cols[0] ?? "", fieldId: fillable[0]!.id }))}>
                <Plus size={14} /> {uiText("Vorbelegung hinzufügen")}
              </button>
            )}
          </fieldset>
          <p className="text-xs text-mute">{uiText("Neue Daten hochladen (Bibliothek → Datenquellen) wirkt sofort auf alle Formulare. Beim Absenden prüft der Server die Auswahl erneut.")}</p>
        </>
      )}
      {field.source.sourceId && sources.length > 0 && !src && <p className="text-xs text-danger">{uiText("Die gewählte Datenquelle gibt es nicht mehr.")}</p>}
    </div>
  );
}
