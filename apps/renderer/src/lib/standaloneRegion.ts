export function uiRegion() {
  const preferred = new URLSearchParams(location.search).get("lang") || navigator.language;
  return /^en(?:-|$)/i.test(preferred) ? "en-GB" : "de-DE";
}
