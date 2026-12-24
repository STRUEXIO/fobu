import { DateInput } from "./DateInput";
import { useEffect, useState } from "react";
import { useModal } from "../lib/useModal";
import { createPortal } from "react-dom";
import { Check, Copy, ExternalLink, Lock, Trash2, X } from "lucide-react";
import { api, ApiError, type ResultShare } from "../lib/api";

const dmy = (d: string) => new Date(d).toLocaleDateString("de-DE");

/** Ergebnis-Links für Vorstand, Förderer oder Kolleg*innen: nur Zusammenfassungen, nie Einzelantworten. */
export function ShareResults({ formId, title, onClose }: { formId: string; title: string; onClose: () => void }) {
  const dialogRef = useModal(onClose);
  const [list, setList] = useState<ResultShare[] | null>(null);
  const [name, setName] = useState("");
  const [includeText, setIncludeText] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [password, setPassword] = useState("");
  const [expires, setExpires] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = () => api.shares(formId).then(setList);
  useEffect(() => {
    void load();
  }, []);

  const copy = (s: ResultShare) =>
    navigator.clipboard
      ?.writeText(s.url)
      .then(() => (setCopied(s.id), setTimeout(() => setCopied(null), 1500)))
      .catch(() => {});

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="share-h" className="max-h-full w-full max-w-xl overflow-y-auto rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id="share-h" className="font-bold">
            Ergebnisse teilen
          </h2>
          <button className="icon-btn" aria-label="Schließen" autoFocus onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="space-y-5 p-5">
          <p className="text-sm text-mute">
            Ein Link zu den zusammengefassten Ergebnissen – Diagramme, Durchschnitte, NPS. Einzelantworten, Kontaktdaten und URL-Parameter sind nie enthalten; unter 5 Antworten wird nichts gezeigt.
          </p>

          <form
            className="space-y-3 rounded-lg border border-line p-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                const s = await api.createShare(formId, {
                  ...(name.trim() ? { title: name.trim() } : {}),
                  includeText,
                  ...(from ? { from } : {}),
                  ...(to ? { to } : {}),
                  ...(password ? { password } : {}),
                  ...(expires ? { expiresInDays: Number(expires) } : {}),
                });
                setName("");
                setPassword("");
                await load();
                void copy(s);
              } catch (err) {
                setError(err instanceof ApiError ? err.message : "Anlegen fehlgeschlagen.");
              }
            }}
          >
            <label className="block">
              <span className="label">Überschrift</span>
              <input className="input" placeholder={title} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <DateInput label="Zeitraum von" value={from} max={to || undefined} emptyText="Beliebig" clearLabel="Startdatum entfernen" onChange={setFrom} />
              <DateInput label="bis" value={to} min={from || undefined} emptyText="Beliebig" clearLabel="Enddatum entfernen" onChange={setTo} />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 accent-[var(--color-fobu)]" checked={includeText} onChange={(e) => setIncludeText(e.target.checked)} />
              <span>
                Freitextfragen als häufige Begriffe zeigen <span className="text-mute">(nie einzelne Antworten)</span>
              </span>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="label">Passwort (optional)</span>
                <input className="input" type="text" autoComplete="off" minLength={4} value={password} onChange={(e) => setPassword(e.target.value)} />
              </label>
              <label className="block">
                <span className="label">Gültig</span>
                <select className="input" value={expires} onChange={(e) => setExpires(e.target.value)}>
                  <option value="">unbegrenzt</option>
                  <option value="30">30 Tage</option>
                  <option value="90">90 Tage</option>
                  <option value="365">1 Jahr</option>
                </select>
              </label>
            </div>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <button className="btn-primary">Link erstellen & kopieren</button>
          </form>

          <section aria-labelledby="share-list-h">
            <h3 id="share-list-h" className="mb-2 text-sm font-bold">
              Bestehende Links
            </h3>
            {!list?.length ? (
              <p className="text-sm text-mute">Noch keine.</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {list.map((s) => (
                  <li key={s.id} className="flex items-center gap-2 px-3 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 truncate font-semibold">
                        {s.passwordProtected && <Lock size={13} className="shrink-0 text-fobu" aria-label="mit Passwort" />}
                        {s.title || title}
                      </div>
                      <div className="truncate text-xs text-mute">
                        {s.options.from || s.options.to ? `${s.options.from ? dmy(s.options.from) : "Beginn"} – ${s.options.to ? dmy(s.options.to) : "heute"}` : "gesamter Zeitraum"}
                        {s.options.includeText ? " · mit Begriffen" : ""} · {s.views} Aufrufe
                        {s.expiresAt ? ` · bis ${dmy(s.expiresAt)}` : ""}
                      </div>
                    </div>
                    <button className="icon-btn" aria-label="Link kopieren" onClick={() => void copy(s)}>
                      {copied === s.id ? <Check size={15} /> : <Copy size={15} />}
                    </button>
                    <a className="icon-btn" href={s.url} target="_blank" rel="noreferrer" aria-label="Öffnen">
                      <ExternalLink size={15} />
                    </a>
                    <button
                      className="icon-btn hover:text-danger"
                      aria-label="Link zurückziehen"
                      onClick={async () => {
                        if (!confirm("Link zurückziehen? Wer ihn hat, sieht danach nichts mehr.")) return;
                        await api.deleteShare(formId, s.id);
                        void load();
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {copied && (
              <p role="status" className="mt-2 text-xs text-fobu-deep">
                Link kopiert.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}
