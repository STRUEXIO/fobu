import { uiText } from "../lib/editorLanguage";
import { DateInput } from "../components/DateInput";
import { CalendarPlus, X } from "lucide-react";
import type { FieldOf, PollOption } from "@fobu/schema";
import { formatPollOption } from "@fobu/engine";
import { shortId } from "../lib/ids";
import { dayIn } from "../lib/catalog";

type Poll = FieldOf<"poll">;

/** Nächster sinnvoller Termin: gleicher Zeitraum einen Tag nach dem letzten. */
function nextOption(list: PollOption[]): PollOption {
  const last = list.at(-1);
  const base = last?.date ? new Date(`${last.date}T12:00:00`) : new Date();
  return { id: shortId(8), date: dayIn(last?.date ? 1 : 7, base), ...(last?.start ? { start: last.start } : {}), ...(last?.end ? { end: last.end } : {}), label: "" };
}

/** Termine der Umfrage direkt im Block bearbeiten: Tag, von–bis, optionale Beschriftung. */
export function PollOptionsEditor({ field, onChange }: { field: Poll; onChange: (options: PollOption[]) => void }) {
  const list = field.options;
  const patch = (i: number, p: Partial<PollOption>) =>
    onChange(
      list.map((o, j) => {
        if (j !== i) return o;
        const next = { ...o, ...p };
        for (const k of ["date", "start", "end"] as const) if (!next[k]) delete next[k];
        return next;
      }),
    );
  return (
    <div className="mt-2">
      <ul className="space-y-1.5" aria-label={uiText("Termine")}>
        {list.map((o, i) => {
          const name = formatPollOption(o);
          return (
            <li key={o.id} className="flex flex-wrap items-center gap-1.5 rounded-md border border-line bg-paper px-2 py-1.5">
              <DateInput className="input h-8 w-[9.5rem] px-2" aria-label={uiText("Termin {0}: Tag", i + 1)} emptyText={uiText("Tag")} clearLabel={uiText("Termin {0}: Tag entfernen", i + 1)} value={o.date ?? ""} onChange={(v) => patch(i, { date: v || undefined })} />
              <DateInput type="time" className="input h-8 w-[6.5rem] px-2" aria-label={uiText("Termin {0}: Beginn", i + 1)} emptyText={uiText("Beginn")} clearLabel={uiText("Termin {0}: Beginn entfernen", i + 1)} value={o.start ?? ""} onChange={(v) => patch(i, { start: v || undefined })} />
              <span className="text-mute" aria-hidden="true">
                –
              </span>
              <DateInput type="time" className="input h-8 w-[6.5rem] px-2" aria-label={uiText("Termin {0}: Ende", i + 1)} emptyText={uiText("Ende")} clearLabel={uiText("Termin {0}: Ende entfernen", i + 1)} value={o.end ?? ""} onChange={(v) => patch(i, { end: v || undefined })} />
              <input className="input h-8 min-w-28 flex-1 px-2" aria-label={uiText("Termin {0}: Beschriftung (optional)", i + 1)} placeholder={uiText("Beschriftung (optional)")} value={o.label} onChange={(e) => patch(i, { label: e.target.value })} />
              {list.length > 1 && (
                <button type="button" className="icon-btn size-7 text-mute/60 hover:bg-danger-tint hover:text-danger" aria-label={uiText("{0} entfernen", name)} title={uiText("Entfernen")} onClick={() => onChange(list.filter((_, j) => j !== i))}>
                  <X size={14} />
                </button>
              )}
              {o.start && o.end && o.end <= o.start && <p className="w-full text-xs text-danger">{uiText("Das Ende liegt vor dem Beginn.")}</p>}
            </li>
          );
        })}
      </ul>
      <button type="button" className="mt-1 flex h-8 items-center gap-2 text-sm text-mute hover:text-fobu" onClick={() => onChange([...list, nextOption(list)])}>
        <CalendarPlus size={14} /> {uiText("Termin hinzufügen")}
      </button>
    </div>
  );
}
