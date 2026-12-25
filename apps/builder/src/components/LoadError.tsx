import { uiText } from "../lib/editorLanguage";
import { AlertTriangle, RotateCw } from "lucide-react";

/** Einheitlicher Fehlerzustand beim Laden: verständliche Meldung und „Erneut versuchen“. */
export function LoadError({ message, onRetry, compact = false }: { message: string; onRetry?: () => void; compact?: boolean }) {
  return (
    <div role="alert" className={compact ? "flex flex-wrap items-center gap-3 rounded-md bg-danger-tint p-3 text-sm text-danger" : "grid h-full place-items-center p-6 text-center"}>
      <div className={compact ? "contents" : "max-w-md space-y-4"}>
        <p className={compact ? "flex items-center gap-2 font-semibold" : "flex flex-col items-center gap-2 font-semibold"}>
          <AlertTriangle size={compact ? 16 : 28} aria-hidden="true" className="text-danger" />
          {message}
        </p>
        {onRetry && (
          <button className="btn-outline" onClick={onRetry}>
            <RotateCw size={15} aria-hidden="true" /> {uiText("Erneut versuchen")}
          </button>
        )}
      </div>
    </div>
  );
}
