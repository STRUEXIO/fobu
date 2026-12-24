import { expect, test } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
// Kein abspielbares Video – reicht für Typprüfung, Range und die Darstellung.
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(52)]);

test("Text-Editor: formatieren, Link und Liste – gespeichert als Formular-Markdown", async ({ page }) => {
  await login(page);
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Texte" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  draft.pages[0].blocks.unshift({ id: "p_text", type: "paragraph", text: "Hallo" });
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  await page.goto(`/app/forms/${created.id}`);

  const text = page.getByRole("textbox", { name: "Text", exact: true });
  const bar = page.getByRole("toolbar", { name: "Text: Formatierung" });
  // Menschliches Tempo: ProseMirror übernimmt Cursorbewegungen per selectionchange (asynchron).
  const key = async (k: string) => {
    await page.keyboard.press(k);
    await page.waitForTimeout(60);
  };
  await text.click();
  await key(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
  await page.keyboard.type(" Welt", { delay: 25 });
  await key(process.platform === "darwin" ? "Meta+Shift+ArrowLeft" : "Shift+Home");
  // Fett über die Werkzeugleiste
  await bar.getByRole("button", { name: "Fett" }).click();
  await page.waitForTimeout(60);
  await key(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
  await key("Enter");
  // Fett läuft wie in Textprogrammen weiter – ausschalten
  await key("ControlOrMeta+b");
  await page.keyboard.type("Infos", { delay: 25 });
  await key(process.platform === "darwin" ? "Meta+Shift+ArrowLeft" : "Shift+Home");
  await key("ControlOrMeta+k");
  await page.getByLabel("Linkadresse").fill("group.example.org");
  await page.getByRole("button", { name: "Link setzen" }).click();
  await expect(text).toBeFocused();
  await key(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
  await key("Enter");
  await bar.getByRole("button", { name: "Aufzählung" }).click();
  await page.waitForTimeout(60);
  await page.keyboard.type("Laptop", { delay: 25 });
  // Getrennter Rückgängig-Schritt: Tippen in kurzer Folge wird zusammengefasst.
  await page.waitForTimeout(1200);
  await key("Enter");
  await page.keyboard.type("Ladekabel", { delay: 25 });

  const md = () => page.request.get(`/api/v1/forms/${created.id}`).then(async (r) => (await r.json()).draft.pages[0].blocks.find((b: { id: string }) => b.id === "p_text").text);
  await expect.poll(md, { timeout: 10_000 }).toBe("**Hallo Welt**\n\n[Infos](https://group.example.org)\n\n- Laptop\n- Ladekabel");

  // Rückgängig über den Editor-Verlauf
  await page.keyboard.press("ControlOrMeta+z");
  await expect(text).not.toContainText("Ladekabel");
  await expect(text).toContainText("Laptop");

  // Vorschau zeigt Formatierung
  await page.getByRole("button", { name: "Vorschau" }).click();
  const frame = page.frameLocator("iframe[title='Vorschau des Formulars']");
  await expect(frame.locator(".fb-paragraph strong")).toHaveText("Hallo Welt");
  await expect(frame.getByRole("link", { name: "Infos" })).toHaveAttribute("href", "https://group.example.org");
});

test("Bild, Video und PDF: Darstellung, große Ansicht, Videos aus der Bibliothek", async ({ page, browserName }) => {
  const n = `${browserName}${Date.now() % 100000}`;
  await login(page);
  const up = async (name: string, mimeType: string, buffer: Buffer) => (await page.request.post("/api/v1/assets", { multipart: { file: { name, mimeType, buffer } }, headers: H })).json();
  const img = await up(`bild-${n}.png`, "image/png", PNG);
  const pdf = await up(`plan-${n}.pdf`, "application/pdf", PDF);
  const vid = await up(`film-${n}.mp4`, "video/mp4", MP4);
  expect(vid.kind).toBe("video");

  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Medien" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  draft.pages[0].blocks.unshift(
    { id: "b_img", type: "image", url: img.url, alt: "Gruppenfoto", layout: "card", caption: "Sommercamp **2026**", click: "zoom" },
    { id: "b_full", type: "image", url: img.url, alt: "Banner", layout: "full" },
    { id: "b_vid", type: "video", url: vid.url, title: "Rundgang", display: "modal", muted: true },
    { id: "b_doc", type: "document", url: pdf.url, title: "Lageplan", fileName: `plan-${n}.pdf`, display: "modal" },
  );
  const saved = await (await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H })).json();
  expect(saved.lint.filter((i: { severity: string }) => i.severity === "error")).toEqual([]);
  expect((await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H })).ok()).toBe(true);

  // Editor: Vorschau im Block und Einstellungen
  await page.goto(`/app/forms/${created.id}`);
  await expect(page.getByText("als Karte · groß anzeigen – Einstellungen im Seitenpanel")).toBeVisible();
  await page.locator('[data-block-id="b_vid"]').click({ position: { x: 5, y: 5 } });
  await expect(page.getByRole("radio", { name: /Groß im Fenster/ })).toBeChecked();
  await page.getByRole("radio", { name: /Im Formular/ }).check();
  await expect(page.getByLabel("Automatisch starten")).toBeVisible();

  // Formular
  await page.goto(`/f/${created.slug}`);
  const card = page.locator("figure.fb-figure--card");
  await expect(card.locator("figcaption strong")).toHaveText("2026");
  await card.getByRole("button", { name: "Groß anzeigen: Gruppenfoto" }).click();
  let dlg = page.getByRole("dialog", { name: "Gruppenfoto" });
  await expect(dlg.getByRole("img", { name: "Gruppenfoto" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);

  // Randlos: breiter als der Text
  const full = (await page.locator("figure.fb-figure--full").boundingBox())!;
  const text = (await page.locator("figure.fb-figure--card").boundingBox())!;
  expect(full.width).toBeGreaterThan(text.width + 20);

  await page.getByRole("button", { name: /Video abspielen: Rundgang/ }).click();
  dlg = page.getByRole("dialog", { name: "Rundgang" });
  const video = dlg.locator("video");
  await expect(video).toHaveAttribute("src", vid.url);
  expect(await video.evaluate((v: HTMLVideoElement) => v.muted && v.controls)).toBe(true);
  await dlg.getByRole("button", { name: "Schließen" }).click();
  await expect(dlg).toHaveCount(0);

  await page.getByRole("button", { name: /Lageplan/ }).click();
  dlg = page.getByRole("dialog", { name: "Lageplan" });
  await expect(dlg.locator("iframe")).toHaveAttribute("src", `${pdf.url}#view=FitH`);
  await expect(dlg.getByRole("link", { name: "Öffnen" })).toHaveAttribute("href", pdf.url);

  // Range-Anfragen fürs Video
  const part = await page.request.get(vid.url, { headers: { range: "bytes=0-7" } });
  expect(part.status()).toBe(206);
});
