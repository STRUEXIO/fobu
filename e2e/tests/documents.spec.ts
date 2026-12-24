import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("Dokumentvorlagen: Bescheinigung anlegen, Vorschau, Download in der Antwort, Sammel-PDF", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Workshop ${Date.now()}` }, headers: H })).json();
  const detail = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  const [nameId, emailId] = detail.draft.pages[0].blocks.map((b: { id: string }) => b.id);
  const { versionId } = await (await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H })).json();
  for (const n of ["Anna", "Ben"]) {
    const r = await page.request.post(`/api/v1/public/versions/${versionId}/submissions`, { data: { answers: { [nameId]: n, [emailId]: `${n.toLowerCase()}@example.org` } } });
    expect(r.ok()).toBe(true);
  }

  // Vorlage im Editor anlegen
  await page.goto(`/app/forms/${created.id}`);
  await page.getByRole("button", { name: "Verbinden", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Automationen" });
  await panel.getByRole("button", { name: "Bescheinigung", exact: true }).click();
  await expect(panel.getByLabel("Name der Vorlage")).toHaveValue("Teilnahmebescheinigung");
  await expect(panel.getByLabel("Text", { exact: true })).toHaveValue(/hat\./);
  await panel.getByLabel("Unterschriftszeile").fill("Ada Muster, Kursleitung");
  await panel.getByText("Laufende Nummer", { exact: true }).click();
  await expect(panel.getByRole("switch", { name: /Laufende Nummer/ })).toBeChecked();
  await panel.getByLabel("Präfix").fill("TB-");

  // Vorschau öffnet das PDF in einem neuen Tab (ungespeicherte Vorlage, keine Nummer verbraucht)
  const popup = page.waitForEvent("popup");
  const response = page.waitForResponse((r) => r.url().endsWith("/documents/preview"));
  await panel.getByRole("button", { name: "Vorschau „Teilnahmebescheinigung“" }).click();
  const res = await response;
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/pdf");
  await (await popup).close();

  await panel.getByRole("button", { name: "Automationen speichern" }).click();
  await expect(panel.getByText("Gespeichert – gilt sofort für neue Antworten.")).toBeVisible();

  // In der Antwort herunterladen – Nummer wird vergeben
  await page.goto(`/app/forms/${created.id}/antworten`);
  await page.getByRole("tab", { name: /Einzelantworten/ }).click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await page.locator("tbody tr button").first().click();
  const drawer = page.getByRole("dialog", { name: "Antwort" });
  const docs = drawer.getByRole("group", { name: "Dokumente" });
  const download = page.waitForEvent("download");
  await docs.getByRole("link", { name: /Teilnahmebescheinigung/ }).click();
  expect((await download).suggestedFilename()).toMatch(/^Teilnahmebescheinigung-TB-0001-\d{4}-\d{2}-\d{2}\.pdf$/);
  await expect(docs.getByText("TB-0001")).toBeVisible();
  await drawer.getByRole("button", { name: "Schließen" }).click();

  // Sammel-PDF für die Auswahl
  const boxes = page.locator("tbody tr input[type=checkbox]");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const bar = page.getByRole("region", { name: "Auswahl bearbeiten" });
  const batch = page.waitForEvent("download");
  await bar.getByLabel("Dokument für Auswahl erzeugen").selectOption({ label: "Teilnahmebescheinigung" });
  expect((await batch).suggestedFilename()).toBe("Teilnahmebescheinigung.pdf");
  await expect(bar.getByText("Sammel-PDF erstellt.")).toBeVisible();
});
