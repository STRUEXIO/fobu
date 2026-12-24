import { isGerman } from "../../lib/i18n";

/* Texte für Datei-Upload und Unterschrift – liegen im nachgeladenen Teil, nicht im Formular-Bundle. */
const de = {
  filesChoose: "Datei auswählen",
  filesDrop: "oder hierher ziehen",
  filesRemove: (name: string) => `${name} entfernen`,
  filesUploading: "Wird hochgeladen …",
  filesFailed: (name: string) => `${name} konnte nicht hochgeladen werden.`,
  filesRetry: "Erneut versuchen",
  filesSkip: "Ohne Datei fortfahren",
  uploadFailedBlocking: "Die gewählte Datei wurde nicht hochgeladen. Bitte erneut versuchen oder ohne Datei fortfahren.",
  signatureFailed: "Die Unterschrift konnte nicht gespeichert werden.",
  signatureTypedLabel: "Dein Name als Unterschrift",
  signatureType: "Stattdessen Namen eintippen",
  signatureDrawInstead: "Stattdessen zeichnen",
  signatureSaved: "Unterschrift gespeichert.",
  signatureSave: "Unterschrift übernehmen",
  signatureDraw: "Hier unterschreiben",
};

const en: typeof de = {
  filesChoose: "Choose file",
  filesDrop: "or drop it here",
  filesRemove: (name) => `Remove ${name}`,
  filesUploading: "Uploading …",
  filesFailed: (name) => `${name} could not be uploaded.`,
  filesRetry: "Try again",
  filesSkip: "Continue without file",
  uploadFailedBlocking: "The selected file was not uploaded. Please try again or continue without it.",
  signatureFailed: "The signature could not be saved.",
  signatureTypedLabel: "Your name as signature",
  signatureType: "Type your name instead",
  signatureDrawInstead: "Draw instead",
  signatureSaved: "Signature saved.",
  signatureSave: "Use signature",
  signatureDraw: "Sign here",
};

/** Englisch, sobald die Oberfläche nicht deutsch ist (wie in lib/i18n). */
export const ft = () => (isGerman() ? de : en);
