import { afterEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

describe("Tabelle für Listen-Import lesen", () => {
  it("liest Excel und CSV, lehnt .xls und Fremdes verständlich ab", async () => {
    t = await setup();
    await t.login();
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Kurse");
    ws.addRows([["Kurs", "Plätze"], ["Robotik", 12], ["Löten", 8], [], ["3D-Druck", 10]]);
    const xlsx = Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
    const read = (name: string, data: string) => t.req("/v1/tools/table", { method: "POST", json: { name, data } });

    expect((await body(await read("kurse.xlsx", xlsx))).rows).toEqual([["Kurs", "Plätze"], ["Robotik", "12"], ["Löten", "8"], ["3D-Druck", "10"]]);
    const csv = Buffer.from('﻿Name;Ort\n"Müller; Ada";Berlin\nBen;Köln\n').toString("base64");
    expect((await body(await read("liste.csv", csv))).rows).toEqual([["Name", "Ort"], ["Müller; Ada", "Berlin"], ["Ben", "Köln"]]);
    const old = await read("alt.xls", Buffer.from("x").toString("base64"));
    expect(old.status).toBe(400);
    expect((await body(old)).message).toContain(".xlsx");
    const broken = await read("kaputt.xlsx", Buffer.from("PK nicht wirklich").toString("base64"));
    expect(broken.status).toBe(400);
  });
});
