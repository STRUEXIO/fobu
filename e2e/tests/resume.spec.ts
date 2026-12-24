import { expect, test, type APIRequestContext } from "@playwright/test";
import { login } from "./helpers";

async function createForm(request: APIRequestContext, settings: Record<string, unknown>, confirmation = false) {
  const h = { "x-fobu-request": "1" };
  const created = await (await request.post("/api/v1/forms", { data: { title: "Fortsetzen & Ändern" }, headers: h })).json();
  const detail = await (await request.get(`/api/v1/forms/${created.id}`)).json();
  const draft = { ...detail.draft, settings: { ...detail.draft.settings, ...settings } };
  await request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: h });
  const [, emailId] = draft.pages[0].blocks.map((b: { id: string }) => b.id);
  if (confirmation) await request.put(`/api/v1/forms/${created.id}/automations`, { data: { confirmation: { enabled: true, emailFieldId: emailId } }, headers: h });
  await request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: h });
  return created.slug as string;
}

test("Später weitermachen: Link öffnet den Zwischenstand auf einem anderen Gerät", async ({ page, browser }) => {
  await login(page);
  const slug = await createForm(page.request, { resumeLinks: true });
  await page.goto(`/f/${slug}`);
  await page.getByLabel(/Wie heißt du/).fill("Ada Lovelace");
  await page.getByRole("button", { name: "Später weitermachen" }).click();
  await page.getByRole("button", { name: "Link erstellen" }).click();
  const link = await page.getByRole("link", { name: /\/f\/.*\?r=/ }).getAttribute("href");
  expect(link).toBeTruthy();

  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto(new URL(link!).pathname + new URL(link!).search);
  await expect(p2.getByText(/Dein Zwischenstand vom/)).toBeVisible();
  await expect(p2.getByLabel(/Wie heißt du/)).toHaveValue("Ada Lovelace");
  await other.close();
});

test("Selbstbearbeitung über den Link aus der Bestätigung", async ({ page }) => {
  await login(page);
  const slug = await createForm(page.request, { selfEditDays: 14 }, true);
  await page.goto(`/f/${slug}`);
  await page.getByLabel(/Wie heißt du/).fill("Grace");
  await page.getByLabel(/E-Mail/).fill("grace@example.de");
  // Spamschutz: Wer schneller als 2,5 s absendet, gilt als Bot (scheinbarer Erfolg, nichts gespeichert).
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Danke/ })).toBeVisible();
  await page.request.post("/__e2e/jobs");
  const mails = (await (await page.request.get("/__e2e/mails")).json()) as Array<{ to: string; text: string }>;
  const mail = mails.filter((m) => m.to === "grace@example.de").at(-1)!;
  const token = /verwalten#([A-Za-z0-9_-]+)/.exec(mail.text)![1]!;

  await page.goto(`/f/${slug}/verwalten#${token}`);
  await page.getByRole("button", { name: "Angaben ändern" }).click();
  await page.getByLabel(/Wie heißt du/).fill("Grace Hopper");
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByText("Deine Änderungen sind gespeichert.")).toBeVisible();
  await expect(page.getByText("Grace Hopper")).toBeVisible();
});

test("Selbstbearbeitung mit Feldfreigaben: nur anzeigen und ausgeblendet", async ({ page }) => {
  await login(page);
  const h = { "x-fobu-request": "1" };
  const definition = {
    schemaVersion: 1,
    title: "Freigaben",
    settings: { selfEditDays: 7 },
    pages: [
      {
        id: "p1",
        blocks: [
          { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
          { id: "f_mail", type: "email", key: "email", label: "E-Mail", required: true, selfEdit: "readonly" },
          { id: "f_kurs", type: "single_choice", key: "kurs", label: "Kurs", required: true, selfEdit: "readonly", choices: [{ id: "robo", label: "Robotik" }, { id: "code", label: "Coding" }] },
          { id: "f_intern", type: "short_text", key: "intern", label: "Interne Kennung", selfEdit: "hidden" },
        ],
      },
    ],
    endings: [{ id: "e1", title: "Danke" }],
  };
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Freigaben", definition }, headers: h })).json();
  await page.request.put(`/api/v1/forms/${created.id}/automations`, { data: { confirmation: { enabled: true, emailFieldId: "f_mail" } }, headers: h });
  const { versionId } = await (await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: h })).json();
  await page.request.post(`/api/v1/public/versions/${versionId}/submissions`, { data: { answers: { f_name: "Mia", f_mail: "freigabe@example.de", f_kurs: "robo", f_intern: "K-17" } } });
  await page.request.post("/__e2e/jobs");
  const mails = (await (await page.request.get("/__e2e/mails")).json()) as Array<{ to: string; text: string }>;
  const token = /verwalten#([A-Za-z0-9_-]+)/.exec(mails.filter((m) => m.to === "freigabe@example.de").at(-1)!.text)![1]!;

  await page.goto(`/f/${created.slug}/verwalten#${token}`);
  await expect(page.getByText("Interne Kennung")).toHaveCount(0);
  await page.getByRole("button", { name: "Angaben ändern" }).click();
  // Kurs nur als Text, keine Auswahl; ausgeblendetes Feld fehlt.
  await expect(page.getByText("Robotik")).toBeVisible();
  await expect(page.getByRole("radio", { name: "Robotik" })).toHaveCount(0);
  await expect(page.getByLabel(/Interne Kennung/)).toHaveCount(0);
  await page.getByLabel(/^Name/).fill("Mia K.");
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByText("Deine Änderungen sind gespeichert.")).toBeVisible();
  const list = await (await page.request.get(`/api/v1/forms/${created.id}/submissions`)).json();
  expect(list.items[0].answers).toMatchObject({ f_name: "Mia K.", f_kurs: "robo", f_intern: "K-17" });
});
