import { uiText, uiRegion } from "./uiLanguage";
import { normalizeStored } from "./services";
import { and, asc, count, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { Automations, type FormDefinition } from "@fobu/schema";
import { type FormSummary, createSummary } from "@fobu/engine";
import { type Db, schema } from "./db/client";
import { newId } from "./ids";
import type { MailMessage } from "./mail";

/* ---------- Zeiträume in Europe/Berlin ---------- */

/** Kalenderdatum in Berlin als {y,m,d,weekday(1=Mo)} und Stunde. */
export function berlinParts(now: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday!) + 1;
  return { y: Number(parts.year), m: Number(parts.month), d: Number(parts.day), hour: Number(parts.hour), weekday: wd };
}

const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toISOString().slice(0, 10);
};
const addDays = (day: string, n: number) => {
  const dt = new Date(`${day}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
};

export interface Period {
  /** inklusive, YYYY-MM-DD (Berlin) */
  from: string;
  /** inklusive */
  to: string;
  label: string;
  /** Vergleichszeitraum gleicher Länge davor */
  prevFrom: string;
  prevTo: string;
}

/** Der zuletzt abgeschlossene Zeitraum (Vormonat bzw. Vorwoche Mo–So). */
export function lastPeriod(frequency: "weekly" | "monthly", now: Date): Period {
  const p = berlinParts(now);
  if (frequency === "monthly") {
    const firstThis = iso(p.y, p.m, 1);
    const to = addDays(firstThis, -1);
    const [y, m] = to.split("-").map(Number) as [number, number];
    const from = iso(y, m, 1);
    const prevTo = addDays(from, -1);
    const [py, pm] = prevTo.split("-").map(Number) as [number, number];
    const label = new Intl.DateTimeFormat(uiRegion(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${from}T12:00:00Z`));
    return { from, to, label, prevFrom: iso(py, pm, 1), prevTo };
  }
  const today = iso(p.y, p.m, p.d);
  const thisMonday = addDays(today, -(p.weekday - 1));
  const from = addDays(thisMonday, -7);
  const to = addDays(thisMonday, -1);
  const fmt = (d: string) => d.split("-").reverse().slice(0, 2).join(".") + ".";
  return { from, to, label: uiText("Woche {0}–{1}", fmt(from), fmt(to)), prevFrom: addDays(from, -7), prevTo: addDays(to, -7) };
}

/** Beginn des aktuellen Berichtszeitraums – ab hier gilt ein Bericht als „schon verschickt“. */
function currentPeriodStart(frequency: "weekly" | "monthly", now: Date): string {
  const p = berlinParts(now);
  return frequency === "monthly" ? iso(p.y, p.m, 1) : addDays(iso(p.y, p.m, p.d), -(p.weekday - 1));
}

const berlinMidnight = (day: string) => sql`(${day}::date)::timestamp at time zone 'Europe/Berlin'`;

/**
 * Legt fällige Berichte als Jobs an: ab 7 Uhr am 1. des Monats bzw. montags.
 * `report_sent_at` verhindert Doppelversand, auch bei mehreren API-Instanzen (bedingtes Update).
 */
export async function scheduleReports(db: Db, now = new Date()): Promise<number> {
  const p = berlinParts(now);
  if (p.hour < 7) return 0;
  const forms = await db.select({ id: schema.forms.id, automations: schema.forms.automations, reportSentAt: schema.forms.reportSentAt }).from(schema.forms).where(inArray(schema.forms.status, ["live", "closed"]));
  let n = 0;
  for (const f of forms) {
    const a = Automations.safeParse(f.automations ?? {});
    if (!a.success || !a.data.report.enabled || a.data.report.to.length === 0) continue;
    const freq = a.data.report.frequency;
    const start = currentPeriodStart(freq, now);
    // Nur an Stichtagen: Monatsbericht am Monatsersten, Wochenbericht montags – oder nachgeholt, falls verpasst.
    const startTs = new Date(`${start}T00:00:00+01:00`);
    if (f.reportSentAt && f.reportSentAt >= startTs) continue;
    const claimed = await db
      .update(schema.forms)
      .set({ reportSentAt: now })
      .where(and(eq(schema.forms.id, f.id), or(isNull(schema.forms.reportSentAt), lt(schema.forms.reportSentAt, startTs))))
      .returning({ id: schema.forms.id });
    if (!claimed.length) continue;
    const period = lastPeriod(freq, now);
    await db.insert(schema.jobs).values({ id: newId(), type: "email", payload: { type: "email", kind: "report", formId: f.id, period } });
    n++;
  }
  return n;
}

/** Antworten (ohne stornierte) in einem Zeitraum. */
const inPeriod = (formId: string, from: string, to: string) =>
  and(
    eq(schema.submissions.formId, formId),
    eq(schema.submissions.isTest, false),
    sql`${schema.submissions.status} <> 'cancelled'`,
    gte(schema.submissions.createdAt, berlinMidnight(from) as never),
    lt(schema.submissions.createdAt, berlinMidnight(addDays(to, 1)) as never),
  );

/** Auswertung eines Zeitraums – blockweise gelesen, damit auch große Formulare wenig Speicher brauchen. */
async function summaryIn(db: Db, def: FormDefinition, formId: string, from: string, to: string, size = 2000) {
  const s = createSummary(def);
  let after: { at: string; id: string } | null = null;
  for (;;) {
    const rows: Array<{ id: string; cursor: string; createdAt: Date; answers: unknown; other: unknown; hidden: unknown }> = await db
      .select({ id: schema.submissions.id, cursor: sql<string>`${schema.submissions.createdAt}::text`, createdAt: schema.submissions.createdAt, answers: schema.submissions.answers, other: schema.submissions.other, hidden: schema.submissions.hidden })
      .from(schema.submissions)
      .where(and(inPeriod(formId, from, to), after ? sql`(${schema.submissions.createdAt}, ${schema.submissions.id}) > (${after.at}::timestamptz, ${after.id})` : undefined))
      .orderBy(asc(schema.submissions.createdAt), asc(schema.submissions.id))
      .limit(size);
    for (const r of rows) s.add({ createdAt: r.createdAt, answers: r.answers as Record<string, unknown>, other: r.other as Record<string, string>, hidden: r.hidden as Record<string, string> });
    if (rows.length < size) return s.result();
    const last = rows[rows.length - 1]!;
    after = { at: last.cursor, id: last.id };
  }
}

export async function buildReport(db: Db, formId: string, period: Period) {
  const [form] = await db.select().from(schema.forms).where(eq(schema.forms.id, formId));
  if (!form) return null;
  const [version] = form.publishedVersionId ? await db.select().from(schema.formVersions).where(eq(schema.formVersions.id, form.publishedVersionId)) : [];
  const def = normalizeStored(version?.definition ?? form.draft);
  const summary = await summaryIn(db, def, formId, period.from, period.to);
  const [prev] = await db.select({ n: count() }).from(schema.submissions).where(inPeriod(formId, period.prevFrom, period.prevTo));
  return { form, def, summary, prevTotal: Number(prev?.n ?? 0), automations: Automations.parse(form.automations ?? {}) };
}

/* ---------- Inhalt ---------- */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const num = (n: number, d = 1) => n.toLocaleString(uiRegion(), { maximumFractionDigits: d });

/** Kernaussagen je Frage – kurz genug für eine E-Mail. */
export function highlights(summary: FormSummary): Array<{ label: string; text: string }> {
  const out: Array<{ label: string; text: string }> = [];
  for (const f of summary.fields) {
    if (f.answered === 0) continue;
    if (f.kind === "nps" && f.score !== null) out.push({ label: f.label, text: uiText("NPS {0}{1} ({2} Promotoren, {3} Kritiker)", f.score > 0 ? "+" : "", f.score, f.promoters, f.detractors) });
    else if (f.kind === "scale" && f.stats) out.push({ label: f.label, text: `Ø ${num(f.stats.mean)} von ${f.rows.at(-1)?.label}` });
    else if (f.kind === "number" && f.stats) out.push({ label: f.label, text: uiText("Ø {0}, Median {1}", num(f.stats.mean), num(f.stats.median)) });
    else if (f.kind === "choice") {
      const top = [...f.rows].sort((a, b) => b.count - a.count).filter((r) => r.count > 0).slice(0, 3);
      if (top.length) out.push({ label: f.label, text: top.map((r) => `${r.label} ${Math.round(r.share * 100)} %`).join(" · ") });
    } else if (f.kind === "text" && f.topWords.length) out.push({ label: f.label, text: uiText("häufig: {0}", f.topWords.slice(0, 5).map((w) => w.word).join(", ")) });
  }
  return out.slice(0, 12);
}

export function reportMail(opts: { def: FormDefinition; summary: FormSummary; prevTotal: number; period: Period; to: string[]; url: string }): MailMessage {
  const { def, summary, prevTotal, period } = opts;
  const accent = def.theme.colors.primary;
  const diff = summary.total - prevTotal;
  const trend = prevTotal === 0 ? (summary.total ? "neu" : "–") : uiText("{0}{1} % zum Zeitraum davor", diff >= 0 ? "+" : "", Math.round((diff / prevTotal) * 100));
  const subject = `${period.label}: ${summary.total} ${summary.total === 1 ? uiText("Antwort") : uiText("Antworten")} – ${def.title}`;
  const hl = highlights(summary);
  const rows = hl
    .map(
      (h) =>
        `<tr><td style="padding:8px 0;border-top:1px solid #e5e7eb;color:#4b5563;font-size:13px;vertical-align:top;width:45%">${esc(h.label)}</td><td style="padding:8px 0 8px 12px;border-top:1px solid #e5e7eb;font-weight:600">${esc(h.text)}</td></tr>`,
    )
    .join("");
  const html = `<!doctype html><html lang="${uiRegion().slice(0, 2)}"><head><meta charset="utf-8"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#f3f4f6;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;font-size:15px;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:10px;overflow:hidden">
<tr><td style="height:4px;background:${accent}"></td></tr>
<tr><td style="padding:28px">
<p style="margin:0;color:#6b7280;font-size:13px">${esc(period.label)} · ${esc(def.title)}</p>
<p style="margin:8px 0 0;font-size:40px;font-weight:700;line-height:1">${summary.total}</p>
<p style="margin:4px 0 20px;color:#4b5563">${summary.total === 1 ? uiText("Antwort") : uiText("Antworten")} · ${esc(trend)}</p>
${rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${rows}</table>` : `<p style="color:#6b7280">${uiText("In diesem Zeitraum kamen keine Antworten.")}</p>`}
<p style="margin:24px 0 0"><a href="${esc(opts.url)}" style="display:inline-block;background:${accent};color:#fff;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:8px">${uiText("Ganze Auswertung öffnen")}</a></p>
</td></tr>
<tr><td style="padding:0 28px 24px;color:#6b7280;font-size:12px">Automatischer Bericht von Fobu. Abbestellen: im Editor unter „Automationen → Bericht“.</td></tr>
</table></td></tr></table></body></html>`;
  const text = [subject, "", uiText("{0} Antworten ({1})", summary.total, trend), "", ...hl.map((h) => `${h.label}: ${h.text}`), "", uiText("Auswertung: {0}", opts.url)].join("\n");
  return { to: opts.to, subject, text, html };
}
