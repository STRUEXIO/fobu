import { uiText } from "../lib/editorLanguage";
import { DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useRef, useState } from "react";
import { Flag, FilePlus, GitBranch, Library, Plus, Settings2, Trash2 } from "lucide-react";
import type { FormDefinition } from "@fobu/schema";
import { locate, ops, useEditor } from "../lib/store";
import { BlockCard, pendingFocus } from "./BlockCard";
import { SlashInsert } from "./SlashInsert";
import { lazyNamed, RichTextEditor } from "./lazy";
import { InsertPlaceholderButton, PLACEHOLDER_RE, PlaceholderPreview, placeholderLabel, readablePlaceholders } from "./placeholders";

const LibraryInsertDialog = lazyNamed(() => import("./Reuse"), "LibraryInsertDialog", null);

function PageSection({ def, pageIndex }: { def: FormDefinition; pageIndex: number }) {
  const page = def.pages[pageIndex]!;
  const selection = useEditor((s) => s.selection);
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const multi = def.pages.length > 1;
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = page.blocks.findIndex((b) => b.id === e.active.id);
    const to = page.blocks.findIndex((b) => b.id === e.over!.id);
    change((d) => ops.moveBlock(d, String(e.active.id), pageIndex, from < to ? to + 1 : to));
  };

  const pageSelected = selection?.kind === "page" && selection.id === page.id;
  /* Einseitige Formulare bleiben schlank: Der Seitenkopf erscheint dort nur, wenn die Seite
     etwas zeigt (Titel/Einleitung, z. B. aus einer Vorlage) – sonst wäre beides unauffindbar. */
  const showHeader = multi || !!page.title || !!page.description || pageSelected;
  const openPage = () => select({ kind: "page", id: page.id });

  return (
    <section aria-label={page.title ?? uiText("Seite {0}", pageIndex + 1)} data-page-id={page.id} className="relative">
      {showHeader && (
        <div className={`-mx-3 mb-2 rounded-lg px-3 py-2 ${pageSelected ? "bg-fobu-tint/60 ring-1 ring-fobu/40" : ""}`} onClick={openPage}>
          <div className="flex items-center gap-2">
            {multi && <span className="shrink-0 rounded bg-ink px-1.5 py-0.5 text-[11px] font-bold text-white tabular-nums">{uiText("Seite")} {pageIndex + 1}</span>}
            <input
              className="ghost-input text-lg font-bold"
              aria-label={uiText("Titel von Seite {0}", pageIndex + 1)}
              placeholder={uiText("Seitentitel (optional)")}
              value={page.title ?? ""}
              onChange={(e) =>
                change((d) => {
                  d.pages[pageIndex]!.title = e.target.value || undefined;
                }, `pagetitle:${page.id}`)
              }
            />
            {page.rules.length > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-warn-tint px-1.5 py-0.5 text-[11px] font-semibold text-warn" title={uiText("Diese Seite hat Regeln")}>
                <GitBranch size={12} aria-hidden="true" /> {page.rules.length} {uiText("Regel")}{page.rules.length === 1 ? "" : "n"}
              </span>
            )}
            <button
              type="button"
              className={`icon-btn shrink-0 ${pageSelected ? "text-fobu" : ""}`}
              aria-label={uiText("Einstellungen von Seite {0}", pageIndex + 1)}
              title={uiText("Seiteneinstellungen: Titel, Einleitung, Regeln")}
              onClick={(e) => {
                e.stopPropagation();
                openPage();
              }}
            >
              <Settings2 size={15} />
            </button>
            {multi && (
              <button
                type="button"
                className="icon-btn shrink-0 hover:text-danger"
                aria-label={uiText("Seite {0} entfernen (Inhalte bleiben erhalten)", pageIndex + 1)}
                title={uiText("Seite entfernen – Inhalte wandern auf die vorige Seite")}
                onClick={(e) => {
                  e.stopPropagation();
                  change((d) => ops.removePage(d, page.id));
                }}
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
          {page.description && (
            <p className="mt-1 line-clamp-2 whitespace-pre-line text-sm text-ink-soft" title={uiText("Einleitung – in den Seiteneinstellungen bearbeiten")}>
              {page.description}
            </p>
          )}
        </div>
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={page.blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
          <div className="space-y-1">
            {page.blocks.map((b) => (
              <BlockCard key={b.id} block={b} pageIndex={pageIndex} selected={selection?.kind === "block" && selection.id === b.id} />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      <SlashInsert
        onInsert={(entry, label) => {
          const block = entry.create();
          if (label && "label" in block) (block as { label: string }).label = label;
          pendingFocus.id = label ? null : block.id;
          change((d) => ops.insertBlock(d, block, pageIndex, d.pages[pageIndex]!.blocks.length));
          select({ kind: "block", id: block.id });
        }}
      />
    </section>
  );
}

export function Canvas() {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const selection = useEditor((s) => s.selection);
  const [libraryOpen, setLibraryOpen] = useState(false);
  // Einfügen auf der Seite, an der gerade gearbeitet wird (sonst auf der letzten).
  const targetPage = (() => {
    if (selection?.kind === "block") return locate(def, selection.id)?.pageIndex ?? def.pages.length - 1;
    if (selection?.kind === "page") return Math.max(0, def.pages.findIndex((p) => p.id === selection.id));
    return def.pages.length - 1;
  })();

  return (
    <div className="mx-auto w-full max-w-[46rem] px-4 pb-32 pt-8 sm:px-10">
      {libraryOpen && <LibraryInsertDialog pageIndex={targetPage} onClose={() => setLibraryOpen(false)} />}
      <article className="rounded-[var(--radius-card)] bg-paper px-6 py-8 shadow-[var(--shadow-paper)] sm:px-12 sm:py-10">
        <input
          className="ghost-input mb-6 text-3xl font-bold tracking-tight"
          aria-label={uiText("Formulartitel")}
          placeholder={uiText("Formulartitel")}
          value={def.title}
          onChange={(e) =>
            change((d) => {
              d.title = e.target.value;
            }, "title")
          }
        />
        <div className="space-y-10">
          {def.pages.map((p, i) => (
            <div key={p.id}>
              {i > 0 && <div className="-mx-6 mb-8 border-t-2 border-dashed border-line sm:-mx-12" aria-hidden="true" />}
              <PageSection def={def} pageIndex={i} />
            </div>
          ))}
        </div>
        <button
          type="button"
          className="btn-ghost mt-6 text-mute"
          onClick={() => {
            let id = "";
            change((d) => {
              id = ops.addPage(d, d.pages.length - 1);
            });
            select({ kind: "page", id });
          }}
        >
          <FilePlus size={16} /> {uiText("Neue Seite")}
        </button>
        <button type="button" className="btn-ghost mt-6 text-mute" onClick={() => setLibraryOpen(true)}>
          <Library size={16} /> {uiText("Aus Bausteinbibliothek")}
        </button>
      </article>

      <section aria-label={uiText("Endseiten")} className="mt-8">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-soft">
          <Flag size={15} aria-hidden="true" /> {uiText("Nach dem Absenden")}
        </h2>
        <div className="space-y-3">
          {def.endings.map((e, i) => {
            const sel = selection?.kind === "ending" && selection.id === e.id;
            const isDefault = (def.defaultEndingId ?? def.endings[0]!.id) === e.id;
            return (
              <div
                key={e.id}
                className={`rounded-[var(--radius-card)] bg-paper px-6 py-5 shadow-[var(--shadow-paper)] ${sel ? "ring-2 ring-fobu/50" : ""}`}
                onClick={() => select({ kind: "ending", id: e.id })}
                onFocusCapture={() => !sel && select({ kind: "ending", id: e.id })}
              >
                <div className="mb-1 text-[11px] font-semibold text-mute">
                  {uiText("Endseite")} {i + 1}
                  {isDefault && def.endings.length > 1 ? (" " + uiText("· Standard")) : ""}
                  {e.redirectUrl ? (" " + uiText("· mit Weiterleitung")) : ""}
                </div>
                <EndingTitle
                  label={uiText("Titel der Endseite {0}", i + 1)}
                  value={e.title}
                  active={!!sel}
                  onChange={(v) =>
                    change((d) => {
                      d.endings[i]!.title = v;
                    }, `endtitle:${e.id}`)
                  }
                />
                <RichTextEditor
                  className="mt-1 text-[15px] text-ink-soft"
                  label={uiText("Text der Endseite {0}", i + 1)}
                  placeholder={uiText("Text (optional) – „Antwort einsetzen“ übernimmt Angaben, z. B. den Vornamen")}
                  value={e.body ?? ""}
                  onChange={(v) =>
                    change((d) => {
                      d.endings[i]!.body = v || undefined;
                    }, `endbody:${e.id}`)
                  }
                />
              </div>
            );
          })}
        </div>
        <button
          type="button"
          className="btn-ghost mt-3 text-mute"
          onClick={() => {
            let id = "";
            change((d) => {
              id = ops.addEnding(d);
            });
            select({ kind: "ending", id });
          }}
        >
          <Plus size={16} /> {uiText("Weitere Endseite (z. B. für Quiz-Ergebnisse)")}
        </button>
      </section>
    </div>
  );
}

/**
 * Titel einer Endseite – mit „Antwort einsetzen“ (z. B. „Danke, «Vorname»!“).
 * Außerhalb der Bearbeitung lesbar mit Bausteinen statt {{field:…}}; ein Klick öffnet das Textfeld.
 */
function EndingTitle({ label, value, active, onChange }: { label: string; value: string; active: boolean; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const def = useEditor((s) => s.def);
  const [editing, setEditing] = useState(false);
  const hasPlaceholder = value.includes("{{");
  if (hasPlaceholder && !editing) {
    const parts: Array<string | { label: string }> = [];
    let last = 0;
    for (const m of value.matchAll(PLACEHOLDER_RE)) {
      parts.push(value.slice(last, m.index));
      parts.push({ label: placeholderLabel(def, m[1]!, m[2]!) ?? uiText("unbekannt: {0}", m[2]) });
      last = m.index! + m[0].length;
    }
    parts.push(value.slice(last));
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={uiText("{0}: {1} – bearbeiten", label, readablePlaceholders(def, value))}
        className="ghost-input cursor-text text-xl font-bold"
        onClick={() => setEditing(true)}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setEditing(true))}
      >
        {parts.map((p, i) =>
          typeof p === "string" ? (
            <span key={i}>{p}</span>
          ) : (
            <span key={i} className="ml-1 rounded-md bg-fobu-tint px-1.5 py-0.5 text-[0.8em] font-semibold text-fobu-deep">
              {p.label}
            </span>
          ),
        )}
      </div>
    );
  }
  return (
    <>
      <input
        ref={ref}
        className="ghost-input text-xl font-bold"
        aria-label={label}
        value={value}
        autoFocus={editing}
        onChange={(ev) => onChange(ev.target.value)}
        onBlur={(ev) => {
          // Nicht zuklappen, solange „Antwort einsetzen“ bedient wird.
          if (!ev.relatedTarget || !ev.currentTarget.parentElement?.contains(ev.relatedTarget as Node)) setEditing(false);
        }}
      />
      {(active || hasPlaceholder) && (editing || !hasPlaceholder || active) && (
        <div className="mb-1 flex flex-wrap items-baseline gap-x-3">
          {hasPlaceholder && <PlaceholderPreview text={value} />}
          {active && <InsertPlaceholderButton target={ref} value={value} onChange={onChange} />}
        </div>
      )}
    </>
  );
}
