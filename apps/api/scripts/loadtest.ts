/**
 * Lasttest mit großen Datenmengen gegen ein echtes Postgres.
 *
 *   DATABASE_URL=postgresql://fobu:fobu@localhost:5433/fobu_load N=20000 pnpm --filter @fobu/api exec tsx scripts/loadtest.ts
 *
 * Legt ein Formular mit typischen Feldern an (Auswahl, Freitext, E-Mail, Gruppe, Datei-freie Felder),
 * schreibt N Antworten direkt in die Datenbank und misst die Endpunkte, die mit der Datenmenge wachsen.
 * Die Datenbank wird dabei geleert – nie gegen Produktivdaten laufen lassen.
 */
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { connectPostgres, schema } from "../src/db/client";
import { newId } from "../src/ids";
import { memoryMailer } from "../src/mail";
import { seed } from "../src/seed";
import { memoryStorage } from "../src/storage";

const N = Number(process.env.N ?? 20000);
const url = process.env.DATABASE_URL;
if (!url || !/load|test/.test(url)) throw new Error("DATABASE_URL muss auf eine Test-Datenbank zeigen (Name mit „load“ oder „test“).");

const config = loadConfig({ ...process.env, NODE_ENV: "test", ADMIN_EMAIL: "admin@load.test", ADMIN_PASSWORD: "lasttest-12345", DATABASE_URL: url });
const handle = await connectPostgres(url);
const db = handle.db;
await db.execute(sql`drop schema if exists public cascade`);
await db.execute(sql`drop schema if exists drizzle cascade`);
await db.execute(sql`create schema public`);
await handle.migrate(fileURLToPath(new URL("../drizzle", import.meta.url)));
await seed(db, config, () => {});
const app = createApp({ db, storage: memoryStorage(), config, mailer: memoryMailer() });

let cookie = "";
const req = async (path: string, init: RequestInit & { json?: unknown } = {}) => {
  const headers = new Headers(init.headers);
  if (cookie) headers.set("cookie", cookie);
  if (init.json !== undefined) headers.set("content-type", "application/json");
  return app.request(`/api${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
};
const login = await req("/v1/auth/login", { method: "POST", json: { email: "admin@load.test", password: "lasttest-12345" } });
cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;

const COURSES = Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, label: `Kurs ${i + 1}` }));
const definition = {
  schemaVersion: 1,
  title: "Lasttest",
  pages: [
    {
      id: "p1",
      blocks: [
        { id: "f_name", type: "short_text", key: "name", label: "Name", required: true },
        { id: "f_mail", type: "email", key: "email", label: "E-Mail", required: true },
        { id: "f_kurs", type: "single_choice", key: "kurs", label: "Kurs", required: true, choices: COURSES },
        { id: "f_themen", type: "multiple_choice", key: "themen", label: "Themen", choices: COURSES.slice(0, 6) },
        { id: "f_note", type: "rating", key: "note", label: "Bewertung" },
        { id: "f_nps", type: "nps", key: "nps", label: "Weiterempfehlung" },
        { id: "f_text", type: "long_text", key: "text", label: "Anmerkungen" },
        {
          id: "f_kinder",
          type: "group",
          key: "kinder",
          label: "Kinder",
          itemLabel: "Kind",
          minItems: 0,
          maxItems: 4,
          fields: [
            { id: "k_name", type: "short_text", key: "vorname", label: "Vorname" },
            { id: "k_alter", type: "number", key: "alter", label: "Alter" },
          ],
        },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Danke" }],
};
const form = await (await req("/v1/forms", { method: "POST", json: { title: "Lasttest", definition } })).json();
const { versionId } = await (await req(`/v1/forms/${form.id}/publish`, { method: "POST", json: {} })).json();

const WORDS = "Robotik Löten Programmieren Workshop Sommer Herbst Kinder Eltern Schule Labor Elektronik Spaß Betreuung Anfahrt Pause Essen".split(" ");
const pick = <T>(a: T[], i: number) => a[i % a.length]!;
async function fill(formId: string, versionId: string) {
  for (let start = 0; start < N; start += 1000) {
    const rows = [];
    for (let i = start; i < Math.min(N, start + 1000); i++) {
      rows.push({
        id: newId(),
        formId,
        versionId,
        answers: {
          f_name: `Person ${i}`,
          f_mail: `person${i}@example.org`,
          f_kurs: pick(COURSES, i * 7).id,
          f_themen: [pick(COURSES, i).id, pick(COURSES, i + 3).id].filter((c) => COURSES.slice(0, 6).some((x) => x.id === c)),
          f_note: (i % 5) + 1,
          f_nps: i % 11,
          f_text: Array.from({ length: 12 }, (_, k) => pick(WORDS, i * 3 + k)).join(" "),
          f_kinder: Array.from({ length: i % 3 }, (_, k) => ({ k_name: `Kind ${k}`, k_alter: 6 + ((i + k) % 8) })),
        },
        other: {},
        hidden: { quelle: pick(["newsletter", "web", "schule"], i) },
        variables: {},
        status: "confirmed",
        tags: i % 10 === 0 ? ["Rückruf"] : [],
        checkinCode: newId().slice(0, 12),
        createdAt: new Date(Date.now() - (N - i) * 60_000),
      });
    }
    await db.insert(schema.submissions).values(rows);
  }
}
const t0 = Date.now();
await fill(form.id, versionId);
await db.execute(sql`analyze`);
console.log(`${N} Antworten angelegt in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);

const results: Array<{ name: string; ms: number; status: number; size: number; heapMb: number }> = [];
async function measure(name: string, path: string, init?: RequestInit & { json?: unknown }) {
  global.gc?.();
  const before = process.memoryUsage().heapUsed;
  const t = performance.now();
  const r = await req(path, init);
  const buf = await r.arrayBuffer();
  const ms = performance.now() - t;
  const heapMb = Math.max(0, (process.memoryUsage().heapUsed - before) / 1e6);
  results.push({ name, ms, status: r.status, size: buf.byteLength, heapMb });
}

const sid = ((await (await req(`/v1/forms/${form.id}/submissions?limit=1`)).json()) as { items: Array<{ id: string }> }).items[0]!.id;
await measure("Formularliste", "/v1/forms");
await measure("Antworten Seite 1", `/v1/forms/${form.id}/submissions?limit=50`);
await measure("Antworten letzte Seite", `/v1/forms/${form.id}/submissions?limit=50&offset=${N - 50}`);
await measure("Antworten Schlagwort", `/v1/forms/${form.id}/submissions?tag=R%C3%BCckruf`);
await measure("Suche (Treffer)", `/v1/forms/${form.id}/submissions?q=person1234`);
await measure("Suche (kein Treffer)", `/v1/forms/${form.id}/submissions?q=xyzunbekannt`);
await measure("Antwort im Detail", `/v1/forms/${form.id}/submissions/${sid}`);
await measure("Auswertung", `/v1/forms/${form.id}/summary`);
await measure("Auswertung Segment", `/v1/forms/${form.id}/summary?field=f_kurs&value=c3`);
await measure("Vergleich nach Kurs", `/v1/forms/${form.id}/summary/compare?by=field:f_kurs`);
await measure("Kennzahlen", `/v1/forms/${form.id}/stats`);
await measure("Export CSV", `/v1/forms/${form.id}/export.csv`);
await measure("Export Excel", `/v1/forms/${form.id}/export.xlsx`);
await measure("Datenschutz-Suche", "/v1/privacy/search?email=person4711@example.org");
await measure("Massenaktion Schlagwort (200)", `/v1/forms/${form.id}/submissions/bulk`, {
  method: "POST",
  json: { action: "tag", value: "Last", ids: ((await (await req(`/v1/forms/${form.id}/submissions?limit=200`)).json()) as { items: Array<{ id: string }> }).items.map((s) => s.id) },
});

// Gleichzeitiges Absenden: 200 Antworten, je 20 parallel.
async function burst(vid: string, tag: string) {
  const t = performance.now();
  let ok = 0;
  for (let b = 0; b < 10; b++) {
    const rs = await Promise.all(
      Array.from({ length: 20 }, (_, k) =>
        req(`/v1/public/versions/${vid}/submissions`, {
          method: "POST",
          headers: { "x-forwarded-for": `10.${tag.length}.${b}.${k}` },
          json: { answers: { f_name: `Neu ${b}-${k}`, f_mail: `${tag}${b}x${k}@example.org`, f_kurs: "c1" } },
        }),
      ),
    );
    ok += rs.filter((r) => r.status === 201).length;
  }
  return { ok, ms: performance.now() - t };
}
const plainBurst = await burst(versionId, "neu");

// Parallel: fünf Auswertungen und zwei Excel-Exporte gleichzeitig (mehrere Personen im Team).
global.gc?.();
const baseRss = process.memoryUsage().rss;
let peak = 0;
const sampler = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 50);
const tPar = performance.now();
await Promise.all([
  ...Array.from({ length: 5 }, () => req(`/v1/forms/${form.id}/summary`).then((r) => r.arrayBuffer())),
  ...Array.from({ length: 2 }, () => req(`/v1/forms/${form.id}/export.xlsx`).then((r) => r.arrayBuffer())),
]);
const parMs = performance.now() - tPar;
clearInterval(sampler);

// Anmeldung: Plätze je Kurs, eine Anmeldung je E-Mail, Antwortlimit – alles wird beim Absenden unter der Sperre geprüft.
const regDef = {
  ...definition,
  title: "Anmeldung",
  settings: { uniqueFieldId: "f_mail", maxSubmissions: 1_000_000 },
  pages: [{ ...definition.pages[0]!, blocks: definition.pages[0]!.blocks.map((b) => (b.id === "f_kurs" ? { ...b, choices: COURSES.map((c) => ({ ...c, capacity: 100_000 })) } : b)) }],
};
const reg = await (await req("/v1/forms", { method: "POST", json: { title: "Anmeldung", definition: regDef } })).json();
const regV = (await (await req(`/v1/forms/${reg.id}/publish`, { method: "POST", json: {} })).json()).versionId as string;
await fill(reg.id, regV);
await db.execute(sql`analyze`);
const regBurst = await burst(regV, "anm");

const pad = (s: string, n: number) => s.padEnd(n);
console.log(pad("Endpunkt", 32), pad("Zeit", 10), pad("Status", 7), pad("Größe", 10), "Heap");
for (const r of results) console.log(pad(r.name, 32), pad(`${r.ms.toFixed(0)} ms`, 10), pad(String(r.status), 7), pad(`${(r.size / 1024).toFixed(0)} kB`, 10), `${r.heapMb.toFixed(0)} MB`);
console.log(`\nParallel (5 Auswertungen + 2 Excel-Exporte): ${(parMs / 1000).toFixed(1)} s, Prozessspeicher höchstens ${(peak / 1e6).toFixed(0)} MB (vorher ${(baseRss / 1e6).toFixed(0)} MB)`);
for (const [name, r] of [["Absenden (Umfrage)", plainBurst], ["Absenden (Anmeldung mit Plätzen, Duplikat- und Limitprüfung)", regBurst]] as const)
  console.log(`\n${name}: ${r.ok}/200 in ${r.ms.toFixed(0)} ms (${(r.ms / 200).toFixed(1)} ms je Antwort, 20 parallel)`);
await handle.close();
process.exit(0);
