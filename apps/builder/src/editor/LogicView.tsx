import { uiText } from "../lib/editorLanguage";
import { useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, EyeOff, Flag, GitBranch, RotateCcw, Variable } from "lucide-react";
import { type Condition, type Field, isField, type Operand } from "@fobu/schema";
import { computeFlow, evaluateCondition } from "@fobu/engine";
import { useEditor } from "../lib/store";

/*
 * Logikansicht (Audit F02): alle Bedingungen und Seitenregeln an einem Ort – und mit
 * Testantworten nachvollziehbar: welcher Pfad, welche Regel greift, welches Feld bleibt unsichtbar.
 */

const OPS: Record<string, string> = {
  get equals() { return uiText("ist"); },
  get not_equals() { return uiText("ist nicht"); },
  get contains() { return uiText("enthält"); },
  get not_contains() { return uiText("enthält nicht"); },
  get starts_with() { return uiText("beginnt mit"); },
  get ends_with() { return uiText("endet mit"); },
  get is_empty() { return uiText("ist leer"); },
  get is_not_empty() { return uiText("ist ausgefüllt"); },
  get gt() { return uiText("ist größer als"); },
  get gte() { return uiText("ist mindestens"); },
  get lt() { return uiText("ist kleiner als"); },
  get lte() { return uiText("ist höchstens"); },
  get includes_any() { return uiText("enthält eine von"); },
  get includes_all() { return uiText("enthält alle"); },
  get includes_none() { return uiText("enthält keine von"); },
};
const plain = (s: string) => s.replace(/\{\{[^}]*\}\}/g, "…").replace(/\*\*|\*/g, "");

/** Bedingung als lesbarer Satz. */
export function describeCondition(c: Condition, fields: Map<string, Field>): string {
  if (c.type === "group") return c.conditions.map((x) => (x.type === "group" ? `(${describeCondition(x, fields)})` : describeCondition(x, fields))).join(c.combinator === "and" ? (" " + uiText("und") + " ") : (" " + uiText("oder") + " "));
  const operand = (o: Operand | undefined, ref?: Field): string => {
    if (!o) return "";
    if (o.kind === "field") return `„${plain(fields.get(o.fieldId)?.label ?? uiText("unbekannte Frage"))}“`;
    if (o.kind === "hidden") return uiText("URL-Parameter {0}", o.name);
    if (o.kind === "variable") return uiText("Variable {0}", o.name);
    const label = (v: unknown) => (ref && "choices" in ref ? (ref.choices.find((ch) => ch.id === v)?.label ?? String(v)) : v === true ? uiText("Ja") : v === false ? uiText("Nein") : String(v));
    return Array.isArray(o.value) ? o.value.map(label).join(", ") : `„${label(o.value)}“`;
  };
  const ref = c.left.kind === "field" ? fields.get(c.left.fieldId) : undefined;
  return `${operand(c.left)} ${OPS[c.operator] ?? c.operator}${c.right ? ` ${operand(c.right, ref)}` : ""}`;
}

function TestInput({ field, value, onChange }: { field: Field; value: unknown; onChange: (v: unknown) => void }) {
  const label = plain(field.label) || field.key;
  const cls = "input h-8 py-0";
  switch (field.type) {
    case "yes_no":
    case "consent":
      return (
        <select className={cls} aria-label={label} value={value === true ? "1" : value === false ? "0" : ""} onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value === "1")}>
          <option value="">–</option>
          <option value="1">{uiText("Ja")}</option>
          <option value="0">{uiText("Nein")}</option>
        </select>
      );
    case "single_choice":
    case "dropdown":
      return (
        <select className={cls} aria-label={label} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || undefined)}>
          <option value="">–</option>
          {field.choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      );
    case "multiple_choice": {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <fieldset aria-label={label} className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
          {field.choices.map((c) => (
            <label key={c.id} className="flex items-center gap-1">
              <input type="checkbox" checked={arr.includes(c.id)} onChange={(e) => onChange(e.target.checked ? [...arr, c.id] : arr.filter((x) => x !== c.id).length ? arr.filter((x) => x !== c.id) : undefined)} />
              {c.label}
            </label>
          ))}
        </fieldset>
      );
    }
    case "number":
    case "amount":
    case "rating":
    case "nps":
    case "scale":
    case "slider":
      return <input className={cls} type="number" aria-label={label} value={typeof value === "number" ? value : ""} onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))} />;
    case "file_upload":
    case "signature":
    case "group":
    case "matrix":
    case "poll":
    case "address":
    case "sepa":
    case "order":
    case "date_range":
    case "ranking":
      return <span className="text-xs text-mute">{uiText("im Test nicht belegbar")}</span>;
    default:
      return <input className={cls} aria-label={label} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value || undefined)} />;
  }
}

export function LogicView({ onJump }: { onJump: (blockId: string) => void }) {
  const def = useEditor((s) => s.def)!;
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const flow = useMemo(() => computeFlow(def, { answers }), [def, answers]);
  const fields = useMemo(() => new Map(def.pages.flatMap((p) => p.blocks.filter(isField)).map((f) => [f.id, f] as const)), [def]);
  const visited = new Map(flow.pages.map((p) => [p.pageId, p]));
  const ctx = { answers: flow.answers, hidden: flow.hidden, vars: flow.variables };
  const target = (to: { kind: "page"; pageId: string } | { kind: "ending"; endingId: string }) =>
    to.kind === "page" ? uiText("Seite {0}{1}", def.pages.findIndex((p) => p.id === to.pageId) + 1, def.pages.find((p) => p.id === to.pageId)?.title ? ` „${def.pages.find((p) => p.id === to.pageId)!.title}“` : "") : uiText("Endseite „{0}“", def.endings.find((e) => e.id === to.endingId)?.title ?? "?");
  const logicCount = def.pages.reduce((n, p) => n + p.rules.length + p.blocks.filter((b) => b.visibleIf).length, 0);

  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[20rem_1fr]">
      <section aria-labelledby="test-h" className="h-fit space-y-3 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)] lg:sticky lg:top-4">
        <div className="flex items-center justify-between">
          <h2 id="test-h" className="font-bold">
            {uiText("Testantworten")}
          </h2>
          <button className="btn-ghost h-8 px-2 text-sm" onClick={() => setAnswers({})} disabled={!Object.keys(answers).length}>
            <RotateCcw size={14} /> {uiText("Zurücksetzen")}
          </button>
        </div>
        <p className="text-xs text-mute">{uiText("Antworten ausprobieren – rechts siehst du sofort, welchen Weg das Formular nimmt. Nichts wird gespeichert.")}</p>
        <ul className="max-h-[60vh] space-y-2.5 overflow-y-auto pr-1">
          {[...fields.values()].map((f) => (
            <li key={f.id} className={flow.pages.some((p) => p.visibleFieldIds.includes(f.id)) ? "" : "opacity-50"}>
              <span className="mb-0.5 block truncate text-xs font-semibold">{plain(f.label) || f.key}</span>
              <TestInput field={f} value={answers[f.id]} onChange={(v) => setAnswers((a) => ({ ...a, [f.id]: v }))} />
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="path-h" className="space-y-3">
        <h2 id="path-h" className="flex items-center gap-2 font-bold">
          <GitBranch size={17} className="text-fobu" aria-hidden="true" /> {uiText("Ablauf mit diesen Antworten")}
        </h2>
        {logicCount === 0 && <p className="rounded-md bg-desk p-3 text-sm text-ink-soft">{uiText("Dieses Formular hat noch keine Logik. Bedingungen legst du bei einer Frage unter „Nur anzeigen, wenn …“ fest, Sprünge und Variablen bei einer Seite.")}</p>}
        {flow.issues.map((i, n) => (
          <p key={n} role="alert" className="rounded-md bg-danger-tint p-2.5 text-sm text-danger">
            {i.message}
          </p>
        ))}
        <ol className="space-y-3">
          {def.pages.map((p, pi) => {
            const state = visited.get(p.id);
            return (
              <li key={p.id} className={`rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)] ${state ? "" : "opacity-60"}`}>
                <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold">
                  {uiText("Seite")} {pi + 1}
                  {p.title ? `: ${p.title}` : ""}
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${state ? "bg-fobu-tint text-fobu-deep" : "bg-black/5 text-mute"}`}>{state ? uiText("wird gezeigt") : uiText("wird übersprungen")}</span>
                </h3>
                <ul className="mt-2 space-y-1 text-sm">
                  {p.blocks.filter(isField).map((f) => {
                    const shown = !!state?.visibleFieldIds.includes(f.id);
                    return (
                      <li key={f.id} className="flex items-start gap-2">
                        {shown ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-fobu" aria-label={uiText("sichtbar")} /> : <EyeOff size={15} className="mt-0.5 shrink-0 text-mute" aria-label={uiText("ausgeblendet")} />}
                        <span className="min-w-0">
                          <button className="text-left font-medium hover:text-fobu hover:underline" onClick={() => onJump(f.id)}>
                            {plain(f.label) || f.key}
                          </button>
                          {f.visibleIf && (
                            <span className={`block text-xs ${shown ? "text-mute" : "text-warn"}`}>
                              {uiText("Nur wenn")} {describeCondition(f.visibleIf, fields)}
                              {state && !shown ? (" " + uiText("– trifft gerade nicht zu")) : ""}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {p.rules.length > 0 && (
                  <ul className="mt-3 space-y-1.5 border-t border-line pt-2 text-sm" aria-label={uiText("Regeln nach Seite {0}", pi + 1)}>
                    {p.rules.map((r) => {
                      const hits = !!state && evaluateCondition(r.when, ctx);
                      return (
                        <li key={r.id} className={`flex items-start gap-2 ${hits ? "" : "text-mute"}`}>
                          <ArrowRight size={14} className={`mt-1 shrink-0 ${hits ? "text-fobu" : ""}`} aria-hidden="true" />
                          <span>
                            {r.when ? uiText("Wenn {0}", describeCondition(r.when, fields)) : uiText("Immer")}:{" "}
                            {r.actions.map((a, i) => (
                              <span key={i}>
                                {i > 0 ? ", " : ""}
                                {a.type === "jump" ? uiText("weiter zu {0}", target(a.to)) : `${a.variable} = ${a.expression}`}
                              </span>
                            ))}
                            {state && <span className={`ml-1 text-xs font-semibold ${hits ? "text-fobu-deep" : ""}`}>({hits ? uiText("greift") : uiText("greift nicht")})</span>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
        <p className="flex items-center gap-2 rounded-[var(--radius-card)] bg-paper p-4 text-sm shadow-[var(--shadow-paper)]">
          <Flag size={15} className="text-fobu" aria-hidden="true" /> {uiText("Endet auf:")} <strong>{flow.ending.title}</strong>
        </p>
        {Object.keys(flow.variables).length > 0 && (
          <div className="rounded-[var(--radius-card)] bg-paper p-4 text-sm shadow-[var(--shadow-paper)]">
            <p className="mb-1 flex items-center gap-2 font-semibold">
              <Variable size={15} className="text-fobu" aria-hidden="true" /> {uiText("Variablen")}
            </p>
            <ul className="grid grid-cols-2 gap-1 tabular-nums">
              {Object.entries(flow.variables).map(([k, v]) => (
                <li key={k}>
                  {k}: <strong>{String(v)}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}


