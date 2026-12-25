import { uiText } from "../lib/editorLanguage";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mergeAttributes, Node, NodeViewWrapper, type ReactNodeViewProps, ReactNodeViewRenderer } from "@tiptap/react";
import { Braces } from "lucide-react";
import { useEditor as useFormEditor } from "../lib/store";
import { placeholderLabel, placeholderSyntax } from "./placeholders";

/**
 * Platzhalter als Baustein im Text: zeigt „Vorname“ statt `{{field:vorname}}`.
 * Ein Klick öffnet Ersatztext („falls leer“) und Entfernen. Gespeichert wird weiter die Syntax.
 */
export const PlaceholderNode = Node.create({
  name: "placeholder",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      scope: { default: "field" },
      name: { default: "" },
      fallback: { default: null },
    };
  },
  parseHTML() {
    return [
      {
        tag: "span[data-ph]",
        getAttrs: (el) => {
          const m = /^(field|var|hidden):([a-z][a-z0-9_]*)(?:\|(.*))?$/s.exec((el as HTMLElement).dataset.ph ?? "");
          return m ? { scope: m[1], name: m[2], fallback: m[3] ?? null } : false;
        },
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { "data-ph": `${node.attrs.scope}:${node.attrs.name}${node.attrs.fallback ? `|${node.attrs.fallback}` : ""}` }), placeholderSyntax(node.attrs as { scope: string; name: string; fallback?: string })];
  },
  renderText({ node }) {
    return placeholderSyntax(node.attrs as { scope: string; name: string; fallback?: string });
  },
  addNodeView() {
    return ReactNodeViewRenderer(PlaceholderChip, { as: "span" });
  },
});

function PlaceholderChip({ node, updateAttributes, deleteNode, selected, editor }: ReactNodeViewProps) {
  const def = useFormEditor((s) => s.def);
  const { scope, name, fallback } = node.attrs as { scope: string; name: string; fallback: string | null };
  const label = placeholderLabel(def, scope, name);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <NodeViewWrapper as="span" className="fb-ph">
      <button
        ref={btn}
        type="button"
        contentEditable={false}
        className={`mx-0.5 inline-flex max-w-56 items-center gap-1 rounded-md border px-1.5 py-px align-baseline text-[0.9em] leading-snug ${
          label ? "border-fobu/30 bg-fobu-tint text-fobu-deep" : "border-danger/40 bg-danger-tint text-danger"
        } ${selected ? "ring-2 ring-fobu/40" : ""}`}
        title={uiText("{0} – wird beim Ausfüllen ersetzt", placeholderSyntax({ scope, name, fallback }))}
        aria-label={label ? uiText("Platzhalter: {0}{1}", label, fallback ? uiText(", sonst „{0}“", fallback) : "") : uiText("Platzhalter: unbekanntes Feld {0}", name)}
        onClick={() => editor.isEditable && setOpen((o) => !o)}
      >
        <Braces size={11} aria-hidden="true" />
        <span className="truncate">{label ?? uiText("unbekannt: {0}", name)}</span>
        {fallback && <span className="truncate opacity-70">{uiText("· sonst „{0}“", fallback)}</span>}
      </button>
      {open && btn.current && (
        <ChipPopover
          anchor={btn.current}
          fallback={fallback ?? ""}
          onClose={() => setOpen(false)}
          onSave={(fb) => {
            updateAttributes({ fallback: fb.trim().replace(/[{}|]/g, "") || null });
            setOpen(false);
          }}
          onRemove={() => {
            setOpen(false);
            deleteNode();
          }}
        />
      )}
    </NodeViewWrapper>
  );
}

function ChipPopover({ anchor, fallback, onSave, onRemove, onClose }: { anchor: HTMLElement; fallback: string; onSave: (fb: string) => void; onRemove: () => void; onClose: () => void }) {
  const [v, setV] = useState(fallback);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as globalThis.Node) && !anchor.contains(e.target as globalThis.Node) && onClose();
    document.addEventListener("pointerdown", down);
    return () => document.removeEventListener("pointerdown", down);
  }, [anchor, onClose]);
  const r = anchor.getBoundingClientRect();
  return createPortal(
    <form
      ref={ref}
      className="fixed z-[60] w-64 space-y-2 rounded-[var(--radius-card)] border border-line bg-paper p-3 text-sm shadow-xl"
      style={{ top: Math.min(r.bottom + 4, window.innerHeight - 160), left: Math.max(8, Math.min(r.left, window.innerWidth - 270)) }}
      onSubmit={(e) => {
        e.preventDefault();
        onSave(v);
      }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose())}
    >
      <label className="block">
        <span className="label">{uiText("Falls keine Angabe vorhanden ist")}</span>
        <input className="input h-8" autoFocus placeholder={uiText("z. B. „du“ – sonst bleibt es leer")} value={v} onChange={(e) => setV(e.target.value)} />
      </label>
      <div className="flex justify-between gap-2">
        <button type="button" className="btn-ghost h-8 text-danger" onClick={onRemove}>
          {uiText("Entfernen")}
        </button>
        <button type="submit" className="btn-primary h-8">
          {uiText("Übernehmen")}
        </button>
      </div>
    </form>,
    document.body,
  );
}
