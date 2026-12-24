import { afterEach, describe, expect, it } from "vitest";
import { parseCsv } from "../src/lookups";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

const CSV = '﻿Land;Ort;PLZ;Intern\nBaden-Württemberg;Eberbach;69412;geheim\nBaden-Württemberg;"Heidelberg; Altstadt";69117;geheim\nBayern;München;80331;geheim\n';

describe("parseCsv", () => {
  it("erkennt Trennzeichen, Anführungszeichen und BOM", () => {
    expect(parseCsv(CSV)).toEqual({
      columns: ["Land", "Ort", "PLZ", "Intern"],
      rows: [
        ["Baden-Württemberg", "Eberbach", "69412", "geheim"],
        ["Baden-Württemberg", "Heidelberg; Altstadt", "69117", "geheim"],
        ["Bayern", "München", "80331", "geheim"],
      ],
    });
    expect(parseCsv("a,b\n1,2").columns).toEqual(["a", "b"]);
    expect(parseCsv("a\tb\n1\t2").rows).toEqual([["1", "2"]]);
  });
});

describe("Auswahl aus Datenquelle", () => {
  it("liefert nur erlaubte Spalten, filtert abhängig und prüft serverseitig", async () => {
    t = await setup();
    await t.login();
    const src = await body(await t.req("/v1/data-sources", { method: "POST", json: { name: "Orte", csv: CSV } }));
    expect(src).toMatchObject({ columns: ["Land", "Ort", "PLZ", "Intern"], rowCount: 3 });

    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Standortwahl" } }));
    const detail = await body(await t.req(`/v1/forms/${created.id}`));
    const draft = detail.draft;
    const blocks = [
      { id: "f_land", key: "land", type: "lookup", label: "Bundesland", required: true, source: { sourceId: src.id, valueColumn: "Land" } },
      { id: "f_ort", key: "ort", type: "lookup", label: "Ort", required: true, source: { sourceId: src.id, valueColumn: "Ort", filterColumn: "Land", filterFieldId: "f_land" }, fill: [{ column: "PLZ", fieldId: "f_plz" }] },
      { id: "f_plz", key: "plz", type: "short_text", label: "PLZ", required: false },
    ];
    draft.pages[0].blocks = blocks;
    const saved = await body(await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } }));
    expect((saved.lint ?? []).filter((i: { code: string }) => i.code.startsWith("lookup"))).toEqual([]);
    draft.endings[0].title = "Danke!";
    await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));

    const lands = await body(await t.req(`/v1/public/versions/${versionId}/lookup/f_land`));
    expect(lands).toEqual({ options: [{ value: "Baden-Württemberg", label: "Baden-Württemberg" }, { value: "Bayern", label: "Bayern" }], truncated: false });
    const orte = await body(await t.req(`/v1/public/versions/${versionId}/lookup/f_ort?parent=${encodeURIComponent("Baden-Württemberg")}`));
    expect(orte.options).toEqual([
      { value: "Eberbach", label: "Eberbach", fill: { f_plz: "69412" } },
      { value: "Heidelberg; Altstadt", label: "Heidelberg; Altstadt", fill: { f_plz: "69117" } },
    ]);
    expect(JSON.stringify(orte)).not.toContain("geheim");
    expect((await t.req(`/v1/public/versions/${versionId}/lookup/f_plz`)).status).toBe(404);

    const submit = (answers: Record<string, unknown>) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers } });
    // Ort passt nicht zum Bundesland → abgelehnt.
    const bad = await submit({ f_land: "Bayern", f_ort: "Eberbach" });
    expect(bad.status).toBe(422);
    expect((await body(bad)).errors.f_ort[0].code).toBe("invalid_option");
    expect((await submit({ f_land: "Hessen", f_ort: "Eberbach" })).status).toBe(422);
    expect((await submit({ f_land: "Baden-Württemberg", f_ort: "Eberbach", f_plz: "69412" })).status).toBe(201);

    // Daten ersetzen: neuer Stand gilt sofort.
    const upd = await body(await t.req(`/v1/data-sources/${src.id}`, { method: "PUT", json: { csv: "Land;Ort;PLZ\nHessen;Darmstadt;64283\n" } }));
    expect(upd).toMatchObject({ rowCount: 1, missingColumns: ["Intern"] });
    expect((await submit({ f_land: "Hessen", f_ort: "Darmstadt" })).status).toBe(201);
    expect((await submit({ f_land: "Baden-Württemberg", f_ort: "Eberbach" })).status).toBe(422);

    // Auswertung zählt die Werte.
    const list = await body(await t.req("/v1/data-sources"));
    expect(list[0]).toMatchObject({ name: "Orte", rowCount: 1, canChange: true });
    expect((await body(await t.req(`/v1/data-sources/${src.id}/options?valueColumn=Ort&filterColumn=Land&parent=Hessen`))).options).toEqual([{ value: "Darmstadt", label: "Darmstadt" }]);
    expect((await t.req(`/v1/data-sources/${src.id}`, { method: "DELETE", json: {} })).status).toBe(200);
  });
});
