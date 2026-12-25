import { uiText } from "../lib/editorLanguage";
import { DateInput } from "../components/DateInput";
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Printer, X } from "lucide-react";
import { type FormDefinition, isField } from "@fobu/schema";
import type { FieldSummary, FormSummary } from "@fobu/engine";
import { api } from "../lib/api";
import { BarList, Columns, de, Heatmap, Timeline } from "../components/Charts";
import { type CompareGroup, CompareView } from "./CompareView";
import { AiSummary } from "../components/AiSummary";
import { PollResults } from "../components/PollResults";

type Range = "all" | "7" | "30" | "custom";
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
const daysAgo = (n: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date(Date.now() - n * 864e5));

function Card({ s, children, wide }: { s: FieldSummary; children: React.ReactNode; wide?: boolean }) {
  return (
    <section className={`rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)] ${wide ? "lg:col-span-2" : ""}`} aria-labelledby={`sum-${s.fieldId}`}>
      <header className="mb-4">
        <h3 id={`sum-${s.fieldId}`} className="font-semibold leading-snug">
          {s.label || s.key}
          {"removed" in s && s.removed && <span className="ml-2 text-xs font-normal text-mute">{uiText("(nur in älteren Versionen)")}</span>}
        </h3>
        <p className="text-xs text-mute">
          {s.answered} {s.answered === 1 ? uiText("Antwort") : uiText("Antworten")}
        </p>
      </header>
      {s.answered === 0 ? <p className="text-sm text-mute">{uiText("Noch keine Antworten auf diese Frage.")}</p> : children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-mute">{label}</div>
      <div className="text-lg font-bold tabular-nums">{value}</div>
    </div>
  );
}

function FieldCard({ s, ai, formId }: { s: FieldSummary; ai?: { formId: string; query: string }; formId?: string }) {
  const [showOther, setShowOther] = useState(false);
  switch (s.kind) {
    case "choice":
      return (
        <Card s={s}>
          <BarList rows={s.rows} />
          {s.multiple && <p className="mt-3 text-xs text-mute">{uiText("Mehrfachauswahl – Anteile summieren sich auf über 100 %.")}</p>}
          {s.otherTexts.length > 0 && (
            <div className="mt-3">
              <button className="flex items-center gap-1 text-sm font-semibold text-fobu" aria-expanded={showOther} onClick={() => setShowOther((v) => !v)}>
                <ChevronDown size={14} className={showOther ? "rotate-180" : ""} aria-hidden="true" /> {uiText("„Sonstiges“-Angaben (")}{s.otherTexts.length})
              </button>
              {showOther && (
                <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-sm">
                  {s.otherTexts.map((t, i) => (
                    <li key={i} className="rounded bg-desk/60 px-2 py-1">
                      {t}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Card>
      );
    case "nps": {
      const tone = s.score === null ? "" : s.score >= 30 ? "text-fobu-deep" : s.score >= 0 ? "text-warn" : "text-danger";
      const parts = [
        [uiText("Kritiker 0–6"), s.detractors, "bg-danger"],
        [uiText("Neutral 7–8"), s.passives, "bg-line-strong"],
        [uiText("Promotoren 9–10"), s.promoters, "bg-fobu"],
      ] as const;
      return (
        <Card s={s} wide>
          <div className="grid gap-6 md:grid-cols-[13rem_1fr]">
            <div>
              <div className="text-xs text-mute">{uiText("Net Promoter Score")}</div>
              <div className={`text-5xl font-bold tabular-nums ${tone}`}>{s.score === null ? "–" : s.score > 0 ? `+${s.score}` : s.score}</div>
              <div className="mt-1 text-xs text-mute">{uiText("Skala −100 bis +100")}</div>
              <div className="mt-4 flex h-3 overflow-hidden rounded-full" aria-hidden="true">
                {parts.map(([l, n, c]) => (
                  <div key={l} className={c} style={{ width: `${(n / s.answered) * 100}%` }} />
                ))}
              </div>
              <ul className="mt-2 space-y-0.5 text-xs">
                {parts.map(([l, n, c]) => (
                  <li key={l} className="flex items-center gap-1.5">
                    <span className={`size-2 rounded-full ${c}`} aria-hidden="true" />
                    {l}: <strong className="tabular-nums">{Math.round((n / s.answered) * 100)} %</strong> ({n})
                  </li>
                ))}
              </ul>
            </div>
            <Columns rows={s.rows} color={(id) => (Number(id) <= 6 ? "bg-danger/70" : Number(id) <= 8 ? "bg-line-strong" : "bg-fobu")} />
          </div>
        </Card>
      );
    }
    case "scale":
      return (
        <Card s={s}>
          {s.stats && (
            <p className="mb-3">
              <span className="text-3xl font-bold tabular-nums">Ø {de(s.stats.mean)}</span>{" "}
              <span className="text-sm text-mute">
                {uiText("von")} {s.rows[s.rows.length - 1]?.label} {uiText("· Median")} {de(s.stats.median)}
              </span>
            </p>
          )}
          <Columns rows={s.rows} />
          {(s.minLabel || s.maxLabel) && (
            <div className="mt-1 flex justify-between text-xs text-mute">
              <span>{s.minLabel}</span>
              <span>{s.maxLabel}</span>
            </div>
          )}
        </Card>
      );
    case "number":
      return (
        <Card s={s}>
          {s.stats && (
            <div className="mb-4 grid grid-cols-4 gap-2">
              <Stat label="Ø" value={de(s.stats.mean)} />
              <Stat label={uiText("Median")} value={de(s.stats.median)} />
              <Stat label={uiText("Min.")} value={de(s.stats.min)} />
              <Stat label={uiText("Max.")} value={de(s.stats.max)} />
            </div>
          )}
          <BarList rows={s.buckets} />
        </Card>
      );
    case "poll":
      return (
        <Card s={s} wide>
          {formId ? <PollResults s={s} formId={formId} /> : null}
        </Card>
      );
    case "matrix":
      return (
        <Card s={s} wide>
          <Heatmap columns={s.columns} rows={s.rows} />
        </Card>
      );
    case "ranking":
      return (
        <Card s={s}>
          <ol className="space-y-2">
            {s.rows.map((r, i) => (
              <li key={r.id} className="flex items-center gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-fobu-tint text-sm font-bold text-fobu-deep">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{r.label}</span>
                <span className="shrink-0 text-right text-xs tabular-nums text-mute">
                  {uiText("Ø Platz")} {r.meanPosition === null ? "–" : de(r.meanPosition)}
                  <br />
                  {r.firstPlace}{uiText("× auf Platz 1")}
                </span>
              </li>
            ))}
          </ol>
        </Card>
      );
    case "text":
      return (
        <Card s={s}>
          {s.topWords.length > 0 && (
            <div className="mb-4">
              <h4 className="mb-2 text-xs font-semibold text-mute">{uiText("Häufig genannt")}</h4>
              <ul className="flex flex-wrap gap-1.5">
                {s.topWords.map((w) => (
                  <li key={w.word} className="rounded-full bg-fobu-tint px-2.5 py-0.5 text-fobu-deep" style={{ fontSize: `${Math.min(1.25, 0.8 + w.count / (s.topWords[0]!.count * 2))}rem` }}>
                    {w.word} <span className="text-xs tabular-nums opacity-70">{w.count}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <h4 className="mb-2 text-xs font-semibold text-mute">{uiText("Neueste Antworten")}</h4>
          <ul className="max-h-64 space-y-1.5 overflow-y-auto text-sm">
            {s.samples.map((t, i) => (
              <li key={i} className="whitespace-pre-wrap rounded bg-desk/60 px-2.5 py-1.5">
                {t}
              </li>
            ))}
          </ul>
          {ai && (s.type === "long_text" || s.type === "short_text") && <AiSummary key={ai.query} formId={ai.formId} fieldId={s.fieldId} query={ai.query} answered={s.answered} />}
        </Card>
      );
    case "date": {
      const f = (d: string | null) => (d ? d.replace(/^(\d{4})-(\d{2})-(\d{2})/, "$3.$2.$1").replace("T", ", ") : "–");
      return (
        <Card s={s}>
          <div className="mb-4 grid grid-cols-2 gap-2">
            <Stat label={uiText("Frühestes")} value={f(s.earliest)} />
            <Stat label={uiText("Spätestes")} value={f(s.latest)} />
          </div>
          {s.buckets.length > 0 && <BarList rows={s.buckets} />}
        </Card>
      );
    }
    case "files":
      return (
        <Card s={s}>
          <Stat label={uiText("Dateien insgesamt")} value={String(s.files)} />
        </Card>
      );
    case "group":
      return (
        <Card s={s} wide>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label={uiText("{0} insgesamt", s.itemLabel)} value={String(s.items)} />
            <Stat label={uiText("Ø je Antwort")} value={de(s.answered ? Math.round((s.items / s.answered) * 10) / 10 : 0)} />
          </div>
          {s.perAnswer.length > 1 && (
            <div className="mb-4">
              <p className="mb-2 text-xs font-semibold text-mute">{s.itemLabel} {uiText("je Antwort")}</p>
              <BarList rows={s.perAnswer} />
            </div>
          )}
          <div className="grid gap-4 border-t border-line pt-4 lg:grid-cols-2">
            {s.fields.map((sub) => (
              <FieldCard key={sub.fieldId} s={sub} ai={ai} />
            ))}
          </div>
        </Card>
      );
  }
}

export function AnalysisView({ formId, def, hasStatus, canReadTexts = true }: { formId: string; def: FormDefinition; hasStatus: boolean; canReadTexts?: boolean }) {
  const [range, setRange] = useState<Range>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [statuses, setStatuses] = useState<string[]>(["confirmed", "waitlist"]);
  const [segment, setSegment] = useState<{ field: string; value: string } | null>(null);
  /** Vergleich nach URL-Parameter (z. B. Kurs, Quelle). */
  const [hiddenSeg, setHiddenSeg] = useState<{ name: string; value: string } | null>(null);
  const [hiddenValues, setHiddenValues] = useState<Array<{ name: string; values: Array<{ value: string; count: number }> }>>([]);
  const [data, setData] = useState<FormSummary | null>(null);
  /** „field:<id>“ oder „hidden:<name>“ */
  const [compareBy, setCompareBy] = useState("");
  const [compared, setCompared] = useState<{ groups: CompareGroup[]; truncated: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    api.aiStatus().then((r) => setAiEnabled(r.enabled), () => {});
  }, []);

  const segmentFields = useMemo(() => def.pages.flatMap((p) => p.blocks.filter(isField)).filter((f) => "choices" in f || f.type === "yes_no"), [def]);

  useEffect(() => {
    const p = new URLSearchParams();
    const f = range === "7" ? daysAgo(6) : range === "30" ? daysAgo(29) : range === "custom" ? from : "";
    const t = range === "custom" ? to : range === "all" ? "" : today();
    if (f) p.set("from", f);
    if (t) p.set("to", t);
    p.set("status", statuses.join(","));
    if (segment) (p.set("field", segment.field), p.set("value", segment.value));
    if (hiddenSeg) (p.set("hidden", hiddenSeg.name), p.set("hvalue", hiddenSeg.value));
    setQuery(p.toString());
    setLoading(true);
    // Nur das Ergebnis der letzten Filteränderung anzeigen.
    let current = true;
    if (compareBy) {
      const cq = new URLSearchParams(p);
      cq.set("by", compareBy);
      void api.compare(formId, cq.toString()).then((r) => current && setCompared(r), () => current && setCompared(null));
    } else setCompared(null);
    void api.summary(formId, p.toString()).then(
      (d) => {
        if (!current) return;
        setData(d);
        setLoading(false);
        // Auswahlwerte nur ohne aktiven Herkunftsfilter neu übernehmen, sonst schrumpft die Liste auf einen Wert.
        if (!hiddenSeg) setHiddenValues(d.hidden.filter((h) => h.values.length > 0));
      },
      () => current && setLoading(false),
    );
    return () => {
      current = false;
    };
  }, [formId, range, from, to, statuses.join(","), segment?.field, segment?.value, hiddenSeg?.name, hiddenSeg?.value, compareBy]);

  const segOptions = (fieldId: string) => {
    const f = segmentFields.find((x) => x.id === fieldId);
    if (!f) return [];
    return "choices" in f ? f.choices.map((c) => ({ id: c.id, label: c.label })) : [
      { id: "yes", label: uiText("Ja") },
      { id: "no", label: uiText("Nein") },
    ];
  };
  const segLabel = segment ? `${segmentFields.find((f) => f.id === segment.field)?.label ?? ""}: ${segOptions(segment.field).find((o) => o.id === segment.value)?.label ?? ""}` : "";

  return (
    <div className="space-y-6" aria-busy={loading}>
      {/* Filter */}
      <div className="flex flex-wrap items-end gap-3 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)] print:hidden">
        <div role="group" aria-label={uiText("Zeitraum")} className="flex rounded-lg bg-desk p-0.5">
          {(
            [
              ["all", uiText("Gesamt")],
              ["7", uiText("7 Tage")],
              ["30", uiText("30 Tage")],
              ["custom", uiText("Zeitraum")],
            ] as Array<[Range, string]>
          ).map(([v, l]) => (
            <button key={v} className={`btn h-8 ${range === v ? "bg-paper shadow-sm" : "text-mute"}`} aria-pressed={range === v} onClick={() => setRange(v)}>
              {l}
            </button>
          ))}
        </div>
        {range === "custom" && (
          <>
            <DateInput label={uiText("Von")} className="input h-8" value={from} max={to || undefined} emptyText={uiText("Beliebig")} clearLabel={uiText("Startdatum entfernen")} onChange={setFrom} />
            <DateInput label={uiText("Bis")} className="input h-8" value={to} min={from || undefined} emptyText={uiText("Beliebig")} clearLabel={uiText("Enddatum entfernen")} onChange={setTo} />
          </>
        )}
        {hasStatus && (
          <fieldset className="flex items-center gap-3 text-sm">
            <legend className="sr-only">{uiText("Status")}</legend>
            {(
              [
                ["confirmed", uiText("bestätigt")],
                ["waitlist", uiText("Warteliste")],
                ["cancelled", uiText("storniert")],
              ] as const
            ).map(([v, l]) => (
              <label key={v} className="flex items-center gap-1.5">
                <input type="checkbox" className="accent-[var(--color-fobu)]" checked={statuses.includes(v)} onChange={(e) => setStatuses((s) => (e.target.checked ? [...s, v] : s.filter((x) => x !== v)))} />
                {l}
              </label>
            ))}
          </fieldset>
        )}
        {segmentFields.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="label">{uiText("Nur Antworten mit …")}</span>
              <select
                className="input h-8 w-56"
                value={segment?.field ?? ""}
                onChange={(e) => {
                  const fid = e.target.value;
                  setSegment(fid ? { field: fid, value: segOptions(fid)[0]?.id ?? "" } : null);
                }}
              >
                <option value="">{uiText("alle Antworten")}</option>
                {segmentFields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label.replace(/\{\{[^}]*\}\}/g, "…")}
                  </option>
                ))}
              </select>
            </label>
            {segment && (
              <>
                <select className="input h-8 w-48" aria-label={uiText("Antwort")} value={segment.value} onChange={(e) => setSegment({ ...segment, value: e.target.value })}>
                  {segOptions(segment.field).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <button className="icon-btn" aria-label={uiText("Segment entfernen")} onClick={() => setSegment(null)}>
                  <X size={15} />
                </button>
              </>
            )}
          </div>
        )}
        {hiddenValues.length > 0 && (
          <label className="block">
            <span className="label">{uiText("Herkunft (URL-Parameter)")}</span>
            <select
              className="input h-8 w-52"
              value={hiddenSeg ? `${hiddenSeg.name}=${hiddenSeg.value}` : ""}
              onChange={(e) => {
                const [name, ...rest] = e.target.value.split("=");
                setHiddenSeg(e.target.value ? { name: name!, value: rest.join("=") } : null);
              }}
            >
              <option value="">{uiText("alle")}</option>
              {hiddenValues.map((h) => (
                <optgroup key={h.name} label={h.name}>
                  {h.values.map((v) => (
                    <option key={v.value} value={`${h.name}=${v.value}`}>
                      {v.value} ({v.count})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          <span className="label">{uiText("Vergleichen nach")}</span>
          <select className="input h-8 w-56" value={compareBy} onChange={(e) => setCompareBy(e.target.value)}>
            <option value="">{uiText("kein Vergleich")}</option>
            {segmentFields.length > 0 && (
              <optgroup label={uiText("Fragen")}>
                {segmentFields.map((f) => (
                  <option key={f.id} value={`field:${f.id}`}>
                    {f.label.replace(/\{\{[^}]*\}\}/g, "…")}
                  </option>
                ))}
              </optgroup>
            )}
            {hiddenValues.length > 0 && (
              <optgroup label={uiText("Herkunft (URL-Parameter)")}>
                {hiddenValues.map((h) => (
                  <option key={h.name} value={`hidden:${h.name}`}>
                    {h.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <button className="btn-outline ml-auto h-8" onClick={() => window.print()} title={uiText("Drucken oder im Druckdialog „Als PDF speichern“")}>
          <Printer size={15} /> {uiText("Bericht drucken / PDF")}
        </button>
      </div>

      {data && (
        <>
          <section className="rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]" aria-labelledby="verlauf">
            <div className="mb-3 flex items-baseline justify-between">
              <h2 id="verlauf" className="font-semibold">
                {uiText("Verlauf")}
              </h2>
              <span className="text-sm text-mute" role="status">
                {data.total} {data.total === 1 ? uiText("Antwort") : uiText("Antworten")}
                {segment ? ` · ${segLabel}` : ""}
                {hiddenSeg ? ` · ${hiddenSeg.name}: ${hiddenSeg.value}` : ""}
              </span>
            </div>
            <Timeline perDay={data.perDay} />
          </section>
          {compareBy && compared ? (
            <CompareView groups={compared.groups} truncated={compared.truncated} />
          ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {data.fields
              .filter((f) => f.kind !== "files" || f.answered > 0)
              .map((f) => (
                <FieldCard key={f.fieldId} s={f} formId={formId} {...(aiEnabled && canReadTexts ? { ai: { formId, query } } : {})} />
              ))}
          </div>
          )}
        </>
      )}
    </div>
  );
}
