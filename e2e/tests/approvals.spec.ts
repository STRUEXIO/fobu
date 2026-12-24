import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Freigabe: Antrag mit Rückfrage über den Mail-Link, dann freigeben", async ({ page }) => {
  await login(page);
  const h = { "x-fobu-request": "1" };
  const tag = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const title = `Urlaubsantrag ${tag}`;
  const me = await (await page.request.get("/api/v1/me")).json();
  const created = await (await page.request.post("/api/v1/forms", { data: { title }, headers: h })).json();
  const detail = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  const [nameId, emailId] = detail.draft.pages[0].blocks.map((b: { id: string }) => b.id);
  const { versionId } = await (await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: h })).json();
  const email = `antrag${tag}@example.de`;

  // Prozess in der Oberfläche einrichten.
  await page.goto(`/app/forms/${created.id}/antworten`);
  await page.getByRole("tab", { name: /Einzelantworten/ }).click();
  await page.getByRole("button", { name: "Freigabeprozess einrichten" }).click();
  await page.getByLabel("Freigabeprozess für neue Antworten verwenden").check();
  await page.getByLabel("Schritt 1: Name").fill("Teamleitung");
  await page.getByLabel("Schritt 1: Frist in Tagen").fill("2");
  await page.getByRole("group", { name: "Wer gibt frei? (eine Person genügt)" }).getByLabel(me.name || me.email).check();
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByLabel("Nach Freigabe filtern")).toBeVisible();

  const r = await page.request.post(`/api/v1/public/versions/${versionId}/submissions`, { data: { answers: { [nameId]: "Ada", [emailId]: email } } });
  expect(r.ok()).toBe(true);

  // Übersicht zeigt offene Freigaben; von dort direkt ins Antwortdetail.
  await page.goto("/app/");
  await page.getByRole("link", { name: /Freigabe(n)? warte/ }).click();
  await page.getByRole("link", { name: new RegExp(title) }).click();
  const drawer = page.getByRole("dialog", { name: "Antwort" });
  await expect(drawer.getByText("Schritt 1 von 1")).toBeVisible();
  await drawer.getByLabel("Kommentar").fill("Wer vertritt dich?");
  await drawer.getByRole("button", { name: "Rückfrage" }).click();
  await expect(drawer.getByText("Rückfrage verschickt.")).toBeVisible();

  // Antragsteller beantwortet die Rückfrage über den Link aus der Mail.
  await page.request.post("/__e2e/jobs");
  const mails = (await (await page.request.get("/__e2e/mails")).json()) as Array<{ to: string; text: string }>;
  const mail = mails.filter((m) => m.to === email).at(-1)!;
  const token = /rueckfrage#([A-Za-z0-9_-]+)/.exec(mail.text)![1]!;
  await page.goto(`/f/${created.slug}/rueckfrage#${token}`);
  await expect(page.getByText("Wer vertritt dich?")).toBeVisible();
  await page.getByLabel("Deine Antwort").fill("Grace übernimmt.");
  await page.getByRole("button", { name: "Antwort senden" }).click();
  await expect(page.getByRole("heading", { name: "Danke, deine Antwort ist angekommen." })).toBeVisible();

  // Freigeben; Protokoll zeigt den Verlauf.
  await page.goto(`/app/forms/${created.id}/antworten`);
  await page.getByRole("tab", { name: /Einzelantworten/ }).click();
  await expect(page.locator("tbody").getByText("wartet")).toBeVisible();
  await page.locator("tbody tr button").first().click();
  await expect(drawer.getByText("Grace übernimmt.")).toBeVisible();
  await drawer.getByRole("button", { name: "Freigeben" }).click();
  await expect(drawer.getByText("Freigegeben.")).toBeVisible();
  const log = drawer.getByRole("list", { name: "Freigabeprotokoll" });
  await expect(log.getByText("Rückfrage beantwortet (antwortende Person)")).toBeVisible();
  await expect(log.getByText("Freigegeben", { exact: true })).toBeVisible();
});
