import { describe, it, expect } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { formatMoney } from "@fobu/engine";
import { PDFDocument } from "pdf-lib";
import { withLanguage, uiRegion, uiText } from "../src/uiLanguage";
import { confirmationMail, emailCodeMail } from "../src/emails";
import { documentText, submissionPdf } from "../src/pdf";

const def = FormDefinition.parse({
  schemaVersion: 1, title: "Test", settings: { language: "de", languages: ["en"] },
  pages: [{ id: "p1", blocks: [{ id: "attend", type: "yes_no", key: "present", label: "Teilnahme" }] }],
  endings: [{ id: "e1", title: "Danke" }],
  translations: { en: { title: "Attendance", "block.attend.label": "Participating" } },
});
const sub = { id: "demo", createdAt: new Date("2026-03-19T13:00:00Z"), status: "confirmed",
  answers: { attend: true }, hidden: {}, other: {}, variables: {} };

describe("language boundaries", () => {
  it("isolates concurrent requests even across awaits", async () => {
    const run = (lang: string) => withLanguage(lang, async () => {
      await new Promise(resolve => setTimeout(resolve, 5));
      return [uiRegion(), uiText("Eingereicht am"), formatMoney(12345)];
    });
    const [en, de] = await Promise.all([run("en-GB,en;q=0.9"), run("de-AT")]);
    expect(en).toEqual(["en-GB", "Submitted on", "€123.45"]);
    expect(de).toEqual(["de-DE", "Eingereicht am", expect.stringContaining("123,45")]);
    expect(uiRegion()).toBe("de-DE");
  });
  it("uses the participant language for email, not the current request", () => {
    const to = "test@example.org";
    const mail = withLanguage("de", () => confirmationMail({
      def, sub, to, lang: "en", subject: "Workshop", body: "Thanks", includeAnswers: true,
    }));
    expect(mail.html).toContain('lang="en"');
    expect(mail.text).toContain("Yes");
    expect(withLanguage("en", () => emailCodeMail({ def, to, lang: "de", code: "123456" })).html).toContain('lang="de"');
  });
  it("renders a readable English PDF and regional document dates", async () => {
    expect(withLanguage("en", () => documentText("{{doc:date}}", { date: sub.createdAt }))).toContain("March");
    const pdf = await PDFDocument.load(await submissionPdf({ def, sub, lang: "en" }));
    expect(pdf.getPageCount()).toBeGreaterThan(0);
    expect(pdf.getTitle()).toContain("Attendance");
  });
});

import { parseQuestionText } from "../src/import/text";
import { specToDefinition } from "../src/ai/generate";
import { applyOperations } from "../src/ai/edit";

it("keeps English import structure, defaults and feedback", () => withLanguage("en", () => {
  const { spec, warnings } = parseQuestionText("- Orphan\nPhone number\nSignature (signature)\nBirthday\nComments");
  expect(warnings[0]).toContain("Skipped option");
  const imported = specToDefinition(spec);
  expect(imported.settings.language).toBe("en");
  expect(imported.title).toBe("Imported form");
  expect(imported.endings[0]?.title).toBe("Thank you!");
  expect(imported.pages[0]?.blocks.map(b => b.type)).toEqual(["phone", "signature", "date", "long_text"]);
  expect(applyOperations(imported, []).applied).toEqual([]);
}));

import { buildRow, defaultMapping, withIdColumn } from "../src/integrations";

it("preserves existing spreadsheet targets while localising new ones", () => {
  const form = FormDefinition.parse({ ...def, settings: { ...def.settings, language: "en" } });
  const targets = withLanguage("en", () => defaultMapping(form, "excel"));
  expect(targets.at(-1)?.target).toBe("Response ID");
  const mapping = [{ source: "meta:id", target: "Antwort-ID" }, { source: "meta:status", target: "Status" }];
  expect(withLanguage("en", () => withIdColumn("excel", mapping))).toEqual(mapping);
  expect(buildRow(form, { ...sub, status: "confirmed", hidden: {}, variables: {} }, mapping)).toMatchObject({ Status: "Confirmed", "Antwort-ID": sub.id });
});
