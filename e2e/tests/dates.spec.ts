import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("Datumsfelder lassen sich wieder leeren (iPhone/iPad setzen beim Antippen sofort ein Datum)", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Datum ${Date.now()}` }, headers: H })).json();
  const draft = async () => (await (await page.request.get(`/api/v1/forms/${created.id}`)).json()).draft;

  // Editor: Anmeldeschluss setzen und wieder entfernen → bleibt offen
  await page.goto(`/app/forms/${created.id}`);
  await page.getByRole("button", { name: "Mehr Werkzeuge" }).click();
  await page.getByRole("menuitem", { name: "Einstellungen" }).click();
  const settings = page.getByRole("complementary", { name: "Einstellungen" });
  // Leer: kein Datumsfeld (iOS würde beim Fokussieren sofort „heute“ eintragen), sondern ein Knopf
  const empty = settings.getByRole("button", { name: /Kein Anmeldeschluss – festlegen/ });
  await expect(empty).toBeVisible();
  await empty.click();
  const closes = settings.getByLabel("Schließt am (Anmeldeschluss)");
  await expect(closes).toBeFocused();
  await closes.fill("2030-05-01T18:00");
  await expect.poll(async () => (await draft()).settings.closesAt, { timeout: 10_000 }).toBeTruthy();
  const clear = settings.getByRole("button", { name: "Anmeldeschluss entfernen" });
  // × liegt nicht in einem <label> (iOS würde sonst den Kalender des Felds öffnen)
  expect(await clear.evaluate((b) => !!b.closest("label"))).toBe(false);
  await clear.click();
  await expect(empty).toBeVisible();
  await expect(empty).toBeFocused();
  // iOS schickt den Tipp teils ein zweites Mal an das, was danach dort liegt – darf den Kalender nicht öffnen
  await empty.click();
  await expect(empty).toBeVisible();
  await expect(settings.getByRole("textbox", { name: "Schließt am (Anmeldeschluss)" })).toHaveCount(0);
  await expect.poll(async () => (await draft()).settings.closesAt, { timeout: 10_000 }).toBeUndefined();
  // Fokus verlassen ohne Datum → wieder der Knopf
  await page.waitForTimeout(800);
  await empty.click();
  await settings.getByRole("heading", { name: "Zeitraum & Limit" }).click();
  await expect(empty).toBeVisible();

  // Formular: freiwilliges Datum ausfüllen und wieder leeren; Pflicht-Datum ohne „Leeren“
  const d = await draft();
  d.pages[0].blocks.push({ id: "f_opt", key: "wunschtermin", type: "date", label: "Wunschtermin", required: false });
  d.pages[0].blocks.push({ id: "f_req", key: "geburtsdatum", type: "date", label: "Geburtsdatum", required: true });
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft: d }, headers: H });
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H });
  await page.goto(`/f/${created.slug}`);
  const opt = page.getByLabel("Wunschtermin");
  await opt.fill("2030-06-15");
  await expect(page.getByRole("button", { name: "Leeren" })).toHaveCount(1);
  await page.getByLabel("Geburtsdatum").fill("2010-01-01");
  await expect(page.getByRole("button", { name: "Leeren" })).toHaveCount(1);
  await page.getByRole("button", { name: "Leeren" }).click();
  await expect(opt).toHaveValue("");
  await expect(page.getByRole("button", { name: "Leeren" })).toHaveCount(0);
});
