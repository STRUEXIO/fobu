import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("E-Mail per Code bestätigen: ohne Code kein Absenden, mit Code bestätigt", async ({ page }, info) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Newsletter" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  draft.pages[0].blocks[1].verify = true;
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H });
  const address = `ada-${info.project.name}-${Date.now()}@example.org`;

  await page.goto(`/f/${created.slug}`);
  await page.getByLabel("Wie heißt du?").fill("Ada");
  const send = page.getByRole("button", { name: "Bestätigungscode senden" });
  await expect(send).toBeDisabled();
  await page.getByLabel("Deine E-Mail-Adresse").fill(address);
  await page.waitForTimeout(2600); // Spam-Schutz
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByText("Bitte bestätige deine E-Mail-Adresse mit dem Code")).toBeVisible();

  await send.click();
  await expect(page.getByText(`Wir haben dir einen 6-stelligen Code an ${address} geschickt.`)).toBeVisible();
  const mails = (await (await page.request.get("/__e2e/mails")).json()) as Array<{ to: string; subject: string }>;
  const code = /(\d{6})/.exec(mails.findLast((m) => m.to === address)!.subject)![1]!;
  const box = page.getByLabel("Code aus der E-Mail");
  await expect(box).toBeFocused();
  await box.fill(code === "000000" ? "111111" : "000000");
  await expect(page.getByText("Der Code stimmt nicht.")).toBeVisible();
  await box.fill(code);
  await expect(page.getByText("E-Mail-Adresse bestätigt")).toBeVisible();

  // Adresse geändert → wieder unbestätigt
  await page.getByLabel("Deine E-Mail-Adresse").fill(`x${address}`);
  await expect(send).toBeVisible();
  await page.getByLabel("Deine E-Mail-Adresse").fill(address);
  await expect(page.getByText("E-Mail-Adresse bestätigt")).toBeVisible();

  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Danke");
  const sub = (await (await page.request.get(`/api/v1/forms/${created.id}/submissions`)).json()).items[0];
  expect(sub.answers[draft.pages[0].blocks[1].id]).toBe(address);
});

test("Vorhandene Antwort aktualisieren: nach der Bestätigung bisherige Angaben übernehmen und ändern", async ({ page }, info) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Newsletter" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  const [name, mail] = draft.pages[0].blocks;
  mail.verify = true;
  draft.settings.uniqueFieldId = mail.id;
  draft.settings.updateExisting = true;
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  const { versionId } = await (await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H })).json();
  const address = `upd-${info.project.name}-${Date.now()}@example.org`;
  const codeFor = async () => {
    const mails = (await (await page.request.get("/__e2e/mails")).json()) as Array<{ to: string; subject: string }>;
    return /(\d{6})/.exec(mails.findLast((m) => m.to === address)!.subject)![1]!;
  };

  // Erste Antwort (über die API, mit Nachweis)
  await page.request.post(`/api/v1/public/versions/${versionId}/email-code`, { data: { fieldId: mail.id, email: address } });
  const { proof } = await (await page.request.post(`/api/v1/public/versions/${versionId}/email-code/verify`, { data: { fieldId: mail.id, email: address, code: await codeFor() } })).json();
  const first = await page.request.post(`/api/v1/public/versions/${versionId}/submissions`, { data: { answers: { [name.id]: "Ada", [mail.id]: address }, verifications: { [mail.id]: proof } } });
  expect(first.status()).toBe(201);

  await page.goto(`/f/${created.slug}`);
  await page.getByLabel("Deine E-Mail-Adresse").fill(address);
  await page.getByRole("button", { name: "Bestätigungscode senden" }).click();
  await expect(page.getByLabel("Code aus der E-Mail")).toBeFocused();
  await page.getByLabel("Code aus der E-Mail").fill(await codeFor());
  await expect(page.getByText("Wir haben deine bisherigen Angaben gefunden.")).toBeVisible();
  await page.getByRole("button", { name: "Bisherige Angaben übernehmen" }).click();
  await expect(page.getByLabel("Wie heißt du?")).toHaveValue("Ada");
  await page.getByLabel("Wie heißt du?").fill("Ada Lovelace");
  await page.waitForTimeout(2600); // Spam-Schutz
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByText("Deine bisherige Antwort wurde aktualisiert.")).toBeVisible();

  const items = (await (await page.request.get(`/api/v1/forms/${created.id}/submissions`)).json()).items;
  expect(items).toHaveLength(1);
  expect(items[0].answers[name.id]).toBe("Ada Lovelace");
});
