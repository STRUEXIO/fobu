import { uiText } from "../lib/editorLanguage";
import { Plus, Trash2 } from "lucide-react";
import type { Draft } from "immer";
import { type Rule } from "@fobu/schema";
import { parseExpression } from "@fobu/engine";
import { shortId } from "../lib/ids";
import { ops, useEditor } from "../lib/store";
import { lazyNamed } from "./lazy";
import { ConditionEditor, fieldsBefore } from "./ConditionEditor";
import { Section, Toggle, TextInput, Panel } from "./controls";

/* Seitenpanel für Seiten (Titel, Logik) und Endseiten. */

const SaveToLibrary = lazyNamed(() => import("./Reuse"), "SaveToLibrary", null);

export function PageInspector({ pageId }: { pageId: string }) {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const pageIndex = def.pages.findIndex((p) => p.id === pageId);
  const page = def.pages[pageIndex];
  if (!page) return null;
  const fields = fieldsBefore(def, pageIndex, Number.MAX_SAFE_INTEGER);
  const later = def.pages.slice(pageIndex + 1);
  const varNames = [...def.variables.map((v) => v.name), ...(def.scoring.enabled ? [def.scoring.variable] : [])].filter((n, i, a) => a.indexOf(n) === i);

  const updateRule = (ri: number, fn: (r: Draft<Rule>) => void) =>
    change((d) => {
      fn(d.pages[pageIndex]!.rules[ri]!);
    }, `rule:${page.rules[ri]!.id}`);

  return (
    <Panel title={uiText("Seite {0}", pageIndex + 1)} onClose={() => select(null)}>
      <Section title={uiText("Seite")}>
        <TextInput label={uiText("Titel")} value={page.title} onChange={(v) => change((d) => void (d.pages[pageIndex]!.title = v), `pagetitle:${pageId}`)} />
        <label className="block">
          <span className="label">{uiText("Einleitung")}</span>
          <textarea className="input h-20 py-2" value={page.description ?? ""} onChange={(e) => change((d) => void (d.pages[pageIndex]!.description = e.target.value || undefined), `pagedesc:${pageId}`)} />
        </label>
        <SaveToLibrary key={page.id} kind="page" title={page.title} blocks={page.blocks} defaultName={page.title ?? uiText("{0} – Seite {1}", def.title, pageIndex + 1)} />
      </Section>
      <Section title={uiText("Nach dieser Seite")}>
        <p className="text-xs text-mute">{uiText("Regeln laufen der Reihe nach. Variablen werden in jeder passenden Regel gesetzt; der erste passende Sprung gewinnt.")}</p>
        {page.rules.map((rule, ri) => {
          const jump = rule.actions.find((a) => a.type === "jump");
          const setVar = rule.actions.find((a) => a.type === "set_variable");
          const target = jump?.type === "jump" ? (jump.to.kind === "page" ? `page:${jump.to.pageId}` : `ending:${jump.to.endingId}`) : "";
          let exprError: string | null = null;
          if (setVar?.type === "set_variable") {
            try {
              parseExpression(setVar.expression);
            } catch (e) {
              exprError = (e as Error).message;
            }
          }
          return (
            <div key={rule.id} className="space-y-2 rounded-lg border border-line p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold">{uiText("Regel")} {ri + 1}</span>
                <button className="icon-btn size-7" aria-label={uiText("Regel {0} entfernen", ri + 1)} onClick={() => change((d) => void d.pages[pageIndex]!.rules.splice(ri, 1))}>
                  <Trash2 size={14} />
                </button>
              </div>
              <span className="label">{uiText("Wenn")}</span>
              <ConditionEditor
                value={rule.when}
                sources={{ def, fields }}
                emptyLabel={uiText("Immer.")}
                onChange={(c) => updateRule(ri, (r) => void (c ? (r.when = c) : delete r.when))}
              />
              <label className="block">
                <span className="label">{uiText("Dann springe zu")}</span>
                <select
                  className="input"
                  value={target}
                  onChange={(e) =>
                    updateRule(ri, (r) => {
                      r.actions = r.actions.filter((a) => a.type !== "jump");
                      const [kind, id] = e.target.value.split(":") as [string, string];
                      if (kind === "page") r.actions.push({ type: "jump", to: { kind: "page", pageId: id } });
                      if (kind === "ending") r.actions.push({ type: "jump", to: { kind: "ending", endingId: id } });
                    })
                  }
                >
                  <option value="">{uiText("– nächste Seite –")}</option>
                  {later.map((p) => (
                    <option key={p.id} value={`page:${p.id}`}>
                      {uiText("Seite")} {def.pages.indexOf(p) + 1}
                      {p.title ? ` – ${p.title}` : ""}
                    </option>
                  ))}
                  {def.endings.map((e, i) => (
                    <option key={e.id} value={`ending:${e.id}`}>
                      {uiText("Endseite")} {i + 1} – {e.title}
                    </option>
                  ))}
                </select>
              </label>
              {varNames.length > 0 && (
                <div className="grid grid-cols-[auto_1fr] items-center gap-2">
                  <select
                    className="input h-8 w-28"
                    aria-label={uiText("Variable setzen")}
                    value={setVar?.type === "set_variable" ? setVar.variable : ""}
                    onChange={(e) =>
                      updateRule(ri, (r) => {
                        r.actions = r.actions.filter((a) => a.type !== "set_variable");
                        if (e.target.value) r.actions.push({ type: "set_variable", variable: e.target.value, expression: setVar?.type === "set_variable" ? setVar.expression : "0" });
                      })
                    }
                  >
                    <option value="">{uiText("Variable …")}</option>
                    {varNames.map((n) => (
                      <option key={n} value={n}>
                        {n} =
                      </option>
                    ))}
                  </select>
                  {setVar?.type === "set_variable" && (
                    <input
                      className={`input h-8 font-mono text-xs ${exprError ? "border-danger" : ""}`}
                      aria-label={uiText("Formel")}
                      value={setVar.expression}
                      onChange={(e) =>
                        updateRule(ri, (r) => {
                          const a = r.actions.find((x) => x.type === "set_variable");
                          if (a && a.type === "set_variable") a.expression = e.target.value || "0";
                        })
                      }
                    />
                  )}
                  {exprError && <span className="col-span-2 text-xs text-danger">{exprError}</span>}
                </div>
              )}
            </div>
          );
        })}
        <button
          className="btn-ghost h-8 px-2 text-fobu"
          onClick={() =>
            change((d) => {
              const firstTarget = d.pages[pageIndex + 1]
                ? { kind: "page" as const, pageId: d.pages[pageIndex + 1]!.id }
                : { kind: "ending" as const, endingId: d.endings[0]!.id };
              d.pages[pageIndex]!.rules.push({ id: shortId(), actions: [{ type: "jump", to: firstTarget }] });
            })
          }
        >
          <Plus size={14} /> {uiText("Regel hinzufügen")}
        </button>
      </Section>
    </Panel>
  );
}

/* ---------- Endseite ---------- */
export function EndingInspector({ endingId }: { endingId: string }) {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const i = def.endings.findIndex((e) => e.id === endingId);
  const ending = def.endings[i];
  if (!ending) return null;
  const isDefault = (def.defaultEndingId ?? def.endings[0]!.id) === endingId;
  return (
    <Panel title={uiText("Endseite {0}", i + 1)} onClose={() => select(null)}>
      <Section title={uiText("Verhalten")}>
        <Toggle label={uiText("Standard-Endseite")} hint={uiText("Wird gezeigt, wenn keine Regel eine andere wählt")} checked={isDefault} onChange={(v) => v && change((d) => void (d.defaultEndingId = endingId))} />
        <TextInput
          label={uiText("Weiterleitung nach Abschluss")}
          value={ending.redirectUrl}
          placeholder="https://…"
          hint={uiText("Platzhalter möglich, z. B. ?name={{field:vorname}}")}
          onChange={(v) => change((d) => void (v ? (d.endings[i]!.redirectUrl = v) : delete d.endings[i]!.redirectUrl), `redir:${endingId}`)}
        />
        {ending.redirectUrl && <TextInput label={uiText("Beschriftung des Links")} value={ending.buttonLabel} onChange={(v) => change((d) => void (v ? (d.endings[i]!.buttonLabel = v) : delete d.endings[i]!.buttonLabel))} />}
      </Section>
      {def.endings.length > 1 && (
        <div className="p-4">
          <button
            className="btn-outline w-full text-danger hover:border-danger"
            onClick={() => {
              change((d) => ops.removeEnding(d, endingId));
              select(null);
            }}
          >
            <Trash2 size={15} /> {uiText("Endseite löschen")}
          </button>
        </div>
      )}
    </Panel>
  );
}

