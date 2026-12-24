import { expect, test } from "@playwright/test";
import { TEMPLATES } from "@fobu/examples";
import { login } from "./helpers";

test("Editor-Layout: Kopf bleibt oben, Menü liegt über der Seitenleiste, Seite selbst scrollt nie", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await login(page);
  const k = TEMPLATES.find((t) => t.slug === "bewerbung")!;
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Layout", definition: { ...k.input, title: "Layout" } }, headers: { "x-fobu-request": "1" } })).json();
  await page.goto(`/app/forms/${created.id}`);
  await page.getByRole("button", { name: "Verbinden", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Automationen" })).toBeVisible();

  // Weit nach unten scrollen, dann per Übersicht springen (scrollIntoView) – die Seite darf sich nicht verschieben.
  await page.mouse.move(300, 400);
  await page.mouse.wheel(0, 5000);
  await page.getByRole("button", { name: "Inhalt", exact: true }).click();
  await page.getByRole("button", { name: "Übersicht" }).click();
  await page.getByRole("navigation", { name: "Übersicht der Fragen" }).getByRole("button").last().click();
  await page.waitForTimeout(600);
  const state = await page.evaluate(() => ({ scrollY: window.scrollY, docH: document.documentElement.scrollHeight, viewH: innerHeight, headerTop: document.querySelector("header")!.getBoundingClientRect().top }));
  expect(state.scrollY).toBe(0);
  expect(state.headerTop).toBe(0);
  expect(state.docH).toBeLessThanOrEqual(state.viewH);

  // Menü „Mehr“ über geöffneter Seitenleiste
  await page.getByRole("button", { name: "Verbinden", exact: true }).click();
  await page.getByRole("button", { name: "Mehr Werkzeuge" }).click();
  const item = page.getByRole("menuitem", { name: "Einstellungen" });
  const box = (await item.boundingBox())!;
  const top = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('[role="menuitem"]')?.textContent ?? null, [box.x + box.width - 8, box.y + box.height / 2]);
  expect(top).toContain("Einstellungen");
});

test("Vorschau: Desktop, Tablet und Handy haben ihre Breite", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Breite" }, headers: { "x-fobu-request": "1" } })).json();
  await page.goto(`/app/forms/${created.id}`);
  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const frame = page.getByTitle("Vorschau des Formulars");
  const width = async () => (await frame.boundingBox())!.width;
  await expect.poll(width).toBeGreaterThan(900);
  await page.getByRole("button", { name: "Tablet-Ansicht" }).click();
  await expect.poll(width).toBe(768);
  await page.getByRole("button", { name: "Handy-Ansicht" }).click();
  await expect.poll(width).toBe(390);
  await page.getByRole("button", { name: "Desktop-Ansicht" }).click();
  await expect.poll(width).toBeGreaterThan(900);
});

test("Menü „Mehr“ liegt vollständig über Kopf- und Bereichsleiste (auch der oberste Eintrag)", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Menü" }, headers: { "x-fobu-request": "1" } })).json();
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/app/forms/${created.id}`);
    await page.getByLabel("Formulartitel").waitFor();
    await page.getByRole("button", { name: "Mehr Werkzeuge" }).click();
    for (const name of ["Rückgängig", "Einstellungen"]) {
      const box = (await page.getByRole("menuitem", { name }).boundingBox())!;
      for (const y of [box.y + 3, box.y + box.height / 2]) {
        const hit = await page.evaluate(([x, yy]) => document.elementFromPoint(x!, yy!)?.closest('[role="menuitem"]')?.textContent ?? null, [box.x + box.width / 2, y]);
        expect(hit, `${width}px: ${name}`).toContain(name);
      }
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu", { name: "Mehr Werkzeuge" })).toHaveCount(0);
  }
});
