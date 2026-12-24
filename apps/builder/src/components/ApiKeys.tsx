import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Trash2 } from "lucide-react";
import { api } from "../lib/api";

const dt = (s: string | null) => (s ? new Date(s).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "nie");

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
        <KeyRound size={15} aria-hidden="true" /> API-Schlüssel
      </h2>
      <p className="text-sm text-mute">
        Für n8n, Skripte oder eigene Auswertungen: <code className="text-xs">Authorization: Bearer fobu_…</code> an <code className="text-xs">{location.origin}/api/v1/…</code>. Doku im Repo unter docs/05-api.md.
      </p>
      {list.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {list.map((k) => (
            <li key={k.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-semibold">{k.name}</div>
                <div className="text-xs text-mute">
                  <code>{k.prefix}…</code> · {k.scope === "write" ? "lesen & schreiben" : "nur lesen"} · zuletzt benutzt: {dt(k.lastUsedAt)}
                </div>
              </div>
              <button
                className="icon-btn hover:text-danger"
                aria-label={`Schlüssel ${k.name} zurückziehen`}
                onClick={async () => {
                  if (!confirm(`Schlüssel „${k.name}“ zurückziehen? Automationen, die ihn nutzen, funktionieren danach nicht mehr.`)) return;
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
        <input className="input min-w-48 flex-1" required placeholder="Wofür? z. B. n8n Monatsbericht" aria-label="Name des Schlüssels" value={name} onChange={(e) => setName(e.target.value)} />
        <select className="input w-44" aria-label="Rechte" value={scope} onChange={(e) => setScope(e.target.value as "read" | "write")}>
          <option value="read">Nur lesen</option>
          <option value="write">Lesen & schreiben</option>
        </select>
        <button className="btn-outline">Schlüssel erstellen</button>
      </form>
      {fresh && (
        <div role="status" className="space-y-2 rounded-md bg-warn-tint p-3 text-sm">
          <p className="font-semibold text-warn">Jetzt kopieren – der Schlüssel wird nur dieses eine Mal angezeigt.</p>
          <div className="flex gap-1.5">
            <input className="input font-mono text-xs" readOnly value={fresh} aria-label="Neuer API-Schlüssel" onFocus={(e) => e.currentTarget.select()} />
            <button
              type="button"
              className="icon-btn shrink-0"
              aria-label="Schlüssel kopieren"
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
