import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test.describe("Veröffentlichen, Versionen, Testmodus", () => {
  test.beforeEach(async ({ page }) => login(page));

  test("prüft vor dem Veröffentlichen, zeigt Änderungen und stellt ältere Versionen wieder her", async ({ page }) => {
    await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
    await page.getByRole("button", { name: /Mit Name & E-Mail/ }).click();
    await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
    const title = page.getByLabel("Formulartitel");
    await title.fill("Versionstest");

    // Entwurf: nur „Veröffentlichen“, noch kein Offen/Geschlossen.
    const status = page.getByRole("group", { name: "Antworten annehmen" });
    await expect(status).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Änderungen veröffentlichen" })).toHaveCount(0);
    await page.getByRole("button", { name: "Veröffentlichen", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Formular veröffentlichen" });
    await expect(dialog.getByText("Erste Veröffentlichung")).toBeVisible();
    // Qualitätscheck: Empfehlungen zusammengefasst (u. a. Name + E-Mail ohne Löschfrist), aufklappbar
    await expect(dialog.getByText("keine Fehler")).toBeVisible();
    await expect(dialog.getByText(/ohne Löschfrist/)).toBeHidden();
    await dialog.getByText(/\d Empfehlungen?/).click();
    await expect(dialog.getByText(/ohne Löschfrist/)).toBeVisible();
    await dialog.getByRole("button", { name: "Jetzt veröffentlichen" }).click();
    await expect(page.getByRole("dialog", { name: "Version 1 ist online" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(status.getByRole("button", { name: "Offen" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Veröffentlichen", exact: true })).toHaveCount(0);
    // Nichts geändert → kein Knopf „Änderungen veröffentlichen“
    await expect(page.getByRole("button", { name: "Änderungen veröffentlichen" })).toHaveCount(0);

    await title.fill("Versionstest Zwei");
    await page.getByRole("button", { name: "Änderungen veröffentlichen" }).click();
    const d2 = page.getByRole("dialog", { name: /Version 2/ });
    await expect(d2.getByText("Titel: „Versionstest“ → „Versionstest Zwei“")).toBeVisible();
    await d2.getByRole("button", { name: "Jetzt veröffentlichen" }).click();
    await expect(page.getByRole("dialog", { name: "Version 2 ist online" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Änderungen veröffentlichen" })).toHaveCount(0);

    // Schließen (mit Rückfrage), dann wieder öffnen
    page.once("dialog", (d) => void d.accept());
    await status.getByRole("button", { name: "Geschlossen" }).click();
    await expect(status.getByRole("button", { name: "Geschlossen" })).toHaveAttribute("aria-pressed", "true");
    await status.getByRole("button", { name: "Offen" }).click();
    await expect(status.getByRole("button", { name: "Offen" })).toHaveAttribute("aria-pressed", "true");

    await page.getByRole("button", { name: "Mehr Werkzeuge" }).click();
    await page.getByRole("menuitem", { name: "Versionen" }).click();
    const panel = page.getByRole("complementary", { name: "Versionen" });
    await expect(panel.getByText("Version 2")).toBeVisible();
    page.once("dialog", (d) => void d.accept());
    await panel.getByRole("listitem").filter({ hasText: "Version 1" }).getByRole("button", { name: "Als Entwurf übernehmen" }).click();
    await expect(title).toHaveValue("Versionstest");
    await expect(page.getByText("Alle Änderungen gespeichert")).toBeVisible();
  });

  test("Testantworten aus der Vorschau landen getrennt", async ({ page }) => {
    await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
    await page.getByRole("button", { name: /Mit Name & E-Mail/ }).click();
    await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
    await expect(page.getByText("Alle Änderungen gespeichert")).toBeVisible();
    await page.getByRole("button", { name: "Vorschau" }).click();
    await page.getByLabel("Testantworten speichern").check();
    const frame = page.frameLocator("iframe[title='Vorschau des Formulars']");
    await expect(frame.getByText("Testmodus")).toBeVisible();
    await frame.getByLabel(/Wie heißt du/).fill("Testperson");
    await frame.getByLabel(/E-Mail/).fill("test@example.de");
    await frame.getByRole("button", { name: "Absenden" }).click();
    await expect(frame.getByRole("heading", { name: /Danke/ })).toBeVisible();

    await page.getByRole("link", { name: "Antworten" }).first().click();
    await page.getByRole("tab", { name: /Einzelantworten/ }).click();
    await page.getByRole("button", { name: "1 Testantwort anzeigen" }).click();
    await expect(page.getByText("Testperson")).toBeVisible();
  });
});
