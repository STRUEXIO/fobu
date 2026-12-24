import { MediaUrl } from "./fields";
import { z } from "zod";
import { Id, Key, RichText, Translations } from "./common";
import { Block } from "./fields";
import { Condition, Rule, Variable } from "./logic";
import { SCHEMA_VERSION } from "./constants";

export const Page = z.object({
  id: Id,
  title: z.string().max(500).optional(),
  description: RichText.optional(),
  blocks: z.array(Block),
  /** Wird nach dem Ausfüllen der Seite der Reihe nach ausgewertet. */
  rules: z.array(Rule).default([]),
});
export type Page = z.infer<typeof Page>;

export const Ending = z.object({
  id: Id,
  title: RichText,
  body: RichText.optional(),
  /** Weiterleitung nach Abschluss; darf Recall-Platzhalter enthalten (URL-kodiert). */
  redirectUrl: z.string().max(2000).optional(),
  buttonLabel: z.string().max(100).optional(),
});
export type Ending = z.infer<typeof Ending>;

export const HiddenField = z.object({
  name: Key,
  /** Wird verwendet, wenn der URL-Parameter fehlt. */
  defaultValue: z.string().max(2000).optional(),
});
export type HiddenField = z.infer<typeof HiddenField>;

export const DisplayMode = z.enum(["classic", "conversational", "funnel"]);
export type DisplayMode = z.infer<typeof DisplayMode>;

export const PublicResults = z.object({
  /** „summary“: anonyme Zusammenfassung; „detailed“: Antworten je Person mit Namen. */
  mode: z.enum(["off", "summary", "detailed"]).default("off"),
  /** Auch schon vor dem Abstimmen zeigen (sonst erst nach dem eigenen Absenden). */
  beforeSubmit: z.boolean().default(false),
  /** Gezeigte Fragen; leer = alle geeigneten. */
  fieldIds: z.array(Id).max(100).default([]),
  /** Detailansicht: Name aus diesem Feld (sonst „Person 1, 2 …“). */
  nameFieldId: Id.optional(),
  /** Anonyme Zusammenfassung erst ab so vielen Antworten (Rückschlüsse auf Einzelne vermeiden). */
  minResponses: z.number().int().min(1).max(100).default(3),
});
export type PublicResults = z.infer<typeof PublicResults>;

/**
 * Live-Abstimmung (Beamer): Teilnehmende antworten am Handy, die Ergebnisse erscheinen live auf der Leinwand.
 * „presenter“: die Moderation schaltet Frage für Frage weiter; „self“: alle Fragen im eigenen Tempo.
 * Mit eingeschalteten Punkten (Quiz) gibt es Spitznamen, Zeitlimit und Rangliste.
 */
export const LiveSettings = z.object({
  enabled: z.boolean().default(false),
  pacing: z.enum(["presenter", "self"]).default("presenter"),
  /** Freitext am Beamer je Feld: Wortwolke, Pinnwand oder Pinnwand mit Freigabe durch die Moderation. */
  textDisplay: z.record(z.string(), z.enum(["cloud", "wall", "moderated"])).default({}),
  /** Quiz: Sekunden je Frage (schnelle richtige Antworten bringen mehr Punkte). */
  timeLimit: z.number().int().min(5).max(300).default(20),
  /** Quiz: Rangliste nach jeder Frage zeigen. */
  leaderboard: z.boolean().default(true),
  /** Ergebnisse am Beamer zu Beginn einer Runde: zeigen, verpixelt (nur die Menge ist zu sehen) oder ausgeblendet. Umschaltbar am Beamer und in der Steuerung. */
  resultsView: z.enum(["show", "blur", "hide"]).default("show"),
  /** Umfrage (moderiert): Sekunden je Frage – danach schließt die Abstimmung und das Ergebnis wird aufgedeckt. 0 = ohne Zeitlimit, von Hand aufdecken. */
  pollTimer: z.number().int().min(0).max(3600).default(0),
  /** Auswahlfragen am Beamer: nur die N Optionen mit den meisten Stimmen, absteigend sortiert. 0 = alle in der angelegten Reihenfolge. */
  topCount: z.number().int().min(0).max(50).default(0),
  /** Umfrage: beim Aufdecken einer Auswahlfrage Siegertreppchen (Plätze 1–3, gleichauf teilen sich den Platz). */
  podium: z.boolean().default(false),
});
export type LiveSettings = z.infer<typeof LiveSettings>;

export const FormSettings = z.object({
  mode: DisplayMode.default("classic"),
  /** Basissprache der Texte. */
  language: z.string().min(2).max(10).default("de"),
  /** Hinweis „Erstellt mit Fobu“ unter dem Formular. */
  showBranding: z.boolean().default(true),
  /** Weitere Sprachen mit Übersetzungen (in `translations`). */
  languages: z.array(z.string().min(2).max(10)).max(20).default([]),
  showProgress: z.boolean().default(true),
  allowBack: z.boolean().default(true),
  /** Vor dem Absenden alle Angaben zur Prüfung zeigen (mit „Ändern“ je Abschnitt). */
  reviewBeforeSubmit: z.boolean().default(false),
  /** Geschätzte Ausfülldauer anzeigen (ab sechs Fragen). */
  showDuration: z.boolean().default(true),
  /** Entwurf im Browser der ausfüllenden Person („später fortsetzen“ auf demselben Gerät). */
  savePartial: z.boolean().default(true),
  /**
   * Zwischenstände auf dem Server sammeln (Abbruchanalyse). Nicht gesetzt = wie `savePartial` (ältere Formulare).
   * Gesammelte Teilantworten werden beim Absenden, nach der Löschfrist bzw. spätestens nach 30 Tagen gelöscht.
   */
  collectPartials: z.boolean().optional(),
  /** Keine IP, kein User-Agent, keine Metadaten speichern. */
  anonymous: z.boolean().default(false),
  /**
   * „browser“: nach dem Absenden zeigt dasselbe Gerät einen Hinweis statt des Formulars (weicher Schutz).
   * „token“: nur über persönliche Einladungslinks, je Link eine Antwort (serverseitig durchgesetzt).
   * „login“: vorgesehen, noch nicht umgesetzt – der Linter blockiert das Veröffentlichen.
   */
  limitOnePer: z.enum(["none", "browser", "token", "login"]).default("none"),
  /** Harter Duplikatschutz: pro Wert dieses Feldes (z. B. E-Mail) nur eine nicht stornierte Antwort. */
  uniqueFieldId: Id.optional(),
  /**
   * Datensatz aktualisieren: Wer mit derselben (per Code bestätigten) E-Mail-Adresse erneut absendet,
   * ändert die vorhandene Antwort, statt abgewiesen zu werden. Braucht `uniqueFieldId` auf ein E-Mail-Feld mit `verify`.
   */
  updateExisting: z.boolean().optional(),
  closesAt: z.string().datetime({ offset: true }).optional(),
  opensAt: z.string().datetime({ offset: true }).optional(),
  maxSubmissions: z.number().int().positive().optional(),
  closedMessage: RichText.optional(),
  /** Aufbewahrungsfrist; danach automatische Löschung (DSGVO). */
  retentionDays: z.number().int().positive().optional(),
  /** „Später weitermachen“: Fortsetzungslink für ein anderes Gerät (Zwischenstand liegt bis zu 30 Tage auf dem Server). */
  resumeLinks: z.boolean().default(false),
  /** Selbstbearbeitung: so viele Tage nach dem Absenden über den Link aus der Bestätigung änderbar (leer = aus). */
  selfEditDays: z.number().int().min(1).max(365).optional(),
  /** Ergebnisse für Teilnehmende (wie bei Rallly): nach dem Absenden bzw. schon vorher. */
  publicResults: PublicResults.default(PublicResults.parse({})),
  live: LiveSettings.optional(),
});
export type FormSettings = z.infer<typeof FormSettings>;

/** Werden Teilantworten serverseitig gesammelt? */
export const collectsPartials = (s: Pick<FormSettings, "savePartial" | "collectPartials">): boolean => s.collectPartials ?? s.savePartial;

const color = z.string().regex(/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/);

export const Theme = z.object({
  colors: z
    .object({
      primary: color.default("#4F46E5"),
      background: color.default("#FFFFFF"),
      text: color.default("#111827"),
      muted: color.default("#6B7280"),
      surface: color.default("#F9FAFB"),
      danger: color.default("#DC2626"),
    })
    .default({
      primary: "#4F46E5",
      background: "#FFFFFF",
      text: "#111827",
      muted: "#6B7280",
      surface: "#F9FAFB",
      danger: "#DC2626",
    }),
  fontHeading: z.string().max(100).default("Inter"),
  fontBody: z.string().max(100).default("Inter"),
  radius: z.number().min(0).max(32).default(10),
  buttonStyle: z.enum(["solid", "outline", "soft"]).default("solid"),
  logoUrl: MediaUrl.optional(),
  /** Logo: Ausrichtung und Größenstufe (Standard = bisheriges Aussehen) */
  logoAlign: z.enum(["left", "center", "right"]).default("left"),
  logoSize: z.enum(["s", "m", "l", "xl"]).default("m"),
  background: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("color") }),
      z.object({ kind: z.literal("gradient"), from: color, to: color, angle: z.number().default(135) }),
      z.object({ kind: z.literal("image"), url: MediaUrl, overlay: z.number().min(0).max(1).default(0) }),
    ])
    .default({ kind: "color" }),
  customCss: z.string().max(50_000).optional(),
  /* ---- Stil (alle mit Standardwerten = bisheriges Aussehen) ---- */
  /** Zuletzt angewendete Stilvorlage (nur Anzeige im Editor) */
  preset: z.enum(["classic", "modern", "soft", "minimal", "futuristic", "custom"]).default("classic"),
  /** Eigene Schrift aus der Bibliothek (woff2/woff/ttf/otf) – ersetzt die Schriftart des Fließtexts und/oder der Überschriften */
  customFont: z.object({ url: MediaUrl, name: z.string().max(60), useFor: z.enum(["both", "heading", "body"]).default("both") }).optional(),
  fieldStyle: z.enum(["outlined", "filled", "underlined"]).default("outlined"),
  choiceStyle: z.enum(["list", "tiles", "pills"]).default("list"),
  buttonShape: z.enum(["rounded", "pill", "square"]).default("rounded"),
  density: z.enum(["compact", "normal", "airy"]).default("normal"),
  shadow: z.enum(["none", "soft", "strong"]).default("soft"),
  card: z.enum(["card", "flat", "glass"]).default("card"),
  layout: z.enum(["centered", "wide", "split"]).default("centered"),
  progress: z.enum(["bar", "percent", "none"]).default("bar"),
  motion: z.enum(["none", "subtle", "lively"]).default("subtle"),
  /** Verknüpftes Markenpaket: Gestaltung kommt zentral aus dem Paket (Änderungen am Paket lassen sich übernehmen). */
  brandKitId: z.string().max(64).optional(),
  /** Leuchtende Akzente (Knöpfe, Fokus) */
  glow: z.boolean().default(false),
});
export type Theme = z.infer<typeof Theme>;

export const Scoring = z.object({
  enabled: z.boolean().default(false),
  /** Summe der `points` aller gewählten Optionen landet in dieser Zahl-Variable. */
  variable: Key.default("score"),
});
export type Scoring = z.infer<typeof Scoring>;


/**
 * Zahlung (Audit F08): Positionen und/oder ein Betrag aus einer Variable (Preisberechnung).
 * Der Betrag wird immer auf dem Server aus der gespeicherten Antwort berechnet – nie aus dem Browser übernommen.
 */
export const PaymentItem = z.object({
  id: Id,
  label: z.string().min(1).max(200),
  /** Einzelpreis in der Währung (z. B. 12.5 = 12,50 €) */
  price: z.number().min(0).max(100_000),
  /** Menge: fest oder aus einem Zahlenfeld (z. B. „Anzahl Tickets“) */
  quantityFieldId: Id.optional(),
  quantity: z.number().int().min(1).max(1000).default(1),
  /** Nur berechnen, wenn diese Bedingung zutrifft (z. B. „Mittagessen: Ja“) */
  when: Condition.optional(),
});
export type PaymentItem = z.infer<typeof PaymentItem>;

export const PaymentSettings = z.object({
  enabled: z.boolean().default(false),
  currency: z.enum(["EUR", "CHF"]).default("EUR"),
  items: z.array(PaymentItem).max(50).default([]),
  /** Zusätzlicher Betrag aus einer Zahl-Variable (z. B. `preis` aus Regeln) */
  amountVariable: Key.optional(),
  /** Text auf Kontoauszug/Checkout, z. B. „Teilnahme Sommercamp“ */
  description: z.string().max(140).default(""),
  methods: z.array(z.enum(["stripe", "mollie", "transfer"])).max(3).default([]),
  /** Bankverbindung für Überweisung */
  transfer: z
    .object({
      holder: z.string().max(140).default(""),
      iban: z.string().max(40).default(""),
      bic: z.string().max(20).default(""),
      /** Zahlungsfrist in Tagen */
      dueDays: z.number().int().min(1).max(90).default(14),
    })
    .default({ holder: "", iban: "", bic: "", dueDays: 14 }),
});
export type PaymentSettings = z.infer<typeof PaymentSettings>;

export const FormDefinition = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  title: z.string().max(500),
  pages: z.array(Page).min(1),
  endings: z.array(Ending).min(1),
  /** Endseite, wenn keine Regel eine andere bestimmt. Standard: erste Endseite. */
  defaultEndingId: Id.optional(),
  hiddenFields: z.array(HiddenField).default([]),
  variables: z.array(Variable).default([]),
  scoring: Scoring.default({ enabled: false, variable: "score" }),
  settings: FormSettings.default(FormSettings.parse({})),
  theme: Theme.default(Theme.parse({})),
  /** Übersetzungen: Sprache → (Pfad → Text), z. B. `en` → `{ "field.abc.label": "First name" }`. */
  translations: Translations.default({}),
  payment: PaymentSettings.default(PaymentSettings.parse({})),
});
export type FormDefinition = z.infer<typeof FormDefinition>;
/** Eingabetyp vor Anwendung der Defaults (z. B. aus Editor oder API). */
export type FormDefinitionInput = z.input<typeof FormDefinition>;
