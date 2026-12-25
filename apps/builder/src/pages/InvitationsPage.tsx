import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Clock, Copy, Eye, Mail, RefreshCw, Send, Trash2, X } from "lucide-react";
import { DateInput } from "../components/DateInput";
import { createPortal } from "react-dom";
import { useModal } from "../lib/useModal";
import type { Automations } from "@fobu/schema";
import { api, ApiError, type FormDetail, type Invitee, type MailQuestionInfo, type RecipientList } from "../lib/api";
import { Link } from "../lib/router";

const dt = (s: string | null) => (s ? new Date(s).toLocaleString(uiRegion(), { dateStyle: "short", timeStyle: "short" }) : "");

function statusOf(i: Invitee): [string, string] {
  if (i.completedAt) return [uiText("beantwortet"), "bg-fobu-tint text-fobu-deep"];
  if (i.openedAt) return [uiText("geöffnet"), "bg-warn-tint text-warn"];
  if (i.sentAt) return [uiText("eingeladen"), "bg-desk text-ink-soft"];
  if (i.scheduledAt) return [uiText("geplant {0}", dt(i.scheduledAt)), "border border-dashed border-line-strong text-ink-soft"];
  return [uiText("neu"), "bg-black/5 text-mute"];
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]">
      <div className="text-xs text-mute">{label}</div>
      <div className="text-2xl font-bold tabular-nums">{value}</div>
      {hint && <div className="text-xs text-mute">{hint}</div>}
    </div>
  );
}

/** Persönliche Einladungen: Liste einfügen, einladen, Rücklauf sehen, automatisch erinnern. */
export function InvitationsPage({ formId }: { formId: string }) {
  const [form, setForm] = useState<FormDetail | null>(null);
  const [list, setList] = useState<Invitee[] | null>(null);
  const [auto, setAuto] = useState<Automations | null>(null);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [planning, setPlanning] = useState(false);
  const [planAt, setPlanAt] = useState("");
  // Frühestens in fünf Minuten (lokale Zeit im Format von datetime-local).
  const minPlan = useMemo(() => {
    const d = new Date(Date.now() + 5 * 60_000);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }, [planning]);
  const maxPlan = useMemo(() => new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 16), [planning]);

  const load = () => api.invitees(formId).then(setList);
  useEffect(() => {
    void api.form(formId).then(setForm);
    void api.automations(formId).then((r) => setAuto(r.automations));
    void load();
  }, [formId]);

  const counts = useMemo(() => {
    const l = list ?? [];
    return { all: l.length, fresh: l.filter((i) => !i.sentAt && !i.scheduledAt && !i.completedAt).length, scheduled: l.filter((i) => !i.sentAt && i.scheduledAt && !i.completedAt), sent: l.filter((i) => i.sentAt).length, opened: l.filter((i) => i.openedAt).length, done: l.filter((i) => i.completedAt).length };
  }, [list]);
  const shown = (list ?? []).filter((i) => !q || `${i.name ?? ""} ${i.email}`.toLowerCase().includes(q.toLowerCase()));

  const say = (ok: boolean, t: string) => setMsg({ ok, text: t });
  const inv = auto?.invitations;
  const [question, setQuestion] = useState<MailQuestionInfo | null>(null);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  // Passt die erste Frage in die Mail? Kurz nach jeder Änderung neu fragen (nur wenn eingeschaltet).
  useEffect(() => {
    if (!inv?.questionInMail) return;
    const t = setTimeout(() => void api.previewInvite(formId, inv).then((r) => setQuestion(r.question), () => setQuestion(null)), 300);
    return () => clearTimeout(t);
  }, [formId, inv?.questionInMail]);
  const setInv = (fn: (d: NonNullable<typeof inv>) => void) =>
    setAuto((a) => {
      if (!a) return a;
      const next = structuredClone(a);
      fn(next.invitations);
      return next;
    });

  return (
    <div className="min-h-full">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to={`/forms/${formId}/antworten`} className="icon-btn" aria-label={uiText("Zurück zu den Antworten")}>
          <ArrowLeft size={18} />
        </Link>
        <h1 className="min-w-0 flex-1 truncate font-bold">{uiText("Einladungen ·")} {form?.draft.title}</h1>
      </header>
      <main className="mx-auto grid max-w-6xl gap-6 px-5 py-6 lg:grid-cols-[1fr_22rem]">
        <section className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Kpi label={uiText("Eingeladen")} value={String(counts.sent)} hint={counts.fresh ? uiText("{0} noch nicht versendet", counts.fresh) : undefined} />
            <Kpi label={uiText("Geöffnet")} value={String(counts.opened)} />
            <Kpi label={uiText("Beantwortet")} value={String(counts.done)} />
            <Kpi label={uiText("Rücklauf")} value={counts.sent ? `${Math.round((counts.done / counts.sent) * 100)} %` : "–"} />
          </div>
          {msg && (
            <p role="status" className={`rounded-md p-3 text-sm ${msg.ok ? "bg-fobu-tint text-fobu-deep" : "bg-danger-tint text-danger"}`}>
              {msg.text}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <input className="input max-w-xs" type="search" placeholder={uiText("Name oder E-Mail")} aria-label={uiText("Einladungen durchsuchen")} value={q} onChange={(e) => setQ(e.target.value)} />
            <button
              className="btn-primary ml-auto"
              disabled={!counts.fresh}
              onClick={async () => {
                try {
                  const r = await api.sendInvites(formId);
                  say(true, uiText("{0} Einladung(en) werden verschickt.{1}", r.sent, r.mailConfigured ? "" : (" " + uiText("Hinweis: SMTP ist nicht eingerichtet – Mails landen nur im Log."))));
                  void load();
                } catch (e) {
                  say(false, e instanceof ApiError ? e.message : uiText("Versand fehlgeschlagen."));
                }
              }}
            >
              <Mail size={15} /> {counts.fresh ? uiText("{0} Neue einladen", counts.fresh) : counts.scheduled.length ? uiText("Alle geplant") : uiText("Alle eingeladen")}
            </button>
            {counts.fresh > 0 && (
              <button type="button" className="btn-ghost" aria-expanded={planning} onClick={() => setPlanning((p) => !p)}>
                <Clock size={15} /> {uiText("Später senden")}
              </button>
            )}
          </div>
          {planning && counts.fresh > 0 && (
            <form
              className="flex flex-wrap items-end gap-2 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const r = await api.sendInvites(formId, undefined, new Date(planAt).toISOString());
                  say(true, uiText("{0} Einladung(en) geplant für {1}.{2}", r.sent, dt(r.scheduledAt ?? null), r.live ? "" : (" " + uiText("Das Formular ist noch nicht veröffentlicht – bitte bis dahin veröffentlichen, sonst wird nichts verschickt."))));
                  setPlanning(false);
                  void load();
                } catch (err) {
                  say(false, err instanceof ApiError ? err.message : uiText("Planen fehlgeschlagen."));
                }
              }}
            >
              <div className="min-w-[14rem] flex-1">
                <DateInput type="datetime-local" label={uiText("{0} Neue einladen am", counts.fresh)} value={planAt} onChange={setPlanAt} emptyText={uiText("Zeitpunkt wählen")} min={minPlan} max={maxPlan} />
              </div>
              <button className="btn-primary" disabled={!planAt}>
                {uiText("Planen")}
              </button>
              <p className="w-full text-xs text-mute">{uiText("Später hinzugefügte Personen gehören nicht dazu. Erinnerungen zählen ab dem tatsächlichen Versand.")}</p>
            </form>
          )}
          {counts.scheduled.length > 0 && (
            <p role="status" className="flex flex-wrap items-center gap-2 rounded-[var(--radius-card)] bg-paper p-3 text-sm shadow-[var(--shadow-paper)]">
              <Clock size={15} aria-hidden="true" />
              <span className="flex-1">
                {counts.scheduled.length} {uiText("Einladung(en) geplant für")} {dt(counts.scheduled[0]!.scheduledAt)}
                {new Set(counts.scheduled.map((i) => i.scheduledAt)).size > 1 ? (" " + uiText("und später")) : ""}.
              </span>
              <button
                type="button"
                className="font-semibold underline underline-offset-2"
                onClick={async () => {
                  if (!confirm(uiText("Geplanten Versand aufheben? Die Personen bleiben auf der Liste und gelten wieder als neu."))) return;
                  const r = await api.unscheduleInvites(formId);
                  say(true, uiText("{0} geplante Einladung(en) aufgehoben.", r.unscheduled));
                  void load();
                }}
              >
                {uiText("Aufheben")}
              </button>
            </p>
          )}
          <div className="overflow-x-auto rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs text-mute">
                <tr>
                  <th className="px-3 py-2">{uiText("Person")}</th>
                  <th className="px-3 py-2">{uiText("Status")}</th>
                  <th className="px-3 py-2">{uiText("Erinnert")}</th>
                  <th className="px-3 py-2">
                    <span className="sr-only">{uiText("Aktionen")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((i) => {
                  const [label, cls] = statusOf(i);
                  return (
                    <tr key={i.id}>
                      <td className="px-3 py-2">
                        <div className="font-semibold">{i.name || i.email}</div>
                        {i.name && <div className="text-xs text-mute">{i.email}</div>}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold ${cls}`}>{label}</span>
                        <div className="text-xs text-mute">{dt(i.completedAt ?? i.openedAt ?? i.sentAt)}</div>
                      </td>
                      <td className="px-3 py-2 text-xs text-mute">{i.optedOut ? uiText("abgemeldet") : i.reminders ? `${i.reminders}×` : "–"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <button
                          className="icon-btn"
                          aria-label={uiText("Persönlichen Link von {0} kopieren", i.email)}
                          title={uiText("Persönlichen Link kopieren (z. B. für Messenger)")}
                          onClick={() =>
                            navigator.clipboard
                              ?.writeText(i.link)
                              .then(() => (setCopied(i.id), setTimeout(() => setCopied(null), 1500)))
                              .catch(() => {})
                          }
                        >
                          {copied === i.id ? <Check size={15} /> : <Copy size={15} />}
                        </button>
                        {i.sentAt && !i.completedAt && (
                          <button
                            className="icon-btn"
                            aria-label={uiText("Einladung an {0} erneut senden", i.email)}
                            title={uiText("Erneut senden")}
                            onClick={async () => {
                              await api.sendInvites(formId, [i.id]);
                              say(true, uiText("Einladung an {0} wird erneut verschickt.", i.email));
                              void load();
                            }}
                          >
                            <RefreshCw size={15} />
                          </button>
                        )}
                        <button
                          className="icon-btn hover:text-danger"
                          aria-label={uiText("{0} entfernen", i.email)}
                          onClick={async () => {
                            if (!confirm(uiText("{0} aus der Liste entfernen? Der persönliche Link wird ungültig.", i.email))) return;
                            await api.deleteInvitee(formId, i.id);
                            void load();
                          }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {list && !shown.length && (
                  <tr>
                    <td colSpan={4} className="px-3 py-6 text-center text-mute">
                      {uiText("Noch niemand auf der Liste – rechts Adressen einfügen.")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="space-y-4">
          <FromLists formId={formId} onAdded={(t) => (say(true, t), void load())} onError={(t) => say(false, t)} />
          <form
            className="space-y-2 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await api.addInvitees(formId, text);
              say(r.invalid.length === 0, uiText("{0} hinzugefügt{1}{2}.", r.added, r.skipped ? uiText(", {0} schon auf der Liste", r.skipped) : "", r.invalid.length ? uiText(". Nicht erkannt: {0}", r.invalid.slice(0, 5).join(" · ")) : ""));
              setText("");
              void load();
            }}
          >
            <h2 className="text-sm font-bold">{uiText("Personen hinzufügen")}</h2>
            <textarea className="input h-36 py-2 font-mono text-xs" aria-label={uiText("E-Mail-Adressen, eine pro Zeile")} placeholder={"ada@example.de\nBen Bauer <ben@example.de>\nCleo Klein; cleo@example.de"} value={text} onChange={(e) => setText(e.target.value)} />
            <p className="text-xs text-mute">{uiText("Eine Person pro Zeile, auch direkt aus Excel kopiert (Name und E-Mail in zwei Spalten).")}</p>
            <button className="btn-outline" disabled={!text.trim()}>
              {uiText("Zur Liste hinzufügen")}
            </button>
          </form>

          {inv && (
            <div className="space-y-3 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]">
              <h2 className="text-sm font-bold">{uiText("Einladungstext")}</h2>
              <label className="block">
                <span className="label">{uiText("Betreff")}</span>
                <input className="input" value={inv.subject} onChange={(e) => setInv((d) => void (d.subject = e.target.value))} />
              </label>
              <label className="block">
                <span className="label">{uiText("Text")}</span>
                <textarea className="input h-28 py-2" value={inv.body} onChange={(e) => setInv((d) => void (d.body = e.target.value))} />
                <span className="mt-1 block text-xs text-mute">
                  <code>{"{{invite:name|du}}"}</code> {uiText("= Name oder „du“; aus Empfängerlisten auch weitere Spalten, z. B.")} <code>{"{{invite:schule}}"}</code>{uiText(". Der Knopf mit dem persönlichen Link kommt automatisch dazu.")}
                </span>
              </label>
              <div className="space-y-2 border-t border-line pt-3">
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 accent-[var(--color-fobu)]" checked={inv.questionInMail} onChange={(e) => setInv((d) => void (d.questionInMail = e.target.checked))} />
                  <span>
                    {uiText("Erste Frage in der Mail zeigen")}
                    <span className="block text-xs text-mute">{inv.answerOnClick === "direct" ? uiText("Die Antwort lässt sich direkt in der Mail anklicken – wo ein Klick genügt, zählt er sofort.") : uiText("Die Antwort lässt sich direkt in der Mail anklicken – gespeichert wird erst im Formular.")}</span>
                  </span>
                </label>
                {inv.questionInMail && question && (
                  <p className={`ml-6 rounded-md p-2 text-xs ${question.ok ? "bg-fobu-tint text-fobu-deep" : "bg-warn-tint text-warn"}`}>
                    {question.ok ? uiText("„{0}“ lässt sich in der Mail anklicken.", question.label.replace(/\*\*|\*/g, "")) : uiText("Die Mail zeigt nur den Knopf zum Formular: {0}", question.reason)}
                  </p>
                )}
                {inv.questionInMail && (
                  <details className="ml-6 text-sm">
                    <summary className="cursor-pointer text-xs text-mute">{uiText("Erweitert")}</summary>
                    <label className="mt-2 flex items-start gap-2">
                      <input type="checkbox" className="mt-0.5 accent-[var(--color-fobu)]" checked={inv.teaseNext} onChange={(e) => setInv((d) => void (d.teaseNext = e.target.checked))} />
                      <span>
                        {uiText("Folgefragen andeuten")}
                        <span className="block text-xs text-mute">{uiText("Zeigt die nächsten zwei Fragen gesperrt darunter.")}</span>
                      </span>
                    </label>
                    <fieldset className="mt-3 space-y-1">
                      <legend className="text-xs font-semibold text-ink-soft">{uiText("Klick in der Mail")}</legend>
                      <label className="flex items-start gap-2">
                        <input type="radio" name="answer-on-click" className="mt-0.5 accent-[var(--color-fobu)]" checked={inv.answerOnClick === "confirm"} onChange={() => setInv((d) => void (d.answerOnClick = "confirm"))} />
                        <span>
                          {uiText("öffnet das Formular zum Absenden")} <span className="text-mute">{uiText("(empfohlen)")}</span>
                        </span>
                      </label>
                      <label className="flex items-start gap-2">
                        <input type="radio" name="answer-on-click" className="mt-0.5 accent-[var(--color-fobu)]" checked={inv.answerOnClick === "direct"} onChange={() => setInv((d) => void (d.answerOnClick = "direct"))} />
                        <span>{uiText("zählt sofort als Antwort")}</span>
                      </label>
                      {inv.answerOnClick === "direct" && (
                        <p className="rounded-md bg-warn-tint p-2 text-xs text-warn">
                          {question?.ok && question.direct === "none"
                            ? (uiText("Bei dieser Frage genügt ein Klick nicht (weitere Pflichtangaben) – die Mail öffnet weiterhin das Formular.") + " ")
                            : question?.ok && question.direct === "some"
                              ? (uiText("Bei {0} geht es im Formular weiter (Folgefragen).", question.notDirect.map((l) => `„${l}“`).join(", ")) + " ")
                              : ""}
                          {uiText("Gespeichert wird erst, wenn die Seite nach dem Klick sichtbar ist; die Person kann ihre Antwort mit einem weiteren Klick ändern. Manche Mailfilter in Firmen und Schulen öffnen Links vorab – in seltenen Fällen kann so eine Antwort ohne Zutun entstehen.")}
                        </p>
                      )}
                    </fieldset>
                  </details>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={async () => {
                      try {
                        setPreview(await api.previewInvite(formId, inv));
                      } catch (e) {
                        say(false, e instanceof ApiError ? e.message : uiText("Vorschau fehlgeschlagen."));
                      }
                    }}
                  >
                    <Eye size={15} /> {uiText("Vorschau")}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={async () => {
                      try {
                        const r = await api.testInvite(formId, inv);
                        say(true, uiText("Testmail an {0} ist unterwegs.{1}", r.to, r.mailConfigured ? "" : (" " + uiText("Hinweis: SMTP ist nicht eingerichtet – Mails landen nur im Log."))));
                      } catch (e) {
                        say(false, e instanceof ApiError ? e.message : uiText("Testmail fehlgeschlagen."));
                      }
                    }}
                  >
                    <Send size={15} /> {uiText("Testmail an mich")}
                  </button>
                </div>
              </div>
              <label className="flex items-start gap-2 border-t border-line pt-3 text-sm">
                <input type="checkbox" className="mt-0.5 accent-[var(--color-fobu)]" checked={inv.reminders.enabled} onChange={(e) => setInv((d) => void (d.reminders.enabled = e.target.checked))} />
                <span>{uiText("Automatisch erinnern, wer noch nicht geantwortet hat")}</span>
              </label>
              {inv.reminders.enabled && (
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="label">{uiText("nach Tagen")}</span>
                    <input className="input" type="number" min={1} max={60} value={inv.reminders.afterDays} onChange={(e) => setInv((d) => void (d.reminders.afterDays = Math.max(1, Number(e.target.value) || 1)))} />
                  </label>
                  <label className="block">
                    <span className="label">{uiText("höchstens")}</span>
                    <select className="input" value={inv.reminders.max} onChange={(e) => setInv((d) => void (d.reminders.max = Number(e.target.value)))}>
                      {[1, 2, 3].map((n) => (
                        <option key={n} value={n}>
                          {n}{uiText("× erinnern")}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 accent-[var(--color-fobu)]" checked={inv.onlyInvited} onChange={(e) => setInv((d) => void (d.onlyInvited = e.target.checked))} />
                <span>
                  {uiText("Nur mit persönlichem Link ausfüllbar")} <span className="text-mute">{uiText("(jede Person genau einmal)")}</span>
                </span>
              </label>
              <button
                className="btn-primary"
                onClick={async () => {
                  try {
                    const r = await api.saveAutomations(formId, auto!);
                    setAuto(r.automations);
                    say(true, uiText("Einstellungen gespeichert."));
                  } catch (e) {
                    say(false, e instanceof ApiError ? e.message : uiText("Speichern fehlgeschlagen."));
                  }
                }}
              >
                {uiText("Speichern")}
              </button>
            </div>
          )}
        </aside>
      </main>
      {preview && <MailPreview subject={preview.subject} html={preview.html} onClose={() => setPreview(null)} />}
    </div>
  );
}

/** Vorschau der Einladungsmail – breit (Computer) oder schmal (Handy). */
function MailPreview({ subject, html, onClose }: { subject: string; html: string; onClose: () => void }) {
  const ref = useModal(onClose);
  const [narrow, setNarrow] = useState(false);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="mail-preview-h" className="flex h-full max-h-[52rem] w-full max-w-3xl flex-col overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-3 border-b border-line px-5 py-3">
          <div className="min-w-0 flex-1">
            <h2 id="mail-preview-h" className="font-bold">
              {uiText("Vorschau der Einladung")}
            </h2>
            <p className="truncate text-xs text-mute">{uiText("Betreff:")} {subject}</p>
          </div>
          <div role="group" aria-label={uiText("Breite")} className="flex gap-1 rounded-lg bg-desk p-0.5 text-xs">
            {([false, true] as const).map((n) => (
              <button key={String(n)} type="button" aria-pressed={narrow === n} className={`rounded-md px-2 py-1 ${narrow === n ? "bg-paper font-semibold shadow-sm" : "text-mute"}`} onClick={() => setNarrow(n)}>
                {n ? uiText("Handy") : uiText("Computer")}
              </button>
            ))}
          </div>
          <button className="icon-btn" aria-label={uiText("Schließen")} autoFocus onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="flex-1 overflow-auto bg-desk p-3">
          <iframe title={uiText("Einladungsmail")} sandbox="" srcDoc={html} className="mx-auto block h-full min-h-[36rem] rounded-md bg-white" style={{ width: narrow ? 375 : "100%" }} />
        </div>
        <p className="border-t border-line px-5 py-2 text-xs text-mute">{uiText("Mit deinem Namen als Beispiel. Die Links in der Vorschau sind nicht klickbar.")}</p>
      </div>
    </div>,
    document.body,
  );
}

/** Empfängerlisten (Adressbuch) in dieses Formular übernehmen. */
function FromLists({ formId, onAdded, onError }: { formId: string; onAdded: (text: string) => void; onError: (text: string) => void }) {
  const [lists, setLists] = useState<RecipientList[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  useEffect(() => void api.recipientLists().then(setLists, () => setLists([])), []);
  if (!lists) return null;
  if (!lists.length)
    return (
      <p className="rounded-[var(--radius-card)] bg-paper p-4 text-xs text-mute shadow-[var(--shadow-paper)]">
        {uiText("Adressen, die du öfter brauchst, kannst du als")} <Link to="/empfaenger" className="font-semibold text-fobu-deep underline">{uiText("Empfängerliste")}</Link> {uiText("speichern und hier mit einem Klick übernehmen.")}
      </p>
    );
  return (
    <form
      className="space-y-2 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const r = await api.inviteFromLists(formId, picked);
          onAdded(uiText("{0} aus Empfängerlisten übernommen{1}{2}.", r.added, r.skipped ? uiText(", {0} schon auf der Liste", r.skipped) : "", r.unsubscribed ? uiText(", {0} abgemeldet und übersprungen", r.unsubscribed) : ""));
          setPicked([]);
        } catch (err) {
          onError(err instanceof ApiError ? err.message : uiText("Übernehmen fehlgeschlagen."));
        }
      }}
    >
      <h2 className="text-sm font-bold">{uiText("Aus Empfängerliste")}</h2>
      <fieldset className="space-y-1">
        <legend className="sr-only">{uiText("Listen")}</legend>
        {lists.map((l) => (
          <label key={l.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-[var(--color-fobu)]" checked={picked.includes(l.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, l.id] : p.filter((x) => x !== l.id)))} />
            <span className="min-w-0 flex-1 truncate">{l.name}</span>
            <span className="text-xs tabular-nums text-mute">{l.count - l.unsubscribed}</span>
          </label>
        ))}
      </fieldset>
      <button className="btn-outline" disabled={!picked.length}>
        {uiText("Übernehmen")}
      </button>
      <p className="text-xs text-mute">{uiText("Abgemeldete werden übersprungen, doppelte Adressen nur einmal eingeladen.")}</p>
    </form>
  );
}
