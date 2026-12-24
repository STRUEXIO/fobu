import { afterEach, describe, expect, it } from "vitest";
import { processDueJobs } from "../src/jobs";
import { pastSlots } from "../src/services";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(async () => {
  await t?.close();
  t = undefined as never;
});

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe("Zeitfenster buchen", () => {
  it("Platz je Zeitfenster, Restplätze, Kalendereintrag; vergangene Zeitfenster gesperrt", async () => {
    t = await setup();
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Sprechstunde" } }));
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    const emailId = draft.pages[0].blocks[1].id;
    draft.pages[0].blocks.push({
      id: "f_slot",
      key: "termin",
      type: "single_choice",
      layout: "slots",
      label: "Termin",
      required: true,
      choices: [
        { id: "a", label: "A", startsAt: `${day(3)}T09:00`, endsAt: `${day(3)}T09:30`, capacity: 1, location: "Raum 2" },
        { id: "b", label: "B", startsAt: `${day(3)}T09:30`, endsAt: `${day(3)}T10:00`, capacity: 1 },
      ],
    });
    const saved = await body(await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } }));
    expect(saved.lint.filter((i: { severity: string }) => i.severity === "error")).toEqual([]);
    await t.req(`/v1/forms/${created.id}/automations`, { method: "PUT", json: { confirmation: { enabled: true, emailFieldId: emailId, includeAnswers: true } } });
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const send = (who: string, slot: string) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [draft.pages[0].blocks[0].id]: who, [emailId]: `${who}@example.org`, f_slot: slot } } });

    expect((await send("ada", "a")).status).toBe(201);
    const full = await send("bob", "a");
    expect(full.status).toBe(409);
    expect((await body(full)).errors.f_slot[0].code).toBe("capacity_reached");
    const pub = await body(await t.req(`/v1/public/forms/${created.slug}`));
    expect(pub.remaining).toMatchObject({ "f_slot:a": 0, "f_slot:b": 1 });

    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
    const mail = t.mailer.sent.find((m) => m.to === "ada@example.org")!;
    const ics = mail.attachments?.find((a) => a.filename.endsWith(".ics"));
    expect(String(ics?.content)).toContain("LOCATION:Raum 2");
  });

  it("vergangene Zeitfenster", () => {
    const def = { endings: [], variables: [], pages: [{ id: "p", blocks: [{ id: "f", key: "f", type: "single_choice", layout: "slots", label: "T", required: true, choices: [{ id: "x", label: "x", startsAt: "2026-01-01T09:00" }] }] }] };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(pastSlots(def as any, { f: "x" }, new Date("2026-01-01T09:30:00Z")).f?.[0]?.code).toBe("slot_past");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(pastSlots(def as any, { f: "x" }, new Date("2026-01-01T07:30:00Z"))).toEqual({});
  });
});
