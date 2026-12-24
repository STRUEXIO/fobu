import type { PollVote } from "@fobu/schema";

/** Texte der Terminumfrage und der Live-Ergebnisse – nur in den nachgeladenen Teilen, nicht im Formular-Bundle. */
const de = {
  vote: { yes: "Passt", maybe: "Wenn nötig", no: "Passt nicht" } as Record<PollVote, string>,
  allYes: "Alle übrigen auf „passt“ setzen",
  allDay: "ganztags",
  heading: "Bisherige Ergebnisse",
  answers: (n: number) => (n === 1 ? "1 Antwort" : `${n} Antworten`),
  tooFew: (n: number) => `Die Ergebnisse erscheinen, sobald ${n} Antworten da sind.`,
  you: "Du",
  best: "Meiste Zusagen",
  decided: "Festgelegt",
  total: "Zusagen",
  loading: "Ergebnisse werden geladen …",
  failed: "Die Ergebnisse lassen sich gerade nicht laden.",
  show: "Bisherige Antworten ansehen",
  hide: "Antworten ausblenden",
  backToForm: "Zum Formular",
  person: "Person",
  truncated: "Gezeigt werden die letzten 500 Antworten.",
  none: "Noch keine Antworten.",
};
const en: typeof de = {
  vote: { yes: "Works", maybe: "If need be", no: "Doesn't work" },
  allYes: "Set all remaining to “works”",
  allDay: "all day",
  heading: "Results so far",
  answers: (n: number) => (n === 1 ? "1 response" : `${n} responses`),
  tooFew: (n: number) => `Results appear once there are ${n} responses.`,
  you: "You",
  best: "Most votes",
  decided: "Confirmed",
  total: "Yes",
  loading: "Loading results …",
  failed: "Results can't be loaded right now.",
  show: "See responses so far",
  hide: "Hide responses",
  backToForm: "Back to the form",
  person: "Person",
  truncated: "Showing the latest 500 responses.",
  none: "No responses yet.",
};
export const live = (lang: string) => (lang.toLowerCase().startsWith("de") ? de : en);
