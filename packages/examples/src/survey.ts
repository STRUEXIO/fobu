import type { FormDefinitionInput } from "@fobu/schema";

/** Umfrage: Matrix, Ranking, Slider, Dropdown, Datei-Upload, mehrseitig mit Sprung. */
export const survey: FormDefinitionInput = {
  schemaVersion: 1,
  title: "Umfrage: Digitale Bildung an Schulen",
  settings: { mode: "classic" },
  pages: [
    {
      id: "p_rolle",
      title: "Zu deiner Person",
      blocks: [
        {
          id: "f_rolle",
          type: "single_choice",
          key: "rolle",
          label: "In welcher Rolle nimmst du teil?",
          required: true,
          allowOther: true,
          choices: [
            { id: "lehrkraft", label: "Lehrkraft" },
            { id: "schulleitung", label: "Schulleitung" },
            { id: "eltern", label: "Eltern" },
          ],
        },
        {
          id: "f_schulart",
          type: "dropdown",
          key: "schulart",
          label: "Schulart",
          required: true,
          choices: [
            { id: "gs", label: "Grundschule" },
            { id: "ws", label: "Werkrealschule" },
            { id: "rs", label: "Realschule" },
            { id: "gms", label: "Gemeinschaftsschule" },
            { id: "gym", label: "Gymnasium" },
            { id: "bs", label: "Berufliche Schule" },
            { id: "sbbz", label: "SBBZ" },
          ],
        },
      ],
      rules: [
        {
          id: "r_eltern",
          when: { type: "comparison", left: { kind: "field", fieldId: "f_rolle" }, operator: "equals", right: { kind: "value", value: "eltern" } },
          actions: [{ type: "jump", to: { kind: "page", pageId: "p_wuensche" } }],
        },
      ],
    },
    {
      id: "p_ausstattung",
      title: "Ausstattung",
      blocks: [
        {
          id: "f_matrix",
          type: "matrix",
          key: "zufriedenheit",
          label: "Wie zufrieden bist du mit …",
          required: true,
          rows: [
            { id: "r_wlan", label: "WLAN" },
            { id: "r_geraete", label: "Endgeräten" },
            { id: "r_support", label: "IT-Support" },
          ],
          columns: [
            { id: "c1", label: "Gar nicht" },
            { id: "c2", label: "Eher nicht" },
            { id: "c3", label: "Eher" },
            { id: "c4", label: "Sehr" },
          ],
        },
        { id: "f_stunden", type: "slider", key: "stunden", label: "Wie viele Stunden pro Woche nutzt du digitale Medien im Unterricht?", min: 0, max: 30, step: 1, unit: "Std." },
        { id: "f_klassen", type: "number", key: "klassen", label: "In wie vielen Klassen unterrichtest du?", min: 1, max: 40 },
      ],
    },
    {
      id: "p_wuensche",
      title: "Wünsche",
      blocks: [
        {
          id: "f_ranking",
          type: "ranking",
          key: "prioritaeten",
          label: "Was ist dir am wichtigsten? Bring die Punkte in eine Reihenfolge.",
          required: true,
          choices: [
            { id: "fortbildung", label: "Fortbildungen" },
            { id: "geraete", label: "Mehr Geräte" },
            { id: "material", label: "Unterrichtsmaterial" },
            { id: "zeit", label: "Zeit zur Vorbereitung" },
          ],
        },
        { id: "f_datei", type: "file_upload", key: "anhang", label: "Möchtest du ein Konzept oder Beispiel teilen?", description: "PDF oder Bild, max. 5 MB.", maxFiles: 2, maxSizeMb: 5, accept: [".pdf", "image/*"] },
        { id: "f_unterschrift", type: "signature", key: "unterschrift", label: "Unterschrift (zum Testen)" },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Vielen Dank für deine Teilnahme!", body: "Die Ergebnisse veröffentlichen wir im Frühjahr." }],
};
