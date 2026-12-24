import { expect, test } from "@playwright/test";
import { login, openForm } from "./helpers";

test("Einladung: erste Frage in der Mail – Vorschau und Antwort per Link", async ({ page }) => {
  await login(page);
  await openForm(page, "Wie war dein Kurs?");
  await page.goto(`${page.url()}/einladungen`);
  await page.getByLabel(/Erste Frage in der Mail zeigen/).check();
  await expect(page.getByText(/lässt sich in der Mail anklicken/)).toBeVisible();

  // Vorschau zeigt die Skala 0–10 als Knöpfe, auch in Handybreite
  await page.getByRole("button", { name: "Vorschau" }).click();
  const dlg = page.getByRole("dialog", { name: "Vorschau der Einladung" });
  const mail = dlg.frameLocator("iframe");
  await expect(mail.getByText("Wie wahrscheinlich ist es, dass du den Kurs weiterempfiehlst?")).toBeVisible();
  await expect(mail.getByRole("link", { name: "10", exact: true })).toBeVisible();
  await expect(mail.getByText("Danach geht es im Formular weiter:")).toBeVisible();
  await dlg.getByRole("button", { name: "Handy" }).click();
  await expect(mail.getByRole("link", { name: "10", exact: true })).toBeVisible();
  await dlg.getByRole("button", { name: "Schließen" }).click();

  // Klick auf „9“ in der Mail: Formular beginnt bei der ersten offenen Frage, die 9 ist übernommen
  await page.goto("/f/feedback?nps=9&fbm=nps");
  await expect(page.getByText(/Antwort aus der E-Mail ist übernommen/)).toBeVisible();
  await expect(page.getByText("Wie wahrscheinlich ist es, dass du den Kurs weiterempfiehlst?")).toHaveCount(0);
});

test("Einladungen zu einem späteren Zeitpunkt planen und aufheben", async ({ page, browserName }) => {
  page.on("dialog", (d) => d.accept());
  await login(page);
  await openForm(page, "Wie war dein Kurs?");
  await page.goto(`${page.url()}/einladungen`);
  const mail = `plan-${browserName}-${Date.now() % 100000}@example.de`;
  await page.getByPlaceholder(/ada@example\.de/).fill(mail);
  await page.getByRole("button", { name: "Zur Liste hinzufügen" }).click();
  await page.getByRole("button", { name: "Später senden" }).click();
  await page.getByRole("button", { name: /Zeitpunkt wählen – festlegen/ }).click();
  const d = new Date(Date.now() + 30 * 864e5);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  await page.getByLabel(/Neue einladen am/).fill(`${day}T08:00`);
  await page.getByRole("button", { name: "Planen" }).click();
  await expect(page.getByText(new RegExp(`Einladung\\(en\\) geplant für ${String(d.getDate()).padStart(2, "0")}\\.${String(d.getMonth() + 1).padStart(2, "0")}\\.\\d\\d, 08:00`)).first()).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(mail.replace(/\./g, "\\.")) }).getByText(/geplant/)).toBeVisible();
  await page.getByRole("button", { name: "Aufheben" }).click();
  await expect(page.getByText(/geplante Einladung\(en\) aufgehoben/)).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(mail.replace(/\./g, "\\.")) }).getByText("neu")).toBeVisible();
});

test("„Sofort werten“: Klick aus der Mail speichert und lässt sich ändern", async ({ page, browserName }) => {
  await login(page);
  const api = (path: string, init: { method?: string; data?: unknown } = {}) =>
    page.request.fetch(`/api/v1${path}`, { method: init.method ?? "GET", headers: { "x-fobu-request": "1", "content-type": "application/json" }, ...(init.data !== undefined ? { data: init.data } : {}) });
  const def = {
    schemaVersion: 1,
    title: `Mitgliederversammlung ${browserName}`,
    pages: [{ id: "p1", blocks: [{ id: "f_da", type: "single_choice", key: "dabei", label: "Kommst du zur Versammlung?", required: true, choices: [{ id: "c_ja", label: "Ja" }, { id: "c_nein", label: "Nein" }] }] }],
    endings: [{ id: "e1", title: "Danke für deine Rückmeldung!" }],
  };
  const form = await (await api("/forms", { method: "POST", data: { title: def.title, definition: def } })).json();
  expect((await api(`/forms/${form.id}/publish`, { method: "POST", data: {} })).status()).toBe(201);
  await api(`/forms/${form.id}/automations`, { method: "PUT", data: { invitations: { questionInMail: true, answerOnClick: "direct" } } });
  const mail = `klick-${browserName}-${Date.now() % 100000}@example.de`;
  await api(`/forms/${form.id}/invitees`, { method: "POST", data: { text: mail } });
  const link = ((await (await api(`/forms/${form.id}/invitees`)).json()) as Array<{ email: string; link: string }>).find((i) => i.email === mail)!.link;
  const path = new URL(link).pathname + new URL(link).search;

  await page.goto(`${path}&dabei=c_nein&fbm=dabei&fbd=1`);
  await expect(page.getByRole("status")).toContainText("Danke für deine Rückmeldung!");
  await expect(page.getByRole("radio", { name: "Nein" })).toBeChecked();
  await page.getByText("Ja", { exact: true }).click();
  await expect(page.getByRole("radio", { name: "Ja" })).toBeChecked();
  await expect(page.getByRole("status")).toContainText("Du kannst deine Antwort hier jederzeit ändern.");
  await expect.poll(async () => ((await (await api(`/forms/${form.id}/submissions`)).json()) as { items?: Array<{ answers: Record<string, unknown> }> }).items?.[0]?.answers.f_da).toBe("c_ja");
  const subs = (await (await api(`/forms/${form.id}/submissions`)).json()) as { items?: Array<{ answers: Record<string, unknown> }> } | Array<{ answers: Record<string, unknown> }>;
  const list = Array.isArray(subs) ? subs : (subs.items ?? []);
  expect(list).toHaveLength(1);
  expect(list[0]!.answers.f_da).toBe("c_ja");
});

test("„Sofort werten“ mit Terminumfrage: Seite sieht aus wie das Formular, weitere Termine ergänzen", async ({ page, browserName }) => {
  await login(page);
  const api = (path: string, init: { method?: string; data?: unknown } = {}) =>
    page.request.fetch(`/api/v1${path}`, { method: init.method ?? "GET", headers: { "x-fobu-request": "1", "content-type": "application/json" }, ...(init.data !== undefined ? { data: init.data } : {}) });
  const def = {
    schemaVersion: 1,
    title: `Termin ${browserName}`,
    pages: [{ id: "p1", blocks: [{ id: "f_p", type: "poll", key: "wann", label: "Wann?", options: [{ id: "o1", date: "2030-10-21", start: "18:00", end: "20:00" }, { id: "o2", date: "2030-10-22", start: "18:00", end: "20:00" }, { id: "o3", date: "2030-10-23", start: "18:00", end: "20:00" }] }] }],
    endings: [{ id: "e1", title: "Danke!" }],
  };
  const form = await (await api("/forms", { method: "POST", data: { title: def.title, definition: def } })).json();
  await api(`/forms/${form.id}/publish`, { method: "POST", data: {} });
  await api(`/forms/${form.id}/automations`, { method: "PUT", data: { invitations: { questionInMail: true, answerOnClick: "direct" } } });
  const mail = `termin-${browserName}-${Date.now() % 100000}@example.de`;
  await api(`/forms/${form.id}/invitees`, { method: "POST", data: { text: mail } });
  const link = new URL(((await (await api(`/forms/${form.id}/invitees`)).json()) as Array<{ email: string; link: string }>).find((i) => i.email === mail)!.link);
  const answers = async () => ((await (await api(`/forms/${form.id}/submissions`)).json()) as { items?: Array<{ answers: Record<string, unknown> }> }).items?.[0]?.answers.f_p;

  await page.goto(`${link.pathname}${link.search}&wann=o3%3Ayes&fbm=wann&fbd=1`);
  await expect(page.getByRole("status")).toContainText("Danke!");
  const rows = page.getByRole("radiogroup");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2).getByRole("radio", { name: "Passt", exact: true })).toBeChecked();
  await rows.nth(0).getByText("Passt", { exact: true }).click();
  await expect.poll(answers).toEqual({ o1: "yes", o3: "yes" });
  // Zweiter Klick in der Mail (anderer Termin) ergänzt, statt zu ersetzen
  await page.goto(`${link.pathname}${link.search}&wann=o2%3Ano&fbm=wann&fbd=1`);
  await expect.poll(answers).toEqual({ o1: "yes", o2: "no", o3: "yes" });
  await expect(page.getByRole("radiogroup").nth(0).getByRole("radio", { name: "Passt", exact: true })).toBeChecked();
});
