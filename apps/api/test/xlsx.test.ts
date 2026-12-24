import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
});
afterEach(() => t.close());

describe("Excel-Export", () => {
  it("liefert eine echte XLSX-Datei mit typisierten Zellen und Schutz vor Formeln", async () => {
    const { versionId } = await body(await t.req("/v1/public/forms/workshop"));
    await t.req(`/v1/public/versions/${versionId}/submissions`, {
      method: "POST",
      json: { answers: { f_vorname: "=HYPERLINK(\"x\")", f_nachname: "Lovelace", f_geburt: "2013-04-02", f_email: "ada@example.de", f_telefon: "06271 12345", f_termin: "c_sa", f_laptop: true, f_foto: true, f_datenschutz: true } },
    });
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "workshop")!.id;
    const res = await t.req(`/v1/forms/${id}/export.xlsx`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("spreadsheetml");
    expect(res.headers.get("content-disposition")).toMatch(/workshop-antworten-\d{4}-\d{2}-\d{2}\.xlsx/);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.getWorksheet("Antworten")!;
    const header = (ws.getRow(1).values as unknown[]).slice(1);
    expect(header.slice(0, 4)).toEqual(["Eingereicht am", "Status", "Schlagwörter", "Eingecheckt"]);
    const col = (name: string) => header.indexOf(name) + 1;
    const row = ws.getRow(2);
    expect(row.getCell(col("Vorname")).value).toBe("'=HYPERLINK(\"x\")");
    const geburt = row.getCell(col("Geburtsdatum"));
    expect(geburt.value).toBeInstanceOf(Date);
    expect((geburt.value as Date).toISOString().slice(0, 10)).toBe("2013-04-02");
    expect(geburt.numFmt).toBe("dd.mm.yyyy");
    expect(row.getCell(col("Variable: preis")).value).toBe(25);
    expect(row.getCell(col("Status")).value).toBe("bestätigt");
    expect(ws.autoFilter).toBeTruthy();
    expect(wb.getWorksheet("Info")!.getCell("B3").value).toBe(1);
  });
});
