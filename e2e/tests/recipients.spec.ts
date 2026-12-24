import { expect, test } from "@playwright/test";
import { login, openForm } from "./helpers";

test("Empfängerliste anlegen, aus Excel einfügen und in die Einladungen übernehmen", async ({ page, browserName }) => {
  const name = `Mitglieder ${browserName}-${Date.now() % 100000}`;
  page.on("dialog", (d) => (d.type() === "prompt" ? d.accept(name) : d.accept()));
  await login(page);
  await page.getByRole("link", { name: /Empfänger/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Empfängerlisten" })).toBeVisible();
  await page.getByRole("button", { name: "Neue Liste" }).click();
  await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();

  await page.getByLabel("Adressen einfügen").fill("E-Mail\tVorname\tNachname\tSchule\nada@example.de\tAda\tLovelace\tGymnasium Eberbach\nben@example.de\tBen\tBauer\tRealschule");
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText("2 neu, 0 aktualisiert.")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Gymnasium Eberbach" })).toBeVisible();
  await expect(page.getByText("{{invite:schule}}")).toBeVisible();
  // Mitglieder: ohne Abmeldelink
  await page.getByLabel(/Abmeldelink in Einladungen/).click();
  await expect(page.getByText(/Kein Abmeldelink/)).toBeVisible();
  // Freigeben-Dialog kennt keine Stufe „Antworten“
  await page.getByRole("button", { name: "Freigeben" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByLabel("Stufe").locator("option")).toHaveText(["Ansehen", "Bearbeiten", "Verwalten"]);
  await dlg.getByRole("button", { name: "Schließen" }).click();

  await page.getByRole("link", { name: "Zur Formularübersicht" }).click();
  await openForm(page, "Wie war dein Kurs?");
  await page.goto(`${page.url()}/einladungen`);
  await page.getByLabel(name).check();
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(page.getByText(/aus Empfängerlisten übernommen/)).toBeVisible();
  await expect(page.getByRole("cell", { name: /Ada Lovelace/ }).first()).toBeVisible();
});
