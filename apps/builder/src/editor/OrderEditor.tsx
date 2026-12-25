import { uiText } from "../lib/editorLanguage";
import { Plus, X } from "lucide-react";
import type { FieldOf, OrderItem } from "@fobu/schema";
import { shortId } from "../lib/ids";

/** Artikel der Bestellliste direkt im Block: Bezeichnung, Beschreibung, Preis, Höchstmenge. */
export function OrderItemsEditor({ field, onChange }: { field: FieldOf<"order">; onChange: (items: OrderItem[]) => void }) {
  const list = field.items;
  const patch = (i: number, p: Partial<OrderItem>) => onChange(list.map((it, j) => (j === i ? { ...it, ...p } : it)));
  const cur = field.currency === "EUR" ? "€" : field.currency;
  return (
    <div className="mt-2">
      <ul className="space-y-1.5" aria-label={uiText("Artikel")}>
        {list.map((it, i) => (
          <li key={it.id} className="grid grid-cols-[1fr_auto_auto_auto] items-start gap-1.5 rounded-md border border-line bg-paper px-2 py-1.5">
            <div className="min-w-0 space-y-1">
              <input className="input h-8 px-2 font-semibold" aria-label={uiText("Artikel {0}: Bezeichnung", i + 1)} placeholder={uiText("z. B. T-Shirt Größe M")} value={it.label} onChange={(e) => patch(i, { label: e.target.value })} />
              <input className="input h-7 px-2 text-xs" aria-label={uiText("Artikel {0}: Beschreibung (optional)", i + 1)} placeholder={uiText("Beschreibung (optional)")} value={it.description} onChange={(e) => patch(i, { description: e.target.value })} />
            </div>
            <label className="block">
              <span className="sr-only">{uiText("Artikel")} {i + 1}{uiText(": Preis")}</span>
              <span className="flex items-center gap-1">
                <input className="input h-8 w-20 px-2 text-right" type="number" min={0} step="0.01" value={it.price} onChange={(e) => patch(i, { price: Math.max(0, Number(e.target.value) || 0) })} />
                <span className="text-sm text-mute">{cur}</span>
              </span>
            </label>
            <label className="block" title={uiText("Höchstmenge je Bestellung")}>
              <span className="sr-only">{uiText("Artikel")} {i + 1}{uiText(": höchstens")}</span>
              <span className="flex items-center gap-1">
                <span className="text-xs text-mute">{uiText("max.")}</span>
                <input className="input h-8 w-14 px-2 text-right" type="number" min={1} max={999} value={it.max} onChange={(e) => patch(i, { max: Math.min(999, Math.max(1, Math.floor(Number(e.target.value)) || 1)) })} />
              </span>
            </label>
            {list.length > 1 ? (
              <button type="button" className="icon-btn size-7 text-mute/60 hover:bg-danger-tint hover:text-danger" aria-label={uiText("{0} entfernen", it.label || uiText("Artikel {0}", i + 1))} title={uiText("Entfernen")} onClick={() => onChange(list.filter((_, j) => j !== i))}>
                <X size={14} />
              </button>
            ) : (
              <span className="size-7" />
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="mt-1 flex h-8 items-center gap-2 text-sm text-mute hover:text-fobu" onClick={() => onChange([...list, { id: shortId(8), label: "", description: "", price: list.at(-1)?.price ?? 0, max: list.at(-1)?.max ?? 20 }])}>
        <Plus size={14} /> {uiText("Artikel hinzufügen")}
      </button>
    </div>
  );
}
