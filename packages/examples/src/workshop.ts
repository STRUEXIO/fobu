import type { FormDefinitionInput } from "@fobu/schema";

/** Klassische Anmeldung: Kontingente, bedingte Felder, Preisberechnung, Einwilligung. */
export const workshop: FormDefinitionInput = {
  schemaVersion: 1,
  title: "Anmeldung Robotik-Workshop",
  hiddenFields: [{ name: "quelle", defaultValue: "direkt" }],
  variables: [{ name: "preis", type: "number", initial: 0 }],
  settings: { mode: "classic" },
  theme: {
    colors: { primary: "#0F766E", background: "#F0FDFA", text: "#0F172A", muted: "#475569", surface: "#FFFFFF", danger: "#B91C1C" },
    radius: 12,
  },
  pages: [
    {
      id: "p_person",
      title: "Wer nimmt teil?",
      description: "Der Workshop richtet sich an Kinder und Jugendliche von 10 bis 16 Jahren.",
      blocks: [
        { id: "f_vorname", type: "short_text", key: "vorname", label: "Vorname", required: true },
        { id: "f_nachname", type: "short_text", key: "nachname", label: "Nachname", required: true },
        { id: "f_geburt", type: "date", key: "geburtsdatum", label: "Geburtsdatum", required: true, minDate: "2010-01-01", maxDate: "2016-12-31" },
        { id: "f_email", type: "email", key: "email", label: "E-Mail der Erziehungsberechtigten", description: "Hierhin schicken wir die Bestätigung.", required: true },
        { id: "f_telefon", type: "phone", key: "telefon", label: "Telefon für Notfälle", required: true },
      ],
    },
    {
      id: "p_termin",
      title: "Termin & Extras",
      blocks: [
        {
          id: "f_termin",
          type: "single_choice",
          key: "termin",
          label: "Welcher Termin passt, {{field:vorname|}}?",
          required: true,
          layout: "cards",
          choices: [
            { id: "c_sa", label: "Samstag, 14. November, 10–16 Uhr", capacity: 12 },
            { id: "c_so", label: "Sonntag, 15. November, 10–16 Uhr", capacity: 12 },
          ],
        },
        { id: "f_laptop", type: "yes_no", key: "laptop", label: "Bringst du einen eigenen Laptop mit?", required: true },
        {
          id: "f_leihgeraet",
          type: "banner",
          tone: "info",
          text: "Kein Problem – wir stellen dir ein Leihgerät bereit (10 € Gebühr).",
          visibleIf: { type: "comparison", left: { kind: "field", fieldId: "f_laptop" }, operator: "equals", right: { kind: "value", value: false } },
        },
        {
          id: "f_essen",
          type: "multiple_choice",
          key: "verpflegung",
          label: "Verpflegung",
          description: "Mehrfachauswahl möglich.",
          allowOther: true,
          choices: [
            { id: "c_veg", label: "Vegetarisch" },
            { id: "c_vegan", label: "Vegan" },
            { id: "c_halal", label: "Halal" },
          ],
        },
        { id: "f_hinweise", type: "long_text", key: "hinweise", label: "Gibt es etwas, das wir wissen sollten?", maxLength: 1000 },
      ],
      rules: [{ id: "r_preis", actions: [{ type: "set_variable", variable: "preis", expression: "25 + (answers.laptop == false ? 10 : 0)" }] }],
    },
    {
      id: "p_abschluss",
      title: "Fast geschafft",
      blocks: [
        { id: "b_preis", type: "paragraph", text: "Die Teilnahme kostet **{{var:preis}} €**. Die Zahlung erfolgt vor Ort." },
        {
          id: "f_foto",
          type: "yes_no",
          key: "fotoerlaubnis",
          label: "Dürfen wir Fotos vom Workshop veröffentlichen, auf denen dein Kind zu sehen ist?",
          required: true,
        },
        {
          id: "f_datenschutz",
          type: "consent",
          key: "datenschutz",
          label: "Datenschutz",
          consentText: "Ich habe die [Datenschutzerklärung](https://example.org/datenschutz) gelesen und stimme der Verarbeitung meiner Angaben zur Durchführung des Workshops zu.",
          required: true,
        },
      ],
    },
  ],
  endings: [
    {
      id: "e_danke",
      title: "Danke, {{field:vorname}} ist angemeldet!",
      body: "Wir haben eine Bestätigung an {{field:email}} geschickt. Bis bald beim Workshop!",
    },
  ],
};
