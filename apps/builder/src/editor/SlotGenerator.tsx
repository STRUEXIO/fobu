import { uiText } from "../lib/editorLanguage";
import { useEditor } from "../lib/store";
import { useState } from "react";
import { CalendarPlus } from "lucide-react";
import type { Field } from "@fobu/schema";
import { generateSlots, MAX_SLOTS, type SlotPlan } from "@fobu/engine";
import { dayIn } from "../lib/catalog";
import { shortId } from "../lib/ids";
import { useBlockPatch } from "./controls";

const WEEKDAYS = (): Array<[number, string]> => [
  [1, uiText("Mo")],
  [2, uiText("Di")],
  [3, uiText("Mi")],
  [4, uiText("Do")],
  [5, uiText("Fr")],
  [6, uiText("Sa")],
  [7, uiText("So")],
];

/** Zeitfenster in einem Rutsch anlegen: Zeitraum, Wochentage, Uhrzeiten, Dauer, Plätze. */
export function SlotGenerator({ field }: { field: Extract<Field, { type: "single_choice" }> }) {
  const lang = useEditor(s => s.def?.settings.language);
  const locale = lang === "en" ? "en-GB" : lang;
  const patch = useBlockPatch(field.id);
  const [plan, setPlan] = useState<SlotPlan>({ from: dayIn(1), to: dayIn(14), weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "12:00", duration: 30, gap: 0, capacity: 1 });
  const set = <K extends keyof SlotPlan>(k: K, v: SlotPlan[K]) => setPlan((p) => ({ ...p, [k]: v }));
  const preview = generateSlots(plan, () => "x", locale);
  const apply = (mode: "replace" | "add") =>
    patch((b) => {
      const choices = generateSlots(plan, () => shortId(8), locale);
      const f = b as unknown as { choices: typeof choices };
      if (mode === "replace") f.choices = choices;
      else {
        const known = new Set(f.choices.map((c) => c.startsAt));
        f.choices.push(...choices.filter((c) => !known.has(c.startsAt)));
        f.choices.sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));
      }
    }, `slots:${field.id}`);

  return (
    <div className="space-y-2 rounded-lg border border-line bg-fobu-tint/40 p-3">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <CalendarPlus size={16} aria-hidden="true" /> {uiText("Zeitfenster erzeugen")}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="label">{uiText("Von")}</span>
          <input className="input" type="date" value={plan.from} onChange={(e) => set("from", e.target.value)} />
        </label>
        <label className="block">
          <span className="label">{uiText("Bis")}</span>
          <input className="input" type="date" value={plan.to} min={plan.from} onChange={(e) => set("to", e.target.value)} />
        </label>
      </div>
      <div role="group" aria-label={uiText("Wochentage")} className="flex flex-wrap gap-1">
        {WEEKDAYS().map(([n, l]) => {
          const on = plan.weekdays.includes(n);
          return (
            <button
              key={n}
              type="button"
              aria-pressed={on}
              className={`h-8 w-9 rounded-md border text-xs font-semibold ${on ? "border-fobu bg-fobu text-white" : "border-line text-mute hover:border-fobu"}`}
              onClick={() => set("weekdays", on ? plan.weekdays.filter((x) => x !== n) : [...plan.weekdays, n])}
            >
              {l}
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          <span className="label">{uiText("Täglich ab")}</span>
          <input className="input" type="time" value={plan.start} onChange={(e) => set("start", e.target.value)} />
        </label>
        <label className="block">
          <span className="label">{uiText("bis")}</span>
          <input className="input" type="time" value={plan.end} onChange={(e) => set("end", e.target.value)} />
        </label>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <label className="block">
          <span className="label">{uiText("Dauer (Min.)")}</span>
          <input className="input" type="number" min={5} step={5} value={plan.duration} onChange={(e) => set("duration", Math.max(5, Number(e.target.value) || 30))} />
        </label>
        <label className="block">
          <span className="label">{uiText("Pause (Min.)")}</span>
          <input className="input" type="number" min={0} step={5} value={plan.gap ?? 0} onChange={(e) => set("gap", Math.max(0, Number(e.target.value) || 0))} />
        </label>
        <label className="block">
          <span className="label">{uiText("Plätze")}</span>
          <input className="input" type="number" min={1} placeholder="∞" value={plan.capacity ?? ""} onChange={(e) => set("capacity", e.target.value === "" ? undefined : Math.max(1, Math.round(Number(e.target.value))))} />
        </label>
      </div>
      <label className="block">
        <span className="label">{uiText("Ort (optional)")}</span>
        <input className="input" value={plan.location ?? ""} placeholder={uiText("z. B. Büro, Raum 2 oder Videocall")} onChange={(e) => set("location", e.target.value || undefined)} />
      </label>
      <p className="text-xs text-mute" aria-live="polite">
        {preview.length ? uiText("Ergibt {0}{1} Zeitfenster.", preview.length, preview.length >= MAX_SLOTS ? (" " + uiText("(Höchstzahl)")) : "") : uiText("Mit diesen Angaben entsteht kein Zeitfenster.")}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary h-8 px-3 text-sm" disabled={!preview.length} onClick={() => apply("replace")}>
          {uiText("Zeitfenster ersetzen")}
        </button>
        <button type="button" className="btn-outline h-8 px-3 text-sm" disabled={!preview.length} onClick={() => apply("add")}>
          {uiText("Hinzufügen")}
        </button>
      </div>
      <p className="text-xs text-mute">{uiText("Plätze = Personen je Zeitfenster. Ausgebuchte Zeiten sind im Formular gesperrt, vergangene ausgeblendet. Die Bestätigung enthält einen Kalendereintrag (.ics).")}</p>
    </div>
  );
}
