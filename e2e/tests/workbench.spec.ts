import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Arbeitsoberfläche: Status einrichten, Masse setzen, filtern, Ansicht speichern, blättern", async ({ page }) => {
  await login(page);
  const h = { "x-fobu-request": "1" };
  // Eigenes Formular: der Test läuft je Browser gegen denselben Server.
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Anfragen ${Date.now()}` }, headers: h })).json();
  const detail = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  const [nameId, emailId] = detail.draft.pages[0].blocks.map((b: { id: string }) => b.id);
  const { versionId } = await (await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: h })).json();
  for (const n of ["Anna", "Ben", "Cem"]) {
    const r = await page.request.post(`/api/v1/public/versions/${versionId}/submissions`, { data: { answers: { [nameId]: n, [emailId]: `${n.toLowerCase()}@example.org` } } });
    expect(r.ok()).toBe(true);
  }

  await page.goto(`/app/forms/${created.id}/antworten`);
  await page.getByRole("tab", { name: /Einzelantworten/ }).click();
  await expect(page.locator("tbody tr")).toHaveCount(3);

  // Bearbeitungsstatus einschalten (Standardstatus).
  await page.getByRole("button", { name: "Bearbeitungsstatus einrichten" }).click();
  await page.getByLabel("Bearbeitungsstatus verwenden").check();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByLabel("Nach Bearbeitungsstatus filtern")).toBeVisible();

  // Zwei auswählen und auf „Erledigt“ setzen.
  const boxes = page.locator("tbody tr input[type=checkbox]");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const bar = page.getByRole("region", { name: "Auswahl bearbeiten" });
  await expect(bar.getByText("2 ausgewählt")).toBeVisible();
  await bar.getByLabel("Status für Auswahl setzen").selectOption({ label: "Erledigt" });
  await expect(page.locator("tbody").getByText("Erledigt")).toHaveCount(2);

  await page.getByLabel("Nach Bearbeitungsstatus filtern").selectOption({ label: "ohne Status" });
  await expect(page.locator("tbody tr")).toHaveCount(1);

  // Als Ansicht speichern, zurück zur Standardansicht, Ansicht wieder anwenden.
  await page.getByRole("button", { name: "Aktuelle Filter als Ansicht speichern" }).click();
  await page.getByLabel("Name der Ansicht").fill("Offen");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await page.getByLabel("Gespeicherte Ansicht").selectOption({ label: "Standardansicht" });
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.getByLabel("Gespeicherte Ansicht").selectOption({ label: "Offen" });
  await expect(page.locator("tbody tr")).toHaveCount(1);

  // Im Detail Status setzen; Verlauf zeigt den Wechsel; blättern in der Liste.
  await page.getByLabel("Gespeicherte Ansicht").selectOption({ label: "Standardansicht" });
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.locator("tbody tr button").first().click();
  const drawer = page.getByRole("dialog", { name: "Antwort" });
  await expect(drawer.getByText("1/3")).toBeVisible();
  await drawer.getByRole("button", { name: "Nächste Antwort" }).click();
  await expect(drawer.getByText("2/3")).toBeVisible();
  await drawer.getByRole("button", { name: "Nächste Antwort" }).click();
  await expect(drawer.getByText("3/3")).toBeVisible();
  await drawer.getByLabel("Bearbeitungsstatus", { exact: true }).selectOption({ label: "Rückfrage" });
  await expect(drawer.getByText("Bearbeitungsstatus:")).toBeVisible();
  await expect(page.locator("tbody tr").filter({ hasText: "Anna" })).toContainText("Rückfrage");
  await expect(page.locator("tbody tr").filter({ hasText: "Ben" })).toContainText("Erledigt");
  await expect(drawer.getByText("Rückfrage").last()).toBeVisible();
});
