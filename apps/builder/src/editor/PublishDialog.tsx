import { uiText } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, AlertTriangle, CheckCircle2, Copy, ExternalLink, Info, Rocket, X } from "lucide-react";
import type { QualityIssue } from "@fobu/engine";
import { api, ApiError, type PublishCheck } from "../lib/api";
import { useModal } from "../lib/useModal";
import { LoadError } from "../components/LoadError";

const AREA: Record<string, string> = {
  get content() { return uiText("Inhalt"); },
  get logic() { return uiText("Logik"); },
  get design() { return uiText("Gestaltung"); },
  get data() { return uiText("Datenhaltung"); },
  get confirmation() { return uiText("Bestätigung"); },
  get translations() { return uiText("Übersetzungen"); },
  get integrations() { return uiText("Integrationen"); },
  get settings() { return uiText("Einstellungen"); },
  get endings() { return uiText("Endseiten"); },
};

const ICON = {
  error: <AlertCircle size={15} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />,
  warning: <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />,
  info: <Info size={15} className="mt-0.5 shrink-0 text-mute" aria-hidden="true" />,
};
const SEVERITY = { get error() { return uiText("Fehler"); }, get warning() { return uiText("Hinweis"); }, get info() { return uiText("Tipp"); } } as const;

/**
 * Veröffentlichen in zwei Schritten: erst prüfen (Änderungen seit der letzten Version, Qualitätscheck),
 * dann bewusst veröffentlichen. Fehler blockieren, Hinweise führen per Klick zur betroffenen Stelle.
 */
export function PublishDialog({
  formId,
  publicUrl,
  flush,
  onJump,
  onPublished,
  onClose,
}: {
  formId: string;
  publicUrl: string;
  /** Ausstehende Änderungen speichern; false = nicht gespeichert. */
  flush: () => Promise<boolean>;
  onJump: (issue: QualityIssue) => void;
  onPublished: (r: { versionId: string; version: number }) => void;
  onClose: () => void;
}) {
  const dialogRef = useModal(onClose);
  const [check, setCheck] = useState<PublishCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ version: number } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    setError(null);
    setCheck(null);
    if (!(await flush())) return setError(uiText("Die letzten Änderungen sind noch nicht gespeichert. Bitte zuerst speichern (Hinweis oben im Editor)."));
    try {
      setCheck(await api.publishCheck(formId));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Prüfung fehlgeschlagen."));
    }
  };
  useEffect(() => void load(), []);

  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.publish(formId);
      setDone({ version: r.version });
      onPublished(r);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Veröffentlichen fehlgeschlagen."));
      void load();
    } finally {
      setBusy(false);
    }
  };

  const order = { error: 0, warning: 1, info: 2 } as const;
  const issues = [...(check?.issues ?? [])].sort((a, b) => order[a.severity] - order[b.severity]);
  const errors = issues.filter((i) => i.severity === "error").length;

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-2 sm:p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="pub-h" className="flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-line px-5 py-3">
          <h2 id="pub-h" className="flex-1 font-bold">
            {done ? uiText("Version {0} ist online", done.version) : check?.lastVersion ? uiText("Änderungen veröffentlichen (Version {0})", check.lastVersion.version + 1) : uiText("Formular veröffentlichen")}
          </h2>
          <button className="icon-btn" aria-label={uiText("Schließen")} onClick={onClose}>
            <X size={17} />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {error && <LoadError compact message={error} onRetry={() => void load()} />}
          {done ? (
            <div className="space-y-4">
              <p className="flex items-center gap-2 text-fobu-deep">
                <CheckCircle2 size={20} aria-hidden="true" /> {uiText("Ausfüllende sehen ab sofort diese Fassung. Bereits begonnene Antworten bleiben gültig.")}
              </p>
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-desk p-3 text-sm">
                <code className="min-w-0 flex-1 truncate">{publicUrl}</code>
                <button
                  className="btn-outline h-8"
                  onClick={() => void navigator.clipboard?.writeText(publicUrl).then(() => setCopied(true))}
                >
                  <Copy size={14} aria-hidden="true" /> {copied ? uiText("Kopiert") : uiText("Kopieren")}
                </button>
                <a className="btn-outline h-8" href={publicUrl} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} aria-hidden="true" /> {uiText("Öffnen")}
                </a>
              </div>
            </div>
          ) : !check ? (
            !error && <p className="text-mute" aria-busy="true">{uiText("Wird geprüft …")}</p>
          ) : (
            <>
              <section aria-labelledby="pub-changes">
                <h3 id="pub-changes" className="mb-2 text-sm font-semibold">
                  {check.changes ? uiText("Änderungen seit Version {0}", check.lastVersion!.version) : uiText("Erste Veröffentlichung")}
                </h3>
                {check.changes === null ? (
                  <p className="text-sm text-ink-soft">{uiText("Das Formular wird zum ersten Mal öffentlich erreichbar.")}</p>
                ) : check.changes.length === 0 ? (
                  <p className="text-sm text-ink-soft">{uiText("Keine inhaltlichen Änderungen.")}</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {check.changes.map((c, i) => (
                      <li key={i} className="flex gap-2">
                        <span className="w-24 shrink-0 text-xs font-semibold uppercase tracking-wide text-mute">{AREA[c.area] ?? c.area}</span>
                        <span className={c.kind === "removed" ? "text-danger" : ""}>{c.text}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section aria-labelledby="pub-quality">
                <h3 id="pub-quality" className="mb-2 text-sm font-semibold">
                  {uiText("Qualitätscheck")}{" "}
                  {errors === 0 && <span className="font-normal text-fobu-deep">– {issues.length === 0 ? uiText("alles in Ordnung") : uiText("keine Fehler")}</span>}
                </h3>
                {/* Fehler immer sichtbar; Empfehlungen (Hinweise) zusammengefasst und aufklappbar – kein Hindernis für einfache Formulare. */}
                {errors > 0 && <IssueList issues={issues.filter((i) => i.severity === "error")} onJump={onJump} onClose={onClose} />}
                {issues.length > errors && (
                  <details className="rounded-md border border-line">
                    <summary className="cursor-pointer px-3 py-2 text-sm">
                      {issues.length - errors === 1 ? uiText("1 Empfehlung") : uiText("{0} Empfehlungen", issues.length - errors)}
                      <span className="text-mute"> – {[...new Set(issues.filter((i) => i.severity !== "error").map((i) => AREA[i.area] ?? i.area))].join(", ")} {uiText("· optional")}</span>
                    </summary>
                    <div className="border-t border-line p-1">
                      <IssueList issues={issues.filter((i) => i.severity !== "error")} onJump={onJump} onClose={onClose} />
                    </div>
                  </details>
                )}
              </section>
              <p className="rounded-md bg-desk p-3 text-sm text-ink-soft">
                {uiText("Tipp: In der")} <strong>{uiText("Vorschau")}</strong> {uiText("kannst du „Testantworten speichern“ einschalten – Bestätigungsmails und Webhooks laufen dann mit, als Test gekennzeichnet und ohne in Auswertung oder Limits zu zählen.")}
              </p>
            </>
          )}
        </div>
        {!done && (
          <footer className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
            {errors > 0 && <span className="mr-auto text-sm text-danger">{errors === 1 ? uiText("1 Fehler") : uiText("{0} Fehler", errors)} {uiText("– erst beheben")}</span>}
            <button className="btn-ghost" onClick={onClose}>
              {uiText("Abbrechen")}
            </button>
            <button className="btn-primary" disabled={!check || check.blocked || busy} onClick={() => void publish()}>
              <Rocket size={15} aria-hidden="true" /> {busy ? uiText("Wird veröffentlicht …") : uiText("Jetzt veröffentlichen")}
            </button>
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

function IssueList({ issues, onJump, onClose }: { issues: QualityIssue[]; onJump: (i: QualityIssue) => void; onClose: () => void }) {
  return (
    <ul className="space-y-1">
      {issues.map((i, n) => (
        <li key={n}>
          <button
            className="flex w-full gap-2 rounded-md p-2 text-left text-sm hover:bg-black/5"
            onClick={() => {
              onJump(i);
              onClose();
            }}
          >
            {ICON[i.severity]}
            <span className="flex-1">
              <span className="sr-only">{SEVERITY[i.severity]}: </span>
              {i.message}
            </span>
            <span className="shrink-0 text-xs text-mute">{AREA[i.area] ?? i.area}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
