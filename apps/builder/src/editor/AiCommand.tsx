import { uiText } from "../lib/editorLanguage";
import { useEffect, useRef, useState } from "react";
import { Check, Sparkles, Undo2, X } from "lucide-react";
import { type FormDefinition, FormDefinition as FormSchema } from "@fobu/schema";
import { type DefinitionChange, diffDefinitions } from "@fobu/engine";
import { api, ApiError } from "../lib/api";
import { useEditor } from "../lib/store";

const IDEAS = () => [uiText("Füge einen Notfallkontakt hinzu"), uiText("Übersetze das Formular ins Englische"), uiText("Formuliere die Fragen kürzer und freundlicher"), uiText("Mach die Telefonnummer optional")];

/** KI-Befehl: Anweisung in Worten → Vorschau der Änderungen → bewusst übernehmen (ein Schritt, rückgängig mit Strg+Z). */
export function AiCommand({ onClose }: { onClose: () => void }) {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const undo = useEditor((s) => s.undo);
  const flash = useEditor((s) => s.flash);
  /** Vorschlag der KI – erst nach „Übernehmen“ im Entwurf. */
  const [pending, setPending] = useState<{ definition: FormDefinition; changes: DefinitionChange[]; summary: string; skipped: string[] } | null>(null);
  const [applied, setApplied] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ summary: string; applied: string[]; skipped: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  const run = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await api.aiEdit(def, text.trim());
      const next = FormSchema.parse(r.definition);
      const changes = r.applied.length ? diffDefinitions(def, next) : [];
      setApplied(false);
      if (changes.length) setPending({ definition: next, changes, summary: r.summary, skipped: r.skipped });
      else setResult(r);
      setText("");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Das hat nicht geklappt."));
    } finally {
      setBusy(false);
    }
  };

  const accept = () => {
    if (!pending) return;
    // Als eine Änderung übernehmen – Strg+Z macht alles auf einmal rückgängig.
    change((d) => {
      for (const k of Object.keys(pending.definition) as Array<keyof FormDefinition>) (d as Record<string, unknown>)[k] = pending.definition[k] as unknown;
    });
    flash(pending.changes.map((c) => c.ref).filter((x): x is string => !!x));
    setResult({ summary: pending.summary, applied: pending.changes.map((c) => c.text), skipped: pending.skipped });
    setApplied(true);
    setPending(null);
  };

  return (
    <div role="dialog" aria-label={uiText("KI-Befehl")} className="absolute inset-x-0 top-14 z-30 border-b border-line bg-paper px-4 py-3 shadow-lg">
      <form
        className="mx-auto flex max-w-3xl items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim().length >= 3) void run();
        }}
      >
        <Sparkles size={18} className={`shrink-0 text-fobu ${busy ? "animate-pulse" : ""}`} aria-hidden="true" />
        <input ref={input} className="input" placeholder={uiText("Was soll sich ändern? z. B. „Füge eine Frage nach Allergien hinzu“")} aria-label={uiText("KI-Befehl")} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && onClose()} />
        <button className="btn-primary shrink-0" disabled={busy || text.trim().length < 3}>
          {busy ? uiText("Arbeitet …") : uiText("Ausführen")}
        </button>
        <button type="button" className="icon-btn shrink-0" aria-label={uiText("KI-Befehl schließen")} onClick={onClose}>
          <X size={16} />
        </button>
      </form>
      <div className="mx-auto mt-2 max-w-3xl">
        {!result && !pending && !error && !busy && (
          <div className="flex flex-wrap gap-1.5">
            {IDEAS().map((i) => (
              <button key={i} type="button" className="rounded-full bg-desk px-2.5 py-1 text-xs text-ink-soft hover:bg-fobu-tint" onClick={() => setText(i)}>
                {i}
              </button>
            ))}
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {pending && (
          <div role="status" className="space-y-2 text-sm">
            <p className="font-semibold">{pending.summary || uiText("Vorschlag der KI")} {uiText("– bitte prüfen:")}</p>
            <ul className="max-h-48 space-y-0.5 overflow-y-auto rounded-md bg-desk p-2">
              {pending.changes.map((c, i) => (
                <li key={i} className="flex gap-2">
                  <span className={`shrink-0 font-semibold ${c.kind === "removed" ? "text-danger" : c.kind === "added" ? "text-fobu-deep" : "text-warn"}`}>
                    {c.kind === "added" ? "+" : c.kind === "removed" ? "−" : c.kind === "moved" ? "↕" : "~"}
                  </span>
                  {c.text}
                </li>
              ))}
            </ul>
            {pending.skipped.length > 0 && <p className="text-warn">{uiText("Nicht umgesetzt:")} {pending.skipped.join(" · ")}</p>}
            <div className="flex gap-2">
              <button className="btn-primary h-8" onClick={accept}>
                <Check size={14} /> {uiText("Übernehmen")}
              </button>
              <button className="btn-ghost h-8" onClick={() => setPending(null)}>
                {uiText("Verwerfen")}
              </button>
            </div>
          </div>
        )}
        {result && (
          <div role="status" className="flex flex-wrap items-start gap-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{result.summary || (result.applied.length ? uiText("Erledigt.") : uiText("Keine Änderung nötig."))}</p>
              {result.applied.length > 0 && <p className="text-mute">{result.applied.join(" · ")}</p>}
              {result.skipped.length > 0 && <p className="text-warn">{uiText("Nicht umgesetzt:")} {result.skipped.join(" · ")}</p>}
            </div>
            {applied && result.applied.length > 0 && (
              <button className="btn-outline h-8 shrink-0" onClick={() => (undo(), setResult(null))}>
                <Undo2 size={14} /> {uiText("KI-Änderung rückgängig")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
