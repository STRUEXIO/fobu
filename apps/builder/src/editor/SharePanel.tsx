import { useMemo, useState } from "react";
import { Check, Copy, Download, Lock } from "lucide-react";
import qrcode from "qrcode-generator";
import { api, ApiError, type FormDetail } from "../lib/api";
import { useEditor } from "../lib/store";
import { Panel, Section } from "./controls";

function CopyField({ label, value, multiline }: { label: string; value: string; multiline?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(value).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)));
  return (
    <div>
      <span className="label">{label}</span>
      <div className="flex gap-1.5">
        {multiline ? (
          <textarea className="input h-20 resize-none py-2 font-mono text-[11px] leading-snug" readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
        ) : (
          <input className="input font-mono text-xs" readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()} />
        )}
        <button type="button" className="icon-btn shrink-0" aria-label={`${label} kopieren`} onClick={copy}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
    </div>
  );
}

export function SharePanel({ form }: { form: FormDetail }) {
  const select = useEditor((s) => s.select);
  const origin = location.origin;
  const url = `${origin}/f/${form.slug}`;
  const script = `<script src="${origin}/embed.js" async></script>`;

  const qr = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(url);
    q.make();
    return { svg: q.createSvgTag({ cellSize: 6, margin: 4, scalable: true }), png: q.createDataURL(10, 4) };
  }, [url]);

  return (
    <Panel title="Teilen & Einbetten" onClose={() => select(null)}>
      {form.status === "draft" && (
        <p role="note" className="m-4 rounded-md bg-warn-tint p-3 text-xs text-warn">
          Noch nicht veröffentlicht – Link und Einbettung funktionieren erst nach „Veröffentlichen“.
        </p>
      )}
      <Section title="Link">
        <CopyField label="Öffentlicher Link" value={url} />
        <p className="text-xs text-mute">Vorbelegen und Herkunft mitgeben: {url}?quelle=newsletter</p>
      </Section>
      <PasswordSection form={form} />
      <DomainSection form={form} />
      <Section title="QR-Code (Aushang, Flyer)">
        <div className="mx-auto w-44 rounded-md border border-line bg-white p-1" dangerouslySetInnerHTML={{ __html: qr.svg }} aria-label={`QR-Code für ${url}`} role="img" />
        <div className="flex gap-2">
          <a className="btn-outline h-8 flex-1" href={qr.png} download={`qr-${form.slug}.png`}>
            <Download size={14} /> PNG
          </a>
          <a className="btn-outline h-8 flex-1" href={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.svg)}`} download={`qr-${form.slug}.svg`}>
            <Download size={14} /> SVG (Druck)
          </a>
        </div>
      </Section>
      <Section title="Sichern & übertragen">
        <button
          className="btn-outline h-8"
          onClick={() => {
            const def = useEditor.getState().def;
            const blob = new Blob([JSON.stringify({ fobu: 1, exportedAt: new Date().toISOString(), definition: def }, null, 2)], { type: "application/json" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = `${form.slug}.fobu.json`;
            a.click();
            URL.revokeObjectURL(a.href);
          }}
        >
          <Download size={14} /> Als Datei sichern (.json)
        </button>
        <p className="text-xs text-mute">Enthält Fragen, Logik, Design und Übersetzungen – keine Antworten, Automationen oder Passwörter. Wieder einlesen über „Neues Formular“ → „Importieren“.</p>
      </Section>
      <Section title="Auf einer Webseite einbetten">
        <p className="text-xs text-mute">Das Skript einmal pro Seite einfügen, dann eine der Varianten. Höhe passt sich automatisch an.</p>
        <CopyField label="Inline im Seiteninhalt" value={`<div data-fobu="${form.slug}"></div>\n${script}`} multiline />
        <CopyField label="Als Popup über einen Knopf" value={`<button data-fobu-popup="${form.slug}">Jetzt anmelden</button>\n${script}`} multiline />
        <CopyField label="Als Seitenleiste" value={`<button data-fobu-slider="${form.slug}">Feedback geben</button>\n${script}`} multiline />
        <p className="text-xs text-mute">Herkunft mitgeben: data-fobu-params="quelle=website". Nach dem Absenden feuert das Element das Ereignis „fobu:submitted“.</p>
      </Section>
    </Panel>
  );
}

function PasswordSection({ form }: { form: FormDetail }) {
  const [on, setOn] = useState(!!form.passwordProtected);
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = async (value: string | null) => {
    try {
      const r = await api.setFormPassword(form.id, value);
      setOn(r.protected);
      setPw("");
      setMsg({ ok: true, text: r.protected ? "Passwort gesetzt. Gib es zusammen mit dem Link weiter." : "Passwortschutz entfernt." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Speichern fehlgeschlagen." });
    }
  };
  return (
    <Section title="Zugang">
      <p className="flex items-center gap-1.5 text-sm">
        <Lock size={14} className={on ? "text-fobu" : "text-mute"} aria-hidden="true" />
        {on ? "Mit Passwort geschützt" : "Offen für alle mit dem Link"}
      </p>
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (pw.length >= 4) void save(pw);
        }}
      >
        <input className="input" type="text" autoComplete="off" minLength={4} placeholder={on ? "Neues Passwort" : "Passwort festlegen"} aria-label="Passwort für das Formular" value={pw} onChange={(e) => setPw(e.target.value)} />
        <button className="btn-outline shrink-0" disabled={pw.length < 4}>
          Setzen
        </button>
      </form>
      {on && (
        <button className="btn-ghost h-8 px-2 text-danger" onClick={() => void save(null)}>
          Passwortschutz entfernen
        </button>
      )}
      {msg && (
        <p role="status" className={`text-xs ${msg.ok ? "text-fobu-deep" : "text-danger"}`}>
          {msg.text}
        </p>
      )}
      <p className="text-xs text-mute">Gut für interne Abfragen oder Anmeldungen nur für Mitglieder. Das Passwort wird verschlüsselt gespeichert und kann nicht angezeigt werden.</p>
    </Section>
  );
}

function DomainSection({ form }: { form: FormDetail }) {
  const [domain, setDomain] = useState(form.customDomain ?? "");
  const [saved, setSaved] = useState(form.customDomain ?? null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const main = location.hostname;
  const save = async (value: string | null) => {
    try {
      const r = await api.setFormDomain(form.id, value);
      setSaved(r.domain);
      setDomain(r.domain ?? "");
      setMsg({ ok: true, text: r.domain ? "Gespeichert. Jetzt DNS und Reverse-Proxy einrichten (siehe unten)." : "Eigene Domain entfernt." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Speichern fehlgeschlagen." });
    }
  };
  return (
    <Section title="Eigene Domain">
      <form
        className="flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void save(domain.trim() || null);
        }}
      >
        <input className="input" placeholder="anmeldung.example.org" aria-label="Eigene Domain" value={domain} onChange={(e) => setDomain(e.target.value)} />
        <button className="btn-outline shrink-0">Speichern</button>
      </form>
      {msg && (
        <p role="status" className={`text-xs ${msg.ok ? "text-fobu-deep" : "text-danger"}`}>
          {msg.text}
        </p>
      )}
      {saved && (
        <>
          <details className="text-xs text-ink-soft">
            <summary className="cursor-pointer font-semibold">So richtest du {saved} ein</summary>
            <ol className="mt-2 list-decimal space-y-1.5 pl-4">
              <li>
                DNS: <code>{saved}</code> als CNAME auf <code>{main}</code> (oder A-Record auf dieselbe IP).
              </li>
              <li>Reverse-Proxy (z. B. Nginx Proxy Manager, Traefik): neuen Host für {saved} anlegen, Ziel wie bei {main} (der fobu-web-Container), TLS-Zertifikat anfordern, Host-Header unverändert durchreichen.</li>
              <li>
                Prüfen: <a className="text-fobu underline" href={`https://${saved}`} target="_blank" rel="noreferrer">https://{saved}</a> zeigt direkt dieses Formular.
              </li>
            </ol>
          </details>
          <button className="btn-ghost h-8 px-2 text-danger" onClick={() => void save(null)}>
            Eigene Domain entfernen
          </button>
        </>
      )}
      <p className="text-xs text-mute">Unter der Domain erscheint nur dieses Formular (Pfad „/“). Der normale Link funktioniert weiterhin.</p>
    </Section>
  );
}
