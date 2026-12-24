import { afterEach, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { processDueJobs } from "../src/jobs";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

/** Abgefangener HTTP-Verkehr der Verbindungen. */
function fakeFetch(handler: (url: string, init: RequestInit) => { status?: number; json?: unknown }) {
  const calls: Array<{ url: string; method: string; body: string; headers: Record<string, string> }> = [];
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    calls.push({ url, method: init.method ?? "GET", body: typeof init.body === "string" ? init.body : init.body ? String(init.body) : "", headers });
    const r = handler(url, init);
    return new Response(r.json === undefined ? "" : JSON.stringify(r.json), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}

/**
 * Google-Sheets-Testdouble mit echtem Zustand: Kopfzeile, Spalten lesen, anhängen, Zeile überschreiben.
 * `dropAfterWrite`: der Schreibvorgang gelingt, die Antwort geht aber verloren (Bestätigungsverlust).
 */
export function sheetSim() {
  const rows: string[][] = [];
  const state = { dropAfterWrite: 0 };
  const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const handle = (url: string, init: RequestInit): { status?: number; json?: unknown } => {
    const u = decodeURIComponent(url);
    if (u.includes("oauth2.googleapis.com")) return { json: { access_token: "ya29.test", expires_in: 3600 } };
    const range = /!([A-Z]*\d*(?::[A-Z]*\d*)?)/.exec(u)?.[1] ?? "";
    if (u.includes(":append")) {
      rows.push(JSON.parse(String(init.body)).values[0]);
      if (state.dropAfterWrite > 0) {
        state.dropAfterWrite--;
        return { status: 503, json: { error: { message: "backend error" } } };
      }
      return { json: { updates: { updatedRange: `Leads!A${rows.length}` } } };
    }
    if (init.method === "PUT") {
      const n = Number(/^A(\d+)/.exec(range)?.[1] ?? 1);
      rows[n - 1] = JSON.parse(String(init.body)).values[0];
      return { json: {} };
    }
    if (range === "1:1") return { json: rows.length ? { values: [rows[0]] } : {} };
    const col = /^([A-Z]+):\1$/.exec(range);
    if (col) return { json: { values: rows.map((r) => [r[colIndex(col[1]!)] ?? ""]) } };
    return { status: 404, json: { error: { message: `unerwartet: ${u}` } } };
  };
  return { rows, state, handle };
}

let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());

async function formWith(t: Awaited<ReturnType<typeof setup>>) {
  await t.login();
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Leads" } }));
  const detail = await body(await t.req(`/v1/forms/${created.id}`));
  const [nameId, emailId] = detail.draft.pages[0].blocks.map((b: { id: string }) => b.id);
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const submit = (name: string, email: string) => t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [nameId]: name, [emailId]: email } } });
  return { id: created.id as string, submit };
}

describe("Google Sheets", () => {
  it("legt Kopfzeile an, hängt Zeilen an und protokolliert die Zustellung", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const sa = JSON.stringify({ client_email: "fobu@projekt.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
    const sheet = sheetSim();
    const fake = fakeFetch(sheet.handle);
    t = await setup({ GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(sa).toString("base64") }, { fetch: fake.f });
    const f = await formWith(t);
    const avail = await body(await t.req("/v1/integrations/available"));
    expect(avail.find((a: { type: string }) => a.type === "google_sheets")).toMatchObject({ ok: true, hint: expect.stringContaining("fobu@projekt") });

    const created = await body(await t.req(`/v1/forms/${f.id}/integrations`, { method: "POST", json: { type: "google_sheets", config: { spreadsheetId: "https://docs.google.com/spreadsheets/d/abc123XYZ/edit#gid=0", sheet: "Leads" } } }));
    expect(created.config.spreadsheetId).toBe("abc123XYZ");
    expect(created.config.mapping.map((m: { target: string }) => m.target)).toEqual(["Eingereicht am", "Wie heißt du?", "Deine E-Mail-Adresse", "Antwort-ID"]);

    await f.submit("Ada", "ada@example.de");
    await f.submit("Ben", "=HYPERLINK(\"x\")@example.de");
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: fake.f });

    const appends = fake.calls.filter((c) => c.url.includes(":append"));
    expect(appends).toHaveLength(2);
    expect(appends[0]!.url).toContain("valueInputOption=RAW"); // nie als Formel auswerten
    expect(appends[0]!.headers.authorization).toBe("Bearer ya29.test");
    expect(JSON.parse(appends[0]!.body).values[0].slice(1, 3)).toEqual(["Ada", "ada@example.de"]);
    expect(fake.calls.filter((c) => c.method === "PUT")).toHaveLength(1); // Kopfzeile nur einmal
    expect(sheet.rows).toHaveLength(3);
    expect(fake.calls.filter((c) => c.url.includes("oauth2")).length).toBe(1); // Token wird zwischengespeichert

    const deliveries = await body(await t.req(`/v1/forms/${f.id}/deliveries`));
    expect(deliveries.filter((d: { ok: boolean; kind: string }) => d.ok && d.kind === "integration")).toHaveLength(2);
  });

  it("ist ohne Dienstkonto nicht verfügbar", async () => {
    t = await setup();
    const f = await formWith(t);
    const res = await t.req(`/v1/forms/${f.id}/integrations`, { method: "POST", json: { type: "google_sheets", config: { spreadsheetId: "x" } } });
    expect(res.status).toBe(409);
  });
});

describe("CRM", () => {
  it("HubSpot: Kontakt per E-Mail anlegen, Token verschlüsselt und nie im Klartext ausgeliefert", async () => {
    const fake = fakeFetch((url) => (url.includes("batch/upsert") ? { json: { status: "COMPLETE" } } : { json: { results: [{ name: "email" }, { name: "firstname" }] } }));
    t = await setup({}, { fetch: fake.f });
    const f = await formWith(t);
    const created = await body(await t.req(`/v1/forms/${f.id}/integrations`, { method: "POST", json: { type: "hubspot", secret: ["test", "geheim", "0001234"].join("-") } }));
    expect(created.secretHint).toBe("••••1234");
    expect(JSON.stringify(created)).not.toContain("geheim");
    const [stored] = await t.db.select().from(schema.integrations).where(eq(schema.integrations.id, created.id));
    expect(stored!.secretEnc).not.toContain("geheim");
    // Startzuordnung: E-Mail-Feld → email, „Wie heißt du?“ ist kein Vorname → nur email
    expect(created.config.mapping).toEqual([{ source: "field:email", target: "email" }]);
    await t.req(`/v1/forms/${f.id}/integrations/${created.id}`, { method: "PUT", json: { config: { mapping: [{ source: "field:email", target: "email" }, { source: "field:name", target: "firstname" }] } } });

    const check = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/check`, { method: "POST", json: {} }));
    expect(check).toMatchObject({ ok: true, note: "Verbindung in Ordnung" });

    await f.submit("Ada", "Ada@Example.de");
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: fake.f });
    const call = fake.calls.find((c) => c.url.includes("batch/upsert"))!;
    expect(call.headers.authorization).toBe("Bearer test-geheim-0001234");
    expect(JSON.parse(call.body).inputs[0]).toEqual({ idProperty: "email", id: "ada@example.de", properties: { firstname: "Ada", email: "ada@example.de" } });
  });

  it("Brevo: Fehler werden protokolliert, wiederholt und lassen sich erneut anstoßen", async () => {
    let fail = true;
    const fake = fakeFetch(() => (fail ? { status: 401, json: { code: "unauthorized", message: "Key not found" } } : { status: 201, json: { id: 1 } }));
    t = await setup({}, { fetch: fake.f });
    const f = await formWith(t);
    const created = await body(await t.req(`/v1/forms/${f.id}/integrations`, { method: "POST", json: { type: "brevo", secret: "xkeysib-falsch", config: { listIds: [3] } } }));
    await f.submit("Ada", "ada@example.de");
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: fake.f });
    const [failed] = await body(await t.req(`/v1/forms/${f.id}/deliveries`));
    expect(failed).toMatchObject({ ok: false, statusCode: 401, target: "Brevo", error: expect.stringContaining("Key not found") });
    const [job] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.type, "integration"));
    expect(job!.status).toBe("pending"); // Backoff

    fail = false;
    await t.req(`/v1/forms/${f.id}/integrations/${created.id}`, { method: "PUT", json: { secret: "xkeysib-richtig" } });
    await t.req(`/v1/forms/${f.id}/deliveries/${failed.id}/retry`, { method: "POST", json: {} });
    await t.db.update(schema.jobs).set({ runAt: new Date() });
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: fake.f });
    const ok = fake.calls.filter((c) => c.headers["api-key"] === "xkeysib-richtig");
    expect(ok.length).toBeGreaterThanOrEqual(1);
    expect(JSON.parse(ok[0]!.body)).toMatchObject({ email: "ada@example.de", listIds: [3], updateEnabled: true });
  });

  it("Testantworten aus der Vorschau gehen nicht an Verbindungen", async () => {
    const fake = fakeFetch(() => ({ json: {} }));
    t = await setup({}, { fetch: fake.f });
    const f = await formWith(t);
    await t.req(`/v1/forms/${f.id}/integrations`, { method: "POST", json: { type: "brevo", secret: "k" } });
    const detail = await body(await t.req(`/v1/forms/${f.id}`));
    const [nameId, emailId] = detail.draft.pages[0].blocks.map((b: { id: string }) => b.id);
    await t.req(`/v1/forms/${f.id}/test-submissions`, { method: "POST", json: { answers: { [nameId]: "T", [emailId]: "t@example.de" } } });
    expect(await t.db.select().from(schema.jobs).where(eq(schema.jobs.type, "integration"))).toHaveLength(0);
  });
});

describe("Wiederholungssichere Tabellen (N09)", () => {
  async function sheetSetup() {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const sa = JSON.stringify({ client_email: "fobu@projekt.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
    const sheet = sheetSim();
    const fake = fakeFetch(sheet.handle);
    t = await setup({ GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(sa).toString("base64") }, { fetch: fake.f });
    const f = await formWith(t);
    const created = await body(await t.req(`/v1/forms/${f.id}/integrations`, { method: "POST", json: { type: "google_sheets", config: { spreadsheetId: "abc", sheet: "Leads" } } }));
    const work = async () => {
      await t.db.update(schema.jobs).set({ runAt: new Date() });
      await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: fake.f });
    };
    const idCol = () => sheet.rows[0]!.indexOf("Antwort-ID");
    return { f, sheet, fake, work, integrationId: created.id as string, idCol };
  }

  it("Bestätigungsverlust, Wiederholen, Korrektur und Nachtragen ergeben genau eine Zeile je Antwort", async () => {
    const s = await sheetSetup();
    // Erste Zustellung: Zeile landet im Ziel, die Bestätigung geht verloren
    s.sheet.state.dropAfterWrite = 1;
    const sub = await body(await s.f.submit("Ada", "ada@example.de"));
    await s.work();
    expect(s.sheet.rows).toHaveLength(2);
    const [failed] = await body(await t.req(`/v1/forms/${s.f.id}/deliveries`));
    expect(failed).toMatchObject({ ok: false, error: expect.stringContaining("Ausgang unklar") });

    // Automatische Wiederholung: findet die Zeile und aktualisiert sie
    await s.work();
    expect(s.sheet.rows).toHaveLength(2);
    const [ok] = await body(await t.req(`/v1/forms/${s.f.id}/deliveries`));
    expect(ok).toMatchObject({ ok: true, note: "Vorhandene Zeile aktualisiert" });

    // Manuelles Wiederholen der fehlgeschlagenen Zustellung
    await t.req(`/v1/forms/${s.f.id}/deliveries/${failed.id}/retry`, { method: "POST", json: {} });
    await s.work();
    expect(s.sheet.rows).toHaveLength(2);

    // Korrektur der Antwort → dieselbe Zeile wird aktualisiert
    const detail = await body(await t.req(`/v1/forms/${s.f.id}`));
    const nameId = detail.draft.pages[0].blocks[0].id;
    expect((await t.req(`/v1/forms/${s.f.id}/submissions/${sub.submissionId}`, { method: "PATCH", json: { answers: { [nameId]: "Ada Lovelace" } } })).status).toBe(200);
    await s.work();
    expect(s.sheet.rows).toHaveLength(2);
    expect(s.sheet.rows[1]).toContain("Ada Lovelace");
    expect(s.sheet.rows[1]![s.idCol()]).toBe(sub.submissionId);

    // „Alle nachtragen“: nichts offen
    const all = await t.req(`/v1/forms/${s.f.id}/integrations/${s.integrationId}/send`, { method: "POST", json: { scope: "all" } });
    expect(all.status).toBe(409);
    // Neue Antwort: nur diese wird nachgetragen
    await t.db.update(schema.integrations).set({ enabled: false });
    await s.f.submit("Ben", "ben@example.de");
    await t.db.update(schema.integrations).set({ enabled: true });
    expect(await body(await t.req(`/v1/forms/${s.f.id}/integrations/${s.integrationId}/send`, { method: "POST", json: { scope: "all" } }))).toMatchObject({ queued: 1 });
    await s.work();
    expect(s.sheet.rows).toHaveLength(3);
  });

  it("gleichzeitige Zustellungen derselben Antwort schreiben nur eine Zeile", async () => {
    const s = await sheetSetup();
    await t.db.update(schema.integrations).set({ enabled: false });
    const sub = await body(await s.f.submit("Ada", "ada@example.de"));
    await t.db.update(schema.integrations).set({ enabled: true });
    const { runIntegration } = await import("../src/integrations");
    const deps = { db: t.db, config: t.config, fetch: s.fake.f };
    await Promise.all([runIntegration(deps, s.integrationId, sub.submissionId), runIntegration(deps, s.integrationId, sub.submissionId), runIntegration(deps, s.integrationId, sub.submissionId)]);
    expect(s.sheet.rows).toHaveLength(2);
  });
});

describe("Excel 365 mit Microsoft-Anmeldung (N05)", () => {
  const jwt = (scp: string) => `h.${Buffer.from(JSON.stringify({ scp })).toString("base64url")}.s`;
  function graph() {
    const table: string[][] = [["Eingereicht am", "Wie heißt du?", "Deine E-Mail-Adresse", "Antwort-ID"]];
    let refresh = 0;
    const tokenBodies: string[] = [];
    const fake = fakeFetch((url, init) => {
      const u = decodeURIComponent(url);
      if (u.includes("login.microsoftonline.com") && u.endsWith("/token")) {
        tokenBodies.push(String(init.body));
        refresh++;
        return { json: { access_token: jwt("Files.ReadWrite.All User.Read"), refresh_token: `rt_${refresh}`, expires_in: 1 } };
      }
      if (u.includes("/me?")) return { json: { mail: "ada@verein.de" } };
      if (u.includes("/shares/u!")) return { json: { id: "ITEM1", name: "Anmeldungen.xlsx", parentReference: { driveId: "DRIVE1" } } };
      if (u.endsWith("/workbook/tables?$select=name")) return { json: { value: [{ name: "Antworten" }] } };
      if (u.includes("/columns?$select=name")) return { json: { value: table[0]!.map((name) => ({ name })) } };
      const col = /\/columns\/([^?]+)\?\$select=values$/.exec(u);
      if (col) return { json: { values: table.map((r) => [r[table[0]!.indexOf(col[1]!)]]) } };
      if (u.endsWith("/rows/add") && init.method === "POST") {
        table.push(JSON.parse(String(init.body)).values[0]);
        return { status: 201, json: { index: table.length - 2 } };
      }
      const patch = /\/rows\/(\d+)$/.exec(u);
      if (patch && init.method === "PATCH") {
        table[Number(patch[1]) + 1] = JSON.parse(String(init.body)).values[0];
        return { json: {} };
      }
      return { status: 404, json: { error: { message: `unerwartet ${init.method} ${u}` } } };
    });
    return { table, fake, tokenBodies };
  }

  it("meldet sich delegiert an, findet die Datei per Link und schreibt ohne Duplikate", async () => {
    const g = graph();
    t = await setup({ MS_CLIENT_ID: "app-1", MS_CLIENT_SECRET: "sec", PUBLIC_BASE_URL: "https://fobu.example" }, { fetch: g.fake.f });
    const f = await formWith(t);
    const avail = await body(await t.req("/v1/integrations/available"));
    expect(avail.find((a: { type: string }) => a.type === "excel")).toMatchObject({ ok: true });
    const created = await body(await t.req(`/v1/forms/${f.id}/integrations`, { method: "POST", json: { type: "excel", config: {} } }));

    // Vor der Anmeldung: verständlicher Fehler
    const before = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/check`, { method: "POST", json: {} }));
    expect(before).toMatchObject({ ok: false, error: expect.stringContaining("Mit Microsoft anmelden") });

    // Anmeldung starten: Autorisierungscode mit PKCE, delegierte Berechtigungen
    const { url } = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/microsoft/start`, { method: "POST", json: {} }));
    const auth = new URL(url);
    expect(auth.origin + auth.pathname).toBe("https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize");
    expect(auth.searchParams.get("scope")).toContain("Files.ReadWrite.All");
    expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
    expect(auth.searchParams.get("redirect_uri")).toBe("https://fobu.example/api/v1/integrations/microsoft/callback");
    const state = auth.searchParams.get("state")!;

    // Manipulierter Zustand wird abgelehnt
    expect((await t.req(`/v1/integrations/microsoft/callback?code=x&state=kaputt`)).status).toBe(400);
    const back = await t.req(`/v1/integrations/microsoft/callback?code=CODE1&state=${encodeURIComponent(state)}`, { redirect: "manual" });
    expect(back.status).toBe(302);
    expect(back.headers.get("location")).toBe(`https://fobu.example/app/forms/${f.id}?verbinden=1&microsoft=ok`);
    expect(g.tokenBodies[0]).toContain("grant_type=authorization_code");
    expect(g.tokenBodies[0]).toContain("code_verifier=");
    expect(g.tokenBodies[0]).not.toContain("client_credentials");

    const list = await body(await t.req(`/v1/forms/${f.id}/integrations`));
    const item = list.items.find((i: { id: string }) => i.id === created.id);
    expect(item).toMatchObject({ hasSecret: true, secretHint: "ada@verein.de" });
    const [stored] = await t.db.select().from(schema.integrations).where(eq(schema.integrations.id, created.id));
    expect(stored!.secretEnc).not.toContain("rt_1");

    // Datei per Link auflösen
    const file = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/microsoft/resolve`, { method: "POST", json: { url: "https://verein-my.sharepoint.com/:x:/g/personal/ada/abc" } }));
    expect(file).toEqual({ driveId: "DRIVE1", itemId: "ITEM1", name: "Anmeldungen.xlsx", tables: ["Antworten"] });
    await t.req(`/v1/forms/${f.id}/integrations/${created.id}`, { method: "PUT", json: { config: { ...item.config, driveId: file.driveId, itemId: file.itemId, table: "Antworten" } } });

    const check = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/check`, { method: "POST", json: {} }));
    expect(check).toMatchObject({ ok: true, note: expect.stringContaining("Schreibrecht vorhanden") });
    // Refresh-Token wurde erneuert und gespeichert
    expect(g.tokenBodies.at(-1)).toContain("refresh_token=rt_1");

    const sub = await body(await f.submit("Ada", "ada@example.de"));
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: g.fake.f });
    expect(g.table).toHaveLength(2);
    expect(g.table[1]![3]).toBe(sub.submissionId);
    expect(g.fake.calls.some((c) => c.url.endsWith("/rows/add"))).toBe(true);

    // Erneut senden: dieselbe Zeile wird aktualisiert
    await t.req(`/v1/forms/${f.id}/integrations/${created.id}/send`, { method: "POST", json: { scope: "latest" } });
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: g.fake.f });
    expect(g.table).toHaveLength(2);
    expect(g.fake.calls.some((c) => c.method === "PATCH" && c.url.endsWith("/rows/0"))).toBe(true);

    // Abmelden
    await t.req(`/v1/forms/${f.id}/integrations/${created.id}`, { method: "PUT", json: { secret: null } });
    const after = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/check`, { method: "POST", json: {} }));
    expect(after.ok).toBe(false);
  });

  it("ist ohne App-Registrierung nicht verfügbar", async () => {
    t = await setup();
    await t.login();
    const avail = await body(await t.req("/v1/integrations/available"));
    expect(avail.find((a: { type: string }) => a.type === "excel")).toMatchObject({ ok: false, hint: expect.stringContaining("MS_CLIENT_ID") });
  });
});

describe("Google Sheets mit Google-Anmeldung", () => {
  it("meldet sich mit dem Konto des Teams an, findet die Tabelle per Link und schreibt ohne Dienstkonto", async () => {
    const sheet: string[][] = [];
    const tokenBodies: string[] = [];
    const fake = fakeFetch((url, init) => {
      const u = decodeURIComponent(url);
      if (u === "https://oauth2.googleapis.com/token") {
        tokenBodies.push(String(init.body));
        return { json: { access_token: `at_${tokenBodies.length}`, refresh_token: "g_rt_1", expires_in: 1, scope: "openid https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email" } };
      }
      if (u.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) return { json: { email: "team@verein.de" } };
      if (u.includes("/spreadsheets/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789?fields=")) return { json: { properties: { title: "Anmeldungen" }, sheets: [{ properties: { title: "Antworten" } }, { properties: { title: "Archiv" } }] } };
      if (u.includes("/values/'Antworten'!1:1")) return { json: { values: sheet.slice(0, 1) } };
      if (u.includes("/values/'Antworten'!A1?valueInputOption=RAW") && init.method === "PUT") {
        sheet[0] = JSON.parse(String(init.body)).values[0];
        return { json: {} };
      }
      const col = /\/values\/'Antworten'!([A-Z]+):\1$/.exec(u);
      if (col) return { json: { values: sheet.map((r) => [r[sheet[0]!.indexOf("Antwort-ID")]]) } };
      if (u.includes(":append?")) {
        sheet.push(JSON.parse(String(init.body)).values[0]);
        return { json: { updates: { updatedRange: `Antworten!A${sheet.length}` } } };
      }
      return { status: 404, json: { error: { message: `unerwartet ${init.method} ${u}` } } };
    });
    t = await setup({ GOOGLE_CLIENT_ID: "g-app", GOOGLE_CLIENT_SECRET: "g-sec", PUBLIC_BASE_URL: "https://fobu.example" }, { fetch: fake.f });
    const f = await formWith(t);
    const avail = await body(await t.req("/v1/integrations/available"));
    expect(avail.find((a: { type: string }) => a.type === "google_sheets")).toMatchObject({ ok: true, hint: expect.stringContaining("Google-Konto anmelden") });
    const created = await body(await t.req(`/v1/forms/${f.id}/integrations`, { method: "POST", json: { type: "google_sheets", config: {} } }));
    expect((await body(await t.req(`/v1/forms/${f.id}/integrations`))).googleOAuth).toBe(true);

    const before = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/check`, { method: "POST", json: {} }));
    expect(before).toMatchObject({ ok: false, error: expect.stringContaining("Mit Google anmelden") });

    const { url } = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/google/start`, { method: "POST", json: {} }));
    const auth = new URL(url);
    expect(auth.origin + auth.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(auth.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/spreadsheets");
    expect(auth.searchParams.get("access_type")).toBe("offline");
    expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
    expect(auth.searchParams.get("redirect_uri")).toBe("https://fobu.example/api/v1/integrations/google/callback");
    expect((await t.req(`/v1/integrations/google/callback?code=x&state=kaputt`)).status).toBe(400);
    const back = await t.req(`/v1/integrations/google/callback?code=GCODE&state=${encodeURIComponent(auth.searchParams.get("state")!)}`, { redirect: "manual" });
    expect(back.headers.get("location")).toBe(`https://fobu.example/app/forms/${f.id}?verbinden=1&google=ok`);
    expect(tokenBodies[0]).toContain("grant_type=authorization_code");
    expect(tokenBodies[0]).toContain("code_verifier=");

    const item = (await body(await t.req(`/v1/forms/${f.id}/integrations`))).items.find((i: { id: string }) => i.id === created.id);
    expect(item).toMatchObject({ hasSecret: true, secretHint: "team@verein.de" });
    const [stored] = await t.db.select().from(schema.integrations).where(eq(schema.integrations.id, created.id));
    expect(stored!.secretEnc).not.toContain("g_rt_1");

    // Tabelle per Link finden (Blätter zur Auswahl)
    const link = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0";
    const found = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/google/resolve`, { method: "POST", json: { url: link } }));
    expect(found).toEqual({ spreadsheetId: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789", name: "Anmeldungen", sheets: ["Antworten", "Archiv"] });
    expect((await t.req(`/v1/forms/${f.id}/integrations/${created.id}/google/resolve`, { method: "POST", json: { url: "https://example.org/x" } })).status).toBe(409);
    await t.req(`/v1/forms/${f.id}/integrations/${created.id}`, { method: "PUT", json: { config: { ...item.config, spreadsheetId: found.spreadsheetId, sheet: "Antworten" } } });

    const check = await body(await t.req(`/v1/forms/${f.id}/integrations/${created.id}/check`, { method: "POST", json: {} }));
    expect(check).toMatchObject({ ok: true, note: expect.stringContaining("Angemeldet als team@verein.de") });
    expect(tokenBodies.at(-1)).toContain("grant_type=refresh_token");

    const sub = await body(await f.submit("Ada", "ada@example.de"));
    await processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy, fetch: fake.f });
    expect(sheet).toHaveLength(2);
    expect(sheet[1]).toContain(sub.submissionId);
    // Geschrieben wurde mit dem Token des angemeldeten Kontos (kein Dienstkonto im Spiel).
    expect(fake.calls.filter((c) => c.url.includes("sheets.googleapis.com")).every((c) => /^Bearer at_\d+$/.test(c.headers.authorization ?? ""))).toBe(true);
  });
});
