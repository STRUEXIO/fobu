import { uiText } from "./editorLanguage";
import { useSyncExternalStore } from "react";
import type { Instance } from "./api";
import { type BrandPalette, brandPalette } from "./brandPalette";

/** Erscheinungsbild der Instanz (Name, Logo, Hauptfarbe) – global für Kopfzeilen und Farben. */
let current: Instance | null = null;
const listeners = new Set<() => void>();

export function setBranding(i: Instance | null) {
  current = i;
  // Geprüfte Farbpaare je Farbschema statt einfacher Mischung – so bleiben aktive Ordner, Statuschips und
  // Primärknöpfe auch im Dunkelmodus und bei kräftigen Markenfarben lesbar (≥ 4,5:1).
  let el = document.getElementById("fobu-brand") as HTMLStyleElement | null;
  const light = i?.primaryColor ? brandPalette(i.primaryColor, "light") : null;
  const dark = i?.primaryColor ? brandPalette(i.primaryColor, "dark") : null;
  if (light && dark) {
    if (!el) {
      el = document.createElement("style");
      el.id = "fobu-brand";
      document.head.appendChild(el);
    }
    const vars = (p: BrandPalette) => `--color-fobu:${p.fobu};--color-fobu-deep:${p.deep};--color-fobu-tint:${p.tint};`;
    el.textContent = `html{${vars(light)}}html[data-scheme="dark"]{${vars(dark)}}`;
  } else el?.remove();
  if (i?.name) document.title = uiText("{0} – Formulare", i.name);
  listeners.forEach((l) => l());
}

export function useBranding() {
  return useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    () => current,
  );
}
