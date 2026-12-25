import { engineMessages, interpolateMessage, setEngineTranslator } from "@fobu/engine";
import { messages } from "../messages.en";
import { useSyncExternalStore } from "react";
import { english } from "./editorMessages";

export type EditorLanguage = "de" | "en";
const key = "fobu.editor.language";
const listeners = new Set<() => void>();

export function resolveLanguage(saved: string | null, browser: string): EditorLanguage {
  if (saved === "de" || saved === "en") return saved;
  return /^en(-|$)/i.test(browser) ? "en" : "de";
}

function initialLanguage() {
  let saved = null;
  try { saved = localStorage.getItem(key); } catch { /* Storage may be disabled. */ }
  return resolveLanguage(saved, navigator.language);
}

// Only the builder uses this preference. Form content and respondent locale stay independent.
let language = initialLanguage();
document.documentElement.lang = language;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const snapshot = () => language;

export function setEditorLanguage(value: EditorLanguage) {
  language = value;
  document.documentElement.lang = value;
  try { localStorage.setItem(key, value); } catch { /* Keep the in-memory preference. */ }
  listeners.forEach((notify) => notify());
}

export function useEditorText() {
  const locale = useSyncExternalStore(subscribe, snapshot);
  return (key: keyof typeof english) => locale === "en" ? english[key] : key;
}

export function EditorLanguagePicker() {
  const locale = useSyncExternalStore(subscribe, snapshot);
  const label = locale === "en" ? "Editor language" : "Editorsprache";
  return (
    <select className="shrink-0 rounded border border-line bg-paper p-1 text-xs text-ink"
      aria-label={label} title={label} value={locale}
      onChange={(event) => setEditorLanguage(event.target.value === "en" ? "en" : "de")}>
      <option lang="de" value="de" aria-label="Deutsch">DE</option>
      <option lang="en" value="en" aria-label="English">EN</option>
    </select>
  );
}

export function uiRegion() {
  return language === "en" ? "en-GB" : "de-DE";
}

export function uiText(key: string, ...args: unknown[]) {
  const local = language === "en" ? messages[key] ?? engineMessages[key] : undefined;
  return interpolateMessage(typeof local === "string" ? local : key, args);
}
setEngineTranslator(uiText, uiRegion);
