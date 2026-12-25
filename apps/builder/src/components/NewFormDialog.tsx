import { uiText } from "../lib/editorLanguage";
import { useEffect, useMemo, useState } from "react";
import { useModal } from "../lib/useModal";
import { createPortal } from "react-dom";
import { ArrowLeft, FilePlus2, FileUp, Search, Sparkles, UserRound, X } from "lucide-react";
import { FormDefinition } from "@fobu/schema";
import { api, ApiError } from "../lib/api";
import { navigate } from "../lib/router";
import { builtins, type Template, templatePreview } from "../lib/templates";
import { FormThumb } from "./FormThumb";
import { AiCreate } from "./AiCreate";
import { ImportDialog } from "./ImportDialog";
import { Preview } from "../editor/Preview";

const OWN = "__eigene";

type View = { kind: "gallery" } | { kind: "template"; t: Template } | { kind: "ai" };

/** Neues Formular: leer, mit KI, importiert oder aus einer Vorlage – mit Vorschau vor dem Anlegen. */
export function NewFormDialog({ folderId, aiEnabled, onClose }: { folderId: string | null; aiEnabled: boolean; onClose: () => void }) {
  const { templates: TEMPLATES, categories: CATEGORIES } = useMemo(builtins, []);
  const dialogRef = useModal(onClose);
  const [view, setView] = useState<View>({ kind: "gallery" });
  const [category, setCategory] = useState<string>("");
  const [q, setQ] = useState("");
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Eigene Vorlagen des Arbeitsbereichs – gleiche Galerie, Kopie beim Anlegen. */
  const [own, setOwn] = useState<Template[]>([]);
  useEffect(
    () =>
      void api.templates().then(
        (list) =>
          setOwn(
            list.map((t) => ({
              slug: `own:${t.id}`,
              title: t.name,
              description: t.description || uiText("Eigene Vorlage"),
              input: t.definition as unknown as Template["input"],
              category: "intern",
              useCase: t.description || uiText("Eigene Vorlage aus eurem Team."),
              highlights: [uiText("Eigene Vorlage"), ...(t.author ? [uiText("von {0}", t.author)] : [])],
            })),
          ),
        () => {},
      ),
    [],
  );
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const pool = category === OWN ? own : category ? TEMPLATES.filter((t) => t.category === category) : [...own, ...TEMPLATES];
    return pool.filter((t) => !term || `${t.title} ${t.description} ${t.useCase ?? ""} ${(t.highlights ?? []).join(" ")}`.toLowerCase().includes(term));
  }, [category, q, own]);
  const counts = useMemo(() => new Map(CATEGORIES.map(([id]) => [id, TEMPLATES.filter((t) => t.category === id).length])), []);

  const create = async (title: string, definition?: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const form = await api.createForm(title, definition, folderId);
      navigate(`/forms/${form.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Anlegen fehlgeschlagen."));
      setBusy(false);
    }
  };
  const empty = () =>
    create(uiText("Neues Formular"), { schemaVersion: 1, settings: { language: document.documentElement.lang }, title: uiText("Neues Formular"), pages: [{ id: "p_start", blocks: [] }], endings: [{ id: "e_danke", title: uiText("Danke!") }] });

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-2 sm:p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="new-h" className="flex h-full max-h-[52rem] w-full max-w-6xl flex-col overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-line px-5 py-3">
          {view.kind !== "gallery" && (
            <button className="icon-btn" aria-label={uiText("Zurück zur Auswahl")} onClick={() => setView({ kind: "gallery" })}>
              <ArrowLeft size={17} />
            </button>
          )}
          <h2 id="new-h" className="flex-1 font-bold">
            {view.kind === "template" ? view.t.title : view.kind === "ai" ? uiText("Mit KI erstellen") : uiText("Neues Formular")}
          </h2>
          <button className="icon-btn" aria-label={uiText("Schließen")} autoFocus onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        {error && (
          <p role="alert" className="mx-5 mt-3 rounded-md bg-danger-tint p-3 text-sm text-danger">
            {error}
          </p>
        )}

        {view.kind === "gallery" && (
          <div className="grid min-h-0 flex-1 md:grid-cols-[15rem_1fr]">
            <aside className="space-y-4 overflow-y-auto border-b border-line p-4 md:border-r md:border-b-0">
              <div className="space-y-1.5">
                <button className="flex w-full items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 text-left text-sm font-semibold hover:border-fobu" disabled={busy} onClick={() => void empty()}>
                  <FilePlus2 size={17} className="text-fobu" aria-hidden="true" />
                  <span>
                    {uiText("Leer starten")}
                    <span className="block text-xs font-normal text-mute">{uiText("Ohne Vorlage, ohne Fragen")}</span>
                  </span>
                </button>
                <button className="flex w-full items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 text-left text-sm font-semibold hover:border-fobu" disabled={busy} onClick={() => void create(uiText("Neues Formular"))}>
                  <UserRound size={17} className="text-fobu" aria-hidden="true" />
                  <span>
                    {uiText("Mit Name & E-Mail")}
                    <span className="block text-xs font-normal text-mute">{uiText("Die zwei häufigsten Felder")}</span>
                  </span>
                </button>
                {aiEnabled && (
                  <button className="flex w-full items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 text-left text-sm font-semibold hover:border-fobu" onClick={() => setView({ kind: "ai" })}>
                    <Sparkles size={17} className="text-fobu" aria-hidden="true" />
                    <span>
                      {uiText("Mit KI beschreiben")}
                      <span className="block text-xs font-normal text-mute">{uiText("In Worten sagen, was du brauchst")}</span>
                    </span>
                  </button>
                )}
                <button className="flex w-full items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 text-left text-sm font-semibold hover:border-fobu" onClick={() => setImporting(true)}>
                  <FileUp size={17} className="text-fobu" aria-hidden="true" />
                  <span>
                    {uiText("Importieren")}
                    <span className="block text-xs font-normal text-mute">{uiText("Fragenliste, Google Forms, Datei")}</span>
                  </span>
                </button>
              </div>
              <nav aria-label={uiText("Vorlagen nach Bereich")} className="space-y-0.5 text-sm">
                <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-mute">{uiText("Vorlagen")}</p>
                <button className={`flex w-full justify-between rounded-md px-2 py-1.5 text-left ${category === "" ? "bg-fobu-tint font-semibold text-fobu-deep" : "hover:bg-black/5"}`} aria-pressed={category === ""} onClick={() => setCategory("")}>
                  {uiText("Alle")} <span className="text-mute">{TEMPLATES.length + own.length}</span>
                </button>
                {own.length > 0 && (
                  <button className={`flex w-full justify-between rounded-md px-2 py-1.5 text-left ${category === OWN ? "bg-fobu-tint font-semibold text-fobu-deep" : "hover:bg-black/5"}`} aria-pressed={category === OWN} onClick={() => setCategory(OWN)}>
                    {uiText("Eigene Vorlagen")} <span className="text-mute">{own.length}</span>
                  </button>
                )}
                {CATEGORIES.filter(([id]) => (counts.get(id) ?? 0) > 0).map(([id, label]) => (
                  <button key={id} className={`flex w-full justify-between gap-2 rounded-md px-2 py-1.5 text-left ${category === id ? "bg-fobu-tint font-semibold text-fobu-deep" : "hover:bg-black/5"}`} aria-pressed={category === id} onClick={() => setCategory(id)}>
                    <span className="truncate">{label}</span> <span className="text-mute">{counts.get(id)}</span>
                  </button>
                ))}
              </nav>
            </aside>
            <section className="min-h-0 overflow-y-auto p-4" aria-label={uiText("Vorlagen")}>
              <label className="relative mb-4 block max-w-md">
                <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-mute" aria-hidden="true" />
                <input className="input pl-9" type="search" placeholder={uiText("Vorlagen durchsuchen, z. B. Anmeldung, Feedback, Quiz")} aria-label={uiText("Vorlagen durchsuchen")} value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
              {shown.length === 0 && <p className="text-sm text-mute">{uiText("Keine passende Vorlage – starte leer oder beschreibe dein Formular der KI.")}</p>}
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4">
                {shown.map((t) => (
                  <li key={t.slug}>
                    <button className="group w-full overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper text-left transition hover:border-fobu hover:shadow-md" onClick={() => setView({ kind: "template", t })}>
                      <FormThumb title={t.title} p={templatePreview(t)} />
                      <span className="block px-3 pt-2.5 font-semibold">{t.title}</span>
                      <span className="block px-3 pb-3 text-sm text-mute">{t.description}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}

        {view.kind === "template" && <TemplateDetail t={view.t} busy={busy} onUse={(title) => void create(title, { ...view.t.input, title })} />}

        {view.kind === "ai" && (
          <div className="overflow-y-auto p-5">
            <AiCreate folderId={folderId} />
          </div>
        )}
      </div>
      {importing && <ImportDialog folderId={folderId} onClose={() => setImporting(false)} />}
    </div>,
    document.body,
  );
}

function TemplateDetail({ t, busy, onUse }: { t: Template; busy: boolean; onUse: (title: string) => void }) {
  const def = useMemo(() => FormDefinition.parse(t.input), [t]);
  const p = templatePreview(t);
  const [title, setTitle] = useState(t.title);
  return (
    <div className="grid min-h-0 flex-1 lg:grid-cols-[1fr_20rem]">
      <div className="min-h-[24rem] bg-desk">
        <Preview def={def} />
      </div>
      <aside className="space-y-4 overflow-y-auto border-t border-line p-5 lg:border-t-0 lg:border-l">
        <p className="text-sm text-ink-soft">{t.useCase ?? t.description}</p>
        <dl className="grid grid-cols-3 gap-2 text-center">
          {[
            [String(p.pageCount), p.pageCount === 1 ? uiText("Seite") : uiText("Seiten")],
            [String(p.fieldCount), uiText("Fragen")],
            [p.mode === "conversational" ? uiText("Eine") : uiText("Alle"), p.mode === "conversational" ? uiText("Frage je Schritt") : uiText("Fragen je Seite")],
          ].map(([v, l]) => (
            <div key={l} className="rounded-lg bg-desk p-2">
              <dt className="sr-only">{l}</dt>
              <dd className="text-lg font-bold tabular-nums">{v}</dd>
              <dd className="text-[11px] text-mute">{l}</dd>
            </div>
          ))}
        </dl>
        {t.highlights && (
          <ul className="flex flex-wrap gap-1.5">
            {t.highlights.map((h) => (
              <li key={h} className="rounded-full bg-fobu-tint px-2.5 py-0.5 text-xs font-semibold text-fobu-deep">
                {h}
              </li>
            ))}
          </ul>
        )}
        <form
          className="space-y-2 border-t border-line pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            onUse(title.trim() || t.title);
          }}
        >
          <label className="block">
            <span className="label">{uiText("Titel deines Formulars")}</span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <button className="btn-primary w-full" disabled={busy}>
            {busy ? uiText("Wird angelegt …") : uiText("Mit dieser Vorlage starten")}
          </button>
          <p className="text-xs text-mute">{uiText("Du bekommst eine eigene Kopie als Entwurf – alles lässt sich anpassen. Probier das Formular links direkt aus.")}</p>
        </form>
      </aside>
    </div>
  );
}
