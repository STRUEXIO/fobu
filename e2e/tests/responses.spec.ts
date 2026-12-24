import { expect, test } from "@playwright/test";
import { login, openForm } from "./helpers";

test("Antworten: Suche über alle, Detail mit Schlagwort und Notiz", async ({ page, request }) => {
  // Testantwort mit eindeutigem Namen anlegen
  const name = `Testperson${Date.now()}`;
  const form = await (await request.get("/api/v1/public/forms/workshop")).json();
  await request.post(`/api/v1/public/versions/${form.versionId}/submissions`, {
    data: { answers: { f_vorname: name, f_nachname: "E2E", f_geburt: "2013-04-02", f_email: "e2e@example.de", f_telefon: "06271 12345", f_termin: "c_so", f_laptop: true, f_foto: true, f_datenschutz: true } },
  });
  await login(page);
  await openForm(page, "Anmeldung Robotik-Workshop");
  await page.goto(page.url() + "/antworten");
  await page.getByRole("tab", { name: /Einzelantworten/ }).click();
  await page.getByLabel("Antworten durchsuchen").fill(name);
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.locator("tbody tr button").first().click();
  const drawer = page.getByRole("dialog", { name: "Antwort" });
  await drawer.getByLabel("Schlagwort hinzufügen").fill("bezahlt");
  await drawer.getByLabel("Schlagwort hinzufügen").press("Enter");
  await drawer.getByLabel("Neue Notiz").fill("Per E2E geprüft");
  await drawer.getByRole("button", { name: "Notiz hinzufügen" }).click();
  await expect(drawer.getByText("Per E2E geprüft")).toBeVisible();
  await drawer.getByRole("button", { name: "Schließen" }).click();
  await expect(page.getByLabel("Nach Schlagwort filtern")).toBeVisible();
});
