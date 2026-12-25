import { uiText } from "./uiLanguage";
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
const blockName = (b: Block) => (isField(b) ? `„${plain(b.label) || b.key}“` : b.type === "heading" ? uiText("Überschrift „{0}“", plain((b as { text?: string }).text)) : uiText("Inhaltsblock ({0})", b.type));

const SETTING_LABELS: Record<string, string> = {
  mode: "Darstellungsmodus",
  get language() { return uiText("Sprache"); },
  get showProgress() { return uiText("Fortschrittsanzeige"); },
  get allowBack() { return uiText("Zurück-Navigation"); },
  get savePartial() { return uiText("Entwurf im Browser"); },
  get collectPartials() { return uiText("Abbruchanalyse"); },
  get anonymous() { return uiText("Anonym"); },
  get limitOnePer() { return uiText("Mehrfach ausfüllen"); },
  get uniqueFieldId() { return uiText("Duplikatschutz"); },
  get closesAt() { return uiText("Schließt am"); },
  get opensAt() { return uiText("Öffnet am"); },
  get maxSubmissions() { return uiText("Antwortlimit"); },
  get retentionDays() { return uiText("Löschfrist"); },
  get languages() { return uiText("Weitere Sprachen"); },
  get showBranding() { return uiText("Fobu-Hinweis"); },
  get closedMessage() { return uiText("Text bei geschlossenem Formular"); },
  get reviewBeforeSubmit() { return uiText("Prüfen vor dem Absenden"); },
  get showDuration() { return uiText("Geschätzte Dauer"); },
};

/**
 * Was hat sich zwischen `prev` (z. B. veröffentlichte Version) und `next` (Entwurf) geändert?
 * Bewusst inhaltlich formuliert – für Menschen, nicht als technischer JSON-Diff.
 */
export function diffDefinitions(prev: FormDefinition, next: FormDefinition): DefinitionChange[] {
  const out: DefinitionChange[] = [];
  if (prev.title !== next.title) out.push({ kind: "changed", area: "content", text: uiText("Titel: „{0}“ → „{1}“", plain(prev.title), plain(next.title)) });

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
      out.push({ kind: "added", area: "content", ref: id, text: uiText("Neu: {0}", blockName(block)) });
      continue;
    }
    const o = old.block;
    if (isField(block) && isField(o)) {
      if (plain(o.label) !== plain(block.label)) out.push({ kind: "changed", area: "content", ref: id, text: uiText("Frage umbenannt: {0} → {1}", blockName(o), blockName(block)) });
      if (!!o.required !== !!block.required) out.push({ kind: "changed", area: "content", ref: id, text: uiText("{0} ist jetzt {1}", blockName(block), block.required ? uiText("Pflichtfeld") : uiText("optional")) });
      if (o.type !== block.type) out.push({ kind: "changed", area: "content", ref: id, text: uiText("{0}: Feldtyp {1} → {2}", blockName(block), o.type, block.type) });
      if ("choices" in o && "choices" in block) {
        const oldIds = new Set(o.choices.map((c) => c.id));
        const newIds = new Set(block.choices.map((c) => c.id));
        const added = block.choices.filter((c) => !oldIds.has(c.id)).map((c) => `„${c.label}“`);
        const removed = o.choices.filter((c) => !newIds.has(c.id)).map((c) => `„${c.label}“`);
        if (added.length) out.push({ kind: "changed", area: "content", ref: id, text: uiText("{0}: Option(en) {1} hinzugefügt", blockName(block), added.join(", ")) });
        if (removed.length) out.push({ kind: "changed", area: "content", ref: id, text: uiText("{0}: Option(en) {1} entfernt", blockName(block), removed.join(", ")) });
        const cap = block.choices.filter((c) => oldIds.has(c.id) && o.choices.find((x) => x.id === c.id)?.capacity !== c.capacity);
        for (const c of cap) out.push({ kind: "changed", area: "settings", ref: id, text: uiText("{0}: Plätze für „{1}“ {2} → {3}", blockName(block), c.label, o.choices.find((x) => x.id === c.id)?.capacity ?? "unbegrenzt", c.capacity ?? "unbegrenzt") });
      }
      if (!same(o.visibleIf, block.visibleIf)) out.push({ kind: "changed", area: "logic", ref: id, text: uiText("{0}: Sichtbarkeitsbedingung geändert", blockName(block)) });
      const rest = (x: Record<string, unknown>) => {
        const { label: _l, required: _r, type: _t, choices: _c, visibleIf: _v, ...r } = x;
        return r;
      };
      if (!same(rest(o as never), rest(block as never)) && !out.some((c) => c.ref === id)) out.push({ kind: "changed", area: "content", ref: id, text: uiText("{0}: Einstellungen geändert", blockName(block)) });
    } else if (!same(o, block)) {
      out.push({ kind: "changed", area: "content", ref: id, text: uiText("{0} geändert", blockName(block)) });
    }
    if (old.page !== b.get(id)!.page) out.push({ kind: "moved", area: "content", ref: id, text: uiText("{0} auf Seite {1} verschoben", blockName(block), b.get(id)!.page + 1) });
  }
  for (const [id, { block }] of a) if (!b.has(id)) out.push({ kind: "removed", area: "content", ref: id, text: uiText("Entfernt: {0} – bisherige Antworten bleiben erhalten", blockName(block)) });

  // Reihenfolge innerhalb gleicher Seiten (nur melden, wenn sonst nichts zum Block gemeldet wurde)
  const order = (d: FormDefinition) => d.pages.map((p) => p.blocks.map((x) => x.id).join(","));
  if (!same(order(prev), order(next)) && !out.some((c) => c.kind === "added" || c.kind === "removed" || c.kind === "moved")) {
    out.push({ kind: "moved", area: "content", text: uiText("Reihenfolge der Fragen geändert") });
  }

  if (prev.pages.length !== next.pages.length) out.push({ kind: "changed", area: "content", text: uiText("Seiten: {0} → {1}", prev.pages.length, next.pages.length) });
  const rules = (d: FormDefinition) => d.pages.map((p) => ({ id: p.id, rules: p.rules }));
  if (!same(rules(prev), rules(next))) out.push({ kind: "changed", area: "logic", text: uiText("Sprungregeln zwischen Seiten geändert") });
  if (!same(prev.variables, next.variables) || !same(prev.scoring, next.scoring)) out.push({ kind: "changed", area: "logic", text: uiText("Variablen oder Punktwertung geändert") });
  if (!same(prev.hiddenFields, next.hiddenFields)) out.push({ kind: "changed", area: "settings", text: uiText("URL-Parameter (Hidden Fields) geändert") });

  const ea = new Map(prev.endings.map((e) => [e.id, e]));
  const eb = new Map(next.endings.map((e) => [e.id, e]));
  for (const [id, e] of eb) {
    const o = ea.get(id);
    if (!o) out.push({ kind: "added", area: "endings", ref: id, text: uiText("Neue Endseite „{0}“", plain(e.title)) });
    else if (!same(o, e)) out.push({ kind: "changed", area: "endings", ref: id, text: uiText("Endseite „{0}“ geändert", plain(e.title)) });
  }
  for (const [id, e] of ea) if (!eb.has(id)) out.push({ kind: "removed", area: "endings", ref: id, text: uiText("Endseite „{0}“ entfernt", plain(e.title)) });

  for (const key of Object.keys({ ...prev.settings, ...next.settings }) as Array<keyof FormDefinition["settings"]>) {
    if (!same(prev.settings[key], next.settings[key])) {
      const fmt = (v: unknown) => (v === undefined || v === null || v === "" ? "–" : typeof v === "boolean" ? (v ? "an" : uiText("aus")) : typeof v === "object" ? "angepasst" : String(v));
      out.push({ kind: "changed", area: "settings", text: `${SETTING_LABELS[key] ?? key}: ${fmt(prev.settings[key])} → ${fmt(next.settings[key])}` });
    }
  }
  if (!same(prev.theme, next.theme)) out.push({ kind: "changed", area: "design", text: uiText("Gestaltung geändert") });
  if (!same(prev.translations, next.translations)) out.push({ kind: "changed", area: "translations", text: uiText("Übersetzungen geändert") });
  return out;
}
