import { uiText } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarCheck, Mail, Undo2, X } from "lucide-react";
import type { FieldSummary } from "@fobu/engine";
import { api, ApiError } from "../lib/api";
import { useModal } from "../lib/useModal";

type PollSummary = Extract<FieldSummary, { kind: "poll" }>;

/** Terminumfrage in der Auswertung: Zusagen je Termin, bester Termin, Termin festlegen. */
export function PollResults({ s, formId }: { s: PollSummary; formId: string }) {
  const [decided, setDecided] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void api.pollDecisions(formId).then((d) => setDecided(d.find((x) => x.fieldId === s.fieldId)?.optionId ?? null), () => {});
  }, [formId, s.fieldId]);
  const max = Math.max(1, s.answered);
  const sorted = [...s.rows].sort((a, b) => b.score - a.score);
  const undo = async () => {
    try {
      await api.undecidePoll(formId, s.fieldId);
      setDecided(null);
      setMsg({ ok: true, text: uiText("Festlegung aufgehoben.") });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : uiText("Das hat nicht geklappt.") });
    }
  };
  return (
    <div>
      <ul className="space-y-2.5">
        {s.rows.map((r) => {
          const best = s.best.includes(r.id);
          const isDecided = decided === r.id;
          return (
            <li key={r.id} className={`rounded-md border px-3 py-2 ${isDecided ? "border-fobu bg-fobu-tint/50" : "border-line"}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 font-medium">
                  {r.label}
                  {isDecided ? (
                    <span className="ml-2 rounded-full bg-fobu px-2 py-0.5 text-[11px] font-semibold text-white">{uiText("Festgelegt")}</span>
                  ) : best ? (
                    <span className="ml-2 rounded-full bg-fobu-tint px-2 py-0.5 text-[11px] font-semibold text-fobu-deep">{uiText("Meiste Zusagen")}</span>
                  ) : null}
                </span>
                <span className="text-sm tabular-nums">
                  <strong>{r.yes}</strong> {uiText("passt")}{s.allowMaybe && (" " + uiText("· {0} wenn nötig", r.maybe))} · <span className="text-mute">{r.no} {uiText("nein")}</span>
                </span>
                {!isDecided && (
                  <button className="btn-ghost h-7 px-2 text-xs text-fobu" onClick={() => setPicking(r.id)}>
                    <CalendarCheck size={13} /> {uiText("Festlegen")}
                  </button>
                )}
              </div>
              <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
                <span className="bg-[#15803d]" style={{ width: `${(r.yes / max) * 100}%` }} />
                <span className="bg-[#b45309]/70" style={{ width: `${(r.maybe / max) * 100}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
      {decided && (
        <button className="btn-ghost mt-2 h-8 text-xs" onClick={() => void undo()}>
          <Undo2 size={13} /> {uiText("Festlegung aufheben")}
        </button>
      )}
      {!decided && sorted[0] && sorted[0].score > 0 && (
        <p className="mt-2 text-xs text-mute">{uiText("Vielleicht zählt halb. Beim Festlegen könnt ihr alle Teilnehmenden per Mail mit Kalendereintrag benachrichtigen.")}</p>
      )}
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`mt-2 text-sm ${msg.ok ? "text-fobu-deep" : "text-danger"}`}>
          {msg.text}
        </p>
      )}
      {picking && (
        <DecideDialog
          label={s.rows.find((r) => r.id === picking)!.label}
          onClose={() => setPicking(null)}
          onConfirm={async (notify, message) => {
            try {
              const r = await api.decidePoll(formId, s.fieldId, { optionId: picking, notify, ...(message.trim() ? { message } : {}) });
              setDecided(picking);
              setPicking(null);
              setMsg({ ok: true, text: notify ? uiText("Termin festgelegt – {0} {1} per Mail benachrichtigt (sofern eine E-Mail-Adresse angegeben ist).", r.notified, r.notified === 1 ? uiText("Person wird") : uiText("Personen werden")) : uiText("Termin festgelegt.") });
            } catch (e) {
              setMsg({ ok: false, text: e instanceof ApiError ? e.message : uiText("Das hat nicht geklappt.") });
              setPicking(null);
            }
          }}
        />
      )}
    </div>
  );
}

function DecideDialog({ label, onClose, onConfirm }: { label: string; onClose: () => void; onConfirm: (notify: boolean, message: string) => Promise<void> }) {
  const ref = useModal(onClose);
  const [notify, setNotify] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="decide-h" className="w-full max-w-md rounded-[var(--radius-card)] bg-paper p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 id="decide-h" className="font-bold">
            {uiText("Termin festlegen")}
          </h2>
          <button className="icon-btn -mr-2 -mt-1" aria-label={uiText("Schließen")} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <p className="mb-4 rounded-md bg-fobu-tint/60 px-3 py-2 font-semibold text-fobu-deep">{label}</p>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          <span>
            <span className="font-semibold">{uiText("Alle Teilnehmenden benachrichtigen")}</span>
            <span className="block text-xs text-mute">{uiText("Mail mit Kalendereintrag an alle, die eine E-Mail-Adresse angegeben haben.")}</span>
          </span>
        </label>
        {notify && (
          <label className="mt-3 block">
            <span className="label">{uiText("Nachricht (optional)")}</span>
            <textarea className="input h-24 py-2" value={message} placeholder={uiText("z. B. Bitte bringt etwas zum Grillen mit.")} onChange={(e) => setMessage(e.target.value)} />
          </label>
        )}
        <p className="mt-3 text-xs text-mute">{uiText("In der Ergebnis-Übersicht für Teilnehmende erscheint der Termin als „Festgelegt“.")}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-ghost h-9" onClick={onClose}>
            {uiText("Abbrechen")}
          </button>
          <button
            className="btn-primary h-9"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onConfirm(notify, message).finally(() => setBusy(false));
            }}
          >
            {notify ? <Mail size={15} /> : <CalendarCheck size={15} />} {notify ? uiText("Festlegen und benachrichtigen") : uiText("Festlegen")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
