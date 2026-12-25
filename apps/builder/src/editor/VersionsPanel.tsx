import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Eye, History, RotateCcw, X } from "lucide-react";
import type { FormDefinition } from "@fobu/schema";
import { api, ApiError, type FormVersion } from "../lib/api";
import { useEditor } from "../lib/store";
import { useModal } from "../lib/useModal";
import { LoadError } from "../components/LoadError";
import { Panel } from "./controls";
import { Preview } from "./Preview";

const fmt = { format: (value: Date | number) => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "medium", timeStyle: "short" }).format(value) };

/** Veröffentlichte Versionen ansehen und eine ältere als neuen Entwurf übernehmen. */
export function VersionsPanel({ formId, onRestored }: { formId: string; onRestored: (draft: FormDefinition, revision: number) => void }) {
  const select = useEditor((s) => s.select);
  const dirty = useEditor((s) => s.dirty);
  const [versions, setVersions] = useState<FormVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<FormVersion | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => {
    setError(null);
    api.formVersions(formId).then(setVersions, (e) => setError(e instanceof ApiError ? e.message : uiText("Versionen konnten nicht geladen werden.")));
  };
  useEffect(load, [formId]);

  const restore = async (v: FormVersion) => {
    const warn = dirty ? (" " + uiText("Ungespeicherte Änderungen am aktuellen Entwurf gehen dabei verloren.")) : "";
    if (!window.confirm(uiText("Version {0} als Entwurf übernehmen? Der aktuelle Entwurf wird ersetzt; online bleibt alles, bis du veröffentlichst.{1}", v.version, warn))) return;
    setBusy(v.id);
    try {
      const r = await api.restoreVersion(formId, v.id);
      onRestored(r.draft, r.revision);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Übernehmen fehlgeschlagen."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel title={uiText("Versionen")} onClose={() => select(null)}>
      <div className="space-y-3 p-4">
        <p className="text-sm text-ink-soft">{uiText("Jede Veröffentlichung ist eine Version. Antworten bleiben immer mit der Version verknüpft, mit der sie gegeben wurden.")}</p>
        {error && <LoadError compact message={error} onRetry={load} />}
        {!versions && !error && <p className="text-sm text-mute">{uiText("Lädt …")}</p>}
        {versions?.length === 0 && (
          <p className="flex items-center gap-2 text-sm text-mute">
            <History size={15} aria-hidden="true" /> {uiText("Noch nicht veröffentlicht.")}
          </p>
        )}
        <ol className="space-y-2">
          {versions?.map((v) => (
            <li key={v.id} className="rounded-lg border border-line p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">
                  {uiText("Version")} {v.version}
                  {v.current && <span className="ml-2 rounded-full bg-fobu-tint px-2 py-0.5 text-xs text-fobu-deep">{uiText("online")}</span>}
                </span>
                <span className="text-xs text-mute">{fmt.format(new Date(v.publishedAt))}</span>
              </div>
              <p className="mt-0.5 truncate text-sm text-ink-soft">{v.definition.title}</p>
              <p className="text-xs text-mute">{v.submissions === 1 ? uiText("1 Antwort") : uiText("{0} Antworten", v.submissions)}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="btn-outline h-8" onClick={() => setPreview(v)}>
                  <Eye size={14} aria-hidden="true" /> {uiText("Ansehen")}
                </button>
                <button className="btn-outline h-8" disabled={busy !== null} onClick={() => void restore(v)}>
                  <RotateCcw size={14} aria-hidden="true" /> {busy === v.id ? uiText("Wird übernommen …") : uiText("Als Entwurf übernehmen")}
                </button>
              </div>
            </li>
          ))}
        </ol>
      </div>
      {preview && <VersionPreview v={preview} onClose={() => setPreview(null)} />}
    </Panel>
  );
}

function VersionPreview({ v, onClose }: { v: FormVersion; onClose: () => void }) {
  const dialogRef = useModal(onClose);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-2 sm:p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="vp-h" className="flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-line px-5 py-3">
          <h2 id="vp-h" className="flex-1 font-bold">
            {uiText("Version")} {v.version} · {fmt.format(new Date(v.publishedAt))}
          </h2>
          <button className="icon-btn" aria-label={uiText("Schließen")} onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        <div className="min-h-0 flex-1">
          <Preview def={v.definition} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
