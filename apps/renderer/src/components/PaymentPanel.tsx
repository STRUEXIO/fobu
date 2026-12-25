import { uiText, uiRegion } from "../lib/standaloneLanguage";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Theme } from "@fobu/schema";
import { themeToCssVars } from "../lib/theme";

interface PaymentView {
  status: "open" | "pending" | "paid" | "failed" | "canceled" | "expired" | "refunded" | "partially_refunded";
  amount: string;
  lines: Array<{ label: string; quantity: number; total: string }>;
  provider: "stripe" | "mollie" | "transfer" | null;
  methods: Array<"stripe" | "mollie" | "transfer">;
  title: string;
  slug: string;
  theme: Theme;
  transfer?: { holder: string; iban: string; bic: string; reference: string; dueDate: string };
  /** Anmeldung storniert bzw. auf der Warteliste – dann nichts bezahlen. */
  cancelled?: boolean;
  waitlisted?: boolean;
}

const METHOD_LABEL = (methods: PaymentView["methods"]) => ({
  stripe: uiText("Online bezahlen (Karte, Apple Pay, Google Pay, SEPA …)"),
  mollie: methods.includes("stripe") ? uiText("Online bezahlen über Mollie (PayPal, SEPA, Karte …)") : uiText("Online bezahlen (PayPal, SEPA, Karte …)"),
  transfer: uiText("Per Überweisung bezahlen"),
});

const STATUS_TEXT: Record<PaymentView["status"], string> = {
  open: "",
  get pending() { return uiText("Die Zahlung wird gerade bestätigt. Das kann bei Lastschrift einige Tage dauern – du bekommst eine Mail, sobald sie da ist."); },
  get paid() { return uiText("Bezahlt – vielen Dank!"); },
  get failed() { return uiText("Die Zahlung hat nicht geklappt. Bitte versuch es noch einmal oder wähle eine andere Zahlart."); },
  get canceled() { return uiText("Die Zahlung wurde abgebrochen. Du kannst es jederzeit noch einmal versuchen."); },
  get expired() { return uiText("Die Bezahlseite ist abgelaufen. Bitte starte die Zahlung neu."); },
  get refunded() { return uiText("Der Betrag wurde erstattet."); },
  get partially_refunded() { return uiText("Ein Teil des Betrags wurde erstattet."); },
};

const fmtDate = (iso: string) => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "long" }).format(new Date(iso));
const groupIban = (iban: string) => iban.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();

/**
 * Bezahlen nach dem Absenden bzw. über den Link aus der Bestätigungsmail.
 * Der angezeigte Status kommt immer vom Server (der ihn beim Anbieter prüft) – nie aus der Rückleitung.
 */
export function PaymentPanel({ token, standalone }: { token: string; standalone?: boolean }) {
  const [data, setData] = useState<PaymentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const polls = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = async () => {
    const r = await fetch(`/api/v1/public/payments/${encodeURIComponent(token)}`).catch(() => null);
    if (!r?.ok) return setError(r?.status === 404 ? uiText("Diese Zahlung wurde nicht gefunden.") : uiText("Laden fehlgeschlagen. Bitte später erneut versuchen."));
    setData((await r.json()) as PaymentView);
  };
  useEffect(() => {
    if (standalone) document.title = uiText("Bezahlen");
    void load();
  }, []);
  // Nach der Rückkehr aus dem Checkout kurz nachfragen, bis der Anbieter bestätigt hat.
  useEffect(() => {
    if (!data || (data.status !== "pending" && !(data.status === "open" && data.provider && data.provider !== "transfer")) || polls.current >= 10) return;
    const timer = setTimeout(() => (polls.current++, void load()), 3000);
    return () => clearTimeout(timer);
  }, [data]);
  useEffect(() => {
    if (data?.status === "paid") heading.current?.focus();
  }, [data?.status]);

  const vars = useMemo(() => (standalone && data ? themeToCssVars(data.theme) : {}), [data, standalone]);
  const blocked = !!data && data.status !== "paid" && !!(data.cancelled || data.waitlisted);

  const pay = async (method: PaymentView["methods"][number]) => {
    setBusy(true);
    setError(null);
    const r = await fetch(`/api/v1/public/payments/${encodeURIComponent(token)}/checkout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method }) }).catch(() => null);
    const b = (await r?.json().catch(() => ({}))) as { url?: string; message?: string } & Partial<PaymentView>;
    if (!r?.ok) {
      setBusy(false);
      return setError(b?.message ?? uiText("Das hat nicht geklappt. Bitte erneut versuchen."));
    }
    if (b.url) return window.location.assign(b.url);
    setBusy(false);
    setData(b as PaymentView);
  };

  const panel = (
    <section class="fb-payment" aria-labelledby="fb-payment-title">
      {!data && !error && <div class="fb-loading" aria-busy="true" />}
      {error && (
        <p class="fb-alert" role="alert">
          {error}
        </p>
      )}
      {data && (
        <>
          <h2 id="fb-payment-title" class="fb-page-title" tabIndex={-1} ref={heading}>
            {data.status === "paid" ? uiText("Bezahlt") : blocked ? data.amount : uiText("Zu zahlen: {0}", data.amount)}
          </h2>
          {standalone && <p class="fb-page-desc">{data.title}</p>}
          <dl class="fb-summary-list">
            {data.lines.map((l, i) => (
              <div key={i}>
                <dt>{l.quantity > 1 ? `${l.label} × ${l.quantity}` : l.label}</dt>
                <dd>{l.total}</dd>
              </div>
            ))}
            <div>
              <dt>
                <strong>{uiText("Gesamt")}</strong>
              </dt>
              <dd>
                <strong>{data.amount}</strong>
              </dd>
            </div>
          </dl>
          {blocked ? (
            <p class="fb-banner" role="status">
              {data.cancelled ? uiText("Diese Anmeldung wurde storniert – es ist nichts mehr zu bezahlen.") : uiText("Du stehst auf der Warteliste. Bezahlen kannst du, sobald du nachrückst – wir schicken dir dann den Link.")}
            </p>
          ) : (
            STATUS_TEXT[data.status] && (
              <p class={data.status === "paid" ? "fb-notice" : "fb-banner"} role="status">
                {STATUS_TEXT[data.status]}
              </p>
            )
          )}
          {!blocked && data.provider === "transfer" && data.transfer && data.status !== "paid" && (
            <div class="fb-banner fb-transfer">
              <p>
                {uiText("Bitte überweise")} <strong>{data.amount}</strong> {uiText("bis")} {fmtDate(data.transfer.dueDate)}:
              </p>
              <dl class="fb-summary-list">
                <div>
                  <dt>{uiText("Empfänger")}</dt>
                  <dd>{data.transfer.holder}</dd>
                </div>
                <div>
                  <dt>IBAN</dt>
                  <dd>{groupIban(data.transfer.iban)}</dd>
                </div>
                {data.transfer.bic && (
                  <div>
                    <dt>BIC</dt>
                    <dd>{data.transfer.bic}</dd>
                  </div>
                )}
                <div>
                  <dt>{uiText("Verwendungszweck")}</dt>
                  <dd>
                    <strong>{data.transfer.reference}</strong>{" "}
                    <button
                      type="button"
                      class="fb-linkbtn"
                      onClick={() => void navigator.clipboard?.writeText(data.transfer!.reference).then(() => setCopied(true), () => {})}
                    >
                      {copied ? uiText("Kopiert") : uiText("Kopieren")}
                    </button>
                  </dd>
                </div>
              </dl>
              <p class="fb-hint">{uiText("Bitte den Verwendungszweck genau so angeben – damit ordnen wir die Zahlung zu.")}</p>
            </div>
          )}
          {!blocked && ["open", "failed", "canceled", "expired"].includes(data.status) && data.provider !== "transfer" && (
            <div class="fb-payment-methods">
              {data.methods.map((m) => (
                <button key={m} type="button" class={`fb-btn ${m === "transfer" ? "fb-btn--ghost" : "fb-btn--primary"}`} disabled={busy} onClick={() => void pay(m)}>
                  {METHOD_LABEL(data.methods)[m]}
                </button>
              ))}
              {!data.methods.length && <p class="fb-hint">{uiText("Bezahlen ist gerade nicht möglich. Bitte wende dich an die Veranstaltenden.")}</p>}
            </div>
          )}
          {!blocked && data.provider === "transfer" && data.status !== "paid" && data.methods.some((m) => m !== "transfer") && (
            <p class="fb-hint">
              {uiText("Lieber online?")}{" "}
              {data.methods
                .filter((m) => m !== "transfer")
                .map((m) => (
                  <button key={m} type="button" class="fb-linkbtn" disabled={busy} onClick={() => void pay(m)}>
                    {METHOD_LABEL(data.methods)[m]}
                  </button>
                ))}
            </p>
          )}
        </>
      )}
    </section>
  );

  if (!standalone) return panel;
  return (
    <div class="fb-root fb-mode-classic" style={vars}>
      <div class="fb-shell fb-shell--classic">{panel}</div>
    </div>
  );
}
