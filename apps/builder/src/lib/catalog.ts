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
  { type: "short_text", label: "Kurzer Text", group: "Text & Kontakt", icon: TextCursorInput, keywords: "text name eingabe zeile", create: () => field({ type: "short_text", label: "" }) },
  { type: "long_text", label: "Langer Text", group: "Text & Kontakt", icon: AlignLeft, keywords: "absatz kommentar freitext", create: () => field({ type: "long_text", label: "" }) },
  { type: "email", label: "E-Mail", group: "Text & Kontakt", icon: AtSign, keywords: "mail kontakt bestätigen code verifizieren double opt-in", create: () => field({ type: "email", label: "E-Mail-Adresse", verify: false }) },
  { type: "phone", label: "Telefon", group: "Text & Kontakt", icon: Phone, keywords: "handy nummer mobil", create: () => field({ type: "phone", label: "Telefonnummer", defaultCountry: "DE" }) },
  { type: "address", label: "Adresse", group: "Text & Kontakt", icon: MapPin, keywords: "anschrift strasse straße plz ort wohnort postanschrift", create: () => field({ type: "address", label: "Anschrift", line2: false, country: "hidden", defaultCountry: "DE" }) },
  { type: "url", label: "Webadresse", group: "Text & Kontakt", icon: Link, keywords: "link url website", create: () => field({ type: "url", label: "Webseite" }) },

  { type: "single_choice", label: "Einfachauswahl", group: "Auswahl", icon: CircleDot, keywords: "radio option eine", create: () => field({ type: "single_choice", label: "", choices: [choice("Option 1"), choice("Option 2")], randomize: false, allowOther: false, layout: "list", autoAdvance: true }) },
  { type: "multiple_choice", label: "Mehrfachauswahl", group: "Auswahl", icon: CheckSquare, keywords: "checkbox mehrere ankreuzen", create: () => field({ type: "multiple_choice", label: "", choices: [choice("Option 1"), choice("Option 2")], randomize: false, allowOther: false, layout: "list" }) },
  { type: "lookup", label: "Auswahl aus Datenquelle", group: "Auswahl", icon: Database, keywords: "datenquelle tabelle csv excel liste abhängig nachschlagen lookup orte standorte", create: () => field({ type: "lookup", label: "", source: { sourceId: "", valueColumn: "" }, fill: [] }) },
  { type: "dropdown", label: "Dropdown", group: "Auswahl", icon: ChevronDownSquare, keywords: "liste select auswahlliste", create: () => field({ type: "dropdown", label: "", choices: [choice("Option 1"), choice("Option 2")], randomize: false, searchable: true }) },
  { type: "yes_no", label: "Ja / Nein", group: "Auswahl", icon: ThumbsUp, keywords: "ja nein boolean", create: () => field({ type: "yes_no", label: "" }) },
  { type: "ranking", label: "Rangfolge", group: "Auswahl", icon: ListOrdered, keywords: "ranking sortieren reihenfolge priorität", create: () => field({ type: "ranking", label: "", choices: [choice("Option 1"), choice("Option 2"), choice("Option 3")], randomize: false }) },
  { type: "matrix", label: "Matrix", group: "Auswahl", icon: Grid3x3, keywords: "tabelle raster likert zeilen", create: () => field({ type: "matrix", label: "", rows: [choice("Aussage 1"), choice("Aussage 2")], columns: [choice("Trifft nicht zu"), choice("Teils"), choice("Trifft zu")], multiple: false, randomizeRows: false }) },
  {
    type: "single_choice",
    label: "Zeitfenster buchen",
    group: "Auswahl",
    icon: CalendarClock,
    keywords: "termin buchen zeitfenster slot sprechstunde beratung reservierung kalender uhrzeit",
    create: () =>
      field({
        type: "single_choice",
        label: "Wähle einen Termin",
        required: true,
        layout: "slots",
        randomize: false,
        allowOther: false,
        autoAdvance: false,
        choices: generateSlots({ from: dayIn(1), to: dayIn(7), weekdays: [1, 2, 3, 4, 5], start: "09:00", end: "12:00", duration: 30, capacity: 1 }, () => shortId(8)),
      }),
  },
  {
    type: "poll",
    label: "Terminumfrage",
    group: "Auswahl",
    icon: CalendarCheck,
    keywords: "termin terminfindung doodle rallly abstimmung datum umfrage treffen",
    create: () => field({ type: "poll", label: "", allowMaybe: true, options: [7, 8, 9].map((n) => ({ id: shortId(8), date: dayIn(n), start: "18:00", end: "20:00", label: "" })) }),
  },

  { type: "rating", label: "Sterne-Bewertung", group: "Bewertung", icon: Star, keywords: "sterne rating bewertung", create: () => field({ type: "rating", label: "", max: 5, icon: "star" }) },
  { type: "nps", label: "Weiterempfehlung (NPS)", group: "Bewertung", icon: Gauge, keywords: "nps net promoter score 0 10", create: () => field({ type: "nps", label: "Wie wahrscheinlich ist es, dass du uns weiterempfiehlst?", minLabel: "Sehr unwahrscheinlich", maxLabel: "Sehr wahrscheinlich" }) },
  { type: "scale", label: "Skala", group: "Bewertung", icon: SlidersHorizontal, keywords: "skala likert meinung zufriedenheit", create: () => field({ type: "scale", label: "", min: 1, max: 5, minLabel: "Gar nicht", maxLabel: "Sehr" }) },
  { type: "slider", label: "Schieberegler", group: "Bewertung", icon: SlidersHorizontal, keywords: "slider regler bereich", create: () => field({ type: "slider", label: "", min: 0, max: 100, step: 1 }) },

  { type: "number", label: "Zahl", group: "Datum & Zahl", icon: Hash, keywords: "zahl anzahl menge", create: () => field({ type: "number", label: "", decimals: 0 }) },
  { type: "date", label: "Datum", group: "Datum & Zahl", icon: Calendar, keywords: "datum tag geburtstag", create: () => field({ type: "date", label: "" }) },
  { type: "time", label: "Uhrzeit", group: "Datum & Zahl", icon: Clock, keywords: "zeit uhrzeit", create: () => field({ type: "time", label: "" }) },
  { type: "datetime", label: "Datum & Uhrzeit", group: "Datum & Zahl", icon: CalendarClock, keywords: "termin zeitpunkt", create: () => field({ type: "datetime", label: "" }) },
  { type: "date_range", label: "Zeitraum", group: "Datum & Zahl", icon: CalendarRange, keywords: "von bis zeitraum dauer urlaub ausleihe betreuung", create: () => field({ type: "date_range", label: "" }) },
  { type: "amount", label: "Betrag / Spende", group: "Datum & Zahl", icon: Coins, keywords: "spende betrag geld euro beitrag zahlen preis", create: () => field({ type: "amount", label: "Wie viel möchtest du spenden?", currency: "EUR", presets: [10, 25, 50], allowCustom: true, charge: true }) },
  {
    type: "order",
    label: "Bestellliste",
    group: "Auswahl",
    icon: ShoppingCart,
    keywords: "bestellung artikel menge shop tshirt essen ticket warenkorb",
    create: () => field({ type: "order", label: "Was möchtest du bestellen?", currency: "EUR", charge: true, items: [{ id: shortId(8), label: "Artikel 1", description: "", price: 10, max: 20 }] }),
  },

  { type: "file_upload", label: "Datei-Upload", group: "Dateien & Recht", icon: FileUp, keywords: "datei upload anhang dokument bild", create: () => field({ type: "file_upload", label: "", maxFiles: 1, maxSizeMb: 10, accept: [] }) },
  { type: "signature", label: "Unterschrift", group: "Dateien & Recht", icon: PenLine, keywords: "unterschrift signatur", create: () => field({ type: "signature", label: "Unterschrift" }) },
  { type: "consent", label: "Einwilligung", group: "Dateien & Recht", icon: ShieldCheck, keywords: "dsgvo datenschutz zustimmung agb", create: () => field({ type: "consent", label: "Datenschutz", consentText: "Ich habe die [Datenschutzerklärung](https://) gelesen und stimme der Verarbeitung meiner Angaben zu.", required: true }) },
  {
    type: "sepa",
    label: "SEPA-Lastschrift",
    group: "Dateien & Recht",
    icon: Landmark,
    keywords: "sepa lastschrift mandat iban bank konto mitgliedsbeitrag einzug",
    create: () => field({ type: "sepa", label: "Lastschriftmandat", required: true, creditorName: "", creditorId: "", recurring: true, askBic: false }),
  },

  {
    type: "group",
    label: "Wiederholbare Gruppe",
    group: "Gruppen",
    icon: Layers,
    keywords: "gruppe wiederholen mehrere personen kinder teilnehmende positionen liste hinzufügen",
    create: () =>
      field({
        type: "group",
        label: "Teilnehmende",
        itemLabel: "Person",
        minItems: 1,
        maxItems: 10,
        fields: [
          { id: shortId(), key: "vorname", type: "short_text", label: "Vorname", required: true },
          { id: shortId(), key: "nachname", type: "short_text", label: "Nachname", required: true },
        ],
      }),
  },

  { type: "heading", label: "Überschrift", group: "Inhalt", icon: Heading, keywords: "titel überschrift abschnitt", create: () => content({ type: "heading", text: "Abschnitt", level: 2 }) },
  { type: "paragraph", label: "Text", group: "Inhalt", icon: Type, keywords: "absatz hinweis erklärung", create: () => content({ type: "paragraph", text: "" }) },
  { type: "banner", label: "Hinweisbox", group: "Inhalt", icon: Info, keywords: "hinweis box info warnung", create: () => content({ type: "banner", text: "", tone: "info" }) },
  { type: "document", label: "Dokument / PDF", group: "Inhalt", icon: FileText, keywords: "pdf dokument datei agb bedingungen anhang download", create: () => content({ type: "document", url: "https://example.org/dokument.pdf", title: "Teilnahmebedingungen", display: "embed" }) },
  { type: "image", label: "Bild", group: "Inhalt", icon: Image, keywords: "bild foto grafik", create: () => content({ type: "image", url: "https://example.org/bild.jpg", alt: "" }) },
  { type: "video", label: "Video", group: "Inhalt", icon: Video, keywords: "video film", create: () => content({ type: "video", url: "https://example.org/video.mp4", title: "Video" }) },
  { type: "divider", label: "Trennlinie", group: "Inhalt", icon: Minus, keywords: "linie trenner", create: () => content({ type: "divider" }) },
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
