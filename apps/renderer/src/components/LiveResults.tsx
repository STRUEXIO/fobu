import { useEffect, useState } from "preact/hooks";
import type { PollVote, Theme } from "@fobu/schema";
import type { FieldSummary } from "@fobu/engine";
import { plain } from "../lib/markdown";
import { themeToCssVars } from "../lib/theme";
import { Card } from "./ResultsView";
import { VoteIcon } from "./fields/PollField";
import { live } from "./liveText";
import "./live.css";

interface PollOptionMeta {
  id: string;
  label: string;
  date?: string;
  start?: string;
  end?: string;
  optionLabel: string;
}
interface FieldMeta {
  fieldId: string;
  label: string;
  type: string;
  allowMaybe?: boolean;
  options?: PollOptionMeta[];
}
export interface LiveData {
  title: string;
  theme: Theme;
  lang: string;
  slug?: string;
  mode: "summary" | "detailed";
  total: number;
  minResponses: number;
  tooFew?: true;
  decisions: Record<string, string>;
  fields: FieldMeta[];
  summaries?: FieldSummary[];
  people?: Array<{ name: string; own: boolean; answers: Record<string, string | Record<string, PollVote>> }>;
  truncated?: boolean;
}

const WD = { de: ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"], en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] };
const MO = { de: ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."], en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] };

/** Kopfzelle eines Termins (Wochentag, Tag, Monat, Uhrzeit). */
function OptionHead({ o, lang }: { o: PollOptionMeta; lang: string }) {
  const k = lang.startsWith("de") ? "de" : "en";
  const m = o.date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(o.date) : null;
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  return (
    <span class="fb-lr-head">
      {d && (
        <span class="fb-poll-date" aria-hidden="true">
          <span>{WD[k][d.getUTCDay()]}</span>
          <strong>{d.getUTCDate()}</strong>
          <span>{MO[k][d.getUTCMonth()]}</span>
        </span>
      )}
      <span class="fb-sr">{o.label}</span>
      <span class="fb-lr-time" aria-hidden="true">
        {o.start ? (o.end ? `${o.start}–${o.end}` : o.start) : ""}
        {o.optionLabel && <small>{o.optionLabel}</small>}
      </span>
    </span>
  );
}

/** Terminumfrage als Tabelle: Personen × Termine (wie Rallly), mit Summenzeile. */
function PollTable({ f, data }: { f: FieldMeta; data: LiveData }) {
  const L = live(data.lang);
  const s = data.summaries?.find((x) => x.fieldId === f.fieldId);
  const tally = s && s.kind === "poll" ? s : null;
  const decided = data.decisions[f.fieldId];
  const people = (data.people ?? []).filter((p) => p.answers[f.fieldId]);
  const opts = f.options ?? [];
  return (
    <div class="fb-lr-scroll" tabIndex={0} role="region" aria-label={plain(f.label)}>
      <table class="fb-lr-table">
        <thead>
          <tr>
            <td />
            {opts.map((o) => (
              <th key={o.id} scope="col" class={`${decided === o.id ? "is-decided" : !decided && tally?.best.includes(o.id) ? "is-best" : ""}`}>
                <OptionHead o={o} lang={data.lang} />
                {decided === o.id ? <span class="fb-lr-badge">{L.decided}</span> : !decided && tally?.best.includes(o.id) ? <span class="fb-lr-badge">{L.best}</span> : null}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {people.map((p, i) => {
            const votes = p.answers[f.fieldId] as Record<string, PollVote>;
            return (
              <tr key={i} class={p.own ? "is-own" : ""}>
                <th scope="row">{p.own ? `${p.name} (${L.you})` : p.name}</th>
                {opts.map((o) => {
                  const v = votes[o.id] ?? "no";
                  return (
                    <td key={o.id} class={`fb-lr-cell is-${v}`}>
                      <VoteIcon v={v} />
                      <span class="fb-sr">{L.vote[v]}</span>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
        {tally && (
          <tfoot>
            <tr>
              <th scope="row">{L.total}</th>
              {tally.rows.map((r) => (
                <td key={r.id}>
                  <strong>{r.yes}</strong>
                  {r.maybe > 0 && <span class="fb-lr-maybe"> +{r.maybe}?</span>}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Andere Fragen in der Detailansicht: Liste je Person. */
function PeopleList({ f, data }: { f: FieldMeta; data: LiveData }) {
  const people = (data.people ?? []).filter((p) => typeof p.answers[f.fieldId] === "string" && p.answers[f.fieldId]);
  const L = live(data.lang);
  return (
    <dl class="fb-lr-people">
      {people.map((p, i) => (
        <div key={i} class={p.own ? "is-own" : ""}>
          <dt>{p.own ? `${p.name} (${L.you})` : p.name}</dt>
          <dd>{p.answers[f.fieldId] as string}</dd>
        </div>
      ))}
    </dl>
  );
}

export function LiveResultsBody({ data }: { data: LiveData }) {
  const L = live(data.lang);
  if (data.tooFew) return <p class="fb-hint">{L.tooFew(data.minResponses)}</p>;
  if (!data.total) return <p class="fb-hint">{L.none}</p>;
  return (
    <div class="fb-lr">
      {data.fields.map((f) => {
        const s = data.summaries?.find((x) => x.fieldId === f.fieldId);
        if (data.mode === "detailed") {
          return (
            <section key={f.fieldId} class="fr-card" aria-labelledby={`lr-${f.fieldId}`}>
              <h3 id={`lr-${f.fieldId}`}>{plain(f.label)}</h3>
              {f.type === "poll" ? <PollTable f={f} data={data} /> : s && s.kind !== "text" ? <Card f={s} bare /> : <PeopleList f={f} data={data} />}
            </section>
          );
        }
        return s ? <Card key={f.fieldId} f={s} decided={data.decisions[f.fieldId]} labels={{ best: L.best, decided: L.decided, yes: L.vote.yes, maybe: L.vote.maybe }} /> : null;
      })}
      {data.truncated && <p class="fb-hint">{L.truncated}</p>}
    </div>
  );
}

/** Lädt und zeigt die Ergebnisse (nach dem Absenden, im Formular vor dem Abstimmen oder als eigene Seite). */
export function LiveResults({ token, load, lang = "de", standalone, heading = true }: { token?: string; load?: () => Promise<unknown>; lang?: string; standalone?: boolean; heading?: boolean }) {
  const [data, setData] = useState<LiveData | null>(null);
  const [error, setError] = useState(false);
  const L = live(data?.lang ?? lang);
  useEffect(() => {
    const p = token ? fetch(`/api/v1/public/live-results/${encodeURIComponent(token)}?lang=${encodeURIComponent(lang)}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))) : load!();
    p.then((d) => setData(d as LiveData)).catch(() => setError(true));
  }, [token]);
  useEffect(() => {
    if (standalone && data) document.title = `${L.heading} – ${data.title}`;
  }, [data]);
  const body = (
    <section class="fb-live" aria-labelledby="fb-live-h" aria-busy={!data && !error}>
      {heading && (
        <h2 id="fb-live-h" class="fb-live-title">
          {L.heading}
          {data && !data.tooFew ? <span class="fb-live-count">{L.answers(data.total)}</span> : null}
        </h2>
      )}
      {error ? <p class="fb-alert">{L.failed}</p> : !data ? <p class="fb-hint">{L.loading}</p> : <LiveResultsBody data={data} />}
    </section>
  );
  if (!standalone) return body;
  return (
    <div class="fb-root fb-mode-classic" style={data ? themeToCssVars(data.theme) : {}}>
      <div class="fb-shell fb-shell--classic">
        {data && <h1 class="fb-live-form">{data.title}</h1>}
        {body}
        {data?.slug && (
          <p>
            <a class="fb-linkbtn" href={`/f/${data.slug}`}>
              {L.backToForm}
            </a>
          </p>
        )}
      </div>
    </div>
  );
}
