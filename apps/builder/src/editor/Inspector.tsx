import { useEditor } from "../lib/store";
import { lazyNamed } from "./lazy";
import { BlockInspector } from "./FieldSettings";
import { PageInspector, EndingInspector } from "./PageInspector";
import { DesignInspector } from "./DesignInspector";
import { SettingsInspector } from "./SettingsInspector";

/*
 * Seitenpanel des Editors: zeigt je nach Auswahl Frage/Block, Seite, Endseite, Design, Einstellungen,
 * Zahlung oder Automationen. Die Bereiche liegen in eigenen Dateien; Bausteine in controls.tsx.
 */

// Seltener gebrauchte Bereiche erst bei Bedarf laden.
const AutomationsPanel = lazyNamed(() => import("./AutomationsPanel"), "AutomationsPanel");
const PaymentSettings = lazyNamed(() => import("./PaymentSettings"), "PaymentSettings");

export const preloadInspectorParts = [() => import("./AutomationsPanel"), () => import("./PaymentSettings"), () => import("./Reuse")];

export function Inspector({ formId }: { formId: string }) {
  const selection = useEditor((s) => s.selection);
  if (!selection) return null;
  switch (selection.kind) {
    case "block":
      return <BlockInspector blockId={selection.id} />;
    case "page":
      return <PageInspector pageId={selection.id} />;
    case "ending":
      return <EndingInspector endingId={selection.id} />;
    case "design":
      return <DesignInspector />;
    case "settings":
      return <SettingsInspector />;
    case "payment":
      return <PaymentSettings />;
    case "automations":
      return <AutomationsPanel formId={formId} />;
    case "share":
    case "translations":
      return null;
  }
}
