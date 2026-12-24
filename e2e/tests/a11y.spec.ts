import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Page, test } from "@playwright/test";
import { TEMPLATES } from "@fobu/examples";
import { login } from "./helpers";

/*
 * Browser-Barrierefreiheitsprüfung mit axe-core – mit echten Farben (Kontrast), anders als die
 * jsdom-Tests. Prüft alle Vorlagen (Startansicht) und die Hauptseiten der Verwaltung.
 */
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

async function violations(page: Page) {
  // Kontraste erst messen, wenn Ein-/Ausblendungen fertig sind (sonst Mischfarben mitten in der Animation).
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await page.addScriptTag({ content: axeSource });
  return page.evaluate(async () => {
    // @ts-expect-error – global aus axe.min.js
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
    return (r.violations as Array<{ id: string; impact: string; nodes: Array<{ target: string[]; failureSummary?: string }> }>).map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} – ${n.failureSummary ?? ""}`).join(", ")}`);
  });
}

test.describe("Vorlagen im Browser", () => {
  for (const t of TEMPLATES) {
    test(`${t.slug}: keine axe-Verstöße in der Startansicht`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/demo/${t.slug}`);
      await expect(page.locator(".fb-root, .fb-shell").first()).toBeVisible();
      expect(await violations(page)).toEqual([]);
      // Smartphone: kein waagerechter Überlauf.
      await page.setViewportSize({ width: 390, height: 844 });
      // Nach dem Umbruch (kurz nach der Größenänderung) darf nichts mehr überstehen.
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });
  }
});

test.describe("Verwaltung im Browser", () => {
  for (const scheme of ["light", "dark"] as const)
  test(`[${scheme}] Übersicht, Editor und Antworten ohne axe-Verstöße`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await login(page);
    expect(await violations(page), "Übersicht").toEqual([]);
    const created = await (await page.request.post("/api/v1/forms", { data: { title: `A11y ${Date.now()}` }, headers: { "x-fobu-request": "1" } })).json();
    await page.goto(`/app/forms/${created.id}`);
    await expect(page.getByLabel("Formulartitel")).toBeVisible();
    expect(await violations(page), "Editor").toEqual([]);
    await page.goto(`/app/forms/${created.id}/antworten`);
    await expect(page.getByRole("tab", { name: "Auswertung" })).toBeVisible();
    expect(await violations(page), "Antworten").toEqual([]);
  });
});
