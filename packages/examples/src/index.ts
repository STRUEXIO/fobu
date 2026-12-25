import { FormDefinition, type FormDefinitionInput } from "@fobu/schema";
import { feedback } from "./feedback";
import { quiz } from "./quiz";
import { survey } from "./survey";
import { workshop } from "./workshop";
import { TEMPLATES_A } from "./templates-a";
import { TEMPLATES_B } from "./templates-b";
import { TEMPLATES_C } from "./templates-c";

/** Bereiche der Vorlagen-Galerie */
export const TEMPLATE_CATEGORIES = [
  ["anmeldung", "Anmeldung & Veranstaltung"],
  ["feedback", "Feedback & Evaluation"],
  ["umfrage", "Umfrage & Forschung"],
  ["quiz", "Quiz & Lernen"],
  ["schule", "Schule & Bildung"],
  ["termine", "Termine & Buchung"],
  ["geld", "Spenden & Bestellungen"],
  ["verein", "Verein & Mitglieder"],
  ["kontakt", "Kontakt & Anfragen"],
  ["personal", "Bewerbung & Personal"],
  ["intern", "Intern & Organisation"],
] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number][0];

export interface Example {
  slug: string;
  title: string;
  description: string;
  input: FormDefinitionInput;
  category: TemplateCategory;
  /** Wofür die Vorlage gedacht ist (Galerie-Details) */
  useCase?: string;
  /** Besonderheiten, z. B. „Warteliste“, „Bestätigungsmail“ */
  highlights?: string[];
}

export const EXAMPLES: Example[] = [
  {
    slug: "workshop",
    title: "Workshop-Anmeldung",
    description: "Klassisch, mehrseitig, Preisberechnung, Einwilligung",
    input: workshop,
    category: "anmeldung",
    useCase: "Anmeldung von Kindern und Jugendlichen zu einem Workshop mit Terminwahl, Notfallkontakt und Fotoerlaubnis.",
    highlights: ["Mehrere Seiten", "Termine mit Kontingent", "Preis wird berechnet", "Einwilligungen"],
  },
  {
    slug: "feedback",
    title: "Kurs-Feedback (NPS)",
    description: "Conversational, Folgefragen je nach Bewertung",
    input: feedback,
    category: "feedback",
    useCase: "Kurze Rückmeldung nach einem Kurs – eine Frage nach der anderen, Folgefragen passend zur Bewertung.",
    highlights: ["Gesprächsmodus", "Weiterempfehlung (NPS)", "Bedingte Folgefragen"],
  },
  {
    slug: "quiz",
    title: "MINT-Quiz",
    description: "Funnel mit Punkten und Ergebnis-Endseiten",
    input: quiz,
    category: "quiz",
    useCase: "Wissensquiz mit Punkten und unterschiedlichen Ergebnisseiten je nach Punktzahl.",
    highlights: ["Punkte", "Ergebnis-Endseiten", "Gesprächsmodus"],
  },
  {
    slug: "umfrage",
    title: "Umfrage Digitale Bildung",
    description: "Matrix, Ranking, Slider, Upload, Sprunglogik",
    input: survey,
    category: "umfrage",
    useCase: "Ausführliche Befragung von Lehrkräften und Schulleitungen mit Sprunglogik je nach Rolle.",
    highlights: ["Matrix", "Ranking", "Schieberegler", "Datei-Upload", "Sprunglogik"],
  },
];

/** Alle Vorlagen der Galerie: die ausführlichen Beispiele plus die Vorlagen-Bibliothek. */
export const TEMPLATES: Example[] = [...EXAMPLES, ...TEMPLATES_A, ...TEMPLATES_B, ...TEMPLATES_C];

export function getExample(slug: string): FormDefinition | undefined {
  const ex = TEMPLATES.find((e) => e.slug === slug);
  return ex ? FormDefinition.parse(ex.input) : undefined;
}
export { feedback, quiz, survey, workshop };
export { bundledTemplates, englishTemplateText, gallery } from "./localised";
