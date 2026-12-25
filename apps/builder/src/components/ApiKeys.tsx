import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { api } from "../lib/api";

const dt = (s: string | null) => (s ? new Date(s).toLocaleString(uiRegion(), { dateStyle: "short", timeStyle: "short" }) : uiText("nie"));

/** API-Schlüssel für n8n, Skripte und eigene Auswertungen (nur Inhaber*innen). */
export function ApiKeys() {
  const [list, setList] = useState<Awaited<ReturnType<typeof api.apiKeys>>>([]);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"read" | "write">("read");
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const load = () => api.apiKeys().then(setList, () => {});
  useEffect(() => void load(), []);

  return (
    <section className="space-y-3 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]" aria-labelledby="keys-h">
      <h2 id="keys-h" className="flex items-center gap-2 text-sm font-bold">
        <KeyRound size={15} aria-hidden="true" /> {uiText("API-Schlüssel")}
      </h2>
      <p className="text-sm text-mute">
        {uiText("Für n8n, Skripte oder eigene Auswertungen:")} <code className="text-xs">Authorization: Bearer fobu_…</code> {uiText("an")} <code className="text-xs">{location.origin}/api/v1/…</code>{uiText(". Doku im Repo unter docs/05-api.md.")}
      </p>
      {list.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {list.map((k) => (
            <li key={k.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{k.name}</div>
                <div className="text-xs text-mute">
                  <code>{k.prefix}…</code> · {k.scope === "write" ? uiText("lesen & schreiben") : uiText("nur lesen")} {uiText("· zuletzt benutzt:")} {dt(k.lastUsedAt)}
                </div>
              </div>
              <button
                className="icon-btn hover:text-danger"
                aria-label={uiText("Schlüssel {0} zurückziehen", k.name)}
                onClick={async () => {
                  if (!confirm(uiText("Schlüssel „{0}“ zurückziehen? Automationen, die ihn nutzen, funktionieren danach nicht mehr.", k.name))) return;
                  await api.deleteApiKey(k.id);
                  void load();
                }}
              >
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await api.createApiKey(name.trim(), scope);
          setFresh(r.key);
          setCopied(false);
          setName("");
          void load();
        }}
      >
        <input className="input min-w-48 flex-1" required placeholder={uiText("Wofür? z. B. n8n Monatsbericht")} aria-label={uiText("Name des Schlüssels")} value={name} onChange={(e) => setName(e.target.value)} />
        <select className="input w-44" aria-label={uiText("Rechte")} value={scope} onChange={(e) => setScope(e.target.value as "read" | "write")}>
          <option value="read">{uiText("Nur lesen")}</option>
          <option value="write">{uiText("Lesen & schreiben")}</option>
        </select>
        <button className="btn-outline">{uiText("Schlüssel erstellen")}</button>
      </form>
      {fresh && (
        <div role="status" className="space-y-2 rounded-md bg-warn-tint p-3 text-sm">
          <p className="font-semibold text-warn">{uiText("Jetzt kopieren – der Schlüssel wird nur dieses eine Mal angezeigt.")}</p>
          <div className="flex gap-1.5">
            <input className="input font-mono text-xs" readOnly value={fresh} aria-label={uiText("Neuer API-Schlüssel")} onFocus={(e) => e.currentTarget.select()} />
            <button
              type="button"
              className="icon-btn shrink-0"
              aria-label={uiText("Schlüssel kopieren")}
              onClick={() =>
                navigator.clipboard
                  ?.writeText(fresh)
                  .then(() => setCopied(true))
                  .catch(() => {})
              }
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
