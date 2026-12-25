import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useRef, useState } from "react";
import { DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { GroupEditor } from "./GroupEditor";
import { DividerPreview } from "./DividerSettings";
import { lazyNamed, RichTextEditor } from "./lazy";
import { PollOptionsEditor } from "./PollEditor";
import { OrderItemsEditor } from "./OrderEditor";
import { AssetPicker } from "../components/AssetPicker";
import type { Asset } from "../lib/api";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDown, ArrowDownAZ, ArrowUp, ClipboardList, Copy, Eraser, Eye, GripVertical, Library, Plus, Trash2, X } from "lucide-react";
const ListImportDialog = lazyNamed(() => import("./ListImportDialog"), "ListImportDialog", null);
import { isDefaultLabel, isMultiline, parseList } from "../lib/listImport";
import { type Block, type Choice, type Field, isField } from "@fobu/schema";
import { catalogFor } from "../lib/catalog";
import { shortId } from "../lib/ids";
import { ops, useEditor } from "../lib/store";
import { InsertPlaceholderButton, PlaceholderPreview } from "./placeholders";

/** Fokus-Wunsch nach dem Einfügen: der neue Block holt sich den Fokus selbst. */
export const pendingFocus = { id: null as string | null };

const PLURAL: Record<string, string> = { get Option() { return uiText("Optionen"); }, get Zeile() { return uiText("Zeilen"); }, get Spalte() { return uiText("Spalten"); } };
const moveItem = <T,>(list: T[], from: number, to: number) => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

function ChoiceRow({
  c,
  i,
  count,
  marker,
  ranking,
  placeholder,
  inputRef,
  onLabel,
  onKey,
  onPaste,
  onMove,
  onRemove,
}: {
  c: Choice;
  i: number;
  count: number;
  marker: string;
  ranking: boolean;
  placeholder: string;
  inputRef: (el: HTMLInputElement | null) => void;
  onLabel: (v: string) => void;
  onKey: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: c.id });
  const name = c.label || `${placeholder} ${i + 1}`;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-testid="choice-row"
      className={`group/opt relative flex items-center gap-1.5 rounded-md ${isDragging ? "z-10 bg-paper shadow-md" : ""}`}
    >
      {count > 1 && (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={uiText("{0} verschieben (Leertaste, dann Pfeiltasten)", name)}
          title={uiText("Ziehen zum Sortieren")}
          className="-ml-1 grid h-8 w-5 shrink-0 cursor-grab touch-none place-items-center rounded text-mute/50 hover:text-ink focus-visible:text-ink active:cursor-grabbing"
        >
          <GripVertical size={14} />
        </button>
      )}
      <span className={`grid size-4 shrink-0 place-items-center border-2 border-line-strong ${marker}`} aria-hidden="true">
        {ranking ? "" : null}
      </span>
      <input
        ref={inputRef}
        className="ghost-input h-8 text-[15px]"
        aria-label={`${placeholder} ${i + 1}`}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        value={c.label}
        placeholder={`${placeholder} ${i + 1}`}
        onChange={(e) => onLabel(e.target.value)}
        onKeyDown={onKey}
        onPaste={onPaste}
      />
      {count > 1 && (
        <span className="flex shrink-0 items-center">
          <button type="button" className="icon-btn size-7 text-mute/50 opacity-0 group-hover/opt:opacity-100 focus-visible:opacity-100 disabled:hidden" aria-label={uiText("{0} nach oben", name)} disabled={i === 0} onClick={() => onMove(i - 1)}>
            <ArrowUp size={14} />
          </button>
          <button type="button" className="icon-btn size-7 text-mute/50 opacity-0 group-hover/opt:opacity-100 focus-visible:opacity-100 disabled:hidden" aria-label={uiText("{0} nach unten", name)} disabled={i === count - 1} onClick={() => onMove(i + 1)}>
            <ArrowDown size={14} />
          </button>
          <button type="button" className="icon-btn size-7 text-mute/60 hover:bg-danger-tint hover:text-danger" title={uiText("Entfernen")} aria-label={uiText("{0} entfernen", name)} onClick={onRemove}>
            <X size={14} />
          </button>
        </span>
      )}
    </li>
  );
}

/** Optionsliste im Block: tippen, Enter für neue Zeile, ziehen oder Alt+↑/↓ zum Sortieren. */
export function ChoiceList({ field, list, onChange, placeholder }: { field: Field; list: Choice[]; onChange: (next: Choice[]) => void; placeholder: string }) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const focusIndex = useRef<number | null>(null);
  const [status, setStatus] = useState("");
  const [importing, setImporting] = useState(false);
  const many = PLURAL[placeholder] ?? placeholder;
  const fresh = (label: string): Choice => ({ id: shortId(8), label });
  /** Mehrere Zeilen einfügen: aktuelles (leeres) Feld füllen, Rest dahinter als eigene Einträge. */
  const insertAt = (i: number, items: string[]) => {
    const next = [...list];
    const keep = !isDefaultLabel(next[i]!.label);
    const created = items.map(fresh);
    if (keep) next.splice(i + 1, 0, ...created);
    else next.splice(i, 1, { ...next[i]!, label: items[0]! }, ...created.slice(1));
    focusIndex.current = (keep ? i + 1 : i) + items.length - 1;
    setStatus(uiText("{0} {1} eingefügt.", items.length, many));
    onChange(next);
  };
  useEffect(() => {
    if (focusIndex.current !== null) {
      refs.current[focusIndex.current]?.focus();
      focusIndex.current = null;
    }
  });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const marker = field.type === "multiple_choice" ? "rounded-[4px]" : field.type === "ranking" ? "rounded-full text-[10px]" : "rounded-full";
  const label = (c: Choice, i: number) => c.label || `${placeholder} ${i + 1}`;
  const move = (from: number, to: number, keepFocus = false) => {
    if (to < 0 || to >= list.length || from === to) return;
    if (keepFocus) focusIndex.current = to;
    setStatus(uiText("{0} ist jetzt an Position {1} von {2}.", label(list[from]!, from), to + 1, list.length));
    onChange(moveItem(list, from, to));
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    move(
      list.findIndex((c) => c.id === e.active.id),
      list.findIndex((c) => c.id === e.over!.id),
    );
  };
  const sortable = list.filter((c) => c.label.trim()).length > 2;
  const sorted = list.every((c, i) => i === 0 || list[i - 1]!.label.localeCompare(c.label, "de", { numeric: true }) <= 0);
  return (
    <div className="mt-2">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
        accessibility={{
          screenReaderInstructions: { draggable: uiText("Leertaste zum Aufnehmen, Pfeiltasten zum Verschieben, Leertaste zum Ablegen, Escape zum Abbrechen.") },
          announcements: {
            onDragStart: () => uiText("Aufgenommen."),
            onDragOver: ({ over }) => (over ? uiText("Position {0} von {1}.", list.findIndex((c) => c.id === over.id) + 1, list.length) : ""),
            onDragEnd: ({ over }) => (over ? uiText("Abgelegt an Position {0}.", list.findIndex((c) => c.id === over.id) + 1) : uiText("Abgelegt.")),
            onDragCancel: () => uiText("Abgebrochen."),
          },
        }}
      >
        <SortableContext items={list.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          <ul className="space-y-1" aria-label={PLURAL[placeholder] ?? placeholder}>
            {list.map((c, i) => (
              <ChoiceRow
                key={c.id}
                c={c}
                i={i}
                count={list.length}
                marker={marker}
                ranking={field.type === "ranking"}
                placeholder={placeholder}
                inputRef={(el) => {
                  refs.current[i] = el;
                }}
                onLabel={(v) => onChange(list.map((x, j) => (j === i ? { ...x, label: v } : x)))}
                onPaste={(e) => {
                  const text = e.clipboardData.getData("text/plain");
                  if (!isMultiline(text)) return;
                  e.preventDefault();
                  insertAt(i, parseList(text));
                }}
                onMove={(to) => move(i, to)}
                onRemove={() => {
                  setStatus(uiText("{0} entfernt – mit Rückgängig (Strg/⌘+Z) zurückholen.", label(c, i)));
                  focusIndex.current = Math.min(i, list.length - 2);
                  onChange(list.filter((_, j) => j !== i));
                }}
                onKey={(e) => {
                  if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                    e.preventDefault();
                    e.stopPropagation(); // sonst verschiebt der Editor zusätzlich die ganze Frage
                    move(i, e.key === "ArrowUp" ? i - 1 : i + 1, true);
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    const next = [...list];
                    next.splice(i + 1, 0, { id: shortId(8), label: "" });
                    focusIndex.current = i + 1;
                    onChange(next);
                  } else if (e.key === "Backspace" && c.label === "" && list.length > 1) {
                    e.preventDefault();
                    focusIndex.current = Math.max(0, i - 1);
                    onChange(list.filter((_, j) => j !== i));
                  } else if (e.key === "ArrowDown") refs.current[i + 1]?.focus();
                  else if (e.key === "ArrowUp") refs.current[i - 1]?.focus();
                }}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>
      <div className="flex flex-wrap items-center gap-x-4">
        <button
          type="button"
          className="flex h-8 items-center gap-2 text-sm text-mute hover:text-fobu"
          onClick={() => {
            focusIndex.current = list.length;
            onChange([...list, { id: shortId(8), label: "" }]);
          }}
        >
          <Plus size={14} /> {placeholder} {uiText("hinzufügen")}
        </button>
        {sortable && !sorted && (
          <button
            type="button"
            className="flex h-8 items-center gap-1.5 text-sm text-mute hover:text-fobu"
            onClick={() => {
              setStatus(uiText("{0} alphabetisch sortiert.", PLURAL[placeholder] ?? placeholder));
              onChange([...list].sort((a, b) => a.label.localeCompare(b.label, "de", { numeric: true })));
            }}
          >
            <ArrowDownAZ size={14} /> {uiText("A–Z sortieren")}
          </button>
        )}
        <button type="button" className="flex h-8 items-center gap-1.5 text-sm text-mute hover:text-fobu" onClick={() => setImporting(true)}>
          <ClipboardList size={14} /> {uiText("Liste einfügen")}
        </button>
        {(list.length > 1 || list.some((c) => c.label.trim())) && (
          <button
            type="button"
            className="flex h-8 items-center gap-1.5 text-sm text-mute hover:text-danger"
            onClick={() => {
              if (list.length > 3 && !window.confirm(uiText("Alle {0} {1} löschen? Mit Rückgängig (Strg/⌘+Z) lässt sich das zurückholen.", list.length, many))) return;
              setStatus(uiText("Alle {0} gelöscht – mit Rückgängig (Strg/⌘+Z) zurückholen.", many));
              focusIndex.current = 0;
              onChange([fresh("")]);
            }}
          >
            <Eraser size={14} /> {uiText("Alle löschen")}
          </button>
        )}
      </div>
      {importing && (
        <ListImportDialog
          title={many}
          existing={list.map((c) => c.label)}
          onClose={() => setImporting(false)}
          onImport={(items, mode) => {
            const base = mode === "replace" ? [] : list.filter((c) => !isDefaultLabel(c.label));
            // Gleich benannte Einträge behalten ihre ID und Einstellungen (Plätze, Punkte …) – Antworten bleiben zuordenbar.
            const byLabel = new Map(list.map((c) => [c.label.trim().toLocaleLowerCase("de"), c]));
            const added = items.map((l) => (mode === "replace" ? byLabel.get(l.toLocaleLowerCase("de")) : undefined) ?? fresh(l));
            setStatus(`${items.length} ${many} ${mode === "replace" ? uiText("übernommen") : uiText("angehängt")}.`);
            onChange([...base, ...added]);
          }}
        />
      )}
      <p className="sr-only" role="status">
        {status}
      </p>
    </div>
  );
}

function FieldPreview({ field }: { field: Field }) {
  const box = "mt-2 flex h-10 items-center rounded-md border border-dashed border-line-strong px-3 text-sm text-mute";
  switch (field.type) {
    case "email":
      return (
        <>
          <div className={box}>{field.placeholder || catalogFor(field.type).label}</div>
          {field.verify && <p className="mt-1 text-xs text-mute">{uiText("Wird per Code bestätigt")}</p>}
        </>
      );
    case "short_text":
    case "phone":
    case "url":
    case "number":
      return <div className={box}>{"placeholder" in field && field.placeholder ? field.placeholder : catalogFor(field.type).label}</div>;
    case "long_text":
      return <div className={`${box} h-16 items-start pt-2`}>{uiText("Längere Antwort")}</div>;
    case "date":
    case "time":
    case "datetime":
      return <div className={`${box} max-w-56`}>{field.type === "time" ? "--:--" : uiText("TT.MM.JJJJ")}</div>;
    case "yes_no":
      return (
        <div className="mt-2 flex gap-2">
          {[uiText("Ja"), uiText("Nein")].map((x) => (
            <span key={x} className="rounded-md border border-line px-4 py-1.5 text-sm text-mute">
              {x}
            </span>
          ))}
        </div>
      );
    case "rating":
      return <div className="mt-2 text-xl tracking-widest text-line-strong">{"★".repeat(field.max)}</div>;
    case "nps":
    case "scale": {
      const from = field.type === "nps" ? 0 : field.min;
      const to = field.type === "nps" ? 10 : field.max;
      return (
        <div className="mt-2 flex flex-wrap gap-1">
          {Array.from({ length: to - from + 1 }, (_, i) => (
            <span key={i} className="grid h-8 min-w-8 place-items-center rounded border border-line text-xs text-mute">
              {from + i}
            </span>
          ))}
        </div>
      );
    }
    case "slider":
      return <div className="mt-4 h-1.5 rounded-full bg-line" />;
    case "file_upload":
      return <div className={`${box} justify-center`}>{uiText("Datei auswählen oder hierher ziehen")}</div>;
    case "signature":
      return <div className={`${box} h-20 items-end pb-2`}>{uiText("Unterschrift")}</div>;
    case "address":
      return (
        <div className="mt-2 grid max-w-md gap-1.5">
          <div className={`${box} mt-0`}>{uiText("Straße und Hausnummer")}</div>
          {field.line2 && <div className={`${box} mt-0`}>{uiText("Adresszusatz")}</div>}
          <div className="grid grid-cols-[6rem_1fr] gap-1.5">
            <div className={`${box} mt-0`}>{uiText("PLZ")}</div>
            <div className={`${box} mt-0`}>{uiText("Ort")}</div>
          </div>
          {field.country !== "hidden" && <div className={`${box} mt-0`}>{uiText("Land ▾")}</div>}
        </div>
      );
    case "sepa":
      return (
        <div className="mt-2 grid max-w-md gap-1.5">
          <div className={`${box} mt-0`}>{uiText("Kontoinhaber/in")}</div>
          <div className={`${box} mt-0`}>IBAN</div>
          <p className="rounded-md bg-desk/60 px-3 py-2 text-xs text-mute">
            {uiText("Ich ermächtige")} {field.creditorName || "…"}{uiText(", Zahlungen von meinem Konto mittels Lastschrift einzuziehen …")}
            <br />{uiText("☐ Ich erteile das SEPA-Lastschriftmandat.")}
          </p>
        </div>
      );
    case "amount":
      return (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {field.presets.map((p) => (
            <span key={p} className="rounded-md border border-line px-3 py-1.5 text-sm font-semibold text-mute">
              {p.toLocaleString(uiRegion())} {field.currency === "EUR" ? "€" : field.currency}
            </span>
          ))}
          {field.allowCustom && <span className="rounded-md border border-dashed border-line-strong px-3 py-1.5 text-sm text-mute">{uiText("Anderer Betrag")}</span>}
        </div>
      );
    case "date_range":
      return (
        <div className="mt-2 flex items-center gap-2">
          <div className={`${box} mt-0 w-40`}>{uiText("von TT.MM.JJJJ")}</div>
          <span className="text-mute">–</span>
          <div className={`${box} mt-0 w-40`}>{uiText("bis TT.MM.JJJJ")}</div>
        </div>
      );
    case "lookup":
      return <div className={`${box} max-w-sm justify-between`}>{field.source.sourceId ? uiText("Auswahl aus „{0}“", field.source.valueColumn || "?") : uiText("Datenquelle wählen (rechts)")} ▾</div>;
    default:
      return null;
  }
}

export function BlockCard({ block, selected, pageIndex }: { block: Block; selected: boolean; pageIndex: number }) {
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const theme = useEditor((s) => s.def!.theme);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging, setActivatorNodeRef } = useSortable({ id: block.id });
  const labelRef = useRef<HTMLElement>(null);
  const entry = catalogFor(block.type);
  const Icon = entry.icon;

  useEffect(() => {
    if (pendingFocus.id === block.id) {
      pendingFocus.id = null;
      const el = labelRef.current;
      // Text-Editor: das bearbeitbare Element steckt im Wrapper
      (el?.querySelector<HTMLElement>("[contenteditable]") ?? el)?.focus();
    }
  });

  const set = <K extends string>(key: K, value: unknown, scope = `${key}:${block.id}`) =>
    change((d) => {
      for (const p of d.pages) {
        const b = p.blocks.find((x) => x.id === block.id) as Record<string, unknown> | undefined;
        if (b) b[key] = value;
      }
    }, scope);

  const style = { transform: CSS.Transform.toString(transform), transition };
  const flashed = useEditor((s) => s.highlight.includes(block.id));
  const fld = isField(block) ? block : null;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group relative -mx-3 rounded-lg px-3 py-3 transition-colors ${selected ? "bg-fobu-tint/60 ring-1 ring-fobu/40" : "hover:bg-desk/60"}${isDragging ? " z-20 opacity-80 shadow-lg" : ""} ${flashed ? "ring-2 ring-warn/70" : ""}`}
      onClick={() => select({ kind: "block", id: block.id })}
      onFocusCapture={() => !selected && select({ kind: "block", id: block.id })}
      data-block-id={block.id}
    >
      {/* Griff & Aktionen links / rechts außerhalb der Textkante */}
      <button
        ref={setActivatorNodeRef}
        type="button"
        className="absolute -left-7 top-3.5 grid size-6 cursor-grab place-items-center rounded text-mute opacity-40 hover:text-ink group-hover:opacity-100 focus:opacity-100 active:cursor-grabbing"
        aria-label={uiText("{0} verschieben (Leertaste, dann Pfeiltasten)", entry.label)}
        {...attributes}
        {...listeners}
      >
        <GripVertical size={16} />
      </button>
      <div className={`absolute right-2 top-2 flex gap-0.5 ${selected ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"}`}>
        <button
          type="button"
          className="icon-btn size-7"
          aria-label={uiText("Duplizieren")}
          title={uiText("Duplizieren (Strg+D)")}
          onClick={(e) => {
            e.stopPropagation();
            let id: string | null = null;
            change((d) => {
              id = ops.duplicateBlock(d, block.id);
            });
            if (id) select({ kind: "block", id });
          }}
        >
          <Copy size={14} />
        </button>
        <button
          type="button"
          className="icon-btn size-7 hover:text-danger"
          aria-label={uiText("Löschen")}
          title={uiText("Löschen")}
          onClick={(e) => {
            e.stopPropagation();
            change((d) => ops.removeBlock(d, block.id));
            select(null);
          }}
        >
          <Trash2 size={14} />
        </button>
      </div>

      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-mute">
        <Icon size={13} aria-hidden="true" />
        <span>{entry.label}</span>
        {fld?.required && <span className="text-danger">{uiText("· Pflicht")}</span>}
        {block.visibleIf && (
          <span className="ml-1 inline-flex items-center gap-1 rounded bg-warn-tint px-1.5 py-px text-warn">
            <Eye size={11} aria-hidden="true" /> {uiText("bedingt")}
          </span>
        )}
      </div>

      {fld && (
        <>
          <div className="flex items-start gap-1">
            <input
              ref={labelRef as React.RefObject<HTMLInputElement>}
              className="ghost-input pr-16 text-[17px] font-semibold leading-snug"
              aria-label={uiText("Frage")}
              placeholder={uiText("Frage eingeben …")}
              value={fld.label}
              onChange={(e) => {
                const label = e.target.value;
                change((d) => ops.setLabel(d, block.id, label), `label:${block.id}`);
              }}
            />
          </div>
          {(selected || fld.label.includes("{{")) && (
            <div className="-mt-0.5 mb-1 flex flex-wrap items-baseline gap-x-3">
              <PlaceholderPreview text={fld.label} />
              {selected && <InsertPlaceholderButton target={labelRef as React.RefObject<HTMLInputElement>} value={fld.label} onChange={(label) => change((d) => ops.setLabel(d, block.id, label), `label:${block.id}`)} />}
            </div>
          )}
          {/* Beschreibung nur zeigen, wenn vorhanden oder der Block gerade bearbeitet wird. */}
          {(selected || fld.description) && (
            <input
              className="ghost-input mt-0.5 text-sm text-mute"
              aria-label={uiText("Beschreibung")}
              placeholder={uiText("Beschreibung (optional)")}
              value={fld.description ?? ""}
              onChange={(e) => set("description", e.target.value || undefined)}
            />
          )}
          {fld.type === "single_choice" && fld.layout === "slots" ? (
            <SlotSummary field={fld} />
          ) : "choices" in fld && <ChoiceList field={fld} list={fld.choices} placeholder={uiText("Option")} onChange={(next) => set("choices", next, `choices:${block.id}`)} />}
          {fld.type === "matrix" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="mt-2 text-xs font-semibold text-mute">{uiText("Zeilen")}</p>
                <ChoiceList field={fld} list={fld.rows} placeholder={uiText("Zeile")} onChange={(next) => set("rows", next, `rows:${block.id}`)} />
              </div>
              <div>
                <p className="mt-2 text-xs font-semibold text-mute">{uiText("Spalten")}</p>
                <ChoiceList field={fld} list={fld.columns} placeholder={uiText("Spalte")} onChange={(next) => set("columns", next, `columns:${block.id}`)} />
              </div>
            </div>
          )}
          {fld.type === "consent" && (
            <textarea
              className="ghost-input mt-2 min-h-14 resize-y text-sm"
              aria-label={uiText("Einwilligungstext")}
              value={fld.consentText}
              onChange={(e) => set("consentText", e.target.value)}
            />
          )}
          {fld.type === "group" && <GroupEditor field={fld} onChange={(fields) => set("fields", fields, `fields:${block.id}`)} />}
          {fld.type === "order" && <OrderItemsEditor field={fld} onChange={(items) => set("items", items, `items:${block.id}`)} />}
          {fld.type === "poll" && <PollOptionsEditor field={fld} onChange={(options) => set("options", options, `options:${block.id}`)} />}
          {!("choices" in fld) && fld.type !== "matrix" && fld.type !== "consent" && fld.type !== "group" && fld.type !== "poll" && fld.type !== "order" && <FieldPreview field={fld} />}
          {"allowOther" in fld && fld.allowOther && <p className="mt-1 pl-6 text-sm italic text-mute">{uiText("+ Sonstiges (Freitext)")}</p>}
        </>
      )}

      {block.type === "heading" && (
        <input
          ref={labelRef as React.RefObject<HTMLInputElement>}
          className="ghost-input pr-16 text-xl font-bold"
          aria-label={uiText("Überschrift")}
          placeholder={uiText("Überschrift")}
          value={block.text}
          onChange={(e) => set("text", e.target.value)}
        />
      )}
      {(block.type === "paragraph" || block.type === "banner") && (
        <RichTextEditor
          editorRef={labelRef as React.RefObject<HTMLDivElement>}
          className={`pr-16 text-[15px] ${block.type === "banner" ? "rounded-md border-l-4 border-fobu bg-fobu-tint/50 px-3 py-2" : ""}`}
          label={block.type === "banner" ? uiText("Text des Hinweises") : uiText("Text")}
          placeholder={uiText("Text eingeben …")}
          value={block.text}
          onChange={(v) => set("text", v)}
        />
      )}
      {(block.type === "image" || block.type === "video") && <MediaPreview block={block} onPick={(a) => change((d) => {
        for (const p of d.pages) {
          const b = p.blocks.find((x) => x.id === block.id);
          if (!b || (b.type !== "image" && b.type !== "video")) continue;
          b.url = a.url;
          if (b.type === "image" && !b.alt) b.alt = a.name;
          if (b.type === "video") {
            b.fileName = a.fileName;
            b.size = a.size;
            if (a.thumbUrl && !b.poster) b.poster = a.thumbUrl;
            if (!b.title) b.title = a.name;
          }
        }
      })} />}
      {block.type === "divider" && <DividerPreview block={block} theme={theme} />}
      {block.type === "document" && (
        <div className="mt-1 flex items-center gap-3 rounded-md border border-line bg-desk/50 px-3 py-2 text-sm">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded bg-fobu-tint text-[10px] font-bold text-fobu">{(block.fileName ?? block.url).split(".").pop()?.toUpperCase().slice(0, 4)}</span>
          <span className="min-w-0 flex-1">
            <input className="ghost-input w-full font-semibold" aria-label={uiText("Titel des Dokuments")} value={block.title} onChange={(e) => set("title", e.target.value)} />
            <span className="block truncate text-xs text-mute">{block.fileName ?? uiText("Datei im Seitenpanel wählen")}</span>
          </span>
        </div>
      )}
    </div>
  );
}

const PLACEHOLDER = (u: string) => !u || u.startsWith("https://example.org/");

/** Bild/Video direkt im Block zeigen; leer → Auswahl aus der Bibliothek. Einstellungen rechts im Seitenpanel. */
function MediaPreview({ block, onPick }: { block: Extract<Block, { type: "image" | "video" }>; onPick: (a: Asset) => void }) {
  const [open, setOpen] = useState(false);
  const empty = PLACEHOLDER(block.url);
  const label = block.type === "image" ? uiText("Bild") : uiText("Video");
  const hint =
    block.type === "image"
      ? [{ inline: uiText("im Text"), full: uiText("ganze Breite"), card: uiText("als Karte") }[block.layout], block.click === "zoom" ? uiText("groß anzeigen") : block.click === "link" ? uiText("mit Link") : null]
      : [block.display === "modal" ? uiText("öffnet groß") : uiText("im Formular"), block.autoplay && block.display === "inline" ? uiText("startet automatisch") : null, block.muted ? "stumm" : null, block.loop ? uiText("Schleife") : null];
  return (
    <div className="mt-1 pr-16">
      {empty ? (
        <button type="button" className="flex h-24 w-full items-center justify-center gap-2 rounded-md border border-dashed border-line-strong text-sm text-mute hover:border-fobu hover:text-fobu" onClick={() => setOpen(true)}>
          <Library size={16} /> {label} {uiText("aus der Bibliothek wählen")}
        </button>
      ) : block.type === "image" ? (
        <figure className={block.layout === "card" ? "overflow-hidden rounded-md border border-line" : ""}>
          <img src={block.url} alt={block.alt} className={`max-h-64 rounded-md bg-desk object-contain ${block.layout === "full" ? "w-full rounded-none" : block.size === "small" ? "max-w-40" : block.size === "medium" ? "max-w-xs" : "w-full"}`} />
          {block.caption && <figcaption className="px-1 pt-1 text-xs text-mute">{block.caption}</figcaption>}
        </figure>
      ) : /\.(mp4|webm|ogg|ogv|mov|m4v)(\?|#|$)/i.test(block.url) ? (
        <video src={block.url} poster={block.poster} muted preload="metadata" controls className="max-h-64 w-full rounded-md bg-black" aria-label={block.title || uiText("Video")} />
      ) : (
        <p className="truncate rounded-md border border-line bg-desk/50 px-3 py-2 text-sm text-mute">{uiText("Link:")} {block.url}</p>
      )}
      {!empty && <p className="mt-1 text-xs text-mute">{hint.filter(Boolean).join(" · ")} {uiText("– Einstellungen im Seitenpanel")}</p>}
      {open && <AssetPicker kind={block.type === "image" ? "image" : "video"} title={uiText("{0} wählen", label)} onPick={onPick} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Zeitfenster: kompakte Übersicht statt langer Optionsliste (bearbeitet wird im Seitenpanel). */
function SlotSummary({ field }: { field: Extract<Field, { type: "single_choice" }> }) {
  const days = [...new Set(field.choices.map((c) => c.startsAt?.slice(0, 10)).filter(Boolean))].sort() as string[];
  const fmt = (d: string) => d.split("-").reverse().slice(0, 2).join(".") + ".";
  const seats = field.choices.reduce((n, c) => n + (c.capacity ?? 0), 0);
  return (
    <div className="mt-2 rounded-md border border-dashed border-line-strong px-3 py-2 text-sm text-mute">
      <strong className="text-ink">{field.choices.length} {uiText("Zeitfenster")}</strong>
      {days.length > 0 && (" " + uiText("an {0} {1} ({2}{3})", days.length, days.length === 1 ? uiText("Tag") : uiText("Tagen"), fmt(days[0]!), days.length > 1 ? `–${fmt(days.at(-1)!)}` : ""))}
      {field.choices.every((c) => c.capacity !== undefined) && field.choices.length > 0 && (" " + uiText("· {0} Plätze", seats))}
      <span className="block text-xs">{uiText("Zeiten erzeugen und Plätze einstellen im Seitenpanel rechts.")}</span>
    </div>
  );
}
