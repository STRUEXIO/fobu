import { expect, test } from "@playwright/test";
import { login } from "./helpers";

/*
 * Pilot „Bewerbung mit Anlagen“ im Browser (docs/08, Schritt 5):
 * Lebenslauf hochladen, Bestätigung, Anlage über den Verwaltungslink austauschen.
 */

const PDF = (text: string) => Buffer.from(`%PDF-1.4\n${text}\n%%EOF`);

test("Bewerbung: Anlage über den Verwaltungslink austauschen", async ({ page }) => {
  await login(page);
  const h = { "x-fobu-request": "1" };
  const definition = {
    schemaVersion: 1,
    title: "Bewerbung Betreuung",
    settings: { selfEditDays: 14 },
    pages: [
      {
        id: "p1",
        blocks: [
          { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
          { id: "f_mail", type: "email", key: "email", label: "E-Mail", required: true },
          { id: "f_cv", type: "file_upload", key: "lebenslauf", label: "Lebenslauf", required: true, accept: ["application/pdf"] },
        ],
      },
    ],
    endings: [{ id: "e1", title: "Danke für deine Bewerbung" }],
  };
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Bewerbung", definition }, headers: h })).json();
  await page.request.put(`/api/v1/forms/${created.id}/automations`, { data: { confirmation: { enabled: true, emailFieldId: "f_mail" } }, headers: h });
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: h });

  await page.goto(`/f/${created.slug}`);
  await page.getByLabel(/^Name/).fill("Ada");
  await page.getByLabel(/^E-Mail/).fill("ada-bewerbung@example.de");
  await page.locator("input[type=file]").setInputFiles({ name: "cv-alt.pdf", mimeType: "application/pdf", buffer: PDF("alt") });
  await expect(page.getByText("cv-alt.pdf")).toBeVisible();
  await page.waitForTimeout(2600); // Spamschutz
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Danke/ })).toBeVisible();

  await page.request.post("/__e2e/jobs");
  const mails = (await (await page.request.get("/__e2e/mails")).json()) as Array<{ to: string; text: string }>;
  const token = /verwalten#([A-Za-z0-9_-]+)/.exec(mails.filter((m) => m.to === "ada-bewerbung@example.de").at(-1)!.text)![1]!;

  await page.goto(`/f/${created.slug}/verwalten#${token}`);
  await page.getByRole("button", { name: "Angaben ändern" }).click();
  await expect(page.getByText(/Hochgeladene Dateien kannst du austauschen/)).toBeVisible();
  await page.getByRole("button", { name: "cv-alt.pdf entfernen" }).click();
  await page.locator("input[type=file]").setInputFiles({ name: "cv-neu.pdf", mimeType: "application/pdf", buffer: PDF("neu") });
  await expect(page.getByText("cv-neu.pdf")).toBeVisible();
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByText("Deine Änderungen sind gespeichert.")).toBeVisible();
  await expect(page.getByText("cv-neu.pdf")).toBeVisible();

  // Team sieht die neue Datei, die alte ist weg.
  const list = await (await page.request.get(`/api/v1/forms/${created.id}/submissions`)).json();
  const cv = list.items[0].answers.f_cv as Array<{ fileId: string; name: string }>;
  expect(cv.map((f) => f.name)).toEqual(["cv-neu.pdf"]);
  expect(await (await page.request.get(`/api/v1/files/${cv[0]!.fileId}`)).text()).toContain("neu");
  const detail = await (await page.request.get(`/api/v1/forms/${created.id}/submissions/${list.items[0].id}`)).json();
  expect(detail.edits.at(-1).source).toBe("self");
});
