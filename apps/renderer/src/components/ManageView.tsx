import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { FormDefinition, Theme } from "@fobu/schema";
import { ManageClient } from "../lib/client-manage";
import { FormApp } from "./FormApp";
import { t } from "../lib/i18n";
import { plain } from "../lib/markdown";
import { themeToCssVars } from "../lib/theme";

interface Managed {
  title: string;
  theme: Theme;
  status: "confirmed" | "waitlist" | "cancelled";
  createdAt: string;
  items: Array<{ label: string; value: string }>;
  cancellable: boolean;
  editable: boolean;
  editUntil?: string;
  revision?: number;
  versionId?: string;
  definition?: FormDefinition;
  answers?: Record<string, unknown>;
  other?: Record<string, string>;
  hidden?: Record<string, string>;
  resultsToken?: string;
  /** Bezahlt: Angaben, die den Betrag ändern würden, sind gesperrt. */
  lockedFields?: Array<{ id: string; label: string }>;
  /** Freigabe entschieden – Selbstbearbeitung gesperrt. */
  decided?: boolean;
}

/**
 * Selbstverwaltung aus dem Bestätigungslink. Das Token steht im Fragment (#…) –
 * es landet so weder in Server-Logs noch im Referer.
 */
export function ManageView() {
  const token = location.hash.slice(1);
  const [data, setData] = useState<Managed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Gesetzt = Bearbeitungsmodus; der Client hält die Revision über Speichervorgänge hinweg. */
  const [editing, setEditingClient] = useState<ManageClient | null>(null);
  const setEditing = (on: boolean) => setEditingClient(on && data ? new ManageClient(token, data.revision ?? 0, data.answers) : null);
  const [saved, setSaved] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const load = () =>
    fetch(`/api/v1/public/manage/${encodeURIComponent(token)}`)
      .then(async (r) => (r.ok ? setData((await r.json()) as Managed) : setError(t.manageInvalid)))
      .catch(() => setError(t.loadFailed));

  useEffect(() => {
    if (!token) setError(t.manageInvalid);
    else void load();
    document.title = t.manageTitle;
  }, []);

  const vars = useMemo(() => (data ? themeToCssVars(data.theme) : {}), [data]);
  const fmt = new Intl.DateTimeFormat(document.documentElement.lang === "en" ? "en-GB" : "de-DE", { dateStyle: "long", timeStyle: "short" });

  const cancel = async () => {
    setBusy(true);
    const r = await fetch(`/api/v1/public/manage/${encodeURIComponent(token)}/cancel`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => null);
    setBusy(false);
    setConfirming(false);
    if (!r?.ok) return setError(t.submitFailed);
    await load();
    headingRef.current?.focus();
  };

  // Selbstbearbeitung: das echte Formular mit den bisherigen Angaben, gespeichert über den Verwaltungslink.
  if (editing && data?.editable && data.definition) {
    return (
      <div>
        <div class="fb-root fb-mode-classic" style={vars}>
          <div class="fb-shell fb-shell--classic">
            <div class="fb-notice" role="status">
              <p>
                {t.manageEditUntil(fmt.format(new Date(data.editUntil!)))} {t.manageFilesFixed}
              </p>
              {data.lockedFields?.length ? <p>{t.managePriceLocked(data.lockedFields.map((f) => plain(f.label)).join(", "))}</p> : null}
              <div class="fb-notice-actions">
                <button type="button" class="fb-linkbtn" onClick={() => setEditing(false)}>
                  {t.close}
                </button>
              </div>
            </div>
          </div>
        </div>
        <FormApp
          def={{ ...data.definition, settings: { ...data.definition.settings, mode: "classic", resumeLinks: false } }}
          versionId={data.versionId!}
          client={editing}
          draftKey={null}
          initialAnswers={data.answers ?? {}}
          initialOther={data.other ?? {}}
          hidden={data.hidden ?? {}}
          onSubmitted={() => {
            setEditing(false);
            setSaved(true);
            void load().then(() => headingRef.current?.focus());
          }}
        />
      </div>
    );
  }

  return (
    <div class="fb-root fb-mode-classic" style={vars}>
      <div class="fb-shell fb-shell--classic">
        {error && !data && (
          <div class="fb-ending">
            <h1 class="fb-ending-title">{error}</h1>
          </div>
        )}
        {data && (
          <>
            <header class="fb-header">
              <h1 class="fb-title" tabIndex={-1} ref={headingRef}>
                {t.manageTitle}
              </h1>
              <p class="fb-page-desc">
                {plain(data.title)} · {fmt.format(new Date(data.createdAt))}
              </p>
            </header>
            <section class="fb-page" aria-labelledby="fb-manage-status">
              <p id="fb-manage-status" class={`fb-status fb-status--${data.status}`} role="status">
                {t.manageStatus[data.status]}
              </p>
              {data.status === "cancelled" && <p>{t.manageCancelled}</p>}
              {saved && (
                <p class="fb-notice" role="status">
                  {t.manageSaved}
                </p>
              )}
              <dl class="fb-summary-list">
                {data.items.map((i) => (
                  <div key={i.label}>
                    <dt>{plain(i.label)}</dt>
                    <dd>{i.value}</dd>
                  </div>
                ))}
              </dl>
              {error && (
                <p class="fb-alert" role="alert">
                  {error}
                </p>
              )}
              <p>
                <a class="fb-linkbtn" href={`/api/v1/public/manage/${encodeURIComponent(token)}/pdf`}>
                  {t.managePdf}
                </a>
                {data.resultsToken && (
                  <>
                    {" · "}
                    <a class="fb-linkbtn" href={`${location.pathname.replace(/\/verwalten$/, "/ergebnisse")}#${data.resultsToken}`}>
                      {t.resultsShow}
                    </a>
                  </>
                )}
              </p>
              {data.editable && data.status !== "cancelled" && (
                <div class="fb-manage-actions">
                  <button type="button" class="fb-btn fb-btn--primary" onClick={() => setEditing(true)}>
                    {t.manageEdit}
                  </button>
                  {data.editUntil && <p class="fb-hint">{t.manageEditUntil(fmt.format(new Date(data.editUntil)))}</p>}
                </div>
              )}
              {data.decided && data.status !== "cancelled" && <p class="fb-hint">{t.manageDecided}</p>}
              {data.status !== "cancelled" &&
                (data.cancellable ? (
                  <div class="fb-manage-actions">
                    {!confirming ? (
                      <button type="button" class="fb-btn fb-btn--ghost" onClick={() => setConfirming(true)}>
                        {t.manageCancel}
                      </button>
                    ) : (
                      <div class="fb-banner fb-banner--warning">
                        <p>{t.manageCancelHint}</p>
                        <div class="fb-nav">
                          <button type="button" class="fb-btn fb-btn--ghost" onClick={() => setConfirming(false)}>
                            {t.back}
                          </button>
                          <button type="button" class="fb-btn fb-btn--danger" disabled={busy} onClick={() => void cancel()}>
                            {t.manageCancelConfirm}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p class="fb-hint">{t.manageNotCancellable}</p>
                ))}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
