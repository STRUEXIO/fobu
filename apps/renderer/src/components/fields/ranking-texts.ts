import { isGerman } from "../../lib/i18n";

/* Texte der Rangfolge – liegen im nachgeladenen Teil, nicht im Formular-Bundle. */
const de = {
  rankingHelp: "Mit den Pfeiltasten oder den Schaltflächen sortieren. Oben steht, was dir am wichtigsten ist.",
  rankingKeep: "Reihenfolge passt so",
  moveUp: (label: string) => `${label} nach oben`,
  moveDown: (label: string) => `${label} nach unten`,
  rankingMoved: (label: string, pos: number, total: number) => `${label} ist jetzt auf Platz ${pos} von ${total}.`,
};

const en: typeof de = {
  rankingHelp: "Use the buttons or Alt + arrow keys to reorder. The top item matters most to you.",
  rankingKeep: "This order is fine",
  moveUp: (label) => `Move ${label} up`,
  moveDown: (label) => `Move ${label} down`,
  rankingMoved: (label, pos, total) => `${label} is now in position ${pos} of ${total}.`,
};

export const tx = () => (isGerman() ? de : en);
