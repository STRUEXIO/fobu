import { expect, test } from "@playwright/test";
import { login } from "./helpers";

/** Regressionen aus der Produktprüfung (docs/06-produkt-audit-formular-builder.md). */
test.describe("Zuverlässigkeit & Bedienbarkeit", () => {
  test.beforeEach(async ({ page }) => login(page));

  async function newEmptyForm(page: import("@playwright/test").Page) {
    await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
    await page.getByRole("button", { name: /Leer starten/ }).click();
    await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
  }

  test("B01: Titel ändern und sofort zur Übersicht – nichts geht verloren", async ({ page }) => {
    await newEmptyForm(page);
    const title = `Sofort weg ${Date.now()}`;
    await page.getByLabel("Formulartitel").fill(title);
    // Ohne auf den Autosave (700 ms) zu warten:
    await page.getByRole("link", { name: "Zurück zur Übersicht" }).click();
    await expect(page.getByRole("heading", { name: "Formulare" })).toBeVisible();
    await expect(page.getByRole("link", { name: title, exact: true }).first()).toBeVisible();
    await page.reload();
    await expect(page.getByRole("link", { name: title, exact: true }).first()).toBeVisible();
  });

  test("N06: Browser-Zurück speichert erst", async ({ page }) => {
    await newEmptyForm(page);
    const formId = page.url().split("/").pop()!;
    const title = `Zurück gespeichert ${Date.now()}`;
    await page.getByLabel("Formulartitel").fill(title);
    // Ohne auf den Autosave zu warten: sofort Browser-Zurück
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Formulare" })).toBeVisible();
    const saved = await (await page.request.get(`/api/v1/forms/${formId}`)).json();
    expect(saved.draft.title).toBe(title);
  });

  test("N06: Browser-Zurück bei Speicherfehler – Rückfrage, Sicherung, Wiederherstellen", async ({ page, context }) => {
    await newEmptyForm(page);
    const editorUrl = page.url();
    const formId = editorUrl.split("/").pop()!;
    const fail = (p: import("@playwright/test").Page) =>
      p.route(`**/api/v1/forms/${formId}`, (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "kaputt" }) }) : route.continue()));
    await fail(page);
    const title = `Nicht gespeichert ${Date.now()}`;
    await page.getByLabel("Formulartitel").fill(title);
    // Abbrechen: bleibt im Editor
    page.once("dialog", (d) => void d.dismiss());
    await page.goBack();
    await expect(page.getByLabel("Formulartitel")).toHaveValue(title);
    await expect(page).toHaveURL(editorUrl);
    // Trotzdem verlassen: Sicherung bleibt im Browser
    page.once("dialog", (d) => void d.accept());
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Formulare" })).toBeVisible();

    // Später erneut öffnen (neuer Tab, gleiches Browserprofil): Wiederherstellen wird angeboten
    const again = await context.newPage();
    await fail(again);
    await again.goto(editorUrl);
    await expect(again.getByLabel("Formulartitel")).not.toHaveValue(title);
    await expect(again.getByRole("button", { name: "Wiederherstellen" })).toBeVisible();
    await again.unroute(`**/api/v1/forms/${formId}`);
    await again.getByRole("button", { name: "Wiederherstellen" }).click();
    await expect(again.getByLabel("Formulartitel")).toHaveValue(title);
    await expect(again.getByText("Alle Änderungen gespeichert")).toBeVisible();
    const saved = await (await again.request.get(`/api/v1/forms/${formId}`)).json();
    expect(saved.draft.title).toBe(title);
  });

  test("B07: Dialog „Neues Formular“ – Fokus bleibt drin, Escape schließt, Fokus kehrt zurück", async ({ page }) => {
    const opener = page.getByRole("button", { name: "Neues Formular", exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press(process.platform === "darwin" && page.context().browser()?.browserType().name() === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
      expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("N10: Fokus kehrt auch zurück, wenn der Klick den Knopf nicht fokussiert (Safari)", async ({ page }) => {
    // Safari fokussiert Schaltflächen beim Klicken nicht – hier für alle Browser nachgestellt.
    await page.evaluate(() => document.addEventListener("mousedown", (e) => e.preventDefault(), true));
    const opener = page.getByRole("button", { name: "Neues Formular", exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  for (const width of [1440, 1280, 1024, 800, 700, 390]) {
    test(`Fehlerliste liegt über Bereichsleiste und Bannern (${width} px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await newEmptyForm(page);
      // Zwei Fragen ohne Text → Fehler im Qualitätscheck
      const id = page.url().split("/").pop()!;
      const H = { "x-fobu-request": "1" };
      const { draft } = await (await page.request.get(`/api/v1/forms/${id}`)).json();
      draft.pages[0].blocks.push({ id: "f_a", type: "short_text", key: "a", label: "" }, { id: "f_b", type: "short_text", key: "b", label: "" });
      await page.request.put(`/api/v1/forms/${id}`, { data: { draft }, headers: H });
      await page.reload();
      const button = page.getByRole("button", { name: /\d+ Fehler/ });
      await button.click();
      const first = page.getByRole("listitem").filter({ has: page.getByRole("button") }).first();
      await expect(first).toBeVisible();
      // Der erste Eintrag ist wirklich sichtbar (nicht von der Bereichsleiste verdeckt)
      const covered = await first.evaluate((li) => {
        const r = li.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(8, r.height / 2));
        return !li.contains(hit);
      });
      expect(covered).toBe(false);
    });
  }

  test("B05/B09: Editor auf dem Smartphone bleibt bedienbar", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("link", { name: "Mein Konto" })).toBeAttached();
    await expect(page.getByRole("link", { name: "Dateien" })).toBeAttached();
    await newEmptyForm(page);
    await page.getByRole("button", { name: "Design", exact: true }).click();
    await expect(page.getByRole("complementary", { name: "Design" })).toBeVisible();
    const panel = await page.getByRole("complementary", { name: "Design" }).boundingBox();
    expect(panel!.width).toBeGreaterThanOrEqual(380);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Zurück zum Formular" }).click();
    await expect(page.getByLabel("Formulartitel")).toBeVisible();
    await expect(page.getByRole("button", { name: "Veröffentlichen", exact: true })).toBeInViewport();
    // Speicherstatus als Symbol neben dem Titel; verdeckte Bereiche rechts werden angedeutet
    await page.getByLabel("Formulartitel").fill("Mobil");
    const status = page.locator("header [role=status]").first();
    await expect(status).toHaveAttribute("title", "Alle Änderungen gespeichert");
    expect((await status.boundingBox())!.height).toBeLessThan(24);
    await expect(page.getByRole("navigation", { name: "Bereiche des Editors" })).toHaveClass(/fade-r/);
  });
});
