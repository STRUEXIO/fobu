import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Plus, Send, Trash2 } from "lucide-react";
import { type Automations, type Field, isField } from "@fobu/schema";
import { api, ApiError, type Delivery, type DeliveryResult } from "../lib/api";
import { shortId } from "../lib/ids";
import { useEditor } from "../lib/store";
import { ConditionEditor } from "./ConditionEditor";
import { DeliveryLog, IntegrationsSection } from "./IntegrationsSection";
import { DocumentsSection } from "./DocumentsSection";
import { Panel, Section, TextInput, Toggle } from "./controls";
import { LANGUAGES } from "./TranslationsPanel";
import { InsertPlaceholderButton, PlaceholderInput } from "./placeholders";

const fmt = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "medium" });
const label = (f: Field) => f.label.replace(/\{\{[^}]*\}\}/g, "…") || f.key;

function EmailList({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join(", "));
  useEffect(() => setText(value.join(", ")), [value.join(",")]);
  const parts = text.split(/[,;\s]+/).filter(Boolean);
  const invalid = parts.filter((p) => !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p));
  return (
    <label className="block">
      <span className="label">An (mehrere mit Komma)</span>
      <input className={`input ${invalid.length ? "border-danger" : ""}`} value={text} placeholder="team@example.org" onChange={(e) => setText(e.target.value)} onBlur={() => onChange(parts.filter((p) => !invalid.includes(p)))} />
      {invalid.length > 0 && <span className="mt-1 block text-xs text-danger">Keine gültige Adresse: {invalid.join(", ")}</span>}
    </label>
  );
}

export function AutomationsPanel({ formId }: { formId: string }) {
  const def = useEditor((s) => s.def)!;
  const select = useEditor((s) => s.select);
  const [a, setA] = useState<Automations | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [mailConfigured, setMailConfigured] = useState(true);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [tests, setTests] = useState<Record<string, DeliveryResult | "läuft">>({});
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const [reportNote, setReportNote] = useState<string | null>(null);

  const fields = useMemo(() => def.pages.flatMap((p) => p.blocks.filter(isField)), [def]);
  const emailFields = fields.filter((f) => f.type === "email");

  useEffect(() => {
    api.automations(formId).then((r) => (setA(r.automations), setMailConfigured(r.mailConfigured), setState("saved")));
    api.deliveries(formId).then(setDeliveries, () => {});
  }, [formId]);

  const update = (fn: (draft: Automations) => void) => {
    setState("idle");
    setA((cur) => {
      if (!cur) return cur;
      const next = structuredClone(cur);
      fn(next);
      return next;
    });
  };

  const save = async () => {
    if (!a) return;
    setState("saving");
    setMessage(null);
    try {
      const res = await api.saveAutomations(formId, a);
      setA(res.automations);
      setIssues(Object.fromEntries(res.targetIssues.map((i) => [i.id, i.message])));
      setState("saved");
    } catch (e) {
      setState("error");
      const first = e instanceof ApiError ? (e.body.issues as Array<{ path: string; message: string }> | undefined)?.[0] : undefined;
      setMessage(first ? `${first.path}: ${first.message}` : "Speichern fehlgeschlagen.");
    }
  };

  if (!a) return <Panel title="Automationen" onClose={() => select(null)}>{null}</Panel>;
  const sources = { def, fields };

  return (
    <Panel title="Automationen" onClose={() => select(null)}>
      {!mailConfigured && (
        <div role="note" className="m-4 flex gap-2 rounded-md bg-warn-tint p-3 text-xs text-warn">
          <AlertTriangle size={15} className="shrink-0" aria-hidden="true" />
          <span>Auf dem Server ist kein SMTP eingerichtet – E-Mails werden nur protokolliert. Siehe SMTP_* in stack.env.</span>
        </div>
      )}

      <Section title="Bestätigung an die ausfüllende Person">
        <Toggle label="Bestätigungs-E-Mail senden" checked={a.confirmation.enabled} onChange={(v) => update((d) => void (d.confirmation.enabled = v))} />
        {a.confirmation.enabled && (
          <>
            {emailFields.length === 0 ? (
              <p className="text-xs text-danger">Das Formular braucht ein E-Mail-Feld.</p>
            ) : (
              <label className="block">
                <span className="label">Adresse aus Feld</span>
                <select className="input" value={a.confirmation.emailFieldId ?? ""} onChange={(e) => update((d) => void (d.confirmation.emailFieldId = e.target.value || undefined))}>
                  <option value="">Feld wählen …</option>
                  {emailFields.map((f) => (
                    <option key={f.id} value={f.id}>
                      {label(f)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <PlaceholderInput label="Betreff" value={a.confirmation.subject} onChange={(v) => update((d) => void (d.confirmation.subject = v))} />
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <label className="label" htmlFor="confirm-body">
                  Text
                </label>
                <InsertPlaceholderButton target={bodyRef} value={a.confirmation.body} onChange={(v) => update((d) => void (d.confirmation.body = v))} />
              </div>
              <textarea id="confirm-body" ref={bodyRef} className="input h-32 py-2" value={a.confirmation.body} onChange={(e) => update((d) => void (d.confirmation.body = e.target.value))} />
              <span className="mt-1 block text-xs text-mute">
                „Antwort einsetzen“ übernimmt Angaben, z. B. den Vornamen{fields[0] ? ` (geschrieben als {{field:${fields[0].key}}})` : ""} · **fett**, [Link](https://…)
              </span>
            </div>
            {def.settings.languages.map((lang) => {
              const tr = a.confirmation.translations[lang] ?? {};
              const name = LANGUAGES.find(([c]) => c === lang)?.[1] ?? lang.toUpperCase();
              const setTr = (key: "subject" | "body", v: string) =>
                update((d) => {
                  const cur = { ...(d.confirmation.translations[lang] ?? {}) };
                  if (v) cur[key] = v;
                  else delete cur[key];
                  d.confirmation.translations[lang] = cur;
                });
              return (
                <details key={lang} className="rounded-md border border-line p-2">
                  <summary className="cursor-pointer text-sm font-semibold">
                    {name} {tr.subject && tr.body ? "✓" : <span className="font-normal text-mute">– noch nicht übersetzt</span>}
                  </summary>
                  <div className="mt-2 space-y-2">
                    <TextInput label={`Betreff (${name})`} value={tr.subject} placeholder={a.confirmation.subject} onChange={(v) => setTr("subject", v ?? "")} />
                    <label className="block">
                      <span className="label">Text ({name})</span>
                      <textarea className="input h-28 py-2" lang={lang} value={tr.body ?? ""} placeholder={a.confirmation.body} onChange={(e) => setTr("body", e.target.value)} />
                    </label>
                  </div>
                </details>
              );
            })}
            <Toggle label="Angaben mitschicken" checked={a.confirmation.includeAnswers} onChange={(v) => update((d) => void (d.confirmation.includeAnswers = v))} />
            <Toggle label="Kalenderdatei anhängen" hint="Wenn die gewählte Option einen Termin hat" checked={a.confirmation.attachCalendar} onChange={(v) => update((d) => void (d.confirmation.attachCalendar = v))} />
            <Toggle label="QR-Ticket für den Check-in" hint="Am Eingang mit dem Handy scannen und abhaken" checked={a.confirmation.includeTicket} onChange={(v) => update((d) => void (d.confirmation.includeTicket = v))} />
            <Toggle label="Storno-Link mitschicken" hint="Gibt den Platz frei; Warteliste rückt automatisch nach" checked={a.confirmation.allowCancel} onChange={(v) => update((d) => void (d.confirmation.allowCancel = v))} />
            <Toggle
              label="PDF anhängen"
              hint="Antwortkopie oder einfaches Dokument, z. B. eine Teilnahmebestätigung"
              checked={a.confirmation.pdf.enabled}
              onChange={(v) => update((d) => void (d.confirmation.pdf.enabled = v))}
            />
            {a.confirmation.pdf.enabled && (
              <div className="space-y-2 rounded-md border border-line p-3">
                <TextInput label="Titel im PDF" value={a.confirmation.pdf.title} placeholder={def.title} onChange={(v) => update((d) => void (v ? (d.confirmation.pdf.title = v) : delete d.confirmation.pdf.title))} />
                <label className="block">
                  <span className="label">Text vor den Angaben (optional)</span>
                  <textarea
                    className="input min-h-24 resize-y"
                    value={a.confirmation.pdf.intro ?? ""}
                    placeholder={"# Teilnahmebestätigung\n\n{{field:name}} nimmt am Workshop teil."}
                    onChange={(e) => update((d) => void (e.target.value ? (d.confirmation.pdf.intro = e.target.value) : delete d.confirmation.pdf.intro))}
                  />
                  <span className="mt-1 block text-xs text-mute">Markdown (# Überschrift, **fett**, - Liste) und Platzhalter wie {"{{field:name}}"}.</span>
                </label>
                <Toggle label="Angaben der Antwort einfügen" checked={a.confirmation.pdf.includeAnswers} onChange={(v) => update((d) => void (d.confirmation.pdf.includeAnswers = v))} />
                <TextInput label="Dateiname" value={a.confirmation.pdf.fileName} placeholder="Formulartitel" onChange={(v) => update((d) => void (v ? (d.confirmation.pdf.fileName = v) : delete d.confirmation.pdf.fileName))} />
              </div>
            )}
            <TextInput label="Antwort-an (optional)" value={a.confirmation.replyTo} placeholder="info@example.org" onChange={(v) => update((d) => void (v ? (d.confirmation.replyTo = v) : delete d.confirmation.replyTo))} />
          </>
        )}
      </Section>

      <Section title="Dokumente (PDF-Vorlagen)">
        <DocumentsSection formId={formId} a={a} def={def} fields={fields} update={update} />
      </Section>

      <Section title="Benachrichtigungen ans Team">
        {a.notifications.map((n, i) => (
          <div key={n.id} className="space-y-2.5 rounded-lg border border-line p-3">
            <div className="flex items-center justify-between">
              <Toggle label={`Benachrichtigung ${i + 1}`} checked={n.enabled} onChange={(v) => update((d) => void (d.notifications[i]!.enabled = v))} />
              <button className="icon-btn ml-2 shrink-0" aria-label={`Benachrichtigung ${i + 1} entfernen`} onClick={() => update((d) => void d.notifications.splice(i, 1))}>
                <Trash2 size={14} />
              </button>
            </div>
            <EmailList value={n.to} onChange={(v) => update((d) => void (d.notifications[i]!.to = v))} />
            <TextInput label="Betreff (optional)" value={n.subject} placeholder={`Neue Antwort: ${def.title}`} onChange={(v) => update((d) => void (v ? (d.notifications[i]!.subject = v) : delete d.notifications[i]!.subject))} />
            {emailFields.length > 0 && (
              <label className="block">
                <span className="label">„Antworten“ geht an</span>
                <select className="input" value={n.replyToFieldId ?? ""} onChange={(e) => update((d) => void (e.target.value ? (d.notifications[i]!.replyToFieldId = e.target.value) : delete d.notifications[i]!.replyToFieldId))}>
                  <option value="">Absender (Standard)</option>
                  {emailFields.map((f) => (
                    <option key={f.id} value={f.id}>
                      Adresse aus „{label(f)}“
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Toggle label="Antwort als PDF anhängen" checked={n.attachPdf} onChange={(v) => update((d) => void (d.notifications[i]!.attachPdf = v))} />
            <span className="label">Nur wenn</span>
            <ConditionEditor value={n.when} sources={sources} emptyLabel="Bei jeder Antwort." onChange={(c) => update((d) => void (c ? (d.notifications[i]!.when = c) : delete d.notifications[i]!.when))} />
          </div>
        ))}
        <button className="btn-ghost h-8 px-2 text-fobu" onClick={() => update((d) => void d.notifications.push({ id: shortId(), enabled: true, to: [], attachPdf: false }))}>
          <Plus size={14} /> Benachrichtigung
        </button>
      </Section>

      <Section title="Auswertungsbericht per E-Mail">
        <Toggle label="Bericht regelmäßig verschicken" hint="Antworten, Trend und Kernaussagen je Frage" checked={a.report.enabled} onChange={(v) => update((d) => void (d.report.enabled = v))} />
        {a.report.enabled && (
          <>
            <label className="block">
              <span className="label">Wie oft</span>
              <select className="input" value={a.report.frequency} onChange={(e) => update((d) => void (d.report.frequency = e.target.value as "weekly" | "monthly"))}>
                <option value="monthly">Monatlich (am 1., für den Vormonat)</option>
                <option value="weekly">Wöchentlich (montags, für die Vorwoche)</option>
              </select>
            </label>
            <EmailList value={a.report.to} onChange={(v) => update((d) => void (d.report.to = v))} />
            {a.report.to.length === 0 && <p className="text-xs text-danger">Mindestens eine Adresse eintragen.</p>}
          </>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            className="btn-outline h-8"
            onClick={async () => {
              const r = await api.testReport(formId).catch(() => null);
              setReportNote(r ? `Probebericht (letzte 30 Tage) geht an ${r.to.join(", ")}${r.mailConfigured ? "." : " – SMTP fehlt, nur im Log."}` : "Senden fehlgeschlagen.");
            }}
          >
            <Send size={14} /> Probebericht senden
          </button>
          {reportNote && (
            <span role="status" className="text-xs text-mute">
              {reportNote}
            </span>
          )}
        </div>
      </Section>

      <Section title="Webhooks (z. B. n8n, Make, Zapier)">
        <p className="text-xs text-mute">
          Jede Antwort wird als JSON per POST geschickt, signiert mit <code>X-Fobu-Signature</code> (HMAC-SHA256). Fehlschläge werden bis zu 8× wiederholt.
        </p>
        {a.webhooks.map((w, i) => {
          const test = tests[w.id];
          return (
            <div key={w.id} className="space-y-2.5 rounded-lg border border-line p-3">
              <div className="flex items-center justify-between">
                <Toggle label={`Webhook ${i + 1}`} checked={w.enabled} onChange={(v) => update((d) => void (d.webhooks[i]!.enabled = v))} />
                <button className="icon-btn ml-2 shrink-0" aria-label={`Webhook ${i + 1} entfernen`} onClick={() => update((d) => void d.webhooks.splice(i, 1))}>
                  <Trash2 size={14} />
                </button>
              </div>
              <TextInput label="Adresse" value={w.url} placeholder="https://n8n.example.org/webhook/…" onChange={(v) => update((d) => void (d.webhooks[i]!.url = v ?? ""))} />
              {issues[w.id] && <p className="text-xs text-danger">{issues[w.id]}</p>}
              {w.secret ? (
                <div>
                  <span className="label">Signaturschlüssel</span>
                  <div className="flex gap-1.5">
                    <input className="input font-mono text-xs" readOnly value={w.secret} aria-label="Signaturschlüssel" onFocus={(e) => e.currentTarget.select()} />
                    <button
                      className="icon-btn shrink-0"
                      aria-label="Schlüssel kopieren"
                      onClick={() => navigator.clipboard?.writeText(w.secret).then(() => (setCopied(w.id), setTimeout(() => setCopied(null), 1500)))}
                    >
                      {copied === w.id ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-mute">Der Signaturschlüssel wird beim Speichern erzeugt.</p>
              )}
              <span className="label">Nur wenn</span>
              <ConditionEditor value={w.when} sources={sources} emptyLabel="Bei jeder Antwort." onChange={(c) => update((d) => void (c ? (d.webhooks[i]!.when = c) : delete d.webhooks[i]!.when))} />
              {w.secret && (
                <div className="flex items-center gap-2">
                  <button
                    className="btn-outline h-8"
                    disabled={test === "läuft" || state !== "saved"}
                    title={state !== "saved" ? "Erst speichern" : undefined}
                    onClick={async () => {
                      setTests((t) => ({ ...t, [w.id]: "läuft" }));
                      const res = await api.testWebhook(formId, w.id).catch((e) => ({ ok: false, statusCode: null, error: e instanceof Error ? e.message : "Fehler", durationMs: 0 }));
                      setTests((t) => ({ ...t, [w.id]: res }));
                      api.deliveries(formId).then(setDeliveries, () => {});
                    }}
                  >
                    <Send size={14} /> Test senden
                  </button>
                  {test && test !== "läuft" && (
                    <span role="status" className={`text-xs ${test.ok ? "text-fobu-deep" : "text-danger"}`}>
                      {test.ok ? `Angekommen (HTTP ${test.statusCode}, ${test.durationMs} ms)` : test.error}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <button className="btn-ghost h-8 px-2 text-fobu" onClick={() => update((d) => void d.webhooks.push({ id: shortId(), enabled: true, url: "", secret: "" }))}>
          <Plus size={14} /> Webhook
        </button>
      </Section>

      <IntegrationsSection formId={formId} />
      <DeliveryLog formId={formId} />

      <div className="sticky bottom-0 flex items-center gap-3 border-t border-line bg-paper p-4">
        <button className="btn-primary" disabled={state === "saving"} onClick={() => void save()}>
          {state === "saving" ? "Speichert …" : "Automationen speichern"}
        </button>
        <span role="status" className={`text-xs ${state === "error" ? "text-danger" : "text-mute"}`}>
          {state === "saved" ? "Gespeichert – gilt sofort für neue Antworten." : state === "error" ? message : ""}
        </span>
      </div>
    </Panel>
  );
}
