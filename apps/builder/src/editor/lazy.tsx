import { uiText } from "../lib/editorLanguage";
import { type ComponentProps, type ComponentType, lazy, type ReactNode, Suspense } from "react";
import { useEditor } from "../lib/store";
import { readablePlaceholders } from "./placeholders";

/*
 * Editor-Teile, die nicht beim ersten Öffnen gebraucht werden (Einstellungsbereiche, Dialoge,
 * Rich-Text-Bearbeitung), werden erst bei Bedarf nachgeladen. So startet der Editor mit deutlich
 * weniger JavaScript.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyNamed<M extends Record<string, any>, K extends keyof M>(load: () => Promise<M>, name: K, fallback: ReactNode = <PanelLoading />) {
  const L = lazy(() => load().then((m) => ({ default: m[name] as ComponentType<ComponentProps<M[K]>> })));
  function Lazy(props: ComponentProps<M[K]>) {
    return (
      <Suspense fallback={fallback}>
        <L {...props} />
      </Suspense>
    );
  }
  Lazy.preload = load;
  return Lazy;
}

export function PanelLoading() {
  return <div className="h-16 animate-pulse rounded-md bg-black/5" aria-busy="true" aria-label={uiText("Wird geladen …")} />;
}

const loadRte = () => import("./RichTextEditor");
const LazyRte = lazy(() => loadRte().then((m) => ({ default: m.RichTextEditor })));
type RteProps = ComponentProps<typeof import("./RichTextEditor").RichTextEditor>;

/** Rich-Text-Bearbeitung: bis der Editor geladen ist, steht der Text schon an seinem Platz (ohne Springen). */
export function RichTextEditor(props: RteProps) {
  return (
    <Suspense
      fallback={
        <div className={`fb-rte ${props.className ?? ""}`} ref={props.editorRef}>
          <div className="mb-1 h-7" aria-hidden="true" />
          <div className="whitespace-pre-wrap text-ink-soft" aria-busy="true">
            <ReadableText value={props.value} placeholder={props.placeholder} />
          </div>
        </div>
      }
    >
      <LazyRte {...props} />
    </Suspense>
  );
}

/** Im Leerlauf vorladen, damit Textblöcke und Panels ohne Wartezeit erscheinen. */
export function preloadEditorParts(...loaders: Array<() => Promise<unknown>>) {
  const run = () => [loadRte, ...loaders].forEach((l) => void l().catch(() => {}));
  const w = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 2500 });
  else setTimeout(run, 800);
}

/** Vorschau bis zum Laden: Formatierung entfernt, Platzhalter lesbar („«Vorname»“). */
function ReadableText({ value, placeholder }: { value: string; placeholder?: string | undefined }) {
  const def = useEditor((st) => st.def);
  const text = readablePlaceholders(def, value.replace(/\*\*|__|\*|\[([^\]]*)\]\([^)]*\)/g, "$1"));
  return text ? <>{text}</> : <span className="text-mute">{placeholder}</span>;
}
