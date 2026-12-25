import { uiText } from "../lib/editorLanguage";
import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { TextSelection } from "@tiptap/pm/state";
import { Placeholder } from "@tiptap/extensions";
import { Bold, Braces, Italic, Link2, List, ListOrdered, Strikethrough, Unlink } from "lucide-react";
import { safeHref } from "@fobu/engine";
import { editorJsonToMarkdown, markdownToEditorHtml, type PMNode } from "../lib/richtext";
import { PlaceholderNode } from "./PlaceholderNode";
import { PlaceholderMenu } from "./placeholders";

/**
 * Text mit Formatierung bearbeiten wie in einem Textprogramm – gespeichert wird Formular-Markdown.
 * Rückgängig/Wiederholen läuft über den Editor-Verlauf (Strg/⌘+Z), daher ist der TipTap-Verlauf aus.
 */
export function RichTextEditor({
  value,
  onChange,
  label,
  placeholder,
  className = "",
  editorRef,
}: {
  value: string;
  onChange: (md: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
  editorRef?: React.Ref<HTMLDivElement>;
}) {
  const last = useRef(value);
  const [linkOpen, setLinkOpenState] = useState(false);
  const [phOpen, setPhOpen] = useState(false);
  const phBtn = useRef<HTMLButtonElement>(null);
  const phSel = useRef<{ from: number; to: number } | null>(null);
  // Auswahl beim Öffnen merken – das Eingabefeld für die Adresse nimmt dem Text den Fokus.
  const linkSel = useRef<{ from: number; to: number } | null>(null);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: false,
        blockquote: false,
        codeBlock: false,
        code: false,
        horizontalRule: false,
        underline: false,
        undoRedo: false,
        link: { openOnClick: false, autolink: true, defaultProtocol: "https", protocols: ["mailto"], HTMLAttributes: { target: null, rel: "noopener noreferrer" } },
      }),
      Placeholder.configure({ placeholder: placeholder ?? "" }),
      PlaceholderNode,
    ],
    content: markdownToEditorHtml(value),
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": label,
        class: "fb-rte-content min-h-12 outline-none",
      },
    },
    onUpdate: ({ editor }) => {
      const md = editorJsonToMarkdown(editor.getJSON() as PMNode);
      if (md === last.current) return;
      last.current = md;
      onChange(md);
    },
  });

  // Änderungen von außen (Rückgängig, KI, Übersetzung) übernehmen.
  useEffect(() => {
    if (!editor || value === last.current) return;
    last.current = value;
    editor.commands.setContent(markdownToEditorHtml(value), { emitUpdate: false });
  }, [value, editor]);

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            bold: e.isActive("bold"),
            italic: e.isActive("italic"),
            strike: e.isActive("strike"),
            link: e.isActive("link"),
            bullet: e.isActive("bulletList"),
            ordered: e.isActive("orderedList"),
            focused: e.isFocused,
          }
        : null,
  });

  if (!editor) return null;
  /** Aktuelle Auswahl – direkt aus dem Browser, falls der Editor sie noch nicht übernommen hat (schnelles Tippen). */
  const currentSelection = () => {
    const sel = window.getSelection();
    const { view } = editor;
    if (sel?.rangeCount && sel.anchorNode && sel.focusNode && view.dom.contains(sel.anchorNode) && view.dom.contains(sel.focusNode)) {
      try {
        const a = view.posAtDOM(sel.anchorNode, sel.anchorOffset);
        const b = view.posAtDOM(sel.focusNode, sel.focusOffset);
        return { from: Math.min(a, b), to: Math.max(a, b) };
      } catch {
        /* Editor-Stand nehmen */
      }
    }
    return { from: editor.state.selection.from, to: editor.state.selection.to };
  };
  const setLinkOpen = (open: boolean) => {
    if (open) linkSel.current = currentSelection();
    setLinkOpenState(open);
  };
  const btn = (on: boolean | undefined, title: string, Icon: typeof Bold, run: () => void, shortcut?: string) => (
    <button
      type="button"
      className={`icon-btn size-7 ${on ? "bg-fobu-tint text-fobu-deep" : ""}`}
      aria-label={title}
      aria-pressed={on}
      title={shortcut ? `${title} (${shortcut})` : title}
      // Fokus und Auswahl im Text behalten
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
    >
      <Icon size={14} />
    </button>
  );
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : uiText("Strg+");

  return (
    <div className={`fb-rte group/rte ${className}`} ref={editorRef}>
      <div role="toolbar" aria-label={uiText("{0}: Formatierung", label)} className={`-ml-1 mb-1 flex flex-wrap items-center gap-0.5 transition-opacity ${state?.focused || linkOpen || phOpen ? "opacity-100" : "opacity-0 group-hover/rte:opacity-100 focus-within:opacity-100"}`}>
        {btn(state?.bold, uiText("Fett"), Bold, () => editor.chain().focus().toggleBold().run(), `${mod}B`)}
        {btn(state?.italic, uiText("Kursiv"), Italic, () => editor.chain().focus().toggleItalic().run(), `${mod}I`)}
        {btn(state?.strike, uiText("Durchgestrichen"), Strikethrough, () => editor.chain().focus().toggleStrike().run())}
        <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
        {btn(state?.link, state?.link ? uiText("Link bearbeiten") : uiText("Link einfügen"), Link2, () => setLinkOpen(true), `${mod}K`)}
        {state?.link && btn(false, uiText("Link entfernen"), Unlink, () => editor.chain().focus().extendMarkRange("link").unsetLink().run())}
        <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
        {btn(state?.bullet, uiText("Aufzählung"), List, () => editor.chain().focus().toggleBulletList().run())}
        {btn(state?.ordered, uiText("Nummerierte Liste"), ListOrdered, () => editor.chain().focus().toggleOrderedList().run())}
        <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
        <button
          ref={phBtn}
          type="button"
          className={`inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs hover:bg-black/5 ${phOpen ? "bg-fobu-tint text-fobu-deep" : "text-ink-soft"}`}
          aria-expanded={phOpen}
          title={uiText("Antwort einsetzen, z. B. den Vornamen")}
          onMouseDown={(e) => {
            e.preventDefault();
            phSel.current = currentSelection();
          }}
          onClick={() => setPhOpen((o) => !o)}
        >
          <Braces size={14} aria-hidden="true" /> {uiText("Antwort einsetzen")}
        </button>
      </div>
      {phOpen && phBtn.current && (
        <PlaceholderMenu
          anchor={phBtn.current}
          onClose={() => setPhOpen(false)}
          onPick={(o) => {
            setPhOpen(false);
            const sel = phSel.current ?? { from: editor.state.selection.from, to: editor.state.selection.to };
            editor
              .chain()
              .focus()
              .setTextSelection(sel)
              .insertContent({ type: "placeholder", attrs: { scope: o.scope, name: o.name, fallback: null } })
              .run();
          }}
        />
      )}
      {linkOpen && (
        <LinkForm
          initial={String(editor.getAttributes("link").href ?? "")}
          onCancel={() => (setLinkOpen(false), editor.commands.focus())}
          onSave={(href) => {
            setLinkOpen(false);
            const sel = linkSel.current ?? { from: editor.state.selection.from, to: editor.state.selection.to };
            const chain = editor.chain().focus().setTextSelection(sel).extendMarkRange("link");
            if (!href) return void chain.unsetLink().run();
            if (sel.from === sel.to && !editor.isActive("link")) {
              // Ohne Auswahl: Adresse selbst als Linktext einfügen
              return void chain.insertContent({ type: "text", text: href.replace(/^mailto:/, ""), marks: [{ type: "link", attrs: { href } }] }).unsetMark("link").run();
            }
            // Cursor hinter den Link – sonst überschreibt das nächste Zeichen den markierten Text.
            chain.setLink({ href }).command(({ tr }) => (tr.setSelection(TextSelection.create(tr.doc, tr.selection.to)), true)).unsetMark("link").run();
          }}
        />
      )}
      <div
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
            e.preventDefault();
            setLinkOpen(true);
          }
        }}
      >
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

function LinkForm({ initial, onSave, onCancel }: { initial: string; onSave: (href: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(initial);
  const normalized = (() => {
    const s = v.trim();
    if (!s) return "";
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return `mailto:${s}`;
    if (/^(https?:|mailto:)/i.test(s)) return s;
    return `https://${s}`;
  })();
  const bad = !!normalized && !safeHref(normalized);
  return (
    <form
      className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-line bg-desk/60 p-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) onSave(normalized);
      }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onCancel())}
    >
      <input className="input h-8 min-w-48 flex-1" autoFocus aria-label={uiText("Linkadresse")} placeholder={uiText("https://… oder name@beispiel.de")} value={v} onChange={(e) => setV(e.target.value)} />
      <button type="submit" className="btn-primary h-8" disabled={bad}>
        {initial ? uiText("Übernehmen") : uiText("Link setzen")}
      </button>
      <button type="button" className="btn-ghost h-8" onClick={onCancel}>
        {uiText("Abbrechen")}
      </button>
      {bad && <p className="w-full text-xs text-danger">{uiText("Nur Web-Adressen (https://…) und E-Mail-Adressen sind erlaubt.")}</p>}
    </form>
  );
}
