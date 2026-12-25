import { engineRegion } from "./uiLanguage";
import { uiText } from "./uiLanguage";
import type { Automations, FormDefinition } from "@fobu/schema";
import { indexForm } from "./form-index";
import { lintForm } from "./lint";
import { themeContrastWarnings } from "./theme";

/**
 * Qualitätscheck vor dem Veröffentlichen: Linter (Fehler blockieren) plus Hinweise zu Gestaltung,
 * Datenhaltung, Bestätigung und Integrationen. Jeder Hinweis nennt einen Pfad, damit der Editor hinspringen kann.
 */
export interface QualityIssue {
  severity: "error" | "warning" | "info";
  area: "content" | "logic" | "design" | "data" | "confirmation" | "translations" | "integrations";
  code: string;
  message: string;
  /** Pfad im Definitionsobjekt (`pages[0].blocks[2]`), `theme`, `settings.retentionDays` oder `automations` */
  path: string;
}

const LINT_AREA: Record<string, QualityIssue["area"]> = {
  missing_translation: "translations",
  backward_jump: "logic",
  forward_reference: "logic",
  unreachable_page: "logic",
  unknown_page: "logic",
  unknown_ending: "logic",
  expression_syntax: "logic",
  unknown_function: "logic",
  unknown_variable: "logic",
  unknown_hidden: "logic",
  unused_operand: "logic",
  missing_operand: "logic",
  forward_recall: "logic",
  unknown_choice: "logic",
  scoring_variable_type: "logic",
};

const PERSONAL = new Set(["email", "phone", "signature", "file_upload"]);
const looksPersonal = (key: string, label: string) => /(^|[^a-z])(name|vorname|nachname|adresse|anschrift|strasse|straße|geburt|telefon|mobil|iban)/i.test(`${key} ${label}`);

export function qualityCheck(def: FormDefinition, automations?: Automations): QualityIssue[] {
  const out: QualityIssue[] = lintForm(def).map((l) => ({ ...l, area: LINT_AREA[l.code] ?? "content" }));
  const idx = indexForm(def);
  const pathOf = new Map<string, string>();
  def.pages.forEach((p, pi) => p.blocks.forEach((b, bi) => pathOf.set(b.id, `pages[${pi}].blocks[${bi}]`)));

  /* Gestaltung */
  for (const w of themeContrastWarnings(def.theme)) {
    out.push({ severity: "warning", area: "design", code: "contrast", message: uiText("Kontrast zu gering: {0} ({1}:1, nötig {2}:1)", w.pair, w.ratio.toLocaleString(engineRegion()), w.required), path: "theme" });
  }
  if (def.theme.background.kind === "image") {
    out.push({ severity: "info", area: "design", code: "image_background", message: uiText("Bildhintergrund: Lesbarkeit bitte in der Vorschau auf Handy und Desktop prüfen"), path: "theme" });
  }
  if (def.theme.customCss?.trim()) {
    out.push({ severity: "info", area: "design", code: "custom_css", message: uiText("Eigenes CSS ist aktiv – Kontraste und Tastaturfokus bitte selbst prüfen"), path: "theme" });
  }

  /* Datenhaltung */
  const personal = idx.fields.filter((f) => PERSONAL.has(f.type) || looksPersonal(f.key, f.label));
  if (personal.length && !def.settings.retentionDays) {
    out.push({
      severity: "warning",
      area: "data",
      code: "no_retention",
      message: uiText("Personenbezogene Angaben ({0}{1}) ohne Löschfrist – unter Einstellungen → Datenschutz festlegen", personal.slice(0, 3).map((f) => `„${f.label}“`).join(", "), personal.length > 3 ? " …" : ""),
      path: "settings.retentionDays",
    });
  }
  if (personal.length && !idx.fields.some((f) => f.type === "consent") && !JSON.stringify(def.pages).toLowerCase().includes("datenschutz")) {
    out.push({ severity: "info", area: "data", code: "no_privacy_notice", message: uiText("Kein Hinweis auf den Datenschutz gefunden (Einwilligung oder Text mit Link zur Datenschutzerklärung)"), path: "pages[0]" });
  }
  if (def.settings.anonymous && personal.length) {
    out.push({ severity: "info", area: "data", code: "anonymous_personal", message: uiText("„Anonym“ ist an, das Formular fragt aber nach personenbezogenen Angaben – Antworten bleiben zuordenbar"), path: "settings.anonymous" });
  }

  /* Zeitraum */
  if (def.settings.closesAt && new Date(def.settings.closesAt) <= new Date()) {
    out.push({ severity: "warning", area: "content", code: "closes_in_past", message: uiText("Das Schließdatum liegt in der Vergangenheit – das Formular nimmt nach dem Veröffentlichen keine Antworten an"), path: "settings.closesAt" });
  }
  if (def.pages.length > 3 && !def.settings.showProgress) {
    out.push({ severity: "info", area: "content", code: "no_progress", message: uiText("Langes Formular ohne Fortschrittsanzeige"), path: "settings.showProgress" });
  }
  for (const f of idx.fields) {
    if ("choices" in f && f.choices.some((c) => c.capacity !== undefined) && !("waitlist" in f && f.waitlist)) {
      out.push({ severity: "info", area: "content", code: "capacity_no_waitlist", message: uiText("„{0}“ hat begrenzte Plätze ohne Warteliste – Ausgebuchte werden abgewiesen", f.label), path: pathOf.get(f.id)! });
    }
  }

  /* Bestätigung & Integrationen */
  if (automations) {
    const c = automations.confirmation;
    const emailFields = idx.fields.filter((f) => f.type === "email");
    if (c.enabled) {
      const target = c.emailFieldId ? idx.fieldById.get(c.emailFieldId) : undefined;
      if (!target) out.push({ severity: "error", area: "confirmation", code: "confirmation_field", message: uiText("Bestätigungsmail ist an, aber das E-Mail-Feld dafür fehlt oder wurde gelöscht"), path: "automations" });
      else if (!target.required) out.push({ severity: "warning", area: "confirmation", code: "confirmation_optional", message: uiText("Bestätigungsmail geht an „{0}“ – das Feld ist optional, ohne Angabe gibt es keine Bestätigung", target.label), path: pathOf.get(target.id) ?? "automations" });
    } else if (emailFields.length) {
      out.push({ severity: "info", area: "confirmation", code: "no_confirmation", message: uiText("Das Formular fragt nach einer E-Mail-Adresse, schickt aber keine Bestätigung"), path: "automations" });
    }
    const hooks = automations.webhooks.filter((w) => w.enabled);
    if (hooks.length) out.push({ severity: "info", area: "integrations", code: "webhooks_active", message: uiText("{0} Webhook(s) aktiv – geänderte Feld-Keys kommen dort unter neuem Namen an", hooks.length), path: "automations" });
  }
  return out;
}

/** Fehler blockieren das Veröffentlichen. */
export const blocksPublish = (issues: QualityIssue[]) => issues.some((i) => i.severity === "error");
