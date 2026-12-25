import { uiText } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { useModal } from "../lib/useModal";
import { createPortal } from "react-dom";
import { Trash2, Users, X } from "lucide-react";
import { api, ApiError, type Grant, type GrantType, LEVEL_HINT, LEVEL_LABEL, LEVELS as ALL_LEVELS, type Level } from "../lib/api";

/** Freigaben für „alle Formulare“, einen Ordner oder ein Formular: Personen und Gruppen mit Stufe. */
/** Empfängerlisten kennen keine Stufe „Antworten“. */
const LIST_HINT: Partial<Record<Level, string>> = { get view() { return uiText("Adressen sehen und für Einladungen nutzen"); }, get edit() { return uiText("zusätzlich Adressen einfügen und entfernen"); }, get manage() { return uiText("zusätzlich Einstellungen, Freigaben und Löschen"); } };

export function ShareDialog({ type, id, title, onClose }: { type: GrantType; id?: string; title: string; onClose: () => void }) {
  const LEVELS = type === "recipient_list" ? ALL_LEVELS.filter((l) => l !== "responses") : ALL_LEVELS;
  const dialogRef = useModal(onClose);
  const [data, setData] = useState<{ direct: Grant[]; inherited: Grant[] } | null>(null);
  const [dir, setDir] = useState<Awaited<ReturnType<typeof api.directory>> | null>(null);
  const [subject, setSubject] = useState("");
  const [level, setLevel] = useState<Level>("view");
  const [error, setError] = useState<string | null>(null);

  const load = () => api.grants(type, id).then(setData, (e) => setError(e instanceof ApiError ? e.message : uiText("Freigaben nicht abrufbar.")));
  useEffect(() => {
    void load();
    void api.directory().then(setDir);
  }, [type, id]);

  const set = async (subjectType: "user" | "group", subjectId: string, l: Level | null) => {
    setError(null);
    try {
      await api.setGrant({ type, ...(id ? { id } : {}), subjectType, subjectId, level: l });
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Speichern fehlgeschlagen."));
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="share-h" className="max-h-full w-full max-w-xl overflow-y-auto rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id="share-h" className="font-bold">
            {uiText("Freigeben:")} {title}
          </h2>
          <button className="icon-btn" aria-label={uiText("Schließen")} autoFocus onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="space-y-5 p-5">
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const [t, sid] = subject.split(":");
              if (t && sid) void set(t as "user" | "group", sid, level).then(() => setSubject(""));
            }}
          >
            <select className="input min-w-0 flex-1" aria-label={uiText("Person oder Gruppe")} value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option value="">{uiText("Person oder Gruppe wählen …")}</option>
              {dir && dir.groups.length > 0 && (
                <optgroup label={uiText("Gruppen")}>
                  {dir.groups.map((g) => (
                    <option key={g.id} value={`group:${g.id}`}>
                      {g.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {dir && (
                <optgroup label={uiText("Personen")}>
                  {dir.users.map((u) => (
                    <option key={u.id} value={`user:${u.id}`}>
                      {u.name || u.email}
                      {u.name ? ` (${u.email})` : ""}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <select className="input w-36" aria-label={uiText("Stufe")} value={level} onChange={(e) => setLevel(e.target.value as Level)}>
              {LEVELS.map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABEL[l]}
                </option>
              ))}
            </select>
            <button className="btn-primary" disabled={!subject}>
              {uiText("Freigeben")}
            </button>
            <p className="w-full text-xs text-mute">
              {LEVEL_LABEL[level]}: {(type === "recipient_list" ? LIST_HINT[level] : undefined) ?? LEVEL_HINT[level]}.{type === "folder" ? (" " + uiText("Gilt auch für Unterordner und alle Formulare darin.")) : type === "asset_folder" ? (" " + uiText("Gilt auch für Unterordner und alle Dateien darin. Ansehen = sehen und in Formularen verwenden, Bearbeiten = hochladen und ändern.")) : ""}
            </p>
          </form>

          {error && (
            <p role="alert" className="rounded-md bg-danger-tint p-3 text-sm text-danger">
              {error}
            </p>
          )}

          <section aria-labelledby="direct-h">
            <h3 id="direct-h" className="mb-2 text-sm font-bold">
              {uiText("Freigegeben für")}
            </h3>
            {data && data.direct.length === 0 && <p className="text-sm text-mute">{uiText("Noch keine direkten Freigaben.")}</p>}
            <ul className="divide-y divide-line">
              {data?.direct.map((g) => (
                <li key={g.id} className="flex items-center gap-2 py-2">
                  {g.subjectType === "group" && <Users size={15} className="text-mute" aria-label={uiText("Gruppe")} />}
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{g.subjectLabel}</span>
                  <select className="input h-8 w-36" aria-label={uiText("Stufe für {0}", g.subjectLabel)} value={g.level} onChange={(e) => void set(g.subjectType, g.subjectId, e.target.value as Level)}>
                    {LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {LEVEL_LABEL[l]}
                      </option>
                    ))}
                  </select>
                  <button className="icon-btn hover:text-danger" aria-label={uiText("Freigabe für {0} entfernen", g.subjectLabel)} onClick={() => void set(g.subjectType, g.subjectId, null)}>
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {data && data.inherited.length > 0 && (
            <section aria-labelledby="inh-h">
              <h3 id="inh-h" className="mb-2 text-sm font-bold">
                {uiText("Geerbt")}
              </h3>
              <ul className="space-y-1 text-sm">
                {data.inherited.map((g) => (
                  <li key={g.id} className="flex gap-2 text-ink-soft">
                    <span className="min-w-0 flex-1 truncate">
                      {g.subjectLabel} · {LEVEL_LABEL[g.level]}
                    </span>
                    <span className="shrink-0 text-xs text-mute">{uiText("über")} {g.inheritedFrom}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <p className="text-xs text-mute">{uiText("Administratoren und die Person, die")} {type === "asset_folder" ? uiText("den Ordner") : type === "recipient_list" ? uiText("die Liste") : uiText("ein Formular")} {uiText("angelegt hat, dürfen immer alles. Es gilt jeweils die höchste Stufe.")}</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
