import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Contact, Pencil, Plus, Share2, Trash2, Undo2 } from "lucide-react";
import { api, ApiError, type Recipient, type RecipientList } from "../lib/api";
import { Link } from "../lib/router";
import { LoadError } from "../components/LoadError";
import { ShareDialog } from "../components/ShareDialog";

const dt = (s: string | null) => (s ? new Date(s).toLocaleDateString("de-DE", { dateStyle: "medium" }) : "");
const can = (l: RecipientList | undefined, need: "edit" | "manage") => !!l && (need === "edit" ? l.access === "edit" || l.access === "manage" : l.access === "manage");

/** Empfängerlisten: Adressen einmal pflegen, in beliebigen Formularen einladen. Privat, bis freigegeben. */
export function RecipientsPage() {
  const [lists, setLists] = useState<RecipientList[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const load = () =>
    api.recipientLists().then(
      (l) => {
        setLists(l);
        setSel((s) => (s && l.some((x) => x.id === s) ? s : (l[0]?.id ?? null)));
      },
      (e) => setError(e instanceof ApiError ? e.message : "Listen konnten nicht geladen werden."),
    );
  useEffect(() => void load(), []);
  const current = lists?.find((l) => l.id === sel);

  const create = async () => {
    const name = window.prompt("Name der neuen Liste (z. B. „Schulen BW“)")?.trim();
    if (!name) return;
    const r = await api.createRecipientList(name);
    setSel(r.id);
    void load();
  };

  return (
    <div className="min-h-full">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/" className="icon-btn" aria-label="Zur Formularübersicht">
          <ArrowLeft size={18} />
        </Link>
        <Contact size={18} className="text-fobu" aria-hidden="true" />
        <h1 className="font-bold">Empfängerlisten</h1>
      </header>
      {error ? (
        <LoadError message={error} onRetry={() => (setError(null), void load())} />
      ) : (
        <div className="mx-auto grid max-w-6xl gap-6 px-5 py-6 md:grid-cols-[15rem_1fr]">
          <aside className="space-y-3">
            <button className="btn-primary w-full" onClick={() => void create()}>
              <Plus size={15} /> Neue Liste
            </button>
            <nav aria-label="Empfängerlisten" className="space-y-0.5 text-sm">
              {lists?.map((l) => (
                <button key={l.id} type="button" aria-current={l.id === sel ? "true" : undefined} className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left ${l.id === sel ? "bg-fobu-tint font-semibold text-fobu-deep" : "hover:bg-desk"}`} onClick={() => setSel(l.id)}>
                  <span className="min-w-0 truncate">{l.name}</span>
                  <span className="shrink-0 text-xs tabular-nums text-mute">{l.count}</span>
                </button>
              ))}
            </nav>
            <p className="text-xs text-mute">Listen sind privat, bis du sie freigibst – an Personen oder Gruppen, wie Ordner.</p>
          </aside>
          <main>
            {lists && !lists.length && (
              <div className="rounded-[var(--radius-card)] bg-paper p-6 text-sm shadow-[var(--shadow-paper)]">
                <h2 className="mb-1 font-bold">Noch keine Empfängerliste</h2>
                <p className="text-ink-soft">Lege z. B. „Mitglieder“ oder „Schulen BW“ an, füge die Adressen einmal ein (auch direkt aus Excel) und lade sie dann in jedem Formular unter Einladungen mit einem Klick ein.</p>
              </div>
            )}
            {current && <ListDetail key={current.id} list={current} onChanged={load} onDeleted={() => (setSel(null), void load())} />}
          </main>
        </div>
      )}
    </div>
  );
}

function ListDetail({ list, onChanged, onDeleted }: { list: RecipientList; onChanged: () => void; onDeleted: () => void }) {
  const [rows, setRows] = useState<Recipient[] | null>(null);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [share, setShare] = useState(false);
  const load = () => api.recipients(list.id).then(setRows);
  useEffect(() => void load(), [list.id]);
  const shown = useMemo(() => (rows ?? []).filter((r) => !q || `${r.name ?? ""} ${r.email} ${Object.values(r.data).join(" ")}`.toLowerCase().includes(q.toLowerCase())), [rows, q]);
  const cols = list.columns.filter((c) => !["vorname", "nachname"].includes(c.key)).slice(0, 3);
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) setMsg({ ok: true, text: done });
      void load();
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Aktion fehlgeschlagen." });
    }
  };

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]" aria-labelledby="list-h">
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 id="list-h" className="text-lg font-bold">
              {list.name}
            </h2>
            <p className="text-sm text-mute">
              {list.count} {list.count === 1 ? "Adresse" : "Adressen"}
              {list.unsubscribed ? ` · ${list.unsubscribed} abgemeldet` : ""}
              {list.lastUsedAt ? ` · zuletzt genutzt ${dt(list.lastUsedAt)}` : ""}
            </p>
          </div>
          {can(list, "manage") && (
            <div className="flex gap-1">
              <button
                className="icon-btn"
                aria-label="Umbenennen"
                title="Umbenennen"
                onClick={() => {
                  const name = window.prompt("Neuer Name", list.name)?.trim();
                  if (name && name !== list.name) void act(() => api.updateRecipientList(list.id, { name }));
                }}
              >
                <Pencil size={15} />
              </button>
              <button className="btn-ghost h-9" onClick={() => setShare(true)}>
                <Share2 size={15} /> Freigeben
              </button>
              <button
                className="icon-btn hover:text-danger"
                aria-label="Liste löschen"
                title="Liste löschen"
                onClick={() => {
                  if (confirm(`„${list.name}“ mit ${list.count} Adressen löschen? Bereits verschickte Einladungen bleiben bestehen.`)) void api.deleteRecipientList(list.id).then(onDeleted);
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          )}
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 accent-[var(--color-fobu)]" disabled={!can(list, "manage")} checked={list.allowUnsubscribe} onChange={(e) => void act(() => api.updateRecipientList(list.id, { allowUnsubscribe: e.target.checked }))} />
          <span>
            Abmeldelink in Einladungen
            <span className="block text-xs text-mute">
              {list.allowUnsubscribe
                ? "Empfänger*innen können sich mit einem Klick (und Bestätigung) von dieser Liste abmelden."
                : "Kein Abmeldelink – passend für selbst gepflegte Listen wie Mitglieder oder Vorstand."}
            </span>
          </span>
        </label>
        {list.columns.length > 0 && (
          <p className="text-xs text-mute">
            Platzhalter für den Einladungstext: <code>{"{{invite:name}}"}</code>
            {list.columns.map((c) => (
              <span key={c.key}>
                , <code>{`{{invite:${c.key}}}`}</code>
              </span>
            ))}
          </p>
        )}
      </section>

      {msg && (
        <p role="status" className={`rounded-md p-3 text-sm ${msg.ok ? "bg-fobu-tint text-fobu-deep" : "bg-danger-tint text-danger"}`}>
          {msg.text}
        </p>
      )}

      {can(list, "edit") && (
        <form
          className="space-y-2 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]"
          onSubmit={(e) => {
            e.preventDefault();
            void act(async () => {
              const r = await api.addRecipients(list.id, text);
              setMsg({ ok: !r.invalid.length, text: `${r.added} neu, ${r.updated} aktualisiert${r.invalid.length ? `. Nicht erkannt: ${r.invalid.slice(0, 5).join(" · ")}` : ""}.` });
              setText("");
            });
          }}
        >
          <h3 className="text-sm font-bold">Adressen hinzufügen oder aktualisieren</h3>
          <textarea className="input h-28 py-2 font-mono text-xs" aria-label="Adressen einfügen" placeholder={"E-Mail\tVorname\tNachname\tSchule\nada@example.de\tAda\tLovelace\tGymnasium Eberbach"} value={text} onChange={(e) => setText(e.target.value)} />
          <p className="text-xs text-mute">
            Am besten direkt aus Excel kopieren – mit Kopfzeile. Eine Spalte „E-Mail“ ist nötig; „Name“ oder „Vorname“/„Nachname“ ergeben den Namen, alle weiteren Spalten stehen als Platzhalter bereit (und füllen gleichnamige Hidden Fields). Ohne Kopfzeile: eine Adresse pro Zeile, auch „Name &lt;mail&gt;“. Bekannte Adressen werden aktualisiert, Abmeldungen bleiben bestehen.
          </p>
          <button className="btn-primary" disabled={!text.trim()}>
            Übernehmen
          </button>
        </form>
      )}

      <section className="space-y-2" aria-label="Adressen der Liste">
        <input className="input max-w-xs" type="search" placeholder="Suchen" aria-label="Adressen durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="overflow-x-auto rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-mute">
              <tr>
                <th className="px-3 py-2">Person</th>
                {cols.map((c) => (
                  <th key={c.key} className="px-3 py-2">
                    {c.label}
                  </th>
                ))}
                <th className="px-3 py-2">
                  <span className="sr-only">Status und Aktionen</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.slice(0, 500).map((r) => (
                <tr key={r.id} className={r.unsubscribedAt ? "text-mute" : undefined}>
                  <td className="px-3 py-2">
                    <div className="font-semibold">{r.name || r.email}</div>
                    {r.name && <div className="text-xs text-mute">{r.email}</div>}
                  </td>
                  {cols.map((c) => (
                    <td key={c.key} className="px-3 py-2">
                      {r.data[c.key] ?? ""}
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {r.unsubscribedAt && <span className="mr-2 inline-flex h-5 items-center rounded-full bg-warn-tint px-2 text-[11px] font-semibold text-warn">abgemeldet {dt(r.unsubscribedAt)}</span>}
                    {r.unsubscribedAt && can(list, "manage") && (
                      <button
                        className="icon-btn"
                        aria-label={`${r.email} wieder aufnehmen`}
                        title="Wieder aufnehmen"
                        onClick={() => {
                          if (confirm(`${r.email} hat sich abgemeldet. Nur wieder aufnehmen, wenn die Person das ausdrücklich möchte.`)) void act(() => api.resubscribeRecipient(list.id, r.id));
                        }}
                      >
                        <Undo2 size={15} />
                      </button>
                    )}
                    {can(list, "edit") && (
                      <button className="icon-btn hover:text-danger" aria-label={`${r.email} entfernen`} onClick={() => {
                          if (!r.unsubscribedAt || confirm(`${r.email} hat sich abgemeldet. Wird die Adresse später wieder eingefügt, gilt die Abmeldung nicht mehr. Trotzdem entfernen?`)) void act(() => api.deleteRecipient(list.id, r.id));
                        }}>
                        <Trash2 size={15} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {rows && !shown.length && (
                <tr>
                  <td colSpan={cols.length + 2} className="px-3 py-6 text-center text-mute">
                    {rows.length ? "Keine Treffer." : "Noch keine Adressen in dieser Liste."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {shown.length > 500 && <p className="text-xs text-mute">Die ersten 500 von {shown.length} – Suche grenzt ein.</p>}
      </section>
      {share && <ShareDialog type="recipient_list" id={list.id} title={list.name} onClose={() => (setShare(false), onChanged())} />}
    </div>
  );
}
