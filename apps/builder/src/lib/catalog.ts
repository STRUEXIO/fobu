import { uiRegion, uiText } from "./editorLanguage";
import { type Block, ContentBlock, type Field } from "@fobu/schema";
import { generateSlots } from "@fobu/engine";
import {
  AlignLeft,
  AtSign,
  Calendar,
  CalendarRange,
  Coins,
  ShoppingCart,
  CalendarCheck,
  CalendarClock,
  CheckSquare,
  ChevronDownSquare,
  CircleDot,
  Clock,
  FileUp,
  Gauge,
  Grid3x3,
  Hash,
  Heading,
  Image,
  Info,
  Landmark,
  Layers,
  Link,
  MapPin,
  ListOrdered,
  type LucideIcon,
  Minus,
  PenLine,
  Phone,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  TextCursorInput,
  ThumbsUp,
  Type,
  Video,
  FileText,
  Database,
} from "lucide-react";
import { shortId } from "./ids";

export type BlockType = Block["type"];

export interface CatalogEntry {
  type: BlockType;
  label: string;
  group: "Häufig genutzt" | "Text & Kontakt" | "Auswahl" | "Bewertung" | "Datum & Zahl" | "Dateien & Recht" | "Gruppen" | "Inhalt";
  icon: LucideIcon;
  /** Zusätzliche Suchbegriffe für das Slash-Menü. */
  keywords: string;
  create: () => Block;
}

const choice = (label: string) => ({ id: shortId(8), label });
/** Kalendertag in n Tagen (lokal), YYYY-MM-DD. */
export const dayIn = (n: number, from = new Date()) => {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// Felder bekommen einen vorläufigen Key; der Editor leitet ihn aus dem Label ab.
// Schlanke Fabriken; die Struktur wird beim Speichern vom Server per Schema geprüft.
const field = (f: { type: Field["type"]; label: string } & Record<string, unknown>): Field => ({ id: shortId(), key: "feld", required: false, ...f }) as unknown as Field;
/** Mit dem Schema anlegen, damit neue Blöcke sofort alle Standardwerte haben (Darstellung, Wiedergabe …). */
const content = (b: { type: ContentBlock["type"] } & Record<string, unknown>): ContentBlock => ContentBlock.parse({ id: shortId(), ...b });

export const CATALOG: CatalogEntry[] = [
  { type: "short_text", get label() { return uiText("Kurzer Text"); }, group: "Text & Kontakt", icon: TextCursorInput, get keywords() { return uiText("text name eingabe zeile"); }, create: () => field({ type: "short_text", label: "" }) },
  { type: "long_text", get label() { return uiText("Langer Text"); }, group: "Text & Kontakt", icon: AlignLeft, get keywords() { return uiText("absatz kommentar freitext"); }, create: () => field({ type: "long_text", label: "" }) },
  { type: "email", get label() { return uiText("E-Mail"); }, group: "Text & Kontakt", icon: AtSign, get keywords() { return uiText("mail kontakt bestätigen code verifizieren double opt-in"); }, create: () => field({ type: "email", label: uiText("E-Mail-Adresse"), verify: false }) },
  { type: "phone", get label() { return uiText("Telefon"); }, group: "Text & Kontakt", icon: Phone, get keywords() { return uiText("handy nummer mobil"); }, create: () => field({ type: "phone", label: uiText("Telefonnummer"), defaultCountry: "DE" }) },
  { type: "address", get label() { return uiText("Adresse"); }, group: "Text & Kontakt", icon: MapPin, get keywords() { return uiText("anschrift strasse straße plz ort wohnort postanschrift"); }, create: () => field({ type: "address", label: uiText("Anschrift"), line2: false, country: "hidden", defaultCountry: "DE" }) },
  { type: "url", get label() { return uiText("Webadresse"); }, group: "Text & Kontakt", icon: Link, get keywords() { return uiText("link url website"); }, create: () => field({ type: "url", label: uiText("Webseite") }) },

  { type: "single_choice", get label() { return uiText("Einfachauswahl"); }, group: "Auswahl", icon: CircleDot, get keywords() { return uiText("radio option eine"); }, create: () => field({ type: "single_choice", label: "", choices: [choice(uiText("Option 1")), choice(uiText("Option 2"))], randomize: false, allowOther: false, layout: "list", autoAdvance: true }) },
  { type: "multiple_choice", get label() { return uiText("Mehrfachauswahl"); }, group: "Auswahl", icon: CheckSquare, get keywords() { return uiText("checkbox mehrere ankreuzen"); }, create: () => field({ type: "multiple_choice", label: "", choices: [choice(uiText("Option 1")), choice(uiText("Option 2"))], randomize: false, allowOther: false, layout: "list" }) },
  { type: "lookup", get label() { return uiText("Auswahl aus Datenquelle"); }, group: "Auswahl", icon: Database, get keywords() { return uiText("datenquelle tabelle csv excel liste abhängig nachschlagen lookup orte standorte"); }, create: () => field({ type: "lookup", label: "", source: { sourceId: "", valueColumn: "" }, fill: [] }) },
  { type: "dropdown", get label() { return uiText("Dropdown"); }, group: "Auswahl", icon: ChevronDownSquare, get keywords() { return uiText("liste select auswahlliste"); }, create: () => field({ type: "dropdown", label: "", choices: [choice(uiText("Option 1")), choice(uiText("Option 2"))], randomize: false, searchable: true }) },
  { type: "yes_no", get label() { return uiText("Ja / Nein"); }, group: "Auswahl", icon: ThumbsUp, get keywords() { return uiText("ja nein boolean"); }, create: () => field({ type: "yes_no", label: "" }) },
  { type: "ranking", get label() { return uiText("Rangfolge"); }, group: "Auswahl", icon: ListOrdered, get keywords() { return uiText("ranking sortieren reihenfolge priorität"); }, create: () => field({ type: "ranking", label: "", choices: [choice(uiText("Option 1")), choice(uiText("Option 2")), choice(uiText("Option 3"))], randomize: false }) },
  { type: "matrix", get label() { return uiText("Matrix"); }, group: "Auswahl", icon: Grid3x3, get keywords() { return uiText("tabelle raster likert zeilen"); }, create: () => field({ type: "matrix", label: "", rows: [choice(uiText("Aussage 1")), choice(uiText("Aussage 2"))], columns: [choice(uiText("Trifft nicht zu")), choice(uiText("Teils")), choice(uiText("Trifft zu"))], multiple: false, randomizeRows: false }) },
  {
    type: "single_choice",
    get label() { return uiText("Zeitfenster buchen"); },
    group: "Auswahl",
    icon: CalendarClock,
    get keywords() { return uiText("termin buchen zeitfenster slot sprechstunde beratung reservierung kalender uhrzeit"); },
    create: () =>
      field({
        type: "single_choice",
        label: uiText("Wähle einen Termin"),
        required: true,
        layout: "slots",
        randomize: false,
        allowOther: false,
        autoAdvance: false,
        choices: generateSlots({ from: dayIn(1), to: dayIn(7), weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "12:00", duration: 30, capacity: 1 }, () => shortId(8), uiRegion()),
      }),
  },
  {
    type: "poll",
    get label() { return uiText("Terminumfrage"); },
    group: "Auswahl",
    icon: CalendarCheck,
    get keywords() { return uiText("termin terminfindung doodle rallly abstimmung datum umfrage treffen"); },
    create: () => field({ type: "poll", label: "", allowMaybe: true, options: [7, 8, 9].map((n) => ({ id: shortId(8), date: dayIn(n), start: "18:00", end: "20:00", label: "" })) }),
  },

  { type: "rating", get label() { return uiText("Sterne-Bewertung"); }, group: "Bewertung", icon: Star, get keywords() { return uiText("sterne rating bewertung"); }, create: () => field({ type: "rating", label: "", max: 5, icon: "star" }) },
  { type: "nps", get label() { return uiText("Weiterempfehlung (NPS)"); }, group: "Bewertung", icon: Gauge, get keywords() { return uiText("nps net promoter score 0 10"); }, create: () => field({ type: "nps", label: uiText("Wie wahrscheinlich ist es, dass du uns weiterempfiehlst?"), minLabel: uiText("Sehr unwahrscheinlich"), maxLabel: uiText("Sehr wahrscheinlich") }) },
  { type: "scale", get label() { return uiText("Skala"); }, group: "Bewertung", icon: SlidersHorizontal, get keywords() { return uiText("skala likert meinung zufriedenheit"); }, create: () => field({ type: "scale", label: "", min: 1, max: 5, minLabel: uiText("Gar nicht"), maxLabel: uiText("Sehr") }) },
  { type: "slider", get label() { return uiText("Schieberegler"); }, group: "Bewertung", icon: SlidersHorizontal, get keywords() { return uiText("slider regler bereich"); }, create: () => field({ type: "slider", label: "", min: 0, max: 100, step: 1 }) },

  { type: "number", get label() { return uiText("Zahl"); }, group: "Datum & Zahl", icon: Hash, get keywords() { return uiText("zahl anzahl menge"); }, create: () => field({ type: "number", label: "", decimals: 0 }) },
  { type: "date", get label() { return uiText("Datum"); }, group: "Datum & Zahl", icon: Calendar, get keywords() { return uiText("datum tag geburtstag"); }, create: () => field({ type: "date", label: "" }) },
  { type: "time", get label() { return uiText("Uhrzeit"); }, group: "Datum & Zahl", icon: Clock, get keywords() { return uiText("zeit uhrzeit"); }, create: () => field({ type: "time", label: "" }) },
  { type: "datetime", get label() { return uiText("Datum & Uhrzeit"); }, group: "Datum & Zahl", icon: CalendarClock, get keywords() { return uiText("termin zeitpunkt"); }, create: () => field({ type: "datetime", label: "" }) },
  { type: "date_range", get label() { return uiText("Zeitraum"); }, group: "Datum & Zahl", icon: CalendarRange, get keywords() { return uiText("von bis zeitraum dauer urlaub ausleihe betreuung"); }, create: () => field({ type: "date_range", label: "" }) },
  { type: "amount", get label() { return uiText("Betrag / Spende"); }, group: "Datum & Zahl", icon: Coins, get keywords() { return uiText("spende betrag geld euro beitrag zahlen preis"); }, create: () => field({ type: "amount", label: uiText("Wie viel möchtest du spenden?"), currency: "EUR", presets: [10, 25, 50], allowCustom: true, charge: true }) },
  {
    type: "order",
    get label() { return uiText("Bestellliste"); },
    group: "Auswahl",
    icon: ShoppingCart,
    get keywords() { return uiText("bestellung artikel menge shop tshirt essen ticket warenkorb"); },
    create: () => field({ type: "order", label: uiText("Was möchtest du bestellen?"), currency: "EUR", charge: true, items: [{ id: shortId(8), label: uiText("Artikel 1"), description: "", price: 10, max: 20 }] }),
  },

  { type: "file_upload", get label() { return uiText("Datei-Upload"); }, group: "Dateien & Recht", icon: FileUp, get keywords() { return uiText("datei upload anhang dokument bild"); }, create: () => field({ type: "file_upload", label: "", maxFiles: 1, maxSizeMb: 10, accept: [] }) },
  { type: "signature", get label() { return uiText("Unterschrift"); }, group: "Dateien & Recht", icon: PenLine, get keywords() { return uiText("unterschrift signatur"); }, create: () => field({ type: "signature", label: uiText("Unterschrift") }) },
  { type: "consent", get label() { return uiText("Einwilligung"); }, group: "Dateien & Recht", icon: ShieldCheck, get keywords() { return uiText("dsgvo datenschutz zustimmung agb"); }, create: () => field({ type: "consent", label: uiText("Datenschutz"), consentText: uiText("Ich habe die [Datenschutzerklärung](https://) gelesen und stimme der Verarbeitung meiner Angaben zu."), required: true }) },
  {
    type: "sepa",
    get label() { return uiText("SEPA-Lastschrift"); },
    group: "Dateien & Recht",
    icon: Landmark,
    get keywords() { return uiText("sepa lastschrift mandat iban bank konto mitgliedsbeitrag einzug"); },
    create: () => field({ type: "sepa", label: uiText("Lastschriftmandat"), required: true, creditorName: "", creditorId: "", recurring: true, askBic: false }),
  },

  {
    type: "group",
    get label() { return uiText("Wiederholbare Gruppe"); },
    group: "Gruppen",
    icon: Layers,
    get keywords() { return uiText("gruppe wiederholen mehrere personen kinder teilnehmende positionen liste hinzufügen"); },
    create: () =>
      field({
        type: "group",
        label: uiText("Teilnehmende"),
        itemLabel: uiText("Person"),
        minItems: 1,
        maxItems: 10,
        fields: [
          { id: shortId(), key: "vorname", type: "short_text", label: uiText("Vorname"), required: true },
          { id: shortId(), key: "nachname", type: "short_text", label: uiText("Nachname"), required: true },
        ],
      }),
  },

  { type: "heading", get label() { return uiText("Überschrift"); }, group: "Inhalt", icon: Heading, get keywords() { return uiText("titel überschrift abschnitt"); }, create: () => content({ type: "heading", text: uiText("Abschnitt"), level: 2 }) },
  { type: "paragraph", get label() { return uiText("Text"); }, group: "Inhalt", icon: Type, get keywords() { return uiText("absatz hinweis erklärung"); }, create: () => content({ type: "paragraph", text: "" }) },
  { type: "banner", get label() { return uiText("Hinweisbox"); }, group: "Inhalt", icon: Info, get keywords() { return uiText("hinweis box info warnung"); }, create: () => content({ type: "banner", text: "", tone: "info" }) },
  { type: "document", get label() { return uiText("Dokument / PDF"); }, group: "Inhalt", icon: FileText, get keywords() { return uiText("pdf dokument datei agb bedingungen anhang download"); }, create: () => content({ type: "document", url: "https://example.org/dokument.pdf", title: uiText("Teilnahmebedingungen"), display: "embed" }) },
  { type: "image", get label() { return uiText("Bild"); }, group: "Inhalt", icon: Image, get keywords() { return uiText("bild foto grafik"); }, create: () => content({ type: "image", url: "https://example.org/bild.jpg", alt: "" }) },
  { type: "video", get label() { return uiText("Video"); }, group: "Inhalt", icon: Video, get keywords() { return uiText("video film"); }, create: () => content({ type: "video", url: "https://example.org/video.mp4", title: uiText("Video") }) },
  { type: "divider", get label() { return uiText("Trennlinie"); }, group: "Inhalt", icon: Minus, get keywords() { return uiText("linie trenner"); }, create: () => content({ type: "divider" }) },
];

export const catalogFor = (type: BlockType) => CATALOG.find((c) => c.type === type)!;

/** Fuzzy-ish Suche: alle Wörter der Eingabe müssen in Label oder Keywords vorkommen. */
export function searchCatalog(query: string): CatalogEntry[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return CATALOG;
  return CATALOG.filter((c) => {
    const hay = `${c.label} ${c.keywords} ${c.group}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export const CHOICE_TYPES = new Set<BlockType>(["single_choice", "multiple_choice", "dropdown", "ranking"]);
