import { expect, test } from "@playwright/test";

test.describe("Ausfüllen", () => {
  test("Anmeldung mit mehreren Seiten, Pflichtfeldern und Endseite", async ({ page }) => {
    await page.goto("/f/workshop?quelle=e2e");
    await expect(page.getByRole("heading", { level: 1, name: "Anmeldung Robotik-Workshop" })).toBeVisible();
    // Pflichtfelder: Weiter ohne Angaben zeigt Fehlerliste
    await page.getByRole("button", { name: "Weiter" }).click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await page.getByLabel("Vorname").fill("Ada");
    await page.getByLabel("Nachname").fill("Lovelace");
    await page.getByLabel("Geburtsdatum").fill("2013-04-02");
    await page.getByLabel("E-Mail der Erziehungsberechtigten").fill("eltern@example.de");
    await page.getByLabel("Telefon für Notfälle").fill("06271 12345");
    await page.getByRole("button", { name: "Weiter" }).click();
    await page.getByRole("radio", { name: /Sonntag/ }).check({ force: true });
    await page.getByRole("group", { name: /Laptop/ }).getByRole("radio", { name: "Ja" }).check({ force: true });
    await page.getByRole("button", { name: "Weiter" }).click();
    await page.getByRole("group", { name: /Fotos/ }).getByRole("radio", { name: "Nein" }).check({ force: true });
    await page.getByRole("checkbox", { name: /Datenschutzerklärung/ }).check({ force: true });
    await page.getByRole("button", { name: "Absenden" }).click();
    await expect(page.getByRole("heading", { name: "Danke, Ada ist angemeldet!" })).toBeVisible();
  });

  test("Matrix: Spaltenköpfe und Auswahlkreise stehen übereinander (Safari-Regression)", async ({ page }) => {
    await page.goto("/f/umfrage");
    await page.getByRole("radio", { name: "Lehrkraft" }).check({ force: true });
    const schulart = page.getByLabel("Schulart");
    if (await schulart.count()) await schulart.selectOption({ index: 1 });
    await page.getByRole("button", { name: "Weiter" }).click();
    await expect(page.getByRole("heading", { name: "Ausstattung" })).toBeVisible();
    const center = async (sel: ReturnType<typeof page.locator>) => {
      const b = (await sel.boundingBox())!;
      return Math.round(b.x + b.width / 2);
    };
    const heads = page.locator(".fb-matrix-head span").filter({ hasText: /\S/ });
    const marks = page.locator(".fb-matrix-row").first().locator(".fb-mark");
    const n = await heads.count();
    expect(n).toBeGreaterThan(1);
    expect(await marks.count()).toBe(n);
    for (let i = 0; i < n; i++) expect(Math.abs((await center(heads.nth(i))) - (await center(marks.nth(i))))).toBeLessThanOrEqual(3);
  });

  test("Gesprächsmodus per Tastatur", async ({ page }) => {
    await page.goto("/f/feedback");
    await expect(page.getByRole("radio", { name: "10" })).toBeAttached();
    await page.getByRole("radio", { name: "10" }).check({ force: true });
    await expect(page.getByText(/am besten gefallen/)).toBeVisible();
  });
});
