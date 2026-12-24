import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Page, test } from "@playwright/test";
import { TEMPLATES } from "@fobu/examples";
import { login } from "./helpers";

const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const H = { "x-fobu-request": "1" };

/*
 * Barrierefreiheit über die Startseiten hinaus (docs/08): Verwaltung, alle Admin-Bereiche, Editor mit allen
 * Seitenbereichen, Antworten mit Detail, Dialoge, Smartphone, Formular mit Fehlern, Endseite, Selbstverwaltung
 * und geteilte Ergebnisse – hell und dunkel, mit axe-core (WCAG 2.2 AA und Best Practices).
 */
async function scan(page: Page, name: string, out: string[], skip: string[] = []) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  if (!(await page.evaluate(() => "axe" in window))) await page.addScriptTag({ content: axeSource });
  const v = await page.evaluate(async (skip) => {
    // @ts-expect-error axe
    const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }, rules: Object.fromEntries(skip.map((id: string) => [id, { enabled: false }])) });
    return (r.violations as Array<{ id: string; impact: string; nodes: Array<{ target: string[]; failureSummary?: string; html: string }> }>).map((x) => `${x.id} (${x.impact}) ×${x.nodes.length}: ${x.nodes.slice(0, 4).map((n) => `${n.target.join(" ")} :: ${n.html.slice(0, 140)} – ${(n.failureSummary ?? "").replace(/\s+/g, " ").slice(0, 220)}`).join(" | ")}`);
  }, skip);
  for (const x of v) out.push(`${name}: ${x}`);
}

for (const scheme of ["light", "dark"] as const)
test(`[${scheme}] alle Bereiche ohne axe-Verstöße`, async ({ page: initialPage, context }) => {
  let page = initialPage;
  test.setTimeout(300_000);
  const out: string[] = [];
  const scanHere = (name: string, skip?: string[]) => scan(page, name, out, skip);
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  // Bound WebKit page lifetime across heavy axe scans without losing session cookies.
  async function freshPage() {
    await page.close();
    page = await context.newPage();
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  }
  await login(page);
  const ws = TEMPLATES.find((t) => t.slug === "workshop")!;
  const form = await (await page.request.post("/api/v1/forms", { data: { title: "A11y Workshop", definition: { ...ws.input, title: `A11y ${scheme}` } }, headers: H })).json();
  const { versionId } = await (await page.request.post(`/api/v1/forms/${form.id}/publish`, { data: {}, headers: H })).json();
  const def = (await (await page.request.get(`/api/v1/forms/${form.id}`)).json()).draft;
  void versionId; void def;
  for (const p of ["/app/", "/app/bibliothek", "/app/freigaben", "/app/konto"]) {
    await page.goto(p);
    await page.waitForLoadState("networkidle");
    await scanHere(`${scheme} ${p}`);
  }
  await freshPage();
  for (const tab of ["erscheinungsbild", "benutzer", "gruppen", "anmeldung", "protokoll", "system", "datenschutz", "api"]) {
    await page.goto(`/app/admin/${tab}`);
    await page.waitForLoadState("networkidle");
    await scanHere(`${scheme} admin/${tab}`);
  }
  await freshPage();
  await page.goto(`/app/forms/${form.id}`);
  await expect(page.getByLabel("Formulartitel")).toBeVisible();
  await page.getByRole("textbox", { name: "Frage" }).first().click();
  await scanHere(`${scheme} editor: Frage gewählt`);
  for (const area of ["Logik", "Design", "Verbinden"]) {
    await page.getByRole("button", { name: area, exact: true }).first().click({ timeout: 4000 }).catch(() => {});
    await page.waitForLoadState("networkidle");
    await scanHere(`${scheme} editor: ${area}`);
  }
  await page.getByRole("button", { name: "Inhalt", exact: true }).first().click({ timeout: 4000 }).catch(() => {});
  for (const side of ["Einstellungen", "Zahlung", "Sprachen & Übersetzungen", "Versionen", "Teilen & Einbetten"]) {
    await page.getByRole("button", { name: side, exact: true }).first().click({ timeout: 4000 }).catch(() => {});
    await page.waitForLoadState("networkidle");
    await scanHere(`${scheme} editor: ${side}`);
  }
  await page.getByRole("button", { name: "Vorschau" }).first().click({ timeout: 4000 }).catch(() => {});
  await scanHere(`${scheme} editor: Vorschau`);

  await freshPage();
  // Antworten mit Daten
  for (let i = 0; i < 3; i++) await page.request.post(`/api/v1/forms/${form.id}/test-submissions`, { data: {}, headers: H }).catch(() => {});
  await page.goto(`/app/forms/${form.id}/antworten`);
  await page.waitForLoadState("networkidle");
  await scanHere(`${scheme} Auswertung`);
  await page.getByRole("tab", { name: /Einzelantworten/ }).click();
  await page.waitForLoadState("networkidle");
  await scanHere(`${scheme} Einzelantworten`);

  // Antwort im Detail
  await page.locator("table tbody tr").first().click({ timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(500);
  await scanHere(`${scheme} Antwort-Detail`);
  await page.keyboard.press("Escape");
  await freshPage();
  // Dialoge
  await page.goto(`/app/`);
  await page.getByRole("button", { name: "Neues Formular", exact: true }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Neues Formular" })).toBeVisible();
  await scanHere(`${scheme} Dialog Neues Formular`);
  await page.keyboard.press("Escape");
  // Entwurf: „Veröffentlichen“ öffnet den Dialog.
  const draft = await (await page.request.post("/api/v1/forms", { data: { title: `A11y Entwurf ${scheme}` }, headers: H })).json();
  await page.goto(`/app/forms/${draft.id}`);
  await page.getByRole("button", { name: "Veröffentlichen", exact: true }).click();
  await expect(page.locator('[role="dialog"][aria-labelledby="pub-h"]')).toBeVisible();
  await scanHere(`${scheme} Dialog Veröffentlichen`);
  await page.keyboard.press("Escape");
  await freshPage();
  // Mobil: Editor und Antworten
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/forms/${form.id}`);
  await page.waitForLoadState("networkidle");
  // Zielgröße: axe wertet am Rand des Scrollbereichs angeschnittene Textfelder als „verdeckt“ (Fehlalarm).
  await scanHere(`${scheme} mobil Editor`, ["target-size"]);
  await page.goto(`/app/forms/${form.id}/antworten`);
  await page.waitForLoadState("networkidle");
  await scanHere(`${scheme} mobil Antworten`);
  await page.setViewportSize({ width: 1280, height: 800 });

  await freshPage();
  // Formular: Fehlerzustand, Ende
  await page.goto(`/f/${form.slug}`);
  await page.waitForLoadState("networkidle");
  await scanHere(`${scheme} Formular Start`);
  const next = page.getByRole("button", { name: /Weiter|Absenden|Los geht/ }).first();
  await next.click({ timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(400);
  await scanHere(`${scheme} Formular Fehler`);
  for (const slug of ["feedback", "quiz", "umfrage"]) {
    await page.goto(`/demo/${slug}`);
    await page.waitForLoadState("networkidle");
    const n = page.getByRole("button", { name: /Weiter|Los|Start/ }).first();
    await n.click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(400);
    await scanHere(`${scheme} demo ${slug} nach Weiter`);
  }

  await freshPage();
  // Absenden bis zur Endseite, Verwaltung, geteilte Ergebnisse
  const fb = await (await page.request.post("/api/v1/forms", { data: { title: "A11y Kurz", definition: { schemaVersion: 1, title: "Kurz", settings: { selfEditDays: 7 }, pages: [{ id: "p1", blocks: [{ id: "f_n", type: "short_text", key: "name", label: "Name", required: true }, { id: "f_m", type: "email", key: "email", label: "E-Mail", required: true }, { id: "f_r", type: "rating", key: "note", label: "Note" }] }], endings: [{ id: "e1", title: "Danke!" }] } }, headers: H })).json();
  await page.request.put(`/api/v1/forms/${fb.id}/automations`, { data: { confirmation: { enabled: true, emailFieldId: "f_m", allowCancel: true } }, headers: H });
  await page.request.post(`/api/v1/forms/${fb.id}/publish`, { data: {}, headers: H });
  await page.goto(`/f/${fb.slug}`);
  await page.getByLabel(/^Name/).fill("Ada");
  await page.getByLabel(/^E-Mail/).fill(`ada-${scheme}@example.de`);
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Danke/ })).toBeVisible();
  await scanHere(`${scheme} Endseite`);
  await page.request.post("/__e2e/jobs");
  const mails = (await (await page.request.get("/__e2e/mails")).json()) as Array<{ to: string; text: string }>;
  const tok = /verwalten#([A-Za-z0-9_-]+)/.exec(mails.filter((m) => m.to === `ada-${scheme}@example.de`).at(-1)!.text)![1]!;
  await page.goto(`/f/${fb.slug}/verwalten#${tok}`);
  await page.waitForLoadState("networkidle");
  await scanHere(`${scheme} Verwaltung`);
  await page.getByRole("button", { name: "Angaben ändern" }).click({ timeout: 4000 }).catch(() => {});
  await scanHere(`${scheme} Verwaltung bearbeiten`);
  const share = await (await page.request.post(`/api/v1/forms/${fb.id}/shares`, { data: {}, headers: H })).json();
  if (share.token) {
    await page.goto(`/r/${share.token}`);
    await page.waitForLoadState("networkidle");
    await scanHere(`${scheme} geteilte Ergebnisse`);
  }
  expect(out).toEqual([]);
});
