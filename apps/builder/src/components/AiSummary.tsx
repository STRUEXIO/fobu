import { uiText } from "../lib/editorLanguage";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { api, ApiError, type TextSummary } from "../lib/api";

const TONE: Record<TextSummary["themes"][number]["tone"], [string, string]> = {
  positiv: [uiText("positiv"), "bg-fobu-tint text-fobu-deep"],
  negativ: [uiText("kritisch"), "bg-danger-tint text-danger"],
  gemischt: [uiText("gemischt"), "bg-warn-tint text-warn"],
  neutral: ["neutral", "bg-desk text-ink-soft"],
};

const NOTICE_KEY = "fobu:ai-notice";

/** Freitext-Antworten auf Knopfdruck zu Themen bündeln. Vor dem ersten Mal: Hinweis zur Datenübermittlung. */
export function AiSummary({ formId, fieldId, query, answered }: { formId: string; fieldId: string; query: string; answered: number }) {
  const [state, setState] = useState<"idle" | "confirm" | "busy" | "done" | "error">("idle");
  const [data, setData] = useState<TextSummary | null>(null);
  const [error, setError] = useState("");

  const run = async () => {
    sessionStorage.setItem(NOTICE_KEY, "1");
    setState("busy");
    try {
      setData(await api.aiSummarize(formId, fieldId, query));
      setState("done");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Zusammenfassung fehlgeschlagen."));
      setState("error");
    }
  };

  if (answered < 3) return null;
  return (
    <div className="mt-4 border-t border-line pt-3">
      {state === "idle" || state === "error" ? (
        <>
          <button className="btn-outline h-8" onClick={() => (sessionStorage.getItem(NOTICE_KEY) ? void run() : setState("confirm"))}>
            <Sparkles size={14} /> {uiText("Mit KI zusammenfassen")}
          </button>
          {state === "error" && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          )}
        </>
      ) : state === "confirm" ? (
        <div role="alertdialog" aria-labelledby={`ai-n-${fieldId}`} className="rounded-md bg-desk/70 p-3 text-sm">
          <p id={`ai-n-${fieldId}`}>
            {uiText("Die Antworten dieser Frage (im gewählten Zeitraum) werden zur Auswertung an die KI von Anthropic übertragen. E-Mail-Adressen, Telefonnummern und Links werden vorher entfernt. Weise in deiner Datenschutzerklärung darauf hin, wenn Antworten personenbezogen sein können.")}
          </p>
          <div className="mt-2 flex gap-2">
            <button className="btn-primary h-8" onClick={() => void run()}>
              {uiText("Verstanden, zusammenfassen")}
            </button>
            <button className="btn-ghost h-8" onClick={() => setState("idle")}>
              {uiText("Abbrechen")}
            </button>
          </div>
        </div>
      ) : state === "busy" ? (
        <p role="status" className="flex items-center gap-2 text-sm text-mute">
          <Sparkles size={14} className="animate-pulse text-fobu" aria-hidden="true" /> {uiText("Antworten werden ausgewertet …")}
        </p>
      ) : (
        data && (
          <div className="space-y-3">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-mute">
              <Sparkles size={13} className="text-fobu" aria-hidden="true" /> {uiText("KI-Zusammenfassung ·")} {data.analysed} {data.analysed < data.total ? (uiText("von insgesamt {0}", data.total) + " ") : ""}{uiText("Antworten")}
            </h4>
            <p className="text-sm">{data.overview}</p>
            <ol className="space-y-2.5">
              {data.themes.map((th) => (
                <li key={th.title} className="rounded-md border border-line p-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{th.title}</span>
                    <span className={`rounded-full px-2 text-[11px] font-semibold ${TONE[th.tone][1]}`}>{TONE[th.tone][0]}</span>
                    <span className="ml-auto text-xs tabular-nums text-mute">{uiText("ca.")} {th.count}×</span>
                  </div>
                  <p className="mt-1 text-sm text-ink-soft">{th.description}</p>
                  {th.quotes.length > 0 && (
                    <ul className="mt-1.5 space-y-1">
                      {th.quotes.map((q) => (
                        <li key={q} className="border-l-2 border-fobu/50 pl-2 text-sm italic text-ink-soft">
                          „{q}“
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
            <p className="text-xs text-mute">{uiText("KI-generiert – Häufigkeiten sind Schätzungen, Zitate sind gegen die Antworten geprüft.")}</p>
            <button className="btn-ghost h-7 text-xs" onClick={() => void run()}>
              {uiText("Neu zusammenfassen")}
            </button>
          </div>
        )
      )}
    </div>
  );
}
