import { uiText } from "../lib/editorLanguage";
import { useState } from "react";
import { ArrowDown, ArrowUp, Eye, Plus, Trash2 } from "lucide-react";
import { type FieldOf, GROUP_SUBFIELD_TYPES, type GroupSubField } from "@fobu/schema";
import { CATALOG } from "../lib/catalog";
import { slugifyKey, uniqueKey } from "../lib/ids";
import { ChoiceList } from "./BlockCard";
import { ConditionEditor, fieldsBefore } from "./ConditionEditor";
import { locate, useEditor } from "../lib/store";

const SUB_TYPES = CATALOG.filter((c) => (GROUP_SUBFIELD_TYPES as readonly string[]).includes(c.type));

/**
 * Unterfragen einer wiederholbaren Gruppe direkt auf der Arbeitsfläche bearbeiten:
 * Text, Feldtyp, Pflicht, Optionen, Reihenfolge. Keys folgen dem Text (eindeutig innerhalb der Gruppe).
 */
export function GroupEditor({ field, onChange }: { field: FieldOf<"group">; onChange: (fields: GroupSubField[]) => void }) {
  const subs = field.fields;
  const def = useEditor((st) => st.def);
  const [logicOpen, setLogicOpen] = useState<Set<string>>(new Set());
  const loc = def ? locate(def, field.id) : null;
  // Bedingung je Eintrag: frühere Fragen des Formulars und frühere Unterfragen desselben Eintrags.
  const before = def && loc ? fieldsBefore(def, loc.pageIndex, loc.blockIndex) : [];
  const toggleLogic = (id: string) => setLogicOpen((o) => new Set(o.has(id) ? [...o].filter((x) => x !== id) : [...o, id]));
  const keysExcept = (i: number) => new Set(subs.filter((_, j) => j !== i).map((s) => s.key));
  const update = (i: number, patch: Partial<GroupSubField>) => onChange(subs.map((s, j) => (j === i ? ({ ...s, ...patch } as GroupSubField) : s)));
  const setLabel = (i: number, label: string) => {
    const s = subs[i]!;
    const auto = s.key === "feld" || s.key === slugifyKey(s.label) || /^feld_\d+$/.test(s.key);
    update(i, { label, ...(auto ? { key: uniqueKey(slugifyKey(label), keysExcept(i)) } : {}) });
  };
  const changeType = (i: number, type: string) => {
    const entry = SUB_TYPES.find((c) => c.type === type)!;
    const fresh = entry.create() as GroupSubField;
    const s = subs[i]!;
    // Text, Key, Pflicht und – wo möglich – Optionen übernehmen.
    const keep = { id: s.id, key: s.key, label: s.label, required: s.required, ...(s.description ? { description: s.description } : {}) };
    const choices = "choices" in s && "choices" in fresh ? { choices: s.choices } : {};
    onChange(subs.map((x, j) => (j === i ? ({ ...fresh, ...keep, ...choices } as GroupSubField) : x)));
  };
  const add = (type: string) => {
    const fresh = SUB_TYPES.find((c) => c.type === type)!.create() as GroupSubField;
    onChange([...subs, { ...fresh, key: uniqueKey("feld", new Set(subs.map((s) => s.key))) } as GroupSubField]);
  };
  const move = (i: number, dir: -1 | 1) => {
    const next = [...subs];
    const [x] = next.splice(i, 1);
    next.splice(i + dir, 0, x!);
    onChange(next);
  };

  return (
    <div className="mt-2 rounded-lg border border-dashed border-line-strong p-3">
      <p className="mb-2 text-xs font-semibold text-mute">
        {uiText("Je „{0}“ gefragt ·", field.itemLabel)} {field.minItems > 1 ? (uiText("mind. {0},", field.minItems) + " ") : ""}{uiText("höchstens")} {field.maxItems}
      </p>
      {subs.length === 0 && <p className="mb-2 text-sm text-mute">{uiText("Noch keine Unterfragen – füge unten die erste hinzu.")}</p>}
      <ol className="space-y-2">
        {subs.map((s, i) => (
          <li key={s.id} className="rounded-md bg-desk/50 p-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="ghost-input min-w-40 flex-1 font-semibold"
                aria-label={uiText("Unterfrage {0}", i + 1)}
                placeholder={uiText("Unterfrage {0}", i + 1)}
                value={s.label}
                onChange={(e) => setLabel(i, e.target.value)}
              />
              <select className="input h-8 w-auto text-sm" aria-label={uiText("Feldtyp von Unterfrage {0}", i + 1)} value={s.type} onChange={(e) => changeType(i, e.target.value)}>
                {SUB_TYPES.map((c) => (
                  <option key={c.type} value={c.type}>
                    {c.label}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={s.required} onChange={(e) => update(i, { required: e.target.checked })} /> {uiText("Pflicht")}
              </label>
              <button
                type="button"
                className={`inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs ${s.visibleIf ? "bg-fobu-tint text-fobu-deep" : "text-mute hover:bg-black/5"}`}
                aria-expanded={logicOpen.has(s.id) || !!s.visibleIf}
                onClick={() => toggleLogic(s.id)}
              >
                <Eye size={13} aria-hidden="true" /> {s.visibleIf ? uiText("bedingt") : uiText("Bedingung")}
              </button>
              <span className="flex">
                <button type="button" className="icon-btn size-7" aria-label={uiText("Unterfrage {0} nach oben", i + 1)} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp size={14} />
                </button>
                <button type="button" className="icon-btn size-7" aria-label={uiText("Unterfrage {0} nach unten", i + 1)} disabled={i === subs.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown size={14} />
                </button>
                <button type="button" className="icon-btn size-7 hover:text-danger" aria-label={uiText("Unterfrage {0} entfernen", i + 1)} onClick={() => onChange(subs.filter((_, j) => j !== i))}>
                  <Trash2 size={14} />
                </button>
              </span>
            </div>
            {"choices" in s && (
              <ChoiceList field={s} list={s.choices} placeholder={uiText("Option")} onChange={(choices) => update(i, { choices } as Partial<GroupSubField>)} />
            )}
            {def && (logicOpen.has(s.id) || s.visibleIf) && (
              <div className="mt-2 rounded-md border border-line bg-paper p-2">
                <p className="mb-1 text-xs text-mute">{uiText("Nur in diesem „{0}“ zeigen, wenn …", field.itemLabel)}</p>
                <ConditionEditor
                  value={s.visibleIf}
                  sources={{ def, fields: [...before, ...subs.slice(0, i)] }}
                  emptyLabel={uiText("Immer zeigen.")}
                  onChange={(c) => onChange(subs.map((x, j) => (j === i ? ({ ...x, ...(c ? { visibleIf: c } : {}), ...(c ? {} : { visibleIf: undefined }) } as GroupSubField) : x)))}
                />
              </div>
            )}
          </li>
        ))}
      </ol>
      <label className="mt-2 flex items-center gap-2 text-sm text-mute">
        <Plus size={14} aria-hidden="true" />
        <span className="sr-only">{uiText("Unterfrage hinzufügen")}</span>
        <select
          className="input h-8 w-auto text-sm"
          aria-label={uiText("Unterfrage hinzufügen")}
          value=""
          onChange={(e) => {
            if (e.target.value) add(e.target.value);
          }}
        >
          <option value="">{uiText("Unterfrage hinzufügen …")}</option>
          {SUB_TYPES.map((c) => (
            <option key={c.type} value={c.type}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
