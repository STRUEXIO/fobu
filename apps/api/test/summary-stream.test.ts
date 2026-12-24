import { afterEach, expect, it } from "vitest";
import { schema } from "../src/db/client";
import { newId } from "../src/ids";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

it("Auswertung, Segment und Vergleich lesen blockweise – auch über mehrere Blöcke vollständig und in Zeitreihenfolge", async () => {
  t = await setup();
  await t.login();
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Viele Antworten" } }));
  const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
  draft.pages[0].blocks.push({ id: "f_k", key: "kurs", type: "single_choice", label: "Kurs", choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
  await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const nameId = draft.pages[0].blocks[0].id;
  const N = 4500; // mehr als zwei Blöcke à 2000
  const start = Date.UTC(2026, 0, 1);
  const rows = Array.from({ length: N }, (_, i) => ({
    id: newId(),
    formId: created.id,
    versionId,
    // Gleiche Zeitstempel quer über Blockgrenzen: der Cursor (Zeit, ID) darf nichts doppelt oder gar nicht liefern.
    createdAt: new Date(start + Math.floor(i / 3) * 1000),
    answers: { [nameId]: `Person ${i}`, f_k: i % 3 === 0 ? "a" : "b" },
  }));
  for (let i = 0; i < rows.length; i += 500) await t.db.insert(schema.submissions).values(rows.slice(i, i + 500));

  const s = await body(await t.req(`/v1/forms/${created.id}/summary`));
  expect(s.total).toBe(N);
  const kurs = s.fields.find((f: { fieldId: string }) => f.fieldId === "f_k");
  expect(kurs.rows.map((r: { count: number }) => r.count)).toEqual([1500, 3000]);
  const name = s.fields.find((f: { fieldId: string }) => f.fieldId === nameId);
  // Neueste zuerst (die letzten drei haben denselben Zeitstempel).
  expect([`Person ${N - 1}`, `Person ${N - 2}`, `Person ${N - 3}`]).toContain(name.samples[0]);

  const seg = await body(await t.req(`/v1/forms/${created.id}/summary?field=f_k&value=a`));
  expect(seg.total).toBe(1500);

  const cmp = await body(await t.req(`/v1/forms/${created.id}/summary/compare?by=field:f_k`));
  expect(cmp.groups.map((g: { summary: { total: number } }) => g.summary.total)).toEqual([1500, 3000]);
});
