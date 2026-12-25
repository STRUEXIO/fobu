import { EditorLanguagePicker, useEditorText } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { LogIn } from "lucide-react";
import { api, ApiError } from "../lib/api";

/** Anmeldung: Anmeldedienste (z. B. Keycloak) und – sofern erlaubt – E-Mail und Passwort. */
export function LoginPage({ onLoggedIn }: { onLoggedIn: () => void }) {
  const tr = useEditorText();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(() => new URLSearchParams(location.search).get("sso_fehler"));
  const [busy, setBusy] = useState(false);
  const [sso, setSso] = useState<{ providers: Array<{ id: string; label: string }>; passwordLogin: "all" | "admins" } | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    api.ssoOptions().then(setSso, () => setSso({ providers: [], passwordLogin: "all" }));
    // Fehlermeldung nach der Rückkehr vom Anbieter nicht im Verlauf stehen lassen
    if (location.search.includes("sso_fehler")) history.replaceState(history.state, "", location.pathname);
  }, []);

  const providers = sso?.providers ?? [];
  const adminsOnly = sso?.passwordLogin === "admins" && providers.length > 0;
  const passwordVisible = !adminsOnly || showPassword;
  const back = location.pathname.startsWith("/app/") ? location.pathname + location.search : "/app/";

  return (
    <main className="grid min-h-full place-items-center p-6">
      <div className="w-full max-w-sm rounded-[var(--radius-card)] bg-paper p-8 shadow-[var(--shadow-paper)]">
        <div className="mb-8 flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-lg bg-fobu text-lg font-bold text-white">F</span>
          <span className="text-xl font-bold tracking-tight">Fobu</span>
        </div>
        <div className="float-right"><EditorLanguagePicker /></div>
        <h1 className="mb-6 text-lg font-semibold">{tr("Anmelden")}</h1>
        {error && (
          <p role="alert" className="mb-4 rounded-md bg-danger-tint px-3 py-2 text-sm text-danger">
            {error === "E-Mail oder Passwort ist falsch." || error === "Anmeldung fehlgeschlagen." || error === "Anmeldung fehlgeschlagen. Prüfe deine Verbindung." ? tr(error) : error}
          </p>
        )}
        {providers.length > 0 && (
          <div className="mb-6 space-y-2">
            {providers.map((p) => (
              <a key={p.id} className="btn-primary w-full justify-center" href={`/api/v1/auth/sso/${encodeURIComponent(p.id)}/start?return=${encodeURIComponent(back)}`}>
                <LogIn size={16} aria-hidden="true" /> {p.label}
              </a>
            ))}
          </div>
        )}
        {adminsOnly && !showPassword && (
          <button type="button" className="text-sm text-mute underline" onClick={() => setShowPassword(true)}>
            {tr("Anmeldung mit Passwort (nur Administratoren)")}</button>
        )}
        {passwordVisible && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await api.login(email.trim(), password);
                onLoggedIn();
              } catch (err) {
                setError(err instanceof ApiError ? err.message : "Anmeldung fehlgeschlagen. Prüfe deine Verbindung.");
              } finally {
                setBusy(false);
              }
            }}
          >
            {providers.length > 0 && <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-mute">{tr("oder mit Passwort")}</p>}
            <label className="label" htmlFor="email">
              {tr("E-Mail")}</label>
            <input id="email" className="input mb-4" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <label className="label" htmlFor="password">
              {tr("Passwort")}</label>
            <input id="password" className="input mb-6" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            <button className={`${providers.length ? "btn-outline" : "btn-primary"} w-full`} disabled={busy}>
              {busy ? tr("Wird angemeldet …") : tr("Anmelden")}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
