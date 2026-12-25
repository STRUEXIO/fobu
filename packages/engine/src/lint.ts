import { uiText } from "./uiLanguage";
import { correctChoices, liveQuestions } from "./live";
import { type Condition, type FormDefinition, OTHER_CHOICE_ID, UNARY_OPERATORS, isField } from "@fobu/schema";
import { collectCalls, collectRefs, ExpressionError, FUNCTIONS, parseExpression } from "./expression";
import { indexForm } from "./form-index";
import { publicResultFields } from "./results";
import { validCreditorId } from "./sepa-mandate";
import { parseTemplateRefs } from "./template";
import { translationProgress } from "./i18n";
import { validIban } from "./payment";

export interface LintIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  /** Pfad im Definitionsobjekt, z. B. `pages[0].blocks[2].visibleIf` – für die Editor-Markierung. */
  path: string;
}

/**
 * Statische Prüfung einer Formulardefinition. Fehler (`error`) blockieren das Veröffentlichen,
 * Warnungen werden im Editor angezeigt.
 */
export function lintForm(def: FormDefinition): LintIssue[] {
  const issues: LintIssue[] = [];
  const add = (severity: LintIssue["severity"], code: string, message: string, path: string) => issues.push({ severity, code, message, path });
  const idx = indexForm(def);

  /* ---------- Eindeutigkeit ---------- */
  const seenIds = new Map<string, string>();
  const claimId = (id: string, path: string) => {
    const prev = seenIds.get(id);
    if (prev) add("error", "duplicate_id", uiText("ID „{0}“ ist mehrfach vergeben (auch bei {1})", id, prev), path);
    else seenIds.set(id, path);
  };
  def.pages.forEach((p, pi) => {
    claimId(p.id, `pages[${pi}]`);
    p.blocks.forEach((b, bi) => {
      claimId(b.id, `pages[${pi}].blocks[${bi}]`);
      if (b.type === "group") b.fields.forEach((s, si) => claimId(s.id, `pages[${pi}].blocks[${bi}].fields[${si}]`));
    });
    p.rules.forEach((r, ri) => claimId(r.id, `pages[${pi}].rules[${ri}]`));
  });
  def.endings.forEach((e, ei) => claimId(e.id, `endings[${ei}]`));

  const dupCheck = (names: string[], code: string, label: string, pathOf: (i: number) => string) => {
    const seen = new Set<string>();
    names.forEach((n, i) => {
      if (seen.has(n)) add("error", code, uiText("{0} „{1}“ ist mehrfach vergeben", label, n), pathOf(i));
      seen.add(n);
    });
  };
  const fieldPaths = new Map<string, string>();
  def.pages.forEach((p, pi) => p.blocks.forEach((b, bi) => fieldPaths.set(b.id, `pages[${pi}].blocks[${bi}]`)));
  dupCheck(idx.fields.map((f) => f.key), "duplicate_key", uiText("Feld-Key"), (i) => fieldPaths.get(idx.fields[i]!.id)!);
  dupCheck(def.hiddenFields.map((h) => h.name), "duplicate_hidden", uiText("Hidden Field"), (i) => `hiddenFields[${i}]`);
  dupCheck(def.variables.map((v) => v.name), "duplicate_variable", uiText("Variable"), (i) => `variables[${i}]`);

  if (def.settings.uniqueFieldId) {
    const uf = idx.fieldById.get(def.settings.uniqueFieldId);
    if (!uf) add("error", "unknown_field", uiText("Das Feld für den Duplikatschutz existiert nicht mehr"), "settings.uniqueFieldId");
    else if (!["short_text", "email", "phone", "number"].includes(uf.type)) add("warning", "unique_field_type", uiText("Duplikatschutz eignet sich nur für Text-, E-Mail-, Telefon- oder Zahlenfelder"), "settings.uniqueFieldId");
    else if (!uf.required) add("warning", "unique_field_optional", uiText("„{0}“ ist kein Pflichtfeld – ohne Angabe greift der Duplikatschutz nicht", uf.label), "settings.uniqueFieldId");
  }
  // Datensatz aktualisieren: nur mit bestätigter E-Mail – sonst könnte jede*r fremde Angaben überschreiben.
  if (def.settings.updateExisting) {
    const uf = def.settings.uniqueFieldId ? idx.fieldById.get(def.settings.uniqueFieldId) : undefined;
    if (!uf || uf.type !== "email" || !uf.verify) add("error", "update_needs_verified_email", uiText("„Vorhandene Antwort aktualisieren“ braucht „Nur eine Antwort pro …“ auf einem E-Mail-Feld mit Bestätigung per Code"), "settings.updateExisting");
  }
  /* ---------- Noch nicht unterstützte Optionen (im Schema vorgesehen, aber ohne Durchsetzung) ---------- */
  if (def.settings.limitOnePer === "login") {
    add("error", "unsupported_setting", uiText("„Eine Antwort je Anmeldung“ ist noch nicht verfügbar – bitte „je Browser“ oder persönliche Einladungslinks verwenden"), "settings.limitOnePer");
  }
  for (const f of idx.fields) {
    if (f.type !== "single_choice" || f.layout !== "slots") continue;
    const missing = f.choices.filter((c) => !c.startsAt).length;
    if (missing) add("warning", "slot_without_time", uiText("„{0}“: {1} keine Uhrzeit", f.label, missing === 1 ? uiText("Ein Zeitfenster hat") : uiText("{0} Zeitfenster haben", missing)), fieldPaths.get(f.id)!);
  }
  /* ---------- Live-Abstimmung ---------- */
  if (def.settings.live?.enabled) {
    const live = new Set(liveQuestions(def).map((f) => f.id));
    if (!live.size) add("error", "live_no_questions", uiText("Live-Abstimmung: Es gibt keine Frage, die live gestellt werden kann (Auswahl, Bewertung, Zahl oder Text)"), "settings.live");
    const skipped = idx.fields.filter((f) => !live.has(f.id));
    if (skipped.length) add("warning", "live_skipped", uiText("Live-Abstimmung: {0} nicht gestellt (Typ oder Bedingung passt nicht)", skipped.length === 1 ? uiText("„{0}“ wird", skipped[0]!.label) : uiText("{0} Fragen werden", skipped.length)), "settings.live");
    if (def.scoring.enabled && ![...live].some((id) => correctChoices(idx.fieldById.get(id)!).length)) add("warning", "live_quiz_no_points", uiText("Live-Quiz: Keine Option hat Punkte – markiere richtige Antworten mit Punkten"), "settings.live");
  }
  for (const lang of def.settings.languages) {
    const p = translationProgress(def, lang);
    if (p.missing.length) add("warning", "missing_translation", uiText("{0}: {1} von {2} Texten noch nicht übersetzt (es wird der Originaltext gezeigt)", lang.toUpperCase(), p.missing.length, p.total), `translations.${lang}`);
  }
  if (def.defaultEndingId && !idx.endingById.has(def.defaultEndingId)) add("error", "unknown_ending", uiText("Standard-Endseite existiert nicht"), "defaultEndingId");

  const varTypes = new Map(def.variables.map((v) => [v.name, v.type] as const));
  if (def.scoring.enabled) {
    const t = varTypes.get(def.scoring.variable);
    if (t === "text") add("error", "scoring_variable_type", uiText("Score-Variable „{0}“ muss eine Zahl sein", def.scoring.variable), "scoring.variable");
    if (!t) varTypes.set(def.scoring.variable, "number");
  }
  const hiddenNames = new Set(def.hiddenFields.map((h) => h.name));

  /* ---------- Vollständigkeit (Entwürfe dürfen unfertig sein, Veröffentlichungen nicht) ---------- */
  if (!def.title.trim()) add("error", "empty_title", uiText("Das Formular braucht einen Titel"), "title");
  def.pages.forEach((p, pi) =>
    p.blocks.forEach((b, bi) => {
      const path = `pages[${pi}].blocks[${bi}]`;
      if (isField(b) && !b.label.trim()) add("error", "empty_label", uiText("Eine Frage hat noch keinen Text"), `${path}.label`);
      if (b.type !== "divider" && "text" in b && !b.text.trim()) add("error", "empty_text", uiText("Ein Textblock ist leer"), `${path}.text`);
      if (b.type === "consent" && !b.consentText.trim()) add("error", "empty_text", uiText("Der Einwilligungstext fehlt"), `${path}.consentText`);
      const lists = "choices" in b ? [b.choices] : b.type === "matrix" ? [b.rows, b.columns] : [];
      if (lists.some((l) => l.some((c) => !c.label.trim()))) add("error", "empty_choice", uiText("„{0}“ hat eine leere Option", isField(b) ? b.label || uiText("Frage") : ""), path);
    }),
  );
  def.endings.forEach((e, ei) => {
    if (!e.title.trim()) add("error", "empty_title", uiText("Eine Endseite hat keinen Titel"), `endings[${ei}].title`);
  });

  /* ---------- Ergebnisse für Teilnehmende ---------- */
  const pr = def.settings.publicResults;
  if (pr.mode !== "off") {
    const fieldIds = new Set(idx.fields.map((f) => f.id));
    if (pr.fieldIds.some((id) => !fieldIds.has(id))) add("warning", "missing_reference", uiText("Die Ergebnis-Übersicht nennt eine Frage, die es nicht mehr gibt"), "settings.publicResults.fieldIds");
    if (pr.nameFieldId && !fieldIds.has(pr.nameFieldId)) add("error", "missing_reference", uiText("Das Namensfeld der Ergebnis-Übersicht gibt es nicht mehr"), "settings.publicResults.nameFieldId");
    if (!publicResultFields(def).length) add("warning", "no_results_fields", uiText("Die Ergebnis-Übersicht hat keine geeigneten Fragen (Auswahl, Bewertung, Terminumfrage …)"), "settings.publicResults");
    if (pr.mode === "detailed" && def.settings.anonymous) add("warning", "anonymous_detailed", uiText("Das Formular ist als anonym eingestellt, zeigt aber Antworten mit Namen"), "settings.publicResults.mode");
  }

  /* ---------- Zahlung ---------- */
  const pay = def.payment;
  if (pay.enabled) {
    if (!pay.methods.length) add("error", "payment_methods", uiText("Zahlung: mindestens eine Zahlart auswählen"), "payment.methods");
    const chargeFields = idx.fields.some((f) => (f.type === "amount" || f.type === "order") && f.charge);
    if (!pay.items.length && !pay.amountVariable && !chargeFields) add("error", "payment_amount", uiText("Zahlung: Positionen, eine Betrags-Variable oder ein Feld „Betrag“/„Bestellliste“ angeben"), "payment.items");
    if (pay.amountVariable && varTypes.get(pay.amountVariable) !== "number") add("error", "payment_amount", uiText("Zahlung: Variable „{0}“ gibt es nicht als Zahl", pay.amountVariable), "payment.amountVariable");
    pay.items.forEach((it, i) => {
      if (it.quantityFieldId && idx.fieldById.get(it.quantityFieldId)?.type !== "number") add("error", "payment_quantity", uiText("Zahlung: Menge von „{0}“ muss aus einem Zahlenfeld kommen", it.label), `payment.items[${i}]`);
    });
    if (pay.methods.includes("transfer")) {
      if (!pay.transfer.holder.trim()) add("error", "payment_transfer", uiText("Überweisung: Kontoinhaber fehlt"), "payment.transfer.holder");
      if (!validIban(pay.transfer.iban)) add("error", "payment_transfer", uiText("Überweisung: IBAN fehlt oder ist ungültig"), "payment.transfer.iban");
    }
  }

  /* ---------- Auswahl aus Datenquelle ---------- */
  const order = new Map(idx.fields.map((f, i) => [f.id, i]));
  for (const field of idx.fields) {
    if (field.type !== "lookup") continue;
    const path = fieldPaths.get(field.id)!;
    if (!field.source.sourceId || !field.source.valueColumn) add("error", "lookup_source", uiText("„{0}“: Datenquelle und Wertspalte auswählen", field.label || uiText("Auswahl")), path);
    if (field.source.filterFieldId || field.source.filterColumn) {
      if (!field.source.filterFieldId || !field.source.filterColumn) add("error", "lookup_filter", uiText("„{0}“: Für die abhängige Auswahl Spalte und Bezugsfrage angeben", field.label), path);
      else if (!order.has(field.source.filterFieldId) || order.get(field.source.filterFieldId)! >= order.get(field.id)!) add("error", "lookup_filter", uiText("„{0}“: Die Bezugsfrage muss vorher kommen", field.label), path);
    }
    for (const m of field.fill) {
      if (!idx.fieldById.has(m.fieldId) || m.fieldId === field.id) add("error", "lookup_fill", uiText("„{0}“: Vorbelegung zielt auf eine unbekannte Frage", field.label), path);
    }
  }

  /* ---------- Wiederholbare Gruppen ---------- */
  // Bedingungen je Eintrag: dürfen auf frühere Unterfragen desselben Eintrags und auf frühere Fragen verweisen.
  const groupConditions: Array<{ cond: Condition; path: string; groupId: string; siblings: Set<string> }> = [];
  for (const field of idx.fields) {
    if (field.type !== "group") continue;
    const path = fieldPaths.get(field.id)!;
    if (!field.fields.length) add("error", "group_no_fields", uiText("„{0}“ enthält noch keine Fragen", field.label || uiText("Gruppe")), path);
    if (field.minItems > field.maxItems) add("error", "invalid_range", uiText("„{0}“: Mindestanzahl ist größer als Höchstanzahl", field.label), path);
    if (!field.itemLabel.trim()) add("error", "empty_label", uiText("„{0}“: Bezeichnung eines Eintrags fehlt", field.label), path);
    dupCheck(field.fields.map((s) => s.key), "duplicate_key", uiText("Feld-Key in der Gruppe"), (i) => `${path}.fields[${i}]`);
    field.fields.forEach((s, si) => {
      const sp = `${path}.fields[${si}]`;
      if (!s.label.trim()) add("error", "empty_label", uiText("„{0}“: Eine Unterfrage hat noch keinen Text", field.label), sp);
      if ("choices" in s && s.choices.some((c) => !c.label.trim())) add("error", "empty_choice", uiText("„{0}“ hat eine leere Option", s.label || uiText("Unterfrage")), sp);
      if (s.visibleIf) groupConditions.push({ cond: s.visibleIf, path: `${sp}.visibleIf`, groupId: field.id, siblings: new Set(field.fields.slice(0, si).map((x) => x.id)) });
      // Einstellungen, die das Schema in Gruppen annimmt, die aber nur für Fragen außerhalb von Gruppen wirken (N12):
      // vor dem Veröffentlichen sichtbar machen statt scheinbar aktiv zu lassen.
      const name = s.label || uiText("Unterfrage");
      if (s.type === "email" && s.verify) add("error", "group_unsupported", uiText("„{0}“: E-Mail-Bestätigung per Code gibt es innerhalb einer Gruppe nicht – bitte ausschalten oder die Frage außerhalb der Gruppe stellen", name), sp);
      if ("choices" in s && s.choices.some((c) => c.capacity !== undefined || c.startsAt)) add("error", "group_unsupported", uiText("„{0}“: Plätze und Termine je Option werden in Gruppen nicht gezählt – bitte entfernen oder die Frage außerhalb der Gruppe stellen", name), sp);
      if ("waitlist" in s && s.waitlist) add("error", "group_unsupported", uiText("„{0}“: Warteliste gibt es innerhalb einer Gruppe nicht", name), sp);
      if ("choices" in s && "allowOther" in s && s.allowOther) add("error", "group_unsupported", uiText("„{0}“: „Sonstiges“ mit Freitext gibt es innerhalb einer Gruppe nicht – bitte ausschalten", name), sp);
      if (def.scoring.enabled && "choices" in s && s.choices.some((c) => c.points)) add("warning", "group_unsupported", uiText("„{0}“: Punkte in Gruppen zählen nicht zum Ergebnis", name), sp);
    });
  }

  /* ---------- Feldkonfiguration ---------- */
  for (const field of idx.fields) {
    const path = fieldPaths.get(field.id)!;
    if ("choices" in field) {
      dupCheck(field.choices.map((c) => c.id), "duplicate_choice", uiText("Options-ID"), (i) => `${path}.choices[${i}]`);
      if (field.choices.some((c) => c.id === OTHER_CHOICE_ID)) add("error", "reserved_choice_id", uiText("„{0}“ ist reserviert", OTHER_CHOICE_ID), `${path}.choices`);
    }
    switch (field.type) {
      case "short_text":
      case "long_text":
        if (field.minLength !== undefined && field.maxLength !== undefined && field.minLength > field.maxLength) add("error", "invalid_range", uiText("Mindestlänge ist größer als Maximallänge"), path);
        break;
      case "number":
        if (field.min !== undefined && field.max !== undefined && field.min > field.max) add("error", "invalid_range", uiText("Minimum ist größer als Maximum"), path);
        break;
      case "slider":
        if (field.min >= field.max) add("error", "invalid_range", uiText("Minimum muss kleiner als Maximum sein"), path);
        break;
      case "scale":
        if (field.min >= field.max) add("error", "invalid_range", uiText("Skalenanfang muss kleiner als Skalenende sein"), path);
        break;
      case "date":
        if (field.minDate && field.maxDate && field.minDate > field.maxDate) add("error", "invalid_range", uiText("Frühestes Datum liegt nach dem spätesten"), path);
        break;
      case "multiple_choice": {
        const max = field.choices.length + (field.allowOther ? 1 : 0);
        if (field.minSelected !== undefined && field.maxSelected !== undefined && field.minSelected > field.maxSelected) add("error", "invalid_range", uiText("Mindestauswahl ist größer als Höchstauswahl"), path);
        if (field.minSelected !== undefined && field.minSelected > max) add("error", "invalid_range", uiText("Mindestauswahl übersteigt die Anzahl der Optionen"), path);
        break;
      }
      case "sepa":
        if (!field.creditorName.trim()) add("error", "sepa_creditor", uiText("„{0}“: Zahlungsempfänger fehlt", field.label || uiText("SEPA-Mandat")), path);
        if (!field.creditorId.trim()) add("error", "sepa_creditor", uiText("„{0}“: Gläubiger-Identifikationsnummer fehlt", field.label || uiText("SEPA-Mandat")), path);
        else if (!validCreditorId(field.creditorId)) add("error", "sepa_creditor", uiText("„{0}“: Gläubiger-Identifikationsnummer ist ungültig", field.label || uiText("SEPA-Mandat")), path);
        break;
      case "amount":
        if (field.min !== undefined && field.max !== undefined && field.min > field.max) add("error", "invalid_range", uiText("Mindestbetrag ist größer als Höchstbetrag"), path);
        if (!field.allowCustom && !field.presets.length) add("error", "empty_choice", uiText("„{0}“ braucht feste Beträge oder einen eigenen Betrag", field.label || uiText("Betrag")), path);
        if (field.charge && def.payment.enabled && field.currency !== def.payment.currency) add("error", "currency_mismatch", uiText("„{0}“ hat eine andere Währung als die Zahlung", field.label || uiText("Betrag")), path);
        if (field.charge && !def.payment.enabled) add("warning", "payment_off", uiText("„{0}“ wird nicht kassiert – die Zahlung ist ausgeschaltet", field.label || uiText("Betrag")), path);
        break;
      case "order":
        dupCheck(field.items.map((i) => i.id), "duplicate_choice", uiText("Artikel-ID"), (i) => `${path}.items[${i}]`);
        if (field.items.some((i) => !i.label.trim())) add("error", "empty_choice", uiText("„{0}“ hat einen Artikel ohne Bezeichnung", field.label || uiText("Bestellliste")), path);
        if (field.charge && def.payment.enabled && field.currency !== def.payment.currency) add("error", "currency_mismatch", uiText("„{0}“ hat eine andere Währung als die Zahlung", field.label || uiText("Bestellliste")), path);
        if (field.charge && !def.payment.enabled) add("warning", "payment_off", uiText("„{0}“ wird nicht kassiert – die Zahlung ist ausgeschaltet", field.label || uiText("Bestellliste")), path);
        break;
      case "date_range":
        if (field.minDate && field.maxDate && field.minDate > field.maxDate) add("error", "invalid_range", uiText("Frühestes Datum liegt nach dem spätesten"), path);
        if (field.minDays && field.maxDays && field.minDays > field.maxDays) add("error", "invalid_range", uiText("Mindestdauer ist größer als Höchstdauer"), path);
        break;
      case "poll": {
        dupCheck(field.options.map((o) => o.id), "duplicate_choice", uiText("Termin-ID"), (i) => `${path}.options[${i}]`);
        if (field.options.some((o) => !o.date && !o.label.trim())) add("error", "empty_choice", uiText("„{0}“ hat einen Termin ohne Datum und Beschriftung", field.label || uiText("Terminumfrage")), path);
        if (field.options.some((o) => o.start && o.end && o.end <= o.start)) add("warning", "invalid_range", uiText("„{0}“: Ein Termin endet vor seinem Beginn", field.label || uiText("Terminumfrage")), path);
        const seen = new Set<string>();
        for (const o of field.options) {
          const k = `${o.date ?? ""}|${o.start ?? ""}|${o.end ?? ""}|${o.label.trim()}`;
          if (seen.has(k)) add("warning", "duplicate_choice", uiText("„{0}“ enthält denselben Termin doppelt", field.label || uiText("Terminumfrage")), path);
          seen.add(k);
        }
        break;
      }
      case "matrix":
        dupCheck(field.rows.map((r) => r.id), "duplicate_choice", uiText("Zeilen-ID"), (i) => `${path}.rows[${i}]`);
        dupCheck(field.columns.map((c) => c.id), "duplicate_choice", uiText("Spalten-ID"), (i) => `${path}.columns[${i}]`);
        break;
    }
  }

  /* ---------- Referenzen in Bedingungen ---------- */
  // Position eines Feldes als (Seite, Block) – Referenzen dürfen nur nach „hinten“ zeigen.
  const pos = (fieldId: string) => {
    const loc = idx.blockById.get(fieldId);
    return loc ? { page: loc.pageIndex, block: loc.blockIndex } : null;
  };

  const checkCondition = (cond: Condition, path: string, at: { page: number; block: number }, sameBlockAllowed: boolean) => {
    if (cond.type === "group") {
      cond.conditions.forEach((c, i) => checkCondition(c, `${path}.conditions[${i}]`, at, sameBlockAllowed));
      if (cond.conditions.length === 0) add("warning", "empty_group", uiText("Leere Bedingungsgruppe ist immer erfüllt"), path);
      return;
    }
    const unary = UNARY_OPERATORS.has(cond.operator);
    if (unary && cond.right) add("warning", "unused_operand", uiText("Rechter Wert wird bei diesem Operator ignoriert"), path);
    if (!unary && !cond.right) add("error", "missing_operand", uiText("Vergleichswert fehlt"), path);

    for (const [side, op] of [["left", cond.left], ["right", cond.right]] as const) {
      if (!op) continue;
      const p = `${path}.${side}`;
      if (op.kind === "field") {
        const fp = pos(op.fieldId);
        const field = idx.fieldById.get(op.fieldId);
        if (!fp || !field) {
          add("error", "unknown_field", uiText("Bedingung verweist auf ein unbekanntes Feld"), p);
          continue;
        }
        const later = fp.page > at.page || (fp.page === at.page && (sameBlockAllowed ? fp.block > at.block : fp.block >= at.block));
        if (later) add("error", "forward_reference", uiText("Bedingung verweist auf „{0}“, das erst später gefragt wird", field.key), p);
        // Vergleichswerte gegen Options-IDs prüfen.
        const other = side === "left" ? cond.right : cond.left;
        if ("choices" in field && other?.kind === "value" && other.value !== null) {
          const valid = new Set([...field.choices.map((c) => c.id), OTHER_CHOICE_ID]);
          const vals = Array.isArray(other.value) ? other.value : [String(other.value)];
          if (vals.some((v) => !valid.has(String(v)))) add("warning", "unknown_choice", uiText("Vergleichswert ist keine Option von „{0}“", field.key), path);
        }
      } else if (op.kind === "hidden" && !hiddenNames.has(op.name)) {
        add("error", "unknown_hidden", uiText("Hidden Field „{0}“ ist nicht deklariert", op.name), p);
      } else if (op.kind === "variable" && !varTypes.has(op.name)) {
        add("error", "unknown_variable", uiText("Variable „{0}“ ist nicht deklariert", op.name), p);
      }
    }
  };

  const checkEntryCondition = (cond: Condition, path: string, groupId: string, siblings: Set<string>): void => {
    if (cond.type === "group") return cond.conditions.forEach((c, i) => checkEntryCondition(c, `${path}.conditions[${i}]`, groupId, siblings));
    const unary = UNARY_OPERATORS.has(cond.operator);
    if (!unary && !cond.right) add("error", "missing_operand", uiText("Vergleichswert fehlt"), path);
    for (const [side, op] of [["left", cond.left], ["right", cond.right]] as const) {
      if (!op) continue;
      const p = `${path}.${side}`;
      if (op.kind === "field") {
        if (siblings.has(op.fieldId)) continue;
        const at = pos(groupId)!;
        const fp = pos(op.fieldId);
        if (!fp || !idx.fieldById.get(op.fieldId)) add("error", "unknown_field", uiText("Bedingung verweist auf ein unbekanntes Feld oder auf eine spätere Unterfrage im Eintrag"), p);
        else if (fp.page > at.page || (fp.page === at.page && fp.block >= at.block)) add("error", "forward_reference", uiText("Bedingung verweist auf eine Frage, die erst später gefragt wird"), p);
      } else if (op.kind === "hidden" && !hiddenNames.has(op.name)) add("error", "unknown_hidden", uiText("Hidden Field „{0}“ ist nicht deklariert", op.name), p);
      else if (op.kind === "variable" && !varTypes.has(op.name)) add("error", "unknown_variable", uiText("Variable „{0}“ ist nicht deklariert", op.name), p);
    }
  };
  for (const g of groupConditions) checkEntryCondition(g.cond, g.path, g.groupId, g.siblings);

  const checkTemplate = (text: string | undefined, path: string, at: { page: number; block: number } | null) => {
    if (!text) return;
    for (const ref of parseTemplateRefs(text)) {
      if (ref.scope === "field") {
        const f = idx.fieldByKey.get(ref.name);
        if (!f) add("error", "unknown_field", uiText("Platzhalter verweist auf unbekanntes Feld „{0}“", ref.name), path);
        else if (at) {
          const fp = pos(f.id)!;
          if (fp.page > at.page || (fp.page === at.page && fp.block >= at.block)) {
            add("warning", "forward_recall", uiText("„{0}“ ist an dieser Stelle noch nicht beantwortet", ref.name), path);
          }
        }
      } else if (ref.scope === "var" && !varTypes.has(ref.name)) add("error", "unknown_variable", uiText("Variable „{0}“ ist nicht deklariert", ref.name), path);
      else if (ref.scope === "hidden" && !hiddenNames.has(ref.name)) add("error", "unknown_hidden", uiText("Hidden Field „{0}“ ist nicht deklariert", ref.name), path);
    }
  };

  const checkExpression = (src: string, path: string, pageIndex: number) => {
    let ast;
    try {
      ast = parseExpression(src);
    } catch (e) {
      add("error", "expression_syntax", e instanceof ExpressionError ? e.message : String(e), path);
      return;
    }
    for (const name of collectCalls(ast)) if (!FUNCTIONS[name]) add("error", "unknown_function", uiText("Unbekannte Funktion „{0}()“", name), path);
    for (const ref of collectRefs(ast)) {
      if (ref.scope === "answers") {
        const f = idx.fieldByKey.get(ref.name);
        if (!f) add("error", "unknown_field", uiText("Ausdruck verweist auf unbekanntes Feld „{0}“", ref.name), path);
        else if (pos(f.id)!.page > pageIndex) add("error", "forward_reference", uiText("„{0}“ wird erst auf einer späteren Seite gefragt", ref.name), path);
      } else if (ref.scope === "vars" && !varTypes.has(ref.name)) add("error", "unknown_variable", uiText("Variable „{0}“ ist nicht deklariert", ref.name), path);
      else if (ref.scope === "hidden" && !hiddenNames.has(ref.name)) add("error", "unknown_hidden", uiText("Hidden Field „{0}“ ist nicht deklariert", ref.name), path);
    }
  };

  /* ---------- Seiten, Blöcke, Regeln ---------- */
  const reachable = new Set<number>([0]);
  def.pages.forEach((page, pi) => {
    checkTemplate(page.description, `pages[${pi}].description`, { page: pi, block: 0 });
    page.blocks.forEach((block, bi) => {
      const path = `pages[${pi}].blocks[${bi}]`;
      if (block.visibleIf) checkCondition(block.visibleIf, `${path}.visibleIf`, { page: pi, block: bi }, true);
      const at = { page: pi, block: bi };
      if (isField(block)) {
        checkTemplate(block.label, `${path}.label`, at);
        checkTemplate(block.description, `${path}.description`, at);
      } else if ("text" in block) checkTemplate(block.text, `${path}.text`, at);
    });

    let unconditionalExit = false;
    page.rules.forEach((rule, ri) => {
      const path = `pages[${pi}].rules[${ri}]`;
      // Regeln laufen nach der Seite: alle Felder der Seite sind verfügbar.
      if (rule.when) checkCondition(rule.when, `${path}.when`, { page: pi, block: Number.MAX_SAFE_INTEGER }, true);
      rule.actions.forEach((action, ai) => {
        const ap = `${path}.actions[${ai}]`;
        if (action.type === "set_variable") {
          if (!varTypes.has(action.variable)) add("error", "unknown_variable", uiText("Variable „{0}“ ist nicht deklariert", action.variable), ap);
          checkExpression(action.expression, `${ap}.expression`, pi);
          return;
        }
        if (action.to.kind === "ending") {
          if (!idx.endingById.has(action.to.endingId)) add("error", "unknown_ending", uiText("Sprungziel-Endseite existiert nicht"), ap);
          else if (!rule.when) unconditionalExit = true;
          return;
        }
        const target = idx.pageById.get(action.to.pageId);
        if (!target) add("error", "unknown_page", uiText("Sprungziel-Seite existiert nicht"), ap);
        else if (target.index <= pi) add("error", "backward_jump", uiText("Sprünge sind nur zu späteren Seiten erlaubt"), ap);
        else {
          if (reachable.has(pi)) reachable.add(target.index);
          if (!rule.when) unconditionalExit = true;
        }
      });
    });
    if (reachable.has(pi) && !unconditionalExit && pi + 1 < def.pages.length) reachable.add(pi + 1);
  });
  def.pages.forEach((p, pi) => {
    if (!reachable.has(pi)) add("warning", "unreachable_page", uiText("Seite „{0}“ ist nie erreichbar", p.title ?? p.id), `pages[${pi}]`);
  });

  def.endings.forEach((e, ei) => {
    checkTemplate(e.title, `endings[${ei}].title`, null);
    checkTemplate(e.body, `endings[${ei}].body`, null);
    checkTemplate(e.redirectUrl, `endings[${ei}].redirectUrl`, null);
  });

  return issues;
}

export const hasLintErrors = (issues: LintIssue[]) => issues.some((i) => i.severity === "error");
