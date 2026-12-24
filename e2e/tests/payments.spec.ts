import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Zahlung per Überweisung: Betrag nach dem Absenden, Bankdaten, Eingang im Team bestätigen", async ({ page }) => {
  await login(page);
  const h = { "x-fobu-request": "1" };
  const title = `Sommercamp ${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const created = await (await page.request.post("/api/v1/forms", { data: { title }, headers: h })).json();
  const detail = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  const draft = detail.draft;
  draft.payment = {
    enabled: true,
    description: "Sommercamp",
    methods: ["transfer"],
    items: [{ id: "i1", label: "Teilnahme", price: 25 }],
    transfer: { holder: "linde e.V.", iban: "DE89370400440532013000", bic: "", dueDays: 14 },
  };
  await page.request.put(`/api/v1/forms/${created.id}`, { headers: h, data: { draft } });
  expect((await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: h })).ok()).toBe(true);

  await page.goto(`/f/${created.slug}`);
  await page.getByLabel(/Wie heißt du/).fill("Ada");
  await page.getByLabel(/E-Mail/).fill("ada@example.org");
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { name: "Zu zahlen: 25,00 €" })).toBeVisible();
  await page.getByRole("button", { name: "Per Überweisung bezahlen" }).click();
  await expect(page.getByText("DE89 3704 0044 0532 0130 00")).toBeVisible();
  await expect(page.getByText(/^FOBU-[A-Z2-9]{6}$/)).toBeVisible();

  await page.goto(`/app/forms/${created.id}/antworten`);
  await page.getByRole("tab", { name: /Einzelantworten/ }).click();
  await expect(page.locator("tbody").getByText("offen")).toBeVisible();
  await page.locator("tbody tr button").first().click();
  const drawer = page.getByRole("dialog", { name: "Antwort" });
  page.once("dialog", (d) => void d.accept("Kontoauszug"));
  await drawer.getByRole("button", { name: "Zahlungseingang bestätigen" }).click();
  await expect(drawer.getByText("Als bezahlt markiert.")).toBeVisible();
  await drawer.getByRole("button", { name: "Schließen" }).click();
  await expect(page.locator("tbody").getByText("bezahlt")).toBeVisible();
});
