import { z } from "zod";

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === "boolean" ? v : ["1", "true", "yes", "ja"].includes(v.toLowerCase())));

const Config = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().default(3000),
  DATABASE_URL: z.string().min(1).default("postgresql://fobu:fobu@localhost:5432/fobu"),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:8080"),
  SESSION_SECRET: z.string().min(1).default("change-me-in-prod"),
  ADMIN_EMAIL: z.string().email().default("admin@fobu.local"),
  ADMIN_PASSWORD: z.string().min(8).default("admin12345"),
  ADMIN_RESET_PASSWORD: bool.default(false),
  SEED_EXAMPLES: bool.default(true),
  UPLOAD_DIR: z.string().default("./data/uploads"),
  /** auto | true | false – Secure-Flag des Session-Cookies */
  COOKIE_SECURE: z.enum(["auto", "true", "false"]).default("auto"),
  /** Anzahl vertrauenswürdiger Proxys vor der API (für die Client-IP beim Rate-Limit). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(1),
  RATE_LIMIT_SUBMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
  MIGRATIONS_DIR: z.string().default("./drizzle"),
  /** Vom Backup-Dienst geschriebene Statusdatei (im Stack: /backups/status.json). */
  /** Anmeldeversuche pro Minute und IP */
  RATE_LIMIT_LOGIN_PER_MINUTE: z.coerce.number().int().min(1).default(10),
  BACKUP_STATUS_FILE: z.string().default("/backups/status.json"),
  APP_VERSION: z.string().default("dev"),

  /* E-Mail – ohne SMTP_HOST werden Mails nur protokolliert (Entwicklung). */
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  /** Leer = automatisch (true nur bei Port 465). */
  SMTP_SECURE: z.enum(["true", "false", ""]).optional(),
  MAIL_FROM: z.string().default("Fobu <noreply@fobu.local>"),

  /* KI (optional) – ohne Schlüssel sind die KI-Funktionen ausgeblendet. */
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default("claude-sonnet-5-5"),
  /** Für Tests oder ein vorgeschaltetes Gateway. */
  AI_BASE_URL: z.string().url().default("https://api.anthropic.com"),

  /* Webhooks – Ziele im privaten Netz sind standardmäßig gesperrt (SSRF-Schutz). */
  /** Kommagetrennt: exakte Hosts oder „.suffix“, z. B. `n8n.lan,.intern.example`. */
  WEBHOOK_ALLOWED_HOSTS: z.string().default(""),
  WEBHOOK_ALLOW_PRIVATE: bool.default(false),

  /* Integrationen (optional). Google Sheets: Dienstkonto-JSON (roh oder Base64); die Tabelle wird mit dessen E-Mail-Adresse geteilt. */
  GOOGLE_SERVICE_ACCOUNT_JSON: z.string().optional(),
  /* Excel 365 / SharePoint über Microsoft Graph (App-Registrierung mit Files.ReadWrite.All bzw. Sites.Selected). */
  MS_TENANT_ID: z.string().optional(),
  MS_CLIENT_ID: z.string().optional(),
  MS_CLIENT_SECRET: z.string().optional(),
  /* Google Sheets mit Anmeldung („Mit Google anmelden“): OAuth-Client (Webanwendung) aus der Google Cloud. */
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),

  /* Zahlungen (optional). Stripe: geheimer Schlüssel + Signatur-Geheimnis des Webhooks; Mollie: API-Schlüssel. */
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_API_BASE: z.string().url().default("https://api.stripe.com"),
  MOLLIE_API_KEY: z.string().optional(),
  MOLLIE_API_BASE: z.string().url().default("https://api.mollie.com"),
});

export type Config = z.infer<typeof Config>;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = Config.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Ungültige Konfiguration:\n${msg}`);
  }
  const cfg = parsed.data;
  if (cfg.NODE_ENV === "production" && (cfg.SESSION_SECRET.trim().length < 32 || /^(dev-secret|change-me)/i.test(cfg.SESSION_SECRET))) {
    throw new Error("SESSION_SECRET muss in Produktion gesetzt werden (z. B. `openssl rand -hex 32`).");
  }
  return cfg;
}
