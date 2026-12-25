import { uiText, uiRegion } from "../lib/editorLanguage";
import { MediaInput } from "../components/AssetPicker";
import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { type FormDefinition } from "@fobu/schema";
import { themeContrastWarnings } from "@fobu/engine";
import { useEditor } from "../lib/store";
import { lazyNamed } from "./lazy";
import { Section, Toggle, Select, Panel, Segmented } from "./controls";

/* Design: Farben, Vorlagen, Schriften, Hintergrund, Logo. */

const BrandKitSection = lazyNamed(() => import("./Reuse"), "BrandKitSection", null);

const COLOR_FIELDS = (): Array<[keyof FormDefinition["theme"]["colors"], string]> => [
  ["primary", uiText("Akzent")],
  ["background", uiText("Hintergrund")],
  ["surface", uiText("Fläche")],
  ["text", uiText("Text")],
  ["muted", uiText("Nebentext")],
  ["danger", uiText("Fehler")],
];
const PRESETS: Array<{ name: string; colors: FormDefinition["theme"]["colors"] }> = [
  { name: "Fobu", colors: { primary: "#0B7A75", background: "#F0F7F6", surface: "#FFFFFF", text: "#13201F", muted: "#4E605E", danger: "#B42318" } },
  { get name() { return uiText("Indigo"); }, colors: { primary: "#4F46E5", background: "#FFFFFF", surface: "#F9FAFB", text: "#111827", muted: "#6B7280", danger: "#DC2626" } },
  { get name() { return uiText("Lavendel"); }, colors: { primary: "#7C3AED", background: "#FAF5FF", surface: "#FFFFFF", text: "#1E1B4B", muted: "#5B5784", danger: "#BE123C" } },
  { get name() { return uiText("Orange"); }, colors: { primary: "#C2410C", background: "#FFF7ED", surface: "#FFFFFF", text: "#1C1917", muted: "#57534E", danger: "#B91C1C" } },
  { get name() { return uiText("Nacht"); }, colors: { primary: "#5EEAD4", background: "#0F172A", surface: "#1E293B", text: "#F1F5F9", muted: "#A7B4C6", danger: "#FDA4AF" } },
];
type ThemeT = FormDefinition["theme"];
type StylePreset = { id: Exclude<ThemeT["preset"], "custom">; name: string; hint: string; style: Partial<ThemeT> };
/** Stilvorlagen: von klassisch bis futuristisch – alles danach einzeln anpassbar. */
const STYLE_PRESETS: StylePreset[] = [
  {
    id: "classic",
    get name() { return uiText("Klassisch"); },
    get hint() { return uiText("Ruhig, vertraut, umrandete Felder"); },
    style: { radius: 10, fieldStyle: "outlined", choiceStyle: "list", buttonStyle: "solid", buttonShape: "rounded", density: "normal", shadow: "soft", card: "card", layout: "centered", progress: "bar", motion: "subtle", glow: false, fontHeading: "System", fontBody: "System", background: { kind: "color" }, colors: { primary: "#4F46E5", background: "#F4F5F8", surface: "#FFFFFF", text: "#111827", muted: "#5B6170", danger: "#B91C1C" } },
  },
  {
    id: "modern",
    get name() { return uiText("Modern"); },
    get hint() { return uiText("Gefüllte Felder, Pillen, viel Luft"); },
    style: { radius: 16, fieldStyle: "filled", choiceStyle: "pills", buttonStyle: "solid", buttonShape: "pill", density: "airy", shadow: "soft", card: "card", layout: "centered", progress: "bar", motion: "subtle", glow: false, fontHeading: "Geometric", fontBody: "System", background: { kind: "gradient", from: "#EEF2FF", to: "#FDF2F8", angle: 135 }, colors: { primary: "#6D28D9", background: "#F5F3FF", surface: "#FFFFFF", text: "#1E1B4B", muted: "#5B5784", danger: "#BE123C" } },
  },
  {
    id: "soft",
    get name() { return uiText("Weich"); },
    get hint() { return uiText("Runde Kacheln, sanfte Farben, verspielt"); },
    style: { radius: 22, fieldStyle: "filled", choiceStyle: "tiles", buttonStyle: "solid", buttonShape: "pill", density: "airy", shadow: "none", card: "card", layout: "centered", progress: "bar", motion: "lively", glow: false, fontHeading: "Rounded", fontBody: "Rounded", background: { kind: "gradient", from: "#FFF7ED", to: "#ECFEFF", angle: 160 }, colors: { primary: "#C2410C", background: "#FFF7ED", surface: "#FFFFFF", text: "#1C1917", muted: "#57534E", danger: "#B91C1C" } },
  },
  {
    id: "minimal",
    get name() { return uiText("Minimal"); },
    get hint() { return uiText("Hoher Kontrast, Linien statt Kästen"); },
    style: { radius: 2, fieldStyle: "underlined", choiceStyle: "list", buttonStyle: "outline", buttonShape: "square", density: "normal", shadow: "none", card: "flat", layout: "wide", progress: "percent", motion: "subtle", glow: false, fontHeading: "Serif", fontBody: "Humanist", background: { kind: "color" }, colors: { primary: "#111111", background: "#FFFFFF", surface: "#FFFFFF", text: "#111111", muted: "#555555", danger: "#B00020" } },
  },
  {
    id: "futuristic",
    get name() { return uiText("Futuristisch"); },
    get hint() { return uiText("Dunkel, Glas, Leuchtakzente, lebendig"); },
    style: { radius: 14, fieldStyle: "outlined", choiceStyle: "tiles", buttonStyle: "solid", buttonShape: "pill", density: "normal", shadow: "strong", card: "glass", layout: "centered", progress: "bar", motion: "lively", glow: true, fontHeading: "Mono", fontBody: "Geometric", background: { kind: "gradient", from: "#0B1026", to: "#2A0E4A", angle: 145 }, colors: { primary: "#22D3EE", background: "#0B1026", surface: "#141B3A", text: "#E8ECFF", muted: "#A3ACD6", danger: "#FDA4AF" } },
  },
];
const FONTS = (): Array<[string, string]> => [
  ["System", uiText("System (wie Gerät)")],
  ["Geometric", uiText("Geometrisch")],
  ["Humanist", uiText("Humanistisch")],
  ["Rounded", uiText("Abgerundet")],
  ["Serif", uiText("Serifen")],
  ["Slab", uiText("Slab-Serif")],
  ["Mono", "Monospace"],
];
function PresetSwatch({ p }: { p: StylePreset }) {
  const c = p.style.colors!;
  const bg = p.style.background!;
  const paint = bg.kind === "gradient" ? `linear-gradient(${bg.angle}deg, ${bg.from}, ${bg.to})` : c.background;
  const r = Math.min(p.style.radius ?? 10, 12);
  return (
    <span className="block h-16 overflow-hidden rounded-md p-2" style={{ background: paint }} aria-hidden="true">
      <span
        className="block h-full p-1.5"
        style={{
          background: p.style.card === "glass" ? `${c.surface}B0` : p.style.card === "flat" ? "transparent" : c.surface,
          borderRadius: r / 1.5,
          boxShadow: p.style.shadow === "strong" ? "0 6px 16px -6px rgba(0,0,0,.6)" : undefined,
        }}
      >
        <span
          className="block h-2.5"
          style={{
            background: p.style.fieldStyle === "filled" ? `${c.text}14` : "transparent",
            border: p.style.fieldStyle === "underlined" ? undefined : `1px solid ${c.text}33`,
            borderBottom: `1.5px solid ${c.text}55`,
            borderRadius: p.style.fieldStyle === "underlined" ? 0 : r / 3,
          }}
        />
        <span className="mt-1.5 flex gap-1">
          <span className="block h-2.5 w-7" style={{ background: c.primary, borderRadius: p.style.buttonShape === "pill" ? 99 : p.style.buttonShape === "square" ? 0 : 3, boxShadow: p.style.glow ? `0 0 8px ${c.primary}` : undefined }} />
          <span className="block h-2.5 w-5" style={{ border: `1px solid ${c.text}33`, borderRadius: p.style.choiceStyle === "pills" ? 99 : 3 }} />
        </span>
      </span>
    </span>
  );
}
export function DesignInspector() {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const t = def.theme;
  const warnings = themeContrastWarnings(t);
  const [applyColors, setApplyColors] = useState(true);
  /** Einzelne Stil-Einstellung ändern → Vorlage gilt als angepasst */
  const setT = <K extends keyof ThemeT>(k: K, v: ThemeT[K]) =>
    change((d) => {
      (d.theme as Record<string, unknown>)[k] = v;
      d.theme.preset = "custom";
    }, `theme:${String(k)}`);
  return (
    <Panel title={uiText("Design")} onClose={() => select(null)}>
      <Section title={uiText("Darstellung")}>
        <Select
          label={uiText("Modus")}
          value={def.settings.mode}
          options={[
            ["classic", uiText("Klassisch – alle Fragen einer Seite")],
            ["conversational", uiText("Fragemodus – eine Frage pro Bildschirm")],
            ["funnel", uiText("Funnel – große Karten, mobil zuerst")],
          ]}
          onChange={(v) => change((d) => void (d.settings.mode = v))}
        />
      </Section>
      <Section title={uiText("Markenpaket")}>
        <BrandKitSection />
      </Section>
      {/* Verknüpft mit einem Markenpaket: Gestaltung kommt zentral, hier nur lesbar. */}
      <fieldset disabled={!!t.brandKitId} className="m-0 min-w-0 border-0 p-0 disabled:opacity-60">
      <Section title={uiText("Stilvorlage")}>
        <div className="grid grid-cols-2 gap-2">
          {STYLE_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={t.preset === p.id}
              className={`rounded-lg border p-1.5 text-left transition hover:border-fobu ${t.preset === p.id ? "border-fobu ring-2 ring-fobu/25" : "border-line"}`}
              onClick={() =>
                change((d) => {
                  const keepColors = !applyColors;
                  const { colors, background, ...rest } = p.style;
                  Object.assign(d.theme, rest, { preset: p.id });
                  if (!keepColors) {
                    d.theme.colors = { ...colors! };
                    d.theme.background = { ...background! } as typeof d.theme.background;
                  }
                })
              }
            >
              <PresetSwatch p={p} />
              <span className="mt-1 block text-sm font-semibold">{p.name}</span>
              <span className="block text-[11px] leading-tight text-mute">{p.hint}</span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-xs text-ink-soft">
          <input type="checkbox" className="accent-[var(--color-fobu)]" checked={applyColors} onChange={(e) => setApplyColors(e.target.checked)} />
          {uiText("Farben und Hintergrund der Vorlage übernehmen")}
        </label>
      </Section>
      <Section title={uiText("Farben")}>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.name} className="btn-outline h-8 gap-2 px-2 text-xs" onClick={() => change((d) => void (d.theme.colors = p.colors))}>
              <span className="size-3.5 rounded-full" style={{ background: p.colors.primary }} aria-hidden="true" />
              {p.name}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          {COLOR_FIELDS().map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 rounded-md border border-line px-2 py-1.5">
              <input type="color" className="size-7 cursor-pointer rounded border-0 bg-transparent p-0" value={t.colors[k]} onChange={(e) => change((d) => void (d.theme.colors[k] = e.target.value.toUpperCase()), `color:${k}`)} />
              <span className="text-sm">{label}</span>
            </label>
          ))}
        </div>
        {warnings.length > 0 ? (
          <div role="status" className="rounded-md bg-warn-tint p-3 text-xs text-warn">
            <p className="mb-1 flex items-center gap-1 font-bold">
              <AlertTriangle size={14} aria-hidden="true" /> {uiText("Zu wenig Kontrast (WCAG AA)")}
            </p>
            <ul className="list-disc pl-4">
              {warnings.map((w) => (
                <li key={w.pair}>
                  {w.pair}: {w.ratio.toLocaleString(uiRegion())} {uiText(": 1 (nötig")} {w.required.toLocaleString(uiRegion())} : 1)
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-xs text-fobu-deep">{uiText("Alle Farbkombinationen erfüllen WCAG AA.")}</p>
        )}
      </Section>
      <Section title={uiText("Form")}>
        <label className="block">
          <span className="label">{uiText("Eckenradius:")} {t.radius} {uiText("px")}</span>
          <input type="range" min={0} max={24} className="w-full accent-[var(--color-fobu)]" value={t.radius} onChange={(e) => change((d) => void (d.theme.radius = Number(e.target.value)), "radius")} />
        </label>
        <MediaInput label={uiText("Logo")} kind="image" value={t.logoUrl} onChange={(v) => change((d) => void (v ? (d.theme.logoUrl = v) : delete d.theme.logoUrl), "logo")} />
        {t.logoUrl && (
          <>
            <Segmented label={uiText("Logo ausrichten")} value={t.logoAlign ?? "left"} options={[["left", uiText("Links")], ["center", uiText("Mittig")], ["right", uiText("Rechts")]]} onChange={(v) => change((d) => void (d.theme.logoAlign = v))} />
            <Segmented label={uiText("Logo-Größe")} value={t.logoSize ?? "m"} options={[["s", uiText("Klein")], ["m", uiText("Mittel")], ["l", uiText("Groß")], ["xl", uiText("Sehr groß")]]} onChange={(v) => change((d) => void (d.theme.logoSize = v))} />
          </>
        )}
        <Select
          label={uiText("Hintergrund")}
          value={t.background.kind}
          options={[["color", uiText("Farbe")], ["gradient", uiText("Verlauf")], ["image", uiText("Bild")]]}
          onChange={(v) =>
            change((d) => {
              d.theme.background =
                v === "gradient" ? { kind: "gradient", from: d.theme.colors.background, to: d.theme.colors.surface, angle: 135 } : v === "image" ? { kind: "image", url: "https://example.org/hintergrund.jpg", overlay: 0.3 } : { kind: "color" };
            })
          }
        />
        {t.background.kind === "gradient" && (
          <div className="grid grid-cols-2 gap-2">
            {(["from", "to"] as const).map((k) => (
              <label key={k} className="flex items-center gap-2 rounded-md border border-line px-2 py-1.5">
                <input
                  type="color"
                  className="size-7 cursor-pointer rounded border-0 bg-transparent p-0"
                  value={t.background.kind === "gradient" ? t.background[k] : "#ffffff"}
                  onChange={(e) => change((d) => void (d.theme.background.kind === "gradient" && (d.theme.background[k] = e.target.value.toUpperCase())), `grad:${k}`)}
                />
                <span className="text-sm">{k === "from" ? uiText("Von") : uiText("Nach")}</span>
              </label>
            ))}
          </div>
        )}
        {t.background.kind === "image" && (
          <MediaInput label={uiText("Hintergrundbild")} kind="image" value={t.background.url} onChange={(v) => v && change((d) => void (d.theme.background.kind === "image" && (d.theme.background.url = v)), "bgimg")} />
        )}
      </Section>
      <Section title={uiText("Felder & Auswahl")}>
        <Segmented label={uiText("Eingabefelder")} value={t.fieldStyle} options={[["outlined", uiText("Umrandet")], ["filled", uiText("Gefüllt")], ["underlined", uiText("Linie")]]} onChange={(v) => setT("fieldStyle", v)} />
        <Segmented label={uiText("Auswahl-Optionen")} value={t.choiceStyle} options={[["list", uiText("Liste")], ["tiles", uiText("Kacheln")], ["pills", uiText("Pillen")]]} onChange={(v) => setT("choiceStyle", v)} />
      </Section>
      <Section title={uiText("Knöpfe")}>
        <Segmented label={uiText("Füllung")} value={t.buttonStyle} options={[["solid", uiText("Voll")], ["soft", uiText("Sanft")], ["outline", uiText("Rahmen")]]} onChange={(v) => setT("buttonStyle", v)} />
        <Segmented label={uiText("Form")} value={t.buttonShape} options={[["rounded", uiText("Abgerundet")], ["pill", uiText("Pille")], ["square", uiText("Eckig")]]} onChange={(v) => setT("buttonShape", v)} />
      </Section>
      <Section title={uiText("Schrift")}>
        <Select label={uiText("Überschriften")} value={t.fontHeading} options={FONTS().some(([v]) => v === t.fontHeading) ? FONTS() : [[t.fontHeading, t.fontHeading], ...FONTS()]} onChange={(v) => setT("fontHeading", v)} />
        <Select label={uiText("Text")} value={t.fontBody} options={FONTS().some(([v]) => v === t.fontBody) ? FONTS() : [[t.fontBody, t.fontBody], ...FONTS()]} onChange={(v) => setT("fontBody", v)} />
        <MediaInput
          label={uiText("Eigene Schrift (aus der Bibliothek, .woff2)")}
          kind="font"
          value={t.customFont?.url}
          onChange={(v) => change((d) => void (v ? (d.theme.customFont = { url: v, name: d.theme.customFont?.name ?? uiText("Eigene Schrift"), useFor: d.theme.customFont?.useFor ?? "both" }) : delete d.theme.customFont), "font")}
          onAsset={(a) => change((d) => void (d.theme.customFont && (d.theme.customFont.name = a.name)))}
        />
        {t.customFont && (
          <Segmented label={uiText("Eigene Schrift verwenden für")} value={t.customFont.useFor} options={[["both", uiText("Alles")], ["heading", uiText("Überschriften")], ["body", uiText("Text")]]} onChange={(v) => change((d) => void (d.theme.customFont && (d.theme.customFont.useFor = v)))} />
        )}
        <p className="text-xs text-mute">{uiText("Schriften werden nicht von Google o. Ä. nachgeladen (Datenschutz). Eigene Schriften liegen in deiner Bibliothek.")}</p>
      </Section>
      <Section title={uiText("Karte & Layout")}>
        <Segmented label={uiText("Formular-Karte")} value={t.card} options={[["card", uiText("Karte")], ["flat", uiText("Flach")], ["glass", uiText("Glas")]]} onChange={(v) => setT("card", v)} />
        <Segmented label={uiText("Schatten")} value={t.shadow} options={[["none", uiText("Ohne")], ["soft", uiText("Weich")], ["strong", uiText("Stark")]]} onChange={(v) => setT("shadow", v)} />
        <Segmented label={uiText("Abstände")} value={t.density} options={[["compact", uiText("Kompakt")], ["normal", uiText("Normal")], ["airy", uiText("Luftig")]]} onChange={(v) => setT("density", v)} />
        <Segmented label={uiText("Layout")} value={t.layout} options={[["centered", uiText("Mittig")], ["wide", uiText("Breit")], ["split", uiText("Geteilt")]]} onChange={(v) => setT("layout", v)} />
        {t.layout === "split" && <p className="text-xs text-mute">{uiText("Auf großen Bildschirmen: links der Hintergrund (am schönsten mit Bild), rechts das Formular. Auf dem Handy wie „Mittig“.")}</p>}
        {t.card === "glass" && t.background.kind === "color" && <p className="text-xs text-warn">{uiText("Glas wirkt erst mit Verlauf oder Bild im Hintergrund.")}</p>}
        <Segmented label={uiText("Fortschritt")} value={t.progress} options={[["bar", uiText("Balken")], ["percent", uiText("Prozent")], ["none", uiText("Aus")]]} onChange={(v) => setT("progress", v)} />
      </Section>
      <Section title={uiText("Bewegung")}>
        <Segmented label={uiText("Animationen")} value={t.motion} options={[["none", uiText("Aus")], ["subtle", uiText("Dezent")], ["lively", uiText("Lebendig")]]} onChange={(v) => setT("motion", v)} />
        <Toggle label={uiText("Leuchtende Akzente")} hint={uiText("Knöpfe und aktive Felder leuchten in der Hauptfarbe")} checked={t.glow} onChange={(v) => setT("glow", v)} />
        <p className="text-xs text-mute">{uiText("Wer im Betriebssystem „Bewegung reduzieren“ eingestellt hat, sieht keine Animationen.")}</p>
      </Section>
      <Section title={uiText("Für Profis")}>
        <details>
          <summary className="cursor-pointer text-sm font-semibold">{uiText("Eigenes CSS")}</summary>
          <textarea
            className="input mt-2 h-40 py-2 font-mono text-xs"
            spellCheck={false}
            aria-label={uiText("Eigenes CSS")}
            placeholder={".fb-title { letter-spacing: -0.03em; }\n.fb-root[data-choice] .fb-option { … }"}
            value={t.customCss ?? ""}
            onChange={(e) => change((d) => void (e.target.value.trim() ? (d.theme.customCss = e.target.value) : delete d.theme.customCss), "css")}
          />
          <p className="mt-1 text-xs text-mute">{uiText("Gilt nur für dieses Formular. Klassen beginnen mit")} <code>.fb-</code>{uiText(", Farben als Variablen wie")} <code>var(--fb-primary)</code>.</p>
        </details>
      </Section>
      </fieldset>
    </Panel>
  );
}

