import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test("Zeitfenster buchen: Tag, dann Uhrzeit; ausgebucht ist gesperrt", async ({ page, browser }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Sprechstunde" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  draft.pages[0].blocks.push({
    id: "f_slot",
    key: "termin",
    type: "single_choice",
    layout: "slots",
    label: "Wähle einen Termin",
    required: true,
    choices: [
      { id: "a", label: "A", startsAt: `${day(3)}T09:00`, endsAt: `${day(3)}T09:30`, capacity: 1 },
      { id: "b", label: "B", startsAt: `${day(3)}T09:30`, endsAt: `${day(3)}T10:00`, capacity: 1 },
      { id: "c", label: "C", startsAt: `${day(4)}T14:00`, endsAt: `${day(4)}T14:30`, capacity: 1 },
      { id: "old", label: "Alt", startsAt: `${day(-2)}T14:00`, endsAt: `${day(-2)}T14:30`, capacity: 1 },
    ],
  });
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H });

  const book = async (p: typeof page, who: string) => {
    await p.goto(`/f/${created.slug}`);
    await p.getByLabel("Wie heißt du?").fill(who);
    await p.getByLabel("Deine E-Mail-Adresse").fill(`${who}@example.org`);
  };
  await book(page, "Ada");
  const days = page.getByRole("group", { name: "Tag wählen" }).getByRole("button");
  await expect(days).toHaveCount(2); // vergangener Tag ausgeblendet
  await expect(days.first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("radio")).toHaveCount(2);
  await days.nth(1).click();
  await expect(page.getByRole("radio")).toHaveCount(1);
  await days.first().click();
  await page.getByText("09:00–09:30").click();
  await expect(page.getByRole("radio", { name: /^A/ })).toBeChecked();
  await page.waitForTimeout(2600); // Spam-Schutz
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Danke");

  const other = await browser.newPage();
  await book(other, "Bob");
  await expect(other.getByRole("radio", { name: /^A/ })).toBeDisabled();
  await expect(other.getByText("ausgebucht")).toBeVisible();
  await other.close();
});

test("Zeitfenster im Editor erzeugen", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Beratung" }, headers: H })).json();
  await page.goto(`/app/forms/${created.id}`);
  const add = page.getByPlaceholder("Frage eintippen oder / für Feldtypen").first();
  await add.click();
  await add.fill("/zeitfenster");
  await page.getByRole("option", { name: "Zeitfenster buchen" }).click();
  await expect(page.getByText(/\d+ Zeitfenster an \d+ Tagen/)).toBeVisible();
  await page.getByLabel("Dauer (Min.)").fill("60");
  await page.getByRole("button", { name: "Sa", exact: true }).click();
  await expect(page.getByText(/Ergibt \d+ Zeitfenster/)).toBeVisible();
  await page.getByRole("button", { name: "Zeitfenster ersetzen" }).click();
  await expect(page.getByText(/Zeitfenster an/)).toBeVisible();
});
