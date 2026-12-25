import { uiText } from "../lib/editorLanguage";
import { Plus, X } from "lucide-react";
import type { Comparison, ComparisonOperator, Condition, Field, FormDefinition, Operand } from "@fobu/schema";
import { isField } from "@fobu/schema";

const OPS: Record<ComparisonOperator, string> = {
  get equals() { return uiText("ist"); },
  get not_equals() { return uiText("ist nicht"); },
  get contains() { return uiText("enthält"); },
  get not_contains() { return uiText("enthält nicht"); },
  get starts_with() { return uiText("beginnt mit"); },
  get ends_with() { return uiText("endet mit"); },
  get is_empty() { return uiText("ist leer"); },
  get is_not_empty() { return uiText("ist ausgefüllt"); },
  get gt() { return uiText("größer als"); },
  get gte() { return uiText("mindestens"); },
  get lt() { return uiText("kleiner als"); },
  get lte() { return uiText("höchstens"); },
  get includes_any() { return uiText("enthält eine von"); },
  get includes_all() { return uiText("enthält alle"); },
  get includes_none() { return uiText("enthält keine von"); },
};

const NUMERIC = new Set(["number", "rating", "nps", "scale", "slider", "amount"]);

function operatorsFor(field: Field | undefined): ComparisonOperator[] {
  if (!field) return ["equals", "not_equals", "contains", "is_empty", "is_not_empty", "gt", "lt"];
  if (NUMERIC.has(field.type)) return ["equals", "not_equals", "gt", "gte", "lt", "lte", "is_empty", "is_not_empty"];
  if (field.type === "multiple_choice") return ["equals", "not_equals", "includes_any", "includes_all", "includes_none", "is_empty", "is_not_empty"];
  if (field.type === "single_choice" || field.type === "dropdown" || field.type === "yes_no" || field.type === "lookup") return ["equals", "not_equals", "is_empty", "is_not_empty"];
  if (field.type === "date" || field.type === "time" || field.type === "datetime") return ["equals", "gt", "lt", "is_empty", "is_not_empty"];
  if (field.type === "address" || field.type === "sepa" || field.type === "order" || field.type === "date_range" || field.type === "poll" || field.type === "matrix" || field.type === "group" || field.type === "file_upload" || field.type === "signature") return ["is_empty", "is_not_empty"];
  return ["equals", "not_equals", "contains", "not_contains", "starts_with", "ends_with", "is_empty", "is_not_empty"];
}

export interface SourceOptions {
  /** Felder, auf die an dieser Stelle verwiesen werden darf (nur frühere). */
  fields: Field[];
  def: FormDefinition;
}

/** Felder vor einer Position (Seite/Block) – Bedingungen dürfen nur nach „hinten“ schauen. */
export function fieldsBefore(def: FormDefinition, pageIndex: number, blockIndex: number): Field[] {
  const out: Field[] = [];
  def.pages.forEach((p, pi) =>
    p.blocks.forEach((b, bi) => {
      if (isField(b) && (pi < pageIndex || (pi === pageIndex && bi < blockIndex))) out.push(b);
    }),
  );
  return out;
}

const plainLabel = (f: Field) => f.label.replace(/\{\{[^}]*\}\}/g, "…").replace(/[*_[\]]/g, "") || f.key;

function ValueInput({ field, operator, value, onChange }: { field: Field | undefined; operator: ComparisonOperator; value: Operand | undefined; onChange: (v: Operand) => void }) {
  const raw = value?.kind === "value" ? value.value : null;
  const multi = operator.startsWith("includes_");
  if (field && "choices" in field) {
    if (multi) {
      const list = Array.isArray(raw) ? raw : [];
      return (
        <div className="flex flex-wrap gap-1.5">
          {field.choices.map((c) => (
            <label key={c.id} className="flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-xs">
              <input
                type="checkbox"
                checked={list.includes(c.id)}
                onChange={(e) => onChange({ kind: "value", value: e.target.checked ? [...list, c.id] : list.filter((x) => x !== c.id) })}
              />
              {c.label}
            </label>
          ))}
        </div>
      );
    }
    return (
      <select className="input" aria-label={uiText("Wert")} value={typeof raw === "string" ? raw : ""} onChange={(e) => onChange({ kind: "value", value: e.target.value })}>
        <option value="">{uiText("Option wählen …")}</option>
        {field.choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
    );
  }
  if (field?.type === "yes_no" || field?.type === "consent") {
    return (
      <select className="input" aria-label={uiText("Wert")} value={raw === true ? "true" : raw === false ? "false" : ""} onChange={(e) => onChange({ kind: "value", value: e.target.value === "true" })}>
        <option value="">{uiText("wählen …")}</option>
        <option value="true">{uiText("Ja")}</option>
        <option value="false">{uiText("Nein")}</option>
      </select>
    );
  }
  const numeric = field && NUMERIC.has(field.type);
  return (
    <input
      className="input"
      aria-label={uiText("Wert")}
      type={numeric ? "number" : field?.type === "date" ? "date" : "text"}
      value={raw === null || raw === undefined ? "" : String(raw)}
      onChange={(e) => onChange({ kind: "value", value: numeric ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value })}
    />
  );
}

function ComparisonRow({ c, sources, onChange, onRemove }: { c: Comparison; sources: SourceOptions; onChange: (c: Comparison) => void; onRemove: () => void }) {
  const leftValue = c.left.kind === "field" ? `field:${c.left.fieldId}` : c.left.kind === "hidden" ? `hidden:${c.left.name}` : c.left.kind === "variable" ? `var:${c.left.name}` : "";
  const left = c.left;
  const field = left.kind === "field" ? sources.fields.find((f) => f.id === left.fieldId) : undefined;
  const ops = operatorsFor(field);
  const unary = c.operator === "is_empty" || c.operator === "is_not_empty";
  return (
    <div className="space-y-1.5 rounded-md border border-line bg-desk/40 p-2">
      <div className="flex gap-1.5">
        <select
          className="input"
          aria-label={uiText("Bezug")}
          value={leftValue}
          onChange={(e) => {
            const [kind, ref] = e.target.value.split(/:(.*)/s) as [string, string];
            const left: Operand = kind === "field" ? { kind: "field", fieldId: ref } : kind === "hidden" ? { kind: "hidden", name: ref } : { kind: "variable", name: ref };
            onChange({ ...c, left, operator: "equals", right: { kind: "value", value: "" } });
          }}
        >
          <option value="" disabled>
            {uiText("Bezug wählen …")}
          </option>
          <optgroup label={uiText("Fragen")}>
            {sources.fields.map((f) => (
              <option key={f.id} value={`field:${f.id}`}>
                {plainLabel(f)}
              </option>
            ))}
          </optgroup>
          {sources.def.hiddenFields.length > 0 && (
            <optgroup label={uiText("URL-Parameter")}>
              {sources.def.hiddenFields.map((h) => (
                <option key={h.name} value={`hidden:${h.name}`}>
                  {h.name}
                </option>
              ))}
            </optgroup>
          )}
          {(sources.def.variables.length > 0 || sources.def.scoring.enabled) && (
            <optgroup label={uiText("Variablen")}>
              {[...sources.def.variables.map((v) => v.name), ...(sources.def.scoring.enabled ? [sources.def.scoring.variable] : [])]
                .filter((n, i, a) => a.indexOf(n) === i)
                .map((n) => (
                  <option key={n} value={`var:${n}`}>
                    {n}
                  </option>
                ))}
            </optgroup>
          )}
        </select>
        <button type="button" className="icon-btn shrink-0" aria-label={uiText("Bedingung entfernen")} onClick={onRemove}>
          <X size={14} />
        </button>
      </div>
      <select
        className="input"
        aria-label={uiText("Vergleich")}
        value={c.operator}
        onChange={(e) => {
          const operator = e.target.value as ComparisonOperator;
          const isUnary = operator === "is_empty" || operator === "is_not_empty";
          const { right: _r, ...rest } = c;
          onChange(isUnary ? { ...rest, operator } : { ...c, operator, right: operator.startsWith("includes_") ? { kind: "value", value: [] } : (c.right ?? { kind: "value", value: "" }) });
        }}
      >
        {ops.map((o) => (
          <option key={o} value={o}>
            {OPS[o]}
          </option>
        ))}
      </select>
      {!unary && <ValueInput field={field} operator={c.operator} value={c.right} onChange={(right) => onChange({ ...c, right })} />}
    </div>
  );
}

/** Bearbeitet eine Bedingung als flache Gruppe (UND/ODER) – deckt die allermeisten Fälle ab. */
export function ConditionEditor({ value, onChange, sources, emptyLabel }: { value: Condition | undefined; onChange: (c: Condition | undefined) => void; sources: SourceOptions; emptyLabel: string }) {
  const group = value === undefined ? null : value.type === "group" ? value : { type: "group" as const, combinator: "and" as const, conditions: [value] };
  const rows = (group?.conditions ?? []).filter((c): c is Comparison => c.type === "comparison");

  const update = (conditions: Comparison[], combinator = group?.combinator ?? "and") => {
    if (conditions.length === 0) onChange(undefined);
    else if (conditions.length === 1) onChange(conditions[0]);
    else onChange({ type: "group", combinator, conditions });
  };

  const first = sources.fields[sources.fields.length - 1];
  const add = () => {
    const left: Operand = first ? { kind: "field", fieldId: first.id } : sources.def.hiddenFields[0] ? { kind: "hidden", name: sources.def.hiddenFields[0].name } : { kind: "value", value: "" };
    update([...rows, { type: "comparison", left, operator: "is_not_empty" }]);
  };

  return (
    <div className="space-y-2">
      {rows.length === 0 && <p className="text-sm text-mute">{emptyLabel}</p>}
      {rows.map((c, i) => (
        <div key={i}>
          {i > 0 && (
            <select
              className="mb-1.5 h-7 rounded border border-line bg-paper px-1.5 text-xs font-semibold"
              aria-label={uiText("Verknüpfung")}
              value={group!.combinator}
              onChange={(e) => update(rows, e.target.value as "and" | "or")}
            >
              <option value="and">{uiText("UND")}</option>
              <option value="or">{uiText("ODER")}</option>
            </select>
          )}
          <ComparisonRow c={c} sources={sources} onChange={(n) => update(rows.map((r, j) => (j === i ? n : r)))} onRemove={() => update(rows.filter((_, j) => j !== i))} />
        </div>
      ))}
      <button type="button" className="btn-ghost h-8 px-2 text-fobu" onClick={add} disabled={sources.fields.length === 0 && sources.def.hiddenFields.length === 0}>
        <Plus size={14} /> {uiText("Bedingung")}
      </button>
      {sources.fields.length === 0 && sources.def.hiddenFields.length === 0 && <p className="text-xs text-mute">{uiText("Bedingungen beziehen sich auf frühere Fragen – hier gibt es noch keine.")}</p>}
    </div>
  );
}
