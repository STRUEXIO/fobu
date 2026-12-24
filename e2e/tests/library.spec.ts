import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Wiederverwendung: Markenpaket, Baustein und eigene Vorlage", async ({ page }) => {
  await login(page);
  const tag = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  // Eigenes Formular: der Test läuft je Browser gegen denselben Server.
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Quelle ${tag}` }, headers: { "x-fobu-request": "1" } })).json();
  await page.goto(`/app/forms/${created.id}`);

  // Markenpaket aus der aktuellen Gestaltung – danach ist das Formular verknüpft und die Gestaltung gesperrt.
  await page.getByRole("button", { name: "Design", exact: true }).click();
  await page.getByRole("button", { name: "Gestaltung als Markenpaket speichern" }).click();
  await page.getByLabel("Name", { exact: true }).fill(`Haus ${tag}`);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText(`Verknüpft mit „Haus ${tag}“`)).toBeVisible();
  await page.getByRole("button", { name: /Verknüpfung lösen/ }).click();
  await expect(page.getByRole("button", { name: "Gestaltung als Markenpaket speichern" })).toBeVisible();

  // Frage als Baustein speichern und wieder einfügen.
  const questions = page.getByRole("textbox", { name: "Frage", exact: true });
  const before = await questions.count();
  await questions.first().click();
  await page.getByRole("button", { name: "In Bausteinbibliothek speichern" }).click();
  await page.getByLabel("Name des Bausteins").fill(`Baustein ${tag}`);
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText(`„Baustein ${tag}“ liegt jetzt in der Bausteinbibliothek`)).toBeVisible();
  await page.getByRole("button", { name: "Aus Bausteinbibliothek" }).click();
  const dlg = page.getByRole("dialog", { name: "Aus Bausteinbibliothek einfügen" });
  await dlg.getByRole("listitem").filter({ hasText: `Baustein ${tag}` }).getByRole("button", { name: "Auf diese Seite einfügen" }).click();
  await expect(questions).toHaveCount(before + 1);
  await expect(page.getByText("Alle Änderungen gespeichert")).toBeVisible();

  // Als eigene Vorlage speichern und daraus ein neues Formular anlegen.
  await page.getByRole("button", { name: "Mehr Werkzeuge" }).click();
  await page.getByRole("menuitem", { name: "Als Vorlage speichern" }).click();
  await page.getByLabel("Name der Vorlage").fill(`Vorlage ${tag}`);
  await page.getByRole("button", { name: "Vorlage speichern", exact: true }).click();
  await expect(page.getByText(`Vorlage „Vorlage ${tag}“ gespeichert`)).toBeVisible();
  await page.getByRole("button", { name: "Fertig" }).click();

  await page.goto("/app/");
  await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
  await page.getByRole("button", { name: /Eigene Vorlagen/ }).click();
  await page.getByRole("button", { name: new RegExp(`Vorlage ${tag}`) }).click();
  await page.getByLabel("Titel deines Formulars").fill(`Kopie ${tag}`);
  await page.getByRole("button", { name: "Mit dieser Vorlage starten" }).click();
  await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
  expect(page.url()).not.toContain(created.id);
  await expect(page.getByRole("textbox", { name: "Frage", exact: true })).toHaveCount(before + 1);

  // Bibliotheksseite listet alles.
  await page.goto("/app/bibliothek");
  await expect(page.getByText(`Haus ${tag}`)).toBeVisible();
  await page.getByRole("tab", { name: /Eigene Vorlagen/ }).click();
  await expect(page.getByText(`Vorlage ${tag}`)).toBeVisible();
  await page.getByRole("tab", { name: /Bausteine/ }).click();
  await expect(page.getByText(`Baustein ${tag}`)).toBeVisible();
});
