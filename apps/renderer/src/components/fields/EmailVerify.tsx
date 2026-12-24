import { useEffect, useRef, useState } from "preact/hooks";
import type { FieldOf } from "@fobu/schema";
import { useFormEnv } from "../../lib/context";
import { isVerified, setProof } from "../../lib/verify";
import { TextInput } from "./TextFields";
import type { FieldProps } from "./types";
import "./verify.css";

const TEXT = {
  de: {
    send: "Bestätigungscode senden",
    sent: (m: string) => `Wir haben dir einen 6-stelligen Code an ${m} geschickt.`,
    code: "Code aus der E-Mail",
    confirm: "Bestätigen",
    again: "Neuen Code senden",
    ok: "E-Mail-Adresse bestätigt",
    need: "Bitte bestätige deine Adresse mit einem Code, den wir dir per E-Mail schicken.",
    preview: "In der Vorschau wird die Adresse nicht per Code bestätigt.",
    wrong: "Der Code stimmt nicht.",
    expired: "Der Code ist abgelaufen. Bitte fordere einen neuen an.",
    many: "Zu viele Versuche. Bitte warte etwas und fordere dann einen neuen Code an.",
    failed: "Das hat nicht geklappt. Bitte versuche es noch einmal.",
    found: "Wir haben deine bisherigen Angaben gefunden. Beim Absenden wird deine Antwort aktualisiert.",
    take: "Bisherige Angaben übernehmen",
    taken: "Bisherige Angaben übernommen – du kannst sie jetzt ändern.",
  },
  en: {
    send: "Send confirmation code",
    sent: (m: string) => `We sent a 6-digit code to ${m}.`,
    code: "Code from the email",
    confirm: "Confirm",
    again: "Send a new code",
    ok: "Email address confirmed",
    need: "Please confirm your address with a code we'll send you by email.",
    preview: "Addresses are not confirmed by code in the preview.",
    wrong: "That code is not correct.",
    expired: "The code has expired. Please request a new one.",
    many: "Too many attempts. Please wait a bit, then request a new code.",
    failed: "That didn't work. Please try again.",
    found: "We found your previous answers. Submitting will update your response.",
    take: "Use my previous answers",
    taken: "Previous answers filled in – you can change them now.",
  },
};
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** E-Mail-Feld mit Bestätigung per Code: Code anfordern, eingeben, Nachweis fürs Absenden merken. */
export function EmailVerifyField(props: FieldProps<FieldOf<"email">>) {
  const { field, value, a11y } = props;
  const { ctl, client, versionId } = useFormEnv();
  const lang = ctl.def.settings.language;
  const L = lang.startsWith("de") ? TEXT.de : TEXT.en;
  const email = typeof value === "string" ? value.trim() : "";
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [, rerender] = useState(0);
  const [prior, setPrior] = useState<{ answers: Record<string, unknown>; other: Record<string, string> } | "taken" | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const verified = isVerified(field.id, email);
  const pending = sentTo !== null && sentTo.toLowerCase() === email.toLowerCase();

  useEffect(() => {
    if (pending) codeRef.current?.focus();
  }, [pending]);

  const failure = (status: number, message?: string) =>
    status === 422 && message && !message.includes("Code") ? message : status === 422 ? L.wrong : status === 410 ? L.expired : status === 429 ? L.many : L.failed;

  const send = async () => {
    if (!client.emailCode || busy) return;
    setBusy(true);
    setMsg(null);
    const r = await client.emailCode(versionId, field.id, email, lang);
    setBusy(false);
    if (r.ok) {
      setSentTo(email);
      setCode("");
    } else setMsg(failure(r.status, r.message));
  };

  const confirm = async (c = code) => {
    if (!client.verifyEmailCode || busy) return;
    setBusy(true);
    setMsg(null);
    const r = await client.verifyEmailCode(versionId, field.id, email, c);
    setBusy(false);
    if (r.ok && r.proof) {
      setProof(field.id, email, r.proof);
      setSentTo(null);
      rerender((n) => n + 1);
      void loadPrior(r.proof);
    } else setMsg(r.ok ? L.failed : failure(r.status, r.message));
  };

  // „Vorhandene Antwort aktualisieren“: nach der Bestätigung die bisherigen Angaben anbieten (nur im echten Formular).
  const loadPrior = async (proof: string) => {
    const s = ctl.def.settings;
    const ep = client.live;
    if (!s.updateExisting || s.uniqueFieldId !== field.id || !ep) return;
    try {
      const res = await fetch(`${ep.base}/public/versions/${encodeURIComponent(versionId)}/existing`, {
        method: "POST",
        headers: { ...ep.headers(), "content-type": "application/json" },
        body: JSON.stringify({ email, proof }),
      });
      const b = (await res.json()) as { found?: boolean; answers?: Record<string, unknown>; other?: Record<string, string> };
      if (res.ok && b.found) setPrior({ answers: b.answers ?? {}, other: b.other ?? {} });
    } catch {
      /* ohne Vorbelegung weiter */
    }
  };
  const takePrior = () => {
    if (!prior || prior === "taken") return;
    for (const [id, v] of Object.entries(prior.answers)) if (id !== field.id) ctl.setAnswer(id, v);
    for (const [id, t] of Object.entries(prior.other)) ctl.setOtherText(id, t);
    setPrior("taken");
  };

  const status = `${a11y.id}-verify`;
  const input = <TextInput {...props} a11y={{ ...a11y, describedBy: [a11y.describedBy, status].filter(Boolean).join(" ") }} />;
  if (!client.emailCode)
    return (
      <>
        {input}
        <p class="fb-verify-note">{L.preview}</p>
      </>
    );
  return (
    <div class="fb-verify">
      {input}
      <div id={status} class="fb-verify-box" aria-live="polite">
        {verified ? (
          <>
            <p class="fb-verify-ok">✓ {L.ok}</p>
            {prior === "taken" ? (
              <p class="fb-verify-note">{L.taken}</p>
            ) : (
              prior && (
                <div class="fb-verify-prior">
                  <p class="fb-verify-note">{L.found}</p>
                  <button type="button" class="fb-btn fb-btn--ghost" onClick={takePrior}>
                    {L.take}
                  </button>
                </div>
              )
            )}
          </>
        ) : pending ? (
          <>
            <p class="fb-verify-note">{L.sent(email)}</p>
            <div class="fb-verify-row">
              <label class="fb-sr" for={`${a11y.id}-code`}>
                {L.code}
              </label>
              <input
                ref={codeRef}
                id={`${a11y.id}-code`}
                class="fb-input fb-verify-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                maxLength={7}
                value={code}
                onInput={(e) => {
                  const v = e.currentTarget.value.replace(/\D/g, "").slice(0, 6);
                  setCode(v);
                  if (v.length === 6) void confirm(v);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    void confirm();
                  }
                }}
              />
              <button type="button" class="fb-btn fb-btn--primary" disabled={busy || code.length < 6} onClick={() => void confirm()}>
                {L.confirm}
              </button>
            </div>
            <button type="button" class="fb-linkbtn" disabled={busy} onClick={() => void send()}>
              {L.again}
            </button>
          </>
        ) : (
          <>
            <p class="fb-verify-note">{L.need}</p>
            <button type="button" class="fb-btn fb-btn--ghost" disabled={busy || !LOOKS_LIKE_EMAIL.test(email)} onClick={() => void send()}>
              {L.send}
            </button>
          </>
        )}
        {msg && <p class="fb-verify-error">{msg}</p>}
      </div>
    </div>
  );
}
