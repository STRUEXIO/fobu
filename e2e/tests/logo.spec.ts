import { deflateSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { login } from "./helpers";

/** Großes PNG mit Transparenz (Rauschen – lässt sich kaum komprimieren, also mehrere MB). */
function bigPng(w: number, h: number) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((w * 4 + 1) * h);
  let seed = 7;
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    for (let x = 0; x < w; x++) {
      const i = row + 1 + x * 4;
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      raw[i] = (x / w) * 255;
      raw[i + 1] = seed & 0xff;
      raw[i + 2] = (y / h) * 255;
      raw[i + 3] = x < w / 10 ? 0 : 255; // linker Rand durchsichtig
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test("Großes Logo wird verkleinert ausgeliefert; Ausrichtung und Größe einstellbar", async ({ page, browserName }) => {
  const n = `${browserName}${Date.now() % 100000}`;
  await login(page);
  await page.getByRole("link", { name: "Dateien" }).click();
  await expect(page.locator("input[type=file]")).toBeAttached();
  const png = bigPng(3200, 1000);
  expect(png.length).toBeGreaterThan(1_000_000);
  await page.locator("input[type=file]").setInputFiles([{ name: `gross-${n}.png`, mimeType: "image/png", buffer: png }]);
  await expect(page.getByRole("status")).toContainText("hochgeladen", { timeout: 30_000 });
  const list = await (await page.request.get(`/api/v1/assets?q=gross-${n}`, { headers: { "x-fobu-request": "1" } })).json();
  const asset = list.items[0];
  // Chromium erzeugt WebP; Safari kann kein WebP erzeugen (PNG bei Transparenz) – bei Rauschen lohnt sich das nicht immer.
  const optimized = browserName === "chromium" || asset.webSize !== null;
  expect(asset.webChecked).toBe(true);
  if (optimized) expect(asset.webSize).toBeLessThan(png.length * 0.8);
  // Formular bekommt die Web-Fassung (≤ 2400 px), das Original bleibt abrufbar
  const web = await page.request.get(asset.url);
  expect(web.headers()["content-type"]).toMatch(/^image\/(webp|png)$/);
  expect((await page.request.get(`${asset.url}?original=1`)).headers()["content-length"]).toBe(String(png.length));

  await page.getByRole("link", { name: "Zur Formularübersicht" }).click();
  await page.getByRole("button", { name: "Neues Formular", exact: true }).click();
  await page.getByRole("button", { name: /Leer starten/ }).click();
  await page.waitForURL(/\/app\/forms\/[a-z0-9]+$/);
  await page.getByRole("button", { name: "Design", exact: true }).click();
  // Ohne Logo keine Logo-Einstellungen
  await expect(page.getByRole("radiogroup", { name: "Logo ausrichten" })).toHaveCount(0);
  await page.getByRole("button", { name: "Aus Bibliothek" }).first().click();
  const dlg = page.getByRole("dialog", { name: "Logo" });
  await dlg.getByRole("button", { name: `gross-${n}` }).click();
  if (optimized) await expect(dlg.getByText(/verkleinerte Fassung/)).toBeVisible();
  await dlg.getByRole("button", { name: "Diese Datei verwenden" }).click();
  await page.getByRole("radiogroup", { name: "Logo ausrichten" }).getByRole("radio", { name: "Mittig" }).click();
  await page.getByRole("radiogroup", { name: "Logo-Größe" }).getByRole("radio", { name: "Groß", exact: true }).click();
  await expect(page.getByText("Alle Änderungen gespeichert")).toBeVisible();

  await page.getByRole("button", { name: "Vorschau" }).click();
  const logo = page.frameLocator("iframe[title='Vorschau des Formulars']").locator(".fb-logo");
  await expect(logo).toBeVisible();
  const m = await logo.evaluate((el: HTMLImageElement) => {
    const r = el.getBoundingClientRect();
    const p = el.parentElement!.getBoundingClientRect();
    return { left: r.left - p.left, right: p.right - r.right, height: r.height, natural: el.naturalWidth };
  });
  expect(Math.abs(m.left - m.right)).toBeLessThan(2);
  expect(m.left).toBeGreaterThan(10);
  expect(m.height).toBeGreaterThan(44);
  expect(m.height).toBeLessThanOrEqual(64);
  if (optimized) expect(m.natural).toBeLessThanOrEqual(2400);
});
