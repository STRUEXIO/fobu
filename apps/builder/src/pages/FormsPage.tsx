import { uiText, uiRegion } from "../lib/editorLanguage";
import { EditorLanguagePicker, useEditorText } from "../lib/editorLanguage";
import { Floating } from "../components/Floating";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useModal } from "../lib/useModal";
import {
  Archive,
  ArchiveRestore,
  BarChart3,
  ChevronRight,
  ExternalLink,
  FilePlus2,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  Globe,
  LayoutGrid,
  Layers,
  Library,
  List,
  LogOut,
  MoreHorizontal,
  Pencil,
  Search,
  Share2,
  Shield,
  Star,
  Trash2,
  UserRound,
  LayoutTemplate,
  Contact,
} from "lucide-react";
import { api, atLeast, type Folder, type FormSummary, type Level, type Me } from "../lib/api";
import { Link, navigate } from "../lib/router";
import { Brand, StatusPill } from "../components/Brand";
import { ShareDialog } from "../components/ShareDialog";
import { FormThumb } from "../components/FormThumb";
// Vorlagengalerie (37 Vorlagen, Live-Vorschau) erst beim Öffnen laden.
const NewFormDialog = lazy(() => import("../components/NewFormDialog").then((m) => ({ default: m.NewFormDialog })));

const fmt = { format: (value: Date | number) => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "medium", timeStyle: "short" }).format(value) };
const ago = (iso: string | null) => {
  if (!iso) return null;
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return uiText("vor {0} Min.", Math.max(1, m));
  const h = Math.round(m / 60);
  if (h < 48) return uiText("vor {0} Std.", h);
  return uiText("vor {0} Tagen", Math.round(h / 24));
};

type Status = "active" | "draft" | "live" | "closed" | "archived";
type Sort = "updated" | "title" | "submissions" | "lastSubmission";
const pref = <T extends string>(key: string, fallback: T) => (localStorage.getItem(`fobu-${key}`) as T | null) ?? fallback;

export function FormsPage({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const tr = useEditorText();
  const [forms, setForms] = useState<FormSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [warnings, setWarnings] = useState(0);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [rootAccess, setRootAccess] = useState<Level | null>(null);
  const [current, setCurrent] = useState<string | null | "all">(() => {
    const v = sessionStorage.getItem("fobu-folder");
    return v === null || v === "all" ? "all" : v === "root" ? null : v;
  });
  const [share, setShare] = useState<{ type: "folder" | "form"; id: string; title: string } | null>(null);
  const [moving, setMoving] = useState<FormSummary | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [sort, setSort] = useState<Sort>(() => pref("sort", "updated"));
  const [view, setView] = useState<"list" | "cards">(() => pref("view", "cards"));
  const [onlyFav, setOnlyFav] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [approvals, setApprovals] = useState(0);

  const load = () => {
    void api.forms().then(setForms, () => setError(uiText("Formulare konnten nicht geladen werden.")));
    void api.folders().then((r) => (setFolders(r.folders), setRootAccess(r.rootAccess)));
  };
  useEffect(() => {
    load();
    api.aiStatus().then((r) => setAiEnabled(r.enabled), () => {});
    api.myApprovals().then((r) => setApprovals(r.length), () => {});
    if (me.role === "admin") api.systemStatus(true).then((s) => setWarnings(s.warnings.length), () => {});
  }, []);
  useEffect(() => sessionStorage.setItem("fobu-folder", current === "all" ? "all" : current === null ? "root" : current), [current]);
  useEffect(() => localStorage.setItem("fobu-view", view), [view]);
  useEffect(() => localStorage.setItem("fobu-sort", sort), [sort]);

  const folder = typeof current === "string" && current !== "all" ? folders.find((f) => f.id === current) : undefined;
  const hereAccess: Level | null = current === "all" || current === null ? rootAccess : (folder?.access ?? null);
  const canCreateForm = atLeast(hereAccess, "edit");
  const canCreateFolder = atLeast(hereAccess, "manage");
  const path: Folder[] = [];
  for (let f = folder; f; f = folders.find((x) => x.id === f!.parentId)) path.unshift(f);
  const sub = folders.filter((f) => (current === "all" ? false : f.parentId === current));
  const searching = q.trim().length > 0;

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = (forms ?? []).filter((f) => {
      if (!searching && current !== "all" && f.folderId !== current) return false;
      if (term && !`${f.title} ${f.preview.description}`.toLowerCase().includes(term)) return false;
      if (onlyFav && !f.favorite) return false;
      if (status === "archived") return !!f.archivedAt;
      if (f.archivedAt) return false;
      return status === "active" || f.status === status;
    });
    const by: Record<Sort, (a: FormSummary, b: FormSummary) => number> = {
      updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
      title: (a, b) => a.title.localeCompare(b.title, "de"),
      submissions: (a, b) => b.submissions - a.submissions,
      lastSubmission: (a, b) => (b.lastSubmissionAt ?? "").localeCompare(a.lastSubmissionAt ?? ""),
    };
    // Favoriten immer zuerst
    return list.sort((a, b) => Number(b.favorite) - Number(a.favorite) || by[sort](a, b));
  }, [forms, current, q, status, sort, onlyFav, searching]);

  const patchForm = (id: string, p: Partial<FormSummary>) => setForms((fs) => fs?.map((f) => (f.id === id ? { ...f, ...p } : f)) ?? null);
  const newFolder = async (parentId: string | null) => {
    const name = prompt(uiText("Name des neuen Ordners"));
    if (!name?.trim()) return;
    const f = await api.createFolder(name.trim(), parentId);
    load();
    setCurrent(f.id);
  };
  const actions: FormActions = {
    favorite: (f) => api.setFavorite(f.id, !f.favorite).then(() => patchForm(f.id, { favorite: !f.favorite })),
    share: (f) => setShare({ type: "form", id: f.id, title: f.title }),
    move: (f) => setMoving(f),
    listed: (f) => api.setListed(f.id, !f.listed).then(() => patchForm(f.id, { listed: !f.listed })),
    archive: (f) => api.setArchived(f.id, !f.archivedAt).then(load),
    remove: async (f) => {
      if (!confirm(uiText("„{0}“ mit allen {1} Antworten endgültig löschen? Tipp: „Archivieren“ blendet es nur aus.", f.title, f.submissions))) return;
      await api.deleteForm(f.id);
      load();
    },
  };
  const folderName = (id: string | null) => (id ? folders.find((x) => x.id === id)?.name : undefined);

  return (
    <div className="min-h-full">
      <header className="flex h-14 items-center justify-between border-b border-line bg-paper px-5">
        <Brand />
        <div className="flex items-center gap-1 text-sm text-mute sm:gap-3">
          {warnings > 0 && (
            <Link to="/admin/system" className="btn-ghost h-8 text-warn" title={tr("Systemstatus")}>
              ⚠ {warnings} {warnings === 1 ? tr("Hinweis") : tr("Hinweise")}
            </Link>
          )}
          <Link to="/bibliothek" className="btn-ghost h-8" title={tr("Markenpakete, eigene Vorlagen, Bausteine")}>
            <LayoutTemplate size={15} aria-hidden="true" /> <span className="sr-only sm:not-sr-only">{tr("Bibliothek")}</span>
          </Link>
          <Link to="/empfaenger" className="btn-ghost h-8" title={tr("Empfängerlisten für Einladungen")}>
            <Contact size={15} aria-hidden="true" /> <span className="sr-only sm:not-sr-only">{tr("Empfänger")}</span>
          </Link>
          <Link to="/dateien" className="btn-ghost h-8">
            <Library size={15} aria-hidden="true" /> <span className="sr-only sm:not-sr-only">{tr("Dateien")}</span>
          </Link>
          {me.role === "admin" && (
            <Link to="/admin/erscheinungsbild" className="btn-ghost h-8">
              <Shield size={15} aria-hidden="true" /> <span className="sr-only sm:not-sr-only">{uiText("Administration")}</span>
            </Link>
          )}
          <Link to="/konto" className="btn-ghost h-8">
            <UserRound size={15} aria-hidden="true" /> <span className="sr-only sm:not-sr-only">{tr("Mein Konto")}</span>
          </Link>
          <EditorLanguagePicker />
          <span className="hidden lg:inline">{me.email}</span>
          <button className="icon-btn" aria-label={tr("Abmelden")} title={tr("Abmelden")} onClick={() => api.logout().then((r) => (r.logoutUrl ? window.location.assign(r.logoutUrl) : onLogout()))}>
            <LogOut size={16} />
          </button>
        </div>
      </header>
      {approvals > 0 && (
        <div className="border-b border-line bg-warn-tint px-5 py-2 text-sm">
          <Link to="/freigaben" className="font-semibold text-warn underline-offset-2 hover:underline">
            {approvals === 1 ? uiText("1 Freigabe wartet auf dich") : uiText("{0} Freigaben warten auf dich", approvals)} →
          </Link>
        </div>
      )}

      <div className="mx-auto grid max-w-7xl gap-6 px-5 py-8 md:grid-cols-[14rem_1fr]">
        {/* Mobil: Ordner einklappbar, damit die Formulare sofort sichtbar sind. */}
        <button className="btn-outline h-9 w-full justify-between md:hidden" aria-expanded={foldersOpen} aria-controls="fobu-folders" onClick={() => setFoldersOpen((o) => !o)}>
          <span className="flex items-center gap-2">
            <FolderIcon size={15} aria-hidden="true" /> {current === "all" ? tr("Alle Formulare") : current === null ? tr("Ohne Ordner") : (folderName(current) ?? tr("Ordner"))}
          </span>
          <ChevronRight size={15} aria-hidden="true" className={`transition-transform ${foldersOpen ? "rotate-90" : ""}`} />
        </button>
        <nav id="fobu-folders" aria-label={tr("Ordner")} className={`space-y-1 text-sm ${foldersOpen ? "" : "max-md:hidden"}`}>
          <button className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-semibold ${current === "all" ? "bg-fobu-tint text-fobu-deep" : "hover:bg-black/5"}`} aria-current={current === "all" ? "page" : undefined} onClick={() => setCurrent("all")}>
            <Layers size={15} aria-hidden="true" /> {tr("Alle Formulare")}</button>
          <button className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${current === null ? "bg-fobu-tint font-semibold text-fobu-deep" : "hover:bg-black/5"}`} aria-current={current === null ? "page" : undefined} onClick={() => setCurrent(null)}>
            <FolderIcon size={15} aria-hidden="true" /> {tr("Ohne Ordner")}</button>
          <FolderTree folders={folders} parentId={null} current={current} onSelect={setCurrent} depth={0} />
          {atLeast(rootAccess, "manage") && (
            <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-mute hover:bg-black/5 hover:text-ink" onClick={() => void newFolder(null)}>
              <FolderPlus size={15} aria-hidden="true" /> {tr("Neuer Ordner")}</button>
          )}
        </nav>

        <main className="min-w-0">
          <nav aria-label={tr("Pfad")} className="mb-1 flex flex-wrap items-center gap-1 text-sm text-mute">
            <button className="hover:text-ink" onClick={() => setCurrent("all")}>
              {tr("Formulare")}</button>
            {path.map((f) => (
              <span key={f.id} className="flex items-center gap-1">
                <ChevronRight size={13} aria-hidden="true" />
                <button className="hover:text-ink" onClick={() => setCurrent(f.id)}>
                  {f.name}
                </button>
              </span>
            ))}
          </nav>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold tracking-tight">{folder ? folder.name : current === null ? tr("Ohne Ordner") : tr("Formulare")}</h1>
            <div className="flex flex-wrap gap-2">
              {folder && atLeast(folder.access, "manage") && (
                <>
                  <button className="btn-ghost h-9" onClick={() => setShare({ type: "folder", id: folder.id, title: folder.name })}>
                    <Share2 size={15} /> {uiText("Freigeben")}
                  </button>
                  <button
                    className="icon-btn h-9 w-9"
                    aria-label={tr("Ordner umbenennen")}
                    title={uiText("Umbenennen")}
                    onClick={async () => {
                      const name = prompt(uiText("Neuer Name"), folder.name);
                      if (name?.trim()) await api.updateFolder(folder.id, { name: name.trim() }).then(load);
                    }}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    className="icon-btn h-9 w-9 hover:text-danger"
                    aria-label={tr("Ordner löschen")}
                    title={tr("Ordner löschen")}
                    onClick={async () => {
                      if (!confirm(uiText("Ordner „{0}“ löschen? Enthaltene Formulare und Unterordner wandern eine Ebene nach oben.", folder.name))) return;
                      await api.deleteFolder(folder.id);
                      setCurrent(folder.parentId);
                      load();
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </>
              )}
              {canCreateFolder && current !== "all" && (
                <button className="btn-outline h-9" onClick={() => void newFolder(current)}>
                  <FolderPlus size={15} /> {uiText("Unterordner")}
                </button>
              )}
              {canCreateForm && (
                <button className="btn-primary" onClick={() => setCreating(true)}>
                  <FilePlus2 size={16} /> {tr("Neues Formular")}</button>
              )}
            </div>
          </div>

          <div className="mb-4 flex flex-wrap items-center gap-2" role="search">
            <label className="relative min-w-48 flex-1 sm:max-w-xs">
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-mute" aria-hidden="true" />
              <input className="input pl-9" type="search" placeholder={current === "all" ? tr("Formulare suchen") : tr("In allen Ordnern suchen")} aria-label={tr("Formulare suchen")} value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
            <select className="input h-9 w-40" aria-label={uiText("Status")} value={status} onChange={(e) => setStatus(e.target.value as Status)}>
              <option value="active">{tr("Alle aktiven")}</option>
              <option value="live">{uiText("Online")}</option>
              <option value="draft">{tr("Entwürfe")}</option>
              <option value="closed">{tr("Geschlossen")}</option>
              <option value="archived">{tr("Archiv")}</option>
            </select>
            <select className="input h-9 w-48" aria-label={tr("Sortierung")} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="updated">{tr("Zuletzt geändert")}</option>
              <option value="lastSubmission">{tr("Neueste Antwort")}</option>
              <option value="submissions">{tr("Meiste Antworten")}</option>
              <option value="title">{uiText("Name A–Z")}</option>
            </select>
            <button className={`btn h-9 px-3 ${onlyFav ? "bg-warn-tint text-warn" : "btn-ghost"}`} aria-pressed={onlyFav} onClick={() => setOnlyFav((v) => !v)}>
              <Star size={15} className={onlyFav ? "fill-current" : ""} /> {tr("Favoriten")}</button>
            <div role="group" aria-label={tr("Darstellung")} className="ml-auto flex gap-0.5 rounded-lg bg-desk p-0.5">
              <button className={`icon-btn h-8 w-8 ${view === "cards" ? "bg-paper shadow-sm" : ""}`} aria-pressed={view === "cards"} aria-label={tr("Karten")} title={tr("Karten")} onClick={() => setView("cards")}>
                <LayoutGrid size={15} />
              </button>
              <button className={`icon-btn h-8 w-8 ${view === "list" ? "bg-paper shadow-sm" : ""}`} aria-pressed={view === "list"} aria-label={tr("Liste")} title={tr("Liste")} onClick={() => setView("list")}>
                <List size={15} />
              </button>
            </div>
          </div>

          {sub.length > 0 && !searching && (
            <ul className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {sub.map((f) => (
                <li key={f.id}>
                  <button className="flex w-full items-center gap-2 rounded-[var(--radius-card)] border border-line bg-paper px-4 py-3 text-left font-semibold hover:border-fobu" onClick={() => setCurrent(f.id)}>
                    <FolderIcon size={16} className="text-fobu" aria-hidden="true" /> {f.name}
                  </button>
                </li>
              ))}
            </ul>
          )}

          {error && <p className="rounded-md bg-danger-tint p-3 text-danger">{error}</p>}
          {forms && shown.length === 0 && (
            <div className="rounded-[var(--radius-card)] border border-dashed border-line-strong p-10 text-center text-mute">
              {searching || onlyFav || status !== "active"
                ? uiText("Nichts gefunden – Filter anpassen.")
                : current === "all"
                  ? canCreateForm
                    ? tr("Noch keine Formulare.")
                    : tr("Dir ist noch kein Formular freigegeben.")
                  : uiText("In diesem Ordner liegen keine Formulare.")}
              {canCreateForm && !searching && status === "active" && (
                <div className="mt-4">
                  <button className="btn-primary" onClick={() => setCreating(true)}>
                    <FilePlus2 size={16} /> {tr("Neues Formular")}</button>
                </div>
              )}
            </div>
          )}
          <p className="sr-only" role="status">
            {forms ? uiText("{0} Formulare", shown.length) : ""}
          </p>

          {view === "cards" ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(15.5rem,1fr))] gap-4">
              {shown.map((f) => (
                <li key={f.id} className="group relative flex flex-col overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)] transition hover:shadow-md">
                  <Link to={atLeast(f.access, "edit") ? `/forms/${f.id}` : `/forms/${f.id}/antworten`} className="block" aria-hidden="true" tabIndex={-1}>
                    <FormThumb title={f.title} p={f.preview} />
                  </Link>
                  <div className="flex flex-1 flex-col gap-1 p-3.5">
                    <div className="flex items-start gap-2">
                      <Link to={atLeast(f.access, "edit") ? `/forms/${f.id}` : `/forms/${f.id}/antworten`} className="min-w-0 flex-1 font-semibold leading-snug hover:text-fobu">
                        {f.title}
                      </Link>
                      <FavButton f={f} onToggle={() => void actions.favorite(f)} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-mute">
                      <StatusPill status={f.status} />
                      {f.listed && (
                        <span className="inline-flex items-center gap-1" title={uiText("Auf der Startseite")}>
                          <Globe size={12} aria-hidden="true" /> {uiText("Startseite")}
                        </span>
                      )}
                      {current === "all" && folderName(f.folderId) && (
                        <span className="inline-flex items-center gap-1">
                          <FolderIcon size={12} aria-hidden="true" /> {folderName(f.folderId)}
                        </span>
                      )}
                    </div>
                    <div className="mt-auto flex items-end justify-between gap-2 pt-2">
                      <Link to={`/forms/${f.id}/antworten`} className="text-sm hover:text-fobu">
                        {atLeast(f.access, "responses") ? (
                          <>
                            <span className="font-bold tabular-nums">{f.submissions}</span> <span className="text-mute">{uiText("Antworten")}</span>
                            {f.recent > 0 && <span className="ml-1.5 rounded-full bg-fobu-tint px-1.5 text-xs font-semibold text-fobu-deep">+{f.recent} {uiText("in 7 Tagen")}</span>}
                            {f.lastSubmissionAt && <span className="block text-xs text-mute">{uiText("zuletzt")} {ago(f.lastSubmissionAt)}</span>}
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-mute">
                            <BarChart3 size={14} /> {uiText("Auswertung")}
                          </span>
                        )}
                      </Link>
                      <FormMenu f={f} actions={actions} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            shown.length > 0 && (
              <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
                {shown.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                    <FavButton f={f} onToggle={() => void actions.favorite(f)} />
                    <div className="min-w-0 flex-1">
                      <Link to={atLeast(f.access, "edit") ? `/forms/${f.id}` : `/forms/${f.id}/antworten`} className="block truncate font-semibold hover:text-fobu">
                        {f.title}
                      </Link>
                      <span className="text-sm text-mute">
                        {uiText("Geändert")} {fmt.format(new Date(f.updatedAt))}
                        {current === "all" && folderName(f.folderId) ? ` · ${folderName(f.folderId)}` : ""}
                        {f.listed ? (" " + uiText("· auf der Startseite")) : ""}
                      </span>
                    </div>
                    <StatusPill status={f.status} />
                    <Link to={`/forms/${f.id}/antworten`} className="btn-ghost tabular-nums">
                      <BarChart3 size={16} />
                      {atLeast(f.access, "responses") ? `${f.submissions} ${f.submissions === 1 ? uiText("Antwort") : uiText("Antworten")}` : uiText("Auswertung")}
                      {f.recent > 0 && <span className="rounded-full bg-fobu-tint px-1.5 text-xs font-semibold text-fobu-deep">+{f.recent}</span>}
                    </Link>
                    <FormMenu f={f} actions={actions} />
                  </li>
                ))}
              </ul>
            )
          )}
        </main>
      </div>

      {creating && (
        <Suspense fallback={null}>
          <NewFormDialog folderId={current === "all" ? null : current} aiEnabled={aiEnabled} onClose={() => setCreating(false)} />
        </Suspense>
      )}
      {share && <ShareDialog type={share.type} id={share.id} title={share.title} onClose={() => (setShare(null), load())} />}
      {moving && (
        <ModalFrame label={uiText("„{0}“ verschieben", moving.title)} onClose={() => setMoving(null)}>
            <h2 className="font-bold">{uiText("„{0}“ verschieben", moving.title)}</h2>
            <ul className="max-h-72 space-y-1 overflow-y-auto text-sm">
              {[{ id: null as string | null, name: tr("Ohne Ordner"), access: rootAccess }, ...folders.map((f) => ({ id: f.id as string | null, name: folderPath(folders, f), access: f.access }))]
                .filter((o) => atLeast(o.access, "edit"))
                .map((o) => (
                  <li key={o.id ?? "root"}>
                    <button
                      className={`w-full rounded-md px-3 py-2 text-left hover:bg-fobu-tint ${moving.folderId === o.id ? "font-semibold text-fobu-deep" : ""}`}
                      onClick={async () => {
                        await api.moveForm(moving.id, o.id);
                        setMoving(null);
                        load();
                      }}
                    >
                      {o.name}
                    </button>
                  </li>
                ))}
            </ul>
            <button className="btn-ghost" autoFocus onClick={() => setMoving(null)}>
              {uiText("Abbrechen")}
            </button>
        </ModalFrame>
      )}
    </div>
  );
}

/** Kleiner modaler Dialog (Portal, Fokusführung, Escape, inaktiver Hintergrund). */
function ModalFrame({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const dialogRef = useModal(onClose);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={label} className="w-full max-w-sm space-y-3 rounded-[var(--radius-card)] bg-paper p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>,
    document.body,
  );
}

interface FormActions {
  favorite: (f: FormSummary) => Promise<unknown>;
  share: (f: FormSummary) => void;
  move: (f: FormSummary) => void;
  listed: (f: FormSummary) => Promise<unknown>;
  archive: (f: FormSummary) => Promise<unknown>;
  remove: (f: FormSummary) => Promise<unknown>;
}

function FavButton({ f, onToggle }: { f: FormSummary; onToggle: () => void }) {
  return (
    <button
      className={`icon-btn -m-1 h-8 w-8 shrink-0 ${f.favorite ? "text-warn" : "text-mute opacity-60 hover:opacity-100"}`}
      aria-pressed={f.favorite}
      aria-label={uiText("{0} als Favorit {1}", f.title, f.favorite ? uiText("entfernen") : uiText("merken"))}
      title={f.favorite ? uiText("Favorit entfernen") : uiText("Als Favorit merken")}
      onClick={onToggle}
    >
      <Star size={16} className={f.favorite ? "fill-current" : ""} />
    </button>
  );
}

/** „…“-Menü mit allen Aktionen, die das eigene Recht erlaubt. */
function FormMenu({ f, actions }: { f: FormSummary; actions: FormActions }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const item = (label: string, icon: React.ReactNode, fn: () => unknown, danger = false) => (
    <button
      role="menuitem"
      className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm hover:bg-black/5 ${danger ? "text-danger" : ""}`}
      onClick={() => {
        setOpen(false);
        void fn();
      }}
    >
      {icon} {label}
    </button>
  );
  const manage = atLeast(f.access, "manage");
  return (
    <>
      <button ref={btn} className="icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label={uiText("Aktionen für {0}", f.title)} onClick={() => setOpen((v) => !v)}>
        <MoreHorizontal size={17} />
      </button>
      {open && (
        <Floating anchor={btn.current} onClose={() => setOpen(false)} role="menu" label={uiText("Aktionen für {0}", f.title)} className="w-60">
          {atLeast(f.access, "edit") && item(uiText("Bearbeiten"), <Pencil size={15} />, () => navigate(`/forms/${f.id}`))}
          {item(atLeast(f.access, "responses") ? uiText("Antworten & Auswertung") : uiText("Auswertung"), <BarChart3 size={15} />, () => navigate(`/forms/${f.id}/antworten`))}
          {f.status !== "draft" && item(uiText("Formular öffnen"), <ExternalLink size={15} />, () => window.open(`/f/${f.slug}`, "_blank", "noopener"))}
          {manage && (
            <>
              <hr className="my-1 border-line" />
              {item(uiText("Freigeben …"), <Share2 size={15} />, () => actions.share(f))}
              {item(uiText("In Ordner verschieben …"), <FolderInput size={15} />, () => actions.move(f))}
              {f.status === "live" && item(f.listed ? uiText("Von der Startseite nehmen") : uiText("Auf Startseite zeigen"), <Globe size={15} />, () => actions.listed(f))}
              {item(f.archivedAt ? uiText("Aus dem Archiv holen") : uiText("Archivieren"), f.archivedAt ? <ArchiveRestore size={15} /> : <Archive size={15} />, () => actions.archive(f))}
              <hr className="my-1 border-line" />
              {item(uiText("Löschen …"), <Trash2 size={15} />, () => actions.remove(f), true)}
            </>
          )}
        </Floating>
      )}
    </>
  );
}

const folderPath = (all: Folder[], f: Folder) => {
  const names = [f.name];
  for (let p = all.find((x) => x.id === f.parentId); p; p = all.find((x) => x.id === p!.parentId)) names.unshift(p.name);
  return names.join(" / ");
};

function FolderTree({ folders, parentId, current, onSelect, depth }: { folders: Folder[]; parentId: string | null; current: string | null | "all"; onSelect: (id: string) => void; depth: number }) {
  const kids = folders.filter((f) => f.parentId === parentId);
  if (!kids.length || depth > 8) return null;
  return (
    <ul className="space-y-0.5">
      {kids.map((f) => (
        <li key={f.id}>
          <button
            className={`flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left ${current === f.id ? "bg-fobu-tint font-semibold text-fobu-deep" : "hover:bg-black/5"}`}
            style={{ paddingLeft: `${0.5 + depth * 0.9}rem` }}
            aria-current={current === f.id ? "page" : undefined}
            onClick={() => onSelect(f.id)}
          >
            <FolderIcon size={15} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{f.name}</span>
          </button>
          <FolderTree folders={folders} parentId={f.id} current={current} onSelect={onSelect} depth={depth + 1} />
        </li>
      ))}
    </ul>
  );
}
