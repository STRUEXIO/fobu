import { uiText } from "../lib/editorLanguage";
import type { CSSProperties } from "react";
import {
  Ban,
  Calendar,
  CircleCheck,
  Clock,
  CreditCard,
  FileText,
  Flag,
  FlaskConical,
  Heart,
  Info,
  Leaf,
  Lightbulb,
  Mail,
  MapPin,
  Rocket,
  ShieldCheck,
  Sparkles,
  Star,
  TriangleAlert,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";
import { type ContentBlock, type DividerIcon, DIVIDER_ICON_LABELS, DIVIDER_ICON_NAMES, dividerLook, type FormDefinition } from "@fobu/schema";
import { Section, Segmented, TextInput, useBlockPatch } from "./controls";

/* Trennlinie: Vorschau im Formular und Einstellungen im Seitenpanel.
   Die Darstellung entspricht dem Renderer (components/Divider.tsx, .fb-divider in styles.css). */

type DividerBlock = Extract<ContentBlock, { type: "divider" }>;
type Color = DividerBlock["color"];
type LineStyle = DividerBlock["style"];

export const DIVIDER_LUCIDE: Record<DividerIcon, LucideIcon> = {
  star: Star,
  sparkles: Sparkles,
  info: Info,
  alert: TriangleAlert,
  check: CircleCheck,
  lightbulb: Lightbulb,
  heart: Heart,
  user: User,
  users: Users,
  mail: Mail,
  calendar: Calendar,
  clock: Clock,
  pin: MapPin,
  payment: CreditCard,
  shield: ShieldCheck,
  document: FileText,
  leaf: Leaf,
  flask: FlaskConical,
  rocket: Rocket,
  flag: Flag,
};

const COLOR_LABELS: Array<[Color, string]> = [
  ["neutral", uiText("Neutral")],
  ["primary", uiText("Akzentfarbe")],
  ["info", uiText("Info (Blau)")],
  ["success", uiText("Erfolg (Grün)")],
  ["warning", uiText("Hinweis (Orange)")],
  ["danger", uiText("Wichtig (Rot)")],
];
const STYLE_LABELS: Array<[LineStyle, string]> = [
  ["solid", uiText("Durchgezogen")],
  ["dashed", uiText("Gestrichelt")],
  ["dotted", uiText("Gepunktet")],
  ["double", uiText("Doppelt")],
  ["fade", uiText("Auslaufend")],
];
const STRENGTH_LABELS = () => [uiText("kaum sichtbar"), uiText("dezent"), uiText("deutlich"), uiText("kräftig"), uiText("sehr kräftig")];

function colorOf(c: Color, theme: FormDefinition["theme"]): string {
  return { neutral: theme.colors.text, primary: theme.colors.primary, info: "#2563eb", success: "#15803d", warning: "#b45309", danger: theme.colors.danger }[c] ?? theme.colors.text;
}

function lineStyle(style: LineStyle, px: number, color: string, opacity: number, side?: "left" | "right"): CSSProperties {
  if (style === "fade") {
    const g = side === "left" ? `transparent, ${color}` : side === "right" ? `${color}, transparent` : `transparent, ${color}, transparent`;
    return { flex: 1, minWidth: 24, height: px, background: `linear-gradient(90deg, ${g})`, opacity };
  }
  const width = style === "double" ? px * 2 + 2 : style === "dotted" ? px + 1 : px;
  return { flex: 1, minWidth: 24, borderTop: `${width}px ${style} ${color}`, opacity };
}

/** Vorschau im Formular-Canvas – mit den Farben des Designs. */
export function DividerPreview({ block, theme }: { block: DividerBlock; theme: FormDefinition["theme"] }) {
  const color = colorOf(block.color ?? "neutral", theme);
  const neutral = (block.color ?? "neutral") === "neutral";
  const { px, opacity } = dividerLook(block.strength ?? 2, neutral);
  const style = block.style ?? "solid";
  const Icon = block.icon ? DIVIDER_LUCIDE[block.icon] : null;
  const deco = !!(Icon || block.text);
  const width = block.width === "short" ? (deco ? "auto" : "6rem") : block.width === "medium" ? "50%" : "100%";
  const margin = block.spacing === "compact" ? 2 : block.spacing === "wide" ? 20 : 8;
  return (
    <div role="separator" aria-label={block.text || undefined} className="mx-auto flex items-center gap-3" style={{ width, minWidth: deco && block.width === "short" ? "10rem" : undefined, marginBlock: margin }}>
      <span style={lineStyle(style, px, color, opacity, deco ? "left" : undefined)} />
      {deco && (
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold" style={{ color: neutral ? theme.colors.muted : color }} aria-hidden="true">
          {Icon && <Icon size={20} />}
          {block.text}
        </span>
      )}
      {deco && <span style={lineStyle(style, px, color, opacity, "right")} />}
    </div>
  );
}

/** Einstellungen der Trennlinie im Seitenpanel. */
export function DividerSettings({ block, theme }: { block: DividerBlock; theme: FormDefinition["theme"] }) {
  const patch = useBlockPatch(block.id);
  const set = <K extends keyof DividerBlock>(k: K, v: DividerBlock[K] | undefined, scope?: string) =>
    patch((b) => {
      if (v === undefined) delete b[k as string];
      else b[k as string] = v;
    }, scope);
  const strength = block.strength ?? 2;
  const color = block.color ?? "neutral";
  const swatch = (c: Color) => colorOf(c, theme);

  return (
    <>
      <Section title={uiText("Linie")}>
        <fieldset>
          <legend className="label">{uiText("Linienart")}</legend>
          <div role="radiogroup" aria-label={uiText("Linienart")} className="grid grid-cols-5 gap-1">
            {STYLE_LABELS.map(([v, l]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={(block.style ?? "solid") === v}
                aria-label={l}
                title={l}
                className={`flex h-9 items-center rounded-md border px-2 ${(block.style ?? "solid") === v ? "border-fobu bg-fobu-tint/50" : "border-line hover:border-line-strong"}`}
                onClick={() => set("style", v)}
              >
                <span className="flex w-full" style={{ ...lineStyle(v, 2, "currentColor", 1), minWidth: 0 }} />
              </button>
            ))}
          </div>
        </fieldset>
        <label className="block">
          <span className="label">
            {uiText("Ausprägung:")} <span className="font-normal text-mute">{STRENGTH_LABELS()[strength - 1]}</span>
          </span>
          <input type="range" min={1} max={5} step={1} className="w-full accent-[var(--color-fobu)]" value={strength} onChange={(e) => set("strength", Number(e.target.value), `divstrength:${block.id}`)} />
          <span className="flex justify-between text-[11px] text-mute" aria-hidden="true">
            <span>{uiText("dezent")}</span>
            <span>{uiText("kräftig")}</span>
          </span>
        </label>
        <fieldset>
          <legend className="label">{uiText("Farbe")}</legend>
          <div role="radiogroup" aria-label={uiText("Farbe")} className="flex flex-wrap gap-1.5">
            {COLOR_LABELS.map(([v, l]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={color === v}
                aria-label={l}
                title={l}
                className={`grid size-8 place-items-center rounded-full border-2 ${color === v ? "border-fobu" : "border-transparent hover:border-line-strong"}`}
                onClick={() => set("color", v)}
              >
                <span className="size-5 rounded-full" style={{ background: swatch(v), opacity: v === "neutral" ? 0.45 : 1 }} />
              </button>
            ))}
          </div>
        </fieldset>
        <Segmented label={uiText("Länge")} value={block.width ?? "full"} options={[["short", uiText("Kurz")], ["medium", uiText("Halb")], ["full", uiText("Ganze Breite")]]} onChange={(v) => set("width", v)} />
        <Segmented label={uiText("Abstand")} value={block.spacing ?? "normal"} options={[["compact", uiText("Eng")], ["normal", uiText("Normal")], ["wide", uiText("Weit")]]} onChange={(v) => set("spacing", v)} />
      </Section>
      <Section title={uiText("In der Mitte (optional)")}>
        <fieldset>
          <legend className="label">{uiText("Symbol")}</legend>
          <div role="radiogroup" aria-label={uiText("Symbol")} className="grid grid-cols-7 gap-1">
            <button
              type="button"
              role="radio"
              aria-checked={!block.icon}
              aria-label={uiText("Kein Symbol")}
              title={uiText("Kein Symbol")}
              className={`grid h-8 place-items-center rounded-md border ${!block.icon ? "border-fobu bg-fobu-tint/50" : "border-line text-mute hover:border-line-strong"}`}
              onClick={() => set("icon", undefined)}
            >
              <Ban size={15} />
            </button>
            {DIVIDER_ICON_NAMES.map((n) => {
              const Icon = DIVIDER_LUCIDE[n];
              return (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={block.icon === n}
                  aria-label={DIVIDER_ICON_LABELS[n]}
                  title={DIVIDER_ICON_LABELS[n]}
                  className={`grid h-8 place-items-center rounded-md border ${block.icon === n ? "border-fobu bg-fobu-tint/50 text-fobu" : "border-line hover:border-line-strong"}`}
                  onClick={() => set("icon", n)}
                >
                  <Icon size={16} />
                </button>
              );
            })}
          </div>
        </fieldset>
        <TextInput label={uiText("Text")} value={block.text} placeholder={uiText("z. B. „oder“, „Teil 2“")} onChange={(v) => set("text", v?.slice(0, 80), `divtext:${block.id}`)} />
      </Section>
    </>
  );
}
