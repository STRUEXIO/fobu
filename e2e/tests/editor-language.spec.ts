import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("the editor preference survives reloads and leaves the form unchanged", async ({ page }) => {
  await login(page);
  const title = "Fragen für Gäste";
  const created = await page.request.post("/api/v1/forms", {
    data: { title }, headers: { "x-fobu-request": "1" },
  });
  expect(created.ok()).toBeTruthy();
  const { id } = await created.json();
  const draft = async () => (await (await page.request.get("/api/v1/forms/" + id)).json()).draft;
  const before = await draft();
  await page.goto("/app/forms/" + id);
  await page.getByLabel("Editorsprache", { exact: true }).selectOption("en");
  await expect(page.getByRole("navigation", { name: "Editor sections" })).toBeVisible();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Editor language", { exact: true })).toHaveValue("en");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.getByRole("link", { name: "Back to forms" }).click();
  await expect(page.getByRole("heading", { name: "Forms" })).toBeVisible();
  await page.getByLabel("Editor language", { exact: true }).selectOption("de");
  await expect(page.getByRole("heading", { name: "Formulare" })).toBeVisible();
  expect(await draft()).toEqual(before);
});

test("English browser locale selects English before sign-in", async ({ browser, baseURL }) => {
  const page = await browser.newPage({ locale: "en-GB", baseURL });
  try {
    await page.goto("/app/");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    await page.getByLabel("Editor language", { exact: true }).selectOption("de");
    await page.reload();
    await expect(page.getByRole("button", { name: "Anmelden" })).toBeVisible();
  } finally {
    await page.close();
  }
});
