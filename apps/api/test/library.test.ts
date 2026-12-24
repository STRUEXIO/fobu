import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

const GOOD = { colors: { primary: "#0B7A75", background: "#FFFFFF", text: "#111827", muted: "#4B5563", surface: "#F9FAFB", danger: "#B42318" }, radius: 6 };

async function newForm(title: string) {
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title } }));
  return (await body(await t.req(`/v1/forms/${created.id}`))) as { id: string; draft: Record<string, unknown> & { theme: Record<string, unknown> }; revision: number };
}

describe("Markenpakete", () => {
  it("prüfen Kontraste, lassen sich verknüpfen und bewusst in verknüpfte Formulare übernehmen", async () => {
    t = await setup();
    await t.login();
    const bad = await t.req("/v1/brand-kits", { method: "POST", json: { name: "Blass", theme: { colors: { ...GOOD.colors, text: "#DDDDDD" } } } });
    expect(bad.status).toBe(400);
    expect((await body(bad)).message).toContain("Kontrast");

    const kit = await body(await t.req("/v1/brand-kits", { method: "POST", json: { name: "Muster", theme: { ...GOOD, brandKitId: "egal" } } }));
    expect(kit.theme.brandKitId).toBeUndefined();

    // Formular A verknüpft (Editor setzt Gestaltung + brandKitId), B hat eine Kopie.
    const a = await newForm("A");
    const b = await newForm("B");
    await t.req(`/v1/forms/${a.id}`, { method: "PUT", json: { draft: { ...a.draft, theme: { ...kit.theme, brandKitId: kit.id } } } });
    await t.req(`/v1/forms/${b.id}`, { method: "PUT", json: { draft: { ...b.draft, theme: { ...kit.theme } } } });
    await t.req(`/v1/forms/${a.id}/publish`, { method: "POST", json: {} });

    const list = await body(await t.req("/v1/brand-kits"));
    expect(list).toMatchObject([{ id: kit.id, name: "Muster", forms: 1, canChange: true }]);

    // Ohne „übernehmen“ bleibt alles, mit „übernehmen“ ändern sich Entwurf und live-Fassung von A.
    const newTheme = { ...GOOD, colors: { ...GOOD.colors, primary: "#7A3E0B" } };
    expect(await body(await t.req(`/v1/brand-kits/${kit.id}`, { method: "PUT", json: { theme: newTheme } }))).toEqual({ ok: true, updated: 0 });
    expect((await body(await t.req(`/v1/forms/${a.id}`))).draft.theme.colors.primary).toBe("#0B7A75");
    expect(await body(await t.req(`/v1/brand-kits/${kit.id}`, { method: "PUT", json: { theme: newTheme, propagate: true } }))).toEqual({ ok: true, updated: 1 });
    const aNow = await body(await t.req(`/v1/forms/${a.id}`));
    expect(aNow.draft.theme).toMatchObject({ brandKitId: kit.id, colors: { primary: "#7A3E0B" } });
    expect(aNow.revision).toBeGreaterThan(a.revision);
    expect((await body(await t.req(`/v1/forms/${b.id}`))).draft.theme.colors.primary).toBe("#0B7A75");
    const pub = await body(await t.req(`/v1/public/forms/${aNow.slug}`));
    expect(pub.definition.theme.colors.primary).toBe("#7A3E0B");

    // Löschen: Verknüpfung wird gelöst, Gestaltung bleibt.
    expect((await t.req(`/v1/brand-kits/${kit.id}`, { method: "DELETE", json: {} })).status).toBe(200);
    const aAfter = await body(await t.req(`/v1/forms/${a.id}`));
    expect(aAfter.draft.theme.brandKitId).toBeUndefined();
    expect(aAfter.draft.theme.colors.primary).toBe("#7A3E0B");
  });

  it("dürfen nur Ersteller oder Admins ändern", async () => {
    t = await setup();
    await t.login();
    const kit = await body(await t.req("/v1/brand-kits", { method: "POST", json: { name: "X", theme: GOOD } }));
    await t.db.update(schema.brandKits).set({ createdBy: null }).where(eq(schema.brandKits.id, kit.id));
    await t.db.update(schema.memberships).set({ role: "member" });
    expect((await t.req(`/v1/brand-kits/${kit.id}`, { method: "PUT", json: { name: "Y" } })).status).toBe(403);
    expect((await body(await t.req("/v1/brand-kits")))[0].canChange).toBe(false);
  });
});

describe("Eigene Vorlagen", () => {
  it("speichern, ersetzen, umbenennen, löschen", async () => {
    t = await setup();
    await t.login();
    const f = await newForm("Bewerbung");
    const created = await body(await t.req(`/v1/forms/${f.id}/template`, { method: "POST", json: { name: "Bewerbung (Standard)", description: "mit Lebenslauf" } }));
    expect(created.replaced).toBe(false);
    let list = await body(await t.req("/v1/templates"));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "Bewerbung (Standard)", description: "mit Lebenslauf", sourceFormId: f.id, canChange: true });
    expect(list[0].definition.title).toBe("Bewerbung");

    await t.req(`/v1/forms/${f.id}`, { method: "PUT", json: { draft: { ...f.draft, title: "Bewerbung 2027" } } });
    expect((await body(await t.req(`/v1/forms/${f.id}/template`, { method: "POST", json: { name: "Bewerbung (Standard)", replaceId: created.id } }))).replaced).toBe(true);
    list = await body(await t.req("/v1/templates"));
    expect(list).toHaveLength(1);
    expect(list[0].definition.title).toBe("Bewerbung 2027");

    // Neues Formular aus der Vorlage ist eine eigenständige Kopie.
    const copy = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Bewerbung Herbst", definition: { ...list[0].definition, title: "Bewerbung Herbst" } } }));
    expect(copy.id).not.toBe(f.id);

    expect((await t.req(`/v1/templates/${created.id}`, { method: "PATCH", json: { name: "Umbenannt" } })).status).toBe(200);
    expect((await body(await t.req("/v1/templates")))[0].name).toBe("Umbenannt");
    expect((await t.req(`/v1/templates/${created.id}`, { method: "DELETE", json: {} })).status).toBe(200);
    expect(await body(await t.req("/v1/templates"))).toEqual([]);
  });
});

describe("Bausteine", () => {
  it("prüfen den Inhalt und lassen sich anlegen und löschen", async () => {
    t = await setup();
    await t.login();
    const f = await newForm("Quelle");
    const blocks = (f.draft.pages as Array<{ blocks: unknown[] }>)[0]!.blocks;
    expect((await t.req("/v1/library", { method: "POST", json: { name: "Kaputt", kind: "blocks", content: { blocks: [{ type: "gibtsnicht" }] } } })).status).toBe(400);
    const item = await body(await t.req("/v1/library", { method: "POST", json: { name: "Kontaktdaten", kind: "page", content: { title: "Kontakt", blocks } } }));
    expect(item).toMatchObject({ name: "Kontaktdaten", kind: "page", canChange: true });
    const list = await body(await t.req("/v1/library"));
    expect(list[0].content.blocks).toHaveLength(blocks.length);
    expect((await t.req(`/v1/library/${item.id}`, { method: "DELETE", json: {} })).status).toBe(200);
    expect(await body(await t.req("/v1/library"))).toEqual([]);
  });
});
