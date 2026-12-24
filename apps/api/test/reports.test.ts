import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { processDueJobs } from "../src/jobs";
import { berlinParts, highlights, lastPeriod, scheduleReports } from "../src/reports";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

describe("Zeiträume", () => {
  it("berechnet Vormonat und Vorwoche in Berliner Zeit", () => {
    // 1. Oktober 2026, 00:30 Berlin = 30.09. 22:30 UTC
    const now = new Date("2026-09-30T22:30:00Z");
    expect(berlinParts(now)).toMatchObject({ y: 2026, m: 10, d: 1, hour: 0, weekday: 4 });
    expect(lastPeriod("monthly", now)).toMatchObject({ from: "2026-09-01", to: "2026-09-30", label: "September 2026", prevFrom: "2026-08-01", prevTo: "2026-08-31" });
    expect(lastPeriod("monthly", new Date("2026-01-05T10:00:00Z"))).toMatchObject({ from: "2025-12-01", to: "2025-12-31", prevFrom: "2025-11-01" });
    // Mittwoch 7.10.2026 → Vorwoche Mo 28.9. – So 4.10.
    expect(lastPeriod("weekly", new Date("2026-10-07T10:00:00Z"))).toMatchObject({ from: "2026-09-28", to: "2026-10-04", label: "Woche 28.09.–04.10.", prevFrom: "2026-09-21" });
  });
});

describe("Berichte", () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" });
  });
  afterEach(() => t.close());

  it("plant fällige Berichte genau einmal und verschickt sie mit Kennzahlen", async () => {
    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    for (const nps of [10, 9, 4]) {
      await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { f_nps: nps, f_rating: 5, f_tempo: 3, f_wieder: "c_ja" } } });
    }
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    await t.req(`/v1/forms/${id}/automations`, { method: "PUT", json: { report: { enabled: true, to: ["vorstand@example.de"], frequency: "monthly" } } });

    // Antworten auf den Vormonat datieren
    const now = new Date();
    const p = berlinParts(now);
    const lastMonth = new Date(Date.UTC(p.y, p.m - 2, 15, 10));
    await t.db.update(schema.submissions).set({ createdAt: lastMonth }).where(eq(schema.submissions.formId, id));

    const at7 = new Date(Date.UTC(p.y, p.m - 1, 1, 6, 30)); // 1. des Monats, 7:30/8:30 Berlin
    expect(await scheduleReports(t.db, new Date(Date.UTC(p.y, p.m - 1, 1, 3)))).toBe(0); // vor 7 Uhr
    expect(await scheduleReports(t.db, at7)).toBe(1);
    expect(await scheduleReports(t.db, new Date(at7.getTime() + 3600_000))).toBe(0); // schon verschickt

    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
    const mail = t.mailer.sent.find((m) => m.to.includes("vorstand@example.de"))!;
    expect(mail.subject).toMatch(/: 3 Antworten – Wie war dein Kurs\?$/);
    expect(mail.text).toContain("NPS +33");
    expect(mail.text).toContain("https://fobu.example/app/forms/");
  });

  it("schickt einen Probebericht an mich, wenn niemand eingetragen ist", async () => {
    await t.login();
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    const res = await body(await t.req(`/v1/forms/${id}/report/test`, { method: "POST", json: {} }));
    expect(res.to).toEqual(["admin@test.de"]);
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });
    expect(t.mailer.sent[0]!.subject).toMatch(/^Letzte 30 Tage: 0 Antworten/);
  });
});

describe("Kernaussagen", () => {
  it("fasst Auswahl, Skala und Freitext kurz zusammen", () => {
    const h = highlights({
      total: 2,
      perDay: [],
      hidden: [],
      fields: [
        { kind: "choice", fieldId: "a", key: "a", label: "Rolle", type: "single_choice", answered: 2, multiple: false, otherTexts: [], rows: [{ id: "x", label: "Lehrkraft", count: 2, share: 1 }, { id: "y", label: "Eltern", count: 0, share: 0 }] },
        { kind: "scale", fieldId: "b", key: "b", label: "Zufriedenheit", type: "rating", answered: 2, rows: [{ id: "1", label: "1", count: 0, share: 0 }, { id: "5", label: "5", count: 2, share: 1 }], stats: { mean: 4.5, median: 4.5, min: 4, max: 5 } },
      ],
    });
    expect(h).toEqual([
      { label: "Rolle", text: "Lehrkraft 100 %" },
      { label: "Zufriedenheit", text: "Ø 4,5 von 5" },
    ]);
  });
});
