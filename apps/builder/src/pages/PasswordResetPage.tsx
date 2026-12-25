import { uiText } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import { navigate } from "../lib/router";
import { Brand } from "../components/Brand";

/** Neues Passwort über den Link vom Administrator festlegen. */
export function PasswordResetPage({ onDone }: { onDone: () => void }) {
  const token = location.hash.slice(1);
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  useEffect(() => {
    api.passwordReset(token).then((r) => setEmail(r.email), (e) => setError(e instanceof ApiError ? e.message : uiText("Link ungültig.")));
  }, [token]);
  return (
    <main className="grid min-h-full place-items-center p-6">
      <form
        className="w-full max-w-sm space-y-4 rounded-[var(--radius-card)] bg-paper p-6 shadow-[var(--shadow-paper)]"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.setPasswordByReset(token, password);
            history.replaceState(history.state, "", "/app/");
            onDone();
            navigate("/");
          } catch (err) {
            setError(err instanceof ApiError ? err.message : uiText("Speichern fehlgeschlagen."));
          }
        }}
      >
        <Brand />
        <h1 className="text-lg font-bold">{uiText("Neues Passwort festlegen")}</h1>
        {email && <p className="text-sm text-mute">{uiText("für")} {email}</p>}
        {error && (
          <p role="alert" className="rounded-md bg-danger-tint p-3 text-sm text-danger">
            {error}
          </p>
        )}
        {email && (
          <>
            <label className="block">
              <span className="label">{uiText("Neues Passwort (mind. 10 Zeichen)")}</span>
              <input className="input" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <button className="btn-primary w-full">{uiText("Speichern und anmelden")}</button>
          </>
        )}
      </form>
    </main>
  );
}
