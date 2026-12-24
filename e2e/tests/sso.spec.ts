import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Anmeldung: Keycloak einrichten, Knopf auf der Anmeldeseite, Passwort weiter möglich", async ({ page, browser }) => {
  await login(page);
  await page.goto("/app/admin/anmeldung");
  await expect(page.getByRole("heading", { name: "Anmeldung" })).toBeVisible();
  await expect(page.getByText("/api/v1/auth/sso/callback")).toBeVisible();

  await page.getByRole("button", { name: "Anbieter hinzufügen" }).click();
  await page.getByLabel("Beschriftung des Knopfs").fill("Mit Vereins-Login anmelden");
  await page.getByLabel("Aussteller-URL (Issuer)").fill("https://login.invalid/realms/verein");
  await page.getByRole("button", { name: "Prüfen" }).click();
  await expect(page.getByText(/nicht erreichbar/)).toBeVisible();
  await page.getByLabel("Client-Secret").fill("geheim");
  await page.getByRole("button", { name: "Zuordnung" }).click();
  await page.getByLabel("Wert 1").fill("fobu-admin");
  await page.getByLabel("Ziel 1").selectOption({ label: "Administrator" });
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Mit Vereins-Login anmelden")).toBeVisible();
  await expect(page.getByText(/1 Zuordnungen/)).toBeVisible();

  // Anmeldeseite (neuer, nicht angemeldeter Browser)
  const ctx = await browser.newContext();
  const anon = await ctx.newPage();
  await anon.goto("/app/");
  const button = anon.getByRole("link", { name: "Mit Vereins-Login anmelden" });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("href", /\/api\/v1\/auth\/sso\/[a-z0-9]+\/start\?return=/);
  await expect(anon.getByLabel("Passwort")).toBeVisible();
  // Fehlermeldung nach der Rückkehr vom Anbieter
  await anon.goto("/app/?sso_fehler=Anmeldung%20abgebrochen.");
  await expect(anon.getByRole("alert")).toHaveText("Anmeldung abgebrochen.");
  await ctx.close();

  // Aufräumen (andere Tests teilen sich die Instanz)
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Mit Vereins-Login anmelden löschen" }).click();
  await expect(page.getByText("Mit Vereins-Login anmelden")).toHaveCount(0);
});
