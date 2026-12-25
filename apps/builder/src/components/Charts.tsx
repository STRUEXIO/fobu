import { uiText, uiRegion } from "../lib/editorLanguage";
import type { CountRow } from "@fobu/engine";

const pct = (share: number) => `${Math.round(share * 100)} %`;
export const de = (n: number, digits = 1) => n.toLocaleString(uiRegion(), { maximumFractionDigits: digits });

/** Horizontale Balken – jede Zeile trägt Text, Anzahl und Anteil (kein Diagramm ohne Zahlen). */
export function BarList({ rows, highlight }: { rows: CountRow[]; highlight?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.id}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className={`min-w-0 truncate ${highlight === r.id ? "font-semibold" : ""}`} title={r.label}>
              {r.label}
            </span>
            <span className="shrink-0 tabular-nums text-mute">
              <span className="font-semibold text-ink">{pct(r.share)}</span> · {r.count}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-desk" aria-hidden="true">
            <div className="h-full rounded-full bg-fobu transition-[width] duration-500" style={{ width: `${(r.count / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Säulen für Skalen (1–5, 0–10): Reihenfolge ist Bedeutung, daher senkrecht nebeneinander. */
export function Columns({ rows, color }: { rows: CountRow[]; color?: (id: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div>
      <div className="flex h-32 items-end gap-1" aria-hidden="true">
        {rows.map((r) => (
          <div key={r.id} className="flex h-full flex-1 flex-col justify-end">
            <span className="mb-0.5 text-center text-[11px] tabular-nums text-mute">{r.count || ""}</span>
            <div className={`min-h-0.5 rounded-t ${color ? color(r.id) : "bg-fobu"}`} style={{ height: `${(r.count / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1 border-t border-line pt-1" aria-hidden="true">
        {rows.map((r) => (
          <span key={r.id} className="flex-1 text-center text-xs font-semibold tabular-nums text-ink-soft">
            {r.label}
          </span>
        ))}
      </div>
      <table className="sr-only">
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
    </div>
  );
}

/** Antworten pro Tag (bei langen Zeiträumen pro Woche). */
export function Timeline({ perDay: raw }: { perDay: Array<{ day: string; count: number }> }) {
  if (raw.length === 0) return <p className="text-sm text-mute">{uiText("Noch keine Antworten im gewählten Zeitraum.")}</p>;
  // Mindestens 14 Tage zeigen – ein einzelner Balken über die volle Breite sagt nichts.
  const perDay = [...raw];
  while (perDay.length < 14) {
    const d = new Date(`${perDay[0]!.day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    perDay.unshift({ day: d.toISOString().slice(0, 10), count: 0 });
  }
  const weekly = perDay.length > 60;
  const points = weekly
    ? perDay.reduce<Array<{ day: string; count: number }>>((acc, d, i) => {
        if (i % 7 === 0) acc.push({ day: d.day, count: 0 });
        acc[acc.length - 1]!.count += d.count;
        return acc;
      }, [])
    : perDay;
  const max = Math.max(1, ...points.map((p) => p.count));
  const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(uiRegion(), { day: "2-digit", month: "2-digit" });
  const total = points.reduce((s, p) => s + p.count, 0);
  const peak = points.reduce((a, b) => (b.count > a.count ? b : a));
  return (
    <figure>
      <div className="flex h-28 items-end gap-px" role="img" aria-label={uiText("{0} Antworten von {1} bis {2}, am meisten am {3} ({4})", total, fmt(points[0]!.day), fmt(points[points.length - 1]!.day), fmt(peak.day), peak.count)}>
        {points.map((p) => (
          <div key={p.day} className="group relative flex h-full flex-1 items-end">
            <div className="w-full rounded-t-sm bg-fobu/80 group-hover:bg-fobu" style={{ height: `${Math.max(p.count ? 4 : 0, (p.count / max) * 100)}%` }} />
            <span className="pointer-events-none absolute -top-6 left-1/2 z-10 hidden -translate-x-1/2 whitespace-nowrap rounded bg-ink px-1.5 py-0.5 text-[11px] text-white group-hover:block">
              {fmt(p.day)}: {p.count}
            </span>
          </div>
        ))}
      </div>
      <figcaption className="mt-1 flex justify-between text-xs text-mute">
        <span>{fmt(points[0]!.day)}</span>
        <span>{weekly ? uiText("pro Woche") : uiText("pro Tag")}</span>
        <span>{fmt(points[points.length - 1]!.day)}</span>
      </figcaption>
    </figure>
  );
}

/** Matrix als Tabelle mit Farbstufen je Anteil – lesbar auch ohne Farbe dank Prozentwerten. */
export function Heatmap({ columns, rows }: { columns: Array<{ id: string; label: string }>; rows: Array<{ id: string; label: string; counts: number[]; answered: number; mean: number | null }> }) {
  const showMean = rows.some((r) => r.mean !== null);
  // Farbstärke relativ zum größten Anteil der Tabelle – sonst wirkt alles blass.
  const maxShare = Math.max(0.01, ...rows.flatMap((r) => r.counts.map((n) => (r.answered ? n / r.answered : 0))));
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-1 text-sm">
        <thead>
          <tr>
            <th scope="col" className="sr-only">
              {uiText("Aussage")}
            </th>
            {columns.map((c) => (
              <th key={c.id} scope="col" className="px-1 pb-1 text-center text-xs font-semibold text-mute">
                {c.label}
              </th>
            ))}
            {showMean && (
              <th scope="col" className="px-1 pb-1 text-center text-xs font-semibold text-mute" title={uiText("Mittlere Spaltenposition (1 = erste Spalte)")}>
                Ø
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row" className="pr-2 text-left font-medium">
                {r.label}
              </th>
              {r.counts.map((n, i) => {
                const share = r.answered ? n / r.answered : 0;
                const strength = share / maxShare;
                return (
                  <td
                    key={i}
                    className="h-10 min-w-14 rounded text-center tabular-nums"
                    style={{ background: `color-mix(in srgb, var(--color-fobu) ${Math.round(strength * 88)}%, var(--color-desk))`, color: strength > 0.55 ? "white" : undefined }}
                    title={uiText("{0} von {1}", n, r.answered)}
                  >
                    {r.answered ? `${Math.round(share * 100)} %` : "–"}
                  </td>
                );
              })}
              {showMean && <td className="text-center font-semibold tabular-nums">{r.mean === null ? "–" : de(r.mean)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
