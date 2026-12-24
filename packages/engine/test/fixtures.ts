import { FormDefinition, type FormDefinitionInput } from "@fobu/schema";

const eq = (fieldId: string, value: string) => ({ type: "comparison" as const, left: { kind: "field" as const, fieldId }, operator: "equals" as const, right: { kind: "value" as const, value } });

/** Anmeldung zu einem Workshop mit Altersprüfung, Kontingenten, Preisberechnung und Weiterleitung. */
export const registrationInput: FormDefinitionInput = {
  schemaVersion: 1,
  title: "Anmeldung Robotik-Workshop",
  hiddenFields: [{ name: "quelle", defaultValue: "direkt" }],
  variables: [{ name: "preis", type: "number", initial: 0 }],
  pages: [
    {
      id: "p_person",
      title: "Teilnehmende Person",
      blocks: [
        { id: "f_vorname", type: "short_text", key: "vorname", label: "Vorname", required: true },
        { id: "f_email", type: "email", key: "email", label: "E-Mail, {{field:vorname|}}?", required: true },
        { id: "f_geburt", type: "date", key: "geburtsdatum", label: "Geburtsdatum", required: true },
        {
          id: "f_termin",
          type: "single_choice",
          key: "termin",
          label: "Termin",
          required: true,
          choices: [
            { id: "c_sa", label: "Samstag", capacity: 12 },
            { id: "c_so", label: "Sonntag", capacity: 12 },
          ],
        },
        { id: "f_begleitung", type: "yes_no", key: "begleitung", label: "Kommt eine Begleitperson mit?" },
        {
          id: "f_begleit_name",
          type: "short_text",
          key: "begleit_name",
          label: "Name der Begleitperson",
          required: true,
          visibleIf: { type: "comparison", left: { kind: "field", fieldId: "f_begleitung" }, operator: "equals", right: { kind: "value", value: true } },
        },
      ],
      rules: [
        {
          id: "r_preis",
          actions: [{ type: "set_variable", variable: "preis", expression: "25 + (answers.begleitung ? 10 : 0)" }],
        },
        {
          id: "r_zu_jung",
          when: { type: "comparison", left: { kind: "variable", name: "preis" }, operator: "lt", right: { kind: "value", value: 0 } },
          actions: [{ type: "jump", to: { kind: "ending", endingId: "e_abgelehnt" } }],
        },
      ],
    },
    {
      id: "p_extras",
      title: "Extras",
      blocks: [
        { id: "f_essen", type: "multiple_choice", key: "essen", label: "Verpflegung", allowOther: true, choices: [{ id: "c_veg", label: "Vegetarisch" }, { id: "c_vegan", label: "Vegan" }] },
        { id: "f_consent", type: "consent", key: "datenschutz", label: "Datenschutz", consentText: "Ich stimme der Verarbeitung zu.", required: true },
      ],
    },
  ],
  endings: [
    { id: "e_danke", title: "Danke, {{field:vorname}}! Preis: {{var:preis}} €", redirectUrl: "https://example.org/danke?name={{field:vorname}}&q={{hidden:quelle}}" },
    { id: "e_abgelehnt", title: "Leider nicht möglich" },
  ],
};
export const registration = FormDefinition.parse(registrationInput);

/** Wissensquiz mit Punkten, Sprung und Ergebnis-Endseiten. */
export const quiz = FormDefinition.parse({
  schemaVersion: 1,
  title: "MINT-Quiz",
  scoring: { enabled: true },
  pages: [
    {
      id: "q1",
      blocks: [
        { id: "f_q1", type: "single_choice", key: "q1", label: "H2O ist …", required: true, choices: [{ id: "a", label: "Wasser", points: 1 }, { id: "b", label: "Salz", points: 0 }] },
        { id: "f_q2", type: "multiple_choice", key: "q2", label: "Primzahlen?", choices: [{ id: "p2", label: "2", points: 1 }, { id: "p4", label: "4", points: -1 }, { id: "p7", label: "7", points: 1 }] },
      ],
      rules: [
        { id: "r_skip", when: eq("f_q1", "b"), actions: [{ type: "jump", to: { kind: "page", pageId: "q3" } }] },
      ],
    },
    { id: "q2", blocks: [{ id: "f_q3", type: "yes_no", key: "q3", label: "Ist die Erde rund?" }] },
    {
      id: "q3",
      blocks: [{ id: "f_q4", type: "nps", key: "spass", label: "Wie wahrscheinlich empfiehlst du das Quiz?" }],
      rules: [
        {
          id: "r_gut",
          when: { type: "comparison", left: { kind: "variable", name: "score" }, operator: "gte", right: { kind: "value", value: 3 } },
          actions: [{ type: "jump", to: { kind: "ending", endingId: "e_gut" } }],
        },
      ],
    },
  ],
  endings: [
    { id: "e_normal", title: "Du hast {{var:score}} Punkte." },
    { id: "e_gut", title: "Spitze! {{var:score}} Punkte." },
  ],
});
