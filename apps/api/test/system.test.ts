import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { workshop } from "@fobu/examples";
import { schema } from "../src/db/client";
import { newId } from "../src/ids";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fobu-sys-"));
  t = await setup({ BACKUP_STATUS_FILE: join(dir, "status.json"), UPLOAD_DIR: dir });
});
afterEach(() => t.close());

describe("Systemstatus", () => {
  it("meldet fehlende Sicherung, fehlgeschlagene Jobs und lässt sie erneut versuchen", async () => {
    await t.login();
    const jid = newId();
    await t.db.insert(schema.jobs).values({ id: jid, type: "webhook", payload: {}, status: "failed", attempts: 8, lastError: "HTTP 500" });
    let s = await body(await t.req("/v1/system/status"));
    expect(s.backup).toBeNull();
    expect(s.jobs.failed7d).toBe(1);
    expect(s.jobs.failed[0]).toMatchObject({ id: jid, lastError: "HTTP 500" });
    expect(s.warnings.join(" ")).toMatch(/Keine Sicherung/);
    expect(s.storage.disk.totalBytes).toBeGreaterThan(0);

    await writeFile(join(dir, "status.json"), JSON.stringify({ ok: true, at: new Date().toISOString(), file: "fobu-x.dump", size: 1234 }));
    expect((await t.req(`/v1/system/jobs/${jid}/retry`, { method: "POST", json: {} })).status).toBe(200);
    s = await body(await t.req("/v1/system/status"));
    expect(s.backup).toMatchObject({ ok: true, ageHours: 0 });
    expect(s.jobs.failed7d).toBe(0);
    expect((await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, jid)))[0]!.status).toBe("pending");
  });
});

describe("DSGVO-Auskunft", () => {
  it("findet, exportiert und löscht alles zu einer Adresse – formularübergreifend", async () => {
    await t.login();
    const a = (vorname: string, email: string) => ({ f_vorname: vorname, f_nachname: "T", f_geburt: "2013-04-02", f_email: email, f_telefon: "06271 12345", f_termin: "c_sa", f_laptop: true, f_foto: true, f_datenschutz: true });
    const { versionId } = await body(await t.req("/v1/public/forms/workshop"));
    const ada = await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: a("Ada", "Ada@Example.de") } }));
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: a("Ben", "ben@example.de") } });
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "workshop")!.id;
    await t.req(`/v1/forms/${id}/submissions/${ada.submissionId}/notes`, { method: "POST", json: { text: "Rückruf erledigt" } });
    await t.req(`/v1/forms/${id}/invitees`, { method: "POST", json: { text: "ada@example.de" } });
    // Zweites Formular mit derselben Adresse
    const other = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Zweites", definition: { ...workshop, title: "Zweites" } } }));
    const v2 = (await body(await t.req(`/v1/forms/${other.id}/publish`, { method: "POST", json: {} }))).versionId;
    await t.req(`/v1/public/versions/${v2}/submissions`, { method: "POST", json: { answers: a("Ada", "ada@example.de") } });

    const found = await body(await t.req("/v1/privacy/search?email=ADA@example.de"));
    expect(found.submissions.map((s: { formTitle: string }) => s.formTitle).sort()).toEqual(["Anmeldung Robotik-Workshop", "Zweites"]);
    expect(found.invitations).toHaveLength(1);

    const exp = await t.req("/v1/privacy/export?email=ada@example.de");
    expect(exp.headers.get("content-disposition")).toContain("auskunft-ada-example-de");
    const data = await body(exp);
    expect(data.antworten).toHaveLength(2);
    expect(data.antworten[0].angaben.find((x: { frage: string }) => x.frage === "Vorname").antwort).toBe("Ada");
    expect(data.antworten.flatMap((x: { interneNotizen: Array<{ text: string }> }) => x.interneNotizen.map((n) => n.text))).toEqual(["Rückruf erledigt"]);

    expect((await t.req("/v1/privacy/delete", { method: "POST", json: { email: "ada@example.de", confirm: "falsch" } })).status).toBe(400);
    const del = await body(await t.req("/v1/privacy/delete", { method: "POST", json: { email: "ada@example.de", confirm: "ada@example.de" } }));
    expect(del).toMatchObject({ ok: true, submissions: 2, invitations: 1 });
    expect((await body(await t.req("/v1/privacy/search?email=ada@example.de"))).submissions).toHaveLength(0);
    expect((await body(await t.req("/v1/privacy/search?email=ben@example.de"))).submissions).toHaveLength(1);
  });
});
