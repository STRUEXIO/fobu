import { messages } from "../messages.en";

import { uiRegion } from "./standaloneRegion";
export { uiRegion };

export function uiText(key: string, ...args: unknown[]) {
  const message = uiRegion() === "en-GB" ? messages[key] ?? key : key;
  return message.replace(/\{(\d+)\}/g, (_, n) => String(args[Number(n)]));
}
