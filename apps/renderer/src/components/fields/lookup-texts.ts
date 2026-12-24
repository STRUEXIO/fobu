import { isGerman } from "../../lib/i18n";

/* Texte der Nachschlagefelder – liegen im nachgeladenen Teil, nicht im Formular-Bundle. */
const de = {
  lookupLoading: "Auswahl wird geladen …",
  lookupWaiting: "Bitte zuerst die vorherige Frage beantworten.",
  lookupError: "Die Auswahl konnte nicht geladen werden.",
  lookupRetry: "Erneut versuchen",
  lookupEmpty: "Keine passenden Einträge.",
  lookupTruncated: "Es werden nur die ersten Einträge angezeigt.",
};

const en: typeof de = {
  lookupLoading: "Loading options …",
  lookupWaiting: "Please answer the previous question first.",
  lookupError: "The options could not be loaded.",
  lookupRetry: "Try again",
  lookupEmpty: "No matching entries.",
  lookupTruncated: "Only the first entries are shown.",
};

export const tx = () => (isGerman() ? de : en);
