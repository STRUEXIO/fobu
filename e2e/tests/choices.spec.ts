import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("Optionen im Editor: sichtbar entfernen, mit Tastatur, Ziehen und A–Z sortieren", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Optionen" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  const labels = ["Allgemeine Frage", "Kooperation", "Spende", "Sonstiges"];
  draft.pages[0].blocks.push({ id: "f_thema", key: "thema", type: "dropdown", label: "Worum geht es?", required: false, choices: labels.map((label, i) => ({ id: `c${i}`, label })) });
  draft.pages[0].blocks.push({ id: "f_text", key: "nachricht", type: "long_text", label: "Nachricht", required: false });
  expect((await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H })).ok()).toBeTruthy();
  await page.goto(`/app/forms/${created.id}`);

  const list = page.getByRole("list", { name: "Optionen" });
  const values = () => list.getByRole("textbox").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  await expect.poll(values).toEqual(labels);

  // Entfernen-Knopf ist ohne Hover sichtbar.
  const remove = list.getByRole("button", { name: "Sonstiges entfernen" });
  await page.mouse.move(0, 0);
  expect(Number(await remove.evaluate((el) => getComputedStyle(el).opacity))).toBeGreaterThan(0.5);

  // Alt+↓ verschiebt die Option, der Fokus bleibt drauf.
  await list.getByRole("textbox").first().focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(values).toEqual(["Kooperation", "Allgemeine Frage", "Spende", "Sonstiges"]);
  await expect(list.getByRole("textbox").nth(1)).toBeFocused();
  // … und nur die Option, nicht die ganze Frage.
  const order = () => page.locator("[data-block-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-block-id")).filter((id) => id === "f_thema" || id === "f_text"));
  expect(await order()).toEqual(["f_thema", "f_text"]);

  // Knöpfe nach oben/unten
  await list.getByRole("button", { name: "Spende nach oben" }).click();
  await expect.poll(values).toEqual(["Kooperation", "Spende", "Allgemeine Frage", "Sonstiges"]);

  // Ziehen am Griff
  // Mouse coordinates must be inside the scrollable editor, above the source footer.
  await list.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(list.getByRole("button", { name: /^Sonstiges verschieben/ })).toBeInViewport({ ratio: 1 });
  const from = (await list.getByRole("button", { name: /^Sonstiges verschieben/ }).boundingBox())!;
  const to = (await list.getByRole("button", { name: /^Kooperation verschieben/ }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y - 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + 2, { steps: 10 });
  await page.mouse.up();
  await expect.poll(values).toEqual(["Sonstiges", "Kooperation", "Spende", "Allgemeine Frage"]);

  // dnd-kit verschluckt Klicks bis 50 ms nach dem Ablegen.
  await page.waitForTimeout(150);

  // A–Z
  await page.getByRole("button", { name: "A–Z sortieren" }).click();
  await expect.poll(values).toEqual(["Allgemeine Frage", "Kooperation", "Sonstiges", "Spende"]);
  await expect(page.getByRole("button", { name: "A–Z sortieren" })).toHaveCount(0);

  // Entfernen
  await list.getByRole("button", { name: "Spende entfernen" }).click();
  await expect.poll(values).toEqual(["Allgemeine Frage", "Kooperation", "Sonstiges"]);

  // Reihenfolge wird gespeichert.
  await expect
    .poll(async () => {
      const d = (await (await page.request.get(`/api/v1/forms/${created.id}`)).json()).draft;
      return d.pages[0].blocks.find((b: { id: string }) => b.id === "f_thema").choices.map((c: { label: string }) => c.label);
    }, { timeout: 10_000 })
    .toEqual(["Allgemeine Frage", "Kooperation", "Sonstiges"]);

  // Fragen selbst: Griff ist sichtbar, Alt+↓ bei ausgewählter Frage verschiebt sie.
  const grip = page.getByRole("button", { name: /^Dropdown verschieben/ });
  await page.mouse.move(0, 0);
  expect(Number(await grip.evaluate((el) => getComputedStyle(el).opacity))).toBeGreaterThan(0.3);
  await page.locator('[data-block-id="f_thema"]').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(order).toEqual(["f_text", "f_thema"]);
});
