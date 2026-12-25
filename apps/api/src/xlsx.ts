import { uiText } from "./uiLanguage";
import ExcelJS from "exceljs";
import { and, eq } from "drizzle-orm";
import type { Field, GroupSubField } from "@fobu/schema";
import { answerPartValues, answerParts, columnField, formatAnswer } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import type { Writable } from "node:stream";
import { exportColumns, submissionBatches } from "./services";

const STATUS: Record<string, string> = { get confirmed() { return uiText("bestätigt"); }, get waitlist() { return uiText("Warteliste"); }, get cancelled() { return uiText("storniert"); } };
const plain = (s: string) => s.replace(/\{\{[^}]*\}\}/g, "…").replace(/\*\*|\*/g, "");

/** Excel-Zeitwerte sind „lokale“ Zeiten ohne Zone – daher Berliner Wanduhrzeit als UTC-Datum ablegen. */
const BERLIN = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
function berlinWallclock(d: Date): Date {
  const p = Object.fromEntries(BERLIN.formatToParts(d).map((x) => [x.type, x.value]));
  return new Date(Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!));
}

/** Zellwert mit echtem Typ: Zahlen bleiben Zahlen, Daten werden Excel-Daten – so funktionieren Filter, Summen, Pivot. */
function cellValue(f: Field, v: unknown, other?: string): ExcelJS.CellValue {
  if (v === undefined || v === null) return null;
  switch (f.type) {
    case "number":
    case "slider":
    case "rating":
    case "nps":
    case "scale":
      return typeof v === "number" ? v : null;
    case "amount":
      return typeof v === "number" ? v : null;
    case "date":
      return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : String(v);
    case "datetime":
      return typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? new Date(`${v.slice(0, 16)}:00Z`) : String(v);
    default:
      return formatAnswer(f, v, other);
  }
}

const NUMFMT: Partial<Record<Field["type"], string>> = { date: "dd.mm.yyyy", datetime: "dd.mm.yyyy hh:mm", amount: "#,##0.00" };

/**
 * Excel-Export als Datenstrom: Antworten werden in Blöcken gelesen und Zeile für Zeile geschrieben,
 * damit auch sehr große Formulare (50 000+ Antworten) mit wenig Speicher exportiert werden können.
 */
export async function exportXlsx(db: Db, form: { id: string; title: string }, out: Writable): Promise<void> {
  const cols = await exportColumns(db, form.id);

  // Zahlungen (falls das Formular kassiert): Status, Betrag, Verwendungszweck.
  const payRows = await db
    .select({ submissionId: schema.payments.submissionId, status: schema.payments.status, amountCents: schema.payments.amountCents, refundedCents: schema.payments.refundedCents, reference: schema.payments.reference })
    .from(schema.payments)
    .where(eq(schema.payments.formId, form.id));
  const pays = new Map(payRows.map((p) => [p.submissionId, p]));
  const PAY: Record<string, string> = { open: "offen", pending: uiText("wird bestätigt"), paid: "bezahlt", failed: "fehlgeschlagen", canceled: "abgebrochen", expired: "abgelaufen", refunded: "erstattet", partially_refunded: uiText("teilweise erstattet") };

  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true, useSharedStrings: false });
  wb.creator = "Fobu";
  wb.created = new Date();
  const ws = wb.addWorksheet(uiText("Antworten"), { views: [{ state: "frozen", ySplit: 1, xSplit: 0 }] });

  const columns: Array<Partial<ExcelJS.Column> & { header: string }> = [
    { header: uiText("Eingereicht am"), key: "_at", width: 18, style: { numFmt: "dd.mm.yyyy hh:mm" } },
    { header: uiText("Status"), key: "_status", width: 12 },
    { header: uiText("Schlagwörter"), key: "_tags", width: 18 },
    { header: uiText("Eingecheckt"), key: "_checkin", width: 18, style: { numFmt: "dd.mm.yyyy hh:mm" } },
    ...(payRows.length
      ? [
          { header: uiText("Zahlung"), key: "_pay", width: 16 },
          { header: uiText("Betrag"), key: "_amount", width: 12, style: { numFmt: '#,##0.00 "€"' } },
          { header: uiText("Erstattet"), key: "_refunded", width: 12, style: { numFmt: '#,##0.00 "€"' } },
          { header: uiText("Verwendungszweck"), key: "_ref", width: 16 },
        ]
      : []),
    ...cols.fields.flatMap((f) => {
      const parts = answerParts(f);
      // Zusammengesetzte Antworten (Adresse, Zeitraum …) als eigene Spalten
      if (parts)
        return parts.map((p) => ({
          header: `${plain(f.label).slice(0, 200)}: ${p.label}`,
          key: `p:${f.id}:${p.key}`,
          width: p.key === "street" ? 28 : p.key === "zip" || p.key === "days" ? 8 : 16,
          ...(f.type === "date_range" && p.key !== "days" ? { style: { numFmt: "dd.mm.yyyy" } } : f.type === "order" && p.key === "total" ? { style: { numFmt: "#,##0.00" } } : {}),
        }));
      return [
        {
          header: plain(f.label).slice(0, 250),
          key: `f:${f.id}`,
          width: Math.min(50, Math.max(12, plain(f.label).length * 0.9)),
          ...(NUMFMT[f.type] ? { style: { numFmt: NUMFMT[f.type]! } } : {}),
        },
      ];
    }),
    ...cols.hidden.map((h) => ({ header: `URL: ${h}`, key: `h:${h}`, width: 16 })),
    ...cols.vars.map((v) => ({ header: uiText("Variable: {0}", v), key: `v:${v}`, width: 14 })),
    { header: "ID", key: "_id", width: 24 },
  ];
  ws.columns = columns;
  const head = ws.getRow(1);
  head.font = { bold: true };
  head.alignment = { vertical: "middle", wrapText: true };
  head.height = 32;
  head.commit();
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };

  let total = 0;
  for await (const batch of submissionBatches(db, form.id)) {
    for (const r of batch) {
      total++;
      const answers = r.answers as Record<string, unknown>;
      const other = r.other as Record<string, string>;
      const hidden = r.hidden as Record<string, string>;
      const vars = r.variables as Record<string, unknown>;
      const values: Record<string, ExcelJS.CellValue> = {
        _at: berlinWallclock(r.createdAt),
        _status: STATUS[r.status] ?? r.status,
        _tags: ((r.tags as string[] | null) ?? []).join(", "),
        _checkin: r.checkedInAt ? berlinWallclock(r.checkedInAt) : null,
        _id: r.id,
      };
      const pay = pays.get(r.id);
      if (pay) Object.assign(values, { _pay: PAY[pay.status] ?? pay.status, _amount: pay.amountCents / 100, _refunded: pay.refundedCents ? pay.refundedCents / 100 : null, _ref: pay.reference });
      for (const col of cols.columns) {
        const f = columnField(col, r.versionId);
        const parts = answerParts(col.field);
        if (!parts) {
          values[`f:${col.id}`] = cellValue(f, answers[col.id], other[col.id]);
          continue;
        }
        const pv = answerPartValues(f, answers[col.id]);
        for (const p of parts) {
          const x = pv[p.key];
          values[`p:${col.id}:${p.key}`] = typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? new Date(`${x}T00:00:00Z`) : (x ?? null);
        }
      }
      for (const h of cols.hidden) values[`h:${h}`] = hidden[h] ?? null;
      for (const v of cols.vars) values[`v:${v}`] = (vars[v] as ExcelJS.CellValue) ?? null;
      // Formel-Injection: Texte, die mit = + - @ beginnen, als Text kennzeichnen.
      for (const [k, val] of Object.entries(values)) if (typeof val === "string" && /^[=+\-@]/.test(val)) values[k] = `'${val}`;
      ws.addRow(values).commit();
    }
  }
  ws.commit();

  // Wiederholbare Gruppen zusätzlich als eigenes Blatt: eine Zeile je Eintrag (z. B. je Kind) – filter- und zählbar.
  const names = new Set([uiText("Antworten"), uiText("Info")]);
  for (const col of cols.columns) {
    if (col.field.type !== "group") continue;
    const versions = Object.entries(col.byVersion);
    // Unterfragen über alle Fassungen (neueste zuerst), stabil nach ID
    const subs = new Map<string, GroupSubField>();
    for (const f of [col.field, ...versions.map(([, f]) => f)]) if (f.type === "group") for (const s of f.fields) if (!subs.has(s.id)) subs.set(s.id, s);
    const base = plain(col.label).replace(/[\\/?*[\]:]/g, " ").slice(0, 28) || uiText("Gruppe");
    const name = names.has(base) ? `${base.slice(0, 25)} ${names.size + 1}` : base;
    names.add(name);
    const gs = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1, xSplit: 0 }] });
    gs.columns = [
      { header: uiText("Antwort-ID"), key: "_id", width: 24 },
      { header: uiText("Eingereicht am"), key: "_at", width: 18, style: { numFmt: "dd.mm.yyyy hh:mm" } },
      { header: uiText("Nr."), key: "_n", width: 6 },
      ...[...subs.values()].map((s) => ({ header: plain(s.label).slice(0, 250), key: `s:${s.id}`, width: Math.min(40, Math.max(12, plain(s.label).length * 0.9)), ...(NUMFMT[s.type] ? { style: { numFmt: NUMFMT[s.type]! } } : {}) })),
    ];
    gs.getRow(1).font = { bold: true };
    gs.getRow(1).commit();
    gs.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: subs.size + 3 } };
    for await (const batch of submissionBatches(db, form.id)) {
      for (const r of batch) {
        const list = (r.answers as Record<string, unknown>)[col.id];
        if (!Array.isArray(list)) continue;
        const f = columnField(col, r.versionId);
        const fsubs = f.type === "group" ? new Map(f.fields.map((s) => [s.id, s])) : subs;
        list.forEach((entry, n) => {
          const values: Record<string, ExcelJS.CellValue> = { _id: r.id, _at: berlinWallclock(r.createdAt), _n: n + 1 };
          for (const [id, s] of subs) {
            const v = cellValue(fsubs.get(id) ?? s, (entry as Record<string, unknown>)[id]);
            values[`s:${id}`] = typeof v === "string" && /^[=+\-@]/.test(v) ? `'${v}` : v;
          }
          gs.addRow(values).commit();
        });
      }
    }
    gs.commit();
  }

  const info = wb.addWorksheet(uiText("Info"));
  info.getColumn(1).width = 16;
  info.getColumn(2).width = 60;
  const infoRows: Array<[string, ExcelJS.CellValue]> = [
    [uiText("Formular"), form.title],
    [uiText("Exportiert am"), berlinWallclock(new Date())],
    [uiText("Antworten"), total],
    [uiText("Hinweis"), uiText("Zeiten in deutscher Zeit (Europe/Berlin). Enthält personenbezogene Daten – vertraulich behandeln.")],
  ];
  infoRows.forEach((values, i) => {
    const row = info.addRow(values);
    row.getCell(1).font = { bold: true };
    if (i === 1) row.getCell(2).numFmt = uiText("dd.mm.yyyy hh:mm");
    row.commit();
  });
  info.commit();
  await wb.commit();
}

/**
 * Tabelle einlesen (Excel .xlsx oder CSV/TSV) – z. B. für Antwortmöglichkeiten aus einer Liste.
 * Liefert alle Zeilen des ersten Arbeitsblatts als Text (inkl. Kopfzeile), begrenzt auf 5000 × 50.
 */
export async function readTable(name: string, bytes: Buffer): Promise<string[][]> {
  const lower = name.toLowerCase();
  const rows: string[][] = [];
  if (lower.endsWith(".xlsx") || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    } catch {
      throw new Error(uiText("Die Excel-Datei lässt sich nicht lesen (bitte als .xlsx speichern)."));
    }
    const ws = wb.worksheets[0];
    if (!ws) return [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      if (rows.length >= 5000) return;
      const out: string[] = [];
      for (let i = 1; i <= Math.min(row.cellCount, 50); i++) out.push(row.getCell(i).text?.trim().slice(0, 500) ?? "");
      rows.push(out);
    });
    return rows;
  }
  if (lower.endsWith(".xls")) throw new Error(uiText("Alte Excel-Dateien (.xls) bitte als .xlsx oder CSV speichern."));
  const text = bytes.toString("utf8").replace(/^﻿/, "");
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = ["\t", ";", ","].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const push = () => {
    row.push(cell.trim().slice(0, 500));
    cell = "";
  };
  for (let i = 0; i < text.length && rows.length < 5000; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') (cell += '"'), i++;
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") quoted = true;
    else if (ch === delim) push();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      push();
      rows.push(row.slice(0, 50));
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) (push(), rows.push(row.slice(0, 50)));
  return rows.filter((r) => r.some((c) => c !== ""));
}
