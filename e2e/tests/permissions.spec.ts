import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Rechte: Ordner für eine Gruppe freigeben – eingeladene Person sieht nur die Auswertung", async ({ page, browser, browserName }) => {
  const n = `${browserName}-${Date.now() % 100000}`;
  page.on("dialog", (d) => (d.type() === "prompt" ? d.accept(`Kurse ${n}`) : d.accept()));
  await login(page);

  // Gruppe anlegen und Person mit Gruppe einladen
  await page.getByRole("link", { name: "Administration" }).click();
  const nav = page.getByRole("navigation", { name: "Administration" });
  await nav.getByRole("link", { name: "Gruppen" }).click();
  await page.getByLabel("Name der neuen Gruppe").fill(`Team ${n}`);
  await page.getByRole("button", { name: "Anlegen" }).click();
  await expect(page.getByRole("region", { name: `Gruppe Team ${n}` })).toBeVisible();
  await nav.getByRole("link", { name: "Benutzer" }).click();
  await page.getByLabel("E-Mail-Adresse").fill(`lea-${n}@example.de`);
  await page.locator("fieldset").getByLabel(`Team ${n}`).check();
  await page.getByRole("button", { name: "Einladen" }).click();
  const invite = await page.locator("input[readonly]").first().inputValue();

  // Ordner anlegen, für die Gruppe freigeben, Formular hineinschieben
  await page.getByRole("link", { name: "Zur Formularübersicht" }).click();
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  await expect(page.getByRole("heading", { level: 1, name: `Kurse ${n}` })).toBeVisible();
  await page.getByRole("button", { name: "Freigeben" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Person oder Gruppe").selectOption({ label: `Team ${n}` });
  await dlg.getByRole("button", { name: "Freigeben" }).click();
  await expect(dlg.locator("li", { hasText: `Team ${n}` })).toBeVisible();
  await dlg.getByRole("button", { name: "Schließen" }).click();
  await page.getByRole("button", { name: "Alle Formulare" }).click();
  await page.getByRole("button", { name: "Aktionen für Wie war dein Kurs?" }).first().click();
  await page.getByRole("menuitem", { name: "In Ordner verschieben …" }).click();
  await page.getByRole("dialog").getByRole("button", { name: `Kurse ${n}` }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Eingeladene Person
  const ctx = await browser.newContext();
  const lea = await ctx.newPage();
  await lea.goto(invite);
  await lea.getByLabel("Dein Name").fill("Lea");
  await lea.getByLabel("Passwort (mind. 10 Zeichen)").fill("test-000000000");
  await lea.getByRole("button", { name: "Konto anlegen" }).click();
  await expect(lea.getByRole("link", { name: "Wie war dein Kurs?", exact: true }).first()).toBeVisible();
  await expect(lea.getByRole("link", { name: "Anmeldung Robotik-Workshop", exact: true })).toHaveCount(0);
  await lea.getByRole("button", { name: "Aktionen für Wie war dein Kurs?" }).first().click();
  await expect(lea.getByRole("menuitem", { name: "Bearbeiten" })).toHaveCount(0);
  await expect(lea.getByRole("menuitem", { name: "Freigeben …" })).toHaveCount(0);
  await lea.keyboard.press("Escape");
  await expect(lea.getByRole("link", { name: "Administration" })).toHaveCount(0);
  await lea.getByRole("link", { name: "Wie war dein Kurs?", exact: true }).first().click();
  await expect(lea.getByRole("tab", { name: "Auswertung" })).toBeVisible();
  await expect(lea.getByRole("tab", { name: /Einzelantworten/ })).toHaveCount(0);
  await expect(lea.getByRole("link", { name: "Excel" })).toHaveCount(0);
  await ctx.close();

  // Formular für die nächsten Tests zurück auf die oberste Ebene
  await page.getByRole("button", { name: "Alle Formulare" }).click();
  await page.getByRole("button", { name: "Aktionen für Wie war dein Kurs?" }).first().click();
  await page.getByRole("menuitem", { name: "In Ordner verschieben …" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Ohne Ordner" }).click();
});
