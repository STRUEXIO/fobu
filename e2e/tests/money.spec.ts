import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("Spende und Bestellliste: Auswahl, Summe, Zahlung", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Sommerfest" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  draft.pages[0].blocks.push(
    { id: "f_shop", key: "shop", type: "order", label: "Shirts", required: true, items: [{ id: "m", label: "Shirt M", price: 15, max: 3 }, { id: "l", label: "Shirt L", price: 16.5, max: 3 }] },
    { id: "f_spende", key: "spende", type: "amount", label: "Spende", required: false, presets: [10, 25], min: 2 },
  );
  draft.payment = { enabled: true, methods: ["transfer"], items: [], transfer: { holder: "linde e.V.", iban: "DE89370400440532013000", bic: "", dueDays: 14 } };
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  expect((await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H })).ok()).toBe(true);

  await page.goto(`/f/${created.slug}`);
  await page.getByLabel("Wie heißt du?").fill("Ada");
  await page.getByLabel("Deine E-Mail-Adresse").fill("ada@example.org");
  const shop = page.getByRole("group", { name: /Shirts/ });
  await shop.getByRole("button", { name: "Shirt M: eins mehr" }).click();
  await shop.getByRole("button", { name: "Shirt M: eins mehr" }).click();
  await shop.getByLabel("Anzahl Shirt L").fill("9");
  await expect(shop.getByLabel("Anzahl Shirt L")).toHaveValue("3");
  await shop.getByRole("button", { name: "Shirt L: eins weniger" }).click();
  await shop.getByRole("button", { name: "Shirt L: eins weniger" }).click();
  await expect(shop.getByText(/Summe: 46,50/)).toBeVisible();

  const spende = page.getByRole("group", { name: /Spende/ });
  await spende.getByText("Anderer Betrag").click();
  await spende.getByLabel("Betrag (€)").fill("1,50");
  await page.waitForTimeout(2600); // Spam-Schutz
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(spende.getByText(/Mindestens 2/)).toBeVisible();
  await spende.getByLabel("Betrag (€)").fill("12,50");
  await page.getByRole("button", { name: "Absenden" }).click();

  // Endseite: zu zahlen = 46,50 + 12,50
  await expect(page.getByRole("heading", { name: /Zu zahlen: 59,00/ })).toBeVisible();
  await expect(page.getByText("Shirt M × 2")).toBeVisible();
});
