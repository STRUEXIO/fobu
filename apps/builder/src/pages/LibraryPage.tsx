import { useEffect, useState } from "react";
import { ArrowLeft, LayoutTemplate, Pencil, Trash2 } from "lucide-react";
import { isField } from "@fobu/schema";
import { themeContrastWarnings } from "@fobu/engine";
import { api, ApiError, type BrandKit, type DataSource, type LibraryItem, type OwnTemplate } from "../lib/api";
import { Link } from "../lib/router";
import { LoadError } from "../components/LoadError";

const fmt = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" });
type Tab = "marke" | "vorlagen" | "bausteine" | "daten";

/** Gemeinsame Wiederverwendung im Team: Markenpakete, eigene Vorlagen, Bausteine. */
export function LibraryPage() {
  const [tab, setTab] = useState<Tab>("marke");
  const [kits, setKits] = useState<BrandKit[] | null>(null);
  const [templates, setTemplates] = useState<OwnTemplate[] | null>(null);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [sources, setSources] = useState<DataSource[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => {
    setError(null);
    Promise.all([api.brandKits(), api.templates(), api.library(), api.dataSources()]).then(
      ([k, t, l, d]) => (setKits(k), setTemplates(t), setItems(l), setSources(d)),
      (e) => setError(e instanceof ApiError ? e.message : "Bibliothek konnte nicht geladen werden."),
    );
  };
  useEffect(load, []);
  const act = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      setMsg(done);
      load();
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "Aktion fehlgeschlagen.");
    }
  };
  const rename = (current: string, save: (name: string) => Promise<unknown>) => {
    const name = window.prompt("Neuer Name", current)?.trim();
    if (name && name !== current) void act(() => save(name), "Umbenannt.");
  };

  return (
    <div className="min-h-full">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/" className="icon-btn" aria-label="Zur Formularübersicht">
          <ArrowLeft size={18} />
        </Link>
        <LayoutTemplate size={18} className="text-fobu" aria-hidden="true" />
        <h1 className="font-bold">Bibliothek</h1>
      </header>
      <main className="mx-auto max-w-4xl space-y-4 px-5 py-6">
        <p className="text-sm text-ink-soft">
          Was hier liegt, steht allen im Team zur Verfügung. Vorlagen und Bausteine werden beim Verwenden kopiert. Markenpakete können Formulare zentral gestalten: Verknüpfte Formulare übernehmen Änderungen, wenn ihr das beim Speichern des Pakets auswählt.
        </p>
        <div role="tablist" aria-label="Bereiche" className="flex gap-1 border-b border-line">
          {(
            [
              ["marke", `Markenpakete (${kits?.length ?? "…"})`],
              ["vorlagen", `Eigene Vorlagen (${templates?.length ?? "…"})`],
              ["bausteine", `Bausteine (${items?.length ?? "…"})`],
              ["daten", `Datenquellen (${sources?.length ?? "…"})`],
            ] as const
          ).map(([v, l]) => (
            <button key={v} role="tab" aria-selected={tab === v} className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === v ? "border-fobu text-ink" : "border-transparent text-mute hover:text-ink"}`} onClick={() => setTab(v)}>
              {l}
            </button>
          ))}
        </div>
        {error && <LoadError message={error} onRetry={load} />}
        {msg && (
          <p role="status" className="rounded-md bg-fobu-tint p-2.5 text-sm text-fobu-deep">
            {msg}
          </p>
        )}

        {tab === "marke" && kits && (
          <ul className="space-y-2">
            {kits.length === 0 && <li className="text-sm text-mute">Noch keine Markenpakete. Im Editor unter „Design“ → „Gestaltung als Markenpaket speichern“ anlegen.</li>}
            {kits.map((k) => {
              const warn = themeContrastWarnings({ ...k.theme } as never);
              return (
                <li key={k.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] bg-paper p-3 shadow-[var(--shadow-paper)]">
                  <span className="flex overflow-hidden rounded-md border border-line" aria-hidden="true">
                    {(["primary", "background", "text", "surface", "muted"] as const).map((c) => (
                      <span key={c} className="size-6" style={{ background: k.theme.colors[c] }} />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold" style={{ fontFamily: k.theme.fontHeading }}>
                      {k.name}
                    </span>
                    <span className="block text-xs text-mute">
                      {k.forms === 1 ? "1 verknüpftes Formular" : `${k.forms} verknüpfte Formulare`} · {warn.length ? <span className="text-danger">Kontrast prüfen</span> : "Kontraste geprüft"}
                    </span>
                  </span>
                  {k.canChange && (
                    <>
                      <button className="icon-btn" aria-label={`${k.name} umbenennen`} onClick={() => rename(k.name, (name) => api.updateBrandKit(k.id, { name }))}>
                        <Pencil size={15} />
                      </button>
                      <button
                        className="icon-btn hover:text-danger"
                        aria-label={`${k.name} löschen`}
                        onClick={() => {
                          if (window.confirm(`Markenpaket „${k.name}“ löschen? ${k.forms ? `${k.forms} verknüpfte Formulare behalten die Gestaltung als eigene Kopie.` : ""}`)) void act(() => api.deleteBrandKit(k.id), "Markenpaket gelöscht.");
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {tab === "vorlagen" && templates && (
          <ul className="space-y-2">
            {templates.length === 0 && <li className="text-sm text-mute">Noch keine eigenen Vorlagen. Im Editor über „Als Vorlage speichern“ anlegen.</li>}
            {templates.map((t) => {
              const n = t.definition.pages.reduce((a, p) => a + p.blocks.filter(isField).length, 0);
              return (
                <li key={t.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] bg-paper p-3 shadow-[var(--shadow-paper)]">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{t.name}</span>
                    <span className="block text-xs text-mute">
                      {t.description ? `${t.description} · ` : ""}
                      {n} Fragen · aktualisiert {fmt.format(new Date(t.updatedAt))}
                      {t.author ? ` · von ${t.author}` : ""}
                    </span>
                  </span>
                  {t.sourceFormId && (
                    <Link to={`/forms/${t.sourceFormId}`} className="btn-ghost h-8 text-sm">
                      Ursprungsformular
                    </Link>
                  )}
                  {t.canChange && (
                    <>
                      <button className="icon-btn" aria-label={`${t.name} umbenennen`} onClick={() => rename(t.name, (name) => api.updateTemplate(t.id, { name }))}>
                        <Pencil size={15} />
                      </button>
                      <button className="icon-btn hover:text-danger" aria-label={`${t.name} löschen`} onClick={() => window.confirm(`Vorlage „${t.name}“ löschen? Formulare, die daraus entstanden sind, bleiben erhalten.`) && void act(() => api.deleteTemplate(t.id), "Vorlage gelöscht.")}>
                        <Trash2 size={15} />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {tab === "bausteine" && items && (
          <ul className="space-y-2">
            {items.length === 0 && <li className="text-sm text-mute">Noch keine Bausteine. Im Editor bei einer Frage oder Seite „Als Baustein speichern“ wählen.</li>}
            {items.map((i) => {
              const labels = i.content.blocks.filter(isField).map((b) => b.label);
              return (
                <li key={i.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] bg-paper p-3 shadow-[var(--shadow-paper)]">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{i.name}</span>
                    <span className="block truncate text-xs text-mute">
                      {i.kind === "page" ? "Seite" : "Fragen"} · {labels.join(" · ") || "ohne Fragen"}
                    </span>
                  </span>
                  {i.canChange && (
                    <button className="icon-btn hover:text-danger" aria-label={`${i.name} löschen`} onClick={() => window.confirm(`Baustein „${i.name}“ löschen?`) && void act(() => api.deleteLibraryItem(i.id), "Baustein gelöscht.")}>
                      <Trash2 size={15} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {tab === "daten" && sources && <DataSources sources={sources} act={act} />}
      </main>
    </div>
  );
}

const readFile = (f: File) => f.text();

/** Datenquellen: Tabellen (CSV/TSV) für „Auswahl aus Datenquelle“ – hochladen, ersetzen, löschen. */
function DataSources({ sources, act }: { sources: DataSource[]; act: (fn: () => Promise<unknown>, done: string) => Promise<void> }) {
  const [name, setName] = useState("");
  const [csv, setCsv] = useState("");
  return (
    <div className="space-y-4">
      <form
        className="space-y-2 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => api.createDataSource(name.trim(), csv), `Datenquelle „${name.trim()}“ angelegt.`).then(() => (setName(""), setCsv("")));
        }}
      >
        <h2 className="font-bold">Neue Datenquelle</h2>
        <p className="text-sm text-mute">Eine Tabelle mit Kopfzeile, z. B. Standorte, Kurse oder Mitgliedsnummern. In Excel „Speichern unter → CSV“ wählen oder die Zellen kopieren und unten einfügen.</p>
        <label className="block max-w-sm">
          <span className="label">Name</span>
          <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="z. B. Standorte" />
        </label>
        <label className="block">
          <span className="label">CSV-Datei</span>
          <input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onChange={async (e) => e.target.files?.[0] && setCsv(await readFile(e.target.files[0]))} />
        </label>
        <label className="block">
          <span className="label">… oder Tabelle einfügen</span>
          <textarea className="input h-28 py-2 font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={"Bundesland;Ort;PLZ\nBaden-Württemberg;Eberbach;69412"} />
        </label>
        <button className="btn-primary" disabled={!name.trim() || !csv.trim()}>
          Datenquelle anlegen
        </button>
      </form>
      <ul className="space-y-2">
        {sources.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] bg-paper p-3 shadow-[var(--shadow-paper)]">
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{s.name}</span>
              <span className="block truncate text-xs text-mute">
                {s.rowCount} Zeilen · Spalten: {s.columns.join(", ")}
                {s.updatedAt ? ` · Stand ${fmt.format(new Date(s.updatedAt))}` : ""}
              </span>
            </span>
            {s.canChange && (
              <>
                <label className="btn-outline h-8 cursor-pointer text-sm">
                  Daten ersetzen
                  <input
                    type="file"
                    className="sr-only"
                    aria-label={`Neue Daten für ${s.name}`}
                    accept=".csv,.tsv,.txt,text/csv,text/plain"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const text = await readFile(f);
                      void act(async () => {
                        const r = await api.updateDataSource(s.id, { csv: text });
                        if (r.missingColumns.length) window.alert(`Hinweis: Diese Spalten fehlen jetzt: ${r.missingColumns.join(", ")}. Formulare, die sie nutzen, bitte prüfen.`);
                      }, "Daten ersetzt – alle Formulare nutzen ab sofort den neuen Stand.");
                    }}
                  />
                </label>
                <button className="icon-btn hover:text-danger" aria-label={`${s.name} löschen`} onClick={() => window.confirm(`Datenquelle „${s.name}“ löschen? Formulare, die sie nutzen, können die Auswahl dann nicht mehr laden.`) && void act(() => api.deleteDataSource(s.id), "Datenquelle gelöscht.")}>
                  <Trash2 size={15} />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
