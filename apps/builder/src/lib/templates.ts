import { bundledTemplates, type Example } from "@fobu/examples";
import type { CardPreview } from "./api";

export type Template = Example;
import { uiRegion } from "./editorLanguage";

export function builtins() {
  return bundledTemplates(uiRegion());
}

/** Kartenvorschau direkt aus der Vorlage berechnen (wie im Server). */
export function templatePreview(t: Template): CardPreview {
  const d = t.input as unknown as {
    description?: string;
    settings?: { mode?: string };
    theme?: { colors?: Record<string, string>; background?: CardPreview["background"]; logoUrl?: string };
    pages: Array<{ blocks: Array<{ key?: string; label?: string; type?: string }> }>;
  };
  const fields = d.pages.flatMap((p) => p.blocks.filter((b) => b.key || (b.type && !["heading", "paragraph", "image", "video", "banner", "divider", "document"].includes(b.type))));
  return {
    description: d.description ?? t.description,
    mode: d.settings?.mode ?? "classic",
    colors: d.theme?.colors ?? {},
    background: d.theme?.background ?? { kind: "color" },
    logoUrl: d.theme?.logoUrl ?? null,
    questions: fields.map((b) => b.label ?? "").filter(Boolean).slice(0, 3),
    fieldCount: fields.length,
    pageCount: d.pages.length,
  };
}
