import { afterEach, describe, expect, it } from "vitest";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

describe("SEPA-Lastschriftmandat", () => {
  it("Referenz vom Server, Mail mit maskierter IBAN und Mandat, Export in Spalten", async () => {
    t = await setup();
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Mitgliedsantrag" } }));
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    const emailId = draft.pages[0].blocks[1].id;
    draft.pages[0].blocks.push({ id: "f_sepa", key: "lastschrift", type: "sepa", label: "Lastschrift", required: true, creditorName: "linde e.V.", creditorId: "DE98ZZZ09999999999" });
    expect((await body(await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } }))).lint.filter((i: { severity: string }) => i.severity === "error")).toEqual([]);
    await t.req(`/v1/forms/${created.id}/automations`, { method: "PUT", json: { confirmation: { enabled: true, emailFieldId: emailId, includeAnswers: true } } });
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const send = (sepa: Record<string, unknown>) =>
      t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [draft.pages[0].blocks[0].id]: "Ada", [emailId]: "ada@example.org", f_sepa: sepa } } });

    const bad = await send({ holder: "Ada Lovelace", iban: "DE89370400440532013001", accepted: true });
    expect((await body(bad)).errors.f_sepa[0].code).toBe("invalid_iban");
    const res = await body(await send({ holder: "Ada Lovelace", iban: "DE89 3704 0044 0532 0130 00", accepted: true, reference: "GEFAELSCHT" }));
    const list = await body(await t.req(`/v1/forms/${created.id}/submissions`));
    const stored = list.items[0].answers.f_sepa;
    expect(stored).toMatchObject({ holder: "Ada Lovelace", iban: "DE89370400440532013000", accepted: true, reference: `FOBU-${res.submissionId.toUpperCase()}` });
    expect(stored.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
    const mail = t.mailer.sent.find((m) => m.to === "ada@example.org")!;
    expect(mail.html).toContain("SEPA-Lastschriftmandat");
    expect(mail.html).toContain("DE98ZZZ09999999999");
    expect(mail.html).toContain(stored.reference);
    expect(mail.html).toContain("DE89 •••• •••• •••• •••• 00");
    expect(mail.html).not.toContain("0532");
    expect(mail.text).toContain("Ich ermächtige linde e.V.");

    const csv = await (await t.req(`/v1/forms/${created.id}/export.csv`)).text();
    const [head, row] = csv.replace(/^﻿/, "").split("\r\n");
    expect(head).toContain("Lastschrift: Kontoinhaber;Lastschrift: IBAN;Lastschrift: Mandatsreferenz;Lastschrift: Datum");
    expect(row).toContain(`Ada Lovelace;DE89370400440532013000;${stored.reference};`);
  });
});
