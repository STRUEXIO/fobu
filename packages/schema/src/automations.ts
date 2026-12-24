import { z } from "zod";
import { Id, RichText } from "./common";
import { Condition } from "./logic";

/*
 * Automationen gehören zum Formular, aber NICHT zur öffentlichen Definition:
 * Empfängeradressen und Webhook-Ziele dürfen nie an Ausfüllende ausgeliefert werden.
 * Gespeichert in forms.automations, nur über die Verwaltungs-API sichtbar.
 */

const email = z.string().trim().toLowerCase().email().max(254);

/** Benachrichtigung ans Team bei jeder (passenden) Antwort. */
export const TeamNotification = z.object({
  id: Id,
  enabled: z.boolean().default(true),
  to: z.array(email).min(1).max(20),
  /** Betreff mit Platzhaltern, z. B. „Neue Anmeldung: {{field:vorname}}“. Leer = Standard. */
  subject: z.string().max(300).optional(),
  /** Nur senden, wenn die Bedingung zutrifft (z. B. NPS ≤ 6 → Kundenservice). */
  when: Condition.optional(),
  /** Antwort-an: Adresse aus einem E-Mail-Feld, damit „Antworten“ direkt bei der Person landet. */
  replyToFieldId: Id.optional(),
  /** Antwort als PDF anhängen. */
  attachPdf: z.boolean().default(false),
});
export type TeamNotification = z.infer<typeof TeamNotification>;

/** Bestätigung an die ausfüllende Person (Adresse aus einem E-Mail-Feld). */
export const Confirmation = z.object({
  enabled: z.boolean().default(false),
  emailFieldId: Id.optional(),
  subject: z.string().max(300).default("Danke für deine Antwort"),
  /** Text mit Platzhaltern und einfachem Markdown. */
  body: RichText.default("Hallo {{field:name|}},\n\nvielen Dank! Wir haben deine Angaben erhalten."),
  includeAnswers: z.boolean().default(true),
  replyTo: email.optional(),
  /** Kalenderdatei (.ics) anhängen, wenn eine gewählte Option einen Termin hat. */
  attachCalendar: z.boolean().default(true),
  /** QR-Code fürs Einchecken am Eingang mitschicken (nur bestätigte Anmeldungen). */
  includeTicket: z.boolean().default(false),
  /** Link zum Selbst-Stornieren mitschicken (gibt den Platz frei, Warteliste rückt nach). */
  allowCancel: z.boolean().default(false),
  /**
   * PDF anhängen – als Antwortkopie oder einfaches Dokument (z. B. Teilnahmebestätigung):
   * Titel und Text mit Platzhaltern, optional gefolgt von den Angaben.
   */
  pdf: z
    .object({
      enabled: z.boolean().default(false),
      title: z.string().max(200).optional(),
      intro: RichText.optional(),
      includeAnswers: z.boolean().default(true),
      fileName: z.string().max(80).optional(),
    })
    .default({ enabled: false, includeAnswers: true }),
  /** Betreff und Text je weiterer Formularsprache; fehlt etwas, gilt die Grundsprache. */
  translations: z.record(z.string().min(2).max(10), z.object({ subject: z.string().max(300).optional(), body: RichText.optional() })).default({}),
});
export type Confirmation = z.infer<typeof Confirmation>;

export const Webhook = z.object({
  id: Id,
  enabled: z.boolean().default(true),
  url: z.string().url().max(2000).refine((u) => /^https?:\/\//i.test(u), "Nur http(s)-Adressen"),
  /** Signaturschlüssel (HMAC-SHA256). Wird serverseitig erzeugt. */
  secret: z.string().min(16).max(200),
  when: Condition.optional(),
});
export type Webhook = z.infer<typeof Webhook>;

/** Regelmäßiger Auswertungsbericht per E-Mail. */
export const Report = z.object({
  enabled: z.boolean().default(false),
  to: z.array(email).max(20).default([]),
  frequency: z.enum(["weekly", "monthly"]).default("monthly"),
});
export type Report = z.infer<typeof Report>;

/** Text und Erinnerungen für persönliche Einladungen. */
export const Invitations = z.object({
  subject: z.string().max(300).default("Deine Meinung ist gefragt"),
  body: RichText.default("Hallo {{invite:name|}},\n\nwir würden uns freuen, wenn du dir kurz Zeit für unser Formular nimmst."),
  /** Formular nur über persönliche Links ausfüllbar. */
  onlyInvited: z.boolean().default(false),
  /** Erste Frage direkt in der Mail zum Anklicken (sofern der Fragetyp passt). */
  questionInMail: z.boolean().default(false),
  /** Darunter die nächsten Fragen gesperrt andeuten. */
  teaseNext: z.boolean().default(true),
  /** Klick in der Mail: confirm = Formular öffnet mit der Antwort, direct = Antwort wird gleich gespeichert (wo ein Klick genügt). */
  answerOnClick: z.enum(["confirm", "direct"]).default("confirm"),
  reminders: z.object({
    enabled: z.boolean().default(false),
    afterDays: z.number().int().min(1).max(60).default(4),
    max: z.number().int().min(1).max(5).default(2),
  }).default({ enabled: false, afterDays: 4, max: 2 }),
});
export type Invitations = z.infer<typeof Invitations>;

/**
 * Dokumentvorlage (PDF): Teilnahmebescheinigung, Rechnung/Quittung oder Brief.
 * Text mit Platzhaltern; Rechnungen/Quittungen bekommen die Positionen aus der Zahlung und eine laufende Nummer.
 */
export const DocumentTemplate = z.object({
  id: Id,
  name: z.string().trim().min(1).max(80),
  kind: z.enum(["certificate", "invoice", "letter"]).default("letter"),
  /** Überschrift im Dokument (Platzhalter erlaubt). */
  title: z.string().max(200).default(""),
  /** Haupttext: Markdown mit Platzhaltern. */
  body: RichText.default(""),
  /** Absender/Briefkopf, mehrzeilig (z. B. Verein, Anschrift). */
  sender: z.string().max(500).optional(),
  /** Empfänger, mehrzeilig mit Platzhaltern (Rechnung/Brief). */
  recipient: z.string().max(500).optional(),
  /** Fußzeile, z. B. Bankverbindung, Steuerhinweis. */
  footer: z.string().max(500).optional(),
  /** Ort/Datum und Unterschriftszeile (Bescheinigung/Brief), z. B. „Dr. Ada Muster, Kursleitung“. */
  signer: z.string().max(120).optional(),
  /** Angaben der Antwort anhängen (Brief). */
  includeAnswers: z.boolean().default(false),
  /** Laufende Nummer, z. B. „RE-2026-“ → RE-2026-0001. */
  numbering: z
    .object({ enabled: z.boolean().default(false), prefix: z.string().max(30).default(""), start: z.number().int().min(1).max(999_999_999).default(1) })
    .default({ enabled: false, prefix: "", start: 1 }),
  /** Mit der Bestätigungs-E-Mail verschicken. */
  attachToConfirmation: z.boolean().default(false),
  /** Nur für Antworten, auf die die Bedingung zutrifft (z. B. bezahlt, Kurs A). */
  when: Condition.optional(),
  fileName: z.string().max(80).optional(),
});
export type DocumentTemplate = z.infer<typeof DocumentTemplate>;

export const Automations = z.object({
  notifications: z.array(TeamNotification).max(20).default([]),
  confirmation: Confirmation.default(Confirmation.parse({})),
  webhooks: z.array(Webhook).max(10).default([]),
  report: Report.default(Report.parse({})),
  invitations: Invitations.default(Invitations.parse({})),
  documents: z.array(DocumentTemplate).max(10).default([]),
});
export type Automations = z.infer<typeof Automations>;
export type AutomationsInput = z.input<typeof Automations>;

/** Was ein Webhook-Empfänger (z. B. n8n) bekommt. */
export interface WebhookPayload {
  event: "submission.created" | "submission.cancelled" | "submission.promoted" | "test";
  /** Testantwort aus der Editor-Vorschau – Empfänger sollten sie nicht wie echte Daten verarbeiten. */
  test?: boolean;
  form: { id: string; slug: string; title: string; versionId: string };
  submission: {
    id: string;
    createdAt: string;
    endingId: string | null;
    /** confirmed | waitlist | cancelled */
    status: string;
    /** Nach Feld-Key: Rohwert (IDs, Zahlen, Booleans). */
    answers: Record<string, unknown>;
    /** Nach Feld-Key: lesbarer Text (Optionslabels, deutsches Datum). */
    display: Record<string, string>;
    /** Feld-Key → Frage (für Tabellenköpfe in Automationen). */
    labels: Record<string, string>;
    hidden: Record<string, string>;
    variables: Record<string, unknown>;
  };
}
