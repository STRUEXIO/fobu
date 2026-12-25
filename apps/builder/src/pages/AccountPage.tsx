import { uiText } from "../lib/editorLanguage";
import { useState } from "react";
import { type Appearance, getAppearance, setAppearance } from "../lib/appearance";
import { ArrowLeft, KeyRound, Shield } from "lucide-react";
import { api, ApiError, type Me } from "../lib/api";
import { Link } from "../lib/router";

function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api.changePassword(current, next);
          setMsg({ ok: true, text: uiText("Passwort geändert. Andere Geräte wurden abgemeldet.") });
          setCurrent("");
          setNext("");
        } catch (err) {
          setMsg({ ok: false, text: err instanceof ApiError ? err.message : uiText("Ändern fehlgeschlagen.") });
        }
      }}
    >
      <label className="block">
        <span className="label">{uiText("Aktuelles Passwort")}</span>
        <input className="input" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
      </label>
      <label className="block">
        <span className="label">{uiText("Neues Passwort (mind. 10 Zeichen)")}</span>
        <input className="input" type="password" autoComplete="new-password" minLength={10} required value={next} onChange={(e) => setNext(e.target.value)} />
      </label>
      {msg && (
        <p role="status" className={`text-sm ${msg.ok ? "text-fobu-deep" : "text-danger"}`}>
          {msg.text}
        </p>
      )}
      <button className="btn-outline">
        <KeyRound size={15} /> {uiText("Passwort ändern")}
      </button>
    </form>
  );
}

/** Eigenes Konto: Angaben und Passwort. Alles Weitere liegt im Admin-Bereich. */
export function AccountPage({ me }: { me: Me }) {
  return (
    <div className="min-h-full">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/" className="icon-btn" aria-label={uiText("Zur Formularübersicht")}>
          <ArrowLeft size={18} />
        </Link>
        <h1 className="font-bold">{uiText("Mein Konto")}</h1>
      </header>
      <main className="mx-auto max-w-lg space-y-4 px-5 py-6">
        <section className="rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]">
          <p className="font-semibold">{me.name || me.email}</p>
          <p className="mb-4 text-sm text-mute">
            {me.email} · {me.role === "admin" ? uiText("Administrator") : uiText("Mitglied")}
          </p>
          {me.hasPassword === false ? <p className="text-sm text-mute">{uiText("Du meldest dich über den Anmeldedienst deiner Organisation an. Passwort und Mehr-Faktor-Anmeldung verwaltest du dort.")}</p> : <PasswordForm />}
        </section>
        <AppearanceForm />
        {me.role === "admin" && (
          <Link to="/admin/benutzer" className="btn-outline">
            <Shield size={15} /> {uiText("Zur Administration")}
          </Link>
        )}
      </main>
    </div>
  );
}

function Choice<K extends keyof Appearance>({ k, label, value, options, onChange }: { k: K; label: string; value: Appearance[K]; options: Array<[Appearance[K], string, string]>; onChange: (k: K, v: Appearance[K]) => void }) {
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {options.map(([v, l, hint]) => (
          <label key={v} className={`cursor-pointer rounded-lg border p-3 text-sm transition ${value === v ? "border-fobu bg-fobu-tint" : "border-line hover:border-line-strong"}`}>
            <input type="radio" className="sr-only" name={k} checked={value === v} onChange={() => onChange(k, v)} />
            <span className="block font-semibold">{l}</span>
            <span className="block text-xs text-mute">{hint}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Darstellung des Editors – gilt auf diesem Gerät. */
function AppearanceForm() {
  const [a, setA] = useState(getAppearance());
  const set = <K extends keyof Appearance>(k: K, v: Appearance[K]) => setA(setAppearance({ [k]: v } as Partial<Appearance>));
  return (
    <section className="space-y-4 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]" aria-labelledby="look-h">
      <h2 id="look-h" className="font-semibold">
        {uiText("Darstellung")}
      </h2>
      <Choice k="style" label={uiText("Stil")} value={a.style} onChange={set} options={[["classic", uiText("Klassisch"), uiText("Ruhig und sachlich")], ["modern", uiText("Modern"), uiText("Weicher, runder, mit Glas-Effekten")]]} />
      <Choice k="scheme" label={uiText("Farbschema")} value={a.scheme} onChange={set} options={[["light", uiText("Hell"), uiText("Immer hell")], ["dark", uiText("Dunkel"), uiText("Schont die Augen abends")], ["system", uiText("Automatisch"), uiText("Wie dein Gerät")]]} />
      <Choice k="motion" label={uiText("Bewegung")} value={a.motion} onChange={set} options={[["none", uiText("Aus"), uiText("Keine Animationen")], ["subtle", uiText("Dezent"), uiText("Sanfte Übergänge")], ["lively", uiText("Lebendig"), uiText("Mehr Dynamik beim Klicken und Laden")]]} />
      <p className="text-xs text-mute">{uiText("Gilt auf diesem Gerät. Ist „Bewegung reduzieren“ im Betriebssystem aktiv, bleiben Animationen aus. Formulare haben ihr eigenes Design.")}</p>
    </section>
  );
}
