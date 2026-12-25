import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, RefreshCw, XCircle } from "lucide-react";
import { api, ApiError, type SystemStatus } from "../lib/api";
import { Link } from "../lib/router";

const gb = (b: number) => `${(b / 1e9).toLocaleString(uiRegion(), { maximumFractionDigits: 1 })} GB`;
const mb = (b: number) => `${(b / 1e6).toLocaleString(uiRegion(), { maximumFractionDigits: 1 })} MB`;
const dt = (s: string) => new Date(s).toLocaleString(uiRegion(), { dateStyle: "short", timeStyle: "short" });

function Row({ ok, title, children }: { ok: boolean | null; title: string; children: React.ReactNode }) {
  const Icon = ok === null ? AlertTriangle : ok ? CheckCircle2 : XCircle;
  return (
    <li className="flex gap-3 px-5 py-3.5">
      <Icon size={20} className={`mt-0.5 shrink-0 ${ok === null ? "text-warn" : ok ? "text-fobu" : "text-danger"}`} aria-label={ok === null ? uiText("Hinweis") : ok ? uiText("in Ordnung") : uiText("Problem")} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{title}</div>
        <div className="text-sm text-ink-soft">{children}</div>
      </div>
    </li>
  );
}

/** Läuft alles? Mail, KI, Hintergrund-Jobs, Sicherung, Speicher – für Inhaber*innen. */
export function SystemPage({ embedded = false }: { embedded?: boolean }) {
  const [s, setS] = useState<SystemStatus | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => api.systemStatus().then(setS, (e) => setMsg(e instanceof ApiError ? e.message : uiText("Status nicht abrufbar.")));
  useEffect(() => void load(), []);

  // Eingebettet (Admin-Bereich): kein zweites <main> – das hat die Seite schon.
  const Wrap = embedded ? "section" : "main";
  return (
    <div className="min-h-full">
      {!embedded && (
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/admin/system" className="icon-btn" aria-label={uiText("Zurück")}>
          <ArrowLeft size={18} />
        </Link>
        <h1 className="flex-1 font-bold">{uiText("Systemstatus")}</h1>
        <button className="btn-outline h-8" onClick={() => (setS(null), void load())}>
          <RefreshCw size={14} /> {uiText("Neu prüfen")}
        </button>
      </header>
      )}
      <Wrap className={embedded ? "space-y-4" : "mx-auto max-w-3xl space-y-4 px-5 py-6"}>
        {msg && (
          <p role="status" className="rounded-md bg-fobu-tint p-3 text-sm text-fobu-deep">
            {msg}
          </p>
        )}
        {!s ? (
          <p className="text-mute" aria-busy="true">
            {uiText("Prüft … (die Verbindung zum Mailserver kann einige Sekunden dauern)")}
          </p>
        ) : (
          <>
            <div role="status" className={`rounded-[var(--radius-card)] p-4 font-semibold ${s.warnings.length ? "bg-warn-tint text-warn" : "bg-fobu-tint text-fobu-deep"}`}>
              {s.warnings.length ? uiText("{0} {1} Aufmerksamkeit", s.warnings.length, s.warnings.length === 1 ? uiText("Punkt braucht") : uiText("Punkte brauchen")) : uiText("Alles in Ordnung.")}
              {s.warnings.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-sm font-normal">
                  {s.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
            <ul className="divide-y divide-line rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
              <Row ok={s.mail.configured ? s.mail.ok : null} title={uiText("E-Mail-Versand")}>
                {!s.mail.configured ? uiText("Kein SMTP eingerichtet (SMTP_HOST in stack.env).") : s.mail.ok === null ? uiText("Mailserver eingerichtet, Verbindung nicht geprüft.") : s.mail.ok ? uiText("Mailserver erreichbar.") : uiText("Mailserver nicht erreichbar: {0}", s.mail.error)}
                {s.mail.configured && (
                  <button
                    className="ml-2 font-semibold text-fobu underline-offset-2 hover:underline"
                    onClick={async () => {
                      try {
                        const r = await api.testMail();
                        setMsg(uiText("Test-E-Mail an {0} verschickt.", r.to));
                      } catch (e) {
                        setMsg(e instanceof ApiError ? e.message : uiText("Versand fehlgeschlagen."));
                      }
                    }}
                  >
                    {uiText("Test-Mail an mich")}
                  </button>
                )}
              </Row>
              <Row ok={s.jobs.overdueSeconds > 600 ? false : true} title={uiText("Hintergrund-Jobs (Mails, Webhooks, Berichte)")}>
                {s.jobs.pending} {uiText("wartend ·")} {s.jobs.running} {uiText("laufend ·")} {s.jobs.failed7d} {uiText("endgültig fehlgeschlagen (7 Tage)")}
                {s.jobs.overdueSeconds > 600 && (" " + uiText("· ältester wartet seit {0} min", Math.round(s.jobs.overdueSeconds / 60)))}
              </Row>
              <Row ok={s.webhooks24h.failed === 0} title={uiText("Webhooks (24 h)")}>
                {s.webhooks24h.total ? uiText("{0} von {1} zugestellt", s.webhooks24h.total - s.webhooks24h.failed, s.webhooks24h.total) : uiText("Keine Zustellungen.")}
              </Row>
              <Row ok={s.backup ? s.backup.ok && s.backup.ageHours <= 36 : null} title={uiText("Sicherung")}>
                {s.backup
                  ? uiText("{0}: {1} (vor {2} h){3}", s.backup.ok ? uiText("Letzte Sicherung") : uiText("Fehlgeschlagen"), dt(s.backup.at), s.backup.ageHours, s.backup.size ? (" " + uiText("· Datenbank {0}", mb(s.backup.size))) : "")
                  : uiText("Kein Backup-Dienst gefunden. Im Stack den Dienst „backup“ ergänzen (siehe docs/03-deployment.md).")}
              </Row>
              <Row ok={s.storage.disk ? s.storage.disk.freeBytes / s.storage.disk.totalBytes >= 0.1 : null} title={uiText("Speicher")}>
                {s.storage.disk ? uiText("{0} von {1} frei", gb(s.storage.disk.freeBytes), gb(s.storage.disk.totalBytes)) : uiText("Unbekannt")} {uiText("· Datenbank")} {mb(s.storage.databaseBytes)}
              </Row>
              <Row ok={s.ai.enabled ? true : null} title={uiText("KI-Funktionen")}>
                {s.ai.enabled ? uiText("Aktiv ({0})", s.ai.model) : uiText("Aus – ANTHROPIC_API_KEY nicht gesetzt.")}
              </Row>
            </ul>
            {s.jobs.failed.length > 0 && (
              <section className="rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]" aria-labelledby="failed-h">
                <h2 id="failed-h" className="mb-2 text-sm font-bold">
                  {uiText("Fehlgeschlagene Jobs")}
                </h2>
                <ul className="space-y-2 text-sm">
                  {s.jobs.failed.map((j) => (
                    <li key={j.id} className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <span className="font-semibold">{j.type === "webhook" ? uiText("Webhook") : uiText("E-Mail ({0})", String(j.payload.kind ?? ""))}</span> · {dt(j.createdAt)} · {j.attempts} {uiText("Versuche")}
                        <div className="truncate text-xs text-danger">{j.lastError}</div>
                      </div>
                      <button
                        className="btn-outline h-8 shrink-0"
                        onClick={async () => {
                          await api.retryJob(j.id);
                          setMsg(uiText("Wird erneut versucht."));
                          void load();
                        }}
                      >
                        {uiText("Erneut versuchen")}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <p className="text-xs text-mute">
              {uiText("Version")} {s.version} · {s.publicBaseUrl}
            </p>
          </>
        )}
      </Wrap>
    </div>
  );
}
