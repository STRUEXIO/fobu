import { afterEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { processDueJobs } from "../src/jobs";
import { verifyPaymentToken, verifyStripeSignature } from "../src/payments";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

type Call = { url: string; method: string; body: string; headers: Record<string, string> };
function fakeFetch(handler: (call: Call) => { status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(input), method: init.method ?? "GET", body: typeof init.body === "string" ? init.body : "", headers: Object.fromEntries(new Headers(init.headers).entries()) };
    calls.push(call);
    const r = handler(call);
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}

const ENV = { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_test", MOLLIE_API_KEY: "test_mollie" };

async function paidForm(handler: (call: Call) => { status?: number; json?: unknown }, extra?: (draft: any) => void) {
  const fake = fakeFetch(handler);
  t = await setup(ENV, { fetch: fake.f });
  await t.login();
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Sommercamp" } }));
  const detail = await body(await t.req(`/v1/forms/${created.id}`));
  const draft = detail.draft;
  const emailId = draft.pages[0].blocks[1].id;
  draft.pages[0].blocks.push({ id: "f_kinder", key: "kinder", type: "number", label: "Anzahl Kinder", required: true });
  draft.payment = {
    enabled: true,
    description: "Sommercamp 2027",
    methods: ["stripe", "mollie", "transfer"],
    items: [{ id: "i1", label: "Teilnahme", price: 12.5, quantityFieldId: "f_kinder" }],
    transfer: { holder: "linde e.V.", iban: "DE89370400440532013000", bic: "COBADEFFXXX", dueDays: 10 },
  };
  extra?.(draft);
  const saved = await body(await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } }));
  expect(saved.lint.filter((i: { code: string }) => i.code.startsWith("payment"))).toEqual([]);
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const submit = async (kinder: number, extra: Record<string, unknown> = {}) => {
    const r = await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [draft.pages[0].blocks[0].id]: "Ada", [emailId]: "ada@example.org", f_kinder: kinder }, ...extra } });
    expect(r.status).toBe(201);
    return body(r);
  };
  return { id: created.id as string, slug: created.slug as string, submit, fake, emailId: emailId as string };
}

const signed = (payload: unknown) => {
  const raw = JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  return { raw, sig: `t=${ts},v1=${createHmac("sha256", ENV.STRIPE_WEBHOOK_SECRET).update(`${ts}.${raw}`).digest("hex")}` };
};
const worker = () => processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });

describe("Zahlungen", () => {
  it("Stripe: Betrag vom Server, Checkout, signierter Webhook genau einmal, Erstattung", async () => {
    const f = await paidForm((c) => {
      if (c.url.endsWith("/v1/checkout/sessions") && c.method === "POST") return { json: { id: "cs_1", url: "https://checkout.stripe.test/cs_1" } };
      if (c.url.endsWith("/v1/checkout/sessions/cs_1")) return { json: { id: "cs_1", status: "open", payment_status: "unpaid" } };
      if (c.url.endsWith("/v1/refunds")) return { json: { id: "re_1", status: "succeeded" } };
      return { status: 404, json: { error: { message: "unerwartet" } } };
    });
    // Ein mitgeschickter „Betrag“ aus dem Browser wird ignoriert.
    const res = await f.submit(2, { amount: 1 });
    expect(res.payment).toMatchObject({ amountCents: 2500, currency: "EUR", status: "open" });
    const token = res.payment.token as string;
    expect(verifyPaymentToken(t.config.SESSION_SECRET, `${token}x`)).toBeNull();

    const view = await body(await t.req(`/v1/public/payments/${token}`));
    expect(view).toMatchObject({ status: "open", amount: "25,00 €", methods: ["stripe", "mollie", "transfer"], lines: [{ label: "Teilnahme", quantity: 2, total: "25,00 €" }] });

    const co = await body(await t.req(`/v1/public/payments/${token}/checkout`, { method: "POST", json: { method: "stripe" } }));
    expect(co.url).toBe("https://checkout.stripe.test/cs_1");
    const call = f.fake.calls.find((c) => c.url.endsWith("/v1/checkout/sessions"))!;
    expect(decodeURIComponent(call.body)).toContain("line_items[0][price_data][unit_amount]=1250");
    expect(decodeURIComponent(call.body)).toContain("line_items[0][quantity]=2");
    expect(call.headers["idempotency-key"]).toMatch(/^[a-z0-9]+:[a-z0-9]+$/);

    // Rückkehr aus dem Checkout allein macht nichts bezahlt.
    expect((await body(await t.req(`/v1/public/payments/${token}`))).status).toBe("open");

    const paymentId = token.split(".")[0];
    const ev = signed({ id: "evt_1", type: "checkout.session.completed", data: { object: { id: "cs_1", payment_status: "paid", status: "complete", payment_intent: "pi_1", metadata: { payment_id: paymentId } } } });
    const hook = (raw: string, sig: string) => t.app.request("/api/v1/public/payments/stripe/webhook", { method: "POST", body: raw, headers: { "content-type": "application/json", "stripe-signature": sig } });
    expect((await hook(ev.raw, "t=1,v1=abc")).status).toBe(400);
    expect((await hook(ev.raw, ev.sig)).status).toBe(200);
    expect((await hook(ev.raw, ev.sig)).status).toBe(200);
    const expired = signed({ id: "evt_2", type: "checkout.session.expired", data: { object: { id: "cs_1", status: "expired", metadata: { payment_id: paymentId } } } });
    await hook(expired.raw, expired.sig);

    const detail = await body(await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/payment`));
    expect(detail).toMatchObject({ status: "paid", provider: "stripe", providerPaymentRef: "pi_1" });
    expect(detail.events.map((e: { type: string }) => e.type)).toEqual(["created", "checkout", "paid", "expired"]);
    await worker();
    expect(t.mailer.sent.filter((m) => m.subject === "Zahlung erhalten: Sommercamp")).toHaveLength(1);

    // Liste und Filter
    const list = await body(await t.req(`/v1/forms/${f.id}/submissions?payment=paid`));
    expect(list.total).toBe(1);
    expect(list.items[0].payment).toMatchObject({ status: "paid", amountCents: 2500 });

    const refund = await body(await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/payment/refund`, { method: "POST", json: { amountCents: 1250 } }));
    expect(refund).toMatchObject({ status: "partially_refunded", refundedCents: 1250 });
    expect(f.fake.calls.find((c) => c.url.endsWith("/v1/refunds"))!.body).toContain("payment_intent=pi_1");
  });

  it("Mollie: Webhook enthält nur die ID, Status kommt vom Anbieter", async () => {
    let mollieStatus = "open";
    const f = await paidForm((c) => {
      if (c.url.endsWith("/v2/payments") && c.method === "POST") return { json: { id: "tr_abc", _links: { checkout: { href: "https://mollie.test/checkout/tr_abc" } } } };
      if (c.url.endsWith("/v2/payments/tr_abc")) return { json: { id: "tr_abc", status: mollieStatus, amountRefunded: { value: "0.00", currency: "EUR" } } };
      return { status: 404 };
    });
    const res = await f.submit(1);
    const token = res.payment.token as string;
    expect((await body(await t.req(`/v1/public/payments/${token}/checkout`, { method: "POST", json: { method: "mollie" } }))).url).toBe("https://mollie.test/checkout/tr_abc");
    expect(JSON.parse(f.fake.calls[0]!.body)).toMatchObject({ amount: { currency: "EUR", value: "12.50" } });

    const hook = (id: string) => t.app.request("/api/v1/public/payments/mollie/webhook", { method: "POST", body: `id=${id}`, headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect((await hook("evil")).status).toBe(400);
    await hook("tr_abc");
    expect((await body(await t.req(`/v1/public/payments/${token}`))).status).toBe("open");
    mollieStatus = "paid";
    await hook("tr_abc");
    expect((await body(await t.req(`/v1/public/payments/${token}`))).status).toBe("paid");
  });

  it("Überweisung: Bankdaten mit Verwendungszweck, Eingang von Hand bestätigen", async () => {
    const f = await paidForm(() => ({ status: 404 }));
    const res = await f.submit(3);
    const token = res.payment.token as string;
    const tr = await body(await t.req(`/v1/public/payments/${token}/checkout`, { method: "POST", json: { method: "transfer" } }));
    expect(tr.transfer).toMatchObject({ holder: "linde e.V.", iban: "DE89370400440532013000", reference: expect.stringMatching(/^FOBU-[A-Z2-9]{6}$/) });
    expect(tr.amount).toBe("37,50 €");
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?payment=unpaid`))).total).toBe(1);

    const marked = await body(await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/payment/mark`, { method: "POST", json: { paid: true, note: "Kontoauszug 12.10." } }));
    expect(marked.status).toBe("paid");
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?payment=unpaid`))).total).toBe(0);
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/payment/mark`, { method: "POST", json: { paid: false } }))).status).toBe("open");
    // Nicht verfügbare Zahlart
    expect((await t.req(`/v1/public/payments/${token}/checkout`, { method: "POST", json: { method: "paypal" } })).status).toBe(400);
  });

  it("ohne Betrag keine Zahlung; Signaturprüfung lehnt alte Zeitstempel ab", async () => {
    const f = await paidForm(() => ({ status: 404 }));
    expect((await f.submit(0)).payment).toBeUndefined();
    const raw = "{}";
    const old = Math.floor(Date.now() / 1000) - 600;
    expect(verifyStripeSignature("s", raw, `t=${old},v1=${createHmac("sha256", "s").update(`${old}.${raw}`).digest("hex")}`)).toBe(false);
  });
});

describe("Zahlungen: Änderungen und Wiederholungen (N03, N04)", () => {
  const stripeFake = () => {
    let n = 0;
    const sessions = new Map<string, string>();
    return paidForm((c) => {
      if (c.url.endsWith("/v1/checkout/sessions") && c.method === "POST") {
        const id = `cs_${++n}`;
        sessions.set(id, "open");
        return { json: { id, url: `https://checkout.stripe.test/${id}` } };
      }
      const exp = /\/v1\/checkout\/sessions\/(cs_\d+)\/expire$/.exec(c.url);
      if (exp) {
        sessions.set(exp[1]!, "expired");
        return { json: { id: exp[1], status: "expired" } };
      }
      const get = /\/v1\/checkout\/sessions\/(cs_\d+)$/.exec(c.url);
      if (get) return { json: { id: get[1], status: sessions.get(get[1]!) ?? "expired", payment_status: "unpaid" } };
      if (c.url.endsWith("/v2/payments") && c.method === "POST") return { json: { id: "tr_9", _links: { checkout: { href: "https://mollie.test/tr_9" } } } };
      if (c.url.endsWith("/v2/payments/tr_9")) return { json: { id: "tr_9", status: "paid", amount: { value: "25.00", currency: "EUR" }, amountRefunded: { value: "0.00" } } };
      return { status: 404, json: { error: { message: "unerwartet" } } };
    });
  };
  const hook = (payload: unknown) => {
    const ev = signed(payload);
    return t.app.request("/api/v1/public/payments/stripe/webhook", { method: "POST", body: ev.raw, headers: { "content-type": "application/json", "stripe-signature": ev.sig } });
  };

  it("passt offene Beträge bei Änderung an, beendet alte Bezahlseiten und sperrt bezahlte Beträge", async () => {
    const f = await stripeFake();
    const res = await f.submit(1);
    const sid = res.submissionId as string;
    const token = res.payment.token as string;
    const edit = (answers: Record<string, unknown>) => t.req(`/v1/forms/${f.id}/submissions/${sid}`, { method: "PATCH", json: { answers } });
    const pay = async () => body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/payment`));

    // Vor dem Checkout: Menge 1 → 3, Betrag folgt
    expect((await edit({ f_kinder: 3 })).status).toBe(200);
    expect(await pay()).toMatchObject({ amountCents: 3750, status: "open", lines: [{ quantity: 3 }] });

    // Bezahlseite offen, dann Menge 2: alte Seite wird beendet, neue mit neuem Betrag
    const first = await body(await t.req(`/v1/public/payments/${token}/checkout`, { method: "POST", json: { method: "stripe" } }));
    expect(first.url).toBe("https://checkout.stripe.test/cs_1");
    expect((await edit({ f_kinder: 2 })).status).toBe(200);
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: f.fake.f });
    expect(f.fake.calls.some((c) => c.url.endsWith("/v1/checkout/sessions/cs_1/expire"))).toBe(true);
    const second = await body(await t.req(`/v1/public/payments/${token}/checkout`, { method: "POST", json: { method: "stripe" } }));
    expect(second.url).toBe("https://checkout.stripe.test/cs_2");
    expect(decodeURIComponent(f.fake.calls.filter((c) => c.url.endsWith("/v1/checkout/sessions") && c.method === "POST")[1]!.body)).toContain("line_items[0][quantity]=2");

    // Bezahlt: preisrelevante Änderung abgelehnt, andere Angaben gehen
    const paymentId = token.split(".")[0];
    await hook({ id: "evt_p", type: "checkout.session.completed", data: { object: { id: "cs_2", payment_status: "paid", status: "complete", amount_total: 2500, metadata: { payment_id: paymentId } } } });
    expect((await pay()).status).toBe("paid");
    const locked = await edit({ f_kinder: 5 });
    expect(locked.status).toBe(409);
    const err = await body(locked);
    expect(Object.keys(err.errors)).toEqual(["f_kinder"]);
    expect(err.errors.f_kinder[0].code).toBe("payment_locked");
    expect((await pay()).amountCents).toBe(2500);
    const detail = await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}`));
    const ans = (detail.answers ?? detail.submission?.answers) as Record<string, unknown>;
    const nameId = Object.keys(ans).find((k) => ans[k] === "Ada")!;
    expect((await edit({ [nameId]: "Ada Lovelace" })).status).toBe(200);
    expect((await pay()).events.map((e: { type: string }) => e.type)).toEqual(["created", "repriced", "checkout", "repriced", "checkout", "paid"]);
  });

  it("verwendet eine offene Bezahlseite wieder; späte und doppelte Zahlungen werden zugeordnet", async () => {
    const f = await stripeFake();
    const res = await f.submit(2);
    const token = res.payment.token as string;
    const paymentId = token.split(".")[0];
    const checkout = (method: string) => t.req(`/v1/public/payments/${token}/checkout`, { method: "POST", json: { method } });

    // Doppelklick (parallel) und zweiter Versuch: dieselbe Seite, nur eine Session beim Anbieter
    const [a, b] = await Promise.all([checkout("stripe"), checkout("stripe")]);
    const again = await body(await checkout("stripe"));
    expect([(await body(a)).url, (await body(b)).url, again.url]).toEqual(Array(3).fill("https://checkout.stripe.test/cs_1"));
    expect(f.fake.calls.filter((c) => c.url.endsWith("/v1/checkout/sessions") && c.method === "POST")).toHaveLength(1);

    // Wechsel zu Mollie: Stripe-Seite wird beendet
    expect((await body(await checkout("mollie"))).url).toBe("https://mollie.test/tr_9");
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: f.fake.f });
    expect(f.fake.calls.some((c) => c.url.endsWith("/cs_1/expire"))).toBe(true);
    // Abgelaufen-Meldung der ersetzten Seite ändert nichts
    await hook({ id: "evt_x", type: "checkout.session.expired", data: { object: { id: "cs_1", status: "expired", metadata: { payment_id: paymentId } } } });
    const pay = async () => body(await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/payment`));
    expect(await pay()).toMatchObject({ status: "open", provider: "mollie" });

    // Trotzdem kam die Zahlung über die alte Stripe-Seite (vor dem Beenden): zählt, wird zugeordnet
    await hook({ id: "evt_late", type: "checkout.session.completed", data: { object: { id: "cs_1", payment_status: "paid", status: "complete", amount_total: 2500, metadata: { payment_id: paymentId } } } });
    expect(await pay()).toMatchObject({ status: "paid", provider: "stripe", providerRef: "cs_1" });

    // Und dann zusätzlich über Mollie: als doppelte Zahlung im Verlauf, Status bleibt
    await t.app.request("/api/v1/public/payments/mollie/webhook", { method: "POST", body: new URLSearchParams({ id: "tr_9" }), headers: { "content-type": "application/x-www-form-urlencoded" } });
    const p = await pay();
    expect(p.status).toBe("paid");
    expect(p.events.filter((e: { type: string }) => e.type === "duplicate_payment")).toHaveLength(1);
    expect((await checkout("stripe")).status).toBe(409);
  });

  it("Selbstbearbeitung: nach Zahlung preisrelevante Felder sichtbar gesperrt", async () => {
    const f = await paidForm(() => ({ status: 404 }), (draft) => (draft.settings.selfEditDays = 7));
    await t.req(`/v1/forms/${f.id}/automations`, { method: "PUT", json: { confirmation: { enabled: true, emailFieldId: f.emailId } } });
    const res = await f.submit(2);
    await worker();
    const token = /verwalten#([A-Za-z0-9_-]+)/.exec(t.mailer.sent.find((m) => m.to === "ada@example.org")!.text)![1]!;
    const view = async () => body(await t.req(`/v1/public/manage/${token}`));
    expect((await view()).lockedFields).toBeUndefined();
    await t.req(`/v1/forms/${f.id}/submissions/${res.submissionId}/payment/mark`, { method: "POST", json: { paid: true } });
    const v = await view();
    expect(v.lockedFields).toEqual([{ id: "f_kinder", label: "Anzahl Kinder" }]);
    const r = await t.req(`/v1/public/manage/${token}/edit`, { method: "POST", json: { answers: { ...v.answers, f_kinder: 4 }, revision: v.revision } });
    expect(r.status).toBe(409);
    const err = await body(r);
    expect(err.errors.f_kinder[0].message).toMatch(/an das Team/);
  });
});
