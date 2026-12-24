import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Wiederholbare Gruppe: im Editor anlegen und in der Vorschau ausfüllen", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
  await page.getByRole("button", { name: /Leer starten/ }).click();
  await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
  const add = page.getByPlaceholder("Frage eintippen oder / für Feldtypen").first();
  await add.click();
  await add.fill("/gruppe");
  await page.getByRole("option", { name: /Wiederholbare Gruppe/ }).first().click();
  await expect(page.getByLabel("Unterfrage 1", { exact: true })).toHaveValue("Vorname");
  await page.getByLabel("Unterfrage hinzufügen", { exact: true }).selectOption("number");
  await page.getByLabel("Unterfrage 3", { exact: true }).fill("Alter");
  await expect(page.getByText("Alle Änderungen gespeichert")).toBeVisible();

  await page.getByRole("button", { name: "Vorschau" }).click();
  const frame = page.frameLocator("iframe[title='Vorschau des Formulars']");
  const p1 = frame.getByRole("group", { name: "Person 1" });
  await p1.getByLabel(/Vorname/).fill("Ada");
  await p1.getByLabel(/Nachname/).fill("Lovelace");
  await frame.getByRole("button", { name: "+ Person hinzufügen" }).click();
  const p2 = frame.getByRole("group", { name: "Person 2" });
  await expect(p2.getByLabel(/Vorname/)).toBeFocused();
  await p2.getByLabel(/Vorname/).fill("Grace");
  await frame.getByRole("button", { name: "Absenden" }).click();
  // Nachname von Person 2 fehlt → Fehler genau dort
  await expect(p2.getByText("Dieses Feld ist erforderlich.")).toBeVisible();
  await p2.getByLabel(/Nachname/).fill("Hopper");
  await frame.getByRole("button", { name: "Absenden" }).click();
  await expect(frame.getByRole("heading", { level: 1 })).toBeVisible();
});

test("Logik je Gruppeneintrag: Unterfrage erscheint nur im passenden Eintrag", async ({ page }) => {
  await login(page);
  const h = { "x-fobu-request": "1" };
  const definition = {
    schemaVersion: 1,
    title: "Familie",
    pages: [
      {
        id: "p1",
        blocks: [
          {
            id: "f_kinder",
            type: "group",
            key: "kinder",
            label: "Kinder",
            required: true,
            itemLabel: "Kind",
            maxItems: 3,
            fields: [
              { id: "k_name", type: "short_text", key: "name", label: "Vorname", required: true },
              { id: "k_alter", type: "number", key: "alter", label: "Alter", required: true },
              { id: "k_ab", type: "short_text", key: "abholung", label: "Abholung durch", required: true, visibleIf: { type: "comparison", left: { kind: "field", fieldId: "k_alter" }, operator: "lt", right: { kind: "value", value: 10 } } },
            ],
          },
        ],
      },
    ],
    endings: [{ id: "e1", title: "Danke" }],
  };
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Familie", definition }, headers: h })).json();
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: h });

  // Editor: Bedingung an der Unterfrage sichtbar
  await page.goto(`/app/forms/${created.id}`);
  await expect(page.getByRole("button", { name: "bedingt" })).toBeVisible();
  await expect(page.getByText(/Nur in diesem „Kind“ zeigen/)).toBeVisible();

  await page.goto(`/f/${created.slug}`);
  const k1 = page.getByRole("group", { name: "Kind 1" });
  await k1.getByLabel(/Vorname/).fill("Mia");
  await expect(k1.getByLabel(/Abholung/)).toHaveCount(0);
  await k1.getByLabel(/Alter/).fill("8");
  await expect(k1.getByLabel(/Abholung/)).toBeVisible();
  await page.getByRole("button", { name: "+ Kind hinzufügen" }).click();
  const k2 = page.getByRole("group", { name: "Kind 2" });
  await k2.getByLabel(/Vorname/).fill("Ben");
  await k2.getByLabel(/Alter/).fill("12");
  await expect(k2.getByLabel(/Abholung/)).toHaveCount(0);
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: "Absenden" }).click();
  // Nur bei Mia fehlt die Abholung.
  await expect(k1.getByText("Dieses Feld ist erforderlich.")).toBeVisible();
  await expect(k2.getByText("Dieses Feld ist erforderlich.")).toHaveCount(0);
  await k1.getByLabel(/Abholung/).fill("Oma");
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Danke" })).toBeVisible();
  const list = await (await page.request.get(`/api/v1/forms/${created.id}/submissions`)).json();
  expect(list.items[0].answers.f_kinder).toEqual([
    { k_name: "Mia", k_alter: 8, k_ab: "Oma" },
    { k_name: "Ben", k_alter: 12 },
  ]);
});
