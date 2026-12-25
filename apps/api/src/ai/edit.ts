import { uiText, uiRegion } from "../uiLanguage";
import { type Block, type FormDefinition, isField } from "@fobu/schema";
import { lintForm, translatableTexts } from "@fobu/engine";
import type { AiClient } from "./client";
import { SPEC_SCHEMA, type SpecField, specToDefinition } from "./generate";
import { parseDefinition } from "../services";

/*
 * KI-Befehle im Editor („Füge einen Notfallkontakt hinzu“, „Übersetze ins Englische“).
 * Die KI liefert nur Operationen auf IDs; angewendet und geprüft wird hier.
 * IDs, Logik, Kontingente und Design bleiben dadurch erhalten.
 */

const fieldSchema = (SPEC_SCHEMA.properties.pages.items.properties.fields as { items: Record<string, unknown> }).items;

const OPS_SCHEMA = {
  type: "object",
  required: ["summary", "operations"],
  properties: {
    summary: { type: "string", description: "Describe the changes in one sentence in the interface language" },
    operations: {
      type: "array",
      maxItems: 60,
      items: {
        type: "object",
        required: ["op"],
        properties: {
          op: { type: "string", enum: ["add_fields", "update_field", "remove_field", "add_page", "set_title", "translate"] },
          after_field_id: { type: "string", description: "add_fields: hinter diesem Feld einfügen" },
          page_id: { type: "string", description: "add_fields: ans Ende dieser Seite (wenn after_field_id fehlt); add_page: dahinter einfügen" },
          fields: { type: "array", items: fieldSchema, description: "add_fields/add_page: neue Felder" },
          field_id: { type: "string" },
          label: { type: "string" },
          description: { type: "string" },
          required: { type: "boolean" },
          choices: { type: "array", items: { type: "string" }, description: "update_field: neue Optionsliste (bestehende Optionen gleichen Namens bleiben erhalten)" },
          title: { type: "string", description: "set_title / add_page: Titel" },
          language: { type: "string", description: "translate: Sprachcode, z. B. en, tr, uk" },
          texts: { type: "array", items: { type: "object", required: ["path", "text"], properties: { path: { type: "string" }, text: { type: "string" } } } },
        },
      },
    },
  },
} as const;

interface Op {
  op: "add_fields" | "update_field" | "remove_field" | "add_page" | "set_title" | "translate";
  after_field_id?: string;
  page_id?: string;
  fields?: SpecField[];
  field_id?: string;
  label?: string;
  description?: string;
  required?: boolean;
  choices?: string[];
  title?: string;
  language?: string;
  texts?: Array<{ path: string; text: string }>;
}

/** Kompakte Sicht auf das Formular für die KI. */
function outline(def: FormDefinition) {
  return def.pages.map((p) => ({
    page_id: p.id,
    title: p.title ?? null,
    blocks: p.blocks.map((b) =>
      isField(b)
        ? { field_id: b.id, type: b.type, key: b.key, label: b.label, required: b.required, ...("choices" in b ? { choices: b.choices.map((c) => c.label) } : {}) }
        : { block_id: b.id, type: b.type, text: "text" in b ? b.text : undefined },
    ),
  }));
}

/** Neue Felder mit gültigen IDs und eindeutigen Keys bauen (über die Import-Logik). */
function buildBlocks(fields: SpecField[], usedKeys: Set<string>): Block[] {
  const tmp = specToDefinition({ title: "x", pages: [{ fields }], ending: { title: "x" } });
  const blocks = tmp.pages.flatMap((p) => p.blocks);
  for (const b of blocks) {
    if (!isField(b)) continue;
    let k = b.key;
    for (let i = 2; usedKeys.has(k); i++) k = `${b.key}_${i}`;
    b.key = k;
    usedKeys.add(k);
  }
  return blocks;
}

export function applyOperations(def: FormDefinition, ops: Op[]): { definition: FormDefinition; applied: string[]; skipped: string[] } {
  const d = structuredClone(def);
  const applied: string[] = [];
  const skipped: string[] = [];
  const usedKeys = new Set(d.pages.flatMap((p) => p.blocks.filter(isField).map((b) => b.key)));
  const locate = (id: string) => {
    for (const p of d.pages) {
      const i = p.blocks.findIndex((b) => b.id === id);
      if (i >= 0) return { page: p, index: i };
    }
    return null;
  };

  for (const o of ops) {
    switch (o.op) {
      case "set_title":
        if (o.title?.trim()) (d.title = o.title.trim().slice(0, 200), applied.push(uiText("Titel: „{0}“", d.title)));
        break;
      case "add_fields": {
        const blocks = buildBlocks(o.fields ?? [], usedKeys);
        if (!blocks.length) break;
        const at = o.after_field_id ? locate(o.after_field_id) : null;
        const page = at?.page ?? d.pages.find((p) => p.id === o.page_id) ?? d.pages.at(-1)!;
        page.blocks.splice(at ? at.index + 1 : page.blocks.length, 0, ...blocks);
        applied.push(uiText("{0} neue Frage(n)", blocks.length));
        break;
      }
      case "add_page": {
        const blocks = buildBlocks(o.fields ?? [], usedKeys);
        const idx = o.page_id ? d.pages.findIndex((p) => p.id === o.page_id) : d.pages.length - 1;
        d.pages.splice(idx + 1, 0, { id: `p_${Math.random().toString(36).slice(2, 10)}`, ...(o.title ? { title: o.title } : {}), blocks, rules: [] });
        applied.push(uiText("Neue Seite{0}", o.title ? uiText(" „{0}“", o.title) : ""));
        break;
      }
      case "remove_field": {
        const at = o.field_id ? locate(o.field_id) : null;
        if (!at) {
          skipped.push(uiText("Feld {0} nicht gefunden", o.field_id));
          break;
        }
        const [b] = at.page.blocks.splice(at.index, 1);
        applied.push(uiText("Entfernt: „{0}“", isField(b!) ? b.label : b!.type));
        break;
      }
      case "update_field": {
        const at = o.field_id ? locate(o.field_id) : null;
        const b = at ? at.page.blocks[at.index]! : null;
        if (!b || !isField(b)) {
          skipped.push(uiText("Feld {0} nicht gefunden", o.field_id));
          break;
        }
        if (o.label?.trim()) b.label = o.label.trim();
        if (o.description !== undefined) {
          if (o.description.trim()) b.description = o.description.trim();
          else delete b.description;
        }
        if (typeof o.required === "boolean") b.required = o.required;
        if (o.choices?.length && "choices" in b) {
          // Gleichnamige Optionen behalten ihre ID (Antworten, Kontingente, Logik bleiben gültig).
          b.choices = o.choices
            .map((l) => l.trim())
            .filter(Boolean)
            .map((l) => b.choices.find((c) => c.label === l) ?? { id: `c_${Math.random().toString(36).slice(2, 10)}`, label: l });
        }
        applied.push(uiText("Geändert: „{0}“", b.label));
        break;
      }
      case "translate": {
        const lang = o.language?.trim().toLowerCase().slice(0, 10);
        if (!lang || lang === d.settings.language) break;
        const valid = new Set(translatableTexts(d).map((t) => t.path));
        const tr = (d.translations[lang] ??= {});
        let n = 0;
        for (const t of o.texts ?? []) if (valid.has(t.path) && t.text.trim()) (tr[t.path] = t.text.trim(), n++);
        if (!d.settings.languages.includes(lang)) d.settings.languages.push(lang);
        applied.push(uiText("{0} Texte übersetzt ({1})", n, lang));
        break;
      }
    }
  }
  // Komplette Prüfung wie beim Speichern – nichts Kaputtes landet im Editor.
  return { definition: parseDefinition(d), applied, skipped };
}

const SYSTEM = `Du bearbeitest ein bestehendes Online-Formular nach einer Anweisung. Antworte ausschließlich über das Werkzeug mit Operationen.
Regeln:
- Ändere nur, was verlangt ist. Verwende die vorhandenen IDs (field_id, page_id) aus der Übersicht.
- Neue Fragen auf Deutsch, Du-Form, kurz; sinnvoll platzieren (after_field_id).
- Optionslisten bei update_field vollständig angeben; bestehende Optionen unverändert weiterführen, wenn sie bleiben sollen.
- Übersetzen: translate mit den angegebenen Pfaden und vollständigen Übersetzungen; Platzhalter wie {{field:x}} unverändert lassen.
- Kann etwas nicht umgesetzt werden (z. B. Logik, Design), erkläre es kurz in summary und liefere keine Operation dafür.`;

export async function editWithAi(ai: AiClient, def: FormDefinition, instruction: string) {
  const wantsTranslation = /übersetz|translat|englisch|türkisch|ukrainisch|arabisch|französisch|sprache/i.test(instruction);
  const texts = wantsTranslation ? translatableTexts(def).map((t) => ({ path: t.path, text: t.source })) : undefined;
  const res = await ai.tool<{ summary: string; operations: Op[] }>({
    system: SYSTEM.replace("auf Deutsch, Du-Form", def.settings.language === "en" ? "auf Englisch" : "auf Deutsch, Du-Form") + (uiRegion() === "en-GB" ? " Write the summary in English." : " Zusammenfassung auf Deutsch."),
    user: `Anweisung: ${instruction}\n\nFormular „${def.title}“ (Übersicht):\n${JSON.stringify(outline(def))}${texts ? `\n\nÜbersetzbare Texte (Pfad → Text):\n${JSON.stringify(texts)}` : ""}`,
    toolName: "formular_aendern",
    description: "Wendet Änderungen auf das Formular an.",
    schema: OPS_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: 8000,
  });
  const out = applyOperations(def, res.operations ?? []);
  return { ...out, summary: String(res.summary ?? "").slice(0, 500), issues: lintForm(out.definition) };
}
