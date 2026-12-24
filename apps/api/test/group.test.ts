import { afterEach, beforeEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  t = await setup();
  await t.login();
});
afterEach(() => t.close());

const definition = {
  schemaVersion: 1,
  title: "Familienanmeldung",
  pages: [
    {
      id: "p1",
      blocks: [
        { id: "f_eltern", type: "short_text", key: "eltern", label: "Eltern", required: true },
        {
          id: "f_kinder",
          type: "group",
          key: "kinder",
          label: "Kinder",
          required: true,
          itemLabel: "Kind",
          maxItems: 4,
          fields: [
            { id: "k_name", type: "short_text", key: "vorname", label: "Vorname", required: true },
            { id: "k_alter", type: "number", key: "alter", label: "Alter" },
            { id: "k_kurs", type: "single_choice", key: "kurs", label: "Kurs", choices: [{ id: "robo", label: "Robotik" }, { id: "code", label: "Coding" }] },
          ],
        },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Danke" }],
};

describe("Wiederholbare Gruppen über die API", () => {
  it("speichert, prüft, exportiert und wertet Einträge aus", async () => {
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Familie", definition } }));
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const send = (answers: unknown) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers } });

    // Fehler am richtigen Eintrag
    const bad = await send({ f_eltern: "X", f_kinder: [{ k_name: "Mia" }, { k_alter: 7 }] });
    expect(bad.status).toBe(422);
    const issue = (await body(bad)).errors.f_kinder[0];
    expect(issue.params).toMatchObject({ item: 1, fieldId: "k_name" });

    expect((await send({ f_eltern: "Familie A", f_kinder: [{ k_name: "Mia", k_alter: 8, k_kurs: "robo", fremd: "x" }, { k_name: "Ben", k_kurs: "code" }] })).status).toBe(201);
    expect((await send({ f_eltern: "Familie B", f_kinder: [{ k_name: "Lea", k_kurs: "robo" }] })).status).toBe(201);

    const list = await body(await t.req(`/v1/forms/${created.id}/submissions`));
    const a = list.items.find((s: { answers: Record<string, unknown> }) => s.answers.f_eltern === "Familie A");
    expect(a.answers.f_kinder).toEqual([{ k_name: "Mia", k_alter: 8, k_kurs: "robo" }, { k_name: "Ben", k_kurs: "code" }]);

    const csv = await (await t.req(`/v1/forms/${created.id}/export.csv`)).text();
    expect(csv).toContain("Kind 1: Vorname: Mia, Alter: 8, Kurs: Robotik; Kind 2: Vorname: Ben, Kurs: Coding");

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await (await t.req(`/v1/forms/${created.id}/export.xlsx`)).arrayBuffer());
    const sheet = wb.getWorksheet("Kinder")!;
    expect(sheet.rowCount).toBe(4); // Kopf + 3 Kinder
    expect(sheet.getRow(1).values).toEqual(expect.arrayContaining(["Nr.", "Vorname", "Alter", "Kurs"]));

    const keyed = await body(await t.req(`/v1/forms/${created.id}/submissions?format=keyed`));
    const ka = keyed.items.find((s: { answers: Record<string, unknown> }) => s.answers.eltern === "Familie A");
    expect(ka.answers.kinder).toEqual([{ vorname: "Mia", alter: 8, kurs: "robo" }, { vorname: "Ben", kurs: "code" }]);

    const sum = await body(await t.req(`/v1/forms/${created.id}/summary`));
    const g = sum.fields.find((f: { fieldId: string }) => f.fieldId === "f_kinder");
    expect(g).toMatchObject({ kind: "group", items: 3, answered: 2 });
    expect(g.fields.find((f: { fieldId: string }) => f.fieldId === "k_kurs").rows.map((r: { count: number }) => r.count)).toEqual([2, 1]);
  });
});
