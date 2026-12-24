import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Editor-Bereiche: Logik mit Testantworten, Übersicht, Sprung zurück zum Inhalt", async ({ page }) => {
  await login(page);
  const h = { "x-fobu-request": "1" };
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Mitgliedsantrag ${Date.now()}` }, headers: h })).json();
  const detail = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  const draft = detail.draft;
  draft.pages[0].blocks = [
    { id: "f_mitglied", key: "mitglied", type: "yes_no", label: "Bist du schon Mitglied?", required: true },
    {
      id: "f_nr",
      key: "nummer",
      type: "short_text",
      label: "Mitgliedsnummer",
      required: false,
      visibleIf: { type: "comparison", left: { kind: "field", fieldId: "f_mitglied" }, operator: "equals", right: { kind: "value", value: true } },
    },
  ];
  draft.endings[0].title = "Danke!";
  await page.request.put(`/api/v1/forms/${created.id}`, { headers: h, data: { draft } });
  await page.goto(`/app/forms/${created.id}`);

  const nav = page.getByRole("navigation", { name: "Bereiche des Editors" });
  await expect(nav.getByRole("button", { name: "Inhalt" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("button", { name: "Logik" }).click();
  await expect(page.getByText("Nur wenn „Bist du schon Mitglied?“ ist „Ja“ – trifft gerade nicht zu")).toBeVisible();
  await page.getByRole("combobox", { name: "Bist du schon Mitglied?" }).selectOption("Ja");
  await expect(page.getByText("Nur wenn „Bist du schon Mitglied?“ ist „Ja“", { exact: true })).toBeVisible();
  await expect(page.getByText("Endet auf:")).toContainText("Danke!");

  // Von der Logik direkt zur Frage springen.
  await page.getByRole("button", { name: "Mitgliedsnummer" }).click();
  await expect(nav.getByRole("button", { name: "Inhalt" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("complementary", { name: "Kurzer Text" })).toBeVisible();

  // Übersicht der Fragen.
  await page.getByRole("button", { name: "Übersicht" }).click();
  const outline = page.getByRole("navigation", { name: "Übersicht der Fragen" });
  await expect(outline.getByRole("button", { name: /Bist du schon Mitglied/ })).toBeVisible();
  await outline.getByRole("button", { name: /Bist du schon Mitglied/ }).click();
  await expect(page.getByRole("complementary", { name: "Ja / Nein" })).toBeVisible();
});

test("NPS-Skala bleibt auf dem Smartphone in einer Reihe", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/demo/feedback");
  const first = page.getByRole("radio", { name: /^0 –/ });
  const last = page.getByRole("radio", { name: /^10 –/ });
  await expect(first).toBeAttached();
  const a = await first.locator("xpath=..").boundingBox();
  const b = await last.locator("xpath=..").boundingBox();
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
  expect(a!.width).toBeGreaterThanOrEqual(24);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
