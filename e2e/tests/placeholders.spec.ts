import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("Platzhalter: Antwort als Baustein einsetzen, Ersatztext, lesbare Vorschau im Titel", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Platzhalter" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  const nameKey = draft.pages[0].blocks[0].key as string;
  const nameLabel = draft.pages[0].blocks[0].label as string;
  draft.pages[0].blocks.push({ id: "p_text", type: "paragraph", text: "Hallo" });
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  await page.goto(`/app/forms/${created.id}`);

  const text = page.getByRole("textbox", { name: "Text", exact: true });
  await text.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" ", { delay: 25 });
  await page.waitForTimeout(60);
  await page.getByRole("toolbar", { name: "Text: Formatierung" }).getByRole("button", { name: "Antwort einsetzen" }).click();
  const menu = page.getByRole("dialog", { name: "Antwort einsetzen" });
  await menu.getByRole("option", { name: new RegExp(nameLabel) }).click();
  const chip = text.getByRole("button", { name: `Platzhalter: ${nameLabel}` });
  await expect(chip).toBeVisible();
  await expect(text).not.toContainText("{{");

  // Ersatztext, falls die Angabe fehlt
  await chip.click();
  await page.getByLabel("Falls keine Angabe vorhanden ist").fill("du");
  await page.getByRole("button", { name: "Übernehmen" }).click();
  await expect(text.getByRole("button", { name: `Platzhalter: ${nameLabel}, sonst „du“` })).toBeVisible();

  const md = () => page.request.get(`/api/v1/forms/${created.id}`).then(async (r) => (await r.json()).draft.pages[0].blocks.find((b: { id: string }) => b.id === "p_text").text);
  await expect.poll(md, { timeout: 10_000 }).toBe(`Hallo {{field:${nameKey}|du}}`);

  // Fragetitel: Einsetzen an der Cursorposition, Vorschau in Klartext
  const question = page.getByRole("textbox", { name: "Frage" }).nth(1);
  await question.click();
  await question.fill("Wie erreichen wir dich, ?");
  await question.press("End");
  await question.press("ArrowLeft");
  await page.getByRole("button", { name: "Antwort einsetzen" }).first().click();
  await page.getByRole("dialog", { name: "Antwort einsetzen" }).getByRole("option", { name: new RegExp(nameLabel) }).click();
  await expect(question).toHaveValue(`Wie erreichen wir dich, {{field:${nameKey}}}?`);
  await expect(page.getByText(`Wird angezeigt als: Wie erreichen wir dich, «${nameLabel}»?`)).toBeVisible();
});
