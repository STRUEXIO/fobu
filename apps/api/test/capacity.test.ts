import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { confirmedUsage } from "../src/registrations";
import { schema } from "../src/db/client";
import { newId } from "../src/ids";
import { setup } from "./helpers";

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => (t = await setup()));
afterEach(() => t.close());

describe("Kontingente (gebündelte Zählung)", () => {
  it("zählt Einzel- und Mehrfachauswahl, nur bestätigte, je Option", async () => {
    const def = FormDefinition.parse({
      schemaVersion: 1,
      title: "K",
      pages: [
        {
          id: "p1",
          blocks: [
            { id: "f_one", type: "single_choice", key: "one", label: "Termin", choices: [{ id: "a", label: "A", capacity: 2 }, { id: "b", label: "B", capacity: 5 }, { id: "c", label: "C" }] },
            { id: "f_many", type: "multiple_choice", key: "many", label: "Kurse", choices: [{ id: "x", label: "X", capacity: 3 }, { id: "y", label: "Y", capacity: 1 }] },
          ],
        },
      ],
      endings: [{ id: "e", title: "Danke" }],
    });
    const [ws] = await t.db.select().from(schema.workspaces).limit(1);
    const formId = newId();
    await t.db.insert(schema.forms).values({ id: formId, workspaceId: ws!.id, slug: newId(8), title: "K", draft: def, status: "live" });
    const versionId = newId();
    await t.db.insert(schema.formVersions).values({ id: versionId, formId, version: 1, definition: def });
    const add = (answers: Record<string, unknown>, status = "confirmed") => t.db.insert(schema.submissions).values({ id: newId(), formId, versionId, answers, status });
    await add({ f_one: "a", f_many: ["x", "y"] });
    await add({ f_one: "a", f_many: ["x"] });
    await add({ f_one: "b" });
    await add({ f_one: "a", f_many: ["y"] }, "waitlist");
    await add({ f_one: "b", f_many: ["x"] }, "cancelled");
    const u = await confirmedUsage(t.db, formId, def);
    expect(Object.fromEntries([...u].map(([k, v]) => [k, `${v.used}/${v.capacity}`]))).toEqual({ "f_one:a": "2/2", "f_one:b": "1/5", "f_many:x": "2/3", "f_many:y": "1/1" });
  });
});
