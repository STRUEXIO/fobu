import { uiText } from "../lib/editorLanguage";
import { useState } from "react";
import { useModal } from "../lib/useModal";
import { createPortal } from "react-dom";
import { AlertTriangle, FileUp, X } from "lucide-react";
import { type FormDefinition, isField } from "@fobu/schema";
import { api, ApiError } from "../lib/api";
import { navigate } from "../lib/router";
import { catalogFor } from "../lib/catalog";

type Source = "text" | "google" | "json";

const EXAMPLE = uiText("# Anmeldung Sommerfest\nVorname *\nE-Mail *\nWie viele Personen kommen mit? (Zahl)\n\n## Essen\nWas möchtest du essen? *\n- Vegetarisch\n- Mit Fleisch\n- Sonstiges\n\nWas bringst du mit?\n[] Salat\n[] Kuchen\n\nAnmerkungen");

/** Import: Fragenliste als Text, öffentliches Google-Formular oder Fobu-Datei → Vorschau → Entwurf. */
export function ImportDialog({ onClose, folderId = null }: { onClose: () => void; folderId?: string | null }) {
  const dialogRef = useModal(onClose);
  const [source, setSource] = useState<Source>("text");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ definition: FormDefinition; warnings: string[] } | null>(null);

  const run = async (body: Parameters<typeof api.importPreview>[0]) => {
    setBusy(true);
    setError(null);
    setPreview(null);
    try {
      setPreview(await api.importPreview(body));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Import fehlgeschlagen."));
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!preview) return;
    const form = await api.createForm(preview.definition.title, preview.definition, folderId);
    navigate(`/forms/${form.id}`);
  };

  const fields = preview ? preview.definition.pages.flatMap((p) => p.blocks.filter(isField)) : [];

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="imp-h" className="max-h-full w-full max-w-2xl overflow-y-auto rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id="imp-h" className="font-bold">
            {uiText("Formular importieren")}
          </h2>
          <button className="icon-btn" aria-label={uiText("Schließen")} autoFocus onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="space-y-4 p-5">
          <div role="tablist" aria-label={uiText("Quelle")} className="flex gap-1 rounded-lg bg-desk p-0.5">
            {(
              [
                ["text", uiText("Fragen als Text")],
                ["google", uiText("Google Forms")],
                ["json", uiText("Fobu-Datei")],
              ] as Array<[Source, string]>
            ).map(([v, l]) => (
              <button key={v} role="tab" aria-selected={source === v} className={`btn h-8 flex-1 ${source === v ? "bg-paper shadow-sm" : "text-mute"}`} onClick={() => (setSource(v), setPreview(null), setError(null))}>
                {l}
              </button>
            ))}
          </div>

          {source === "text" && (
            <div className="space-y-2">
              <p className="text-sm text-mute">
                {uiText("Eine Frage pro Zeile,")} <code>*</code> {uiText("= Pflicht, Optionen mit")} <code>-</code> {uiText("(eine Antwort) oder")} <code>[]</code> {uiText("(mehrere),")} <code>---</code> {uiText("oder")} <code>{uiText("## Titel")}</code> {uiText("= neue Seite, Typ optional in Klammern wie")} <code>{uiText("(Zahl)")}</code>, <code>{uiText("(Datum)")}</code>, <code>{uiText("(ja/nein)")}</code>{uiText(". Funktioniert auch mit aus Word kopierten Listen.")}
              </p>
              <textarea className="input h-56 py-2 font-mono text-sm" aria-label={uiText("Fragen als Text")} placeholder={EXAMPLE} value={text} onChange={(e) => setText(e.target.value)} />
              <div className="flex gap-2">
                <button className="btn-primary" disabled={busy || !text.trim()} onClick={() => void run({ source: "text", text })}>
                  {uiText("Vorschau")}
                </button>
                {!text && (
                  <button className="btn-ghost" onClick={() => setText(EXAMPLE)}>
                    {uiText("Beispiel einsetzen")}
                  </button>
                )}
              </div>
            </div>
          )}

          {source === "google" && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run({ source: "google", url });
              }}
            >
              <p className="text-sm text-mute">{uiText("Link zum Ausfüllen des Google-Formulars (docs.google.com/forms/… oder forms.gle/…). Das Formular muss ohne Google-Anmeldung erreichbar sein; übernommen werden Fragen, Optionen und Abschnitte – keine Antworten.")}</p>
              <div className="flex gap-2">
                <input className="input" type="url" required placeholder="https://forms.gle/…" aria-label={uiText("Link zum Google-Formular")} value={url} onChange={(e) => setUrl(e.target.value)} />
                <button className="btn-primary shrink-0" disabled={busy || !url}>
                  {busy ? uiText("Lädt …") : uiText("Vorschau")}
                </button>
              </div>
            </form>
          )}

          {source === "json" && (
            <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line p-8 text-center hover:border-fobu">
              <FileUp size={22} className="text-mute" aria-hidden="true" />
              <span className="text-sm">
                {uiText("Fobu-Datei (.json) wählen – z. B. aus einer anderen Fobu-Installation")}
                <br />
                <span className="text-mute">{uiText("Im Editor unter „Teilen“ → „Als Datei sichern“ erzeugt")}</span>
              </span>
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const parsed = JSON.parse(await file.text()) as { definition?: unknown };
                    void run({ source: "json", definition: parsed.definition ?? parsed });
                  } catch {
                    setError(uiText("Die Datei ist kein gültiges JSON."));
                  }
                }}
              />
            </label>
          )}

          {error && (
            <p role="alert" className="rounded-md bg-danger-tint p-3 text-sm text-danger">
              {error}
            </p>
          )}

          {preview && (
            <section aria-labelledby="imp-prev" className="space-y-3 rounded-lg border border-line p-4">
              <h3 id="imp-prev" className="font-semibold">
                {preview.definition.title}
              </h3>
              <p className="text-sm text-mute">
                {preview.definition.pages.length} {preview.definition.pages.length === 1 ? uiText("Seite") : uiText("Seiten")} · {fields.length} {uiText("Fragen · davon")} {fields.filter((f) => f.required).length} {uiText("Pflicht")}
              </p>
              <ol className="max-h-40 list-decimal space-y-0.5 overflow-y-auto pl-5 text-sm">
                {fields.slice(0, 40).map((f) => (
                  <li key={f.id}>
                    {f.label}
                    {f.required ? " *" : ""} <span className="text-xs text-mute">({catalogFor(f.type)?.label ?? f.type})</span>
                  </li>
                ))}
              </ol>
              {preview.warnings.length > 0 && (
                <ul className="space-y-1 rounded-md bg-warn-tint p-3 text-sm text-warn">
                  {preview.warnings.map((w) => (
                    <li key={w} className="flex gap-1.5">
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> {w}
                    </li>
                  ))}
                </ul>
              )}
              <button className="btn-primary" onClick={() => void create()}>
                {uiText("Als Entwurf anlegen")}
              </button>
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
