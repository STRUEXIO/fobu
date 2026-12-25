import { uiText, uiRegion } from "../lib/standaloneLanguage";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Theme } from "@fobu/schema";
import { plain } from "../lib/markdown";
import { themeToCssVars } from "../lib/theme";

interface Query {
  title: string;
  theme: Theme | null;
  question: string;
  askedAt: string;
}

/**
 * Rückfrage im Freigabeprozess beantworten. Das Token steht im Fragment (#…) –
 * es landet so weder in Server-Logs noch im Referer. Eigener Chunk.
 */
export function QueryView() {
  const token = location.hash.slice(1);
  const [data, setData] = useState<Query | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => {
    document.title = uiText("Rückfrage");
    if (!token) return setError(uiText("Dieser Link ist ungültig."));
    fetch(`/api/v1/public/approval-query/${encodeURIComponent(token)}`)
      .then(async (r) => (r.ok ? setData((await r.json()) as Query) : setError(((await r.json().catch(() => ({}))) as { message?: string }).message ?? uiText("Dieser Link ist ungültig."))))
      .catch(() => setError(uiText("Laden fehlgeschlagen. Bitte später erneut versuchen.")));
  }, []);
  const vars = useMemo(() => (data?.theme ? themeToCssVars(data.theme) : {}), [data]);
  const fmt = new Intl.DateTimeFormat(uiRegion(), { dateStyle: "long", timeStyle: "short" });

  const send = async (e: Event) => {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    const r = await fetch(`/api/v1/public/approval-query/${encodeURIComponent(token)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reply }) }).catch(() => null);
    setBusy(false);
    if (r?.ok) setDone(true);
    else setError(((await r?.json().catch(() => ({}))) as { message?: string } | undefined)?.message ?? uiText("Senden fehlgeschlagen. Bitte erneut versuchen."));
  };

  return (
    <div class="fb-root fb-mode-classic" style={vars}>
      <div class="fb-shell fb-shell--classic">
        {!data && error && (
          <div class="fb-ending">
            <h1 class="fb-ending-title">{error}</h1>
          </div>
        )}
        {data && done && (
          <div class="fb-ending">
            <h1 class="fb-ending-title">{uiText("Danke, deine Antwort ist angekommen.")}</h1>
            <p>{uiText("Die Freigabe geht jetzt weiter.")}</p>
          </div>
        )}
        {data && !done && (
          <>
            <header class="fb-header">
              <h1 class="fb-title">{uiText("Rückfrage")}</h1>
              <p class="fb-page-desc">
                {plain(data.title)} · {fmt.format(new Date(data.askedAt))}
              </p>
            </header>
            <form class="fb-page" onSubmit={send}>
              <blockquote class="fb-banner">
                <p style={{ whiteSpace: "pre-wrap" }}>{data.question}</p>
              </blockquote>
              <div class="fb-field">
                <label class="fb-label" for="fb-query-reply">
                  {uiText("Deine Antwort")}
                </label>
                <textarea id="fb-query-reply" class="fb-input fb-textarea" rows={5} value={reply} onInput={(e) => setReply((e.target as HTMLTextAreaElement).value)} required />
              </div>
              {error && (
                <p class="fb-alert" role="alert">
                  {error}
                </p>
              )}
              <div class="fb-nav">
                <button type="submit" class="fb-btn fb-btn--primary" disabled={busy || !reply.trim()}>
                  {uiText("Antwort senden")}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
