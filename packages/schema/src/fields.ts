import { z } from "zod";
import { DIVIDER_ICON_NAMES } from "./constants";
import { Id, Key, RichText } from "./common";
import { Condition } from "./logic";

/** http(s)-Adresse oder Datei aus der eigenen Bibliothek (/api/v1/public/assets/…). */
export const MediaUrl = z
  .string()
  .max(2000)
  .refine((u) => /^https?:\/\/[^\s]+$/i.test(u) || /^\/api\/v1\/public\/assets\/[A-Za-z0-9_-]{16,64}(\/[^\s?#]*)?$/.test(u), "Bitte eine http(s)-Adresse oder eine Datei aus der Bibliothek angeben");

/* ------------------------------------------------------------------ */
/* Gemeinsame Bausteine                                                */
/* ------------------------------------------------------------------ */

export const Choice = z.object({
  id: Id,
  // Leer erlaubt: Entwürfe dürfen unfertig sein – Vollständigkeit prüft lintForm vor dem Veröffentlichen.
  label: z.string().max(500),
  /** Punkte für Score-Quiz / Lead-Scoring. */
  points: z.number().optional(),
  /** Bildauswahl / Funnel-Karten. */
  imageUrl: MediaUrl.optional(),
  /** Kontingent (Anmeldungen). Wird serverseitig gegen bestehende Antworten geprüft. */
  capacity: z.number().int().positive().optional(),
  /** Termin zur Option – ergibt die Kalenderdatei (.ics) in der Bestätigung. Lokale Zeit Europe/Berlin. */
  startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).optional(),
  endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).optional(),
  location: z.string().max(300).optional(),
});
export type Choice = z.infer<typeof Choice>;

const fieldBase = {
  id: Id,
  key: Key,
  label: RichText,
  description: RichText.optional(),
  required: z.boolean().default(false),
  /** Feld wird nur angezeigt (und nur dann ausgewertet), wenn die Bedingung erfüllt ist. */
  visibleIf: Condition.optional(),
  /**
   * Selbstbearbeitung über den Link aus der Bestätigung: änderbar (Standard), nur anzeigen oder ausblenden.
   * Einwilligung, Unterschrift, SEPA-Mandat und Abstimmung sind dort immer nur sichtbar.
   */
  selfEdit: z.enum(["edit", "readonly", "hidden"]).optional(),
};

/**
 * HTML-`autocomplete`-Token (WCAG 2.2, 1.3.5 „Zweck von Eingaben bestimmen“),
 * z. B. `given-name`, `family-name`, `postal-code`. Ohne Angabe leitet der Renderer ihn aus dem Key ab.
 */
const autocomplete = z.string().max(60).regex(/^[a-z0-9 -]+$/).optional();

const choiceBase = {
  choices: z.array(Choice).min(1),
  randomize: z.boolean().default(false),
};

/* ------------------------------------------------------------------ */
/* Feldtypen (beantwortbar)                                            */
/* ------------------------------------------------------------------ */

export const ShortTextField = z.object({
  ...fieldBase,
  autocomplete,
  type: z.literal("short_text"),
  placeholder: z.string().max(200).optional(),
  minLength: z.number().int().nonnegative().optional(),
  maxLength: z.number().int().positive().max(10_000).optional(),
});

export const LongTextField = z.object({
  ...fieldBase,
  type: z.literal("long_text"),
  placeholder: z.string().max(200).optional(),
  minLength: z.number().int().nonnegative().optional(),
  maxLength: z.number().int().positive().max(100_000).optional(),
});

export const EmailField = z.object({
  ...fieldBase,
  autocomplete,
  type: z.literal("email"),
  placeholder: z.string().max(200).optional(),
  /** Bestätigungscode an die Adresse senden (Phase 2). */
  verify: z.boolean().default(false),
});

export const PhoneField = z.object({
  ...fieldBase,
  autocomplete,
  type: z.literal("phone"),
  defaultCountry: z.string().length(2).default("DE"),
});

export const UrlField = z.object({ ...fieldBase, autocomplete, type: z.literal("url") });

export const NumberField = z.object({
  ...fieldBase,
  autocomplete,
  type: z.literal("number"),
  min: z.number().optional(),
  max: z.number().optional(),
  /** Anzahl erlaubter Nachkommastellen; 0 = Ganzzahl. */
  decimals: z.number().int().min(0).max(10).default(0),
  unit: z.string().max(20).optional(),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const DateField = z.object({
  ...fieldBase,
  autocomplete,
  type: z.literal("date"),
  minDate: isoDate.optional(),
  maxDate: isoDate.optional(),
});

export const TimeField = z.object({ ...fieldBase, type: z.literal("time") });
export const DateTimeField = z.object({ ...fieldBase, type: z.literal("datetime") });

/** Bei ausgebuchten Optionen auf die Warteliste setzen statt sperren. */
const waitlist = z.boolean().default(false);

export const SingleChoiceField = z.object({
  ...fieldBase,
  ...choiceBase,
  waitlist,
  type: z.literal("single_choice"),
  allowOther: z.boolean().default(false),
  /** „slots“: Zeitfenster buchen – Optionen mit Beginn/Ende, nach Tagen gruppiert. */
  layout: z.enum(["list", "cards", "images", "slots"]).default("list"),
  /** Bei Auswahl automatisch weiter (Conversational/Funnel). */
  autoAdvance: z.boolean().default(true),
});

export const MultipleChoiceField = z.object({
  ...fieldBase,
  ...choiceBase,
  waitlist,
  type: z.literal("multiple_choice"),
  allowOther: z.boolean().default(false),
  layout: z.enum(["list", "cards", "images"]).default("list"),
  minSelected: z.number().int().nonnegative().optional(),
  maxSelected: z.number().int().positive().optional(),
});

export const DropdownField = z.object({
  ...fieldBase,
  ...choiceBase,
  waitlist,
  type: z.literal("dropdown"),
  searchable: z.boolean().default(true),
});

export const YesNoField = z.object({ ...fieldBase, type: z.literal("yes_no") });

/** Einwilligung (DSGVO). Der Text wird bei Abgabe versioniert mitprotokolliert. */
export const ConsentField = z.object({
  ...fieldBase,
  type: z.literal("consent"),
  consentText: RichText,
});

export const RatingField = z.object({
  ...fieldBase,
  type: z.literal("rating"),
  max: z.number().int().min(3).max(10).default(5),
  icon: z.enum(["star", "heart", "thumb", "number"]).default("star"),
});

export const NpsField = z.object({
  ...fieldBase,
  type: z.literal("nps"),
  minLabel: z.string().max(100).default("Sehr unwahrscheinlich"),
  maxLabel: z.string().max(100).default("Sehr wahrscheinlich"),
});

/** Opinion Scale / Likert. */
export const ScaleField = z.object({
  ...fieldBase,
  type: z.literal("scale"),
  min: z.union([z.literal(0), z.literal(1)]).default(1),
  max: z.number().int().min(2).max(10).default(5),
  minLabel: z.string().max(100).optional(),
  midLabel: z.string().max(100).optional(),
  maxLabel: z.string().max(100).optional(),
});

export const SliderField = z.object({
  ...fieldBase,
  type: z.literal("slider"),
  min: z.number().default(0),
  max: z.number().default(100),
  step: z.number().positive().default(1),
  unit: z.string().max(20).optional(),
});

export const MatrixField = z.object({
  ...fieldBase,
  type: z.literal("matrix"),
  rows: z.array(Choice).min(1),
  columns: z.array(Choice).min(2),
  multiple: z.boolean().default(false),
  /** Bei `required`: jede Zeile muss beantwortet werden. */
  randomizeRows: z.boolean().default(false),
});

export const RankingField = z.object({
  ...fieldBase,
  ...choiceBase,
  type: z.literal("ranking"),
});

export const FileUploadField = z.object({
  ...fieldBase,
  type: z.literal("file_upload"),
  maxFiles: z.number().int().min(1).max(20).default(1),
  maxSizeMb: z.number().positive().max(100).default(10),
  /** MIME-Typen oder Endungen, z. B. `application/pdf`, `.docx`, `image/*`. */
  accept: z.array(z.string()).default([]),
});

export const SignatureField = z.object({ ...fieldBase, type: z.literal("signature") });

/**
 * Auswahl aus einer Datenquelle des Arbeitsbereichs (z. B. Standorte, Kurse, Mitgliedsnummern).
 * Optional abhängig von einem anderen Feld (Bundesland → Ort) und mit Vorbelegung weiterer Felder.
 * Der Browser bekommt nur die Spalten, die hier genannt sind; der Server prüft den Wert erneut.
 * Antwort: der Wert aus `valueColumn`.
 */
export const LookupField = z.object({
  ...fieldBase,
  type: z.literal("lookup"),
  source: z
    .object({
      sourceId: z.string().max(64).default(""),
      valueColumn: z.string().max(80).default(""),
      /** Angezeigter Text; Standard: Wertspalte */
      labelColumn: z.string().max(80).optional(),
      /** Abhängige Auswahl: nur Zeilen, deren `filterColumn` der Antwort von `filterFieldId` entspricht */
      filterColumn: z.string().max(80).optional(),
      filterFieldId: Id.optional(),
    })
    .default({ sourceId: "", valueColumn: "" }),
  /** Nach der Auswahl weitere Felder vorbelegen (Spalte → Feld) */
  fill: z.array(z.object({ column: z.string().max(80), fieldId: Id })).max(10).default([]),
  placeholder: z.string().max(100).optional(),
});

/** Feldtypen, die in einer wiederholbaren Gruppe vorkommen dürfen (keine Dateien, keine Verschachtelung). */
export const GroupSubField = z.discriminatedUnion("type", [
  ShortTextField,
  LongTextField,
  EmailField,
  PhoneField,
  UrlField,
  NumberField,
  DateField,
  TimeField,
  DateTimeField,
  SingleChoiceField,
  MultipleChoiceField,
  DropdownField,
  YesNoField,
  RatingField,
]);
export type GroupSubField = z.infer<typeof GroupSubField>;

/**
 * Wiederholbare Feldgruppe: „Weitere Person hinzufügen“, Bestellpositionen, Arbeitgeber …
 * Antwort: Liste von Einträgen `{ [subFieldId]: Wert }`.
 */
export const GroupField = z.object({
  ...fieldBase,
  type: z.literal("group"),
  fields: z.array(GroupSubField).max(20).default([]),
  /** Mindestanzahl Einträge, wenn die Gruppe ausgefüllt wird (bei Pflicht: mindestens 1). */
  minItems: z.number().int().min(0).max(50).default(1),
  maxItems: z.number().int().min(1).max(50).default(10),
  /** Bezeichnung eines Eintrags, z. B. „Kind“, „Position“ – erscheint als „Kind 1“, „Kind 2“. */
  itemLabel: z.string().max(60).default("Eintrag"),
  /** Beschriftung des Hinzufügen-Knopfs (Standard: „<itemLabel> hinzufügen“). */
  addLabel: z.string().max(100).optional(),
});

/** Anschrift: Straße und Hausnummer, PLZ, Ort, optional Adresszusatz und Land. */
export const ADDRESS_COUNTRIES = ["DE", "AT", "CH", "LI", "LU", "NL", "BE", "FR", "IT", "PL", "CZ", "DK"] as const;
export const AddressField = z.object({
  ...fieldBase,
  type: z.literal("address"),
  /** Zeile „Adresszusatz“ (c/o, Wohnung, Gebäude). */
  line2: z.boolean().default(false),
  /** Land: ausblenden (= Standardland), wählbar oder Pflicht. */
  country: z.enum(["hidden", "optional", "required"]).default("hidden"),
  defaultCountry: z.enum(ADDRESS_COUNTRIES).default("DE"),
});
export interface AddressValue {
  street: string;
  line2?: string;
  zip: string;
  city: string;
  country?: string;
}

/** Zeitraum von–bis (z. B. Betreuung, Ausleihe, Urlaub). */
export const DateRangeField = z.object({
  ...fieldBase,
  type: z.literal("date_range"),
  minDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  maxDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Längster erlaubter Zeitraum in Tagen (inklusive Start- und Endtag). */
  maxDays: z.number().int().positive().max(3660).optional(),
  minDays: z.number().int().positive().max(3660).optional(),
});
export interface DateRangeValue {
  from: string;
  to: string;
}

/** Betrag / Spende: feste Beträge zum Antippen und/oder eigener Betrag. Währung aus den Zahlungseinstellungen. */
export const AmountField = z.object({
  ...fieldBase,
  type: z.literal("amount"),
  currency: z.enum(["EUR", "CHF"]).default("EUR"),
  presets: z.array(z.number().positive().max(100_000)).max(8).default([10, 25, 50]),
  allowCustom: z.boolean().default(true),
  min: z.number().min(0).max(100_000).optional(),
  max: z.number().positive().max(100_000).optional(),
  /** In die Zahlung übernehmen (wenn Zahlung eingeschaltet ist). */
  charge: z.boolean().default(true),
});

/** Bestellliste: Artikel mit Preis und Menge (z. B. T-Shirts, Essen). Antwort: Artikel-ID → Menge. */
export const OrderItem = z.object({
  id: Id,
  label: z.string().max(200),
  description: z.string().max(300).default(""),
  price: z.number().min(0).max(100_000),
  /** Höchstmenge je Bestellung */
  max: z.number().int().min(1).max(999).default(20),
});
export type OrderItem = z.infer<typeof OrderItem>;
export const OrderField = z.object({
  ...fieldBase,
  type: z.literal("order"),
  currency: z.enum(["EUR", "CHF"]).default("EUR"),
  items: z.array(OrderItem).min(1).max(100),
  charge: z.boolean().default(true),
});

/**
 * SEPA-Lastschriftmandat: Kontoinhaber, IBAN (Prüfsumme), optional BIC, Zustimmung zum Mandatstext.
 * Mandatsreferenz und Datum vergibt der Server beim Absenden.
 */
export const SepaField = z.object({
  ...fieldBase,
  type: z.literal("sepa"),
  /** Zahlungsempfänger (Verein, Organisation) */
  creditorName: z.string().max(140).default(""),
  /** Gläubiger-Identifikationsnummer, z. B. DE98ZZZ09999999999 */
  creditorId: z.string().max(35).default(""),
  /** Wiederkehrende Zahlungen (z. B. Mitgliedsbeitrag) oder einmalig */
  recurring: z.boolean().default(true),
  askBic: z.boolean().default(false),
  /** Zusätzlicher Hinweis unter dem Mandatstext (z. B. Fälligkeit, Betrag) */
  note: RichText.optional(),
});
export interface SepaValue {
  holder: string;
  iban: string;
  bic?: string;
  /** Mandat erteilt (Zustimmung zum Text) */
  accepted: boolean;
  /** vom Server vergeben */
  reference?: string;
  /** Datum der Erteilung (YYYY-MM-DD), vom Server */
  date?: string;
}

/** Terminumfrage (wie Rallly/Doodle): je Termin „ja“, „vielleicht“ oder „nein“. */
export const PollOption = z.object({
  id: Id,
  /** Tag (YYYY-MM-DD); ohne Datum zählt nur die Beschriftung (z. B. „Online“). */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  start: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  end: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  label: z.string().max(200).default(""),
});
export type PollOption = z.infer<typeof PollOption>;
export const POLL_VOTES = ["yes", "maybe", "no"] as const;
export type PollVote = (typeof POLL_VOTES)[number];

export const PollField = z.object({
  ...fieldBase,
  type: z.literal("poll"),
  options: z.array(PollOption).min(1).max(60),
  /** Dritte Antwort „vielleicht / wenn nötig“. */
  allowMaybe: z.boolean().default(true),
  /** Ort für den Kalendereintrag nach der Festlegung. */
  location: z.string().max(300).optional(),
});

export const Field = z.discriminatedUnion("type", [
  ShortTextField,
  LongTextField,
  EmailField,
  PhoneField,
  UrlField,
  NumberField,
  DateField,
  TimeField,
  DateTimeField,
  SingleChoiceField,
  MultipleChoiceField,
  DropdownField,
  YesNoField,
  ConsentField,
  RatingField,
  NpsField,
  ScaleField,
  SliderField,
  MatrixField,
  RankingField,
  FileUploadField,
  SignatureField,
  GroupField,
  LookupField,
  PollField,
  AddressField,
  DateRangeField,
  AmountField,
  OrderField,
  SepaField,
]);
export type Field = z.infer<typeof Field>;
export type FieldType = Field["type"];
export type FieldOf<T extends FieldType> = Extract<Field, { type: T }>;

/* ------------------------------------------------------------------ */
/* Inhaltsblöcke (nicht beantwortbar)                                  */
/* ------------------------------------------------------------------ */

const contentBase = { id: Id, visibleIf: Condition.optional() };

export const ContentBlock = z.discriminatedUnion("type", [
  z.object({ ...contentBase, type: z.literal("heading"), text: RichText, level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2) }),
  z.object({ ...contentBase, type: z.literal("paragraph"), text: RichText }),
  z.object({
    ...contentBase,
    type: z.literal("image"),
    url: MediaUrl,
    alt: z.string().max(500),
    /** Textbreite, randlos über die ganze Breite oder als Karte mit Rahmen und Bildunterschrift. */
    layout: z.enum(["inline", "full", "card"]).default("inline"),
    /** Maximale Breite bei „inline“/„card“. */
    size: z.enum(["small", "medium", "large"]).default("large"),
    caption: z.string().max(500).default(""),
    /** Klick: nichts, groß anzeigen (Lightbox) oder Link öffnen. */
    click: z.enum(["none", "zoom", "link"]).default("none"),
    href: z.string().max(2000).optional(),
  }),
  /** Dokument aus der Dateibibliothek (z. B. PDF mit Teilnahmebedingungen) – eingebettet und/oder als Link. */
  z.object({
    ...contentBase,
    type: z.literal("document"),
    url: MediaUrl,
    title: z.string().max(300),
    fileName: z.string().max(300).optional(),
    size: z.number().int().nonnegative().optional(),
    /** Eingebettet (mit „Groß anzeigen“), nur Link oder als Karte, die eine große Ansicht öffnet. */
    display: z.enum(["embed", "link", "modal"]).default("embed"),
  }),
  z.object({
    ...contentBase,
    type: z.literal("video"),
    /** Videodatei aus der Bibliothek oder Adresse; Plattform-Links (YouTube …) erscheinen nur als Link. */
    url: MediaUrl,
    title: z.string().max(200),
    fileName: z.string().max(300).optional(),
    size: z.number().int().nonnegative().optional(),
    poster: MediaUrl.optional(),
    /** Direkt im Formular abspielen oder als Vorschaubild, das eine große Ansicht öffnet. */
    display: z.enum(["inline", "modal"]).default("inline"),
    autoplay: z.boolean().default(false),
    muted: z.boolean().default(false),
    loop: z.boolean().default(false),
    controls: z.boolean().default(true),
  }),
  z.object({ ...contentBase, type: z.literal("banner"), text: RichText, tone: z.enum(["info", "success", "warning", "danger"]).default("info") }),
  /** Trennlinie – ohne Angaben wie bisher: dünn, neutral, volle Breite. */
  z.object({
    ...contentBase,
    type: z.literal("divider"),
    /** Linienart; „fade“ läuft zu den Rändern hin aus. */
    style: z.enum(["solid", "dashed", "dotted", "double", "fade"]).default("solid"),
    /** Ausprägung von 1 (kaum sichtbar) bis 5 (kräftig): Stärke und Deckkraft. */
    strength: z.number().int().min(1).max(5).default(2),
    /** Farbe: neutral, Akzentfarbe des Designs oder Signalfarbe. */
    color: z.enum(["neutral", "primary", "info", "success", "warning", "danger"]).default("neutral"),
    /** Länge der Linie (mittig). */
    width: z.enum(["short", "medium", "full"]).default("full"),
    /** Symbol in der Mitte (Name aus DIVIDER_ICONS). */
    icon: z.enum(DIVIDER_ICON_NAMES).optional(),
    /** Kurzer Text in der Mitte, z. B. „oder“ oder „Teil 2“. */
    text: z.string().max(80).optional(),
    /** Abstand nach oben und unten. */
    spacing: z.enum(["compact", "normal", "wide"]).default("normal"),
  }),
]);
export type ContentBlock = z.infer<typeof ContentBlock>;

export const Block = z.union([Field, ContentBlock]);
export type Block = Field | ContentBlock;

