import { uiText } from "../lib/editorLanguage";
import type { FieldSummary, FormSummary } from "@fobu/engine";
import { de } from "../components/Charts";

export interface CompareGroup {
  key: string;
  label: string;
  summary: FormSummary;
}

/** Farben für bis zu 6 Gruppen – unterscheidbar auch bei Rot-Grün-Schwäche (Okabe-Ito-nah). */
const COLORS = ["#0B7A75", "#D55E00", "#0072B2", "#CC79A7", "#8A6D00", "#56606E"];

const pct = (n: number) => `${Math.round(n * 100)} %`;

function Legend({ groups }: { groups: CompareGroup[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {groups.map((g, i) => (
        <li key={g.key} className="flex items-center gap-1.5">
          <span className="size-3 rounded-sm" style={{ background: COLORS[i] }} aria-hidden="true" />
          <span className="font-semibold">{g.label}</span>
          <span className="tabular-nums text-mute">{uiText("n =")} {g.summary.total}</span>
        </li>
      ))}
    </ul>
  );
}

/** Kennzahl je Gruppe als waagerechte Balken (z. B. NPS, Durchschnitt). */
function MetricBars({ groups, values, format, min = 0, max }: { groups: CompareGroup[]; values: Array<number | null>; format: (n: number) => string; min?: number; max: number }) {
  const span = max - min || 1;
  return (
    <ul className="space-y-2">
      {groups.map((g, i) => {
        const v = values[i] ?? null;
        return (
          <li key={g.key} className="grid grid-cols-[minmax(6rem,10rem)_1fr_4rem] items-center gap-3 text-sm">
            <span className="truncate" title={g.label}>
              {g.label}
            </span>
            <span className="h-3 overflow-hidden rounded-full bg-desk" aria-hidden="true">
              {v !== null && <span className="block h-full rounded-full" style={{ width: `${Math.max(2, ((v - min) / span) * 100)}%`, background: COLORS[i] }} />}
            </span>
            <span className="text-right font-semibold tabular-nums">{v === null ? "–" : format(v)}</span>
          </li>
        );
      })}
    </ul>
  );
}

function CompareCard({ index, groups }: { index: number; groups: CompareGroup[] }) {
  const items = groups.map((g) => g.summary.fields[index]!);
  const first = items[0]!;
  const header = (
    <header className="mb-4">
      <h3 className="font-semibold leading-snug">{first.label || first.key}</h3>
    </header>
  );
  const wrap = (body: React.ReactNode, wide = false) => (
    <section className={`rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)] ${wide ? "lg:col-span-2" : ""}`}>
      {header}
      {body}
    </section>
  );

  switch (first.kind) {
    case "nps": {
      const vals = items.map((s) => (s as Extract<FieldSummary, { kind: "nps" }>).score);
      return wrap(<MetricBars groups={groups} values={vals} min={-100} max={100} format={(n) => (n > 0 ? `+${n}` : String(n))} />);
    }
    case "scale": {
      const vals = items.map((s) => (s as Extract<FieldSummary, { kind: "scale" }>).stats?.mean ?? null);
      const top = Number((first as Extract<FieldSummary, { kind: "scale" }>).rows.at(-1)?.label ?? 5);
      return wrap(<MetricBars groups={groups} values={vals} max={top} format={(n) => `Ø ${de(n)}`} />);
    }
    case "number": {
      const vals = items.map((s) => (s as Extract<FieldSummary, { kind: "number" }>).stats?.mean ?? null);
      return wrap(<MetricBars groups={groups} values={vals} max={Math.max(1, ...vals.map((v) => v ?? 0))} format={(n) => `Ø ${de(n)}`} />);
    }
    case "choice": {
      const rows = (first as Extract<FieldSummary, { kind: "choice" }>).rows;
      return wrap(
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-mute">
                <th scope="col" className="pb-2 text-left font-semibold">
                  {uiText("Antwort")}
                </th>
                {groups.map((g, i) => (
                  <th key={g.key} scope="col" className="pb-2 pl-3 text-right font-semibold text-ink-soft">
                    <span className="inline-flex items-center gap-1">
                      <span className="size-2.5 rounded-sm" style={{ background: COLORS[i] }} aria-hidden="true" />
                      {g.label}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={r.id} className="border-t border-line">
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                    {r.label}
                  </th>
                  {items.map((s, gi) => {
                    const share = (s as Extract<FieldSummary, { kind: "choice" }>).rows[ri]?.share ?? 0;
                    return (
                      <td key={gi} className="py-1.5 pl-3">
                        <div className="flex items-center justify-end gap-2">
                          <span className="hidden h-2 w-16 overflow-hidden rounded-full bg-desk sm:block" aria-hidden="true">
                            <span className="block h-full rounded-full" style={{ width: `${share * 100}%`, background: COLORS[gi] }} />
                          </span>
                          <span className="w-10 text-right tabular-nums">{s.answered ? pct(share) : "–"}</span>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
        groups.length > 2,
      );
    }
    case "matrix": {
      const m = first as Extract<FieldSummary, { kind: "matrix" }>;
      return wrap(
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-mute">
                <th scope="col" className="pb-2 text-left font-semibold">
                  {uiText("Ø je Zeile")}
                </th>
                {groups.map((g, i) => (
                  <th key={g.key} scope="col" className="pb-2 pl-3 text-right font-semibold text-ink-soft">
                    <span className="inline-flex items-center gap-1">
                      <span className="size-2.5 rounded-sm" style={{ background: COLORS[i] }} aria-hidden="true" />
                      {g.label}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.rows.map((r, ri) => (
                <tr key={r.id} className="border-t border-line">
                  <th scope="row" className="py-1.5 text-left font-normal">
                    {r.label}
                  </th>
                  {items.map((s, gi) => {
                    const mean = (s as Extract<FieldSummary, { kind: "matrix" }>).rows[ri]?.mean;
                    return (
                      <td key={gi} className="py-1.5 pl-3 text-right tabular-nums">
                        {mean == null ? "–" : de(mean)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-mute">{uiText("Ø = mittlere Spaltenposition (1 = „{0}“, {1} = „{2}“)", m.columns[0]?.label ?? "", m.columns.length, m.columns.at(-1)?.label ?? "")}</p>
        </div>,
        true,
      );
    }
    case "ranking":
      return wrap(
        <ul className="space-y-1.5 text-sm">
          {groups.map((g, i) => {
            const top = (items[i] as Extract<FieldSummary, { kind: "ranking" }>).rows[0];
            return (
              <li key={g.key} className="flex justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <span className="size-2.5 rounded-sm" style={{ background: COLORS[i] }} aria-hidden="true" />
                  {g.label}
                </span>
                <span>{top && top.meanPosition !== null ? uiText("Platz 1: {0} (Ø {1})", top.label, de(top.meanPosition)) : "–"}</span>
              </li>
            );
          })}
        </ul>,
      );
    default:
      return null;
  }
}

export function CompareView({ groups, truncated }: { groups: CompareGroup[]; truncated: boolean }) {
  const fields = groups[0]?.summary.fields ?? [];
  return (
    <div className="space-y-4">
      <section className="rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]">
        <h2 className="mb-3 font-semibold">{uiText("Gruppen")}</h2>
        <Legend groups={groups} />
        {truncated && <p className="mt-2 text-xs text-mute">{uiText("Es werden die 6 größten Gruppen gezeigt.")}</p>}
        {groups.some((g) => g.summary.total > 0 && g.summary.total < 5) && (
          <p className="mt-2 text-xs text-warn">{uiText("Kleine Gruppen (unter 5 Antworten) sind wenig aussagekräftig.")}</p>
        )}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        {fields.map((f, i) => (
          <CompareCard key={f.fieldId} index={i} groups={groups} />
        ))}
      </div>
      <p className="text-xs text-mute">{uiText("Freitexte, Datumsangaben und Dateien werden im Vergleich nicht gezeigt – dafür den Segment-Filter nutzen.")}</p>
    </div>
  );
}
