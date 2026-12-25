import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, Film, ExternalLink, FileText, Folder as FolderIcon, FolderPlus, Image as ImageIcon, Library, Pencil, Share2, Trash2, Type, Upload, X } from "lucide-react";
import { api, ApiError, type Asset, type AssetFolder, type AssetKind, atLeast } from "../lib/api";
import { assetFormData, canThumbnail, fmtSize, needsWeb, setWeb, thumbnailFromUrl } from "../lib/upload";

/** In dieser Sitzung schon versucht – nicht endlos wiederholen. */
const thumbTried = new Set<string>();
import { ShareDialog } from "./ShareDialog";

const KINDS = (): Array<[AssetKind | "", string]> => [
  ["", uiText("Alle")],
  ["image", uiText("Bilder")],
  ["pdf", "PDF"],
  ["video", uiText("Videos")],
  ["document", uiText("Dokumente")],
  ["font", uiText("Schriften")],
];
const ACCEPT: Record<string, string> = {
  image: ".png,.jpg,.jpeg,.gif,.webp,.avif,.svg",
  pdf: ".pdf",
  video: ".mp4,.m4v,.mov,.webm",
};

function KindBadge({ a, large = false }: { a: Asset; large?: boolean }) {
  const Icon = a.kind === "image" ? ImageIcon : a.kind === "font" ? Type : a.kind === "video" ? Film : FileText;
  return (
    <div className={`grid place-items-center bg-desk text-mute ${large ? "h-48" : "h-28"}`}>
      <div className="flex flex-col items-center gap-1">
        <Icon size={large ? 32 : 24} aria-hidden="true" />
        <span className="text-[11px] font-bold uppercase tracking-wide">{a.fileName.split(".").pop()}</span>
      </div>
    </div>
  );
}

/** Bibliothek durchsuchen, hochladen, verwalten – und im Auswahlmodus eine Datei zurückgeben. */
export function AssetBrowser({ pick, onPick }: { pick?: AssetKind | "any"; onPick?: (a: Asset) => void }) {
  const [folders, setFolders] = useState<AssetFolder[]>([]);
  const [current, setCurrent] = useState<string>(() => sessionStorage.getItem("fobu-asset-folder") ?? "");
  const [kind, setKind] = useState<AssetKind | "">(pick && pick !== "any" ? pick : "");
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<{ items: Asset[]; categories: Array<{ name: string; count: number }> } | null>(null);
  const [selected, setSelected] = useState<Asset | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [drag, setDrag] = useState(false);
  const [share, setShare] = useState<AssetFolder | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const folder = folders.find((f) => f.id === current);
  // „“ = oberste Ebene (gemeinsame Bibliothek), sonst Ordner
  const canUpload = current === "" ? true : atLeast(folder?.access, "edit");
  const canManageFolder = !!folder && atLeast(folder.access, "manage");

  const loadFolders = () => api.assetFolders().then(setFolders, () => {});
  const load = () =>
    api.assets({ folder: q || category ? "all" : current, kind: kind || undefined, category: category || undefined, q: q || undefined }).then((d) => {
      setData(d);
      setSelected((s) => (s ? (d.items.find((x) => x.id === s.id) ?? null) : null));
    });
  useEffect(() => void loadFolders(), []);
  // Fehlende Vorschaubilder und Web-Fassungen großer Bilder (ältere Dateien) im Hintergrund nachreichen – eins nach dem anderen.
  useEffect(() => {
    const todo = (data?.items ?? []).filter((a) => (!a.thumbUrl || needsWeb(a)) && canThumbnail(a.mime) && atLeast(a.access, "edit") && !thumbTried.has(a.id)).slice(0, 12);
    if (!todo.length) return;
    let alive = true;
    void (async () => {
      for (const a of todo) {
        if (!alive) return;
        thumbTried.add(a.id);
        const t = await thumbnailFromUrl(`${a.url}?original=1`, a.mime);
        if (!t.thumb || !alive) continue;
        const fd = new FormData();
        fd.set("thumb", t.thumb, "thumb");
        setWeb(fd, a.mime, t);
        if (t.width) fd.set("width", String(t.width));
        if (t.height) fd.set("height", String(t.height));
        const updated = await api.assetThumb(a.id, fd).catch(() => null);
        if (updated && alive) {
          setData((d) => (d ? { ...d, items: d.items.map((x) => (x.id === updated.id ? updated : x)) } : d));
          setSelected((s) => (s?.id === updated.id ? updated : s));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [data?.items.map((a) => a.id).join()]);
  useEffect(() => {
    sessionStorage.setItem("fobu-asset-folder", current);
    const t = setTimeout(() => void load(), q ? 250 : 0);
    return () => clearTimeout(t);
  }, [current, kind, category, q]);

  const upload = async (files: FileList | File[]) => {
    const list = [...files];
    if (!list.length) return;
    setMsg(null);
    let ok = 0;
    const errors: string[] = [];
    for (const [i, f] of list.entries()) {
      setBusy(uiText("Lädt {0} von {1}: {2}", i + 1, list.length, f.name));
      try {
        const a = await api.uploadAsset(await assetFormData(f, current || null, category ? [category] : []));
        ok++;
        if (list.length === 1) setSelected(a);
      } catch (e) {
        errors.push(`${f.name}: ${e instanceof ApiError ? e.message : uiText("fehlgeschlagen")}`);
      }
    }
    setBusy(null);
    setMsg(errors.length ? { ok: false, text: uiText("{0} hochgeladen. {1}", ok, errors.join(" · ")) } : { ok: true, text: uiText("{0} {1} hochgeladen.", ok, ok === 1 ? uiText("Datei") : uiText("Dateien")) });
    void load();
  };

  const newFolder = async () => {
    const name = prompt(uiText("Name des neuen Ordners"));
    if (!name?.trim()) return;
    try {
      const f = await api.createAssetFolder(name.trim(), current || null);
      await loadFolders();
      setCurrent(f.id);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : uiText("Ordner konnte nicht angelegt werden.") });
    }
  };

  const tree = useMemo(() => {
    const out: Array<{ f: AssetFolder; depth: number }> = [];
    const walk = (parent: string | null, depth: number) => {
      for (const f of folders.filter((x) => (x.parentId ?? null) === parent && (parent === null || folders.some((p) => p.id === parent)))) {
        out.push({ f, depth });
        walk(f.id, depth + 1);
      }
    };
    walk(null, 0);
    // Ordner, deren Elternordner nicht sichtbar ist, oben einhängen
    for (const f of folders) if (!out.some((o) => o.f.id === f.id)) out.push({ f, depth: 0 });
    return out;
  }, [folders]);

  return (
    <div
      className="grid gap-5 md:grid-cols-[13rem_1fr]"
      onDragOver={(e) => {
        if (!canUpload) return;
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (canUpload) void upload(e.dataTransfer.files);
      }}
    >
      <nav aria-label={uiText("Ordner der Bibliothek")} className="space-y-0.5 text-sm">
        <button className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left font-semibold ${current === "" ? "bg-fobu-tint text-fobu-deep" : "hover:bg-black/5"}`} aria-current={current === "" ? "page" : undefined} onClick={() => setCurrent("")}>
          <Library size={15} aria-hidden="true" /> {uiText("Gemeinsame Dateien")}
        </button>
        {tree.map(({ f, depth }) => (
          <button
            key={f.id}
            className={`flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left ${current === f.id ? "bg-fobu-tint font-semibold text-fobu-deep" : "hover:bg-black/5"}`}
            style={{ paddingLeft: `${0.5 + depth * 0.9}rem` }}
            aria-current={current === f.id ? "page" : undefined}
            onClick={() => setCurrent(f.id)}
          >
            <FolderIcon size={15} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{f.name}</span>
          </button>
        ))}
        <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-mute hover:bg-black/5 hover:text-ink" onClick={() => void newFolder()}>
          <FolderPlus size={15} aria-hidden="true" /> {current ? uiText("Unterordner") : uiText("Neuer Ordner")}
        </button>
        <p className="px-2 pt-2 text-xs text-mute">{uiText("Gemeinsame Dateien sehen alle. Ordner sind privat, bis du sie freigibst.")}</p>
      </nav>

      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input className="input max-w-xs" type="search" placeholder={uiText("Suchen")} aria-label={uiText("Dateien durchsuchen")} value={q} onChange={(e) => setQ(e.target.value)} />
          {(!pick || pick === "any") && (
            <div role="group" aria-label={uiText("Dateityp")} className="flex gap-1 rounded-lg bg-desk p-0.5">
              {KINDS().map(([k, l]) => (
                <button key={k || "all"} aria-pressed={kind === k} className={`btn h-8 px-2.5 text-xs ${kind === k ? "bg-paper shadow-sm" : "text-mute"}`} onClick={() => setKind(k)}>
                  {l}
                </button>
              ))}
            </div>
          )}
          {data && data.categories.length > 0 && (
            <select className="input h-9 w-44" aria-label={uiText("Kategorie")} value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">{uiText("Alle Kategorien")}</option>
              {data.categories.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({c.count})
                </option>
              ))}
            </select>
          )}
          <div className="ml-auto flex gap-2">
            {canManageFolder && (
              <>
                <button className="btn-ghost h-9" onClick={() => setShare(folder!)}>
                  <Share2 size={15} /> {uiText("Freigeben")}
                </button>
                <button
                  className="btn-ghost h-9"
                  aria-label={uiText("Ordner umbenennen")}
                  onClick={async () => {
                    const name = prompt(uiText("Neuer Name"), folder!.name);
                    if (name?.trim()) await api.updateAssetFolder(folder!.id, { name: name.trim() }).then(loadFolders);
                  }}
                >
                  <Pencil size={15} />
                </button>
                <button
                  className="btn-ghost h-9 hover:text-danger"
                  aria-label={uiText("Ordner löschen")}
                  onClick={async () => {
                    if (!confirm(uiText("Ordner „{0}“ löschen? Die Dateien darin wandern eine Ebene nach oben.", folder!.name))) return;
                    await api.deleteAssetFolder(folder!.id);
                    setCurrent(folder!.parentId ?? "");
                    void loadFolders();
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </>
            )}
            {canUpload && (
              <button className="btn-primary h-9" onClick={() => input.current?.click()} disabled={!!busy}>
                <Upload size={15} /> {uiText("Hochladen")}
              </button>
            )}
            <input ref={input} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden="true" accept={pick && pick !== "any" ? ACCEPT[pick] : undefined} onChange={(e) => e.target.files && void upload(e.target.files).then(() => (e.target.value = ""))} />
          </div>
        </div>

        {(busy || msg) && (
          <p role="status" className={`rounded-md p-2.5 text-sm ${busy ? "bg-desk text-ink-soft" : msg!.ok ? "bg-fobu-tint text-fobu-deep" : "bg-danger-tint text-danger"}`}>
            {busy ?? msg!.text}
          </p>
        )}

        <div className={`grid gap-4 ${selected ? "lg:grid-cols-[1fr_18rem]" : ""}`}>
          <div className={`min-h-48 rounded-[var(--radius-card)] border-2 border-dashed p-1 transition-colors ${drag ? "border-fobu bg-fobu-tint/40" : "border-transparent"}`}>
            {data && data.items.length === 0 ? (
              <div className="grid h-48 place-items-center text-center text-sm text-mute">
                <div>
                  <Upload size={22} className="mx-auto mb-2" aria-hidden="true" />
                  {canUpload ? uiText("Dateien hierher ziehen oder „Hochladen“ – Bilder, PDFs, Dokumente bis 25 MB, Videos (MP4, WebM) bis 100 MB.") : uiText("Keine Dateien.")}
                </div>
              </div>
            ) : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
                {data?.items.map((a) => (
                  <li key={a.id}>
                    <button
                      className={`group w-full overflow-hidden rounded-[var(--radius-card)] border bg-paper text-left transition hover:border-fobu ${selected?.id === a.id ? "border-fobu ring-2 ring-fobu/30" : "border-line"}`}
                      aria-pressed={selected?.id === a.id}
                      onClick={() => setSelected(a)}
                      onDoubleClick={() => onPick?.(a)}
                    >
                      {a.thumbUrl || a.kind === "image" ? (
                        // Ohne Vorschaubild zeigt das Original (z. B. SVG oder während es nachgereicht wird).
                        <img src={a.thumbUrl ?? a.url} alt="" className="h-28 w-full bg-desk object-contain" loading="lazy" />
                      ) : (
                        <KindBadge a={a} />
                      )}
                      <span className="block truncate px-2.5 pt-2 text-sm font-semibold">{a.name}</span>
                      <span className="block truncate px-2.5 pb-2 text-xs text-mute">
                        {fmtSize(a.size)}
                        {a.width ? ` · ${a.width}×${a.height}` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {selected && <Details a={selected} folders={folders} onPick={onPick} onChanged={load} onClose={() => setSelected(null)} />}
        </div>
      </div>
      {share && <ShareDialog type="asset_folder" id={share.id} title={share.name} onClose={() => (setShare(null), void loadFolders())} />}
    </div>
  );
}

function Details({ a, folders, onPick, onChanged, onClose }: { a: Asset; folders: AssetFolder[]; onPick?: (a: Asset) => void; onChanged: () => void; onClose: () => void }) {
  const [name, setName] = useState(a.name);
  const [cats, setCats] = useState(a.categories.join(", "));
  const [usage, setUsage] = useState<Array<{ id: string; title: string }> | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canEdit = atLeast(a.access, "edit");
  useEffect(() => {
    setName(a.name);
    setCats(a.categories.join(", "));
    setCopied(false);
    setError(null);
    void api.assetUsage(a.id).then(setUsage, () => setUsage(null));
  }, [a.id]);
  const save = (patch: Parameters<typeof api.updateAsset>[1]) =>
    api.updateAsset(a.id, patch).then(onChanged, (e) => setError(e instanceof ApiError ? e.message : uiText("Speichern fehlgeschlagen.")));

  return (
    <aside aria-label={uiText("Details zu {0}", a.name)} className="h-fit space-y-3 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]">
      <div className="flex items-start justify-between gap-2">
        <h2 className="min-w-0 break-words text-sm font-bold">{a.fileName}</h2>
        <button className="icon-btn -mr-1 -mt-1 shrink-0" aria-label={uiText("Details schließen")} onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      {a.kind === "image" ? (
        <img src={a.url} alt="" className="max-h-48 w-full rounded-md bg-desk object-contain" />
      ) : a.kind === "video" ? (
        <video src={a.url} poster={a.thumbUrl ?? undefined} controls preload="metadata" className="max-h-48 w-full rounded-md bg-black" />
      ) : (
        <KindBadge a={a} large />
      )}
      {onPick && (
        <button className="btn-primary w-full" onClick={() => onPick(a)}>
          <Check size={15} /> {uiText("Diese Datei verwenden")}
        </button>
      )}
      <label className="block">
        <span className="label">{uiText("Name")}</span>
        <input className="input" value={name} disabled={!canEdit} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== a.name && void save({ name: name.trim() })} />
      </label>
      <label className="block">
        <span className="label">{uiText("Kategorien (mit Komma getrennt)")}</span>
        <input
          className="input"
          value={cats}
          disabled={!canEdit}
          placeholder={uiText("Logo, Kurs Robotik")}
          onChange={(e) => setCats(e.target.value)}
          onBlur={() => {
            const next = cats.split(",").map((c) => c.trim()).filter(Boolean);
            if (next.join("|") !== a.categories.join("|")) void save({ categories: next });
          }}
        />
      </label>
      {canEdit && (
        <label className="block">
          <span className="label">{uiText("Ordner")}</span>
          <select className="input" value={a.folderId ?? ""} onChange={(e) => void save({ folderId: e.target.value || null })}>
            <option value="">{uiText("Gemeinsame Dateien")}</option>
            {folders
              .filter((f) => atLeast(f.access, "edit"))
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
        </label>
      )}
      <p className="text-xs text-mute">
        {fmtSize(a.size)}
        {a.width ? ` · ${a.width}×${a.height} px` : ""} · {new Date(a.createdAt).toLocaleDateString(uiRegion())}
      </p>
      {a.webSize != null && (
        <p className="text-xs text-fobu-deep">{uiText("Formulare laden eine verkleinerte Fassung (")}{fmtSize(a.webSize)}{uiText(") – das Original bleibt erhalten.")}</p>
      )}
      <div className="flex gap-1">
        <button
          className="btn-outline h-8 flex-1"
          onClick={() =>
            navigator.clipboard
              ?.writeText(new URL(a.url, location.origin).toString())
              .then(() => setCopied(true))
              .catch(() => {})
          }
        >
          {copied ? <Check size={14} /> : <Copy size={14} />} {uiText("Link kopieren")}
        </button>
        <a className="btn-ghost h-8" href={a.webSize != null ? `${a.url}?original=1` : a.url} target="_blank" rel="noreferrer" aria-label={uiText("Datei öffnen")}>
          <ExternalLink size={14} />
        </a>
      </div>
      <p className="text-xs text-mute">{uiText("Dateien der Bibliothek sind über ihren Link öffentlich abrufbar – nur so können Formulare sie anzeigen.")}</p>
      {usage && (
        <div className="text-xs">
          <span className="font-semibold">{uiText("Verwendet in:")}</span> {usage.length ? usage.map((u) => u.title).join(", ") : uiText("keinem Formular")}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      {atLeast(a.access, "manage") && (
        <button
          className="btn-ghost h-8 text-danger"
          onClick={async () => {
            const used = usage?.length ?? 0;
            if (!confirm(used ? uiText("„{0}“ wird in {1} Formular(en) verwendet und fehlt dort danach. Trotzdem löschen?", a.name, used) : uiText("„{0}“ endgültig löschen?", a.name))) return;
            await api.deleteAsset(a.id, used > 0);
            onClose();
            onChanged();
          }}
        >
          <Trash2 size={14} /> {uiText("Löschen")}
        </button>
      )}
    </aside>
  );
}
