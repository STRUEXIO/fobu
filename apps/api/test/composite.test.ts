import { afterEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

describe("Adresse und Zeitraum", () => {
  it("PLZ → Ort, Prüfung beim Absenden, eigene Spalten in CSV und Excel", async () => {
    t = await setup();
    expect(await body(await t.req("/v1/public/postal/DE/69412"))).toEqual({ places: ["Eberbach"] });
    expect((await body(await t.req("/v1/public/postal/AT/1010"))).places[0]).toMatch(/Wien/);
    expect(await body(await t.req("/v1/public/postal/XX/12345"))).toEqual({ places: [] });

    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Ausleihe" } }));
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    draft.pages[0].blocks.push(
      { id: "f_adr", key: "adresse", type: "address", label: "Anschrift", required: true, line2: true },
      { id: "f_zeit", key: "zeitraum", type: "date_range", label: "Zeitraum", required: true, maxDays: 14 },
    );
    await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const base = { [draft.pages[0].blocks[0].id]: "Ada", [draft.pages[0].blocks[1].id]: "ada@example.org" };
    const send = (answers: Record<string, unknown>) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...base, ...answers } } });

    const bad = await send({ f_adr: { street: "Neckarstr. 1", zip: "694", city: "Eberbach" }, f_zeit: { from: "2027-07-10", to: "2027-07-01" } });
    expect(bad.status).toBe(422);
    const errs = (await body(bad)).errors;
    expect(errs.f_adr[0].code).toBe("invalid_zip");
    expect(errs.f_zeit[0].code).toBe("invalid_range");

    expect((await send({ f_adr: { street: "Neckarstr. 1", line2: "", zip: "69412", city: "Eberbach", country: "FR" }, f_zeit: { from: "2027-07-01", to: "2027-07-05" } })).status).toBe(201);
    const list = await body(await t.req(`/v1/forms/${created.id}/submissions`));
    // Land ist ausgeblendet → nicht gespeichert; leerer Zusatz entfällt
    expect(list.items[0].answers.f_adr).toEqual({ street: "Neckarstr. 1", zip: "69412", city: "Eberbach" });

    const csv = await (await t.req(`/v1/forms/${created.id}/export.csv`)).text();
    const [head, row] = csv.replace(/^﻿/, "").split("\r\n");
    expect(head).toContain("Anschrift: Straße;Anschrift: Adresszusatz;Anschrift: PLZ;Anschrift: Ort;Zeitraum: von;Zeitraum: bis;Zeitraum: Tage");
    expect(row).toContain("Neckarstr. 1;;69412;Eberbach;01.07.2027;05.07.2027;5");

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await (await t.req(`/v1/forms/${created.id}/export.xlsx`)).arrayBuffer());
    const ws = wb.getWorksheet("Antworten")!;
    const headers = (ws.getRow(1).values as unknown[]).map(String);
    const col = (h: string) => headers.indexOf(h);
    expect(ws.getRow(2).getCell(col("Anschrift: PLZ")).value).toBe("69412");
    expect(ws.getRow(2).getCell(col("Zeitraum: von")).value).toEqual(new Date("2027-07-01T00:00:00Z"));
    expect(ws.getRow(2).getCell(col("Zeitraum: Tage")).value).toBe(5);
  });
});
