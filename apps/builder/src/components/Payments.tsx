import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { Copy, CreditCard, RotateCcw } from "lucide-react";
import { formatMoney } from "@fobu/engine";
import { api, ApiError, atLeast, type Level, type PaymentDetail, type PaymentStatus } from "../lib/api";

const fmt = { format: (value: Date | number) => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "medium", timeStyle: "short" }).format(value) };

export const PAYMENT: Record<PaymentStatus, { label: string; cls: string }> = {
  open: { get label() { return uiText("offen"); }, cls: "bg-warn-tint text-warn" },
  pending: { get label() { return uiText("wird bestätigt"); }, cls: "bg-fobu-tint text-fobu-deep" },
  paid: { get label() { return uiText("bezahlt"); }, cls: "bg-fobu-deep text-paper" },
  failed: { get label() { return uiText("fehlgeschlagen"); }, cls: "bg-danger-tint text-danger" },
  canceled: { get label() { return uiText("abgebrochen"); }, cls: "bg-black/5 text-ink-soft" },
  expired: { get label() { return uiText("abgelaufen"); }, cls: "bg-black/5 text-ink-soft" },
  refunded: { get label() { return uiText("erstattet"); }, cls: "bg-black/5 text-ink-soft" },
  partially_refunded: { get label() { return uiText("teilweise erstattet"); }, cls: "bg-black/5 text-ink-soft" },
};

const PROVIDER = { stripe: "Stripe", mollie: "Mollie", get transfer() { return uiText("Überweisung"); } } as const;
const EVENT: Record<string, string> = {
  get created() { return uiText("Zahlung angelegt"); },
  get checkout() { return uiText("Zahlart gewählt"); },
  get paid() { return uiText("Zahlung bestätigt (Anbieter)"); },
  get pending() { return uiText("Zahlung in Bearbeitung"); },
  get failed() { return uiText("Zahlung fehlgeschlagen"); },
  get canceled() { return uiText("Zahlung abgebrochen"); },
  get expired() { return uiText("Bezahlseite abgelaufen"); },
  get refunded() { return uiText("Erstattet"); },
  get marked_paid() { return uiText("Als bezahlt markiert"); },
  get marked_open() { return uiText("Als offen markiert"); },
  get repriced() { return uiText("Betrag angepasst (Angaben geändert)"); },
  get amount_mismatch() { return uiText("Abweichender Betrag bezahlt"); },
  get duplicate_payment() { return uiText("Doppelt bezahlt"); },
  get refund_due() { return uiText("Storniert, aber bezahlt"); },
};

export function PaymentBadge({ payment }: { payment: { status: PaymentStatus; amountCents: number; currency: string } }) {
  const s = PAYMENT[payment.status];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold ${s.cls}`}>{s.label}</span>
      <span className="text-xs tabular-nums text-mute">{formatMoney(payment.amountCents, payment.currency)}</span>
    </span>
  );
}

/** Zahlung im Antwortdetail: Positionen, Verlauf, Eingang bestätigen, erstatten. */
export function PaymentPanel({ formId, sid, access, onChanged }: { formId: string; sid: string; access: Level; onChanged: () => void }) {
  const [p, setP] = useState<PaymentDetail | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => void api.submissionPayment(formId, sid).then(setP, () => setP(null));
  useEffect(() => {
    setP(null);
    setMsg(null);
    load();
  }, [sid]);
  if (!p) return null;
  const money = (c: number) => formatMoney(c, p.currency);
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      setMsg({ ok: true, text: done });
      load();
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : uiText("Aktion fehlgeschlagen.") });
    } finally {
      setBusy(false);
    }
  };
  const canRefund = atLeast(access, "manage") && (p.status === "paid" || p.status === "partially_refunded") && p.provider !== null;
  return (
    <section className="border-b border-line px-4 py-4 print:hidden" aria-labelledby="pay-h">
      <h3 id="pay-h" className="mb-2 flex flex-wrap items-center gap-2 text-sm font-bold">
        <CreditCard size={14} aria-hidden="true" /> {uiText("Zahlung")}
        <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold ${PAYMENT[p.status].cls}`}>{PAYMENT[p.status].label}</span>
        <span className="font-normal text-mute">{p.provider ? PROVIDER[p.provider] : uiText("Zahlart noch nicht gewählt")}</span>
      </h3>
      <table className="w-full text-sm">
        <tbody>
          {p.lines.map((l) => (
            <tr key={l.id}>
              <td className="py-0.5">{l.quantity > 1 ? `${l.label} × ${l.quantity}` : l.label}</td>
              <td className="py-0.5 text-right tabular-nums">{money(l.totalCents)}</td>
            </tr>
          ))}
          <tr className="border-t border-line font-semibold">
            <td className="py-1">{uiText("Gesamt")}</td>
            <td className="py-1 text-right tabular-nums">{money(p.amountCents)}</td>
          </tr>
          {p.refundedCents > 0 && (
            <tr className="text-mute">
              <td>{uiText("davon erstattet")}</td>
              <td className="text-right tabular-nums">{money(p.refundedCents)}</td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="mt-1 text-xs text-mute">
        {uiText("Verwendungszweck")} <span className="font-mono">{p.reference}</span>
        {p.paidAt ? (" " + uiText("· bezahlt am {0}", fmt.format(new Date(p.paidAt)))) : ""}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {p.payLink && p.status !== "paid" && (
          <button className="btn-ghost h-8" onClick={() => void navigator.clipboard?.writeText(p.payLink!).then(() => setMsg({ ok: true, text: uiText("Bezahllink kopiert – z. B. für eine Erinnerung.") }), () => {})}>
            <Copy size={14} /> {uiText("Bezahllink kopieren")}
          </button>
        )}
        {atLeast(access, "edit") && p.status !== "paid" && p.status !== "refunded" && p.status !== "partially_refunded" && (
          <button className="btn-outline h-8" disabled={busy} onClick={() => void act(() => api.markPayment(formId, sid, true, window.prompt(uiText("Notiz (optional), z. B. „Kontoauszug 12.10.“")) ?? undefined), uiText("Als bezahlt markiert."))}>
            {uiText("Zahlungseingang bestätigen")}
          </button>
        )}
        {atLeast(access, "edit") && p.status === "paid" && (p.provider === "transfer" || p.provider === null) && (
          <button className="btn-ghost h-8" disabled={busy} onClick={() => window.confirm(uiText("Zahlung wieder auf „offen“ setzen?")) && void act(() => api.markPayment(formId, sid, false), uiText("Wieder offen."))}>
            {uiText("Doch nicht bezahlt")}
          </button>
        )}
        {canRefund && (
          <button
            className="btn-ghost h-8 text-danger"
            disabled={busy}
            onClick={() => {
              const left = (p.amountCents - p.refundedCents) / 100;
              const raw = window.prompt(uiText("Wie viel erstatten? (höchstens {0})", left.toFixed(2).replace(".", ",")), left.toFixed(2).replace(".", ","));
              if (!raw) return;
              const cents = Math.round(Number(raw.replace(",", ".")) * 100);
              if (!(cents > 0)) return;
              void act(() => api.refundPayment(formId, sid, cents), p.provider === "transfer" ? uiText("Erstattung vermerkt – bitte selbst überweisen.") : uiText("Erstattung ausgelöst."));
            }}
          >
            <RotateCcw size={14} /> {uiText("Erstatten")}
          </button>
        )}
      </div>
      {p.events
        ?.filter((e) => e.type === "duplicate_payment" || e.type === "amount_mismatch" || (e.type === "refund_due" && p.status !== "refunded"))
        .map((e) => (
          <p key={e.id} role="alert" className="mt-2 rounded-md bg-danger-tint px-3 py-2 text-sm text-danger">
            <b>{EVENT[e.type]}:</b> {e.note}
          </p>
        ))}
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`mt-2 text-sm ${msg.ok ? "text-fobu-deep" : "text-danger"}`}>
          {msg.text}
        </p>
      )}
      {p.events && p.events.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-xs font-semibold text-mute">{uiText("Verlauf (")}{p.events.length})</summary>
          <ol className="mt-1 space-y-1">
            {p.events.map((e) => (
              <li key={e.id} className="text-xs">
                <span className="font-semibold">{EVENT[e.type] ?? e.type}</span>
                {e.amountCents !== null && e.type === "refunded" ? (" " + uiText("({0} insgesamt)", money(e.amountCents))) : ""}
                {e.note ? ` – ${e.note}` : ""}
                <span className="text-mute">
                  {" "}
                  · {e.author ? `${e.author} · ` : ""}
                  {fmt.format(new Date(e.createdAt))}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
