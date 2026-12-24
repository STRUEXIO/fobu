import { afterEach, describe, expect, it } from "vitest";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

const CSV = "Ort\nEberbach\nHeidelberg\n";

async function form() {
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
  await t.login();
  const src = await body(await t.req("/v1/data-sources", { method: "POST", json: { name: "Orte", csv: CSV } }));
  const definition = {
    schemaVersion: 1,
    title: "Ferienprogramm",
    settings: { selfEditDays: 14 },
    pages: [
      {
        id: "p1",
        blocks: [
          { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
          { id: "f_mail", type: "email", key: "email", label: "E-Mail", required: true, selfEdit: "readonly" },
          { id: "f_kurs", type: "single_choice", key: "kurs", label: "Kurs", required: true, selfEdit: "readonly", choices: [{ id: "robo", label: "Robotik" }, { id: "code", label: "Coding" }] },
          { id: "f_intern", type: "short_text", key: "intern", label: "Interne Kennung", selfEdit: "hidden" },
          { id: "f_ort", type: "lookup", key: "ort", label: "Abholort", source: { sourceId: src.id, valueColumn: "Ort" } },
          { id: "f_bild", type: "file_upload", key: "bild", label: "Foto", selfEdit: "hidden" },
          { id: "f_ok", type: "consent", key: "ok", label: "Einwilligung", consentText: "Ich bin einverstanden.", required: true },
        ],
      },
    ],
    endings: [{ id: "e1", title: "Danke" }],
  };
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Ferien", definition } }));
  await t.req(`/v1/forms/${created.id}/automations`, { method: "PUT", json: { confirmation: { enabled: true, emailFieldId: "f_mail", allowCancel: true } } });
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const res = await body(
    await t.req(`/v1/public/versions/${versionId}/submissions`, {
      method: "POST",
      json: { answers: { f_name: "Mia", f_mail: "eltern@example.org", f_kurs: "robo", f_intern: "K-17 *geheim*", f_ort: "Eberbach", f_ok: true } },
    }),
  );
  await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
  const token = /verwalten#([A-Za-z0-9_-]+)/.exec(t.mailer.sent.at(-1)!.text)![1]!;
  return { id: created.id as string, sid: res.submissionId as string, token };
}

describe("Feldfreigaben für die Selbstbearbeitung", () => {
  it("zeigt nur Erlaubtes, ändert nur Freigegebenes", async () => {
    const f = await form();
    const view = await body(await t.req(`/v1/public/manage/${f.token}`));
    expect(view.editable).toBe(true);

    // Ausgeblendet: weder in der Übersicht noch im Formular noch in den Angaben.
    expect(view.items.map((i: { label: string }) => i.label)).not.toContain("Interne Kennung");
    expect(view.answers.f_intern).toBeUndefined();
    const blocks = view.definition.pages[0].blocks as Array<{ id: string; type: string; text?: string }>;
    expect(blocks.map((b) => b.id)).toEqual(["f_name", "ro_f_mail", "ro_f_kurs", "f_ort", "ro_f_ok"]);
    // Nur anzeigen: als Text mit gespeichertem Wert; Platzhalter-Syntax im Wert wird nicht ausgewertet.
    expect(blocks.find((b) => b.id === "ro_f_kurs")!.text).toBe("**Kurs**\nRobotik");
    expect(blocks.find((b) => b.id === "ro_f_ok")).toMatchObject({ type: "paragraph" });

    // Gesperrte Angabe ändern: klare Ablehnung am Feld.
    const locked = await t.req(`/v1/public/manage/${f.token}/edit`, { method: "POST", json: { answers: { ...view.answers, f_kurs: "code" }, revision: view.revision } });
    expect(locked.status).toBe(409);
    expect((await body(locked)).errors.f_kurs[0].code).toBe("self_edit_locked");
    // Ausgeblendete Angaben kennt der Browser nicht – mitgeschickte Werte werden verworfen, Freigegebenes gespeichert.
    const edit = await t.req(`/v1/public/manage/${f.token}/edit`, {
      method: "POST",
      json: { answers: { ...view.answers, f_name: "Mia K.", f_intern: "manipuliert", f_ort: "Heidelberg" }, revision: view.revision },
    });
    expect(edit.status).toBe(200);
    const d = await body(await t.req(`/v1/forms/${f.id}/submissions/${f.sid}`));
    expect(d.submission.answers).toMatchObject({ f_name: "Mia K.", f_kurs: "robo", f_mail: "eltern@example.org", f_intern: "K-17 *geheim*", f_ort: "Heidelberg", f_ok: true });
    expect(Object.keys(d.edits.at(-1).changes).sort()).toEqual(["f_name", "f_ort"]);

    // Nachschlagefeld: nur Werte aus der Quelle (auch beim Ändern).
    const v2 = await body(await t.req(`/v1/public/manage/${f.token}`));
    const bad = await t.req(`/v1/public/manage/${f.token}/edit`, { method: "POST", json: { answers: { ...v2.answers, f_ort: "Atlantis" }, revision: v2.revision } });
    expect(bad.status).toBe(422);

    // Upload für ausgeblendetes Feld: abgelehnt.
    const fd = new FormData();
    fd.set("fieldId", "f_bild");
    fd.set("file", new File(["x"], "a.png", { type: "image/png" }));
    expect((await t.req(`/v1/public/manage/${f.token}/uploads`, { method: "POST", body: fd })).status).toBe(403);
  });

  it("Team ändert weiter alles; Nachschlagefeld wird geprüft", async () => {
    const f = await form();
    const d = await body(await t.req(`/v1/forms/${f.id}/submissions/${f.sid}`));
    expect((await t.req(`/v1/forms/${f.id}/submissions/${f.sid}`, { method: "PATCH", json: { answers: { f_kurs: "code", f_intern: "K-18" }, revision: d.submission.revision } })).status).toBe(200);
    expect((await t.req(`/v1/forms/${f.id}/submissions/${f.sid}`, { method: "PATCH", json: { answers: { f_ort: "Atlantis" } } })).status).toBe(422);
    expect((await t.req(`/v1/forms/${f.id}/submissions/${f.sid}`, { method: "PATCH", json: { answers: { f_ort: "Heidelberg" } } })).status).toBe(200);
  });
});
