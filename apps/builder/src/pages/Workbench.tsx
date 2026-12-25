import { uiText } from "../lib/editorLanguage";
import { useState } from "react";
import { Bookmark, Plus, Trash2, X } from "lucide-react";
import { ApiError, type DocumentRef, type ProcessConfig, type ProcessState, type SavedView } from "../lib/api";
import type { Member } from "../components/SubmissionDrawer";

/*
 * Bausteine der Arbeitsoberfläche: gespeicherte Ansichten, Massenaktionen und
 * die Einrichtung des Bearbeitungsstatus.
 */

export function ViewPicker(props: {
  views: SavedView[];
  active: string;
  canManage: boolean;
  onApply: (v: SavedView | null) => void;
  onSave: (name: string, shared: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = props.views.find((v) => v.id === props.active);
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-sm">
      <Bookmark size={14} className="text-mute" aria-hidden="true" />
      <select className="input h-8 w-auto py-0" aria-label={uiText("Gespeicherte Ansicht")} value={props.active} onChange={(e) => props.onApply(props.views.find((v) => v.id === e.target.value) ?? null)}>
        <option value="">{uiText("Standardansicht")}</option>
        {props.views.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
            {v.shared ? (" " + uiText("(geteilt)")) : ""}
          </option>
        ))}
      </select>
      {active && (active.mine || props.canManage) && (
        <button
          className="btn-ghost h-8 text-danger"
          onClick={async () => {
            if (window.confirm(uiText("Ansicht „{0}“ löschen?", active.name))) await props.onDelete(active.id);
          }}
        >
          <Trash2 size={14} /> {uiText("Ansicht löschen")}
        </button>
      )}
      {saving ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            try {
              await props.onSave(name.trim(), shared);
              setSaving(false);
              setName("");
              setShared(false);
              setError(null);
            } catch (err) {
              setError(err instanceof ApiError ? err.message : uiText("Ansicht konnte nicht gespeichert werden."));
            }
          }}
        >
          <input
            className="input h-8 w-48 py-0"
            aria-label={uiText("Name der Ansicht")}
            placeholder={uiText("z. B. Meine offenen Fälle")}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
          />
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> {uiText("fürs Team")}
          </label>
          <button className="btn-primary h-8" disabled={!name.trim()}>
            {uiText("Speichern")}
          </button>
          <button type="button" className="btn-ghost h-8" onClick={() => setSaving(false)}>
            {uiText("Abbrechen")}
          </button>
          {error && (
            <span role="alert" className="text-danger">
              {error}
            </span>
          )}
        </form>
      ) : (
        <button className="btn-ghost h-8" onClick={() => setSaving(true)}>
          <Plus size={14} /> {uiText("Aktuelle Filter als Ansicht speichern")}
        </button>
      )}
    </div>
  );
}

export function BulkBar(props: {
  count: number;
  process: ProcessConfig | null;
  members: Member[];
  tags: string[];
  canDelete: boolean;
  /** Formular kassiert: „Zahlung eingegangen“ als Massenaktion */
  canMarkPaid?: boolean;
  /** Dokumentvorlagen für ein Sammel-PDF der Auswahl. */
  documents?: DocumentRef[];
  onDocument?: (templateId: string) => Promise<void>;
  onClear: () => void;
  onAction: (action: "state" | "assign" | "tag" | "untag" | "delete" | "paid", value?: string | null) => Promise<number>;
}) {
  const [tag, setTag] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (action: "state" | "assign" | "tag" | "untag" | "delete" | "paid", value?: string | null) => {
    setBusy(true);
    try {
      const n = await props.onAction(action, value);
      setMsg(uiText("{0} {1} geändert.", n, n === 1 ? uiText("Antwort") : uiText("Antworten")));
      setTag("");
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : uiText("Aktion fehlgeschlagen."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="region" aria-label={uiText("Auswahl bearbeiten")} className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-line bg-fobu-tint px-3 py-2 text-sm">
      <span className="font-semibold text-fobu-deep">{props.count} {uiText("ausgewählt")}</span>
      {props.process?.enabled && (
        <select
          className="input h-8 w-auto py-0"
          aria-label={uiText("Status für Auswahl setzen")}
          value=""
          disabled={busy}
          onChange={(e) => e.target.value && void run("state", e.target.value === "__none" ? null : e.target.value)}
        >
          <option value="">{uiText("Status setzen …")}</option>
          {props.process.states.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
          <option value="__none">{uiText("ohne Status")}</option>
        </select>
      )}
      <select
        className="input h-8 w-auto py-0"
        aria-label={uiText("Auswahl zuweisen")}
        value=""
        disabled={busy}
        onChange={(e) => e.target.value && void run("assign", e.target.value === "__none" ? null : e.target.value)}
      >
        <option value="">{uiText("Zuweisen …")}</option>
        {props.members.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name || m.email}
          </option>
        ))}
        <option value="__none">{uiText("niemandem")}</option>
      </select>
      <span className="flex items-center gap-1">
        <input className="input h-8 w-36 py-0" aria-label={uiText("Schlagwort für Auswahl")} placeholder={uiText("Schlagwort")} list="fobu-bulk-tags" value={tag} onChange={(e) => setTag(e.target.value)} />
        <datalist id="fobu-bulk-tags">
          {props.tags.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <button className="btn-outline h-8" disabled={busy || !tag.trim()} onClick={() => void run("tag", tag.trim())}>
          {uiText("hinzufügen")}
        </button>
        <button className="btn-ghost h-8" disabled={busy || !tag.trim()} onClick={() => void run("untag", tag.trim())}>
          {uiText("entfernen")}
        </button>
      </span>
      {props.documents && props.documents.length > 0 && props.onDocument && (
        <select
          className="input h-8 w-auto py-0"
          aria-label={uiText("Dokument für Auswahl erzeugen")}
          value=""
          disabled={busy}
          onChange={(e) => {
            const id = e.target.value;
            if (!id) return;
            setBusy(true);
            setMsg(null);
            props.onDocument!(id)
              .then(() => setMsg(uiText("Sammel-PDF erstellt.")))
              .catch((err) => setMsg(err instanceof ApiError ? err.message : uiText("Dokument konnte nicht erzeugt werden.")))
              .finally(() => setBusy(false));
          }}
        >
          <option value="">{uiText("Dokument (PDF) …")}</option>
          {props.documents.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      )}
      {props.canMarkPaid && (
        <button className="btn-outline h-8" disabled={busy} onClick={() => window.confirm(uiText("Zahlungseingang für {0} {1} bestätigen?", props.count, props.count === 1 ? uiText("Antwort") : uiText("Antworten"))) && void run("paid")}>
          {uiText("Zahlung eingegangen")}
        </button>
      )}
      {props.canDelete && (
        <button
          className="btn-outline h-8 text-danger"
          disabled={busy}
          onClick={() => {
            if (window.confirm(uiText("{0} {1} endgültig löschen?", props.count, props.count === 1 ? uiText("Antwort") : uiText("Antworten")))) void run("delete");
          }}
        >
          <Trash2 size={14} /> {uiText("Löschen")}
        </button>
      )}
      <button className="btn-ghost ml-auto h-8" onClick={props.onClear}>
        <X size={14} /> {uiText("Auswahl aufheben")}
      </button>
      {msg && (
        <span role="status" className="w-full text-fobu-deep">
          {msg}
        </span>
      )}
    </div>
  );
}

const TONES = (): Array<[ProcessState["tone"], string]> => [
  ["neutral", uiText("Grau")],
  ["info", uiText("Türkis hell")],
  ["warn", uiText("Orange")],
  ["ok", uiText("Türkis kräftig")],
];

export function ProcessSettings(props: { value: ProcessConfig; onSave: (cfg: ProcessConfig) => Promise<void>; onCancel: () => void }) {
  const [enabled, setEnabled] = useState(props.value.enabled);
  const [states, setStates] = useState<ProcessState[]>(props.value.states);
  const [error, setError] = useState<string | null>(null);
  const update = (i: number, patch: Partial<ProcessState>) => setStates((cur) => cur.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <section aria-labelledby="process-h" className="space-y-3 border-b border-line bg-desk/40 p-4 text-sm">
      <h3 id="process-h" className="font-bold">
        {uiText("Bearbeitungsstatus")}
      </h3>
      <p className="text-mute">{uiText("Für Anfragen, Bewerbungen oder Fälle: Jede Antwort bekommt einen Status, den das Team ändert. Unabhängig davon, ob eine Anmeldung bestätigt oder storniert ist.")}</p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> {uiText("Bearbeitungsstatus verwenden")}
      </label>
      {enabled && (
        <ol className="space-y-2">
          {states.map((s, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <input className="input h-8 w-48 py-0" aria-label={uiText("Status {0}: Bezeichnung", i + 1)} value={s.label} maxLength={40} onChange={(e) => update(i, { label: e.target.value })} />
              <select className="input h-8 w-auto py-0" aria-label={uiText("Status {0}: Farbe", i + 1)} value={s.tone} onChange={(e) => update(i, { tone: e.target.value as ProcessState["tone"] })}>
                {TONES().map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <button className="icon-btn" aria-label={uiText("Status {0} entfernen", s.label || i + 1)} disabled={states.length <= 1} onClick={() => setStates((cur) => cur.filter((_, j) => j !== i))}>
                <Trash2 size={14} />
              </button>
            </li>
          ))}
          {states.length < 12 && (
            <li>
              <button className="btn-ghost h-8" onClick={() => setStates((cur) => [...cur, { id: "", label: "", tone: "neutral" }])}>
                <Plus size={14} /> {uiText("Status hinzufügen")}
              </button>
            </li>
          )}
        </ol>
      )}
      <div className="flex gap-2">
        <button
          className="btn-primary h-8"
          onClick={async () => {
            try {
              await props.onSave({ enabled, states: states.filter((s) => s.label.trim()) });
            } catch (e) {
              setError(e instanceof ApiError ? e.message : uiText("Konnte nicht gespeichert werden."));
            }
          }}
        >
          {uiText("Speichern")}
        </button>
        <button className="btn-ghost h-8" onClick={props.onCancel}>
          {uiText("Abbrechen")}
        </button>
        {error && (
          <span role="alert" className="text-danger">
            {error}
          </span>
        )}
      </div>
    </section>
  );
}
