import { uiText, uiRegion, withLanguage } from "./uiLanguage";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, type PDFFont, type PDFImage, type PDFPage, rgb } from "pdf-lib";
import { create } from "fontkit";
import { Readable } from "node:stream";
import type { DocumentTemplate, FileRef, FormDefinition } from "@fobu/schema";
import { computeFlow, formatAnswer, formatMoney, indexForm, localize, type PaymentLine, renderTemplate } from "@fobu/engine";
import type { SubmissionView } from "./emails";

// pdf-lib expects the legacy streaming subset interface. FoBu embeds single TTF files.
const fontkit = {
  create(bytes: Uint8Array) {
    const font = create(bytes);
    if (!("createSubset" in font)) throw new Error(uiText("Expected a single TrueType font"));
    const subset = font.createSubset.bind(font);
    return Object.assign(font, {
      createSubset() {
        const part = subset();
        return Object.assign(part, { encodeStream: () => Readable.from([part.encode()]) });
      },
    });
  },
} as unknown as Parameters<PDFDocument["registerFontkit"]>[0];

/*
 * Serverseitige PDF-Antwortkopie (A4): Kopf mit Formular und Zeitpunkt, optionale Vorlage
 * (Markdown mit Platzhaltern), Angaben je Seite, Gruppen, Dateiverweise, Unterschrift als Bild, Seitenzahlen.
 * Schrift: DejaVu Sans (Latein, Griechisch, Kyrillisch) eingebettet als Teilmenge.
 */

/* ---------------- Schriften ---------------- */

let fontCache: Promise<{ regular: Uint8Array; bold: Uint8Array }> | null = null;

async function fontBytes() {
  fontCache ??= (async () => {
    // Gebündelt: dist/fonts; in Entwicklung/Tests: aus dem Paket dejavu-fonts-ttf.
    const here = dirname(fileURLToPath(import.meta.url));
    const candidates = [join(here, "fonts")];
    try {
      candidates.push(join(dirname(createRequire(import.meta.url).resolve("dejavu-fonts-ttf/package.json")), "ttf"));
    } catch {
      /* nicht installiert */
    }
    for (const dir of candidates) {
      try {
        const [regular, bold] = await Promise.all([readFile(join(dir, "DejaVuSans.ttf")), readFile(join(dir, "DejaVuSans-Bold.ttf"))]);
        return { regular, bold };
      } catch {
        /* nächster Ort */
      }
    }
    throw new Error(uiText("Schriftdateien für PDF fehlen (DejaVuSans.ttf)."));
  })();
  return fontCache;
}

/* ---------------- Layout ---------------- */

const A4 = { w: 595.28, h: 841.89 };
const M = { x: 56, top: 64, bottom: 60 };
const WIDTH = A4.w - 2 * M.x;
const GREY = rgb(0.38, 0.4, 0.45);
const INK = rgb(0.08, 0.09, 0.11);
const LINE = rgb(0.86, 0.87, 0.9);

function hexColor(hex: string) {
  const m = /^#?([0-9a-f]{6})/i.exec(hex);
  const n = m ? parseInt(m[1]!, 16) : 0x0b7a75;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

interface Run {
  text: string;
  bold: boolean;
}

class Writer {
  page!: PDFPage;
  y = 0;
  pages: PDFPage[] = [];
  /** Unterer Rand (größer, wenn eine eigene Fußzeile folgt). */
  bottom = M.bottom;
  constructor(
    readonly doc: PDFDocument,
    readonly regular: PDFFont,
    readonly bold: PDFFont,
    readonly accent: ReturnType<typeof rgb>,
  ) {
    this.newPage();
  }

  newPage() {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.pages.push(this.page);
    this.y = A4.h - M.top;
  }

  ensure(h: number) {
    if (this.y - h < this.bottom) this.newPage();
  }

  /** Zeichen, die die Schrift nicht kennt, ersetzen statt abzustürzen. */
  safe(text: string, font: PDFFont) {
    const chars = font.getCharacterSet();
    return [...text.replace(/\r/g, "").replace(/\t/g, "  ")].map((ch) => (ch === "\n" || chars.includes(ch.codePointAt(0)!) ? ch : "?")).join("");
  }

  /** Text mit Umbruch (Läufe mit fett/normal); liefert die verbrauchte Höhe. */
  text(runs: Run[], opts: { size?: number; color?: ReturnType<typeof rgb>; indent?: number; gap?: number; align?: "left" | "center" | "right"; maxWidth?: number } = {}) {
    const size = opts.size ?? 10.5;
    const lh = size * 1.38;
    const x0 = M.x + (opts.indent ?? 0);
    const maxW = opts.maxWidth ?? WIDTH - (opts.indent ?? 0);
    // In Wörter mit Schrift zerlegen, Zeilenumbrüche erhalten.
    type Word = { t: string; font: PDFFont; br?: boolean };
    const words: Word[] = [];
    for (const r of runs) {
      const font = r.bold ? this.bold : this.regular;
      const parts = this.safe(r.text, font).split(/(\n| )/);
      for (const p of parts) {
        if (p === "\n") words.push({ t: "", font, br: true });
        else if (p === " ") words.push({ t: " ", font });
        else if (p) words.push({ t: p, font });
      }
    }
    const lines: Word[][] = [[]];
    let w = 0;
    for (const word of words) {
      if (word.br) {
        lines.push([]);
        w = 0;
        continue;
      }
      const ww = word.font.widthOfTextAtSize(word.t, size);
      if (word.t !== " " && w + ww > maxW && lines.at(-1)!.length) {
        lines.push([]);
        w = 0;
      }
      if (word.t === " " && w === 0) continue;
      // Überlange Wörter (URLs) hart umbrechen.
      if (ww > maxW) {
        let chunk = "";
        for (const ch of word.t) {
          if (word.font.widthOfTextAtSize(chunk + ch, size) > maxW) {
            lines.at(-1)!.push({ t: chunk, font: word.font });
            lines.push([]);
            chunk = "";
          }
          chunk += ch;
        }
        lines.at(-1)!.push({ t: chunk, font: word.font });
        w = word.font.widthOfTextAtSize(chunk, size);
        continue;
      }
      lines.at(-1)!.push(word);
      w += ww;
    }
    for (const line of lines) {
      this.ensure(lh);
      const lineW = line.reduce((n, word) => n + word.font.widthOfTextAtSize(word.t, size), 0);
      let x = opts.align === "center" ? x0 + (maxW - lineW) / 2 : opts.align === "right" ? x0 + maxW - lineW : x0;
      for (const word of line) {
        if (word.t) this.page.drawText(word.t, { x, y: this.y - size, size, font: word.font, color: opts.color ?? INK });
        x += word.font.widthOfTextAtSize(word.t, size);
      }
      this.y -= lh;
    }
    this.y -= opts.gap ?? 0;
  }

  rule(gap = 8) {
    this.ensure(gap * 2);
    this.y -= gap;
    this.page.drawLine({ start: { x: M.x, y: this.y }, end: { x: A4.w - M.x, y: this.y }, thickness: 0.6, color: LINE });
    this.y -= gap;
  }

  image(img: PDFImage, maxW = 220, maxH = 90) {
    const s = Math.min(maxW / img.width, maxH / img.height, 1);
    const w = img.width * s;
    const h = img.height * s;
    this.ensure(h + 6);
    this.page.drawImage(img, { x: M.x, y: this.y - h, width: w, height: h });
    this.y -= h + 6;
  }
}

/** Sehr kleines Markdown: Überschriften (#), Listen (-), **fett**, Links als Text. */
function markdownRuns(md: string): Array<{ kind: "h" | "p" | "li"; runs: Run[] }> {
  const blocks: Array<{ kind: "h" | "p" | "li"; runs: Run[] }> = [];
  const inline = (s: string): Run[] =>
    s
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
      .split(/(\*\*[^*]+\*\*)/)
      .filter(Boolean)
      .map((part) => (part.startsWith("**") && part.endsWith("**") ? { text: part.slice(2, -2), bold: true } : { text: part.replace(/(^|\s)\*([^*]+)\*/g, "$1$2"), bold: false }));
  for (const para of md.split(/\n{2,}/)) {
    const lines = para.split("\n");
    if (lines.every((l) => /^\s*[-*] /.test(l))) {
      for (const l of lines) blocks.push({ kind: "li", runs: inline(l.replace(/^\s*[-*] /, "")) });
    } else if (/^#{1,3} /.test(para)) {
      blocks.push({ kind: "h", runs: inline(para.replace(/^#{1,3} /, "")) });
    } else if (para.trim()) {
      blocks.push({ kind: "p", runs: inline(lines.join("\n")) });
    }
  }
  return blocks;
}

export interface PdfOptions {
  def: FormDefinition;
  sub: SubmissionView;
  /** Sprache der Ausfüllung (Texte des Formulars). */
  lang?: string;
  /** Vorlage: Titel und Text (Markdown mit {{field:…}}-Platzhaltern) vor den Angaben. */
  template?: { title?: string; intro?: string; includeAnswers?: boolean };
  /** Unterschriften/Bilder laden (für Einbettung); ohne Funktion nur Dateinamen. */
  loadFile?: (ref: FileRef) => Promise<Uint8Array | null>;
  generatedAt?: Date;
}

const STATUS: Record<string, string> = { get confirmed() { return uiText("bestätigt"); }, get waitlist() { return uiText("Warteliste"); }, get cancelled() { return uiText("storniert"); } };
const plain = (s: string) => s.replace(/\*\*|\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

export async function submissionPdf(opts: PdfOptions): Promise<Uint8Array> {
  return withLanguage(opts.lang ?? uiRegion(), () => renderSubmissionPdf(opts));
}

async function renderSubmissionPdf(opts: PdfOptions): Promise<Uint8Array> {
  const def = localize(opts.def, opts.lang);
  const idx = indexForm(def);
  const { sub } = opts;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fonts = await fontBytes();
  const regular = await doc.embedFont(fonts.regular, { subset: true });
  const bold = await doc.embedFont(fonts.bold, { subset: true });
  const accent = hexColor(def.theme.colors.primary);
  const w = new Writer(doc, regular, bold, accent);
  const fmt = new Intl.DateTimeFormat(uiRegion(), { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Berlin" });
  const ctx = { answers: sub.answers, other: sub.other, vars: sub.variables, hidden: sub.hidden };
  const title = opts.template?.title ? renderTemplate(opts.template.title, idx, ctx) : def.title;

  doc.setTitle(plain(title));
  doc.setCreator("Fobu");
  doc.setProducer("Fobu");
  doc.setCreationDate(opts.generatedAt ?? new Date());

  // Kopf
  w.page.drawRectangle({ x: 0, y: A4.h - 8, width: A4.w, height: 8, color: accent });
  w.text([{ text: plain(title), bold: true }], { size: 18, gap: 2 });
  w.text([{ text: uiText("{0}Eingereicht am {1}{2}", opts.template?.title ? `${plain(def.title)} · ` : "", fmt.format(sub.createdAt), sub.status !== "confirmed" ? ` · ${STATUS[sub.status] ?? sub.status}` : ""), bold: false }], { size: 9.5, color: GREY });
  w.rule(10);

  // Vorlage
  if (opts.template?.intro?.trim()) {
    for (const b of markdownRuns(renderTemplate(opts.template.intro, idx, ctx))) {
      if (b.kind === "h") w.text(b.runs.map((r) => ({ ...r, bold: true })), { size: 13, gap: 4 });
      else if (b.kind === "li") w.text([{ text: "•  ", bold: false }, ...b.runs], { indent: 8, gap: 1 });
      else w.text(b.runs, { gap: 7 });
    }
    if (opts.template.includeAnswers !== false) w.rule(10);
  }

  // Angaben – nur, was auf dem tatsächlichen Pfad sichtbar war, in Formularreihenfolge.
  if (opts.template?.includeAnswers !== false) await writeAnswers(w, def, sub, opts.loadFile);

  // Fußzeile auf jeder Seite
  const total = w.pages.length;
  w.pages.forEach((pg, i) => {
    const foot = uiText("{0} · Antwort {1} · Seite {2} von {3}", plain(def.title).slice(0, 80), sub.id, i + 1, total);
    pg.drawText(w.safe(foot, regular), { x: M.x, y: 30, size: 8, font: regular, color: GREY });
  });
  return doc.save();
}


/** Angaben der Antwort (sichtbarer Pfad, Formularreihenfolge): Gruppen, Unterschrift als Bild, Dateiverweise. */
async function writeAnswers(w: Writer, def: FormDefinition, sub: SubmissionView, loadFile?: PdfOptions["loadFile"]) {
  const idx = indexForm(def);
  const doc = w.doc;
  const accent = w.accent;
  const opts = { loadFile };
  const flow = computeFlow(def, { answers: sub.answers, hidden: sub.hidden });
  for (const p of flow.pages) {
    const page = idx.pageById.get(p.pageId)?.page;
    const fields = p.visibleFieldIds.map((id) => idx.fieldById.get(id)!).filter((f) => sub.answers[f.id] !== undefined);
    if (!fields.length) continue;
    if (page?.title && flow.pages.length > 1) w.text([{ text: plain(page.title), bold: true }], { size: 12.5, color: accent, gap: 4 });
    for (const f of fields) {
      const v = sub.answers[f.id];
      w.ensure(34);
      w.text([{ text: plain(f.label), bold: true }], { size: 10, gap: 1 });
      if (f.type === "group" && Array.isArray(v)) {
        (v as Array<Record<string, unknown>>).forEach((entry, i) => {
          w.text([{ text: `${f.itemLabel} ${i + 1}`, bold: true }], { size: 9.5, color: GREY, indent: 10 });
          for (const s of f.fields) {
            const val = formatAnswer(s, entry[s.id]);
            if (val) w.text([{ text: `${plain(s.label)}: `, bold: false }, { text: val, bold: false }], { indent: 18 });
          }
        });
      } else if (f.type === "signature" && Array.isArray(v) && v.length) {
        const ref = (v as FileRef[])[0]!;
        const bytes = opts.loadFile ? await opts.loadFile(ref).catch(() => null) : null;
        if (bytes && ref.mimeType === "image/png") w.image(await doc.embedPng(bytes));
        else w.text([{ text: uiText("Unterschrift liegt vor"), bold: false }]);
      } else if (f.type === "file_upload" && Array.isArray(v)) {
        for (const ref of v as FileRef[]) w.text([{ text: uiText("Datei: {0} ({1} KB)", ref.name, Math.max(1, Math.round(ref.size / 1024))), bold: false }], { indent: 4 });
      } else {
        w.text([{ text: formatAnswer(f, v, sub.other[f.id]) || "–", bold: false }]);
      }
      w.y -= 7;
    }
  }
}

/* ---------------- Dokumentvorlagen ---------------- */

export interface DocumentPayment {
  lines: PaymentLine[];
  amountCents: number;
  currency: string;
  /** open | pending | paid | refunded | … */
  status: string;
  reference?: string | null;
  paidAt?: Date | null;
  refundedCents?: number;
}

export interface DocumentOptions {
  def: FormDefinition;
  sub: SubmissionView;
  lang?: string;
  template: DocumentTemplate;
  /** Vergebene Nummer (mit Präfix) – nur bei Nummerierung. */
  number?: string | null;
  /** Positionen und Zahlstatus (Rechnung/Quittung). */
  payment?: DocumentPayment | null;
  /** Logo aus der Dateibibliothek (PNG/JPEG). */
  logo?: { bytes: Uint8Array; mimeType: string } | null;
  loadFile?: (ref: FileRef) => Promise<Uint8Array | null>;
  generatedAt?: Date;
}

const dateFmt = () => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "long", timeZone: "Europe/Berlin" });

/** Platzhalter des Dokuments: {{doc:number}}, {{doc:date}}, {{doc:amount}}, {{doc:reference}} – vor den Formular-Platzhaltern. */
export function documentText(text: string, values: { number?: string | null; date: Date; amount?: string; reference?: string | null }) {
  return text.replace(/\{\{\s*doc\s*:\s*(number|date|amount|reference)\s*\}\}/g, (_all, k: string) =>
    k === "number" ? (values.number ?? "") : k === "date" ? dateFmt().format(values.date) : k === "amount" ? (values.amount ?? "") : (values.reference ?? ""),
  );
}

/** Gestaltetes Dokument (A4): Briefkopf mit Logo und Absender, Empfänger, Nummer/Datum, Text, Positionen, Unterschriftszeile, Fußzeile. */
export async function documentPdf(opts: DocumentOptions): Promise<Uint8Array> {
  return withLanguage(opts.lang ?? uiRegion(), () => renderDocumentPdf(opts));
}

async function renderDocumentPdf(opts: DocumentOptions): Promise<Uint8Array> {
  const def = localize(opts.def, opts.lang);
  const idx = indexForm(def);
  const { sub, template: t } = opts;
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fonts = await fontBytes();
  const regular = await doc.embedFont(fonts.regular, { subset: true });
  const bold = await doc.embedFont(fonts.bold, { subset: true });
  const accent = hexColor(def.theme.colors.primary);
  const w = new Writer(doc, regular, bold, accent);
  const now = opts.generatedAt ?? new Date();
  const pay = opts.payment ?? null;
  const amount = pay ? formatMoney(pay.amountCents, pay.currency) : "";
  const ctx = { answers: sub.answers, other: sub.other, vars: sub.variables, hidden: sub.hidden };
  const fill = (text: string) => renderTemplate(documentText(text, { number: opts.number ?? null, date: now, amount, reference: pay?.reference ?? null }), idx, ctx);
  const certificate = t.kind === "certificate";
  const title = plain(fill(t.title || (t.kind === "invoice" ? uiText("Rechnung") : t.name)));
  const footer = t.footer?.trim() ? w.safe(fill(t.footer).trim(), regular).split("\n").slice(0, 4) : [];
  w.bottom = M.bottom + footer.length * 10;

  doc.setTitle(title);
  doc.setCreator("Fobu");
  doc.setProducer("Fobu");
  doc.setCreationDate(now);

  // Briefkopf: Logo links, Absender rechts
  w.page.drawRectangle({ x: 0, y: A4.h - 8, width: A4.w, height: 8, color: accent });
  const top = w.y;
  let logoBottom = top;
  if (opts.logo) {
    try {
      const img = opts.logo.mimeType === "image/png" ? await doc.embedPng(opts.logo.bytes) : await doc.embedJpg(opts.logo.bytes);
      const sc = Math.min(150 / img.width, 48 / img.height, 1);
      w.page.drawImage(img, { x: M.x, y: top - img.height * sc, width: img.width * sc, height: img.height * sc });
      logoBottom = top - img.height * sc;
    } catch {
      /* Logo nicht lesbar – ohne weiter */
    }
  }
  if (t.sender?.trim()) w.text([{ text: fill(t.sender).trim(), bold: false }], { size: 8.5, color: GREY, align: "right" });
  w.y = Math.min(w.y, logoBottom) - 22;

  // Empfänger links, Nummer und Datum rechts
  const meta = [...(opts.number ? [`${t.kind === "invoice" ? uiText("Rechnungsnr.") : uiText("Nr.")} ${opts.number}`] : []), dateFmt().format(now)];
  const metaTop = w.y;
  meta.forEach((line, i) => {
    const txt = w.safe(line, regular);
    w.page.drawText(txt, { x: A4.w - M.x - regular.widthOfTextAtSize(txt, 9.5), y: metaTop - 9.5 - i * 13, size: 9.5, font: regular, color: GREY });
  });
  if (!certificate && t.recipient?.trim()) w.text([{ text: fill(t.recipient).trim(), bold: false }], { maxWidth: WIDTH - 170 });
  w.y = Math.min(w.y, metaTop - meta.length * 13) - (certificate ? 60 : 30);

  // Titel und Text
  if (certificate) {
    w.text([{ text: title, bold: true }], { size: 26, align: "center", color: accent, gap: 18 });
  } else {
    w.text([{ text: title, bold: true }], { size: 16, gap: 10 });
  }
  const align = certificate ? ("center" as const) : ("left" as const);
  for (const b of markdownRuns(fill(t.body))) {
    if (b.kind === "h") w.text(b.runs.map((r) => ({ ...r, bold: true })), { size: certificate ? 16 : 13, gap: 6, align });
    else if (b.kind === "li") w.text([{ text: "•  ", bold: false }, ...b.runs], { indent: 8, gap: 1 });
    else w.text(b.runs, { gap: certificate ? 10 : 7, align, size: certificate ? 12 : 10.5 });
  }

  // Positionen (Rechnung/Quittung)
  if (t.kind === "invoice") {
    w.y -= 6;
    if (pay && pay.lines.length) {
      const amountX = (txt: string, font: PDFFont, size: number) => A4.w - M.x - font.widthOfTextAtSize(txt, size);
      w.ensure(40);
      const h = w.y;
      w.text([{ text: uiText("Position"), bold: true }], { size: 9.5, color: GREY });
      w.page.drawText(uiText("Betrag"), { x: amountX(uiText("Betrag"), bold, 9.5), y: h - 9.5, size: 9.5, font: bold, color: GREY });
      w.rule(4);
      for (const l of pay.lines) {
        w.ensure(18);
        const y0 = w.y;
        const pg = w.page;
        const label = l.quantity > 1 ? `${plain(l.label)} × ${l.quantity} (je ${formatMoney(l.unitCents, pay.currency)})` : plain(l.label);
        w.text([{ text: label, bold: false }], { maxWidth: WIDTH - 110, gap: 3 });
        const val = w.safe(formatMoney(l.totalCents, pay.currency), regular);
        pg.drawText(val, { x: amountX(val, regular, 10.5), y: y0 - 10.5, size: 10.5, font: regular, color: INK });
      }
      w.rule(4);
      w.ensure(20);
      const ys = w.y;
      w.text([{ text: uiText("Summe"), bold: true }], { size: 11 });
      const total = w.safe(amount, bold);
      w.page.drawText(total, { x: amountX(total, bold, 11), y: ys - 11, size: 11, font: bold, color: INK });
      w.y -= 10;
      const paid = pay.status === "paid" || pay.status === "partially_refunded" || pay.status === "refunded";
      const note = paid
        ? uiText("Betrag erhalten{0}.{1}", pay.paidAt ? ` am ${dateFmt().format(pay.paidAt)}` : "", pay.refundedCents ? (" " + uiText("Erstattet: {0}.", formatMoney(pay.refundedCents, pay.currency))) : "")
        : uiText("Zahlung offen.{0}", pay.reference ? (" " + uiText("Verwendungszweck: {0}", pay.reference)) : "");
      w.text([{ text: note, bold: false }], { size: 10, color: paid ? INK : GREY, gap: 6 });
    } else {
      w.text([{ text: uiText("Für diese Antwort sind keine Positionen angefallen."), bold: false }], { size: 10, color: GREY, gap: 6 });
    }
  }

  // Angaben (Brief)
  if (t.kind === "letter" && t.includeAnswers) {
    w.rule(10);
    await writeAnswers(w, def, sub, opts.loadFile);
  }

  // Unterschriftszeile
  if (t.signer?.trim() && t.kind !== "invoice") {
    w.ensure(80);
    w.y -= 46;
    const lineW = 210;
    const x = certificate ? (A4.w - lineW) / 2 : M.x;
    w.page.drawLine({ start: { x, y: w.y }, end: { x: x + lineW, y: w.y }, thickness: 0.6, color: INK });
    w.y -= 4;
    w.text([{ text: fill(t.signer).trim(), bold: false }], { size: 9, color: GREY, ...(certificate ? { indent: x - M.x, maxWidth: lineW, align: "center" as const } : {}) });
  }

  // Fußzeile: eigener Text und Seitenzahl
  const total = w.pages.length;
  w.pages.forEach((pg, i) => {
    // Bescheinigung: feiner Rahmen in der Akzentfarbe
    if (certificate) pg.drawRectangle({ x: 16, y: 16, width: A4.w - 32, height: A4.h - 32, borderColor: accent, borderWidth: 0.8, opacity: 0 });
    footer.forEach((line, j) => {
      const tw = regular.widthOfTextAtSize(line, 7.5);
      pg.drawText(line, { x: Math.max(M.x, (A4.w - tw) / 2), y: 30 + (footer.length - 1 - j) * 10, size: 7.5, font: regular, color: GREY });
    });
    if (total > 1) {
      const pn = uiText("Seite {0} von {1}", i + 1, total);
      pg.drawText(pn, { x: A4.w - M.x - regular.widthOfTextAtSize(pn, 7.5), y: 18, size: 7.5, font: regular, color: GREY });
    }
  });
  return doc.save();
}

/** Datei aus dem Speicher als Bytes (für eingebettete Unterschriften). */
export async function readStored(stream: ReadableStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Dateiname: Formulartitel + Datum, ohne Sonderzeichen. */
export function pdfFileName(title: string, createdAt: Date, custom?: string) {
  const base = (custom || title).replace(/\{\{[^}]*\}\}/g, "").replace(/[^\p{L}\p{N} _-]/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "antwort";
  const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(createdAt);
  return `${base}-${day}.pdf`;
}
