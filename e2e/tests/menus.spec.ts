import { expect, type Page, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

/** Liegt jeder Eintrag des Menüs wirklich oben (nicht abgeschnitten, nicht verdeckt) und im Fenster? */
async function fullyVisible(page: Page, menu: ReturnType<Page["getByRole"]>) {
  const items = menu.getByRole("menuitem");
  const n = await items.count();
  expect(n).toBeGreaterThan(2);
  const view = page.viewportSize()!;
  for (const i of [0, n - 1]) {
    const box = (await items.nth(i).boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(view.height);
    const text = (await items.nth(i).textContent())!.trim();
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('[role="menuitem"]')?.textContent?.trim() ?? null, [box.x + box.width / 2, box.y + 4]);
    expect(hit).toBe(text);
  }
}

test("Aktionsmenü der Formularkarten: vollständig sichtbar, oben wie unten im Fenster", async ({ page }) => {
  await login(page);
  const title = `Menü ${Date.now()}`;
  const c = await (await page.request.post("/api/v1/forms", { data: { title }, headers: H })).json();
  await page.request.post(`/api/v1/forms/${c.id}/publish`, { data: {}, headers: H });
  for (const height of [900, 560]) {
    await page.setViewportSize({ width: 1280, height });
    await page.goto("/app/");
    await page.getByLabel("Formulare suchen").fill(title);
    const btn = page.getByRole("button", { name: `Aktionen für ${title}` });
    await btn.scrollIntoViewIfNeeded();
    await btn.click();
    const menu = page.getByRole("menu", { name: `Aktionen für ${title}` });
    await expect(menu).toBeVisible();
    await fullyVisible(page, menu);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(btn).toBeFocused();
  }
});

test("Spaltenauswahl der Antworttabelle schwebt über der Tabelle", async ({ page }) => {
  await login(page);
  const c = await (await page.request.post("/api/v1/forms", { data: { title: `Spalten ${Date.now()}` }, headers: H })).json();
  await page.goto(`/app/forms/${c.id}/antworten`);
  await page.getByRole("tab", { name: /Einzelantworten/ }).click();
  await page.getByRole("button", { name: /Spalten \(/ }).click();
  const box = page.getByRole("dialog", { name: "Spalten" });
  await expect(box).toBeVisible();
  await box.getByRole("checkbox").first().uncheck();
  await expect(page.getByRole("button", { name: /Spalten \(/ })).toContainText("Spalten (");
  await page.mouse.click(5, 5);
  await expect(box).toHaveCount(0);
});
