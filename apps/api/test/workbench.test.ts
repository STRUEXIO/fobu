import { afterEach, describe, expect, it } from "vitest";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

async function formWithAnswers(n: number) {
  t = await setup();
  await t.login();
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Anfragen" } }));
  const detail = await body(await t.req(`/v1/forms/${created.id}`));
  const [nameId, emailId] = detail.draft.pages[0].blocks.map((b: { id: string }) => b.id);
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [nameId]: `Person ${i}`, [emailId]: `p${i}@example.org` } } }));
    ids.push(r.id ?? r.submissionId);
  }
  const me = await body(await t.req("/v1/me"));
  return { id: created.id as string, ids, me };
}

describe("Arbeitsoberfläche", () => {
  it("Prozess konfigurieren, Status und Zuständigkeit setzen, filtern und im Verlauf sehen", async () => {
    const f = await formWithAnswers(3);
    expect(f.ids.every(Boolean)).toBe(true);
    const p0 = await body(await t.req(`/v1/forms/${f.id}/process`));
    expect(p0.enabled).toBe(false);
    expect(p0.states.map((s: { id: string }) => s.id)).toEqual(["neu", "in_arbeit", "rueckfrage", "erledigt"]);

    const p1 = await body(await t.req(`/v1/forms/${f.id}/process`, { method: "PUT", json: { enabled: true, states: [{ label: "Offen" }, { label: "Geprüft", tone: "ok" }, { label: "" }] } }));
    expect(p1).toEqual({ enabled: true, states: [{ id: "offen", label: "Offen", tone: "neutral" }, { id: "gepr_ft", label: "Geprüft", tone: "ok" }] });

    expect((await t.req(`/v1/forms/${f.id}/submissions/${f.ids[0]}/process`, { method: "PATCH", json: { state: "neu" } })).status).toBe(400);
    expect((await t.req(`/v1/forms/${f.id}/submissions/${f.ids[0]}/process`, { method: "PATCH", json: { assigneeId: "fremd" } })).status).toBe(400);
    expect((await t.req(`/v1/forms/${f.id}/submissions/${f.ids[0]}/process`, { method: "PATCH", json: { state: "offen", assigneeId: f.me.id } })).status).toBe(200);

    const mine = await body(await t.req(`/v1/forms/${f.id}/submissions?assignee=me`));
    expect(mine.total).toBe(1);
    expect(mine.items[0]).toMatchObject({ id: f.ids[0], processState: "offen", assigneeId: f.me.id });
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?state=none`))).total).toBe(2);
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?assignee=none`))).total).toBe(2);

    const asc = await body(await t.req(`/v1/forms/${f.id}/submissions?sort=asc`));
    expect(asc.items[0].id).toBe(f.ids[0]);

    const detail = await body(await t.req(`/v1/forms/${f.id}/submissions/${f.ids[0]}`));
    const changes = detail.edits.map((e: { changes: Record<string, unknown> }) => e.changes);
    expect(changes[0]).toEqual({ __state: { from: null, to: "offen" }, __assignee: { from: null, to: f.me.id } });
  });

  it("Massenaktionen: Status, Schlagwort, Löschen", async () => {
    const f = await formWithAnswers(4);
    await t.req(`/v1/forms/${f.id}/process`, { method: "PUT", json: { enabled: true } });
    const bulk = (json: unknown) => t.req(`/v1/forms/${f.id}/submissions/bulk`, { method: "POST", json });

    expect(await body(await bulk({ ids: f.ids.slice(0, 3), action: "state", value: "erledigt" }))).toEqual({ ok: true, count: 3 });
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?state=erledigt`))).total).toBe(3);

    expect(await body(await bulk({ ids: f.ids.slice(0, 2), action: "tag", value: "VIP" }))).toEqual({ ok: true, count: 2 });
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?tag=VIP`))).total).toBe(2);
    await bulk({ ids: [f.ids[0]], action: "untag", value: "vip" });
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions?tag=VIP`))).total).toBe(1);

    expect((await bulk({ ids: f.ids, action: "unbekannt" })).status).toBe(400);
    expect((await bulk({ ids: [], action: "delete" })).status).toBe(400);
    // Fremde IDs werden ignoriert.
    expect(await body(await bulk({ ids: [...f.ids.slice(0, 2), "gibtsnicht"], action: "delete" }))).toEqual({ ok: true, count: 2 });
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions`))).total).toBe(2);
  });

  it("gespeicherte Ansichten: eigene und geteilte", async () => {
    const f = await formWithAnswers(1);
    const created = await body(await t.req(`/v1/forms/${f.id}/views`, { method: "POST", json: { name: "Meine offenen", shared: true, query: { assignee: "me", state: "neu", evil: "x", columns: ["a", "b", 3] } } }));
    expect(created).toMatchObject({ name: "Meine offenen", shared: true, mine: true, query: { assignee: "me", state: "neu", columns: ["a", "b"] } });
    expect(created.query.evil).toBeUndefined();
    expect((await t.req(`/v1/forms/${f.id}/views`, { method: "POST", json: { name: " " } })).status).toBe(400);
    const list = await body(await t.req(`/v1/forms/${f.id}/views`));
    expect(list).toHaveLength(1);
    expect((await t.req(`/v1/forms/${f.id}/views/${created.id}`, { method: "DELETE", json: {} })).status).toBe(200);
    expect(await body(await t.req(`/v1/forms/${f.id}/views`))).toEqual([]);
  });
});
