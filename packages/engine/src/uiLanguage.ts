// The server installs a request-local resolver. The renderer keeps its own form locale.
type Translator = (key: string, ...args: unknown[]) => string;
let translate: Translator | undefined;
let region: (() => string) | undefined;

export function engineRegion() {
  return region?.() ?? "de-DE";
}

export function setEngineTranslator(resolver: Translator, getRegion: () => string) {
  region = getRegion;
  translate = resolver;
}

export function interpolateMessage(message: string, args: unknown[]) {
  return message.replace(/\{(\d+)\}/g, (token, n) => Number(n) < args.length ? String(args[Number(n)]) : token);
}

export function uiText(key: string, ...args: unknown[]): string {
  return translate ? translate(key, ...args) : interpolateMessage(key, args);
}
