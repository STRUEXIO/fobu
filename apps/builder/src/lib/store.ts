import { uiText } from "./editorLanguage";
import { create } from "zustand";
import { type Draft, produce } from "immer";
import { type Block, type Ending, type FormDefinition, type Page, isField } from "@fobu/schema";
import { shortId, slugifyKey, uniqueKey } from "./ids";

export type Selection =
  | { kind: "block"; id: string }
  | { kind: "page"; id: string }
  | { kind: "ending"; id: string }
  | { kind: "design" }
  | { kind: "settings" }
  | { kind: "automations" }
  | { kind: "share" }
  | { kind: "translations" }
  | { kind: "history" }
  | { kind: "payment" }
  | null;

interface EditorState {
  def: FormDefinition | null;
  selection: Selection;
  past: FormDefinition[];
  future: FormDefinition[];
  /** Zuletzt geänderter „Bereich“ – aufeinanderfolgende Tipp-Änderungen werden zu einem Undo-Schritt. */
  lastScope: string | null;
  lastChangeAt: number;
  dirty: boolean;
  /** Kurz hervorgehobene Blöcke (z. B. nach einer KI-Änderung). */
  highlight: string[];
  flash: (ids: string[]) => void;

  load: (def: FormDefinition) => void;
  select: (s: Selection) => void;
  /** Ändert die Definition; `scope` bündelt Tipp-Serien (z. B. `label:abc`) zu einem Undo-Schritt. */
  change: (fn: (d: Draft<FormDefinition>) => void, scope?: string) => void;
  undo: () => void;
  redo: () => void;
  markSaved: () => void;
}

const COALESCE_MS = 800;
const HISTORY_LIMIT = 100;

export const useEditor = create<EditorState>((set, get) => ({
  def: null,
  selection: null,
  past: [],
  future: [],
  lastScope: null,
  lastChangeAt: 0,
  dirty: false,
  highlight: [],
  flash: (ids) => {
    set({ highlight: ids });
    setTimeout(() => get().highlight === ids && set({ highlight: [] }), 8000);
  },

  load: (def) => set({ def, past: [], future: [], selection: null, dirty: false, lastScope: null }),
  select: (selection) => set({ selection }),

  change: (fn, scope) => {
    const { def, past, lastScope, lastChangeAt } = get();
    if (!def) return;
    const next = produce(def, fn);
    if (next === def) return;
    const now = Date.now();
    const coalesce = scope !== undefined && scope === lastScope && now - lastChangeAt < COALESCE_MS;
    set({
      def: next,
      past: coalesce ? past : [...past.slice(-HISTORY_LIMIT + 1), def],
      future: [],
      lastScope: scope ?? null,
      lastChangeAt: now,
      dirty: true,
    });
  },

  undo: () => {
    const { def, past, future } = get();
    const prev = past[past.length - 1];
    if (!def || !prev) return;
    set({ def: prev, past: past.slice(0, -1), future: [def, ...future], dirty: true, lastScope: null });
  },

  redo: () => {
    const { def, past, future } = get();
    const next = future[0];
    if (!def || !next) return;
    set({ def: next, past: [...past, def], future: future.slice(1), dirty: true, lastScope: null });
  },

  markSaved: () => set({ dirty: false }),
}));

/* ------------------------------------------------------------------ */
/* Abfragen und Operationen auf der Definition                          */
/* ------------------------------------------------------------------ */

export function locate(def: FormDefinition, blockId: string): { pageIndex: number; blockIndex: number } | null {
  for (let p = 0; p < def.pages.length; p++) {
    const b = def.pages[p]!.blocks.findIndex((x) => x.id === blockId);
    if (b >= 0) return { pageIndex: p, blockIndex: b };
  }
  return null;
}

export function allKeys(def: FormDefinition, exceptId?: string): Set<string> {
  const keys = new Set<string>();
  for (const p of def.pages) for (const b of p.blocks) if (isField(b) && b.id !== exceptId) keys.add(b.key);
  return keys;
}

/** Auto-Keys folgen dem Label, bis jemand den Key bewusst ändert. */
export function isAutoKey(key: string, label: string): boolean {
  return key === "feld" || /^feld_\d+$/.test(key) || key === slugifyKey(label) || new RegExp(`^${slugifyKey(label)}_\\d+$`).test(key);
}

export const ops = {
  insertBlock(d: Draft<FormDefinition>, block: Block, pageIndex: number, index: number) {
    const page = d.pages[pageIndex]!;
    if (isField(block)) block.key = uniqueKey(slugifyKey(block.label), allKeys(d as FormDefinition));
    page.blocks.splice(index, 0, block as Draft<Block>);
  },

  setLabel(d: Draft<FormDefinition>, blockId: string, label: string) {
    const loc = locate(d as FormDefinition, blockId);
    if (!loc) return;
    const block = d.pages[loc.pageIndex]!.blocks[loc.blockIndex]!;
    if (!isField(block as Block)) return;
    const f = block as Draft<Extract<Block, { key: string }>>;
    if (isAutoKey(f.key, f.label)) f.key = uniqueKey(slugifyKey(label), allKeys(d as FormDefinition, blockId));
    f.label = label;
  },

  removeBlock(d: Draft<FormDefinition>, blockId: string) {
    const loc = locate(d as FormDefinition, blockId);
    if (loc) d.pages[loc.pageIndex]!.blocks.splice(loc.blockIndex, 1);
  },

  duplicateBlock(d: Draft<FormDefinition>, blockId: string): string | null {
    const loc = locate(d as FormDefinition, blockId);
    if (!loc) return null;
    const original = JSON.parse(JSON.stringify(d.pages[loc.pageIndex]!.blocks[loc.blockIndex])) as Block;
    const copy = { ...original, id: shortId() } as Block;
    if ("choices" in copy) copy.choices = copy.choices.map((c) => ({ ...c, id: shortId(8) }));
    if (copy.type === "group") copy.fields = copy.fields.map((s) => ({ ...s, id: shortId(), ...("choices" in s ? { choices: s.choices.map((c) => ({ ...c, id: shortId(8) })) } : {}) }) as typeof s);
    if (isField(copy)) copy.key = uniqueKey(copy.key.replace(/_\d+$/, ""), allKeys(d as FormDefinition));
    d.pages[loc.pageIndex]!.blocks.splice(loc.blockIndex + 1, 0, copy as Draft<Block>);
    return copy.id;
  },

  /** Verschiebt einen Block an eine Position (auch seitenübergreifend). */
  moveBlock(d: Draft<FormDefinition>, blockId: string, toPage: number, toIndex: number) {
    const loc = locate(d as FormDefinition, blockId);
    if (!loc) return;
    const [block] = d.pages[loc.pageIndex]!.blocks.splice(loc.blockIndex, 1);
    const adjusted = loc.pageIndex === toPage && loc.blockIndex < toIndex ? toIndex - 1 : toIndex;
    d.pages[toPage]!.blocks.splice(Math.max(0, Math.min(adjusted, d.pages[toPage]!.blocks.length)), 0, block!);
  },

  addPage(d: Draft<FormDefinition>, afterIndex: number): string {
    const page: Page = { id: shortId(), title: uiText("Seite {0}", d.pages.length + 1), blocks: [], rules: [] };
    d.pages.splice(afterIndex + 1, 0, page as Draft<Page>);
    return page.id;
  },

  removePage(d: Draft<FormDefinition>, pageId: string) {
    if (d.pages.length <= 1) return;
    const i = d.pages.findIndex((p) => p.id === pageId);
    if (i < 0) return;
    const [removed] = d.pages.splice(i, 1);
    // Inhalte nicht verlieren: an die vorherige (oder nächste) Seite anhängen.
    const target = d.pages[Math.max(0, i - 1)]!;
    target.blocks.push(...removed!.blocks);
  },

  addEnding(d: Draft<FormDefinition>): string {
    const ending: Ending = { id: shortId(), title: uiText("Danke!") };
    d.endings.push(ending as Draft<Ending>);
    return ending.id;
  },

  removeEnding(d: Draft<FormDefinition>, endingId: string) {
    if (d.endings.length <= 1) return;
    d.endings = d.endings.filter((e) => e.id !== endingId);
    if (d.defaultEndingId === endingId) delete d.defaultEndingId;
  },
};
