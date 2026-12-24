import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiClient, ToolCall } from "../src/ai/client";
import { createAiClient } from "../src/ai/client";
import { type FormSpec, specToDefinition } from "../src/ai/generate";
import { redact } from "../src/ai/summarize";
import { loadConfig } from "../src/config";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

const spec: FormSpec = {
  title: "Anmeldung MINT-Ferienkurs",
  description: "Drei Tage Tüfteln im Labor.",
  mode: "classic",
  pages: [
    {
      title: "Wer kommt?",
      fields: [
        { type: "short_text", label: "Vorname", required: true },
        { type: "short_text", label: "Vorname", required: true }, // doppelter Key → eindeutig machen
        { type: "email", label: "E-Mail der Eltern", required: true },
      ],
    },
    {
      title: "Termin",
      fields: [
        { type: "single_choice", label: "Welche Woche?", required: true, waitlist: true, choices: [{ label: "Woche 1", capacity: 12, startsAt: "2026-08-03T09:00", endsAt: "2026-08-07T15:00" }, { label: "Woche 2", capacity: 12, startsAt: "kaputt" }] },
        { type: "matrix", label: "Vorkenntnisse", choices: [{ label: "Löten" }], columns: ["keine", "etwas", "viel"] },
        { type: "matrix", label: "Kaputte Matrix", choices: [{ label: "x" }], columns: ["nur eine"] }, // wird ausgelassen
        { type: "rating", label: "Wie neugierig bist du?", max: 99 },
        { type: "consent", label: "Datenschutz", consentText: "Ich willige in die Verarbeitung ein." },
      ],
    },
  ],
  ending: { title: "Danke für deine Anmeldung!" },
};

describe("Formular aus Beschreibung", () => {
  it("macht aus der KI-Spezifikation eine gültige Definition und repariert Unsinn", () => {
    const def = specToDefinition(spec);
    const blocks = def.pages.flatMap((p) => p.blocks) as Array<Record<string, unknown>>;
    expect(blocks[0]).toMatchObject({ type: "paragraph", text: "Drei Tage Tüfteln im Labor." });
    const keys = blocks.filter((b) => "key" in b).map((b) => b.key);
    expect(keys).toEqual(["vorname", "vorname_2", "e_mail_der_eltern", "welche_woche", "vorkenntnisse", "wie_neugierig_bist_du", "datenschutz"]);
    const termin = blocks.find((b) => b.key === "welche_woche") as { waitlist: boolean; choices: Array<Record<string, unknown>> };
    expect(termin.waitlist).toBe(true);
    expect(termin.choices[0]).toMatchObject({ capacity: 12, startsAt: "2026-08-03T09:00", endsAt: "2026-08-07T15:00" });
    expect(termin.choices[1]!.startsAt).toBeUndefined();
    expect(blocks.find((b) => b.key === "wie_neugierig_bist_du")).toMatchObject({ max: 10 });
    expect(blocks.find((b) => b.key === "datenschutz")).toMatchObject({ required: true });
    expect(blocks.some((b) => b.label === "Kaputte Matrix")).toBe(false);
  });
});

describe("Schwärzen", () => {
  it("entfernt Kontaktdaten vor dem Versand an die KI", () => {
    expect(redact("Schreibt mir an ada@example.de oder ruft 0151 2345 6789 an, Infos auf https://x.de/a")).toBe("Schreibt mir an [E-Mail] oder ruft [Nummer] an, Infos auf [Link]");
    expect(redact("Kurs war 2 mal toll")).toBe("Kurs war 2 mal toll");
  });
});

describe("KI-Client", () => {
  afterEach(() => vi.restoreAllMocks());
  it("schickt den Schlüssel nur an Anthropic und erzwingt das Werkzeug", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: "tool_use", name: "t", input: { ok: 1 } }], stop_reason: "tool_use" }), { status: 200 }));
    const ai = createAiClient(loadConfig({ DATABASE_URL: "x", SESSION_SECRET: "s".repeat(32), ANTHROPIC_API_KEY: "sk-test-geheim", AI_MODEL: "m" }), fetchMock as unknown as typeof fetch);
    expect(await ai.tool({ system: "s", user: "u", toolName: "t", description: "d", schema: { type: "object" } })).toEqual({ ok: 1 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("sk-test-geheim");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "m", tool_choice: { type: "tool", name: "t" } });
  });
  it("meldet Fehler ohne Schlüssel oder Rohantwort", async () => {
    const fetchMock = vi.fn(async () => new Response('{"error":{"type":"authentication_error","message":"invalid x-api-key sk-test-geheim"}}', { status: 401 }));
    const ai = createAiClient(loadConfig({ DATABASE_URL: "x", SESSION_SECRET: "s".repeat(32), ANTHROPIC_API_KEY: "sk-test-geheim" }), fetchMock as unknown as typeof fetch);
    await expect(ai.tool({ system: "s", user: "u", toolName: "t", description: "d", schema: {} })).rejects.toThrow("KI-Schlüssel ungültig");
  });
});

describe("KI-Routen", () => {
  let t: Awaited<ReturnType<typeof setup>>;
  afterEach(() => t.close());

  it("sind ohne Schlüssel abgeschaltet", async () => {
    t = await setup();
    await t.login();
    expect(await body(await t.req("/v1/ai/status"))).toEqual({ enabled: false });
    expect((await t.req("/v1/ai/forms", { method: "POST", json: { prompt: "Anmeldung für einen Kurs mit drei Terminen" } })).status).toBe(503);
  });

  it("erzeugen Entwürfe und fassen Freitexte zusammen – mit geschwärzten Daten und geprüften Zitaten", async () => {
    const calls: ToolCall[] = [];
    const fake: AiClient = {
      enabled: true,
      async tool<T>(call: ToolCall) {
        calls.push(call);
        if (call.toolName === "formular_anlegen") return spec as T;
        return {
          overview: "Viele wünschen sich längere Pausen.",
          themes: [{ title: "Pausen", description: "Pausen zu kurz", count: 99, tone: "negativ", quotes: ["Pausen waren zu kurz", "frei erfunden"] }],
        } as T;
      },
    };
    t = await setup({}, { ai: fake });
    await t.login();
    const gen = await body(await t.req("/v1/ai/forms", { method: "POST", json: { prompt: "Anmeldung für den MINT-Ferienkurs, zwei Wochen à 12 Plätze" } }));
    expect(gen.definition.title).toBe("Anmeldung MINT-Ferienkurs");
    expect(Array.isArray(gen.issues)).toBe(true);
    expect(calls[0]!.user).toContain("zwei Wochen à 12 Plätze");

    const { versionId } = await body(await t.req("/v1/public/forms/feedback"));
    for (const k of ["Pausen waren zu kurz", "Mehr Pausen, Kontakt: ada@example.de"]) {
      await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { f_nps: 3, f_rating: 3, f_tempo: 3, f_wieder: "c_ja", f_kritik: k } } });
    }
    const id = ((await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>).find((f) => f.slug === "feedback")!.id;
    const sum = await body(await t.req(`/v1/forms/${id}/ai/summarize`, { method: "POST", json: { fieldId: "f_kritik" } }));
    expect(sum).toMatchObject({ analysed: 2, total: 2, overview: "Viele wünschen sich längere Pausen." });
    expect(sum.themes[0]).toMatchObject({ count: 2, quotes: ["Pausen waren zu kurz"] });
    expect(calls[1]!.user).toContain("[E-Mail]");
    expect(calls[1]!.user).not.toContain("ada@example.de");
    expect((await t.req(`/v1/forms/${id}/ai/summarize`, { method: "POST", json: { fieldId: "f_nps" } })).status).toBe(400);
  });
});
