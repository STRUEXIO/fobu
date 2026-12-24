import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF = new TextEncoder().encode("%PDF-1.4\n%test\n");
const upload = (req: typeof t.req, name: string, bytes: Uint8Array, extra: Record<string, string> = {}) => {
  const fd = new FormData();
  fd.set("file", new File([bytes], name));
  for (const [k, v] of Object.entries(extra)) fd.set(k, v);
  return req("/v1/assets", { method: "POST", body: fd, headers: { "x-fobu-request": "1" } });
};

async function person(email: string) {
  const inv = await body(await t.req("/v1/members/invite", { method: "POST", json: { email } }));
  const res = await t.app.request(`/api/v1/auth/invitation/${inv.inviteUrl.split("#")[1]}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "X", password: "test-000000000" }) });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  const me = await body(await t.app.request("/api/v1/me", { headers: { cookie } }));
  const req = (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    headers.set("cookie", cookie);
    if (init.json !== undefined) headers.set("content-type", "application/json");
    return t.app.request(`/api${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  };
  return { id: me.id as string, req };
}

describe("Dateibibliothek", () => {
  it("lädt hoch, prüft Typen, liefert öffentlich aus und schützt verwendete Dateien", async () => {
    await t.login();
    const logo = await body(await upload(t.req, "Logo linde.png", PNG, { categories: JSON.stringify(["Logo", "logo", " Branding "]), width: "400", height: "120" }));
    expect(logo).toMatchObject({ name: "Logo linde", kind: "image", width: 400, categories: ["Logo", "Branding"] });
    expect(logo.url).toMatch(/^\/api\/v1\/public\/assets\/[A-Za-z0-9_-]+\/Logo%20linde\.png$/);
    // Falsche Inhalte / Typen
    expect((await upload(t.req, "virus.exe", PNG)).status).toBe(415);
    expect((await upload(t.req, "falsch.png", PDF)).status).toBe(415);
    expect((await upload(t.req, "boese.svg", new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).status).toBe(415);

    // Öffentlich abrufbar mit passendem Typ, PDF inline, SVG mit strikter CSP
    const pub = await t.app.request(logo.url);
    expect(pub.status).toBe(200);
    expect(pub.headers.get("content-type")).toBe("image/png");
    expect(pub.headers.get("x-frame-options")).toBeNull();
    const pdf = await body(await upload(t.req, "AGB.pdf", PDF));
    expect((await t.app.request(pdf.url)).headers.get("content-disposition")).toMatch(/^inline/);
    const svg = await body(await upload(t.req, "icon.svg", new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>')));
    expect((await t.app.request(svg.url)).headers.get("content-security-policy")).toContain("sandbox");

    // Filter
    expect((await body(await t.req("/v1/assets?kind=pdf"))).items.map((a: { name: string }) => a.name)).toEqual(["AGB"]);
    const all = await body(await t.req("/v1/assets?category=Branding"));
    expect(all.items).toHaveLength(1);
    expect(all.categories).toEqual([{ name: "Branding", count: 1 }, { name: "Logo", count: 1 }]);

    // Im Formular verwenden → Bibliotheks-Adresse ist gültig; Löschen nur mit Bestätigung
    const forms = (await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>;
    const ws = forms.find((f) => f.slug === "workshop")!.id;
    const def = (await body(await t.req(`/v1/forms/${ws}`))).draft;
    def.theme.logoUrl = logo.url;
    def.pages[0].blocks.push({ id: "doc1", type: "document", url: pdf.url, title: "Teilnahmebedingungen", display: "embed" });
    expect(() => FormDefinition.parse(def)).not.toThrow();
    expect((await t.req(`/v1/forms/${ws}`, { method: "PUT", json: { draft: def } })).ok).toBe(true);
    expect((await body(await t.req(`/v1/assets/${logo.id}/usage`))).map((u: { id: string }) => u.id)).toEqual([ws]);
    const del = await t.req(`/v1/assets/${logo.id}`, { method: "DELETE", json: {} });
    expect(del.status).toBe(409);
    expect((await t.req(`/v1/assets/${logo.id}?force=1`, { method: "DELETE", json: {} })).ok).toBe(true);
    expect((await t.app.request(logo.url)).status).toBe(404);
  });

  it("Videos: eigene Größengrenze, Typprüfung, Auslieferung mit Range (Safari)", async () => {
    await t.login();
    const mp4 = new Uint8Array(64);
    mp4.set(new TextEncoder().encode("ftypisom"), 4);
    for (let i = 12; i < 64; i++) mp4[i] = i;
    const v = await body(await upload(t.req, "Rundgang.mp4", mp4));
    expect(v).toMatchObject({ kind: "video", mime: "video/mp4" });
    expect((await upload(t.req, "fake.mp4", PNG)).status).toBe(415);
    expect((await body(await t.req("/v1/assets?kind=video"))).items).toHaveLength(1);

    const get = (range?: string) => t.app.request(v.url, { headers: range ? { range } : {} });
    const full = await get();
    expect(full.status).toBe(200);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("content-disposition")).toMatch(/^inline/);
    const part = await get("bytes=12-15");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 12-15/64");
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([12, 13, 14, 15]);
    const tail = await get("bytes=-2");
    expect(tail.headers.get("content-range")).toBe("bytes 62-63/64");
    expect((await get("bytes=60-")).headers.get("content-length")).toBe("4");
    expect((await get("bytes=99-")).status).toBe(416);
  });

  it("Vorschaubild nachreichen: Format bleibt erhalten (JPEG aus Safari), nur gültige Bilder", async () => {
    await t.login();
    const pdf = await body(await upload(t.req, "Plan.pdf", PDF));
    expect(pdf.thumbUrl).toBeNull();
    const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
    const put = (bytes: Uint8Array) => {
      const fd = new FormData();
      fd.set("thumb", new File([bytes], "thumb.jpg"));
      return t.req(`/v1/assets/${pdf.id}/thumb`, { method: "PUT", body: fd, headers: { "x-fobu-request": "1" } });
    };
    expect((await put(PDF)).status).toBe(415);
    const withThumb = await body(await put(JPG));
    expect(withThumb.thumbUrl).toMatch(/\/thumb$/);
    const res = await t.app.request(withThumb.thumbUrl);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
  });

  it("Große Bilder: Formulare bekommen die Web-Fassung, ?original=1 das Original; Nachreichen für ältere Dateien", async () => {
    await t.login();
    const big = new Uint8Array(400 * 1024);
    big.set(PNG);
    const webp = new Uint8Array(2000);
    webp.set(new TextEncoder().encode("RIFF\0\0\0\0WEBP"));
    const mk = (extra: Record<string, Blob | string>) => {
      const fd = new FormData();
      fd.set("file", new File([big], "Logo gross.png"));
      for (const [k, v] of Object.entries(extra)) fd.set(k, v);
      return Promise.resolve(t.req("/v1/assets", { method: "POST", body: fd, headers: { "x-fobu-request": "1" } })).then(body);
    };
    const a = await mk({ web: new File([webp], "web.webp") });
    expect(a).toMatchObject({ size: 400 * 1024, webSize: 2000, webChecked: true });
    const pub = await t.app.request(a.url);
    expect(pub.headers.get("content-type")).toBe("image/webp");
    expect(pub.headers.get("content-disposition")).toContain("Logo%20gross.webp");
    expect((await pub.arrayBuffer()).byteLength).toBe(2000);
    const orig = await t.app.request(`${a.url}?original=1`);
    expect(orig.headers.get("content-type")).toBe("image/png");
    expect((await orig.arrayBuffer()).byteLength).toBe(400 * 1024);

    // Kein Gewinn / falscher Inhalt → Original bleibt
    const b = await mk({ web: new File([big], "web.png"), webChecked: "1" });
    expect(b).toMatchObject({ webSize: null, webChecked: true });
    expect((await t.app.request(b.url)).headers.get("content-type")).toBe("image/png");

    // Ältere Datei ohne Web-Fassung: Browser reicht sie nach
    const c = await mk({});
    expect(c.webChecked).toBe(false);
    const fd = new FormData();
    fd.set("web", new File([webp], "web.webp"));
    const upd = await body(await t.req(`/v1/assets/${c.id}/thumb`, { method: "PUT", body: fd, headers: { "x-fobu-request": "1" } }));
    expect(upd).toMatchObject({ webSize: 2000, webChecked: true });
    expect((await t.app.request(c.url)).headers.get("content-type")).toBe("image/webp");

    // Löschen entfernt auch die Web-Fassung
    const before = t.storage.files.size;
    expect((await t.req(`/v1/assets/${a.id}`, { method: "DELETE", headers: { "x-fobu-request": "1" } })).status).toBe(200);
    expect(t.storage.files.size).toBe(before - 2);
  });

  it("Rechte: oberste Ebene gemeinsam, Ordner privat bis zur Freigabe", async () => {
    await t.login();
    const lea = await person("lea@example.de");
    const mia = await person("mia@example.de");
    // Lea lädt in die oberste Ebene: alle sehen es, nur Lea/Admins ändern
    const shared = await body(await upload(lea.req, "Banner.png", PNG));
    expect((await body(await mia.req("/v1/assets"))).items.map((a: { id: string; access: string }) => [a.id, a.access])).toEqual([[shared.id, "view"]]);
    expect((await mia.req(`/v1/assets/${shared.id}`, { method: "PUT", json: { name: "x" } })).status).toBe(403);
    // Lea legt einen privaten Ordner an
    const folder = await body(await lea.req("/v1/asset-folders", { method: "POST", json: { name: "Kurs Robotik" } }));
    const secret = await body(await upload(lea.req, "Plan.pdf", PDF, { folderId: folder.id }));
    expect((await body(await mia.req("/v1/assets"))).items.map((a: { id: string }) => a.id)).toEqual([shared.id]);
    expect(await body(await mia.req("/v1/asset-folders"))).toEqual([]);
    expect((await upload(mia.req, "x.png", PNG, { folderId: folder.id })).status).toBe(403);
    // Freigabe „Bearbeiten“ für Mia → sieht Ordner, darf hochladen, aber nicht freigeben
    expect((await lea.req("/v1/grants", { method: "PUT", json: { type: "asset_folder", id: folder.id, subjectType: "user", subjectId: mia.id, level: "edit" } })).ok).toBe(true);
    expect((await body(await mia.req("/v1/asset-folders"))).map((f: { name: string; access: string }) => [f.name, f.access])).toEqual([["Kurs Robotik", "edit"]]);
    expect((await body(await mia.req("/v1/assets"))).items.map((a: { id: string }) => a.id).sort()).toEqual([shared.id, secret.id].sort());
    expect((await upload(mia.req, "y.png", PNG, { folderId: folder.id })).status).toBe(201);
    expect((await mia.req("/v1/grants", { method: "PUT", json: { type: "asset_folder", id: folder.id, subjectType: "user", subjectId: mia.id, level: "manage" } })).status).toBe(403);
    // Admin sieht alles
    expect((await body(await t.req("/v1/assets"))).items).toHaveLength(3);
  });
});
