import { uiText } from "../lib/editorLanguage";
import { useEffect, useRef, useState } from "react";
import { Monitor, RotateCcw, Smartphone, Tablet } from "lucide-react";
import type { FormDefinition } from "@fobu/schema";

/**
 * Die Vorschau ist der echte Renderer im iframe (/preview) – was man sieht, ist exakt das,
 * was Ausfüllende sehen. Definitionen gehen per postMessage nur an dieses iframe.
 */
export function Preview({ def, testFormId }: { def: FormDefinition; /** Mit Formular-ID: Schalter „Testantworten speichern“ anbieten. */ testFormId?: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [device, setDevice] = useState<"mobile" | "tablet" | "desktop">("desktop");
  const [testing, setTesting] = useState(false);

  const post = (reset = false) =>
    frame.current?.contentWindow?.postMessage({ type: "fobu:preview", definition: def, reset, testFormId: testing && testFormId ? testFormId : null }, location.origin);

  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source === frame.current?.contentWindow && e.data?.type === "fobu:preview-ready") setReady(true);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);

  // Handschlag: Das iframe kann (z. B. aus dem Cache) schneller bereit sein, als dieser Listener steht.
  // Deshalb fragt der Editor so lange nach, bis die Vorschau antwortet.
  useEffect(() => {
    if (ready) return;
    let n = 0;
    const t = setInterval(() => {
      frame.current?.contentWindow?.postMessage({ type: "fobu:preview-hello" }, location.origin);
      if (++n > 50) clearInterval(t);
    }, 200);
    return () => clearInterval(t);
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => post(), 150);
    return () => clearTimeout(t);
  }, [def, ready, testing]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center justify-center gap-1 border-b border-line bg-paper">
        <button className={`icon-btn ${device === "desktop" ? "bg-black/5 text-ink" : ""}`} aria-pressed={device === "desktop"} aria-label={uiText("Desktop-Ansicht")} onClick={() => setDevice("desktop")}>
          <Monitor size={16} />
        </button>
        <button className={`icon-btn ${device === "tablet" ? "bg-black/5 text-ink" : ""}`} aria-pressed={device === "tablet"} aria-label={uiText("Tablet-Ansicht")} onClick={() => setDevice("tablet")}>
          <Tablet size={16} />
        </button>
        <button className={`icon-btn ${device === "mobile" ? "bg-black/5 text-ink" : ""}`} aria-pressed={device === "mobile"} aria-label={uiText("Handy-Ansicht")} onClick={() => setDevice("mobile")}>
          <Smartphone size={16} />
        </button>
        <span className="mx-2 h-5 w-px bg-line" aria-hidden="true" />
        <button className="btn-ghost h-8" onClick={() => post(true)}>
          <RotateCcw size={14} /> {uiText("Neu starten")}
        </button>
        {testFormId && (
          <label className="ml-2 flex items-center gap-2 text-sm" title={uiText("Antworten werden als Test gespeichert; Bestätigungsmails und Webhooks laufen gekennzeichnet mit")}>
            <input type="checkbox" checked={testing} onChange={(e) => setTesting(e.target.checked)} />
            <span className="max-sm:sr-only">{uiText("Testantworten speichern")}</span>
            <span className="sm:hidden" aria-hidden="true">{uiText("Test")}</span>
          </label>
        )}
      </div>
      <div className="flex flex-1 justify-center overflow-auto bg-desk p-4">
        <iframe
          ref={frame}
          title={uiText("Vorschau des Formulars")}
          src="/preview"
          // Lädt das iframe neu (z. B. nach einem Update), muss der Handschlag neu beginnen.
          onLoad={() => setReady(false)}
          className={`h-full rounded-lg border border-line bg-white shadow-[var(--shadow-paper)] transition-[width] ${device === "mobile" ? "w-[390px] max-w-full max-h-[844px]" : device === "tablet" ? "w-[768px] max-w-full max-h-[1024px]" : "w-full max-w-5xl"}`}
        />
      </div>
    </div>
  );
}
