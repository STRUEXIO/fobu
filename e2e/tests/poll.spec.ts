import { expect, test } from "@playwright/test";
import { TEMPLATES } from "@fobu/examples";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("Terminumfrage: abstimmen, Ergebnisse der anderen sehen, Termin festlegen", async ({ page, browserName }) => {
  await login(page);
  const tpl = TEMPLATES.find((t) => t.slug === "terminabstimmung")!;
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Termin ${browserName}`, definition: { ...tpl.input, title: `Termin ${browserName}` } }, headers: H })).json();
  const pub = await (await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H })).json();
  const def = (await (await page.request.get(`/api/v1/forms/${created.id}`)).json()).draft;
  const poll = def.pages[0].blocks.find((b: { type: string }) => b.type === "poll");
  const [nameId, emailId] = [def.pages[0].blocks[0].id, def.pages[0].blocks[1].id];

  // Erste Person per API
  const votes = Object.fromEntries(poll.options.map((o: { id: string }, i: number) => [o.id, i === 1 ? "yes" : i === 0 ? "maybe" : "no"]));
  expect((await page.request.post(`/api/v1/public/versions/${pub.versionId}/submissions`, { data: { answers: { [nameId]: "Ada", [emailId]: "ada@example.org", [poll.id]: votes } }, headers: H })).status()).toBe(201);

  await page.goto(`/f/${created.slug}`);
  // Schon vor dem Abstimmen sichtbar
  await page.getByRole("button", { name: "Bisherige Antworten ansehen" }).click();
  const table = page.getByRole("region", { name: "Welche Termine passen dir?" }).getByRole("table");
  await expect(table.getByRole("row", { name: /Ada/ })).toBeVisible();
  await page.getByRole("button", { name: "Antworten ausblenden" }).click();

  await page.getByLabel("Dein Name").fill("Ben");
  // Pflicht: jeder Termin braucht eine Antwort
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("alert").getByRole("link", { name: "Welche Termine passen dir?" })).toBeVisible();
  const first = page.getByRole("radiogroup").first();
  await first.getByText("Passt", { exact: true }).click();
  await page.getByRole("button", { name: "Alle übrigen auf „passt“ setzen" }).click();
  await expect(page.getByText("Dein Name und deine Antworten sind dort auch für andere Teilnehmende sichtbar.")).toBeVisible();
  // Spam-Schutz: schneller als 2,5 s nach dem Laden gilt als Bot
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: "Absenden" }).click();

  // Endseite: Tabelle mit eigener Zeile, bester Termin
  await expect(page.getByRole("heading", { name: "Danke fürs Abstimmen!" })).toBeVisible();
  const after = page.getByRole("region", { name: "Welche Termine passen dir?" }).getByRole("table");
  await expect(after.getByRole("row", { name: /Ben \(Du\)/ })).toBeVisible();
  await expect(after.getByRole("row", { name: /Ada/ })).toBeVisible();
  await expect(after.getByText("Meiste Zusagen")).toHaveCount(1);
  // Handy: Tabelle scrollt in sich, die Seite nicht
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(page.getByLabel("Dein Name")).toHaveCount(0);

  // Team: Termin festlegen
  await page.goto(`/app/forms/${created.id}/antworten`);
  await page.getByRole("tab", { name: "Auswertung" }).click();
  await page.getByRole("button", { name: "Festlegen" }).nth(1).click();
  const dlg = page.getByRole("dialog", { name: "Termin festlegen" });
  await dlg.getByLabel("Nachricht (optional)").fill("Bis dann!");
  await dlg.getByRole("button", { name: "Festlegen und benachrichtigen" }).click();
  await expect(page.getByText(/Termin festgelegt – 2 Personen werden/)).toBeVisible();
  await expect(page.getByText("Festgelegt", { exact: true })).toBeVisible();

  // Öffentliche Übersicht zeigt die Festlegung
  const r = await (await page.request.get(`/api/v1/public/versions/${pub.versionId}/live-results`)).json();
  expect(r.decisions[poll.id]).toBe(poll.options[1].id);
});

test("Terminumfrage im Editor anlegen und Ergebnisse einstellen", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Neue Umfrage" }, headers: H })).json();
  await page.goto(`/app/forms/${created.id}`);
  const add = page.getByPlaceholder("Frage eintippen oder / für Feldtypen").first();
  await add.click();
  await add.fill("/termin");
  await page.getByRole("option", { name: "Terminumfrage" }).click();
  const terms = page.getByRole("list", { name: "Termine" });
  await expect(terms.getByRole("listitem")).toHaveCount(3);
  await page.getByRole("button", { name: "Termin hinzufügen" }).click();
  await expect(terms.getByRole("listitem")).toHaveCount(4);
  await terms.getByLabel("Termin 4: Beschriftung (optional)").fill("Online");

  await page.getByRole("button", { name: "Mehr Werkzeuge" }).click();
  await page.getByRole("menuitem", { name: "Einstellungen" }).click();
  await page.getByLabel("Nach dem Absenden zeigen").selectOption("detailed");
  await expect(page.getByLabel("Name aus")).toHaveValue(/.+/);
  await page.getByText("Schon vor dem Abstimmen zeigen").click();

  const draft = async () => (await (await page.request.get(`/api/v1/forms/${created.id}`)).json()).draft;
  await expect.poll(async () => (await draft()).settings.publicResults, { timeout: 10_000 }).toMatchObject({ mode: "detailed", beforeSubmit: true });
  const d = await draft();
  const poll = d.pages[0].blocks.find((b: { type: string }) => b.type === "poll");
  expect(poll.options.at(-1).label).toBe("Online");
});
