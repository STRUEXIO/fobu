import { FormDefinition } from "@fobu/schema";
import { slotLabel, localize, translatableTexts } from "@fobu/engine";
import { gallery } from "./gallery.en";
import { TEMPLATES as ALL, TEMPLATE_CATEGORIES, type Example as Template } from "./index";
export { gallery };

// Only bundled examples go through the catalogue. Never translate a user's templates.
export function englishTemplateText(text: string): string | undefined {
  // Slot dates roll forward every day. Format the local wall time without a timezone shift.
  const slot = /^(?:Mo|Di|Mi|Do|Fr|Sa|So)\.?, (\d{2})\.(\d{2})\.(\d{4}), (\d{2}:\d{2})–(\d{2}:\d{2})$/.exec(text);
  if (!slot) return Object.hasOwn(gallery, text) ? gallery[text] : undefined;
  const [, day, month, year, start, end] = slot;
  const prefix = `${year}-${month}-${day}T`;
  return slotLabel(prefix + start, prefix + end, "en-GB");
}

export function bundledTemplates(language: string) {
  if (!language.startsWith("en")) return { templates: ALL, categories: TEMPLATE_CATEGORIES };
  const en = (s: string) => englishTemplateText(s) ?? s;
  const templates: Template[] = ALL.map(t => {
    const source = FormDefinition.parse(t.input);
    const translations = Object.fromEntries(translatableTexts(source).map(({ path, source }) => [path, en(source)]));
    const input = localize({ ...source, translations: { ...source.translations, en: translations } }, "en");
    input.translations = {};
    input.settings.languages = [];
    return {
      ...t, input, title: en(t.title), description: en(t.description),
      ...(t.highlights ? { highlights: t.highlights.map(en) } : {}),
      ...(t.useCase ? { useCase: en(t.useCase) } : {}),
    };
  });
  return { templates, categories: TEMPLATE_CATEGORIES.map(([id, label]) => [id, en(label)] as const) };
}
