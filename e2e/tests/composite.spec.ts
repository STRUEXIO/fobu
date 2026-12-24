import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("Adresse mit PLZ → Ort und Zeitraum mit Dauer", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Ausleihe" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  draft.pages[0].blocks.push(
    { id: "f_adr", key: "adresse", type: "address", label: "Anschrift", required: true, line2: true, country: "optional" },
    { id: "f_zeit", key: "zeitraum", type: "date_range", label: "Ausleihzeitraum", required: true, maxDays: 14 },
  );
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H });

  await page.goto(`/f/${created.slug}`);
  await page.getByLabel("Wie heißt du?").fill("Ada");
  await page.getByLabel("Deine E-Mail-Adresse").fill("ada@example.org");
  const adr = page.getByRole("group", { name: /Anschrift/ });
  await adr.getByLabel("Straße und Hausnummer").fill("Neckarstraße 1");
  await adr.getByLabel("PLZ").fill("69412");
  // Ort aus der PLZ
  await expect(adr.getByLabel("Ort")).toHaveValue("Eberbach");

  const range = page.getByRole("group", { name: /Ausleihzeitraum/ });
  await range.getByLabel("von").fill("2027-07-05");
  await range.getByLabel("bis").fill("2027-07-30");
  await expect(range.getByText("26 Tage")).toBeVisible();
  await page.waitForTimeout(2600); // Spam-Schutz
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(range.getByText("Höchstens 14 Tage.")).toBeVisible();
  await range.getByLabel("bis").fill("2027-07-09");
  await expect(range.getByText("5 Tage")).toBeVisible();
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Danke");

  const sub = (await (await page.request.get(`/api/v1/forms/${created.id}/submissions`)).json()).items[0];
  expect(sub.answers.f_adr).toEqual({ street: "Neckarstraße 1", zip: "69412", city: "Eberbach", country: "DE" });
  expect(sub.answers.f_zeit).toEqual({ from: "2027-07-05", to: "2027-07-09" });
});
