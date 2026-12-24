import { expect, test } from "@playwright/test";
import { TEMPLATES } from "@fobu/examples";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };

test("SEPA-Mandat: IBAN-Prüfung beim Tippen, Mandatstext, Zustimmung", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Beitritt" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  draft.pages[0].blocks.push({ id: "f_sepa", key: "lastschrift", type: "sepa", label: "Lastschrift", required: true, creditorName: "linde e.V.", creditorId: "DE98ZZZ09999999999", note: "Einzug jährlich zum **15.03.**" });
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H });

  await page.goto(`/f/${created.slug}`);
  await page.getByLabel("Wie heißt du?").fill("Ada");
  await page.getByLabel("Deine E-Mail-Adresse").fill("ada@example.org");
  const sepa = page.getByRole("group", { name: /Lastschrift/ });
  await expect(sepa.getByText("Ich ermächtige linde e.V., Zahlungen von meinem Konto")).toBeVisible();
  await expect(sepa.locator("strong", { hasText: "15.03." })).toBeVisible();
  await sepa.getByLabel("Kontoinhaber/in").fill("Ada Lovelace");
  await sepa.getByLabel("IBAN").fill("DE89370400440532013001");
  await expect(sepa.getByText("Die IBAN stimmt nicht – bitte prüfen.")).toBeVisible();
  await sepa.getByLabel("IBAN").fill("de89370400440532013000");
  await expect(sepa.getByText("IBAN geprüft")).toBeVisible();
  await sepa.getByLabel("IBAN").blur();
  await expect(sepa.getByLabel("IBAN")).toHaveValue("DE89 3704 0044 0532 0130 00");
  await page.waitForTimeout(2600); // Spam-Schutz
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(sepa.getByText("Bitte erteile das Lastschriftmandat.")).toBeVisible();
  await sepa.getByText("Ich erteile das SEPA-Lastschriftmandat.").click();
  await page.getByRole("button", { name: "Absenden" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Danke");

  const sub = (await (await page.request.get(`/api/v1/forms/${created.id}/submissions`)).json()).items[0];
  expect(sub.answers.f_sepa).toMatchObject({ holder: "Ada Lovelace", iban: "DE89370400440532013000", accepted: true });
  expect(sub.answers.f_sepa.reference).toMatch(/^FOBU-/);
});

test("Vorlage Mitgliedsantrag nutzt Adresse und SEPA-Mandat", async () => {
  const tpl = TEMPLATES.find((t) => t.slug === "mitgliedsantrag")!;
  const types = JSON.stringify(tpl.input);
  expect(types).toContain('"type":"address"');
  expect(types).toContain('"type":"sepa"');
});
