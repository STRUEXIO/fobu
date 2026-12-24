import { useLayoutEffect, useRef } from "preact/hooks";
import { useFormEnv } from "../lib/context";
import { t } from "../lib/i18n";
import { BlockView } from "./BlockView";
import { Branding, DraftNotice, Duration, MailNotice, ResumeNotice, ResultsNotice, ResultsTeaser, SaveForLater, focusField, Honeypot, Logo, SubmitError } from "./Common";
import { ReviewView } from "./ReviewView";

/** Eine Frage pro Bildschirm. Enter = weiter, Umschalt+Enter = neue Zeile, A–Z = Option wählen. */
export function ConversationalView() {
  const { ctl } = useFormEnv();
  const step = ctl.steps[ctl.currentIndex] ?? ctl.steps[0];
  const stageRef = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const funnel = ctl.def.settings.mode === "funnel";

  // Nummer der Frage (nur Feld-Schritte zählen).
  const fieldSteps = ctl.steps.filter((s) => s.fieldId);
  const number = step?.fieldId ? fieldSteps.findIndex((s) => s.id === step.id) + 1 : undefined;
  const error = step?.fieldId ? ctl.errors[step.fieldId] : undefined;

  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (step?.fieldId) focusField(step.fieldId);
    else (stageRef.current?.querySelector("h2, h3, h4, p") as HTMLElement | null)?.focus?.();
  }, [step?.id]);

  useLayoutEffect(() => {
    if (error && step?.fieldId) focusField(step.fieldId);
  }, [ctl.attempt]);

  if (!step) return null;
  if (ctl.reviewing) {
    return (
      <div class="fb-shell fb-shell--classic">
        <header class="fb-header">
          <Logo />
          <h1 class="fb-title-small">{ctl.def.title}</h1>
        </header>
        <ReviewView />
        <Branding />
      </div>
    );
  }
  const progress = ctl.total > 0 ? ctl.currentIndex / ctl.total : 0;
  const needsOk = !step.fieldId || !["single_choice", "yes_no", "rating", "nps", "scale"].includes(ctl.idx.fieldById.get(step.fieldId)!.type) || ctl.isLast;
  const field = step.fieldId ? ctl.idx.fieldById.get(step.fieldId) : undefined;
  const longText = field?.type === "long_text";

  return (
    <div class={`fb-shell fb-shell--conv${funnel ? " fb-shell--funnel" : ""}`}>
      {ctl.def.settings.showProgress && (
        <div
          class="fb-progress"
          role="progressbar"
          aria-label="Fortschritt"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
        >
          <span style={{ transform: `scaleX(${progress})` }} />
        </div>
      )}
      <header class="fb-header fb-header--conv">
        <Logo />
        <h1 class="fb-title-small">{ctl.def.title}</h1>
        {ctl.currentIndex === 0 && <Duration />}
      </header>

      <DraftNotice />
      <ResumeNotice />
      <MailNotice />
      {ctl.currentIndex === 0 && <ResultsTeaser />}

      <form
        class="fb-form fb-form--conv"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void ctl.next();
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.isComposing) return;
          const target = e.target as HTMLElement;
          if (target.tagName === "BUTTON" || target.tagName === "A" || target.tagName === "SELECT") return;
          if (target.tagName === "TEXTAREA" && e.shiftKey) return;
          e.preventDefault();
          void ctl.next();
        }}
        aria-busy={ctl.status === "submitting" || ctl.waitingForTransfers}
      >
        <Honeypot onInput={ctl.setHoneypot} />
        <div key={step.id} ref={stageRef} class={`fb-stage${ctl.direction > 0 ? " fb-enter-next" : ctl.direction < 0 ? " fb-enter-prev" : ""}`}>
          {step.blockIds.map((id) => {
            const block = ctl.idx.blockById.get(id)!.block;
            return <BlockView key={id} block={block} large number={id === step.fieldId ? number : undefined} />;
          })}

          <SubmitError />
        <SaveForLater />
          {ctl.isLast && !ctl.def.settings.reviewBeforeSubmit && <ResultsNotice />}

          <div class="fb-conv-actions">
            {(needsOk || error) && (
              <button type="submit" class="fb-btn fb-btn--primary" disabled={ctl.status === "submitting" || ctl.waitingForTransfers}>
                {ctl.status === "submitting" ? t.submitting : ctl.waitingForTransfers ? t.transfersWaiting : ctl.isLast && !ctl.def.settings.reviewBeforeSubmit ? t.submit : t.ok}
                {!ctl.isLast && (
                  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                    <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                )}
              </button>
            )}
            {needsOk && (
              <span class="fb-enter-hint" aria-hidden="true">
                {longText ? (
                  <>
                    <kbd>Enter ↵</kbd> {t.enterToContinue}, {t.shiftEnterNewline}
                  </>
                ) : (
                  <>
                    {t.orPress} <kbd>Enter ↵</kbd>
                  </>
                )}
              </span>
            )}
          </div>
        </div>
      </form>

      <nav class="fb-conv-nav" aria-label="Fragen">
        <button type="button" class="fb-iconbtn fb-iconbtn--solid" onClick={ctl.back} disabled={ctl.currentIndex === 0 || !ctl.def.settings.allowBack} aria-label={t.back}>
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path d="M3.5 10l4.5-4.5 4.5 4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <button type="button" class="fb-iconbtn fb-iconbtn--solid" onClick={() => void ctl.next()} disabled={ctl.isLast} aria-label={t.next}>
          <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path d="M3.5 6l4.5 4.5 4.5-4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
        <span class="fb-sr" aria-live="polite">
          {t.progress(ctl.currentIndex + 1, ctl.total)}
        </span>
      </nav>
      <Branding />
    </div>
  );
}
