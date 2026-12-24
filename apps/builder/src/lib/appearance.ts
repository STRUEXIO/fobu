/** Darstellung des Editors (pro Gerät): Stil, Farbschema, Bewegung. */
export type UiStyle = "classic" | "modern";
export type UiScheme = "light" | "dark" | "system";
export type UiMotion = "none" | "subtle" | "lively";
export interface Appearance {
  style: UiStyle;
  scheme: UiScheme;
  motion: UiMotion;
}

const KEY = "fobu-appearance";
const DEFAULTS: Appearance = { style: "classic", scheme: "light", motion: "subtle" };

export function getAppearance(): Appearance {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Appearance>) };
  } catch {
    return DEFAULTS;
  }
}

const media = typeof matchMedia !== "undefined" ? matchMedia("(prefers-color-scheme: dark)") : null;

export function applyAppearance(a: Appearance = getAppearance()) {
  const root = document.documentElement;
  root.dataset.ui = a.style;
  root.dataset.scheme = a.scheme === "system" ? (media?.matches ? "dark" : "light") : a.scheme;
  root.dataset.motion = a.motion;
  root.style.colorScheme = root.dataset.scheme;
}

export function setAppearance(patch: Partial<Appearance>) {
  const next = { ...getAppearance(), ...patch };
  localStorage.setItem(KEY, JSON.stringify(next));
  applyAppearance(next);
  return next;
}

media?.addEventListener("change", () => getAppearance().scheme === "system" && applyAppearance());
