import { test, expect, type Page } from "@playwright/test";
import { bundledTemplates } from "@fobu/examples";
import { login } from "./helpers";

async function checkEnglish(page: Page, area: string) {
  await expect(page.locator("html"), area).toHaveAttribute("lang", /^en/);
  const text = await page.evaluate(() => [
    document.body.innerText,
    ...Array.from(document.querySelectorAll("button, input, select, [aria-label]")).flatMap(el =>
      ["aria-label", "title", "placeholder"].map(k => el.getAttribute(k))),
  ].join("\n"));
  expect.soft(text, area).not.toMatch(/\b(?:Formular|Formulare|Antworten|Vorschau|Veröffentlichen|Anmelden|Einladung|Ändern|Hinzufügen|Speichern|Schließen|Zurück|Löschen|Abbrechen|Weiter|Absenden|Bitte|Pflichtfeld|Datenschutz|Benutzer|Gruppen|Einstellungen|Auswertung|Auswählen|überspringen|Keine|Deine|Ihre|Vorname|Nachname|Anmeldung|Teilnahme|Abmelden|Passwort)\b/i);
}

test("all built-in demo pages open in English at phone width", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const template of bundledTemplates("en").templates) {
    await page.goto("/demo/" + template.slug + "?lang=en");
    await expect(page.locator(".fb-root").first()).toBeVisible();
    await expect(page).toHaveTitle(template.input.title);
    await checkEnglish(page, template.slug);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
});

test("English navigation, administration and editor tools", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page);
  await page.getByLabel("Editorsprache", { exact: true }).selectOption("en");
  for (const path of ["", "bibliothek", "freigaben", "konto", ...["erscheinungsbild", "benutzer", "gruppen", "anmeldung", "protokoll", "system", "datenschutz", "api"].map(tab => "admin/" + tab)]) {
    await page.goto("/app/" + path);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("body")).not.toHaveText("");
    // Hide existing user-authored forms. Their content has its own language.
    if (!path) await page.getByRole("searchbox", { name: "Search forms" }).fill("unused-language-test-slug");
    if (path === "admin/system") {
      await expect(page.getByText(/No backup found/)).toBeVisible();
      await expect(page.locator("body")).not.toContainText("undefined");
    }
    await checkEnglish(page, path || "dashboard");
  }
  const created = await page.request.post("/api/v1/forms", {
    data: { title: "Language coverage" }, headers: { "x-fobu-request": "1", "accept-language": "en-GB" }
  });
  const { id } = await created.json();
  await page.goto("/app/forms/" + id);
  await expect(page.getByRole("navigation", { name: "Editor sections" })).toBeVisible();
  for (const name of ["Logic", "Design", "Integrations", "Content"]) {
    await page.getByRole("button", { name, exact: true }).first().click();
    await page.waitForLoadState("networkidle");
    await checkEnglish(page, name);
  }
});
