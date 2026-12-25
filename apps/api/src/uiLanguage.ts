import { AsyncLocalStorage } from "node:async_hooks";
import { engineMessages, interpolateMessage, setEngineTranslator } from "@fobu/engine";
import { messages } from "./messages.en";

const locale = new AsyncLocalStorage<"en" | "de">();
export function withLanguage<T>(lang: string | undefined, callback: () => T): T {
  return locale.run(/^en(?:$|[-,;])/i.test(lang ?? "") ? "en" : "de", callback);
}
export function uiRegion() {
  return locale.getStore() === "en" ? "en-GB" : "de-DE";
}
export function uiText(key: string, ...args: unknown[]): string {
  const local = locale.getStore() === "en" ? messages[key] ?? engineMessages[key] : undefined;
  return interpolateMessage(typeof local === "string" ? local : key, args);
}
setEngineTranslator(uiText, uiRegion);
