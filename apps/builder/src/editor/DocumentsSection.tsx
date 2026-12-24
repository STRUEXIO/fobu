import { useRef, useState } from "react";
import { Eye, Plus, Trash2 } from "lucide-react";
import type { Automations, DocumentTemplate, Field, FormDefinition } from "@fobu/schema";
import { api, ApiError, saveBlob } from "../lib/api";
import { shortId } from "../lib/ids";
import { ConditionEditor } from "./ConditionEditor";
import { TextInput, Toggle } from "./controls";
import { InsertPlaceholderButton, PlaceholderInput } from "./placeholders";

/*
 * Dokumentvorlagen im Bereich „Automationen“: Teilnahmebescheinigung, Rechnung/Quittung, Brief.
 * Jede Vorlage ist eine aufklappbare Karte; Vorschau zeigt das PDF mit der neuesten echten Antwort.
 */

const KINDS: Array<[DocumentTemplate["kind"], string]> = [
  ["certificate", "Bescheinigung"],
  ["invoice", "Rechnung / Quittung"],
  ["letter", "Brief"],
];

function preset(kind: DocumentTemplate["kind"], fields: Field[]): DocumentTemplate {
  const name = fields.find((f) => f.type === "short_text")?.key;
  const who = name ? `{{field:${name}}}` : "…";
  const base = { id: shortId(), includeAnswers: false, attachToConfirmation: false, numbering: { enabled: false, prefix: "", start: 1 } };
  if (kind === "certificate")
    return { ...base, kind, name: "Teilnahmebescheinigung", title: "Teilnahmebescheinigung", body: `Hiermit bestätigen wir, dass\n\n# ${who}\n\nan unserer Veranstaltung teilgenommen hat.`, signer: "Name, Funktion" };
  if (kind === "invoice")
    return {
      ...base,
      kind,
      name: "Rechnung",
      title: "Rechnung {{doc:number}}",
      body: `Hallo ${who},\n\nvielen Dank für deine Anmeldung. Wir berechnen:`,
      recipient: who,
      footer: "Bankverbindung · Steuerhinweis",
      numbering: { enabled: true, prefix: `RE-${new Date().getFullYear()}-`, start: 1 },
    };
  return { ...base, kind, name: "Brief", title: "Deine Angaben", body: `Hallo ${who},\n\nhier sind deine Angaben im Überblick.`, includeAnswers: true };
}

export function DocumentsSection({ formId, a, def, fields, update }: { formId: string; a: Automations; def: FormDefinition; fields: Field[]; update: (fn: (d: Automations) => void) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const add = (kind: DocumentTemplate["kind"]) => {
    const t = preset(kind, fields);
    update((d) => void d.documents.push(t));
    setOpen(t.id);
  };
  return (
    <>
      <p className="text-xs text-mute">
        Gestaltete PDFs je Antwort – mit Logo und Farbe des Formulars. Herunterladen in der Antwort, als Sammel-PDF für eine Auswahl oder automatisch mit der Bestätigung.
      </p>
      {a.documents.map((t, i) => (
        <DocumentCard
          key={t.id}
          formId={formId}
          t={t}
          def={def}
          fields={fields}
          open={open === t.id}
          confirmationOn={a.confirmation.enabled}
          onToggle={() => setOpen(open === t.id ? null : t.id)}
          set={(fn) => update((d) => void fn(d.documents[i]!))}
          remove={() => update((d) => void d.documents.splice(i, 1))}
        />
      ))}
      {a.documents.length < 10 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-xs text-mute">Vorlage hinzufügen:</span>
          {KINDS.map(([k, l]) => (
            <button key={k} type="button" className="btn-ghost h-8 px-2 text-fobu" onClick={() => add(k)}>
              <Plus size={14} /> {l}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function DocumentCard(props: {
  formId: string;
  t: DocumentTemplate;
  def: FormDefinition;
  fields: Field[];
  open: boolean;
  confirmationOn: boolean;
  onToggle: () => void;
  set: (fn: (t: DocumentTemplate) => void) => void;
  remove: () => void;
}) {
  const { t, set } = props;
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const kindLabel = KINDS.find(([k]) => k === t.kind)?.[1] ?? t.kind;
  const opt = (key: "sender" | "recipient" | "footer" | "signer" | "fileName", v: string | undefined) => set((x) => void (v ? (x[key] = v) : delete x[key]));

  const preview = async () => {
    setBusy(true);
    setMsg(null);
    // Fenster sofort öffnen (sonst blockiert der Browser das Pop-up nach dem Laden).
    const win = window.open("", "_blank");
    try {
      const blob = await api.documentPreview(props.formId, t);
      if (win) win.location.href = URL.createObjectURL(blob);
      else saveBlob(blob, `${t.name || "Vorschau"}.pdf`);
    } catch (e) {
      win?.close();
      setMsg(e instanceof ApiError ? e.message : "Vorschau fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-line">
      <div className="flex items-center gap-2 p-2 pl-3">
        <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={props.open} onClick={props.onToggle}>
          <span className="block truncate text-sm font-semibold">{t.name || "Ohne Namen"}</span>
          <span className="block text-xs text-mute">
            {kindLabel}
            {t.numbering.enabled && ` · Nr. ${t.numbering.prefix}${String(t.numbering.start).padStart(4, "0")} …`}
            {t.attachToConfirmation && " · mit Bestätigung"}
            {t.when && " · mit Bedingung"}
          </span>
        </button>
        <button type="button" className="icon-btn" aria-label={`Vorschau „${t.name}“`} title="Vorschau (PDF)" disabled={busy} onClick={() => void preview()}>
          <Eye size={15} />
        </button>
        <button type="button" className="icon-btn" aria-label={`Vorlage „${t.name}“ entfernen`} onClick={props.remove}>
          <Trash2 size={14} />
        </button>
      </div>
      {msg && <p className="px-3 pb-2 text-xs text-danger">{msg}</p>}
      {props.open && (
        <div className="space-y-2.5 border-t border-line p-3">
          <TextInput label="Name der Vorlage" value={t.name} onChange={(v) => set((x) => void (x.name = v ?? ""))} />
          <label className="block">
            <span className="label">Art</span>
            <select className="input" value={t.kind} onChange={(e) => set((x) => void (x.kind = e.target.value as DocumentTemplate["kind"]))}>
              {KINDS.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <PlaceholderInput label="Überschrift" value={t.title} placeholder={t.kind === "invoice" ? "Rechnung" : t.name} onChange={(v) => set((x) => void (x.title = v))} />
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <label className="label" htmlFor={`doc-body-${t.id}`}>
                Text
              </label>
              <InsertPlaceholderButton target={bodyRef} value={t.body} onChange={(v) => set((x) => void (x.body = v))} />
            </div>
            <textarea id={`doc-body-${t.id}`} ref={bodyRef} className="input min-h-28 resize-y py-2" value={t.body} onChange={(e) => set((x) => void (x.body = e.target.value))} />
            <span className="mt-1 block text-xs text-mute">
              # Überschrift, **fett**, - Liste. Außerdem: {"{{doc:number}}"} Nummer, {"{{doc:date}}"} Datum
              {t.kind === "invoice" && <>, {"{{doc:amount}}"} Betrag, {"{{doc:reference}}"} Verwendungszweck</>}.
            </span>
          </div>
          {t.kind === "invoice" && <p className="rounded-md bg-surface p-2 text-xs text-mute">Positionen, Summe und Zahlstatus kommen automatisch aus der Zahlung der Antwort (Bereich „Zahlung“).</p>}
          {t.kind === "letter" && <Toggle label="Angaben der Antwort anhängen" checked={t.includeAnswers} onChange={(v) => set((x) => void (x.includeAnswers = v))} />}
          <label className="block">
            <span className="label">Absender / Briefkopf</span>
            <textarea className="input h-16 resize-y py-2" value={t.sender ?? ""} placeholder={"Verein e. V.\nStraße 1 · 12345 Ort"} onChange={(e) => opt("sender", e.target.value)} />
          </label>
          {t.kind !== "certificate" && (
            <label className="block">
              <span className="label">Empfänger</span>
              <textarea className="input h-16 resize-y py-2" value={t.recipient ?? ""} placeholder={"{{field:name}}\n{{field:anschrift}}"} onChange={(e) => opt("recipient", e.target.value)} />
            </label>
          )}
          {t.kind !== "invoice" && <TextInput label="Unterschriftszeile" value={t.signer} placeholder="Name, Funktion" onChange={(v) => opt("signer", v)} />}
          <label className="block">
            <span className="label">Fußzeile</span>
            <textarea className="input h-14 resize-y py-2" value={t.footer ?? ""} placeholder="Bankverbindung, Registergericht, Steuerhinweis" onChange={(e) => opt("footer", e.target.value)} />
          </label>
          <Toggle
            label="Laufende Nummer"
            hint="Wird beim ersten Erzeugen fest vergeben und nie doppelt verwendet"
            checked={t.numbering.enabled}
            onChange={(v) => set((x) => void (x.numbering.enabled = v))}
          />
          {t.numbering.enabled && (
            <div className="grid grid-cols-2 gap-2">
              <TextInput label="Präfix" value={t.numbering.prefix} placeholder="RE-2026-" onChange={(v) => set((x) => void (x.numbering.prefix = v ?? ""))} />
              <label className="block">
                <span className="label">Beginnt bei</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  value={t.numbering.start}
                  onChange={(e) => set((x) => void (x.numbering.start = Math.max(1, Math.floor(Number(e.target.value) || 1))))}
                />
              </label>
            </div>
          )}
          <Toggle
            label="Mit der Bestätigung verschicken"
            hint={props.confirmationOn ? "Als PDF-Anhang, sobald der Platz bestätigt ist" : "Erst die Bestätigungs-E-Mail oben einschalten"}
            checked={t.attachToConfirmation}
            onChange={(v) => set((x) => void (x.attachToConfirmation = v))}
          />
          <TextInput label="Dateiname" value={t.fileName} placeholder={t.name} hint="Platzhalter wie {{doc:number}} möglich" onChange={(v) => opt("fileName", v)} />
          <span className="label">Nur für Antworten, bei denen</span>
          <ConditionEditor
            value={t.when}
            sources={{ def: props.def, fields: props.fields }}
            emptyLabel="Für jede Antwort."
            onChange={(c) => set((x) => void (c ? (x.when = c) : delete x.when))}
          />
        </div>
      )}
    </div>
  );
}
