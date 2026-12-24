import { useEffect, useState } from "react";
import { CheckCircle2, CircleHelp, Clock, Plus, Trash2, XCircle } from "lucide-react";
import { api, ApiError, type ApprovalConfig, type ApprovalDetail, type ApprovalStatus, type ApprovalStep } from "../lib/api";
import { shortId } from "../lib/ids";
import type { Member } from "./SubmissionDrawer";

/*
 * Freigabeprozess in der Antwortansicht: Einrichtung, Status in der Tabelle und
 * Entscheidung mit Protokoll im Antwortdetail.
 */

const fmt = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" });
const fmtDay = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" });
const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

export const APPROVAL: Record<ApprovalStatus, { label: string; cls: string }> = {
  pending: { label: "wartet", cls: "bg-warn-tint text-warn" },
  query: { label: "Rückfrage offen", cls: "bg-black/5 text-ink-soft" },
  approved: { label: "freigegeben", cls: "bg-fobu-deep text-paper" },
  rejected: { label: "abgelehnt", cls: "bg-danger-tint text-danger" },
  withdrawn: { label: "zurückgezogen", cls: "bg-black/5 text-mute" },
};

export function ApprovalBadge({ approval, steps }: { approval: { status: ApprovalStatus; step: number; dueAt: string | null; stepName?: string | null }; steps: ApprovalStep[] }) {
  const a = APPROVAL[approval.status];
  const overdue = approval.status === "pending" && approval.dueAt && new Date(approval.dueAt) < new Date();
  // Schrittname aus dem Ablauf des Vorgangs (kann vom aktuell eingestellten abweichen).
  const step = (approval.status === "pending" || approval.status === "query") && (approval.stepName !== undefined || steps.length > 1) ? (approval.stepName ?? steps[approval.step]?.name ?? null) : null;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold ${a.cls}`}>{a.label}</span>
      {step && <span className="text-xs text-mute">{step}</span>}
      {overdue && <span className="text-xs font-semibold text-danger">überfällig</span>}
    </span>
  );
}

/* ---------- Einrichtung ---------- */

export function ApprovalSettings(props: {
  value: ApprovalConfig;
  members: Member[];
  emailFields: Array<{ id: string; label: string }>;
  /** Gibt zurück, wie viele laufende Vorgänge noch einen älteren Ablauf haben. */
  onSave: (cfg: ApprovalConfig, applyToOpen?: boolean) => Promise<{ openOutdated: number; migrated: number }>;
  onCancel: () => void;
  formId: string;
}) {
  const [outdated, setOutdated] = useState<{ count: number; moves: Array<{ from: string; to: string; count: number }> } | null>(null);
  const [enabled, setEnabled] = useState(props.value.enabled);
  const [steps, setSteps] = useState<ApprovalStep[]>(props.value.steps.length ? props.value.steps : [{ id: shortId(), name: "Freigabe", approverIds: [], deadlineDays: 3 }]);
  const [emailField, setEmailField] = useState(props.value.applicantEmailFieldId ?? "");
  const [notify, setNotify] = useState(props.value.notifyApplicant);
  const [error, setError] = useState<string | null>(null);
  const update = (i: number, patch: Partial<ApprovalStep>) => setSteps((cur) => cur.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <section aria-labelledby="approval-h" className="space-y-3 border-b border-line bg-desk/40 p-4 text-sm">
      <h3 id="approval-h" className="font-bold">
        Freigabeprozess
      </h3>
      <p className="text-mute">
        Für Anträge (Urlaub, Beschaffung, Genehmigungen): Jede neue Antwort durchläuft die Schritte der Reihe nach. Freigebende bekommen eine Mail, können freigeben, ablehnen oder zurückfragen. Alles
        wird protokolliert.
      </p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Freigabeprozess für neue Antworten verwenden
      </label>
      {enabled && (
        <>
          <ol className="space-y-3">
            {steps.map((s, i) => (
              <li key={s.id} className="space-y-2 rounded-md border border-line bg-paper p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-mute">Schritt {i + 1}</span>
                  <input className="input h-8 w-48 py-0" aria-label={`Schritt ${i + 1}: Name`} value={s.name} maxLength={60} onChange={(e) => update(i, { name: e.target.value })} />
                  <label className="flex items-center gap-1.5">
                    Frist
                    <input
                      className="input h-8 w-20 py-0"
                      type="number"
                      min={1}
                      max={365}
                      aria-label={`Schritt ${i + 1}: Frist in Tagen`}
                      value={s.deadlineDays ?? ""}
                      placeholder="–"
                      onChange={(e) => update(i, { deadlineDays: e.target.value ? Number(e.target.value) : null })}
                    />
                    Tage
                  </label>
                  <button className="icon-btn ml-auto" aria-label={`Schritt ${i + 1} entfernen`} disabled={steps.length <= 1} onClick={() => setSteps((cur) => cur.filter((_, j) => j !== i))}>
                    <Trash2 size={14} />
                  </button>
                </div>
                <fieldset>
                  <legend className="mb-1 text-xs text-mute">Wer gibt frei? (eine Person genügt)</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {props.members.map((m) => (
                      <label key={m.id} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={s.approverIds.includes(m.id)}
                          onChange={(e) => update(i, { approverIds: e.target.checked ? [...s.approverIds, m.id] : s.approverIds.filter((x) => x !== m.id) })}
                        />
                        {m.name || m.email}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </li>
            ))}
          </ol>
          {steps.length < 5 && (
            <button className="btn-ghost h-8" onClick={() => setSteps((cur) => [...cur, { id: shortId(), name: "", approverIds: [], deadlineDays: null }])}>
              <Plus size={14} /> Weiteren Schritt anhängen
            </button>
          )}
          <label className="block max-w-sm">
            <span className="label">E-Mail der antwortenden Person (für Rückfragen und Entscheidung)</span>
            <select className="input" value={emailField} onChange={(e) => setEmailField(e.target.value)}>
              <option value="">automatisch (erstes E-Mail-Feld)</option>
              {props.emailFields.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Entscheidung (freigegeben/abgelehnt) per Mail mitteilen
          </label>
          {!props.emailFields.length && <p className="text-xs text-warn">Das Formular hat kein E-Mail-Feld – Rückfragen und Entscheidungen können dann nicht zugestellt werden.</p>}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className="btn-primary h-8"
          onClick={async () => {
            try {
              setError(null);
              const r = await props.onSave({ enabled, steps: steps.map((s) => ({ ...s, name: s.name.trim() })), applicantEmailFieldId: emailField || null, notifyApplicant: notify });
              if (r.openOutdated > 0) setOutdated(await api.approvalOpenPreview(props.formId));
              else props.onCancel();
            } catch (e) {
              setError(errText(e, "Konnte nicht gespeichert werden."));
            }
          }}
        >
          Speichern
        </button>
        <button className="btn-ghost h-8" onClick={props.onCancel}>
          Abbrechen
        </button>
        {error && (
          <span role="alert" className="text-danger">
            {error}
          </span>
        )}
      </div>
      {outdated && (
        <div role="status" className="space-y-2 rounded-md border border-warn/50 bg-warn-tint p-3">
          <p>
            <b>Gespeichert – gilt für neue Antworten.</b> {outdated.count} laufende {outdated.count === 1 ? "Freigabe folgt" : "Freigaben folgen"} weiter dem bisherigen Ablauf.
          </p>
          {enabled && (
            <>
              <p className="text-ink-soft">Umstellen auf den neuen Ablauf würde bewirken:</p>
              <ul className="list-disc pl-5">
                {outdated.moves.map((m) => (
                  <li key={`${m.from}-${m.to}`}>
                    {m.count}× „{m.from}“ → „{m.to}“
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {enabled && (
              <button
                className="btn-outline h-8"
                onClick={async () => {
                  try {
                    const r = await props.onSave({ enabled, steps: steps.map((s) => ({ ...s, name: s.name.trim() })), applicantEmailFieldId: emailField || null, notifyApplicant: notify }, true);
                    setOutdated(null);
                    if (r.migrated >= 0) props.onCancel();
                  } catch (e) {
                    setError(errText(e, "Umstellen fehlgeschlagen."));
                  }
                }}
              >
                Laufende Freigaben umstellen
              </button>
            )}
            <button className="btn-ghost h-8" onClick={props.onCancel}>
              Bisherigen Ablauf behalten
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/* ---------- Antwortdetail ---------- */

const ACTION: Record<ApprovalDetail["events"][number]["action"], string> = {
  started: "Freigabe gestartet",
  approved: "Freigegeben",
  rejected: "Abgelehnt",
  query: "Rückfrage gestellt",
  answered: "Rückfrage beantwortet (antwortende Person)",
  overdue: "Frist überschritten – Erinnerung verschickt",
  migrated: "Auf geänderten Ablauf umgestellt",
  edited: "Angaben geändert",
  withdrawn: "Zurückgezogen (Antwort storniert)",
};

export function ApprovalPanel({ formId, sid, onChanged }: { formId: string; sid: string; onChanged: () => void }) {
  const [d, setD] = useState<ApprovalDetail | null>(null);
  const [comment, setComment] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => void api.submissionApproval(formId, sid).then(setD, () => setD(null));
  useEffect(() => {
    setD(null);
    setComment("");
    setMsg(null);
    load();
  }, [sid]);
  if (!d?.approval) return null;
  const a = d.approval;
  const step = d.steps[a.step];
  const open = a.status === "pending" || a.status === "query";
  const decide = async (action: "approve" | "reject" | "query") => {
    setBusy(true);
    try {
      const r = await api.decide(formId, sid, action, comment);
      setMsg({
        ok: true,
        text:
          r.status === "approved"
            ? "Freigegeben."
            : r.status === "rejected"
              ? "Abgelehnt."
              : r.status === "query"
                ? "Rückfrage verschickt."
                : `Weiter an Schritt ${r.step + 1}: ${d.steps[r.step]?.name ?? ""}`,
      });
      setComment("");
      load();
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: errText(e, "Aktion fehlgeschlagen.") });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="border-b border-line px-4 py-4 print:hidden" aria-labelledby="appr-h">
      <h3 id="appr-h" className="mb-2 flex flex-wrap items-center gap-2 text-sm font-bold">
        Freigabe <ApprovalBadge approval={a} steps={d.steps} />
      </h3>
      {d.outdated && <p className="mb-1 text-xs text-mute">Läuft nach dem Ablauf, der beim Absenden galt (inzwischen geändert).</p>}
      {open && step && (
        <p className="text-sm text-ink-soft">
          Schritt {a.step + 1} von {d.steps.length}: <strong>{step.name}</strong>
          {a.dueAt && (
            <>
              {" "}
              · Frist {fmtDay.format(new Date(a.dueAt))}
              {new Date(a.dueAt) < new Date() && a.status === "pending" && <span className="font-semibold text-danger"> (überfällig)</span>}
            </>
          )}
          {a.status === "query" && <span className="block text-mute">Warten auf Antwort der antwortenden Person. Ihr könnt trotzdem entscheiden.</span>}
        </p>
      )}
      {open && d.canDecide && (
        <div className="mt-3 space-y-2">
          <label className="sr-only" htmlFor="appr-comment">
            Kommentar
          </label>
          <textarea
            id="appr-comment"
            className="input h-16 py-2"
            placeholder="Kommentar (bei Rückfrage: die Frage an die antwortende Person)"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary h-8" disabled={busy} onClick={() => void decide("approve")}>
              <CheckCircle2 size={15} /> Freigeben
            </button>
            <button className="btn-outline h-8 text-danger" disabled={busy} onClick={() => void decide("reject")}>
              <XCircle size={15} /> Ablehnen
            </button>
            <button className="btn-ghost h-8" disabled={busy || !comment.trim()} title={comment.trim() ? undefined : "Erst die Frage ins Kommentarfeld schreiben"} onClick={() => void decide("query")}>
              <CircleHelp size={15} /> Rückfrage
            </button>
          </div>
        </div>
      )}
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`mt-2 text-sm ${msg.ok ? "text-fobu-deep" : "text-danger"}`}>
          {msg.text}
        </p>
      )}
      <ol className="mt-3 space-y-1.5 text-sm" aria-label="Freigabeprotokoll">
        {d.events.map((e) => (
          <li key={e.id} className="flex gap-2">
            <Clock size={13} className="mt-1 shrink-0 text-mute" aria-hidden="true" />
            <span>
              <span className="font-semibold">{ACTION[e.action] ?? e.action}</span>
              {d.steps.length > 1 && e.action !== "started" && <span className="text-mute"> · {d.steps[e.step]?.name}</span>}
              <span className="block text-xs text-mute">
                {e.author || e.authorEmail || (e.action === "answered" ? "Antwortende Person" : "System")} · {fmt.format(new Date(e.createdAt))}
              </span>
              {e.comment && <span className="mt-0.5 block whitespace-pre-wrap rounded bg-desk/70 px-2 py-1">{e.comment}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
