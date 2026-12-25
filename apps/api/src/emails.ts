import { uiText, uiRegion, withLanguage } from "./uiLanguage";
import type { FormDefinition } from "@fobu/schema";
import { formatAnswer, formatSepa, indexForm, mandateText, maskIban, renderTemplate, richTextPlain, richTextToHtml, sepaValue } from "@fobu/engine";
import type { MailMessage } from "./mail";

export interface SubmissionView {
  id: string;
  createdAt: Date;
  status: string;
  answers: Record<string, unknown>;
  other: Record<string, string>;
  hidden: Record<string, string>;
  variables: Record<string, number | string>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const plainLabel = (s: string) => s.replace(/\*\*|\*/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

/** Sicheres Markdown → HTML (gemeinsamer Parser mit Formular und Editor: fett, kursiv, Links, Absätze, Listen). */
export function markdownToHtml(text: string): string {
  return richTextToHtml(text, { pStyle: "margin:0 0 14px" }).replace(/<(ul|ol)( start="\d+")?>/g, '<$1$2 style="margin:0 0 14px;padding-left:22px">');
}

const markdownToText = (text: string) => richTextPlain(text, "url");

function answerRows(def: FormDefinition, sub: SubmissionView) {
  const idx = indexForm(def);
  return idx.fields
    .filter((f) => sub.answers[f.id] !== undefined)
    // Bankdaten in Mails nur maskiert
    .map((f) => ({ label: plainLabel(renderTemplate(f.label, idx, ctx(sub))), value: f.type === "sepa" ? formatSepa(sub.answers[f.id], { mask: true }) : formatAnswer(f, sub.answers[f.id], sub.other[f.id]) }));
}

/** Bestätigung erteilter SEPA-Mandate (Zahlungsempfänger, Gläubiger-ID, Mandatsreferenz, Mandatstext). */
function sepaBlocks(def: FormDefinition, sub: SubmissionView, lang: string): { html: string; text: string } {
  const out = { html: "", text: "" };
  for (const f of indexForm(def).fields) {
    if (f.type !== "sepa") continue;
    const v = sepaValue(sub.answers[f.id]);
    if (!v?.reference) continue;
    const rows = [
      [uiText("Zahlungsempfänger"), f.creditorName],
      [uiText("Gläubiger-Identifikationsnummer"), f.creditorId],
      [uiText("Mandatsreferenz"), v.reference],
      [uiText("Kontoinhaber"), v.holder],
      ["IBAN", maskIban(v.iban)],
      [uiText("Art"), f.recurring ? uiText("Wiederkehrende Zahlungen") : uiText("Einmalige Zahlung")],
    ];
    out.html += `<div style="margin:20px 0;padding:16px;border:1px solid #e5e7eb;border-radius:10px"><p style="margin:0 0 8px;font-weight:600">${uiText("SEPA-Lastschriftmandat")}</p>${answersTable(rows.map(([label, value]) => ({ label: label!, value: value! })))}<p style="margin:10px 0 0;color:#4b5563;font-size:13px">${esc(mandateText(f, lang))}</p></div>`;
    out.text += ["", uiText("SEPA-Lastschriftmandat"), ...rows.map(([l, x]) => `${l}: ${x}`), mandateText(f, lang)].join("\n");
  }
  return out;
}

const ctx = (sub: SubmissionView) => ({ answers: sub.answers, other: sub.other, vars: sub.variables, hidden: sub.hidden });

function layout(accent: string, title: string, inner: string, footer: string) {
  return `<!doctype html><html lang="${uiRegion().slice(0, 2)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title></head>
<body style="margin:0;background:#f3f4f6;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#111827;font-size:15px;line-height:1.55">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden">
<tr><td style="height:4px;background:${accent}"></td></tr>
<tr><td style="padding:28px 28px 8px">${inner}</td></tr>
<tr><td style="padding:16px 28px 24px;color:#6b7280;font-size:12px">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

function answersTable(rows: Array<{ label: string; value: string }>) {
  if (!rows.length) return "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 16px">${rows
    .map(
      (r) =>
        `<tr><td style="padding:8px 0;border-top:1px solid #e5e7eb;color:#4b5563;font-size:13px;vertical-align:top;width:40%">${esc(r.label)}</td><td style="padding:8px 0 8px 12px;border-top:1px solid #e5e7eb;vertical-align:top;white-space:pre-wrap">${esc(r.value)}</td></tr>`,
    )
    .join("")}</table>`;
}

/** Feste Texte der Bestätigungsmails. Weitere Sprachen nutzen Englisch. */
export const MAIL_TEXTS = {
  de: {
    yourAnswers: "Deine Angaben",
    calendar: "Den Termin für deinen Kalender findest du im Anhang.",
    results: "Bisherige Ergebnisse ansehen",
    pollDecidedSubject: (t: string) => `Termin steht fest: ${t}`,
    pollDecidedLead: "Danke fürs Abstimmen! Der Termin steht fest:",
    cancelLead: "Du kannst nicht teilnehmen?",
    cancelLink: "Anmeldung stornieren",
    cancelTail: "– so bekommt jemand anderes deinen Platz.",
    editLead: "Etwas hat sich geändert?",
    editLink: "Angaben ändern",
    editTail: (until: string) => `– möglich bis ${until}.`,
    editOrCancelLink: "Angaben ändern oder stornieren",
    footer: (title: string) => `Du erhältst diese E-Mail, weil du das Formular „${title}“ ausgefüllt hast.`,
    waitlist: "Du stehst auf der Warteliste. Sobald ein Platz frei wird, rückst du automatisch nach und bekommst eine E-Mail.",
    promoted: "Gute Nachricht: Es ist ein Platz frei geworden – du bist von der Warteliste nachgerückt und jetzt fest angemeldet.",
    promotedSubject: (title: string) => `Du bist nachgerückt: ${title}`,
    updated: "Deine bisherigen Angaben wurden aktualisiert. Hier ist der neue Stand.",
    updatedSubject: (title: string) => `Angaben aktualisiert: ${title}`,
    ticket: "Dein Ticket",
    ticketHint: "Zeig diesen Code am Eingang – ausgedruckt oder auf dem Handy.",
  },
  en: {
    yourAnswers: "Your answers",
    calendar: "You'll find the date for your calendar attached.",
    results: "See the results so far",
    pollDecidedSubject: (t: string) => `Date confirmed: ${t}`,
    pollDecidedLead: "Thanks for voting! The date is set:",
    cancelLead: "Can't make it?",
    cancelLink: "Cancel registration",
    cancelTail: "– so someone else can take your place.",
    editLead: "Something changed?",
    editLink: "Change your answers",
    editTail: (until: string) => `– possible until ${until}.`,
    editOrCancelLink: "Change or cancel",
    footer: (title: string) => `You are receiving this email because you filled in the form “${title}”.`,
    waitlist: "You are on the waiting list. As soon as a place becomes free, you move up automatically and we'll email you.",
    promoted: "Good news: a place has become free – you have moved up from the waiting list and are now registered.",
    promotedSubject: (title: string) => `You're in: ${title}`,
    updated: "Your previous answers have been updated. Here is the current version.",
    updatedSubject: (title: string) => `Answers updated: ${title}`,
    ticket: "Your ticket",
    ticketHint: "Show this code at the entrance – printed or on your phone.",
  },
};
export type MailTexts = (typeof MAIL_TEXTS)["de"];
export const mailTexts = (lang: string): MailTexts => (lang.startsWith("de") ? MAIL_TEXTS.de : MAIL_TEXTS.en);

const fmtDate = (d: Date) => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(d);

export function teamNotification(opts: {
  def: FormDefinition;
  sub: SubmissionView;
  to: string[];
  subject?: string;
  replyTo?: string;
  adminUrl: string;
}): MailMessage {
  return withLanguage(opts.def.settings.language, () => {
    const { def, sub } = opts;
    const idx = indexForm(def);
    const subject = opts.subject ? renderTemplate(opts.subject, idx, ctx(sub)) : uiText("Neue Antwort: {0}", def.title);
    const rows = answerRows(def, sub);
    const html = layout(
      def.theme.colors.primary,
      subject,
      `<h1 style="margin:0 0 4px;font-size:20px">${esc(subject)}</h1>
  <p style="margin:0 0 16px;color:#6b7280">${esc(def.title)} · ${esc(fmtDate(sub.createdAt))}</p>
  ${answersTable(rows)}
  <p style="margin:0 0 8px"><a href="${esc(opts.adminUrl)}" style="color:${def.theme.colors.primary};font-weight:600">${uiText("Alle Antworten ansehen")}</a></p>`,
      uiText("Diese Benachrichtigung kommt von Fobu. Empfänger legst du im Editor unter „Automationen“ fest."),
    );
    const text = [subject, `${def.title} – ${fmtDate(sub.createdAt)}`, "", ...rows.map((r) => `${r.label}: ${r.value}`), "", uiText("Alle Antworten: {0}", opts.adminUrl)].join("\n");
    return { to: opts.to, subject, text, html, ...(opts.replyTo ? { replyTo: opts.replyTo } : {}) };
  });
}

export function confirmationMail(opts: {
  def: FormDefinition;
  sub: SubmissionView;
  to: string;
  subject: string;
  body: string;
  includeAnswers: boolean;
  replyTo?: string;
  /** Link zum Stornieren und/oder Ändern (nur wenn erlaubt). */
  manageUrl?: string;
  /** Was der Link erlaubt; bei „edit“/„both“ mit Frist. */
  manage?: { cancel: boolean; editUntil?: Date };
  /** Vorangestellter Hinweis, z. B. Warteliste oder Nachrücken. */
  notice?: string;
  ics?: string;
  /** Sprache der festen Texte. */
  lang?: string;
  /** Check-in: QR-Code (GIF, Base64) und lesbarer Code. */
  ticket?: { gifBase64: string; code: string };
  /** Offene Zahlung: Betrag, Positionen und Link zur Bezahlseite. */
  payment?: { amount: string; lines: Array<{ label: string; value: string }>; url: string };
  /** Ergebnisse für Teilnehmende (Terminumfrage, Live-Ergebnis). */
  resultsUrl?: string;
}): MailMessage {
  return withLanguage(opts.lang ?? opts.def.settings.language, () => {
    const L = mailTexts(opts.lang ?? opts.def.settings.language);
    const { def, sub } = opts;
    const idx = indexForm(def);
    const subject = renderTemplate(opts.subject, idx, ctx(sub));
    const body = renderTemplate(opts.body, idx, ctx(sub));
    const rows = opts.includeAnswers ? answerRows(def, sub) : [];
    const accent = def.theme.colors.primary;
    const notice = opts.notice
      ? `<p style="margin:0 0 16px;padding:12px 14px;border-left:4px solid ${accent};background:#f9fafb;border-radius:6px">${esc(opts.notice)}</p>`
      : "";
    const until = opts.manage?.editUntil ? new Intl.DateTimeFormat(uiRegion(), { dateStyle: "long", timeZone: "Europe/Berlin" }).format(opts.manage.editUntil) : null;
    const canCancel = opts.manage?.cancel ?? true;
    const [lead, linkText, tail] = until ? [L.editLead, canCancel ? L.editOrCancelLink : L.editLink, L.editTail(until)] : [L.cancelLead, L.cancelLink, L.cancelTail];
    const manage = opts.manageUrl
      ? `<p style="margin:16px 0 0;color:#4b5563;font-size:13px">${esc(lead)} <a href="${esc(opts.manageUrl)}" style="color:${accent}">${esc(linkText)}</a> ${esc(tail)}</p>`
      : "";
    const ticket = opts.ticket
      ? `<div style="margin:20px 0;padding:16px;border:1px solid #e5e7eb;border-radius:10px;text-align:center"><p style="margin:0 0 8px;font-weight:600">${esc(L.ticket)}</p><img src="cid:ticket-qr" width="200" height="200" alt="QR-Code ${esc(opts.ticket.code)}" style="display:block;margin:0 auto"><p style="margin:8px 0 0;font-family:monospace;font-size:18px;letter-spacing:2px">${esc(opts.ticket.code)}</p><p style="margin:6px 0 0;color:#6b7280;font-size:13px">${esc(L.ticketHint)}</p></div>`
      : "";
    const pay = opts.payment
      ? `<div style="margin:20px 0;padding:16px;border:1px solid #e5e7eb;border-radius:10px"><p style="margin:0 0 8px;font-weight:600">${esc(uiText("Zu zahlen: {0}", opts.payment.amount))}</p>${answersTable(opts.payment.lines)}<p style="margin:8px 0 0"><a href="${esc(opts.payment.url)}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:${accent};color:#fff;font-weight:600;text-decoration:none">${uiText("Jetzt bezahlen")}</a></p><p style="margin:8px 0 0;color:#6b7280;font-size:13px">${uiText("Online oder per Überweisung – je nachdem, was angeboten wird.")}</p></div>`
      : "";
    const cal = opts.ics ? `<p style="margin:12px 0 0;color:#4b5563;font-size:13px">${esc(L.calendar)}</p>` : "";
    const sepa = sepaBlocks(def, sub, opts.lang ?? opts.def.settings.language);
    const results = opts.resultsUrl ? `<p style="margin:16px 0 0"><a href="${esc(opts.resultsUrl)}" style="color:${accent};font-weight:600">${esc(L.results)}</a></p>` : "";
    const html = layout(
      accent,
      subject,
  `${notice}${markdownToHtml(body)}${pay}${sepa.html}${ticket}${rows.length ? `<p style="margin:16px 0 4px;font-weight:600">${esc(L.yourAnswers)}</p>${answersTable(rows)}` : ""}${results}${cal}${manage}`,
      esc(L.footer(def.title)),
    );
    const text = [
      ...(opts.notice ? [opts.notice, ""] : []),
      markdownToText(body),
      ...(rows.length ? ["", `${L.yourAnswers}:`, ...rows.map((r) => `${r.label}: ${r.value}`)] : []),
      ...(opts.payment ? ["", uiText("Zu zahlen: {0}", opts.payment.amount), ...opts.payment.lines.map((l) => `${l.label}: ${l.value}`), uiText("Jetzt bezahlen: {0}", opts.payment.url)] : []),
      ...(opts.ticket ? ["", `${L.ticket}: ${opts.ticket.code}`] : []),
      ...(opts.resultsUrl ? ["", `${L.results}: ${opts.resultsUrl}`] : []),
      ...(sepa.text ? [sepa.text] : []),
      ...(opts.manageUrl ? ["", `${linkText}: ${opts.manageUrl}`] : []),
    ].join("\n");
    return {
      to: opts.to,
      subject,
      text,
      html,
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
      ...(opts.ics || opts.ticket
        ? {
            attachments: [
              ...(opts.ics ? [{ filename: "termin.ics", content: opts.ics, contentType: "text/calendar; charset=utf-8; method=PUBLISH" }] : []),
              ...(opts.ticket ? [{ filename: "ticket.gif", content: opts.ticket.gifBase64, contentType: "image/gif", encoding: "base64" as const, cid: "ticket-qr" }] : []),
            ],
          }
        : {}),
    };
  });
}

/**
 * Mails des Freigabeprozesses.
 * - request/reminder: an Freigebende (mit Antworten und Link in die Antwortansicht)
 * - query: Rückfrage an die antwortende Person (mit Antwortlink)
 * - approved/rejected: Entscheidung an die antwortende Person
 */
export function approvalMail(opts: {
  kind: "request" | "reminder" | "query" | "approved" | "rejected";
  def: FormDefinition;
  sub: SubmissionView;
  to: string | string[];
  stepName?: string;
  dueAt?: Date | null;
  comment?: string | null;
  url: string;
}): MailMessage {
  return withLanguage(opts.def.settings.language, () => {
    const { def, sub, kind } = opts;
    const title = def.title;
    const subject = {
      request: uiText("Freigabe erbeten: {0}", title),
      reminder: uiText("Erinnerung – Freigabe überfällig: {0}", title),
      query: uiText("Rückfrage zu deiner Antwort: {0}", title),
      approved: uiText("Freigegeben: {0}", title),
      rejected: uiText("Abgelehnt: {0}", title),
    }[kind];
    const toTeam = kind === "request" || kind === "reminder";
    const lead = {
      request: uiText("Eine neue Antwort wartet auf deine Freigabe{0}.", opts.stepName ? (" " + uiText("(Schritt „{0}“)", opts.stepName)) : ""),
      reminder: uiText("Diese Freigabe ist überfällig{0}{1}.", opts.dueAt ? (" " + uiText("(Frist: {0})", fmtDate(opts.dueAt))) : "", opts.stepName ? (" " + uiText("– Schritt „{0}“", opts.stepName)) : ""),
      query: uiText("Zu deiner Antwort gibt es eine Rückfrage. Bitte antworte über den Link unten."),
      approved: uiText("Deine Antwort wurde freigegeben."),
      rejected: uiText("Deine Antwort wurde leider abgelehnt."),
    }[kind];
    const action = toTeam ? uiText("Antwort ansehen und entscheiden") : kind === "query" ? uiText("Rückfrage beantworten") : "";
    const rows = toTeam ? answerRows(def, sub) : [];
    const html = layout(
      def.theme.colors.primary,
      subject,
      `<h1 style="margin:0 0 4px;font-size:20px">${esc(subject)}</h1>
  <p style="margin:0 0 16px;color:#6b7280">${esc(title)} · ${esc(fmtDate(sub.createdAt))}</p>
  <p style="margin:0 0 14px">${esc(lead)}</p>
  ${opts.comment ? `<blockquote style="margin:0 0 16px;padding:10px 14px;border-left:3px solid ${def.theme.colors.primary};background:#f9fafb;white-space:pre-wrap">${esc(opts.comment)}</blockquote>` : ""}
  ${toTeam && opts.dueAt && kind === "request" ? `<p style="margin:0 0 14px;color:#4b5563">${esc(uiText("Bitte entscheide bis {0}.", fmtDate(opts.dueAt)))}</p>` : ""}
  ${answersTable(rows)}
  ${action ? `<p style="margin:0 0 8px"><a href="${esc(opts.url)}" style="color:${def.theme.colors.primary};font-weight:600">${esc(action)}</a></p>` : ""}`,
      toTeam ? uiText("Du bekommst diese Mail, weil du in diesem Formular als freigebende Person eingetragen bist.") : uiText("Diese Nachricht wurde automatisch versendet."),
    );
    const text = [subject, `${title} – ${fmtDate(sub.createdAt)}`, "", lead, ...(opts.comment ? ["", opts.comment] : []), "", ...rows.map((r) => `${r.label}: ${r.value}`), ...(action ? ["", `${action}: ${opts.url}`] : [])].join("\n");
    return { to: opts.to, subject, text, html };
  });
}

/** Zahlungseingang an die antwortende Person. */
export function paymentReceivedMail(opts: { def: FormDefinition; to: string; amount: string; reference: string }): MailMessage {
  return withLanguage(opts.def.settings.language, () => {
    const subject = uiText("Zahlung erhalten: {0}", opts.def.title);
    const accent = opts.def.theme.colors.primary;
    const html = layout(
      accent,
      subject,
      `<h1 style="margin:0 0 12px;font-size:20px">${esc(subject)}</h1><p style="margin:0 0 8px">${esc(uiText("Vielen Dank – wir haben {0} erhalten.", opts.amount))}</p><p style="margin:0;color:#6b7280">${esc(uiText("Referenz: {0}", opts.reference))}</p>`,
      uiText("Diese Nachricht wurde automatisch versendet."),
    );
    return { to: opts.to, subject, html, text: [subject, "", uiText("Vielen Dank – wir haben {0} erhalten.", opts.amount), uiText("Referenz: {0}", opts.reference)].join("\n") };
  });
}

/** Terminumfrage: Termin steht fest – an alle, die abgestimmt haben (mit Kalendereintrag). */
export function pollDecidedMail(opts: { def: FormDefinition; to: string; lang?: string; option: string; location?: string; message?: string | null; ics?: string; resultsUrl?: string }): MailMessage {
  return withLanguage(opts.lang ?? opts.def.settings.language, () => {
    const L = mailTexts(opts.lang ?? opts.def.settings.language);
    const subject = L.pollDecidedSubject(opts.def.title);
    const accent = opts.def.theme.colors.primary;
    const html = layout(
      accent,
      subject,
      `<h1 style="margin:0 0 12px;font-size:20px">${esc(opts.def.title)}</h1><p style="margin:0 0 10px">${esc(L.pollDecidedLead)}</p><p style="margin:0 0 14px;padding:12px 14px;border-left:4px solid ${accent};background:#f9fafb;border-radius:6px;font-size:17px;font-weight:600">${esc(opts.option)}${opts.location ? `<br><span style="font-weight:400;color:#4b5563;font-size:14px">${esc(opts.location)}</span>` : ""}</p>${opts.message ? markdownToHtml(opts.message) : ""}${opts.ics ? `<p style="margin:12px 0 0;color:#4b5563;font-size:13px">${esc(L.calendar)}</p>` : ""}${opts.resultsUrl ? `<p style="margin:16px 0 0"><a href="${esc(opts.resultsUrl)}" style="color:${accent}">${esc(L.results)}</a></p>` : ""}`,
      esc(L.footer(opts.def.title)),
    );
    const text = [subject, "", L.pollDecidedLead, opts.option, ...(opts.location ? [opts.location] : []), ...(opts.message ? ["", markdownToText(opts.message)] : []), ...(opts.resultsUrl ? ["", `${L.results}: ${opts.resultsUrl}`] : [])].join("\n");
    return { to: opts.to, subject, html, text, ...(opts.ics ? { attachments: [{ filename: "termin.ics", content: opts.ics, contentType: "text/calendar; charset=utf-8; method=PUBLISH" }] } : {}) };
  });
}

/** Bestätigungscode für ein E-Mail-Feld mit „per Code bestätigen“. */
export function emailCodeMail(opts: { def: FormDefinition; to: string; code: string; lang?: string }): MailMessage {
  return withLanguage(opts.lang ?? opts.def.settings.language, () => {
    const de = (opts.lang ?? opts.def.settings.language).startsWith("de");
    const subject = de ? uiText("Dein Bestätigungscode: {0}", opts.code) : uiText("Your confirmation code: {0}", opts.code);
    const lead = de ? uiText("Gib diesen Code im Formular „{0}“ ein, um deine E-Mail-Adresse zu bestätigen:", opts.def.title) : uiText("Enter this code in the form “{0}” to confirm your email address:", opts.def.title);
    const hint = de ? uiText("Der Code ist 15 Minuten gültig. Falls du das nicht warst, kannst du diese Nachricht ignorieren.") : uiText("The code is valid for 15 minutes. If this wasn't you, you can ignore this message.");
    const accent = opts.def.theme.colors.primary;
    const html = layout(
      accent,
      subject,
      `<h1 style="margin:0 0 12px;font-size:20px">${esc(opts.def.title)}</h1><p style="margin:0 0 14px">${esc(lead)}</p><p style="margin:0 0 14px;font-size:30px;font-weight:700;letter-spacing:6px;font-family:ui-monospace,Menlo,Consolas,monospace">${esc(opts.code)}</p><p style="margin:0;color:#6b7280;font-size:13px">${esc(hint)}</p>`,
      esc(mailTexts(opts.lang ?? opts.def.settings.language).footer(opts.def.title)),
    );
    return { to: opts.to, subject, html, text: [lead, "", opts.code, "", hint].join("\n") };
  });
}
