import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Auswahl aus Datenquelle: abhängig, mit Vorbelegung, Server prüft", async ({ page }) => {
  await login(page);
  const h = { "x-fobu-request": "1" };
  const tag = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const src = await (await page.request.post("/api/v1/data-sources", { headers: h, data: { name: `Orte ${tag}`, csv: "Land;Ort;PLZ\nBaden-Württemberg;Eberbach;69412\nBaden-Württemberg;Heidelberg;69117\nBayern;München;80331\n" } })).json();
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Standort ${tag}` }, headers: h })).json();
  const detail = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  const draft = detail.draft;
  draft.pages[0].blocks = [
    { id: "f_land", key: "land", type: "lookup", label: "Bundesland", required: true, source: { sourceId: src.id, valueColumn: "Land" } },
    { id: "f_ort", key: "ort", type: "lookup", label: "Ort", required: true, source: { sourceId: src.id, valueColumn: "Ort", filterColumn: "Land", filterFieldId: "f_land" }, fill: [{ column: "PLZ", fieldId: "f_plz" }] },
    { id: "f_plz", key: "plz", type: "short_text", label: "PLZ", required: false },
  ];
  draft.endings[0].title = "Danke!";
  await page.request.put(`/api/v1/forms/${created.id}`, { headers: h, data: { draft } });
  const pub = await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: h });
  expect(pub.ok()).toBe(true);

  await page.goto(`/f/${created.slug}`);
  const ort = page.getByLabel("Ort");
  await expect(ort).toBeDisabled();
  await expect(page.getByText("Bitte zuerst die vorherige Frage beantworten.")).toBeVisible();
  await page.getByLabel("Bundesland").selectOption("Baden-Württemberg");
  await expect(ort).toBeEnabled();
  await expect(ort.locator("option")).toHaveText(["Bitte wählen …", "Eberbach", "Heidelberg"]);
  await ort.selectOption("Heidelberg");
  await expect(page.getByLabel("PLZ")).toHaveValue("69117");
  // Bundesland wechseln setzt den Ort zurück.
  await page.getByLabel("Bundesland").selectOption("Bayern");
  await expect(ort.locator("option")).toHaveText(["Bitte wählen …", "München"]);
  await expect(ort).toHaveValue("");
  await ort.selectOption("München");
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Danke!" })).toBeVisible();

  // Bibliothek zeigt die Datenquelle.
  await page.goto("/app/bibliothek");
  await page.getByRole("tab", { name: /Datenquellen/ }).click();
  await expect(page.getByText(`Orte ${tag}`)).toBeVisible();
});
