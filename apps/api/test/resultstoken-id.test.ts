import { afterEach, describe, expect, it, vi } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(async () => {
  vi.restoreAllMocks();
  await t?.close();
});

describe("Ergebnis-Link", () => {
  it("auch für Antworten, deren ID zufällig mit „x“ beginnt", async () => {
    const ids = await import("../src/ids");
    t = await setup();
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Umfrage" } }));
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    draft.pages[0].blocks.push({ id: "f_w", key: "wahl", type: "single_choice", label: "Wahl", required: true, choices: [{ id: "a", label: "A" }, { id: "b", label: "B" }] });
    draft.settings.publicResults = { mode: "summary", minResponses: 1 };
    await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const real = ids.newId;
    let first = true;
    vi.spyOn(ids, "newId").mockImplementation(() => (first ? ((first = false), `x${real().slice(1)}`) : real()));
    const res = await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [draft.pages[0].blocks[0].id]: "Ada", [draft.pages[0].blocks[1].id]: "ada@example.org", f_w: "a" } } }));
    expect(res.submissionId).toMatch(/^x/);
    expect(res.resultsToken).toBeTruthy();
  });
});
