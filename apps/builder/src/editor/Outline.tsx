import { uiText } from "../lib/editorLanguage";
import { GitBranch } from "lucide-react";
import { isField } from "@fobu/schema";
import { catalogFor } from "../lib/catalog";
import { useEditor } from "../lib/store";

const plain = (s: string) => s.replace(/\{\{[^}]*\}\}/g, "…").replace(/\*\*|\*/g, "");

/** Seiten- und Fragenübersicht für lange Formulare: anklicken springt zur Stelle. */
export function Outline() {
  const def = useEditor((s) => s.def)!;
  const selection = useEditor((s) => s.selection);
  const select = useEditor((s) => s.select);
  const jump = (id: string, kind: "block" | "page") => {
    select({ kind, id });
    setTimeout(() => document.querySelector(kind === "block" ?`[data-block-id="${id}"]` : `[data-page-id="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 30);
  };
  let n = 0;
  return (
    <nav aria-label={uiText("Übersicht der Fragen")} className="h-full overflow-y-auto border-r border-line bg-paper p-3 text-sm">
      <p className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-mute">{uiText("Übersicht")}</p>
      <ol className="space-y-3">
        {def.pages.map((p, pi) => (
          <li key={p.id}>
            {def.pages.length > 1 && (
              <button className={`mb-1 w-full truncate rounded px-1 text-left text-xs font-bold ${selection?.kind === "page" && selection.id === p.id ? "text-fobu" : "text-ink-soft"}`} onClick={() => jump(p.id, "page")}>
                {uiText("Seite")} {pi + 1}
                {p.title ? ` · ${p.title}` : ""}
                {p.rules.length > 0 && <GitBranch size={11} className="ml-1 inline text-warn" aria-label={uiText("mit Regeln")} />}
              </button>
            )}
            <ol className="space-y-0.5">
              {p.blocks.map((b) => {
                const active = selection?.kind === "block" && selection.id === b.id;
                const field = isField(b);
                if (field) n++;
                const label = field ? plain(b.label) || catalogFor(b.type).label : "text" in b ? plain(String(b.text)).slice(0, 60) || catalogFor(b.type).label : catalogFor(b.type).label;
                return (
                  <li key={b.id}>
                    <button
                      className={`flex w-full items-baseline gap-1.5 rounded px-1.5 py-1 text-left ${active ? "bg-fobu-tint font-semibold text-fobu-deep" : "hover:bg-black/5"} ${field ? "" : "text-mute"}`}
                      aria-current={active ? "true" : undefined}
                      onClick={() => jump(b.id, "block")}
                    >
                      <span className="w-5 shrink-0 text-right text-[11px] tabular-nums text-mute">{field ? n : ""}</span>
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {b.visibleIf && <GitBranch size={11} className="shrink-0 text-warn" aria-label={uiText("mit Bedingung")} />}
                    </button>
                  </li>
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </nav>
  );
}
