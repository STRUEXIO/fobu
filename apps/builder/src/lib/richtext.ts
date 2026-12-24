import { richTextToHtml } from "@fobu/engine";

/**
 * Brücke zwischen dem Formular-Markdown (gespeichert, @fobu/engine) und dem WYSIWYG-Editor (TipTap/ProseMirror).
 * Gespeichert wird weiter Markdown: sicher, übersetzbar, mit {{Platzhaltern}}, rückwärtskompatibel.
 */

const PH = /\{\{\s*(field|var|hidden)\s*:\s*([a-z][a-z0-9_]*)\s*(?:\|([^}<]*))?\}\}/g;

/** Markdown → HTML für den Editor; Platzhalter im Text werden zu Bausteinen (`span[data-ph]`), Links bleiben unberührt. */
export const markdownToEditorHtml = (md: string) =>
  richTextToHtml(md)
    .split(/(<[^>]*>)/)
    .map((part) => (part.startsWith("<") ? part : part.replace(PH, (_m, scope: string, name: string, fb?: string) => `<span data-ph="${scope}:${name}${fb?.trim() ? `|${fb.trim().replace(/"/g, "&quot;")}` : ""}"></span>`)))
    .join("");

interface PMMark {
  type: string;
  attrs?: Record<string, unknown>;
}
export interface PMNode {
  type: string;
  text?: string;
  marks?: PMMark[];
  attrs?: Record<string, unknown>;
  content?: PMNode[];
}

const ORDER = ["link", "bold", "italic", "strike"] as const;
type MarkKey = string; // „bold“ oder „link:https://…“

const isWord = (ch: string | undefined) => !!ch && /[\p{L}\p{N}]/u.test(ch);

/** Sonderzeichen escapen – Platzhalter {{…}} und Unterstriche mitten im Wort bleiben unangetastet. */
export function escapeText(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s.startsWith("{{", i)) {
      const end = s.indexOf("}}", i + 2);
      if (end > 0) {
        out += s.slice(i, end + 2);
        i = end + 1;
        continue;
      }
    }
    const ch = s[i]!;
    if ("\\*~[]".includes(ch) || (ch === "_" && !(isWord(s[i - 1]) && isWord(s[i + 1])))) out += `\\${ch}`;
    else out += ch;
  }
  return out;
}

const keyOf = (m: PMMark): MarkKey | null => (m.type === "link" ? `link:${String(m.attrs?.href ?? "")}` : (ORDER as readonly string[]).includes(m.type) ? m.type : null);
const rank = (k: MarkKey) => ORDER.indexOf(k.startsWith("link:") ? "link" : (k as (typeof ORDER)[number]));
const open = (k: MarkKey) => (k.startsWith("link:") ? "[" : k === "bold" ? "**" : k === "italic" ? "_" : "~~");
const close = (k: MarkKey) => (k.startsWith("link:") ? `](${k.slice(5).replace(/\s/g, "%20").replace(/\)/g, "%29")})` : open(k));

/** Inline-Inhalt eines Absatzes → Markdown. Leerraum wird aus Auszeichnungen herausgezogen („**a **“ ist kein Fett). */
function inlineToMarkdown(nodes: PMNode[]): string {
  let out = "";
  let active: MarkKey[] = [];
  let pend = "";
  for (const n of nodes) {
    const text =
      n.type === "hardBreak"
        ? "\n"
        : n.type === "placeholder"
          ? `{{${String(n.attrs?.scope ?? "field")}:${String(n.attrs?.name ?? "")}${n.attrs?.fallback ? `|${String(n.attrs.fallback)}` : ""}}}`
          : (n.text ?? "");
    if (!text) continue;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
    const [, lead, core, trail] = m as unknown as [string, string, string, string];
    if (!core) {
      pend += text;
      continue;
    }
    const target = (n.marks ?? [])
      .map(keyOf)
      .filter((k): k is MarkKey => !!k)
      .sort((a, b) => rank(a) - rank(b));
    let k = 0;
    while (k < active.length && k < target.length && active[k] === target[k]) k++;
    for (let i = active.length - 1; i >= k; i--) out += close(active[i]!);
    out += pend + lead;
    pend = "";
    for (let i = k; i < target.length; i++) out += open(target[i]!);
    out += escapeText(core);
    pend = trail;
    active = target;
  }
  for (let i = active.length - 1; i >= 0; i--) out += close(active[i]!);
  return out + pend;
}

/** Zeilen, die wie Listen aussehen, aber keine sind, escapen. */
const guardLines = (s: string) =>
  s
    .split("\n")
    .map((l) => l.replace(/^(\s*)([-*+•])(\s)/, "$1\\$2$3").replace(/^(\s*)(\d{1,4})([.)])(\s)/, "$1$2\\$3$4"))
    .join("\n");

/** Listenpunkte (verschachtelte Listen werden flach angehängt – das Formular-Markdown kennt keine Ebenen). */
function listItems(list: PMNode, out: string[]) {
  for (const item of list.content ?? []) {
    let parts: string[] = [];
    const flush = () => {
      const s = parts.join("\n").trim();
      if (s) out.push(s.replace(/\n/g, "\n  "));
      parts = [];
    };
    for (const child of item.content ?? []) {
      if (child.type === "bulletList" || child.type === "orderedList") {
        flush();
        listItems(child, out);
      } else parts.push(guardLines(inlineToMarkdown(child.content ?? [])));
    }
    flush();
  }
}

/** ProseMirror-Dokument (editor.getJSON()) → Formular-Markdown. */
export function editorJsonToMarkdown(doc: PMNode): string {
  const blocks: string[] = [];
  for (const node of doc.content ?? []) {
    if (node.type === "paragraph") {
      const s = guardLines(inlineToMarkdown(node.content ?? []));
      if (s.trim()) blocks.push(s);
    } else if (node.type === "bulletList" || node.type === "orderedList") {
      const items: string[] = [];
      listItems(node, items);
      const start = Number(node.attrs?.start ?? 1) || 1;
      blocks.push(items.map((it, i) => `${node.type === "bulletList" ? "-" : `${start + i}.`} ${it}`).join("\n"));
    }
  }
  return blocks.join("\n\n");
}
