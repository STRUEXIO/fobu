import { afterEach, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { DocumentTemplate, FormDefinition } from "@fobu/schema";
import { documentPdf, documentText } from "../src/pdf";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();
let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

const def = FormDefinition.parse({
  schemaVersion: 1,
  title: "Workshop",
  pages: [{ id: "p1", blocks: [{ id: "f_name", type: "short_text", key: "name", label: "Name" }] }],
  endings: [{ id: "e1", title: "Danke" }],
});
const sub = { id: "s1", createdAt: new Date("2026-10-01T10:00:00Z"), status: "confirmed", answers: { f_name: "Jürgen Weiß" }, other: {}, hidden: {}, variables: {} };

describe("Dokumentvorlagen (PDF)", () => {
  it("Platzhalter des Dokuments", () => {
    expect(documentText("Nr. {{doc:number}} vom {{doc:date}} über {{doc:amount}}", { number: "RE-7", date: new Date("2026-10-01T10:00:00Z"), amount: "25,00 €" })).toBe("Nr. RE-7 vom 1. Oktober 2026 über 25,00 €");
  });

  it("Bescheinigung und Rechnung lassen sich erzeugen (Umlaute, Positionen, lange Texte)", async () => {
    const cert = DocumentTemplate.parse({ id: "d1", name: "Teilnahmebescheinigung", kind: "certificate", title: "Bescheinigung für {{field:name}}", body: "hat am Workshop teilgenommen.", signer: "Ada Muster, Kursleitung", footer: "Verein e. V. · Musterstraße 1" });
    const c = await PDFDocument.load(await documentPdf({ def, sub, template: cert }));
    expect(c.getTitle()).toBe("Bescheinigung für Jürgen Weiß");
    expect(c.getPageCount()).toBe(1);

    const inv = DocumentTemplate.parse({ id: "d2", name: "Rechnung", kind: "invoice", title: "Rechnung {{doc:number}}", body: "Vielen Dank! ".repeat(300), recipient: "{{field:name}}\nMusterweg 2", sender: "Verein e. V.\nMusterstraße 1" });
    const lines = Array.from({ length: 40 }, (_, i) => ({ id: `l${i}`, label: `Position ${i + 1} mit längerer Bezeichnung`, unitCents: 1250, quantity: 2, totalCents: 2500 }));
    const i = await PDFDocument.load(await documentPdf({ def, sub, template: inv, number: "RE-2026-0001", payment: { lines, amountCents: 100_000, currency: "EUR", status: "paid", paidAt: new Date() } }));
    expect(i.getTitle()).toBe("Rechnung RE-2026-0001");
    expect(i.getPageCount()).toBeGreaterThan(1);
  });

  it("Rechnung mit laufender Nummer: einmal vergeben, nie doppelt, als Anhang, Sammel-PDF und Vorschau", async () => {
    t = await setup();
    await t.login();
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Sommercamp" } }));
    const { draft } = await body(await t.req(`/v1/forms/${created.id}`));
    const [nameId, emailId] = draft.pages[0].blocks.map((b: { id: string }) => b.id);
    draft.payment = { enabled: true, description: "Sommercamp", methods: ["transfer"], items: [{ id: "i1", label: "Teilnahme", price: 25 }], transfer: { holder: "Verein e. V.", iban: "DE89370400440532013000", dueDays: 10 } };
    await t.req(`/v1/forms/${created.id}`, { method: "PUT", json: { draft } });
    const name = draft.pages[0].blocks[0].key;
    const saved = await t.req(`/v1/forms/${created.id}/automations`, {
      method: "PUT",
      json: {
        confirmation: { enabled: true, emailFieldId: emailId },
        documents: [
          { id: "inv", name: "Rechnung", kind: "invoice", title: "Rechnung {{doc:number}}", numbering: { enabled: true, prefix: "RE-2026-", start: 1 }, attachToConfirmation: true, recipient: `{{field:${name}}}` },
          { id: "cert", name: "Bescheinigung", kind: "certificate", body: "Teilnahme bestätigt.", when: { type: "comparison", left: { kind: "field", fieldId: nameId }, operator: "equals", right: { kind: "value", value: "Ada" } } },
        ],
      },
    });
    expect(saved.status).toBe(200);
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const submit = async (n: string, mail: string) => (await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [nameId]: n, [emailId]: mail } } }))).submissionId as string;
    const ada = await submit("Ada", "ada@example.de");
    const ben = await submit("Ben", "ben@example.de");

    // Anhang an der Bestätigung, Nummern in Eingangsreihenfolge
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, storage: t.storage });
    const att = t.mailer.sent.find((m) => m.to === "ada@example.de")!.attachments!.find((a) => a.filename.startsWith("Rechnung"))!;
    expect(att.filename).toMatch(/^Rechnung-RE-2026-0001-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect((await PDFDocument.load(Buffer.from(att.content, "base64"))).getTitle()).toBe("Rechnung RE-2026-0001");

    const list = async (sid: string) => body(await t.req(`/v1/forms/${created.id}/submissions/${sid}/documents`));
    expect(await list(ada)).toEqual([
      { id: "inv", name: "Rechnung", kind: "invoice", number: "RE-2026-0001" },
      { id: "cert", name: "Bescheinigung", kind: "certificate", number: null },
    ]);
    expect(await list(ben)).toEqual([{ id: "inv", name: "Rechnung", kind: "invoice", number: "RE-2026-0002" }]);

    // Erneuter Abruf: gleiche Nummer
    const again = await t.req(`/v1/forms/${created.id}/submissions/${ada}/documents/inv`);
    expect(again.headers.get("content-disposition")).toContain("Rechnung-RE-2026-0001");
    // Bedingung trifft nicht zu
    expect((await t.req(`/v1/forms/${created.id}/submissions/${ben}/documents/cert`)).status).toBe(409);

    // Gelöschte Antwort: Nummer bleibt verbraucht
    await t.req(`/v1/forms/${created.id}/submissions/${ben}`, { method: "DELETE" });
    const cleo = await submit("Cleo", "cleo@example.de");
    await t.req(`/v1/forms/${created.id}/submissions/${cleo}/documents/inv`);
    expect((await list(cleo))[0].number).toBe("RE-2026-0003");

    // Sammel-PDF
    const batch = await t.req(`/v1/forms/${created.id}/documents/inv/batch`, { method: "POST", json: { ids: [ada, cleo, "gibt-es-nicht"] } });
    expect(batch.status).toBe(200);
    expect((await PDFDocument.load(new Uint8Array(await batch.arrayBuffer()))).getPageCount()).toBe(2);
    expect((await t.req(`/v1/forms/${created.id}/documents/cert/batch`, { method: "POST", json: { ids: [cleo] } })).status).toBe(409);

    // Vorschau einer ungespeicherten Vorlage – vergibt keine Nummer
    const preview = await t.req(`/v1/forms/${created.id}/documents/preview`, { method: "POST", json: { template: { id: "neu", name: "Quittung", kind: "invoice", numbering: { enabled: true, prefix: "Q-", start: 100 } } } });
    expect(preview.headers.get("content-disposition")).toMatch(/^inline/);
    expect((await PDFDocument.load(new Uint8Array(await preview.arrayBuffer()))).getTitle()).toBe("Rechnung");
    expect((await t.req(`/v1/forms/${created.id}/documents/preview`, { method: "POST", json: { template: { id: "x" } } })).status).toBe(422);
  });
});
