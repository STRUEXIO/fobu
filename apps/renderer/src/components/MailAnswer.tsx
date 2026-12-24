import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { FormDefinition } from "@fobu/schema";
import { renderTemplate } from "@fobu/engine";
import type { FormClient } from "../lib/client";
import { FormContext, type FormEnv } from "../lib/context";
import { useFormController } from "../lib/controller";
import { t } from "../lib/i18n";
import { themeAttrs, themeToCssVars } from "../lib/theme";
import { FieldView } from "./FieldView";

type Phase = "waiting" | "saving" | "saved" | "failed";

/**
 * „Sofort werten“: Antwortknopf aus der Einladungsmail. Zeigt die Frage genau wie im Formular (Terminumfrage mit
 * Datumskacheln, Auswahl, Skala …) mit der Antwort aus der Mail. Gespeichert wird erst, wenn die Seite wirklich
 * sichtbar ist (Mailfilter, die Links vorab öffnen, lösen so nichts aus) – per POST, nie über den Link selbst.
 * Jede weitere Änderung hier speichert sofort. Passt die Antwort nicht für „sofort“, geht es im Formular weiter.
 */
export function MailAnswer({
  def: original,
  versionId,
  client,
  token,
  fieldKey,
  rawValue,
  initialAnswers,
  hidden,
  remaining,
  onNeedsForm,
}: {
  def: FormDefinition;
  versionId: string;
  client: FormClient;
  token: string;
  fieldKey: string;
  /** Wert aus dem Link – beim ersten Speichern so geschickt, damit der Server frühere Angaben (andere Termine) ergänzt. */
  rawValue: string;
  initialAnswers: Record<string, unknown>;
  hidden: Record<string, string>;
  remaining?: Record<string, number>;
  onNeedsForm: () => void;
}) {
  // Klassische Darstellung: kein automatisches Weiterschalten (das würde absenden).
  const def = useMemo(() => ({ ...original, settings: { ...original.settings, mode: "classic" as const } }), [original]);
  const ctl = useFormController({ def, versionId, client, draftKey: null, initialAnswers, hidden });
  const field = ctl.idx.fieldByKey.get(fieldKey);
  const value = field ? ctl.answers[field.id] : undefined;
  const [phase, setPhase] = useState<Phase>("waiting");
  const [ending, setEnding] = useState<string | null>(null);
  const sent = useRef<string | null>(null);
  const started = useRef(false);

  const save = async (answer: unknown, raw?: string, retried = false): Promise<void> => {
    sent.current = JSON.stringify(answer);
    setPhase("saving");
    try {
      const r = await fetch(`/api/v1/public/invites/${encodeURIComponent(token)}/answer`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: fieldKey, ...(raw !== undefined ? { value: raw } : { answer }), hidden, language: document.documentElement.lang || undefined }),
      });
      // Zu viele Anfragen (z. B. viele Tipps hintereinander): kurz warten und noch einmal.
      if (r.status === 429 && !retried) {
        await new Promise((res) => setTimeout(res, Math.min(10, Number(r.headers.get("retry-after")) || 3) * 1000));
        return save(answer, raw, true);
      }
      const data = (await r.json().catch(() => ({}))) as { needsForm?: boolean; endingId?: string | null; value?: unknown };
      if (data.needsForm) return onNeedsForm();
      if (!r.ok) return setPhase("failed");
      if (data.endingId !== undefined) setEnding(def.endings.find((e) => e.id === data.endingId)?.title ?? def.endings[0]?.title ?? null);
      // Der Server ergänzt ggf. frühere Angaben (andere Termine) – hier übernehmen, ohne erneut zu speichern.
      if (field && data.value !== undefined && JSON.stringify(data.value) !== sent.current) {
        sent.current = JSON.stringify(data.value);
        ctl.setAnswer(field.id, data.value);
      }
      setPhase("saved");
    } catch {
      setPhase("failed");
    }
  };

  // Erstes Speichern erst, wenn die Seite sichtbar ist.
  useEffect(() => {
    if (!field || value === undefined) return onNeedsForm();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => {
      if (document.visibilityState !== "visible" || timer) return;
      timer = setTimeout(() => {
        started.current = true;
        void save(value, rawValue);
      }, 700);
    };
    go();
    document.addEventListener("visibilitychange", go);
    return () => {
      document.removeEventListener("visibilitychange", go);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // Änderungen auf der Seite: kurz warten (mehrere Tipps hintereinander), dann speichern.
  useEffect(() => {
    if (!started.current || value === undefined || JSON.stringify(value) === sent.current) return;
    const timer = setTimeout(() => void save(value), 350);
    return () => clearTimeout(timer);
  }, [JSON.stringify(value)]);

  const env: FormEnv = useMemo(
    () => ({ ctl, client, versionId, remaining: remaining ?? {}, tpl: (text: string) => renderTemplate(text, ctl.idx, { answers: ctl.flow.answers, other: ctl.other, vars: ctl.flow.variables, hidden: ctl.flow.hidden }) }),
    [ctl, client, versionId, remaining],
  );
  if (!field) return null;
  return (
    <div class="fb-root fb-mode-classic" style={themeToCssVars(def.theme)} {...themeAttrs(def.theme)}>
      <FormContext.Provider value={env}>
        <main class="fb-shell fb-shell--classic">
          <header class="fb-header">
            {def.theme.logoUrl && <img class="fb-logo" src={def.theme.logoUrl} alt="" />}
            <h1 class="fb-title">{def.title}</h1>
          </header>
          <div class="fb-notice" role="status" aria-live="polite">
            <p>{phase === "saved" ? `${ending ?? t.mailSaved} ${t.mailChange}` : phase === "failed" ? t.mailFailed : t.mailSaving}</p>
          </div>
          <div class="fb-form">
            <section class="fb-page">
              <div class="fb-blocks">
                <FieldView field={field} />
              </div>
            </section>
          </div>
        </main>
      </FormContext.Provider>
    </div>
  );
}
