import type { Config } from "./config";

export interface MailMessage {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: Array<{ filename: string; content: string; contentType: string; encoding?: "base64"; cid?: string }>;
}

export interface Mailer {
  send(msg: MailMessage): Promise<void>;
  readonly configured: boolean;
  /** Verbindung zum SMTP-Server prüfen (Statusseite). */
  verify?(): Promise<void>;
}

/** SMTP über nodemailer; ohne SMTP_HOST nur Protokoll (praktisch für Entwicklung und Tests). */
export async function createMailer(cfg: Config, log: (m: string) => void = console.log): Promise<Mailer> {
  if (!cfg.SMTP_HOST) {
    return {
      configured: false,
      async send(msg) {
        log(`[mail] (kein SMTP konfiguriert) an ${[msg.to].flat().join(", ")}: ${msg.subject}`);
      },
    };
  }
  const { createTransport } = await import("nodemailer");
  const secure = cfg.SMTP_SECURE === "true" ? true : cfg.SMTP_SECURE === "false" ? false : cfg.SMTP_PORT === 465;
  const transport = createTransport({
    host: cfg.SMTP_HOST,
    port: cfg.SMTP_PORT,
    secure,
    ...(cfg.SMTP_USER ? { auth: { user: cfg.SMTP_USER, pass: cfg.SMTP_PASS ?? "" } } : {}),
  });
  return {
    configured: true,
    async send(msg) {
      await transport.sendMail({ from: cfg.MAIL_FROM, ...msg });
    },
    async verify() {
      await transport.verify();
    },
  };
}

export function memoryMailer(): Mailer & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    configured: true,
    sent,
    async send(msg) {
      sent.push(msg);
    },
  };
}
