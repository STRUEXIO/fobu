import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { login } from "./helpers";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/** Die Sicherheitsrichtlinie (CSP) des Editors aus der nginx-Vorlage – genau wie in Produktion. */
function editorCsp() {
  const conf = readFileSync(here("../../docker/nginx.conf.template"), "utf8");
  const block = conf.slice(conf.indexOf("location /app/ {"));
  return /Content-Security-Policy "([^"]+)"/.exec(block)![1]!;
}

test("Vorschaubilder für Bilder, Videos und PDFs – auch unter der Produktions-CSP; fehlende werden nachgereicht", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit in CI kann kein WebM dekodieren");
  const csp = editorCsp();
  // CSP wie hinter nginx: auf jede Editor-Seite setzen
  await page.route(/\/app\//, async (route) => {
    if (route.request().resourceType() !== "document") return route.continue();
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), "content-security-policy": csp } });
  });
  const violations: string[] = [];
  page.on("console", (m) => /Content Security Policy/.test(m.text()) && violations.push(m.text()));

  await login(page);
  // Ältere Datei ohne Vorschau (direkt über die API hochgeladen)
  const n = `${browserName}${Date.now() % 100000}`;
  const old = await (
    await page.request.post("/api/v1/assets", { multipart: { file: { name: `alt-${n}.pdf`, mimeType: "application/pdf", buffer: readFileSync(here("../fixtures/plan.pdf")) } }, headers: { "x-fobu-request": "1" } })
  ).json();
  expect(old.thumbUrl).toBeNull();

  await page.goto("/app/");
  await page.getByRole("link", { name: "Dateien" }).click();
  await page.locator("input[type=file]").setInputFiles([
    { name: `bild-${n}.png`, mimeType: "image/png", buffer: PNG },
    { name: `film-${n}.webm`, mimeType: "video/webm", buffer: readFileSync(here("../fixtures/clip.webm")) },
    { name: `plan-${n}.pdf`, mimeType: "application/pdf", buffer: readFileSync(here("../fixtures/plan.pdf")) },
  ]);
  await expect(page.getByRole("status")).toContainText("3 Dateien hochgeladen");

  const thumbs = async () => {
    const items = (await (await page.request.get("/api/v1/assets")).json()).items as Array<{ fileName: string; thumbUrl: string | null }>;
    return Object.fromEntries(items.filter((a) => a.fileName.includes(n)).map((a) => [a.fileName.split("-")[0], !!a.thumbUrl]));
  };
  // Neue Dateien mit Vorschau, die ältere wird beim Anzeigen nachgereicht
  await expect.poll(thumbs, { timeout: 20_000 }).toEqual({ alt: true, bild: true, film: true, plan: true });
  // Im Raster als Bild zu sehen
  await page.reload();
  await expect(page.getByRole("button", { name: new RegExp(`film-${n}`) }).locator("img")).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(`plan-${n}`) }).locator("img")).toBeVisible();
  expect(violations).toEqual([]);
});
