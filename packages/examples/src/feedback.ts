import type { FormDefinitionInput } from "@fobu/schema";

const nps = (op: "lte" | "gte", value: number) => ({
  type: "comparison" as const,
  left: { kind: "field" as const, fieldId: "f_nps" },
  operator: op,
  right: { kind: "value" as const, value },
});

/** Conversational: NPS mit Folgefrage je nach Wert, Bewertung, Skala, Hidden Field für Kundennummer. */
export const feedback: FormDefinitionInput = {
  schemaVersion: 1,
  title: "Wie war dein Kurs?",
  hiddenFields: [{ name: "kurs", defaultValue: "Allgemein" }],
  settings: { mode: "conversational" },
  theme: {
    colors: { primary: "#7C3AED", background: "#FAF5FF", text: "#1E1B4B", muted: "#5B5784", surface: "#FFFFFF", danger: "#BE123C" },
    radius: 16,
    background: { kind: "gradient", from: "#FAF5FF", to: "#E0E7FF", angle: 135 },
  },
  pages: [
    {
      id: "p1",
      blocks: [
        { id: "b_intro", type: "heading", text: "Feedback zu „{{hidden:kurs}}“", level: 1 },
        { id: "b_intro2", type: "paragraph", text: "Dauert keine zwei Minuten. Danke, dass du dir die Zeit nimmst!" },
        { id: "f_nps", type: "nps", key: "nps", label: "Wie wahrscheinlich ist es, dass du den Kurs weiterempfiehlst?", required: true },
        { id: "f_kritik", type: "long_text", key: "verbesserung", label: "Schade! Was hätten wir besser machen können?", visibleIf: nps("lte", 6) },
        { id: "f_lob", type: "long_text", key: "highlight", label: "Super! Was hat dir am besten gefallen?", visibleIf: nps("gte", 9) },
        { id: "f_rating", type: "rating", key: "kursleitung", label: "Wie bewertest du die Kursleitung?", max: 5, icon: "star", required: true },
        { id: "f_tempo", type: "scale", key: "tempo", label: "Wie war das Tempo?", min: 1, max: 5, minLabel: "Zu langsam", midLabel: "Genau richtig", maxLabel: "Zu schnell", required: true },
        {
          id: "f_wieder",
          type: "single_choice",
          key: "wieder",
          label: "Würdest du wieder einen Kurs bei uns besuchen?",
          required: true,
          choices: [
            { id: "c_ja", label: "Ja, auf jeden Fall" },
            { id: "c_vielleicht", label: "Vielleicht" },
            { id: "c_nein", label: "Eher nicht" },
          ],
        },
        { id: "f_kontakt", type: "email", key: "email", label: "Dürfen wir uns bei Rückfragen melden? Dann hinterlass deine E-Mail.", description: "Optional." },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Danke für dein Feedback! 💜", body: "Wir lesen jede Antwort." }],
};
