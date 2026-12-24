import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("Schneller Einstieg: Fragetyp erraten, Typ ändern, lesbare Endseite, Erweitert zugeklappt", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Kontakt ${Date.now()}` }, headers: H })).json();
  await page.goto(`/app/forms/${created.id}`);
  const add = page.getByPlaceholder("Frage eintippen oder / für Feldtypen").first();

  // E-Mail wird erkannt, mit Hinweis
  await add.click();
  await add.fill("Deine E-Mail-Adresse");
  await add.press("Enter");
  await expect(page.getByText("Als „E-Mail“ angelegt – Fragetyp im Seitenpanel änderbar.")).toBeVisible();
  const panel = page.getByRole("complementary", { name: "E-Mail" });
  await expect(panel.getByLabel("Fragetyp")).toHaveValue("email");

  // Nachricht → langer Text; im Seitenpanel auf kurzen Text umstellen, Text und Pflicht bleiben
  await add.click();
  await add.fill("Deine Nachricht");
  await add.press("Enter");
  const long = page.getByRole("complementary", { name: "Langer Text" });
  await long.getByText("Pflichtfeld").click();
  await long.getByLabel("Fragetyp").selectOption("short_text");
  const short = page.getByRole("complementary", { name: "Kurzer Text" });
  await expect(short.getByRole("switch", { name: /Pflichtfeld/ })).toBeChecked();
  await expect(page.getByRole("textbox", { name: "Frage" }).last()).toHaveValue("Deine Nachricht");
  const draft = async () => (await (await page.request.get(`/api/v1/forms/${created.id}`)).json()).draft;
  await expect.poll(async () => (await draft()).pages[0].blocks.slice(-2).map((b: { type: string }) => b.type), { timeout: 10_000 }).toEqual(["email", "short_text"]);

  // Endseite mit Platzhalter: lesbar als Baustein, Klick öffnet das Textfeld
  const d = await draft();
  const key = d.pages[0].blocks.at(-1).key as string;
  d.endings[0].title = `Danke, {{field:${key}}}!`;
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft: d }, headers: H });
  await page.reload();
  const chip = page.getByRole("button", { name: /Titel der Endseite 1: Danke, «Deine Nachricht»! – bearbeiten/ });
  await expect(chip).toBeVisible();
  await expect(page.getByText(`{{field:${key}}}`)).toHaveCount(0);
  await chip.click();
  await expect(page.getByLabel("Titel der Endseite 1", { exact: true })).toHaveValue(`Danke, {{field:${key}}}!`);

  // Einstellungen: Seltenes unter „Erweitert“ zugeklappt
  await page.getByRole("button", { name: "Mehr Werkzeuge" }).click();
  await page.getByRole("menuitem", { name: "Einstellungen" }).click();
  const settings = page.getByRole("complementary", { name: "Einstellungen" });
  await expect(settings.getByText("Fortschritt anzeigen")).toBeVisible();
  await expect(settings.getByRole("heading", { name: "URL-Parameter (Hidden Fields)" })).toBeHidden();
  await settings.locator("summary", { hasText: "Erweitert" }).click();
  await expect(settings.getByRole("heading", { name: "URL-Parameter (Hidden Fields)" })).toBeVisible();
});
