import { uiText } from "../lib/editorLanguage";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { FileUp, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useModal } from "../lib/useModal";
import { dedupe, isDefaultLabel, parseList } from "../lib/listImport";

/**
 * Liste einfügen: hineinkopieren (eine Zeile = ein Eintrag) oder Excel/CSV hochladen und Spalte wählen.
 * Anhängen oder vorhandene Einträge ersetzen.
 */
export function ListImportDialog({ title, existing, onImport, onClose }: { title: string; existing: string[]; onImport: (items: string[], mode: "append" | "replace") => void; onClose: () => void }) {
  const ref = useModal(onClose);
  const [text, setText] = useState("");
  const [table, setTable] = useState<{ name: string; rows: string[][] } | null>(null);
  const [col, setCol] = useState(0);
  const [header, setHeader] = useState(true);
  // Nur Vorgaben wie „Option 1“ vorhanden → ersetzen, sonst anhängen
  const [mode, setMode] = useState<"append" | "replace">(existing.some((e) => !isDefaultLabel(e)) ? "append" : "replace");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const items = useMemo(() => {
    if (table) return dedupe(table.rows.slice(header ? 1 : 0).map((r) => r[col] ?? ""));
    return parseList(text);
  }, [text, table, col, header]);
  const known = new Set(existing.map((e) => e.trim().toLocaleLowerCase("de")).filter(Boolean));
  const fresh = mode === "append" ? items.filter((i) => !known.has(i.toLocaleLowerCase("de"))) : items;
  const cols = table ? Math.max(0, ...table.rows.map((r) => r.length)) : 0;

  const load = async (file: File) => {
    setError(null);
    if (file.size > 3 * 1024 * 1024) return setError(uiText("Datei zu groß (höchstens 3 MB)."));
    setBusy(true);
    try {
      if (/\.(txt)$/i.test(file.name)) {
        setTable(null);
        setText(await file.text());
      } else {
        const buf = new Uint8Array(await file.arrayBuffer());
        let bin = "";
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        const { rows } = await api.readTable(file.name, btoa(bin));
        if (!rows.length) throw new ApiError(400, uiText("Die Datei enthält keine Daten."));
        setTable({ name: file.name, rows });
        setCol(0);
        // Kopfzeile vermuten: nur dann, wenn es mehr als eine Zeile gibt
        setHeader(rows.length > 1);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Datei konnte nicht gelesen werden."));
    } finally {
      setBusy(false);
    }
  };

  // Portal: Fragenkarten werden beim Ziehen transformiert – ein fixierter Dialog darin säße falsch.
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="li-h" className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <h2 id="li-h" className="flex-1 font-bold">
            {title} {uiText("einfügen")}
          </h2>
          <button className="icon-btn" aria-label={uiText("Schließen")} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="space-y-3 overflow-auto p-4 text-sm">
          {!table ? (
            <label className="block">
              <span className="label">{uiText("Eine Zeile = ein Eintrag (auch direkt aus Excel oder Word kopiert)")}</span>
              <textarea className="input min-h-40 font-mono text-[13px]" autoFocus value={text} placeholder={uiText("Die Vorträge\nDie Workshops\nDer Austausch")} onChange={(e) => setText(e.target.value)} />
            </label>
          ) : (
            <div className="space-y-2 rounded-md border border-line p-3">
              <p className="flex items-center gap-2">
                <b className="flex-1 truncate">{table.name}</b>
                <button className="text-xs underline" onClick={() => setTable(null)}>
                  {uiText("Stattdessen Text einfügen")}
                </button>
              </p>
              {cols > 1 && (
                <label className="block">
                  <span className="label">{uiText("Spalte")}</span>
                  <select className="input" value={col} onChange={(e) => setCol(Number(e.target.value))}>
                    {Array.from({ length: cols }, (_, i) => (
                      <option key={i} value={i}>
                        {(header && table.rows[0]?.[i]) || uiText("Spalte {0}", i + 1)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> {uiText("Erste Zeile ist eine Überschrift")}
              </label>
            </div>
          )}
          <label className="btn-outline inline-flex h-9 cursor-pointer">
            <FileUp size={15} aria-hidden="true" /> {busy ? uiText("Wird gelesen …") : uiText("Excel oder CSV hochladen")}
            <input type="file" className="sr-only" accept=".xlsx,.csv,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])} />
          </label>
          {existing.some((e) => e.trim()) && (
            <fieldset className="flex flex-wrap gap-4">
              <legend className="sr-only">{uiText("Vorhandene Einträge")}</legend>
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === "append"} onChange={() => setMode("append")} /> {uiText("Anhängen")}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" checked={mode === "replace"} onChange={() => setMode("replace")} /> {uiText("Vorhandene ersetzen")}
              </label>
            </fieldset>
          )}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          {items.length > 0 && (
            <div>
              <p className="label" role="status">
                {uiText("Vorschau:")} {fresh.length} {fresh.length === 1 ? uiText("Eintrag") : uiText("Einträge")}
                {mode === "append" && items.length > fresh.length ? (" " + uiText("({0} schon vorhanden)", items.length - fresh.length)) : ""}
              </p>
              <ol className="max-h-40 list-decimal overflow-auto rounded-md bg-desk py-2 pl-8 pr-3 text-[13px]">
                {fresh.slice(0, 100).map((i) => (
                  <li key={i}>{i}</li>
                ))}
                {fresh.length > 100 && <li className="list-none text-mute">{uiText("… und")} {fresh.length - 100} {uiText("weitere")}</li>}
              </ol>
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button className="btn-ghost h-9" onClick={onClose}>
            {uiText("Abbrechen")}
          </button>
          <button
            className="btn-primary h-9"
            disabled={!fresh.length}
            onClick={() => {
              onImport(fresh, mode);
              onClose();
            }}
          >
            {fresh.length ? uiText("{0} übernehmen", fresh.length) : uiText("Übernehmen")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
