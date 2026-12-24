import { afterEach, describe, expect, it } from "vitest";
import { checkProof, verificationProof } from "../src/emailverify";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

describe("E-Mail per Code bestätigen", () => {
  it("Nachweis ist an Formular, Feld und Adresse gebunden und läuft ab", () => {
    const p = verificationProof("s".repeat(32), "form", "f_mail", "Ada@Example.org", 0);
    expect(checkProof("s".repeat(32), "form", "f_mail", "ada@example.org ", p, 1000)).toBe(true);
    expect(checkProof("s".repeat(32), "form", "f_mail", "bob@example.org", p, 1000)).toBe(false);
    expect(checkProof("s".repeat(32), "other", "f_mail", "ada@example.org", p, 1000)).toBe(false);
    expect(checkProof("s".repeat(32), "form", "f_mail", "ada@example.org", p, 4 * 3600_000)).toBe(false);
    expect(checkProof("s".repeat(32), "form", "f_mail", "ada@example.org", "123.kaputt", 1000)).toBe(false);
  });

  it("Code anfordern, falscher Code, richtiger Code, Absenden nur mit Nachweis", async () => {
    t = await setup();
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Newsletter" } }));
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    const mail = draft.pages[0].blocks[1];
    expect(mail.type).toBe("email");
    mail.verify = true;
    const saved = await body(await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } }));
    expect(saved.lint.filter((i: { severity: string }) => i.severity === "error")).toEqual([]);
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const answers = { [draft.pages[0].blocks[0].id]: "Ada", [mail.id]: "ada@example.org" };
    const submit = (verifications?: Record<string, string>) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers, verifications } });

    const blocked = await submit();
    expect(blocked.status).toBe(422);
    expect((await body(blocked)).errors[mail.id][0].code).toBe("email_not_verified");

    expect((await t.req(`/v1/public/versions/${versionId}/email-code`, { method: "POST", json: { fieldId: mail.id, email: "kein-mail" } })).status).toBe(422);
    expect((await t.req(`/v1/public/versions/${versionId}/email-code`, { method: "POST", json: { fieldId: mail.id, email: "Ada@Example.org" } })).status).toBe(200);
    const sent = t.mailer.sent.find((m) => m.to === "Ada@Example.org")!;
    const code = /(\d{6})/.exec(sent.subject)![1]!;
    expect(sent.text).toContain(code);

    const verify = (c: string) => t.req(`/v1/public/versions/${versionId}/email-code/verify`, { method: "POST", json: { fieldId: mail.id, email: "ada@example.org", code: c } });
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await verify(wrong)).status).toBe(422);
    const ok = await body(await verify(code.slice(0, 3) + " " + code.slice(3)));
    expect(ok.proof).toBeTruthy();
    // Einmal verbraucht
    expect((await verify(code)).status).toBe(410);

    expect((await submit({ [mail.id]: "123.falsch" })).status).toBe(422);
    expect((await submit({ [mail.id]: ok.proof })).status).toBe(201);
  });

  it("begrenzt Versuche und Codes je Stunde", async () => {
    t = await setup();
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Newsletter" } }));
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    const mail = draft.pages[0].blocks[1];
    mail.verify = true;
    await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const request = () => t.req(`/v1/public/versions/${versionId}/email-code`, { method: "POST", json: { fieldId: mail.id, email: "bob@example.org" } });
    expect((await request()).status).toBe(200);
    const code = /(\d{6})/.exec(t.mailer.sent.at(-1)!.subject)![1]!;
    const wrong = code === "000000" ? "111111" : "000000";
    const verify = (c: string) => t.req(`/v1/public/versions/${versionId}/email-code/verify`, { method: "POST", json: { fieldId: mail.id, email: "bob@example.org", code: c } });
    for (let i = 0; i < 5; i++) expect((await verify(wrong)).status).toBe(422);
    expect((await verify(code)).status).toBe(429);
    for (let i = 0; i < 4; i++) expect((await request()).status).toBe(200);
    expect((await request()).status).toBe(429);
  });
});
