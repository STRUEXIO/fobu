import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { verificationProof } from "../src/emailverify";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

/** Formular „Name + E-Mail (bestätigt)“ mit Duplikatschutz; `update` schaltet „Vorhandene Antwort aktualisieren“ ein. */
async function newsletter(update: boolean) {
  t = await setup();
  await t.login();
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Newsletter" } }));
  const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
  const name = draft.pages[0].blocks[0];
  const mail = draft.pages[0].blocks[1];
  mail.verify = true;
  draft.settings.uniqueFieldId = mail.id;
  if (update) draft.settings.updateExisting = true;
  const saved = await body(await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } }));
  expect(saved.lint.filter((i: { severity: string }) => i.severity === "error")).toEqual([]);
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const proof = (email: string) => verificationProof(t.config.SESSION_SECRET, created.id, mail.id, email);
  const submit = (n: string, email: string, p = proof(email)) =>
    t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [name.id]: n, [mail.id]: email }, verifications: { [mail.id]: p } } });
  const existing = (email: string, p?: string) => t.req(`/v1/public/versions/${versionId}/existing`, { method: "POST", json: { email, proof: p } });
  return { formId: created.id as string, versionId: versionId as string, name: name.id as string, mail: mail.id as string, proof, submit, existing };
}

describe("Vorhandene Antwort aktualisieren", () => {
  it("aktualisiert die bestehende Antwort statt abzulehnen – mit Verlauf und Bestätigungsmail", async () => {
    const f = await newsletter(true);
    const first = await f.submit("Ada", "ada@example.org");
    expect(first.status).toBe(201);
    const firstId = (await body(first)).submissionId;

    const again = await f.submit("Ada Lovelace", "ADA@example.org ");
    expect(again.status).toBe(200);
    const res = await body(again);
    expect(res).toMatchObject({ ok: true, updated: true, submissionId: firstId });

    const subs = await t.db.select().from(schema.submissions).where(eq(schema.submissions.formId, f.formId));
    expect(subs).toHaveLength(1);
    expect((subs[0]!.answers as Record<string, unknown>)[f.name]).toBe("Ada Lovelace");

    const detail = await body(await t.req(`/v1/forms/${f.formId}/submissions/${firstId}`));
    expect(detail.edits.length).toBeGreaterThan(0);

    const jobs = await t.db.select().from(schema.jobs);
    expect(jobs.some((j) => (j.payload as { kind?: string }).kind === "updated")).toBe(true);

    // Andere Adresse → neue Antwort
    expect((await f.submit("Ben", "ben@example.org")).status).toBe(201);
  });

  it("ohne gültigen Nachweis weder Vorbelegung noch Aktualisierung", async () => {
    const f = await newsletter(true);
    expect((await f.submit("Ada", "ada@example.org")).status).toBe(201);

    expect(await body(await f.existing("ada@example.org"))).toEqual({ found: false });
    expect(await body(await f.existing("ada@example.org", f.proof("bob@example.org")))).toEqual({ found: false });
    const hit = await body(await f.existing("ada@example.org", f.proof("ada@example.org")));
    expect(hit.found).toBe(true);
    expect(hit.answers[f.name]).toBe("Ada");

    // Falscher Nachweis: wird wie beim normalen Absenden abgelehnt
    expect((await f.submit("Mallory", "ada@example.org", "123.falsch")).status).toBe(422);
    const subs = await t.db.select().from(schema.submissions).where(eq(schema.submissions.formId, f.formId));
    expect((subs[0]!.answers as Record<string, unknown>)[f.name]).toBe("Ada");
  });

  it("ohne die Einstellung bleibt es beim Ablehnen doppelter Antworten", async () => {
    const f = await newsletter(false);
    expect((await f.submit("Ada", "ada@example.org")).status).toBe(201);
    expect((await f.submit("Ada", "ada@example.org")).status).toBe(409);
    expect(await body(await f.existing("ada@example.org", f.proof("ada@example.org")))).toEqual({ found: false });
  });

  it("Prüfung: Aktualisieren braucht ein bestätigtes E-Mail-Feld als Duplikatschutz", async () => {
    t = await setup();
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Ohne Bestätigung" } }));
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    draft.settings.uniqueFieldId = draft.pages[0].blocks[1].id;
    draft.settings.updateExisting = true;
    const saved = await body(await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } }));
    expect(saved.lint.map((i: { code: string }) => i.code)).toContain("update_needs_verified_email");
  });
});
