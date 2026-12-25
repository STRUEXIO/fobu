import { uiText } from "./uiLanguage";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Field, FormDefinition } from "@fobu/schema";
import { indexForm, isEmptyValue, toText } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import type { SessionUser } from "./auth";
import { HttpError, loadVersion } from "./services";

/*
 * Datengetriebene Felder (Audit F06): Datenquellen (Tabellen aus CSV/Excel) und das Feld
 * „Auswahl aus Datenquelle“. Grundsätze:
 * - Der Browser bekommt nur Wert, Anzeigetext und ausdrücklich zugeordnete Vorbelegungs-Spalten.
 * - Der Server prüft jeden gewählten Wert erneut gegen die Quelle (inkl. abhängiger Auswahl).
 * - Neues Hochladen ersetzt die Daten – laufende Formulare nutzen sofort den neuen Stand.
 */

export const MAX_ROWS = 10_000;
export const MAX_COLUMNS = 50;
export const MAX_OPTIONS = 1000;

type LookupField = Extract<Field, { type: "lookup" }>;
interface Source {
  id: string;
  name: string;
  columns: string[];
  rows: string[][];
}

/** CSV/TSV einlesen: Trennzeichen erkennen (; , Tab), Anführungszeichen, BOM, Kopfzeile. */
export function parseCsv(text: string): { columns: string[]; rows: string[][] } {
  const src = text.replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const delim = ["\t", ";", ","].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const records: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') (cell += '"'), i++;
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delim) (row.push(cell), (cell = ""));
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      records.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) (row.push(cell), records.push(row));
  const nonEmpty = records.filter((r) => r.some((c) => c.trim() !== ""));
  if (!nonEmpty.length) throw new HttpError(400, uiText("Die Datei enthält keine Daten."));
  const header = nonEmpty[0]!.map((h) => h.trim());
  if (header.length > MAX_COLUMNS) throw new HttpError(400, uiText("Höchstens {0} Spalten.", MAX_COLUMNS));
  const seen = new Set<string>();
  const columns = header.map((h, i) => {
    let name = (h || `Spalte ${i + 1}`).slice(0, 80);
    while (seen.has(name)) name = `${name}_`;
    seen.add(name);
    return name;
  });
  const rows = nonEmpty.slice(1).map((r) => columns.map((_, i) => (r[i] ?? "").trim().slice(0, 500)));
  if (rows.length > MAX_ROWS) throw new HttpError(400, uiText("Höchstens {0} Zeilen.", MAX_ROWS.toLocaleString("de-DE")));
  return { columns, rows };
}

async function loadSource(db: Db, workspaceId: string, id: string): Promise<Source | null> {
  const [s] = await db.select().from(schema.dataSources).where(and(eq(schema.dataSources.id, id), eq(schema.dataSources.workspaceId, workspaceId)));
  return s ? { id: s.id, name: s.name, columns: s.columns as string[], rows: s.rows as string[][] } : null;
}

/** Optionen für ein Auswahlfeld – nur die nötigen Spalten, gefiltert, begrenzt. */
export function optionsFor(src: Source, cfg: { valueColumn: string; labelColumn?: string | undefined; filterColumn?: string | undefined; fill?: Array<{ column: string; fieldId: string }> }, parent?: string | null) {
  const col = (name: string | undefined) => (name ? src.columns.indexOf(name) : -1);
  const vi = col(cfg.valueColumn);
  if (vi < 0) throw new HttpError(400, uiText("Spalte „{0}“ gibt es in der Datenquelle nicht (mehr).", cfg.valueColumn));
  const li = col(cfg.labelColumn) >= 0 ? col(cfg.labelColumn) : vi;
  const fi = col(cfg.filterColumn);
  const fills = (cfg.fill ?? []).map((m) => [m.fieldId, col(m.column)] as const).filter(([, i]) => i >= 0);
  const seen = new Set<string>();
  const options: Array<{ value: string; label: string; fill?: Record<string, string> }> = [];
  let truncated = false;
  for (const r of src.rows) {
    const value = r[vi] ?? "";
    if (!value || seen.has(value)) continue;
    if (fi >= 0 && cfg.filterColumn && (r[fi] ?? "") !== (parent ?? "")) continue;
    if (options.length >= MAX_OPTIONS) {
      truncated = true;
      break;
    }
    seen.add(value);
    options.push({ value, label: r[li] || value, ...(fills.length ? { fill: Object.fromEntries(fills.map(([fid, i]) => [fid, r[i] ?? ""])) } : {}) });
  }
  return { options, truncated };
}

/** Serverseitige Prüfung aller beantworteten Auswahlfelder gegen ihre Datenquellen. */
export async function checkLookups(db: Db, workspaceId: string, def: FormDefinition, answers: Record<string, unknown>) {
  const errors: Record<string, Array<{ code: string; message: string }>> = {};
  const cache = new Map<string, Source | null>();
  for (const f of indexForm(def).fields) {
    if (f.type !== "lookup" || isEmptyValue(answers[f.id])) continue;
    const id = f.source.sourceId;
    if (!cache.has(id)) cache.set(id, await loadSource(db, workspaceId, id));
    const src = cache.get(id);
    const value = toText(answers[f.id]);
    const ok = (() => {
      if (!src) return false;
      const vi = src.columns.indexOf(f.source.valueColumn);
      const fi = f.source.filterColumn ? src.columns.indexOf(f.source.filterColumn) : -1;
      const parent = f.source.filterFieldId ? toText(answers[f.source.filterFieldId] ?? "") : null;
      return vi >= 0 && src.rows.some((r) => r[vi] === value && (fi < 0 || r[fi] === parent));
    })();
    if (!ok) errors[f.id] = [{ code: "invalid_option", message: uiText("Bitte wähle einen Eintrag aus der Liste.") }];
  }
  return errors;
}

type Env = { Variables: { user: SessionUser } };
interface Deps {
  db: Db;
  audit: (c: Context<Env>, action: string, target?: { type?: string; id?: string; label?: string | null }, details?: unknown) => Promise<void>;
  json: (c: Context<Env>) => Promise<unknown>;
}

const mayChange = (u: SessionUser, createdBy: string | null) => (!u.cap || u.cap === "manage") && (u.role === "admin" || createdBy === u.id);

export function registerDataSourceRoutes(admin: Hono<Env>, d: Deps) {
  const { db, audit, json } = d;
  const Body = z.object({ name: z.string().trim().min(1, "Name fehlt").max(80).optional(), csv: z.string().max(3_000_000, "Datei zu groß (höchstens 3 MB)").optional() });

  const sourceFor = async (c: Context<Env>) => {
    const [s] = await db.select().from(schema.dataSources).where(and(eq(schema.dataSources.id, c.req.param("id")!), eq(schema.dataSources.workspaceId, c.get("user").workspaceId)));
    if (!s) throw new HttpError(404, uiText("Datenquelle nicht gefunden"));
    return s;
  };

  admin.get("/data-sources", async (c) => {
    const user = c.get("user");
    const rows = await db.select().from(schema.dataSources).where(eq(schema.dataSources.workspaceId, user.workspaceId)).orderBy(schema.dataSources.name);
    return c.json(rows.map((s) => ({ id: s.id, name: s.name, columns: s.columns, rowCount: (s.rows as unknown[]).length, updatedAt: s.updatedAt, canChange: mayChange(user, s.createdBy) })));
  });

  admin.get("/data-sources/:id", async (c) => {
    const s = await sourceFor(c);
    return c.json({ id: s.id, name: s.name, columns: s.columns, rowCount: (s.rows as unknown[]).length, preview: (s.rows as string[][]).slice(0, 20), updatedAt: s.updatedAt, canChange: mayChange(c.get("user"), s.createdBy) });
  });

  admin.post("/data-sources", async (c) => {
    const user = c.get("user");
    if (user.cap && user.cap !== "manage" && user.cap !== "edit") throw new HttpError(403, uiText("Keine Berechtigung"));
    const body = Body.safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
    if (!body.data.name || !body.data.csv) throw new HttpError(400, uiText("Name und Daten nötig."));
    const { columns, rows } = parseCsv(body.data.csv);
    const row = { id: newId(), workspaceId: user.workspaceId, name: body.data.name, columns, rows, createdBy: user.id };
    await db.insert(schema.dataSources).values(row);
    await audit(c, "data_source.create", { type: "data_source", id: row.id, label: row.name }, { rows: rows.length });
    return c.json({ id: row.id, name: row.name, columns, rowCount: rows.length, canChange: true }, 201);
  });

  /** Umbenennen und/oder Daten ersetzen (neuer Stand gilt sofort für alle Formulare). */
  admin.put("/data-sources/:id", async (c) => {
    const user = c.get("user");
    const s = await sourceFor(c);
    if (!mayChange(user, s.createdBy)) throw new HttpError(403, uiText("Nur wer die Datenquelle angelegt hat oder Admins dürfen sie ändern."));
    const body = Body.safeParse(await json(c));
    if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? uiText("Ungültige Angaben"));
    const data = body.data.csv ? parseCsv(body.data.csv) : null;
    const missing = data ? (s.columns as string[]).filter((col) => !data.columns.includes(col)) : [];
    await db
      .update(schema.dataSources)
      .set({ name: body.data.name ?? s.name, ...(data ? { columns: data.columns, rows: data.rows } : {}), updatedAt: new Date() })
      .where(eq(schema.dataSources.id, s.id));
    await audit(c, "data_source.update", { type: "data_source", id: s.id, label: body.data.name ?? s.name }, data ? { rows: data.rows.length } : undefined);
    return c.json({ ok: true, rowCount: data?.rows.length ?? (s.rows as unknown[]).length, columns: data?.columns ?? s.columns, missingColumns: missing });
  });

  admin.delete("/data-sources/:id", async (c) => {
    const user = c.get("user");
    const s = await sourceFor(c);
    if (!mayChange(user, s.createdBy)) throw new HttpError(403, uiText("Keine Berechtigung"));
    await db.delete(schema.dataSources).where(eq(schema.dataSources.id, s.id));
    await audit(c, "data_source.delete", { type: "data_source", id: s.id, label: s.name });
    return c.json({ ok: true });
  });

  /** Für Editor-Vorschau und Testmodus: Optionen direkt aus der Konfiguration. */
  admin.get("/data-sources/:id/options", async (c) => {
    const s = await sourceFor(c);
    const q = c.req.query();
    let fill: Array<{ column: string; fieldId: string }> = [];
    try {
      fill = q.fill ? (JSON.parse(q.fill) as typeof fill).slice(0, 10) : [];
    } catch {
      /* ohne */
    }
    return c.json(optionsFor({ id: s.id, name: s.name, columns: s.columns as string[], rows: s.rows as string[][] }, { valueColumn: q.valueColumn ?? "", labelColumn: q.labelColumn, filterColumn: q.filterColumn, fill }, q.parent ?? null));
  });
}

/** Öffentlich: Optionen eines Auswahlfelds einer veröffentlichten Fassung. */
export function registerLookupPublicRoutes(pub: Hono<Env>, d: { db: Db; rateLimited: MiddlewareHandler<Env>; mayAccess: (form: { id: string; accessPasswordHash: string | null }, token: string | undefined) => boolean }) {
  pub.get("/versions/:id/lookup/:fieldId", d.rateLimited, async (c) => {
    const { form, def } = await loadVersion(d.db, c.req.param("id"), { allowTest: false });
    if (form.status === "draft") throw new HttpError(404, uiText("Formular nicht gefunden"));
    // Passwortgeschützte Formulare: Optionen nur mit gültigem Zugang.
    if (!d.mayAccess(form, c.req.header("x-fobu-access"))) throw new HttpError(401, uiText("Für dieses Formular ist ein Passwort nötig."));
    const f = indexForm(def).fieldById.get(c.req.param("fieldId"));
    if (!f || f.type !== "lookup") throw new HttpError(404, uiText("Feld nicht gefunden"));
    const field = f as LookupField;
    const src = await loadSource(d.db, form.workspaceId, field.source.sourceId);
    if (!src) throw new HttpError(404, uiText("Datenquelle nicht verfügbar"));
    c.header("Cache-Control", "no-store");
    return c.json(optionsFor(src, { ...field.source, fill: field.fill }, c.req.query("parent") ?? null));
  });
}
