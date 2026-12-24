import { afterEach } from "vitest";
import { cleanup, configure } from "@testing-library/preact";

// Auf ausgelasteten CI-Runnern reicht die Standardwartezeit (1 s) für findBy…/waitFor nicht immer.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// jsdom kennt kein matchMedia/scrollTo/scrollIntoView.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {}, onchange: null, addListener() {}, removeListener() {}, dispatchEvent: () => false }),
});
window.scrollTo = () => {};
Element.prototype.scrollIntoView = function () {};
HTMLCanvasElement.prototype.getContext = (() => null) as never;
