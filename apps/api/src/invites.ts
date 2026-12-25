import { uiText, uiRegion, withLanguage } from "./uiLanguage";
import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { Automations, type Field, type FormDefinition } from "@fobu/schema";
import { inviteAnswers, isMailQuestion, MAIL_MAX_CHOICES, type MailQuestion, type MailQuestionOptions, mailQuestion } from "@fobu/engine";
import { confirmedUsage } from "./registrations";
import { type Db, schema } from "./db/client";
import { markdownToHtml } from "./emails";
import { newId } from "./ids";
import type { MailMessage } from "./mail";
import { HttpError } from "./services";

export const newInviteToken = () => randomBytes(15).toString("base64url");
export const isInviteToken = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{16,30}$/.test(s);

const EMAIL = /^[^\s@<>;,]+@[^\s@<>;,]+\.[^\s@<>;,]{2,}$/;

/**
 * Empfängerliste aus eingefügtem Text: eine Person pro Zeile.
 * Erkennt „mail@x.de“, „Name <mail@x.de>“, „Name; mail@x.de“, „mail@x.de, Name“ (auch aus Excel kopiert, Tab-getrennt).
 */
export function parseRecipients(text: string): { people: Array<{ email: string; name: string | null }>; invalid: string[] } {
  const people: Array<{ email: string; name: string | null }> = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const angle = /^(.*?)<([^>]+)>\s*$/.exec(line);
    let email: string | undefined;
    let name: string | null = null;
    if (angle) {
      email = angle[2]!.trim();
      name = angle[1]!.replace(/["']/g, "").trim() || null;
    } else {
      const parts = line.split(/[;,\t]/).map((p) => p.trim()).filter(Boolean);
      email = parts.find((p) => EMAIL.test(p));
      const rest = parts.filter((p) => p !== email);
      name = rest.length ? rest.join(" ") : null;
    }
    email = email?.toLowerCase();
    if (!email || !EMAIL.test(email)) {
      invalid.push(line);
      continue;
    }
    if (seen.has(email)) continue;
    seen.add(email);
    people.push({ email, name: name?.slice(0, 120) ?? null });
  }
  return { people, invalid };
}

/** Spaltenname → Platzhalter-Schlüssel („Schule/Ort“ → „schule_ort“). */
export function columnKey(label: string): string {
  const k = label
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  return /^[a-z]/.test(k) ? k : k ? `s_${k}` : "";
}

/** Eine Zeile aus Excel (Tab), CSV (; oder ,) – Anführungszeichen werden beachtet. */
function splitRow(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && !cur.trim()) quoted = true;
    else if (ch === sep) out.push(cur.trim()), (cur = "");
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const EMAIL_HEADER = /^(e-?mail|e-?mail-?adresse|mail|email address)$/i;

export interface RecipientRow {
  email: string;
  name: string | null;
  data: Record<string, string>;
}

/**
 * Tabelle mit Kopfzeile (aus Excel/CSV): Spalte „E-Mail“ ist Pflicht, „Name“ bzw. „Vorname“ + „Nachname“ ergeben den Namen,
 * alle Spalten (außer E-Mail) stehen zusätzlich als Platzhalter bereit. Ohne Kopfzeile: wie `parseRecipients`.
 */
export function parseRecipientTable(text: string): { people: RecipientRow[]; columns: Array<{ key: string; label: string }>; invalid: string[] } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const head = lines[0] ?? "";
  const sep = head.includes("\t") ? "\t" : head.split(";").length > head.split(",").length ? ";" : ",";
  const cells = splitRow(head, sep);
  const emailCol = cells.findIndex((c) => EMAIL_HEADER.test(c));
  if (emailCol < 0) {
    const r = parseRecipients(text);
    return { people: r.people.map((p) => ({ ...p, data: {} })), columns: [], invalid: r.invalid };
  }
  const columns: Array<{ key: string; label: string; idx: number }> = [];
  cells.forEach((label, idx) => {
    const key = columnKey(label);
    if (idx !== emailCol && key && !["name", "email"].includes(key) && !columns.some((c) => c.key === key)) columns.push({ key, label: label.slice(0, 60), idx });
  });
  const find = (re: RegExp) => cells.findIndex((c) => re.test(c.trim()));
  const nameCol = find(/^(name|vor- und nachname|vollständiger name|full name)$/i);
  const firstCol = find(/^(vorname|first ?name)$/i);
  const lastCol = find(/^(nachname|last ?name|familienname)$/i);
  const people: RecipientRow[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const row = splitRow(line, sep);
    const email = row[emailCol]?.toLowerCase().trim();
    if (!email || !EMAIL.test(email)) {
      invalid.push(line.trim());
      continue;
    }
    if (seen.has(email)) continue;
    seen.add(email);
    const name = (nameCol >= 0 ? row[nameCol] : [firstCol >= 0 ? row[firstCol] : "", lastCol >= 0 ? row[lastCol] : ""].filter(Boolean).join(" "))?.trim() || null;
    const data: Record<string, string> = {};
    for (const c of columns) if (row[c.idx]) data[c.key] = row[c.idx]!.slice(0, 500);
    people.push({ email, name: name?.slice(0, 120) ?? null, data });
  }
  return { people, columns: columns.map(({ key, label }) => ({ key, label })), invalid };
}

export async function addInvitees(db: Db, formId: string, people: Array<{ email: string; name: string | null; recipientId?: string; data?: Record<string, string> }>) {
  if (!people.length) return 0;
  const rows = await db
    .insert(schema.invitees)
    .values(people.map((p) => ({ id: newId(), formId, email: p.email, name: p.name, token: newInviteToken(), recipientId: p.recipientId ?? null, data: p.data ?? {} })))
    .onConflictDoNothing()
    .returning({ id: schema.invitees.id });
  return rows.length;
}

/**
 * Noch nicht versendete (oder ausgewählte) Einladungen als Mail-Jobs anlegen.
 * `at`: später versenden – die Einladungen gelten bis dahin als „geplant“; verschickt wird nur, was dann noch geplant ist.
 */
export async function sendInvites(db: Db, formId: string, ids?: string[], at?: Date) {
  return db.transaction(async (tx) => {
    const which = and(eq(schema.invitees.formId, formId), isNull(schema.invitees.completedAt), ids?.length ? inArray(schema.invitees.id, ids) : and(isNull(schema.invitees.sentAt), isNull(schema.invitees.scheduledAt)));
    if (at) {
      const claimed = await tx
        .update(schema.invitees)
        .set({ scheduledAt: at })
        .where(and(which, isNull(schema.invitees.sentAt)))
        .returning({ id: schema.invitees.id });
      if (claimed.length)
        await tx.insert(schema.jobs).values(claimed.map((c) => ({ id: newId(), type: "email", runAt: at, payload: { type: "email", kind: "invite", formId, inviteeId: c.id, reminder: false, scheduled: true } })));
      return claimed.length;
    }
    const claimed = await tx.update(schema.invitees).set({ sentAt: sql`now()`, scheduledAt: null }).where(which).returning({ id: schema.invitees.id });
    if (claimed.length)
      await tx.insert(schema.jobs).values(claimed.map((c) => ({ id: newId(), type: "email", payload: { type: "email", kind: "invite", formId, inviteeId: c.id, reminder: false } })));
    return claimed.length;
  });
}

/** Geplanten Versand aufheben: Einladungen wieder „neu“, wartende Jobs entfernen. */
export async function unscheduleInvites(db: Db, formId: string) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(schema.invitees)
      .set({ scheduledAt: null })
      .where(and(eq(schema.invitees.formId, formId), isNull(schema.invitees.sentAt), isNotNull(schema.invitees.scheduledAt)))
      .returning({ id: schema.invitees.id });
    await tx.delete(schema.jobs).where(and(eq(schema.jobs.status, "pending"), sql`${schema.jobs.payload}->>'formId' = ${formId}`, sql`${schema.jobs.payload}->>'scheduled' = 'true'`));
    return rows.length;
  });
}

/** Fällige Erinnerungen anlegen – nur an Personen, die noch nicht geantwortet und sich nicht abgemeldet haben. */
export async function scheduleReminders(db: Db, now = new Date()) {
  const forms = await db.select({ id: schema.forms.id, automations: schema.forms.automations }).from(schema.forms).where(eq(schema.forms.status, "live"));
  let n = 0;
  for (const f of forms) {
    const inv = Automations.safeParse(f.automations ?? {});
    if (!inv.success || !inv.data.invitations.reminders.enabled) continue;
    const { afterDays, max } = inv.data.invitations.reminders;
    const due = new Date(now.getTime() - afterDays * 864e5);
    const claimed = await db
      .update(schema.invitees)
      .set({ remindedAt: now, reminders: sql`${schema.invitees.reminders} + 1` })
      .where(
        and(
          eq(schema.invitees.formId, f.id),
          isNotNull(schema.invitees.sentAt),
          isNull(schema.invitees.completedAt),
          eq(schema.invitees.optedOut, 0),
          lt(schema.invitees.reminders, max),
          sql`coalesce(${schema.invitees.remindedAt}, ${schema.invitees.sentAt}) < ${due.toISOString()}::timestamptz`,
        ),
      )
      .returning({ id: schema.invitees.id });
    if (claimed.length) {
      await db.insert(schema.jobs).values(claimed.map((c) => ({ id: newId(), type: "email", payload: { type: "email", kind: "invite", formId: f.id, inviteeId: c.id, reminder: true } })));
      n += claimed.length;
    }
  }
  return n;
}

/** Prüft den Einladungslink beim Absenden (unter der Formular-Sperre) und gibt die Einladung zurück. */
/** `required`: Formular erlaubt nur eine Antwort je Einladungslink (Einstellung „limitOnePer: token“). */
export async function checkInvite(tx: Db, form: { id: string; automations: unknown }, token: unknown, required = false) {
  const onlyInvited = required || (Automations.safeParse(form.automations ?? {}).data?.invitations.onlyInvited ?? false);
  if (!isInviteToken(token)) {
    if (onlyInvited) throw new HttpError(403, uiText("Dieses Formular ist nur über einen persönlichen Einladungslink erreichbar."));
    return null;
  }
  const [inv] = await tx.select().from(schema.invitees).where(and(eq(schema.invitees.token, token), eq(schema.invitees.formId, form.id))).limit(1);
  if (!inv) {
    if (onlyInvited) throw new HttpError(403, uiText("Dieser Einladungslink ist ungültig."));
    return null;
  }
  if (inv.completedAt) throw new HttpError(409, uiText("Mit diesem Einladungslink wurde schon geantwortet. Vielen Dank!"));
  return inv;
}

/** Platzhalter {{invite:name|Ersatz}} und {{invite:<spalte>|Ersatz}} aus der Empfängerliste. */
const fill = (s: string, name: string | null, data: Record<string, string> = {}) =>
  s.replace(/\{\{invite:([a-z][a-z0-9_]*)(?:\|([^}]*))?\}\}/g, (_m, key: string, fb: string | undefined) => (key === "name" ? name : data[key]) || fb || "");
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const LOGO_HEIGHT = { s: 32, m: 44, l: 60, xl: 80 } as const;
const MAX_MAIL_LOGO = 1024 * 1024;

/**
 * Logo-Adresse für Mails: Original als PNG/JPEG/GIF bis 1 MB, sonst die Web-Fassung, wenn sie PNG/JPEG ist.
 * WebP und SVG zeigen viele Mailprogramme (Outlook, Gmail) nicht – dann kein Logo.
 */
export async function mailLogoUrl(db: Db, logoUrl: string | undefined, baseUrl: string): Promise<string | null> {
  if (!logoUrl) return null;
  const m = /^\/api\/v1\/public\/assets\/([A-Za-z0-9_-]{16,64})/.exec(logoUrl);
  if (!m) return /^https:\/\/[^\s]+$/i.test(logoUrl) && !/\.(svg|webp)(\?|#|$)/i.test(logoUrl) ? logoUrl : null;
  const [a] = await db.select({ mime: schema.assets.mime, size: schema.assets.size, webKey: schema.assets.webKey }).from(schema.assets).where(eq(schema.assets.publicToken, m[1]!));
  if (!a) return null;
  const abs = `${baseUrl}${logoUrl.split(/[?#]/)[0]}`;
  if (["image/png", "image/jpeg", "image/gif"].includes(a.mime) && a.size <= MAX_MAIL_LOGO) return `${abs}?original=1`;
  if (a.webKey && /\.(png|jpe?g)$/.test(a.webKey)) return abs;
  return null;
}

/**
 * Link, der das Formular mit dieser Antwort vorbelegt öffnet (`fbm` sagt dem Formular, woher die Antwort kommt).
 * `direct`: Die Antwort wird gleich gespeichert („sofort werten“, `fbd=1`).
 */
export const answerLink = (link: string, key: string, value: string, direct = false) =>
  `${link}${link.includes("?") ? "&" : "?"}${encodeURIComponent(key)}=${encodeURIComponent(value)}&fbm=${encodeURIComponent(key)}${direct ? "&fbd=1" : ""}`;

function questionHtml(q: MailQuestion, link: string, accent: string, direct: boolean): string {
  const f = q.field;
  const btn = "text-decoration:none;font-weight:600;border:2px solid " + accent + ";border-radius:8px;color:" + accent + ";background:#ffffff";
  const completes = new Set(direct ? q.completes : []);
  const href = (value: string) => esc(answerLink(link, f.key, value, completes.has(value)));
  let opts: string;
  if (q.kind === "choices") {
    opts = q.options.map((o) => `<a href="${href(o.value)}" style="display:block;margin:0 0 8px;padding:12px 16px;${btn}">${esc(o.label)}</a>`).join("");
  } else if (q.kind === "yesno") {
    opts = q.options.map((o) => `<a href="${href(o.value)}" style="display:inline-block;margin:0 8px 8px 0;padding:12px 28px;${btn}">${esc(o.label)}</a>`).join("");
  } else if (q.kind === "rows") {
    // Je Zeile (Termin bzw. Matrixzeile) eigene kleine Knöpfe; brechen auf dem Handy unter die Beschriftung.
    opts = q
      .rows!.map(
        (r) =>
          `<div style="margin:0 0 12px"><div style="margin:0 0 6px;font-weight:600;color:#111827">${esc(r.label)}</div>${r.options
            .map((o) => `<a href="${href(o.value)}" style="display:inline-block;margin:0 6px 6px 0;padding:7px 12px;font-size:14px;${btn.replace("2px", "1px")}">${esc(o.label)}</a>`)
            .join("")}</div>`,
      )
      .join("");
  } else {
    // Zahlen (Bewertung, NPS, Skala, Schieberegler): feste Knopfbreite, bricht auf schmalen Bildschirmen von selbst um.
    const glyph = f.type === "rating" ? ({ star: "&#9733;", heart: "&#9829;", thumb: "", number: "" } as const)[f.icon] : "";
    const wide = q.options.some((o) => o.label.length > 3);
    opts = q.options
      .map(
        (o) =>
          `<a href="${href(o.value)}" aria-label="${esc(f.type === "rating" ? `${o.label} von ${q.options.length}` : o.label)}" style="display:inline-block;box-sizing:border-box;${wide ? "min-width:36px;padding-left:8px;padding-right:8px;" : "width:36px;"}margin:0 4px 6px 0;padding-top:${glyph ? "6px" : "9px"};padding-bottom:${glyph ? "5px" : "9px"};text-align:center;line-height:1.2;${btn.replace("2px", "1px")}">${glyph ? `<span style="display:block;font-size:18px">${glyph}</span>` : ""}${esc(o.label)}</a>`,
      )
      .join("");
  }
  const first = q.options[0]?.label ?? "";
  const last = q.options.at(-1)?.label ?? "";
  const ends = q.ends?.min || q.ends?.max ? `<div style="margin:2px 0 0;font-size:12px;color:#4b5563">${[q.ends.min ? `${esc(first)} = ${esc(q.ends.min)}` : "", q.ends.max ? `${esc(last)} = ${esc(q.ends.max)}` : ""].filter(Boolean).join(" &middot; ")}</div>` : "";
  const single = !q.following.length && !q.more;
  const all = q.rows ? q.rows.flatMap((r) => r.options) : q.options;
  const hint =
    direct && completes.size === all.length && q.kind === "rows"
      ? uiText("Ein Klick genügt – deine Angabe wird gleich gespeichert. Die übrigen kannst du danach auf der Seite oder hier mit weiteren Klicks ergänzen.")
      : direct && completes.size === all.length && f.type === "multiple_choice"
        ? uiText("Ein Klick genügt – deine Auswahl wird gleich gespeichert. Weitere Antworten kannst du hier oder auf der Seite dazunehmen.")
        : direct && completes.size === all.length
      ? uiText("Ein Klick genügt – deine Antwort wird gleich gespeichert. Mit einem Klick auf eine andere Antwort kannst du sie ändern.")
      : q.kind === "rows"
        ? uiText("Ein Klick öffnet das Formular mit dieser Angabe – dort trägst du die übrigen ein.")
        : f.type === "multiple_choice"
          ? uiText("Weitere Antworten kreuzt du danach im Formular an.")
          : single
            ? uiText("Ein Klick öffnet das Formular mit deiner Antwort – dort nur noch absenden.")
            : uiText("Ein Klick öffnet das Formular mit deiner Antwort – dort geht es weiter.");
  return `<div style="margin:22px 0;padding:18px;border:1px solid #e5e7eb;border-radius:10px;background:#fafafa">
<div style="margin:0 0 12px;font-size:17px;font-weight:600;color:#111827">${esc(plainText(f.label))}</div>
<div>${opts}</div>${ends}
<div style="margin:8px 0 0;font-size:13px;color:#4b5563">${hint}</div></div>`;
}

function teaserHtml(q: MailQuestion, link: string): string {
  if (!q.following.length) return "";
  const rows = q.following
    .map((l) => `<div style="margin:0 0 8px;padding:10px 14px;border:1px dashed #d1d5db;border-radius:8px;background:#f9fafb"><div style="color:#4b5563">${esc(l)}</div><div style="font-size:12px;color:#6b7280">Nach der ersten Antwort</div></div>`)
    .join("");
  const more = q.more ? `<div style="font-size:13px;color:#4b5563">+ ${q.more} ${uiText("weitere")} ${q.more === 1 ? uiText("Frage") : uiText("Fragen")}</div>` : "";
  return `<a href="${esc(link)}" style="display:block;margin:0 0 22px;text-decoration:none;color:inherit"><div style="margin:0 0 8px;font-size:13px;font-weight:600;color:#374151">${uiText("Danach geht es im Formular weiter:")}</div>${rows}${more}</a>`;
}

const plainText = (s: string) => s.replace(/\*\*|__|\*|_/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();

export interface InviteMailOptions {
  def: FormDefinition;
  to: string;
  name: string | null;
  subject: string;
  body: string;
  link: string;
  stopUrl: string;
  reminder: boolean;
  /** Erste Frage zum Anklicken (siehe `mailQuestion`). */
  question?: MailQuestion | null;
  /** Folgefragen gesperrt andeuten. */
  teaseNext?: boolean;
  /** Klick in der Mail zählt sofort als Antwort (wo ein Klick das Formular vollständig beantwortet). */
  direct?: boolean;
  logoUrl?: string | null;
  /** Testmail aus dem Editor: Hinweis statt persönlichem Link. */
  test?: boolean;
  /** Zusatzspalten aus der Empfängerliste (Platzhalter). */
  data?: Record<string, string>;
  /**
   * Fußzeile: „stop“ = „Keine Erinnerungen mehr“ (Standard), „unsubscribe“ = Abmeldung von der Empfängerliste,
   * „none“ = kein Abmeldelink (Liste ohne Abmeldung, z. B. Mitglieder).
   */
  footer?: { kind: "stop" } | { kind: "unsubscribe"; url: string; listName: string } | { kind: "none" };
}

export function inviteMail(opts: InviteMailOptions): MailMessage {
  return withLanguage(opts.def.settings.language, () => renderInvite(opts));
}

function renderInvite(opts: InviteMailOptions): MailMessage {
  const { def, question: q } = opts;
  const accent = def.theme.colors.primary;
  const subject = (opts.test ? "[Test] " : "") + (opts.reminder ? (uiText("Erinnerung:") + " ") : "") + fill(opts.subject, opts.name, opts.data);
  const body = fill(opts.body, opts.name, opts.data);
  const footer = opts.footer ?? { kind: "stop" };
  const remindNote = opts.reminder ? (uiText("Du hast noch nicht geantwortet, deshalb diese Erinnerung.") + " ") : "";
  const footHtml =
    footer.kind === "unsubscribe"
      ? `${remindNote}<a href="${esc(footer.url)}" style="color:#6b7280">${esc(uiText("Keine Einladungen mehr aus „{0}“", footer.listName))}</a>`
      : footer.kind === "none"
        ? remindNote
        : `${remindNote}<a href="${esc(opts.stopUrl)}" style="color:#6b7280">${uiText("Keine Erinnerungen mehr")}</a>`;
  const footText = footer.kind === "unsubscribe" ? uiText("Keine Einladungen mehr aus „{0}“: {1}", footer.listName, footer.url) : footer.kind === "none" ? "" : uiText("Keine Erinnerungen mehr: {0}", opts.stopUrl);
  const align = def.theme.logoAlign;
  const logo = opts.logoUrl
    ? `<div style="margin:0 0 20px;text-align:${align}"><img src="${esc(opts.logoUrl)}" alt="${esc(def.title)}" height="${LOGO_HEIGHT[def.theme.logoSize]}" style="height:${LOGO_HEIGHT[def.theme.logoSize]}px;width:auto;max-width:100%;border:0"></div>`
    : "";
  const cta = q
    ? `<p style="margin:0 0 6px;color:#4b5563;font-size:13px">${q.following.length || q.more ? uiText("Lieber von vorn im Formular?") : uiText("Lieber im Formular antworten?")} <a href="${esc(opts.link)}" style="color:${accent};font-weight:600">${esc(uiText("{0} öffnen", def.title))}</a></p>`
    : `<p style="margin:20px 0"><a href="${esc(opts.link)}" style="display:inline-block;background:${accent};color:#fff;text-decoration:none;font-weight:600;padding:12px 18px;border-radius:8px">${esc(uiText("{0} öffnen", def.title))}</a></p>`;
  const note = opts.test ? uiText("Testmail – die Links öffnen das Formular ohne persönliche Einladung.") : uiText("Der Link ist persönlich – bitte nicht weiterleiten.");
  const html = `<!doctype html><html lang="${uiRegion().slice(0, 2)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#f3f4f6;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;font-size:15px;line-height:1.55">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:10px;overflow:hidden">
<tr><td style="height:4px;background:${accent}"></td></tr>
<tr><td style="padding:28px">
${logo}${markdownToHtml(body)}
${q ? questionHtml(q, opts.link, accent, !!opts.direct && !opts.test) + (opts.teaseNext !== false ? teaserHtml(q, opts.link) : "") : ""}${cta}
<p style="margin:0;color:#6b7280;font-size:13px">${note}</p>
</td></tr>
${footHtml ? `<tr><td style="padding:0 28px 24px;color:#6b7280;font-size:12px">${footHtml}</td></tr>` : ""}
</table></td></tr></table></body></html>`;
  const textOpts = q ? (q.rows ? q.rows.flatMap((r) => r.options.map((o) => ({ label: `${r.label} – ${o.label}`, value: o.value }))) : q.options) : [];
  const directSet = new Set(opts.direct && !opts.test && q ? q.completes : []);
  const choices = q && textOpts.length <= MAIL_MAX_CHOICES * 3 && q.kind !== "numbers" ? ["", plainText(q.field.label), ...textOpts.map((o) => `- ${o.label}: ${answerLink(opts.link, q.field.key, o.value, directSet.has(o.value))}`)] : [];
  const text = [body, ...choices, "", `${def.title}: ${opts.link}`, "", note, ...(footText ? [footText] : [])].join("\n");
  return {
    to: opts.to,
    subject,
    text,
    html,
    // Ein-Klick-Abmeldung im Mailprogramm (RFC 8058) – nur bei Listen mit Abmeldung.
    ...(footer.kind === "unsubscribe" ? { headers: { "List-Unsubscribe": `<${footer.url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
  };
}

/** Bisherige Antwort + weiterer Klick aus der Mail (Mehrfachauswahl, Terminumfrage, Matrix ergänzen; sonst ersetzen). */
export function mergeMailClick(field: Field, before: unknown, click: unknown): unknown {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : v === undefined ? [] : [String(v)]);
  if (field.type === "multiple_choice" && Array.isArray(before) && Array.isArray(click)) return [...new Set([...list(before), ...list(click)])];
  if ((field.type === "poll" || field.type === "matrix") && before && typeof before === "object" && click && typeof click === "object") {
    const out: Record<string, unknown> = { ...(before as Record<string, unknown>) };
    for (const [row, v] of Object.entries(click as Record<string, unknown>)) out[row] = field.type === "matrix" && field.multiple ? [...new Set([...list(out[row]), ...list(v)])] : v;
    return out;
  }
  return click;
}

/** Ausgebuchte Optionen (ohne Warteliste werden sie in der Mail weggelassen). */
export async function fullChoices(db: Db, formId: string, def: FormDefinition): Promise<Set<string>> {
  const usage = await confirmedUsage(db, formId, def);
  return new Set([...usage].filter(([, u]) => u.used >= u.capacity).map(([k]) => k.split(":")[1]!));
}

/** Frage für die Mail dieser Person – nur wenn eingeschaltet und der Fragetyp passt. */
export function questionFor(def: FormDefinition, settings: { questionInMail: boolean }, person: { email: string; name: string | null }, opts: MailQuestionOptions = {}): MailQuestion | null {
  if (!settings.questionInMail) return null;
  const q = mailQuestion(def, inviteAnswers(def, person), opts);
  return isMailQuestion(q) ? q : null;
}
