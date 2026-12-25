import { uiText, uiRegion } from "../lib/standaloneLanguage";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Theme } from "@fobu/schema";
import type { CountRow, FieldSummary } from "@fobu/engine";
import { plain } from "../lib/markdown";
import { themeToCssVars } from "../lib/theme";
import { PasswordGate } from "./PasswordGate";
import { MessageView } from "./EndingView";
import "./results.css";

interface Results {
  title: string;
  theme: Theme;
  generatedAt: string;
  period: { from: string | null; to: string | null };
  total: number;
  tooFew?: true;
  minResponses?: number;
  perDay?: Array<{ day: string; count: number }>;
  fields?: FieldSummary[];
}

const pct = (n: number) => `${Math.round(n * 100)} %`;
const de = (n: number) => n.toLocaleString(uiRegion(), { maximumFractionDigits: 1 });
const dmy = (d: string) => d.split("-").reverse().join(".");

function Bars({ rows }: { rows: CountRow[] }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul class="fr-bars">
      {rows.map((r) => (
        <li key={r.id}>
          <div class="fr-bar-head">
            <span>{r.label}</span>
            <span class="fr-num">
              <strong>{pct(r.share)}</strong> · {r.count}
            </span>
          </div>
          <div class="fr-track" aria-hidden="true">
            <div class="fr-fill" style={{ width: `${(r.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Columns({ rows, tone }: { rows: CountRow[]; tone?: (id: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <>
      <div class="fr-cols" aria-hidden="true">
        {rows.map((r) => (
          <div key={r.id} class="fr-col">
            <span class="fr-col-n">{r.count || ""}</span>
            <div class={`fr-col-bar ${tone ? tone(r.id) : ""}`} style={{ height: `${(r.count / max) * 100}%` }} />
            <span class="fr-col-l">{r.label}</span>
          </div>
        ))}
      </div>
      <table class="fr-sr">
        <caption>{uiText("Verteilung")}</caption>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.label}</th>
              <td>
                {r.count} ({pct(r.share)})
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function Card({ f, bare, decided, labels = { best: uiText("Meiste Zusagen"), decided: uiText("Festgelegt"), yes: uiText("Passt"), maybe: uiText("Wenn nötig") } }: { f: FieldSummary; bare?: boolean; decided?: string; labels?: { best: string; decided: string; yes: string; maybe: string } }) {
  let body;
  switch (f.kind) {
    case "poll": {
      const max = Math.max(1, f.answered);
      body = (
        <ul class="fr-poll">
          {f.rows.map((r) => {
            const tag = decided === r.id ? labels.decided : !decided && f.best.includes(r.id) ? labels.best : null;
            return (
              <li key={r.id} class={tag ? "is-top" : ""}>
                <span class="fr-poll-label">
                  {r.label}
                  {tag && <span class="fr-poll-tag">{tag}</span>}
                </span>
                <span class="fr-poll-bar" aria-hidden="true">
                  <span class="is-yes" style={{ width: `${(r.yes / max) * 100}%` }} />
                  <span class="is-maybe" style={{ width: `${(r.maybe / max) * 100}%` }} />
                </span>
                <span class="fr-poll-n">
                  {labels.yes}: <strong>{r.yes}</strong>
                  {f.allowMaybe ? ` · ${labels.maybe}: ${r.maybe}` : ""}
                </span>
              </li>
            );
          })}
        </ul>
      );
      break;
    }
    case "choice":
      body = <Bars rows={f.rows} />;
      break;
    case "nps":
      body = (
        <>
          <p class="fr-big">
            <strong>{f.score === null ? "–" : f.score > 0 ? `+${f.score}` : f.score}</strong> <span>{uiText("Net Promoter Score")}</span>
          </p>
          <p class="fr-muted">
            {pct(f.promoters / f.answered)} {uiText("Promotoren ·")} {pct(f.passives / f.answered)} {uiText("neutral ·")} {pct(f.detractors / f.answered)} {uiText("Kritiker")}
          </p>
          <Columns rows={f.rows} tone={(id) => (Number(id) <= 6 ? "is-low" : Number(id) <= 8 ? "is-mid" : "")} />
        </>
      );
      break;
    case "scale":
      body = (
        <>
          {f.stats && (
            <p class="fr-big">
              <strong>Ø {de(f.stats.mean)}</strong> <span>{uiText("von")} {f.rows.at(-1)?.label}</span>
            </p>
          )}
          <Columns rows={f.rows} />
        </>
      );
      break;
    case "number":
      body = (
        <>
          {f.stats && (
            <p class="fr-big">
              <strong>Ø {de(f.stats.mean)}</strong> <span>{uiText("Median")} {de(f.stats.median)}</span>
            </p>
          )}
          <Bars rows={f.buckets} />
        </>
      );
      break;
    case "matrix":
      body = (
        <div class="fr-scroll">
          <table class="fr-matrix">
            <thead>
              <tr>
                <td />
                {f.columns.map((c) => (
                  <th key={c.id} scope="col">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {f.rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.label}</th>
                  {r.counts.map((n, i) => (
                    <td key={i} style={{ "--s": r.answered ? n / r.answered : 0 } as Record<string, number>}>
                      {r.answered ? pct(n / r.answered) : "–"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      break;
    case "ranking":
      body = (
        <ol class="fr-rank">
          {f.rows.map((r) => (
            <li key={r.id}>
              <span>{r.label}</span>
              <span class="fr-muted">{uiText("Ø Platz")} {r.meanPosition === null ? "–" : de(r.meanPosition)}</span>
            </li>
          ))}
        </ol>
      );
      break;
    case "text":
      body = f.topWords.length ? (
        <ul class="fr-words">
          {f.topWords.map((w) => (
            <li key={w.word}>
              {w.word} <span>{w.count}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p class="fr-muted">{uiText("Noch keine häufigen Begriffe.")}</p>
      );
      break;
    default:
      return null;
  }
  if (bare) return body;
  return (
    <section class="fr-card" aria-labelledby={`fr-${f.fieldId}`}>
      <h2 id={`fr-${f.fieldId}`}>{plain(f.label)}</h2>
      <p class="fr-muted">{f.answered} {uiText("Antworten")}</p>
      {body}
    </section>
  );
}

export function ResultsView({ token }: { token: string }) {
  const key = `fobu:results:${token}`;
  const [data, setData] = useState<Results | null>(null);
  const [locked, setLocked] = useState<{ title: string; theme: Theme } | null>(null);
  const [error, setError] = useState(false);

  const load = async () => {
    let access: string | null = null;
    try {
      access = sessionStorage.getItem(key);
    } catch {
      /* egal */
    }
    const r = await fetch(`/api/v1/public/results/${encodeURIComponent(token)}`, { headers: access ? { "x-fobu-access": access } : {} }).catch(() => null);
    if (!r) return setError(true);
    if (r.status === 401) return setLocked((await r.json()) as { title: string; theme: Theme });
    if (!r.ok) return setError(true);
    setLocked(null);
    setData((await r.json()) as Results);
  };
  useEffect(() => {
    void load();
  }, [token]);
  useEffect(() => {
    if (data) document.title = uiText("Ergebnisse: {0}", data.title);
  }, [data]);

  const vars = useMemo(() => (data ? themeToCssVars(data.theme) : {}), [data]);

  if (error) return <MessageView title={uiText("Ergebnisse nicht gefunden")} body="Der Link ist ungültig, abgelaufen oder wurde zurückgezogen." />;
  if (locked)
    return (
      <PasswordGate
        title={locked.title}
        theme={locked.theme}
        onUnlock={async (pw) => {
          const r = await fetch(`/api/v1/public/results/${encodeURIComponent(token)}/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) });
          if (!r.ok) return false;
          try {
            sessionStorage.setItem(key, ((await r.json()) as { token: string }).token);
          } catch {
            /* egal */
          }
          await load();
          return true;
        }}
      />
    );
  if (!data) return <div class="fb-loading" aria-busy="true" />;

  const period = data.period.from || data.period.to ? `${data.period.from ? dmy(data.period.from) : uiText("Beginn")} – ${data.period.to ? dmy(data.period.to) : uiText("heute")}` : uiText("Gesamter Zeitraum");
  const stand = new Date(data.generatedAt).toLocaleString(uiRegion(), { dateStyle: "medium", timeStyle: "short" });

  return (
    <div class="fb-root fr-root" style={vars}>
      <div class="fr-main">
        <header class="fr-header">
          <p class="fr-muted">{uiText("Ergebnisse")}</p>
          <h1>{plain(data.title)}</h1>
          <p class="fr-meta">
            <strong>{data.total}</strong> {uiText("Antworten ·")} {period} {uiText("· Stand")} {stand}
          </p>
          <button type="button" class="fb-btn fb-btn--ghost fr-print" onClick={() => window.print()}>
            {uiText("Drucken / PDF")}
          </button>
        </header>
        {data.tooFew ? (
          <p class="fr-card">{uiText("Ergebnisse werden ab")} {data.minResponses} {uiText("Antworten angezeigt – so bleiben einzelne Personen geschützt.")}</p>
        ) : (
          <div class="fr-grid">
            {data.fields?.map((f) => (
              <Card key={f.fieldId} f={f} />
            ))}
          </div>
        )}
        <p class="fr-foot">{uiText("Zusammengefasste Ergebnisse ohne Einzelantworten · erstellt mit Fobu")}</p>
      </div>
    </div>
  );
}
