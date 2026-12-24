import type { FormDefinitionInput } from "@fobu/schema";

/** Funnel/Quiz: Punkte je Option, Ergebnis-Endseiten nach Score. */
export const quiz: FormDefinitionInput = {
  schemaVersion: 1,
  title: "MINT-Quiz",
  scoring: { enabled: true, variable: "score" },
  settings: { mode: "funnel" },
  theme: {
    colors: { primary: "#EA580C", background: "#FFF7ED", text: "#1C1917", muted: "#57534E", surface: "#FFFFFF", danger: "#B91C1C" },
    radius: 20,
  },
  pages: [
    {
      id: "p1",
      blocks: [
        {
          id: "f_q1",
          type: "single_choice",
          key: "q1",
          label: "Woraus besteht Wasser?",
          layout: "cards",
          required: true,
          choices: [
            { id: "a", label: "Wasserstoff und Sauerstoff", points: 1 },
            { id: "b", label: "Stickstoff und Sauerstoff", points: 0 },
            { id: "c", label: "Kohlenstoff und Wasserstoff", points: 0 },
          ],
        },
        {
          id: "f_q2",
          type: "single_choice",
          key: "q2",
          label: "Welcher Planet ist der Sonne am nächsten?",
          layout: "cards",
          required: true,
          randomize: true,
          choices: [
            { id: "merkur", label: "Merkur", points: 1 },
            { id: "venus", label: "Venus", points: 0 },
            { id: "mars", label: "Mars", points: 0 },
          ],
        },
        {
          id: "f_q3",
          type: "multiple_choice",
          key: "q3",
          label: "Welche Zahlen sind Primzahlen?",
          description: "Wähle alle richtigen aus.",
          required: true,
          choices: [
            { id: "z2", label: "2", points: 1 },
            { id: "z9", label: "9", points: -1 },
            { id: "z11", label: "11", points: 1 },
            { id: "z15", label: "15", points: -1 },
          ],
        },
      ],
      rules: [
        {
          id: "r_profi",
          when: { type: "comparison", left: { kind: "variable", name: "score" }, operator: "gte", right: { kind: "value", value: 4 } },
          actions: [{ type: "jump", to: { kind: "ending", endingId: "e_profi" } }],
        },
      ],
    },
  ],
  endings: [
    { id: "e_normal", title: "Du hast {{var:score}} von 4 Punkten!", body: "Gar nicht schlecht – probier's gleich nochmal." },
    { id: "e_profi", title: "Volle Punktzahl! 🏆", body: "Du bist ein echtes MINT-Talent." },
  ],
};
