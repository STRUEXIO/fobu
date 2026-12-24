import { afterEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

describe("Spende und Bestellliste mit Zahlung", () => {
  it("Server rechnet den Betrag aus Spende und Bestellung, Export mit Spalten je Artikel", async () => {
    t = await setup();
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Sommerfest" } }));
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    draft.pages[0].blocks.push(
      { id: "f_spende", key: "spende", type: "amount", label: "Spende", required: false, presets: [10, 25], min: 1 },
      { id: "f_shop", key: "shop", type: "order", label: "Shirts", required: true, items: [{ id: "m", label: "Shirt M", price: 15 }, { id: "l", label: "Shirt L", price: 15 }] },
    );
    draft.payment = { enabled: true, methods: ["transfer"], items: [], transfer: { holder: "linde e.V.", iban: "DE89370400440532013000", bic: "", dueDays: 14 } };
    const saved = await body(await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } }));
    expect(saved.lint.filter((i: { severity: string }) => i.severity === "error")).toEqual([]);
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const base = { [draft.pages[0].blocks[0].id]: "Ada", [draft.pages[0].blocks[1].id]: "ada@example.org" };
    const send = (answers: Record<string, unknown>) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...base, ...answers } } });

    expect((await send({ f_shop: { m: 0 } })).status).toBe(422);
    expect((await send({ f_shop: { m: 1 }, f_spende: 0.5 })).status).toBe(422);
    const res = await body(await send({ f_shop: { m: 2, l: 1 }, f_spende: 12.5 }));
    expect(res.payment).toMatchObject({ amountCents: 5750, status: "open" });
    const view = await body(await t.req(`/v1/public/payments/${res.payment.token}`));
    expect(view.lines.map((l: { label: string; quantity: number }) => [l.label, l.quantity])).toEqual([
      ["Spende", 1],
      ["Shirt M", 2],
      ["Shirt L", 1],
    ]);

    const csv = await (await t.req(`/v1/forms/${created.id}/export.csv`)).text();
    const [head, row] = csv.replace(/^﻿/, "").split("\r\n");
    expect(head).toContain("Spende;Shirts: Shirt M;Shirts: Shirt L;Shirts: Summe");
    expect(row).toContain(";2;1;45");
  });
});
