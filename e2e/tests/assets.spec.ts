import { expect, test } from "@playwright/test";
import { login } from "./helpers";

// 1×1-PNG und minimales PDF
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

test("Dateibibliothek: hochladen, im Formular als Logo und Dokument verwenden", async ({ page, browserName }) => {
  const n = `${browserName}${Date.now() % 100000}`;
  await login(page);
  await page.getByRole("link", { name: "Dateien" }).click();
  await page.locator("input[type=file]").setInputFiles([
    { name: `logo-${n}.png`, mimeType: "image/png", buffer: PNG },
    { name: `AGB-${n}.pdf`, mimeType: "application/pdf", buffer: PDF },
  ]);
  await expect(page.getByRole("status")).toContainText("2 Dateien hochgeladen");
  // Falscher Inhalt wird abgelehnt
  await page.locator("input[type=file]").setInputFiles([{ name: `fake-${n}.png`, mimeType: "image/png", buffer: PDF }]);
  await expect(page.getByRole("status")).toContainText("passt nicht zur Dateiendung");

  // Neues Formular, Logo und Dokument aus der Bibliothek
  await page.getByRole("link", { name: "Zur Formularübersicht" }).click();
  await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
  await page.getByRole("button", { name: /Leer starten/ }).click();
  await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
  await page.getByRole("button", { name: "Design", exact: true }).click();
  await page.getByRole("button", { name: "Aus Bibliothek" }).first().click();
  let dlg = page.getByRole("dialog", { name: "Logo" });
  await dlg.getByRole("button", { name: `logo-${n}` }).click();
  await dlg.getByRole("button", { name: "Diese Datei verwenden" }).click();

  const add = page.getByPlaceholder("Frage eintippen oder / für Feldtypen").first();
  await add.click();
  await add.fill("/pdf");
  await page.getByRole("option", { name: "Dokument / PDF" }).first().click();
  await page.getByText("Datei im Seitenpanel wählen").last().click();
  await page.getByRole("button", { name: "Aus Bibliothek" }).first().click();
  dlg = page.getByRole("dialog", { name: "Datei" });
  await dlg.getByRole("button", { name: `AGB-${n}` }).click();
  await dlg.getByRole("button", { name: "Diese Datei verwenden" }).click();
  await page.getByRole("button", { name: "Bestätigungs-Haken darunter einfügen" }).click();
  await expect(page.getByText("Alle Änderungen gespeichert")).toBeVisible();
  await expect(page.getByRole("button", { name: /Fehler/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Vorschau" }).click();
  const frame = page.frameLocator("iframe[title='Vorschau des Formulars']");
  await expect(frame.locator(".fb-document-link")).toContainText(`AGB-${n}.pdf`);
  await expect(frame.getByRole("checkbox", { name: new RegExp(`AGB-${n}`) })).toBeAttached();
  const logo = await frame.locator(".fb-logo").getAttribute("src");
  const res = await page.request.get(logo!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("image/png");
});
