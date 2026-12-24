import { type Block, type FormDefinition, isField } from "@fobu/schema";

/** Eine verständliche Änderung zwischen zwei Fassungen eines Formulars. */
export interface DefinitionChange {
  kind: "added" | "removed" | "changed" | "moved";
  /** Bereich für die Gruppierung im Veröffentlichungsdialog. */
  area: "content" | "logic" | "design" | "settings" | "endings" | "translations";
  /** Bezug (Feld-/Seiten-/Endseiten-ID) – für Sprünge in den Editor. */
  ref?: string;
  text: string;
}

const plain = (s: string | undefined) => (s ?? "").replace(/\{\{[^}]*\}\}/g, "…").replace(/\*\*|\*/g, "").trim();
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const blockName = (b: Block) => (isField(b) ? `„${plain(b.label) || b.key}“` : b.type === "heading" ? `Überschrift „${plain((b as { text?: string }).text)}“` : `Inhaltsblock (${b.type})`);

const SETTING_LABELS: Record<string, string> = {
  mode: "Darstellungsmodus",
  language: "Sprache",
  showProgress: "Fortschrittsanzeige",
  allowBack: "Zurück-Navigation",
  savePartial: "Entwurf im Browser",
  collectPartials: "Abbruchanalyse",
  anonymous: "Anonym",
  limitOnePer: "Mehrfach ausfüllen",
  uniqueFieldId: "Duplikatschutz",
  closesAt: "Schließt am",
  opensAt: "Öffnet am",
  maxSubmissions: "Antwortlimit",
  retentionDays: "Löschfrist",
  languages: "Weitere Sprachen",
  showBranding: "Fobu-Hinweis",
  closedMessage: "Text bei geschlossenem Formular",
  reviewBeforeSubmit: "Prüfen vor dem Absenden",
  showDuration: "Geschätzte Dauer",
};

/**
 * Was hat sich zwischen `prev` (z. B. veröffentlichte Version) und `next` (Entwurf) geändert?
 * Bewusst inhaltlich formuliert – für Menschen, nicht als technischer JSON-Diff.
 */
export function diffDefinitions(prev: FormDefinition, next: FormDefinition): DefinitionChange[] {
  const out: DefinitionChange[] = [];
  if (prev.title !== next.title) out.push({ kind: "changed", area: "content", text: `Titel: „${plain(prev.title)}“ → „${plain(next.title)}“` });

  const blocksOf = (d: FormDefinition) => {
    const m = new Map<string, { block: Block; page: number; index: number }>();
    d.pages.forEach((p, pi) => p.blocks.forEach((b, bi) => m.set(b.id, { block: b, page: pi, index: bi })));
    return m;
  };
  const a = blocksOf(prev);
  const b = blocksOf(next);

  for (const [id, { block }] of b) {
    const old = a.get(id);
    if (!old) {
      out.push({ kind: "added", area: "content", ref: id, text: `Neu: ${blockName(block)}` });
      continue;
    }
    const o = old.block;
    if (isField(block) && isField(o)) {
      if (plain(o.label) !== plain(block.label)) out.push({ kind: "changed", area: "content", ref: id, text: `Frage umbenannt: ${blockName(o)} → ${blockName(block)}` });
      if (!!o.required !== !!block.required) out.push({ kind: "changed", area: "content", ref: id, text: `${blockName(block)} ist jetzt ${block.required ? "Pflichtfeld" : "optional"}` });
      if (o.type !== block.type) out.push({ kind: "changed", area: "content", ref: id, text: `${blockName(block)}: Feldtyp ${o.type} → ${block.type}` });
      if ("choices" in o && "choices" in block) {
        const oldIds = new Set(o.choices.map((c) => c.id));
        const newIds = new Set(block.choices.map((c) => c.id));
        const added = block.choices.filter((c) => !oldIds.has(c.id)).map((c) => `„${c.label}“`);
        const removed = o.choices.filter((c) => !newIds.has(c.id)).map((c) => `„${c.label}“`);
        if (added.length) out.push({ kind: "changed", area: "content", ref: id, text: `${blockName(block)}: Option(en) ${added.join(", ")} hinzugefügt` });
        if (removed.length) out.push({ kind: "changed", area: "content", ref: id, text: `${blockName(block)}: Option(en) ${removed.join(", ")} entfernt` });
        const cap = block.choices.filter((c) => oldIds.has(c.id) && o.choices.find((x) => x.id === c.id)?.capacity !== c.capacity);
        for (const c of cap) out.push({ kind: "changed", area: "settings", ref: id, text: `${blockName(block)}: Plätze für „${c.label}“ ${o.choices.find((x) => x.id === c.id)?.capacity ?? "unbegrenzt"} → ${c.capacity ?? "unbegrenzt"}` });
      }
      if (!same(o.visibleIf, block.visibleIf)) out.push({ kind: "changed", area: "logic", ref: id, text: `${blockName(block)}: Sichtbarkeitsbedingung geändert` });
      const rest = (x: Record<string, unknown>) => {
        const { label: _l, required: _r, type: _t, choices: _c, visibleIf: _v, ...r } = x;
        return r;
      };
      if (!same(rest(o as never), rest(block as never)) && !out.some((c) => c.ref === id)) out.push({ kind: "changed", area: "content", ref: id, text: `${blockName(block)}: Einstellungen geändert` });
    } else if (!same(o, block)) {
      out.push({ kind: "changed", area: "content", ref: id, text: `${blockName(block)} geändert` });
    }
    if (old.page !== b.get(id)!.page) out.push({ kind: "moved", area: "content", ref: id, text: `${blockName(block)} auf Seite ${b.get(id)!.page + 1} verschoben` });
  }
  for (const [id, { block }] of a) if (!b.has(id)) out.push({ kind: "removed", area: "content", ref: id, text: `Entfernt: ${blockName(block)} – bisherige Antworten bleiben erhalten` });

  // Reihenfolge innerhalb gleicher Seiten (nur melden, wenn sonst nichts zum Block gemeldet wurde)
  const order = (d: FormDefinition) => d.pages.map((p) => p.blocks.map((x) => x.id).join(","));
  if (!same(order(prev), order(next)) && !out.some((c) => c.kind === "added" || c.kind === "removed" || c.kind === "moved")) {
    out.push({ kind: "moved", area: "content", text: "Reihenfolge der Fragen geändert" });
  }

  if (prev.pages.length !== next.pages.length) out.push({ kind: "changed", area: "content", text: `Seiten: ${prev.pages.length} → ${next.pages.length}` });
  const rules = (d: FormDefinition) => d.pages.map((p) => ({ id: p.id, rules: p.rules }));
  if (!same(rules(prev), rules(next))) out.push({ kind: "changed", area: "logic", text: "Sprungregeln zwischen Seiten geändert" });
  if (!same(prev.variables, next.variables) || !same(prev.scoring, next.scoring)) out.push({ kind: "changed", area: "logic", text: "Variablen oder Punktwertung geändert" });
  if (!same(prev.hiddenFields, next.hiddenFields)) out.push({ kind: "changed", area: "settings", text: "URL-Parameter (Hidden Fields) geändert" });

  const ea = new Map(prev.endings.map((e) => [e.id, e]));
  const eb = new Map(next.endings.map((e) => [e.id, e]));
  for (const [id, e] of eb) {
    const o = ea.get(id);
    if (!o) out.push({ kind: "added", area: "endings", ref: id, text: `Neue Endseite „${plain(e.title)}“` });
    else if (!same(o, e)) out.push({ kind: "changed", area: "endings", ref: id, text: `Endseite „${plain(e.title)}“ geändert` });
  }
  for (const [id, e] of ea) if (!eb.has(id)) out.push({ kind: "removed", area: "endings", ref: id, text: `Endseite „${plain(e.title)}“ entfernt` });

  for (const key of Object.keys({ ...prev.settings, ...next.settings }) as Array<keyof FormDefinition["settings"]>) {
    if (!same(prev.settings[key], next.settings[key])) {
      const fmt = (v: unknown) => (v === undefined || v === null || v === "" ? "–" : typeof v === "boolean" ? (v ? "an" : "aus") : typeof v === "object" ? "angepasst" : String(v));
      out.push({ kind: "changed", area: "settings", text: `${SETTING_LABELS[key] ?? key}: ${fmt(prev.settings[key])} → ${fmt(next.settings[key])}` });
    }
  }
  if (!same(prev.theme, next.theme)) out.push({ kind: "changed", area: "design", text: "Gestaltung geändert" });
  if (!same(prev.translations, next.translations)) out.push({ kind: "changed", area: "translations", text: "Übersetzungen geändert" });
  return out;
}
