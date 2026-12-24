import { type Block, isField } from "@fobu/schema";
import { shortId, uniqueKey } from "./ids";

/** Alle Feld-IDs, auf die eine Bedingung verweist. */
function referencedFields(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) for (const n of node) referencedFields(n, out);
  else if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (o.kind === "field" && typeof o.fieldId === "string") out.add(o.fieldId);
    for (const v of Object.values(o)) referencedFields(v, out);
  }
  return out;
}

/**
 * Baustein zum Einfügen vorbereiten: neue IDs (Blöcke, Optionen, Gruppenfelder), interne
 * Verweise mitziehen, eindeutige Keys. Bedingungen auf Fragen außerhalb des Bausteins entfallen –
 * der Baustein ist eine Kopie und kennt das Zielformular nicht.
 */
export function prepareSnippet(blocks: Block[], existingKeys: Set<string>): { blocks: Block[]; droppedConditions: number } {
  const ids = new Map<string, string>();
  const remember = (old: string, len?: number) => {
    const n = shortId(len);
    ids.set(old, n);
    return n;
  };
  for (const b of blocks) {
    remember(b.id);
    if ("choices" in b && Array.isArray(b.choices)) for (const c of b.choices) remember(c.id, 8);
    if (b.type === "group")
      for (const s of b.fields) {
        remember(s.id);
        if ("choices" in s && Array.isArray(s.choices)) for (const c of s.choices) remember(c.id, 8);
      }
  }
  // IDs sind kurze, zufällige Zeichenketten – als JSON-Strings eindeutig ersetzbar.
  let json = JSON.stringify(blocks);
  for (const [from, to] of ids) json = json.split(JSON.stringify(from)).join(JSON.stringify(to));
  const out = JSON.parse(json) as Block[];
  const own = new Set(ids.values());
  let droppedConditions = 0;
  const keys = new Set(existingKeys);
  for (const b of out) {
    if (b.visibleIf && [...referencedFields(b.visibleIf)].some((id) => !own.has(id))) {
      delete b.visibleIf;
      droppedConditions++;
    }
    if (isField(b)) {
      b.key = uniqueKey(b.key, keys);
      keys.add(b.key);
    }
  }
  return { blocks: out, droppedConditions };
}
