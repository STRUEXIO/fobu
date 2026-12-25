import { uiText } from "../lib/editorLanguage";
import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { translatableTexts, translationProgress } from "@fobu/engine";
import { useEditor } from "../lib/store";
import { Panel, Section } from "./controls";

export const LANGUAGES = (): Array<[string, string]> => [
  ["de", uiText("Deutsch")],
  ["en", uiText("Englisch")],
  ["fr", uiText("Französisch")],
  ["it", uiText("Italienisch")],
  ["es", uiText("Spanisch")],
  ["tr", uiText("Türkisch")],
  ["ar", uiText("Arabisch")],
  ["uk", uiText("Ukrainisch")],
  ["ru", uiText("Russisch")],
  ["pl", uiText("Polnisch")],
  ["el", uiText("Griechisch")],
  ["hr", uiText("Kroatisch")],
  ["fa", uiText("Persisch")],
];
const nameOf = (code: string) => LANGUAGES().find(([c]) => c === code)?.[1] ?? code.toUpperCase();

export function TranslationsPanel({ slug }: { slug: string }) {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const langs = def.settings.languages;
  const [active, setActive] = useState<string | null>(langs[0] ?? null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const texts = useMemo(() => translatableTexts(def), [def]);
  const current = active && langs.includes(active) ? active : (langs[0] ?? null);
  const tr = current ? (def.translations[current] ?? {}) : {};

  const addLang = (code: string) =>
    change((d) => {
      if (!d.settings.languages.includes(code)) d.settings.languages.push(code);
      d.translations[code] ??= {};
    });

  const visible = texts.filter((t) => !onlyMissing || !tr[t.path]?.trim());
  let lastContext = "";

  return (
    <Panel title={uiText("Sprachen")} onClose={() => select(null)}>
      <Section title={uiText("Sprachen des Formulars")}>
        <label className="block">
          <span className="label">{uiText("Grundsprache (so wie im Editor geschrieben)")}</span>
          <select className="input" value={def.settings.language} onChange={(e) => change((d) => void (d.settings.language = e.target.value))}>
            {LANGUAGES().map(([c, n]) => (
              <option key={c} value={c}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <ul className="space-y-1.5">
          {langs.map((l) => {
            const p = translationProgress(def, l);
            return (
              <li key={l}>
                <div className={`flex items-center gap-2 rounded-md border px-2 py-1.5 ${current === l ? "border-fobu bg-fobu-tint/50" : "border-line"}`}>
                  <button className="min-w-0 flex-1 text-left text-sm font-semibold" aria-pressed={current === l} onClick={() => setActive(l)}>
                    {nameOf(l)}
                  </button>
                  <span className="text-xs tabular-nums text-mute">
                    {p.done}/{p.total}
                  </span>
                  <button
                    className="icon-btn size-7"
                    aria-label={uiText("{0} entfernen", nameOf(l))}
                    onClick={() =>
                      confirm(uiText("{0} mit allen Übersetzungen entfernen?", nameOf(l))) &&
                      change((d) => {
                        d.settings.languages = d.settings.languages.filter((x) => x !== l);
                        delete d.translations[l];
                      })
                    }
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-desk" aria-hidden="true">
                  <div className="h-full bg-fobu" style={{ width: `${p.total ? (p.done / p.total) * 100 : 0}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
        <label className="flex items-end gap-2">
          <span className="flex-1">
            <span className="label">{uiText("Sprache hinzufügen")}</span>
            <select className="input" value="" onChange={(e) => e.target.value && (addLang(e.target.value), setActive(e.target.value))}>
              <option value="">{uiText("wählen …")}</option>
              {LANGUAGES().filter(([c]) => c !== def.settings.language && !langs.includes(c)).map(([c, n]) => (
                <option key={c} value={c}>
                  {n}
                </option>
              ))}
            </select>
          </span>
          <Plus size={16} className="mb-2.5 text-mute" aria-hidden="true" />
        </label>
        <p className="text-xs text-mute">
          {uiText("Ausfüllende sehen automatisch ihre Browsersprache und können oben rechts wechseln. Direktlink: …/f/")}{slug}?lang={current ?? "en"}
        </p>
      </Section>

      {current && (
        <Section title={uiText("Übersetzung: {0}", nameOf(current))}>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="accent-[var(--color-fobu)]" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
            {uiText("Nur fehlende zeigen")}
          </label>
          {visible.length === 0 && <p className="text-sm text-fobu-deep">{uiText("Alles übersetzt.")}</p>}
          <div className="space-y-3">
            {visible.map((t) => {
              const showContext = t.context !== lastContext;
              lastContext = t.context;
              const value = tr[t.path] ?? "";
              const set = (v: string) =>
                change((d) => {
                  d.translations[current] ??= {};
                  if (v) d.translations[current]![t.path] = v;
                  else delete d.translations[current]![t.path];
                }, `tr:${current}:${t.path}`);
              return (
                <div key={t.path}>
                  {showContext && <p className="mb-1 mt-3 border-t border-line pt-2 text-[11px] font-bold text-mute">{t.context.replace(/\{\{[^}]*\}\}/g, "…")}</p>}
                  <p className="mb-1 text-xs text-ink-soft" lang={def.settings.language}>
                    {t.source}
                  </p>
                  {t.multiline ? (
                    <textarea className="input h-20 py-2" lang={current} dir={["ar", "fa"].includes(current) ? "rtl" : undefined} aria-label={`${nameOf(current)}: ${t.source.slice(0, 60)}`} value={value} onChange={(e) => set(e.target.value)} />
                  ) : (
                    <input className="input" lang={current} dir={["ar", "fa"].includes(current) ? "rtl" : undefined} aria-label={`${nameOf(current)}: ${t.source.slice(0, 60)}`} value={value} onChange={(e) => set(e.target.value)} />
                  )}
                </div>
              );
            })}
          </div>
          <p className="text-xs text-mute">{uiText("Platzhalter wie")} {"{{field:vorname}}"} {uiText("unverändert übernehmen.")}</p>
        </Section>
      )}
    </Panel>
  );
}
