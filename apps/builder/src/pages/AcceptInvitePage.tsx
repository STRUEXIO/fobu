import { uiRegion, uiText } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import { navigate } from "../lib/router";
import { Brand } from "../components/Brand";

/** Einladung annehmen: Token steht im Fragment (#…) und landet so nie in Server-Logs. */
export function AcceptInvitePage({ onDone }: { onDone: () => void }) {
  const token = location.hash.slice(1);
  const [info, setInfo] = useState<{ email: string; workspace: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) return setError(uiText("Der Einladungslink ist unvollständig."));
    api.invitation(token).then(setInfo, (e) => setError(e instanceof ApiError ? e.message : uiText("Einladung konnte nicht geladen werden.")));
  }, [token]);

  return (
    <main className="grid min-h-full place-items-center p-6">
      <div className="w-full max-w-sm rounded-[var(--radius-card)] bg-paper p-8 shadow-[var(--shadow-paper)]">
        <div className="mb-8">
          <Brand />
        </div>
        {error && !info && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        {info && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await api.acceptInvitation(token, name.trim(), password);
                history.replaceState(history.state, "", "/app/");
                onDone();
                navigate("/");
              } catch (err) {
                setError(err instanceof ApiError ? err.message : uiText("Konto konnte nicht angelegt werden."));
              } finally {
                setBusy(false);
              }
            }}
          >
            <h1 className="mb-1 text-lg font-semibold">{uiText("Willkommen bei Fobu")}</h1>
            <p className="mb-6 text-sm text-mute">
              {uiText("Leg dein Konto für")} <strong>{info.email}</strong>
              {info.workspace ? (" " + uiText("im Arbeitsbereich „{0}“", info.workspace)) : ""}{uiRegion() === "en-GB" ? "." : " an."}
            </p>
            <label className="label" htmlFor="name">
              {uiText("Dein Name")}
            </label>
            <input id="name" className="input mb-4" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />
            <label className="label" htmlFor="pw">
              {uiText("Passwort (mind. 10 Zeichen)")}
            </label>
            <input id="pw" className="input mb-6" type="password" autoComplete="new-password" minLength={10} required value={password} onChange={(e) => setPassword(e.target.value)} />
            {error && (
              <p role="alert" className="mb-4 rounded-md bg-danger-tint px-3 py-2 text-sm text-danger">
                {error}
              </p>
            )}
            <button className="btn-primary w-full" disabled={busy}>
              {busy ? uiText("Wird angelegt …") : uiText("Konto anlegen")}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
