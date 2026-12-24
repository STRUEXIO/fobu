import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Neues Formular aus der Vorlagen-Galerie mit Vorschau", async ({ page, browserName }) => {
  await login(page);
  const create = page.getByRole("button", { name: "Neues Formular", exact: true });
  await expect(create).toBeEnabled();
  await create.focus();
  await create.press("Enter");
  const dlg = page.getByRole("dialog", { name: "Neues Formular" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole("button", { name: /Leer starten/ })).toBeVisible();
  await dlg.getByRole("button", { name: /Feedback & Evaluation/ }).click();
  await dlg.getByRole("button", { name: /Kurs-Feedback \(NPS\)/ }).click();
  const detail = page.getByRole("dialog", { name: "Kurs-Feedback (NPS)" });
  await expect(detail.frameLocator("iframe[title='Vorschau des Formulars']").getByText(/Wie wahrscheinlich/)).toBeVisible();
  const title = `Feedback Sommerkurs ${browserName}`;
  await detail.getByLabel("Titel deines Formulars").fill(title);
  await expect(detail.getByLabel("Titel deines Formulars")).toHaveValue(title);
  const created = page.waitForResponse((response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v1/forms",
  );
  await detail.getByRole("button", { name: "Mit dieser Vorlage starten" }).click();
  expect((await created).ok()).toBe(true);
  await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
});

test("Übersicht: Karten/Liste, Favorit, Startseite und Erscheinungsbild", async ({ page, browserName }) => {
  await login(page);
  // Erscheinungsbild
  await page.getByRole("link", { name: "Administration" }).click();
  await page.getByLabel("Name der Instanz").fill(`linde Formulare ${browserName}`);
  await page.getByLabel("Überschrift").fill("Mitmachen bei linde");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("status")).toHaveText("Gespeichert.");
  await page.getByRole("link", { name: "Zur Formularübersicht" }).click();
  await expect(page.getByText(`linde Formulare ${browserName}`).first()).toBeVisible();

  // Kartenansicht mit Miniatur, dann Liste
  await page.getByRole("button", { name: "Karten" }).click();
  const card = page.locator("li", { has: page.getByRole("link", { name: "Umfrage: Digitale Bildung an Schulen", exact: true }) }).first();
  await expect(card).toBeVisible();
  const fav = card.getByRole("button", { name: /als Favorit/ });
  // Zustand aus dem anderen Browser-Lauf zurücksetzen (gemeinsame Testdatenbank)
  if ((await fav.getAttribute("aria-pressed")) === "true") {
    await fav.click();
    await expect(fav).toHaveAttribute("aria-pressed", "false");
  }
  await fav.click();
  await expect(fav).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Favoriten" }).click();
  await expect(page.getByRole("link", { name: "Umfrage: Digitale Bildung an Schulen", exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Favoriten" }).click();
  await page.getByRole("button", { name: "Liste" }).click();

  // Auf die Startseite
  await page.getByRole("button", { name: "Aktionen für Anmeldung Robotik-Workshop" }).first().click();
  const toggle = page.getByRole("menuitem", { name: /Startseite/ });
  if ((await toggle.textContent())?.includes("Auf Startseite zeigen")) await toggle.click();
  else await page.keyboard.press("Escape");

  const start = await page.context().newPage();
  await start.goto("/");
  await expect(start.getByRole("heading", { level: 1, name: "Mitmachen bei linde" })).toBeVisible();
  await expect(start.getByRole("link", { name: /Anmeldung Robotik-Workshop/ })).toBeVisible();
  await expect(start.getByRole("link", { name: "Anmelden" })).toHaveAttribute("href", "/app/");
});
