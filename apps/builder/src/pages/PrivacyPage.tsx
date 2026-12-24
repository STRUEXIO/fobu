import { useState } from "react";
import { ArrowLeft, Download, Search, Trash2 } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { Link } from "../lib/router";

const dt = (s: string | null) => (s ? new Date(s).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "–");

/** Betroffenenanfragen (Art. 15/17 DSGVO): alles zu einer E-Mail-Adresse finden, als Datei herausgeben, löschen. */
export function PrivacyPage({ embedded = false }: { embedded?: boolean }) {
  const [email, setEmail] = useState("");
  const [res, setRes] = useState<Awaited<ReturnType<typeof api.privacySearch>> | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmText, setConfirmText] = useState("");

  const search = async () => {
    setMsg(null);
    setConfirmText("");
    try {
      setRes(await api.privacySearch(email));
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Suche fehlgeschlagen." });
    }
  };
  const total = res ? res.submissions.length + res.invitations.length + res.partials.length + res.resumes.length + res.recipientLists.length : 0;

  // Eingebettet (Admin-Bereich): kein zweites <main> – das hat die Seite schon.
  const Wrap = embedded ? "section" : "main";
  return (
    <div className="min-h-full">
      {!embedded && (
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/admin/system" className="icon-btn" aria-label="Zurück">
          <ArrowLeft size={18} />
        </Link>
        <h1 className="font-bold">Datenschutz-Anfragen</h1>
      </header>
      )}
      <Wrap className={embedded ? "space-y-4" : "mx-auto max-w-3xl space-y-4 px-5 py-6"}>
        <p className="text-sm text-ink-soft">
          Für Auskunfts- und Löschanfragen nach DSGVO: Gesucht wird in allen Formularen nach Antworten und nicht abgeschickten Zwischenständen, in denen die Adresse vorkommt, und nach Einladungen an diese Adresse.
        </p>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <input className="input" type="email" required placeholder="name@example.org" aria-label="E-Mail-Adresse der anfragenden Person" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn-primary shrink-0">
            <Search size={15} /> Suchen
          </button>
        </form>
        {msg && (
          <p role="status" className={`rounded-md p-3 text-sm ${msg.ok ? "bg-fobu-tint text-fobu-deep" : "bg-danger-tint text-danger"}`}>
            {msg.text}
          </p>
        )}
        {res && (
          <section className="space-y-4 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]" aria-labelledby="res-h">
            <h2 id="res-h" className="font-semibold" role="status">
              {total ? `${res.submissions.length} Antwort(en), ${res.partials.length} nicht abgeschickte(r) Zwischenstand/-stände, ${res.invitations.length} Einladung(en) und ${res.recipientLists.length} Eintrag/Einträge in Empfängerlisten zu ${res.email}` : `Keine Daten zu ${res.email} gefunden.`}
            </h2>
            {res.submissions.length > 0 && (
              <ul className="divide-y divide-line text-sm">
                {res.submissions.map((s) => (
                  <li key={s.id} className="flex justify-between gap-3 py-2">
                    <Link to={`/forms/${s.formId}/antworten`} className="font-semibold text-fobu underline-offset-2 hover:underline">
                      {s.formTitle}
                    </Link>
                    <span className="text-mute">
                      {dt(s.createdAt)} · {s.scope === "entries" ? `nur ${s.entries} Gruppeneintrag/-einträge in der Antwort einer anderen Person` : s.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {res.partials.length + res.resumes.length > 0 && (
              <ul className="divide-y divide-line text-sm">
                {res.partials.map((p) => (
                  <li key={p.id} className="flex justify-between gap-3 py-2">
                    <span>Nicht abgeschickt: {p.formTitle}</span>
                    <span className="text-mute">zuletzt {dt(p.updatedAt)}</span>
                  </li>
                ))}
                {res.resumes.map((p) => (
                  <li key={p.id} className="flex justify-between gap-3 py-2">
                    <span>Fortsetzungslink: {p.formTitle}</span>
                    <span className="text-mute">gespeichert {dt(p.updatedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
            {res.invitations.length > 0 && (
              <ul className="divide-y divide-line text-sm">
                {res.invitations.map((i) => (
                  <li key={i.id} className="flex justify-between gap-3 py-2">
                    <span>Einladung: {i.formTitle}</span>
                    <span className="text-mute">versendet {dt(i.sentAt)}</span>
                  </li>
                ))}
              </ul>
            )}
            {res.recipientLists.length > 0 && (
              <ul className="divide-y divide-line text-sm">
                {res.recipientLists.map((r) => (
                  <li key={r.id} className="flex justify-between gap-3 py-2">
                    <span>Empfängerliste: {r.listName}</span>
                    {r.unsubscribedAt && <span className="text-mute">abgemeldet {dt(r.unsubscribedAt)}</span>}
                  </li>
                ))}
              </ul>
            )}
            {total > 0 && (
              <>
                <a className="btn-outline" href={`/api/v1/privacy/export?email=${encodeURIComponent(res.email)}`}>
                  <Download size={15} /> Auskunft als Datei (JSON)
                </a>
                <div className="space-y-2 rounded-md border border-danger/40 p-4">
                  <p className="text-sm font-semibold text-danger">Alles zu dieser Adresse endgültig löschen</p>
                  <p className="text-sm text-ink-soft">Antworten samt Dateien, Notizen, nicht abgeschickte Zwischenstände und Einladungen. Steht die Adresse nur in Gruppeneinträgen einer fremden Antwort (z.&nbsp;B. als Begleitperson), werden nur diese Einträge entfernt. Bestätigte Anmeldungen geben vorher ihren Platz frei. Nicht rückgängig zu machen – Sicherungen enthalten die Daten bis zu ihrem Ablauf.</p>
                  <label className="block">
                    <span className="label">Zur Bestätigung die Adresse eintippen</span>
                    <input className="input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
                  </label>
                  <button
                    className="btn-outline text-danger hover:border-danger"
                    disabled={confirmText.trim().toLowerCase() !== res.email}
                    onClick={async () => {
                      const r = await api.privacyDelete(res.email);
                      setMsg({ ok: true, text: `Gelöscht: ${r.submissions} Antwort(en), ${r.entries ? `${r.entries} Gruppeneintrag/-einträge, ` : ""}${r.files} Datei(en), ${r.partials} Zwischenstand/-stände, ${r.invitations} Einladung(en), ${r.recipients} Eintrag/Einträge in Empfängerlisten.` });
                      setRes(null);
                    }}
                  >
                    <Trash2 size={15} /> Endgültig löschen
                  </button>
                </div>
              </>
            )}
          </section>
        )}
      </Wrap>
    </div>
  );
}
