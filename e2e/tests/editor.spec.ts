import { expect, test } from "@playwright/test";
import { login, openForm } from "./helpers";

test.describe("Editor", () => {
  test.beforeEach(async ({ page }) => login(page));

  test("Vorschau zeigt das Formular – auch beim wiederholten Öffnen (Safari-Regression)", async ({ page }) => {
    await openForm(page, "Umfrage: Digitale Bildung an Schulen");
    for (let i = 0; i < 3; i++) {
      await page.getByRole("button", { name: "Vorschau" }).click();
      const frame = page.frameLocator("iframe[title='Vorschau des Formulars']");
      await expect(frame.getByRole("heading", { level: 1 })).toBeVisible();
      await page.getByRole("button", { name: "Bearbeiten" }).click();
    }
  });

  test("neue Frage per Slash-Menü, automatisch gespeichert", async ({ page }) => {
    await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
    await page.getByRole("button", { name: /Leer starten/ }).click();
    await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
    const add = page.getByPlaceholder("Frage eintippen oder / für Feldtypen").first();
    await add.click();
    await add.fill("/bewert");
    // The previous saved indicator can still be visible before the debounce starts.
    const formPath = "/api/v1/forms/" + new URL(page.url()).pathname.split("/").pop();
    const saved = page.waitForResponse((response) =>
      response.request().method() === "PUT" &&
      new URL(response.url()).pathname === formPath &&
      response.request().postData()?.includes('"rating"') === true,
      { timeout: 10_000 },
    );
    await page.getByRole("option", { name: /Bewertung/ }).first().click();
    expect((await saved).ok()).toBe(true);
    await expect(page.getByText("Alle Änderungen gespeichert")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Bewertung").first()).toBeVisible();
  });

  test("einseitiges Formular: Seitentitel bleibt sichtbar und lässt sich in den Seiteneinstellungen ändern", async ({ page }) => {
    await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
    await page.getByRole("button", { name: /Leer starten/ }).click();
    await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
    // Ohne Titel bleibt ein einseitiges Formular schlank – kein Seitenkopf.
    await expect(page.getByLabel("Titel von Seite 1")).toHaveCount(0);
    // Zweite Seite anlegen, Seite 1 betiteln, Seite 2 wieder entfernen (wie bei einer gekürzten Vorlage).
    await page.getByRole("button", { name: "Neue Seite" }).click();
    await page.getByLabel("Titel von Seite 1").fill("Zu dir");
    await page.getByRole("button", { name: /Seite 2 entfernen/ }).click();
    await expect(page.getByLabel("Titel von Seite 1")).toHaveValue("Zu dir");
    await expect(page.getByRole("button", { name: /Seite 1 entfernen/ })).toHaveCount(0);
    // Seiteneinstellungen öffnen und Titel ändern
    await page.getByRole("button", { name: "Einstellungen von Seite 1" }).click();
    const title = page.getByRole("complementary", { name: "Seite 1" }).getByRole("textbox", { name: "Titel", exact: true });
    await expect(title).toHaveValue("Zu dir");
    await title.fill("Deine Angaben");
    await expect(page.getByLabel("Titel von Seite 1")).toHaveValue("Deine Angaben");
  });

  test("Trennlinie gestalten: Linienart, Ausprägung, Farbe, Symbol und Text – auch in der Vorschau", async ({ page }) => {
    await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
    await page.getByRole("button", { name: /Leer starten/ }).click();
    await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
    const add = page.getByPlaceholder("Frage eintippen oder / für Feldtypen").first();
    await add.click();
    await add.fill("/trenn");
    await page.getByRole("option", { name: /Trennlinie/ }).first().click();
    const panel = page.getByRole("complementary", { name: "Trennlinie" });
    await panel.getByRole("radio", { name: "Gestrichelt" }).click();
    await panel.getByLabel(/Ausprägung/).fill("4");
    await expect(panel.getByText("kräftig", { exact: true }).first()).toBeVisible();
    await panel.getByRole("radio", { name: "Akzentfarbe" }).click();
    await panel.getByRole("radio", { name: "Tipp" }).click();
    await panel.getByRole("textbox", { name: "Text" }).fill("oder");
    await expect(page.getByRole("separator", { name: "oder" })).toBeVisible();
    await expect(page.getByText("Alle Änderungen gespeichert")).toBeVisible();
    await page.getByRole("button", { name: "Vorschau" }).click();
    const frame = page.frameLocator("iframe[title='Vorschau des Formulars']");
    const sep = frame.getByRole("separator", { name: "oder" });
    await expect(sep).toBeVisible();
    await expect(sep).toHaveClass(/fb-divider--dashed/);
    await expect(sep.locator("svg path").first()).toBeAttached();
    await expect(sep.locator(".fb-divider-line").first()).toHaveCSS("border-top-width", "3px");
  });

  test("Matrix: Zeilen aus CSV übernehmen, Spalten per Einfügen, alle löschen", async ({ page }) => {
    await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
    await page.getByRole("button", { name: /Leer starten/ }).click();
    await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
    const add = page.getByPlaceholder("Frage eintippen oder / für Feldtypen").first();
    await add.click();
    await add.fill("/matrix");
    await page.getByRole("option", { name: /Matrix/ }).first().click();
    const rows = page.getByRole("list", { name: "Zeilen" });
    // Zeilen: CSV mit Kopfzeile, zweite Spalte wählen
    await page.getByRole("button", { name: "Liste einfügen" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Zeilen einfügen" });
    await dialog.locator("input[type=file]").setInputFiles({ name: "kurse.csv", mimeType: "text/csv", buffer: Buffer.from("Nr;Kurs\n1;Robotik\n2;Löten\n3;3D-Druck\n") });
    await dialog.getByLabel("Spalte").selectOption({ label: "Kurs" });
    await dialog.getByLabel("Vorhandene ersetzen").check();
    await dialog.getByRole("button", { name: "3 übernehmen" }).click();
    await expect(rows.getByRole("textbox")).toHaveCount(3);
    await expect(rows.getByRole("textbox").nth(2)).toHaveValue("3D-Druck");
    // Spalten: alle löschen, dann mehrzeilig einfügen
    const cols = page.getByRole("list", { name: "Spalten" });
    await page.getByRole("button", { name: "Alle löschen" }).nth(1).click();
    await expect(cols.getByRole("textbox")).toHaveCount(1);
    await cols.getByRole("textbox").first().click();
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "gut\nmittel\nschlecht");
      document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(cols.getByRole("textbox")).toHaveCount(3);
    await expect(cols.getByRole("textbox").nth(1)).toHaveValue("mittel");
  });

  test("Plus-Knopf öffnet das Menü auch, wenn der Cursor schon in der Einfügezeile steht", async ({ page }) => {
    await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
    await page.getByRole("button", { name: /Leer starten/ }).click();
    await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
    const add = page.getByPlaceholder("Frage eintippen oder / für Feldtypen").first();
    await add.click();
    await page.getByRole("button", { name: "Element hinzufügen" }).first().click();
    await page.waitForTimeout(300);
    await expect(page.getByRole("listbox", { name: "Feldtypen" })).toBeVisible();
    await expect(add).toBeFocused();
  });
});
