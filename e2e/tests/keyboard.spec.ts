import { expect, type Page, test } from "@playwright/test";
import { login } from "./helpers";

/*
 * Bedienung nur mit der Tastatur: Ausfüllen (klassisch und Gesprächsmodus), Fehler finden,
 * Editor-Grundfunktionen und Antworten öffnen. Kein Mausklick nach dem Laden.
 */

const H = { "x-fobu-request": "1" };
// macOS WebKit uses Option+Tab to reach non-text controls with default keyboard settings.
const tabKey = (page: Page) =>
  process.platform === "darwin" && page.context().browser()?.browserType().name() === "webkit" ? "Alt+Tab" : "Tab";
const tab = async (page: Page, n = 1) => {
  for (let i = 0; i < n; i++) await page.keyboard.press(tabKey(page));
};
/** So lange Tab drücken, bis das Element den Fokus hat (höchstens `max`-mal). */
async function tabTo(page: Page, target: ReturnType<Page["locator"]>, max = 40) {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement || el.contains(document.activeElement)).catch(() => false)) return;
    await page.keyboard.press(tabKey(page));
  }
  throw new Error(`Nicht per Tab erreichbar: ${target}`);
}

const definition = (mode: "classic" | "conversational") => ({
  schemaVersion: 1,
  title: "Tastatur",
  settings: { mode },
  pages: [
    {
      id: "p1",
      blocks: [
        { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
        { id: "f_kurs", type: "single_choice", key: "kurs", label: "Kurs", required: true, choices: [{ id: "robo", label: "Robotik" }, { id: "code", label: "Coding" }, { id: "loet", label: "Löten" }] },
        { id: "f_extra", type: "multiple_choice", key: "extra", label: "Extras", choices: [{ id: "essen", label: "Mittagessen" }, { id: "shirt", label: "T-Shirt" }] },
        { id: "f_note", type: "rating", key: "note", label: "Vorfreude" },
        { id: "f_ort", type: "dropdown", key: "ort", label: "Ort", choices: [{ id: "ka", label: "Karlsruhe" }, { id: "hd", label: "Heidelberg" }] },
        { id: "f_ok", type: "consent", key: "ok", label: "Einwilligung", consentText: "Ich bin einverstanden.", required: true },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Danke!" }],
});

async function publish(page: Page, mode: "classic" | "conversational") {
  const res = await page.request.post("/api/v1/forms", { data: { title: `Tastatur ${mode}`, definition: definition(mode) }, headers: H });
  expect(res.status(), await res.text()).toBe(201);
  const created = await res.json();
  const pub = await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H });
  expect(pub.status(), await pub.text()).toBe(201);
  return created as { id: string; slug: string };
}

test("Ausfüllen nur mit der Tastatur: Fehlerliste, Sprung zum Feld, alle Feldarten, Absenden", async ({ page }) => {
  await login(page);
  const f = await publish(page, "classic");
  await page.goto(`/f/${f.slug}`);
  await expect(page.getByRole("heading", { level: 1, name: /Tastatur/ })).toBeVisible();

  // Leer absenden → Fehlerliste bekommt den Fokus, der Link führt ins Feld.
  await tabTo(page, page.getByRole("button", { name: "Absenden" }));
  await page.waitForTimeout(2600); // Spamschutz
  await page.keyboard.press("Enter");
  const summary = page.locator(".fb-summary");
  await expect(summary).toBeFocused();
  await tab(page);
  await expect(summary.getByRole("link", { name: "Name" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel(/^Name/)).toBeFocused();
  await page.keyboard.type("Ada");

  // Einfachauswahl: Pfeiltasten
  await tab(page);
  await expect(page.getByRole("radio", { name: "Robotik" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("radio", { name: "Coding" })).toBeChecked();
  // Mehrfachauswahl: Leertaste
  await tab(page);
  await expect(page.getByRole("checkbox", { name: "Mittagessen" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByRole("checkbox", { name: "Mittagessen" })).toBeChecked();
  // Bewertung: Pfeiltasten
  await tabTo(page, page.getByRole("radiogroup", { name: /Vorfreude/ }).or(page.getByRole("group", { name: /Vorfreude/ })));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  // Auswahlliste
  await tabTo(page, page.getByLabel(/^Ort/));
  await page.keyboard.press("k");
  await expect(page.getByLabel(/^Ort/)).toHaveValue("ka");
  // Einwilligung
  await tabTo(page, page.getByRole("checkbox", { name: /einverstanden/ }));
  await page.keyboard.press("Space");
  await tabTo(page, page.getByRole("button", { name: "Absenden" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Danke!" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Danke!" })).toBeFocused();

  const list = await (await page.request.get(`/api/v1/forms/${f.id}/submissions`)).json();
  expect(list.items[0].answers).toMatchObject({ f_name: "Ada", f_kurs: "code", f_extra: ["essen"], f_ok: true });
  expect(list.items[0].answers.f_note).toBeGreaterThan(0);
  expect(list.items[0].answers.f_ort).toBe("ka");
});

test("Gesprächsmodus nur mit der Tastatur: Enter geht weiter, Fehler bleiben am Feld", async ({ page }) => {
  await login(page);
  const f = await publish(page, "conversational");
  await page.goto(`/f/${f.slug}`);
  const name = page.locator("#fb-f_name");
  // Beim Laden kein Autofokus (Screenreader behalten den Seitenanfang) – erstes Feld per Tab.
  await tabTo(page, name);
  await page.keyboard.press("Enter");
  await expect(page.getByText(/Pflicht|ausfüllen|angeben/i).first()).toBeVisible();
  await expect(name).toBeFocused();
  await page.keyboard.type("Ada");
  await page.keyboard.press("Enter");
  const robo = page.getByRole("radio", { name: "Robotik" });
  await expect(robo.or(page.getByRole("radio", { name: "Coding" })).first()).toBeFocused();
});

test("Editor nur mit der Tastatur: Frage anlegen, Bereich wechseln, Antworten öffnen", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Tastatur-Editor" }, headers: H })).json();
  await page.goto(`/app/forms/${created.id}`);
  await expect(page.getByLabel("Formulartitel")).toBeVisible();

  // Neue Frage über die Einfügezeile
  const insert = page.getByPlaceholder(/Frage eintippen/);
  await tabTo(page, insert, 80);
  await page.keyboard.type("/kurz");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Frage" }).last()).toBeFocused();
  await page.keyboard.type("Lieblingsfarbe");

  // Bereich „Design“ per Tastatur
  const design = page.getByRole("button", { name: "Design", exact: true }).first();
  await tabTo(page, design, 120);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /Design/ }).first()).toBeVisible();

  // Antworten: Zeile per Enter öffnen, Escape schließt und gibt den Fokus zurück.
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H });
  const v = (await (await page.request.get(`/api/v1/forms/${created.id}`)).json()).publishedVersionId as string;
  const d = (await (await page.request.get(`/api/v1/forms/${created.id}`)).json()).draft;
  await page.request.post(`/api/v1/public/versions/${v}/submissions`, { data: { answers: { [d.pages[0].blocks[0].id]: "Ada", [d.pages[0].blocks[1].id]: "ada@example.de" } } });
  await page.goto(`/app/forms/${created.id}/antworten`);
  const tabEinzel = page.getByRole("tab", { name: /Einzelantworten/ });
  await tabTo(page, tabEinzel, 60);
  await page.keyboard.press("Enter");
  const row = page.getByRole("button", { name: /^Antwort vom .* öffnen$/ }).first();
  await tabTo(page, row, 60);
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(row).toBeFocused();
});
