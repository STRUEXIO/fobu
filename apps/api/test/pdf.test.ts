import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { FormDefinition } from "@fobu/schema";
import { submissionPdf } from "../src/pdf";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

// 1×1-PNG als „Unterschrift“
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

const def = FormDefinition.parse({
  schemaVersion: 1,
  title: "Anmeldung für Größere Übungen – äöüß",
  pages: [
    {
      id: "p1",
      title: "Über dich",
      blocks: [
        { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
        { id: "f_text", type: "long_text", key: "text", label: "Anmerkungen" },
        { id: "f_kinder", type: "group", key: "kinder", label: "Kinder", itemLabel: "Kind", fields: [{ id: "k_n", type: "short_text", key: "n", label: "Vorname" }] },
        { id: "f_sig", type: "signature", key: "sig", label: "Unterschrift" },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Danke" }],
});

describe("PDF-Antwortkopie", () => {
  it("bettet Umlaute, Gruppen, lange Texte (mehrseitig) und die Unterschrift ein", async () => {
    const bytes = await submissionPdf({
      def,
      sub: {
        id: "sub_1",
        createdAt: new Date("2026-10-08T10:00:00Z"),
        status: "confirmed",
        answers: { f_name: "Jürgen Weiß", f_text: "Ein sehr langer Text mit Umlauten äöü. ".repeat(400), f_kinder: [{ k_n: "Mia" }, { k_n: "Zoë" }], f_sig: [{ fileId: "f1", name: "unterschrift.png", size: 70, mimeType: "image/png" }] },
        other: {},
        hidden: {},
        variables: {},
      },
      template: { title: "Teilnahmebestätigung für {{field:name}}", intro: "# Hallo {{field:name}}\n\nDu bist **angemeldet**.\n\n- Termin: Samstag\n- Ort: Labor" },
      loadFile: async () => PNG,
    });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
    expect(doc.getTitle()).toBe("Teilnahmebestätigung für Jürgen Weiß");
  });
});

describe("PDF über die API und als Anhang", () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    t = await setup();
    await t.login();
  });
  afterEach(() => t.close());

  it("liefert das PDF fürs Team und hängt es an die Bestätigung", async () => {
    const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "PDF-Test" } }));
    const detail = await body(await t.req(`/v1/forms/${created.id}`));
    const [nameId, emailId] = detail.draft.pages[0].blocks.map((b: { id: string }) => b.id);
    await t.req(`/v1/forms/${created.id}/automations`, {
      method: "PUT",
      json: { confirmation: { enabled: true, emailFieldId: emailId, pdf: { enabled: true, title: "Bestätigung für {{field:name}}", intro: "Danke!", fileName: "Bestaetigung" } } },
    });
    const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
    const sub = await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [nameId]: "Ada", [emailId]: "ada@example.de" } } }));

    const res = await t.req(`/v1/forms/${created.id}/submissions/${sub.submissionId}/pdf`);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain("PDF-Test-");
    expect(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");

    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, storage: t.storage });
    const mail = t.mailer.sent.find((m) => m.to === "ada@example.de")!;
    const att = mail.attachments!.find((a) => a.contentType === "application/pdf")!;
    expect(att.filename).toMatch(/^Bestaetigung-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(Buffer.from(att.content, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(Buffer.from(att.content, "base64"));
    expect(doc.getTitle()).toBe("Bestätigung für Ada");
  });
});
