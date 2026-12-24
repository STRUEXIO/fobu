import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("Verbindung zu Brevo anlegen: Zuordnung, verschlüsselter Schlüssel", async ({ page }) => {
  await login(page);
  // Eigenes Formular: der Test läuft je Browser gegen denselben Server.
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Leads ${Date.now()}` }, headers: { "x-fobu-request": "1" } })).json();
  await page.goto(`/app/forms/${created.id}`);
  await page.getByRole("button", { name: "Verbinden", exact: true }).click();
  await page.getByRole("button", { name: "Brevo" }).click();
  await page.getByLabel("API-Schlüssel").fill("xkeysib-test-9876");
  // Startzuordnung: E-Mail-Feld → email
  await expect(page.getByLabel("Ziel 1")).toHaveValue("email");
  await page.getByRole("button", { name: "Verbindung anlegen" }).click();
  await expect(page.getByLabel("API-Schlüssel")).toHaveAttribute("placeholder", "••••9876");
  await expect(page.getByLabel("Name der Verbindung")).toHaveValue("Brevo");
});

test("Google Sheets: „Mit Google anmelden“ führt zur Google-Anmeldung, Rückkehr öffnet „Verbinden“", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: `Sheets ${Date.now()}` }, headers: { "x-fobu-request": "1" } })).json();
  await page.goto(`/app/forms/${created.id}`);
  await page.getByRole("button", { name: "Verbinden", exact: true }).click();
  await page.getByRole("button", { name: "Google Sheets" }).click();
  await expect(page.getByRole("button", { name: "Mit Google anmelden" })).toBeVisible();
  // Weiterleitung zu Google abfangen (kein echter Dienst im Test)
  let target = "";
  await page.route("https://accounts.google.com/**", (route) => {
    target = route.request().url();
    return route.fulfill({ status: 200, contentType: "text/html", body: "<title>Google</title><p>Anmeldung</p>" });
  });
  await page.getByRole("button", { name: "Mit Google anmelden" }).click();
  await expect.poll(() => target).toContain("https://accounts.google.com/o/oauth2/v2/auth");
  const u = new URL(target);
  expect(u.searchParams.get("client_id")).toBe("e2e-google-client");
  expect(u.searchParams.get("scope")).toContain("spreadsheets");

  await page.goto(`/app/forms/${created.id}?verbinden=1&google=abgelehnt`);
  await expect(page.getByText("Google-Anmeldung abgebrochen.")).toBeVisible();
});
