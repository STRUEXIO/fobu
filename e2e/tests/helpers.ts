import { expect, type Page } from "@playwright/test";

export async function login(page: Page) {
  await page.goto("/app/");
  await page.getByLabel("E-Mail").fill("admin@e2e.test");
  await page.getByLabel("Passwort").fill("e2e-passwort-123");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Formulare" })).toBeVisible();
}

export async function openForm(page: Page, title: string) {
  await page.getByRole("link", { name: title, exact: true }).first().click();
  await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
}
