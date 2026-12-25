import { uiText, uiRegion } from "../lib/standaloneLanguage";
import { useEffect, useRef, useState } from "preact/hooks";
import type { FormDefinition } from "@fobu/schema";
import { FormApp } from "./FormApp";
import { MessageView } from "./EndingView";
import type { FormClient } from "../lib/client";
import { LocalClient, TestClient } from "../lib/client-local";
import { t } from "../lib/i18n";
import { readUrlParams } from "../lib/prefill";

/*
 * Beispielseiten und Editor-Vorschau – eigener Teil, damit veröffentlichte Formulare ihn nicht mitladen.
 */

/** Beispiele (inkl. zod zum Normalisieren) werden nur auf Demo-Seiten nachgeladen. */
const loadExamples = () => import("@fobu/examples");

export function Demo({ slug }: { slug: string }) {
  const [def, setDef] = useState<FormDefinition | null | undefined>(undefined);
  const [client] = useState(() => new LocalClient());
  useEffect(() => {
    loadExamples().then((m) => setDef(uiRegion() === "en-GB" ? (m.bundledTemplates("en").templates.find(t => t.slug === slug)?.input as FormDefinition | undefined) ?? null : m.getExample(slug) ?? null), () => setDef(null));
  }, [slug]);
  if (def === undefined) return <div class="fb-loading" aria-busy="true" />;
  if (!def) return <MessageView title={t.notFoundTitle} body={t.notFoundBody} />;
  const { hidden, answers } = readUrlParams(def, location.search);
  return <FormApp def={def} versionId={`demo-${slug}`} client={client} draftKey={`demo-${slug}`} hidden={hidden} initialAnswers={answers} />;
}

export /** Editor-Vorschau: nimmt Definitionen nur vom einbettenden Fenster entgegen. */
function Preview() {
  const [def, setDef] = useState<FormDefinition | null>(null);
  const [rev, setRev] = useState(0);
  const [client, setClient] = useState<FormClient>(() => new LocalClient());
  const [testing, setTesting] = useState(false);
  const testRef = useRef<string | null>(null);
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // Nur vom Editor auf demselben Ursprung. Bewusst kein Vergleich e.source === window.parent:
      // WebKit/Safari liefert dort ein anderes Proxy-Objekt – die Vorschau blieb dadurch leer.
      if (e.origin !== location.origin || window.parent === window) return;
      // Der Editor fragt nach, solange er noch keine Bereitschaft gesehen hat (Wettlauf beim Laden aus dem Cache).
      if (e.data?.type === "fobu:preview-hello") return void window.parent.postMessage({ type: "fobu:preview-ready" }, "*");
      if (e.data?.type !== "fobu:preview") return;
      // Der Editor schickt eine bereits validierte, normalisierte Definition.
      const d = e.data.definition as FormDefinition | undefined;
      if (d && d.schemaVersion === 1 && Array.isArray(d.pages) && d.pages.length > 0 && Array.isArray(d.endings) && d.endings.length > 0) {
        setDef(d);
        // Testmodus: echte (als Test gekennzeichnete) Antworten über die Editor-API.
        const testId = typeof e.data.testFormId === "string" ? (e.data.testFormId as string) : null;
        if (testId !== testRef.current) {
          testRef.current = testId;
          setTesting(!!testId);
          setClient(testId ? new TestClient(testId) : new LocalClient());
          setRev((r) => r + 1);
        }
        if (e.data.reset) setRev((r) => r + 1);
      }
    };
    window.addEventListener("message", onMessage);
    window.parent?.postMessage({ type: "fobu:preview-ready" }, "*");
    return () => window.removeEventListener("message", onMessage);
  }, []);
  if (!def) return <div class="fb-loading" aria-busy="true" />;
  return (
    <>
      {testing && (
        <p class="fb-test-banner" role="status">
          {uiText("Testmodus: Antworten werden als Test gespeichert")}
        </p>
      )}
      <FormApp key={rev} def={def} versionId="preview" client={client} draftKey={null} />
    </>
  );
}

export function Index() {
  const [examples, setExamples] = useState<Array<{ slug: string; title: string; description: string }>>([]);
  useEffect(() => {
    document.title = uiText("Fobu – Beispielformulare");
    void loadExamples().then((m) => setExamples(m.bundledTemplates(uiRegion()).templates.slice(0, m.EXAMPLES.length)));
  }, []);
  return (
    <div class="fb-index">
      <h1>{uiText("Beispielformulare")}</h1>
      <p>{uiText("Alle Eingaben bleiben in deinem Browser.")}</p>
      <ul>
        {examples.map((ex) => (
          <li key={ex.slug}>
            <a href={`/demo/${ex.slug}${uiRegion() === "en-GB" ? "?lang=en" : ""}`}>{ex.title}</a>
            <span>{ex.description}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

