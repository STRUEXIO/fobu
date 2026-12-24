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
    if (prev) add("error", "duplicate_id", `ID „${id}“ ist mehrfach vergeben (auch bei ${prev})`, path);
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
      if (seen.has(n)) add("error", code, `${label} „${n}“ ist mehrfach vergeben`, pathOf(i));
      seen.add(n);
    });
  };
  const fieldPaths = new Map<string, string>();
  def.pages.forEach((p, pi) => p.blocks.forEach((b, bi) => fieldPaths.set(b.id, `pages[${pi}].blocks[${bi}]`)));
  dupCheck(idx.fields.map((f) => f.key), "duplicate_key", "Feld-Key", (i) => fieldPaths.get(idx.fields[i]!.id)!);
  dupCheck(def.hiddenFields.map((h) => h.name), "duplicate_hidden", "Hidden Field", (i) => `hiddenFields[${i}]`);
  dupCheck(def.variables.map((v) => v.name), "duplicate_variable", "Variable", (i) => `variables[${i}]`);

  if (def.settings.uniqueFieldId) {
    const uf = idx.fieldById.get(def.settings.uniqueFieldId);
    if (!uf) add("error", "unknown_field", "Das Feld für den Duplikatschutz existiert nicht mehr", "settings.uniqueFieldId");
    else if (!["short_text", "email", "phone", "number"].includes(uf.type)) add("warning", "unique_field_type", "Duplikatschutz eignet sich nur für Text-, E-Mail-, Telefon- oder Zahlenfelder", "settings.uniqueFieldId");
    else if (!uf.required) add("warning", "unique_field_optional", `„${uf.label}“ ist kein Pflichtfeld – ohne Angabe greift der Duplikatschutz nicht`, "settings.uniqueFieldId");
  }
  // Datensatz aktualisieren: nur mit bestätigter E-Mail – sonst könnte jede*r fremde Angaben überschreiben.
  if (def.settings.updateExisting) {
    const uf = def.settings.uniqueFieldId ? idx.fieldById.get(def.settings.uniqueFieldId) : undefined;
    if (!uf || uf.type !== "email" || !uf.verify) add("error", "update_needs_verified_email", "„Vorhandene Antwort aktualisieren“ braucht „Nur eine Antwort pro …“ auf einem E-Mail-Feld mit Bestätigung per Code", "settings.updateExisting");
  }
  /* ---------- Noch nicht unterstützte Optionen (im Schema vorgesehen, aber ohne Durchsetzung) ---------- */
  if (def.settings.limitOnePer === "login") {
    add("error", "unsupported_setting", "„Eine Antwort je Anmeldung“ ist noch nicht verfügbar – bitte „je Browser“ oder persönliche Einladungslinks verwenden", "settings.limitOnePer");
  }
  for (const f of idx.fields) {
    if (f.type !== "single_choice" || f.layout !== "slots") continue;
    const missing = f.choices.filter((c) => !c.startsAt).length;
    if (missing) add("warning", "slot_without_time", `„${f.label}“: ${missing === 1 ? "Ein Zeitfenster hat" : `${missing} Zeitfenster haben`} keine Uhrzeit`, fieldPaths.get(f.id)!);
  }
  /* ---------- Live-Abstimmung ---------- */
  if (def.settings.live?.enabled) {
    const live = new Set(liveQuestions(def).map((f) => f.id));
    if (!live.size) add("error", "live_no_questions", "Live-Abstimmung: Es gibt keine Frage, die live gestellt werden kann (Auswahl, Bewertung, Zahl oder Text)", "settings.live");
    const skipped = idx.fields.filter((f) => !live.has(f.id));
    if (skipped.length) add("warning", "live_skipped", `Live-Abstimmung: ${skipped.length === 1 ? `„${skipped[0]!.label}“ wird` : `${skipped.length} Fragen werden`} nicht gestellt (Typ oder Bedingung passt nicht)`, "settings.live");
    if (def.scoring.enabled && ![...live].some((id) => correctChoices(idx.fieldById.get(id)!).length)) add("warning", "live_quiz_no_points", "Live-Quiz: Keine Option hat Punkte – markiere richtige Antworten mit Punkten", "settings.live");
  }
  for (const lang of def.settings.languages) {
    const p = translationProgress(def, lang);
    if (p.missing.length) add("warning", "missing_translation", `${lang.toUpperCase()}: ${p.missing.length} von ${p.total} Texten noch nicht übersetzt (es wird der Originaltext gezeigt)`, `translations.${lang}`);
  }
  if (def.defaultEndingId && !idx.endingById.has(def.defaultEndingId)) add("error", "unknown_ending", "Standard-Endseite existiert nicht", "defaultEndingId");

  const varTypes = new Map(def.variables.map((v) => [v.name, v.type] as const));
  if (def.scoring.enabled) {
    const t = varTypes.get(def.scoring.variable);
    if (t === "text") add("error", "scoring_variable_type", `Score-Variable „${def.scoring.variable}“ muss eine Zahl sein`, "scoring.variable");
    if (!t) varTypes.set(def.scoring.variable, "number");
  }
  const hiddenNames = new Set(def.hiddenFields.map((h) => h.name));

  /* ---------- Vollständigkeit (Entwürfe dürfen unfertig sein, Veröffentlichungen nicht) ---------- */
  if (!def.title.trim()) add("error", "empty_title", "Das Formular braucht einen Titel", "title");
  def.pages.forEach((p, pi) =>
    p.blocks.forEach((b, bi) => {
      const path = `pages[${pi}].blocks[${bi}]`;
      if (isField(b) && !b.label.trim()) add("error", "empty_label", "Eine Frage hat noch keinen Text", `${path}.label`);
      if (b.type !== "divider" && "text" in b && !b.text.trim()) add("error", "empty_text", "Ein Textblock ist leer", `${path}.text`);
      if (b.type === "consent" && !b.consentText.trim()) add("error", "empty_text", "Der Einwilligungstext fehlt", `${path}.consentText`);
      const lists = "choices" in b ? [b.choices] : b.type === "matrix" ? [b.rows, b.columns] : [];
      if (lists.some((l) => l.some((c) => !c.label.trim()))) add("error", "empty_choice", `„${isField(b) ? b.label || "Frage" : ""}“ hat eine leere Option`, path);
    }),
  );
  def.endings.forEach((e, ei) => {
    if (!e.title.trim()) add("error", "empty_title", "Eine Endseite hat keinen Titel", `endings[${ei}].title`);
  });

  /* ---------- Ergebnisse für Teilnehmende ---------- */
  const pr = def.settings.publicResults;
  if (pr.mode !== "off") {
    const fieldIds = new Set(idx.fields.map((f) => f.id));
    if (pr.fieldIds.some((id) => !fieldIds.has(id))) add("warning", "missing_reference", "Die Ergebnis-Übersicht nennt eine Frage, die es nicht mehr gibt", "settings.publicResults.fieldIds");
    if (pr.nameFieldId && !fieldIds.has(pr.nameFieldId)) add("error", "missing_reference", "Das Namensfeld der Ergebnis-Übersicht gibt es nicht mehr", "settings.publicResults.nameFieldId");
    if (!publicResultFields(def).length) add("warning", "no_results_fields", "Die Ergebnis-Übersicht hat keine geeigneten Fragen (Auswahl, Bewertung, Terminumfrage …)", "settings.publicResults");
    if (pr.mode === "detailed" && def.settings.anonymous) add("warning", "anonymous_detailed", "Das Formular ist als anonym eingestellt, zeigt aber Antworten mit Namen", "settings.publicResults.mode");
  }

  /* ---------- Zahlung ---------- */
  const pay = def.payment;
  if (pay.enabled) {
    if (!pay.methods.length) add("error", "payment_methods", "Zahlung: mindestens eine Zahlart auswählen", "payment.methods");
    const chargeFields = idx.fields.some((f) => (f.type === "amount" || f.type === "order") && f.charge);
    if (!pay.items.length && !pay.amountVariable && !chargeFields) add("error", "payment_amount", "Zahlung: Positionen, eine Betrags-Variable oder ein Feld „Betrag“/„Bestellliste“ angeben", "payment.items");
    if (pay.amountVariable && varTypes.get(pay.amountVariable) !== "number") add("error", "payment_amount", `Zahlung: Variable „${pay.amountVariable}“ gibt es nicht als Zahl`, "payment.amountVariable");
    pay.items.forEach((it, i) => {
      if (it.quantityFieldId && idx.fieldById.get(it.quantityFieldId)?.type !== "number") add("error", "payment_quantity", `Zahlung: Menge von „${it.label}“ muss aus einem Zahlenfeld kommen`, `payment.items[${i}]`);
    });
    if (pay.methods.includes("transfer")) {
      if (!pay.transfer.holder.trim()) add("error", "payment_transfer", "Überweisung: Kontoinhaber fehlt", "payment.transfer.holder");
      if (!validIban(pay.transfer.iban)) add("error", "payment_transfer", "Überweisung: IBAN fehlt oder ist ungültig", "payment.transfer.iban");
    }
  }

  /* ---------- Auswahl aus Datenquelle ---------- */
  const order = new Map(idx.fields.map((f, i) => [f.id, i]));
  for (const field of idx.fields) {
    if (field.type !== "lookup") continue;
    const path = fieldPaths.get(field.id)!;
    if (!field.source.sourceId || !field.source.valueColumn) add("error", "lookup_source", `„${field.label || "Auswahl"}“: Datenquelle und Wertspalte auswählen`, path);
    if (field.source.filterFieldId || field.source.filterColumn) {
      if (!field.source.filterFieldId || !field.source.filterColumn) add("error", "lookup_filter", `„${field.label}“: Für die abhängige Auswahl Spalte und Bezugsfrage angeben`, path);
      else if (!order.has(field.source.filterFieldId) || order.get(field.source.filterFieldId)! >= order.get(field.id)!) add("error", "lookup_filter", `„${field.label}“: Die Bezugsfrage muss vorher kommen`, path);
    }
    for (const m of field.fill) {
      if (!idx.fieldById.has(m.fieldId) || m.fieldId === field.id) add("error", "lookup_fill", `„${field.label}“: Vorbelegung zielt auf eine unbekannte Frage`, path);
    }
  }

  /* ---------- Wiederholbare Gruppen ---------- */
  // Bedingungen je Eintrag: dürfen auf frühere Unterfragen desselben Eintrags und auf frühere Fragen verweisen.
  const groupConditions: Array<{ cond: Condition; path: string; groupId: string; siblings: Set<string> }> = [];
  for (const field of idx.fields) {
    if (field.type !== "group") continue;
    const path = fieldPaths.get(field.id)!;
    if (!field.fields.length) add("error", "group_no_fields", `„${field.label || "Gruppe"}“ enthält noch keine Fragen`, path);
    if (field.minItems > field.maxItems) add("error", "invalid_range", `„${field.label}“: Mindestanzahl ist größer als Höchstanzahl`, path);
    if (!field.itemLabel.trim()) add("error", "empty_label", `„${field.label}“: Bezeichnung eines Eintrags fehlt`, path);
    dupCheck(field.fields.map((s) => s.key), "duplicate_key", "Feld-Key in der Gruppe", (i) => `${path}.fields[${i}]`);
    field.fields.forEach((s, si) => {
      const sp = `${path}.fields[${si}]`;
      if (!s.label.trim()) add("error", "empty_label", `„${field.label}“: Eine Unterfrage hat noch keinen Text`, sp);
      if ("choices" in s && s.choices.some((c) => !c.label.trim())) add("error", "empty_choice", `„${s.label || "Unterfrage"}“ hat eine leere Option`, sp);
      if (s.visibleIf) groupConditions.push({ cond: s.visibleIf, path: `${sp}.visibleIf`, groupId: field.id, siblings: new Set(field.fields.slice(0, si).map((x) => x.id)) });
      // Einstellungen, die das Schema in Gruppen annimmt, die aber nur für Fragen außerhalb von Gruppen wirken (N12):
      // vor dem Veröffentlichen sichtbar machen statt scheinbar aktiv zu lassen.
      const name = s.label || "Unterfrage";
      if (s.type === "email" && s.verify) add("error", "group_unsupported", `„${name}“: E-Mail-Bestätigung per Code gibt es innerhalb einer Gruppe nicht – bitte ausschalten oder die Frage außerhalb der Gruppe stellen`, sp);
      if ("choices" in s && s.choices.some((c) => c.capacity !== undefined || c.startsAt)) add("error", "group_unsupported", `„${name}“: Plätze und Termine je Option werden in Gruppen nicht gezählt – bitte entfernen oder die Frage außerhalb der Gruppe stellen`, sp);
      if ("waitlist" in s && s.waitlist) add("error", "group_unsupported", `„${name}“: Warteliste gibt es innerhalb einer Gruppe nicht`, sp);
      if ("choices" in s && "allowOther" in s && s.allowOther) add("error", "group_unsupported", `„${name}“: „Sonstiges“ mit Freitext gibt es innerhalb einer Gruppe nicht – bitte ausschalten`, sp);
      if (def.scoring.enabled && "choices" in s && s.choices.some((c) => c.points)) add("warning", "group_unsupported", `„${name}“: Punkte in Gruppen zählen nicht zum Ergebnis`, sp);
    });
  }

  /* ---------- Feldkonfiguration ---------- */
  for (const field of idx.fields) {
    const path = fieldPaths.get(field.id)!;
    if ("choices" in field) {
      dupCheck(field.choices.map((c) => c.id), "duplicate_choice", "Options-ID", (i) => `${path}.choices[${i}]`);
      if (field.choices.some((c) => c.id === OTHER_CHOICE_ID)) add("error", "reserved_choice_id", `„${OTHER_CHOICE_ID}“ ist reserviert`, `${path}.choices`);
    }
    switch (field.type) {
      case "short_text":
      case "long_text":
        if (field.minLength !== undefined && field.maxLength !== undefined && field.minLength > field.maxLength) add("error", "invalid_range", "Mindestlänge ist größer als Maximallänge", path);
        break;
      case "number":
        if (field.min !== undefined && field.max !== undefined && field.min > field.max) add("error", "invalid_range", "Minimum ist größer als Maximum", path);
        break;
      case "slider":
        if (field.min >= field.max) add("error", "invalid_range", "Minimum muss kleiner als Maximum sein", path);
        break;
      case "scale":
        if (field.min >= field.max) add("error", "invalid_range", "Skalenanfang muss kleiner als Skalenende sein", path);
        break;
      case "date":
        if (field.minDate && field.maxDate && field.minDate > field.maxDate) add("error", "invalid_range", "Frühestes Datum liegt nach dem spätesten", path);
        break;
      case "multiple_choice": {
        const max = field.choices.length + (field.allowOther ? 1 : 0);
        if (field.minSelected !== undefined && field.maxSelected !== undefined && field.minSelected > field.maxSelected) add("error", "invalid_range", "Mindestauswahl ist größer als Höchstauswahl", path);
        if (field.minSelected !== undefined && field.minSelected > max) add("error", "invalid_range", "Mindestauswahl übersteigt die Anzahl der Optionen", path);
        break;
      }
      case "sepa":
        if (!field.creditorName.trim()) add("error", "sepa_creditor", `„${field.label || "SEPA-Mandat"}“: Zahlungsempfänger fehlt`, path);
        if (!field.creditorId.trim()) add("error", "sepa_creditor", `„${field.label || "SEPA-Mandat"}“: Gläubiger-Identifikationsnummer fehlt`, path);
        else if (!validCreditorId(field.creditorId)) add("error", "sepa_creditor", `„${field.label || "SEPA-Mandat"}“: Gläubiger-Identifikationsnummer ist ungültig`, path);
        break;
      case "amount":
        if (field.min !== undefined && field.max !== undefined && field.min > field.max) add("error", "invalid_range", "Mindestbetrag ist größer als Höchstbetrag", path);
        if (!field.allowCustom && !field.presets.length) add("error", "empty_choice", `„${field.label || "Betrag"}“ braucht feste Beträge oder einen eigenen Betrag`, path);
        if (field.charge && def.payment.enabled && field.currency !== def.payment.currency) add("error", "currency_mismatch", `„${field.label || "Betrag"}“ hat eine andere Währung als die Zahlung`, path);
        if (field.charge && !def.payment.enabled) add("warning", "payment_off", `„${field.label || "Betrag"}“ wird nicht kassiert – die Zahlung ist ausgeschaltet`, path);
        break;
      case "order":
        dupCheck(field.items.map((i) => i.id), "duplicate_choice", "Artikel-ID", (i) => `${path}.items[${i}]`);
        if (field.items.some((i) => !i.label.trim())) add("error", "empty_choice", `„${field.label || "Bestellliste"}“ hat einen Artikel ohne Bezeichnung`, path);
        if (field.charge && def.payment.enabled && field.currency !== def.payment.currency) add("error", "currency_mismatch", `„${field.label || "Bestellliste"}“ hat eine andere Währung als die Zahlung`, path);
        if (field.charge && !def.payment.enabled) add("warning", "payment_off", `„${field.label || "Bestellliste"}“ wird nicht kassiert – die Zahlung ist ausgeschaltet`, path);
        break;
      case "date_range":
        if (field.minDate && field.maxDate && field.minDate > field.maxDate) add("error", "invalid_range", "Frühestes Datum liegt nach dem spätesten", path);
        if (field.minDays && field.maxDays && field.minDays > field.maxDays) add("error", "invalid_range", "Mindestdauer ist größer als Höchstdauer", path);
        break;
      case "poll": {
        dupCheck(field.options.map((o) => o.id), "duplicate_choice", "Termin-ID", (i) => `${path}.options[${i}]`);
        if (field.options.some((o) => !o.date && !o.label.trim())) add("error", "empty_choice", `„${field.label || "Terminumfrage"}“ hat einen Termin ohne Datum und Beschriftung`, path);
        if (field.options.some((o) => o.start && o.end && o.end <= o.start)) add("warning", "invalid_range", `„${field.label || "Terminumfrage"}“: Ein Termin endet vor seinem Beginn`, path);
        const seen = new Set<string>();
        for (const o of field.options) {
          const k = `${o.date ?? ""}|${o.start ?? ""}|${o.end ?? ""}|${o.label.trim()}`;
          if (seen.has(k)) add("warning", "duplicate_choice", `„${field.label || "Terminumfrage"}“ enthält denselben Termin doppelt`, path);
          seen.add(k);
        }
        break;
      }
      case "matrix":
        dupCheck(field.rows.map((r) => r.id), "duplicate_choice", "Zeilen-ID", (i) => `${path}.rows[${i}]`);
        dupCheck(field.columns.map((c) => c.id), "duplicate_choice", "Spalten-ID", (i) => `${path}.columns[${i}]`);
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
      if (cond.conditions.length === 0) add("warning", "empty_group", "Leere Bedingungsgruppe ist immer erfüllt", path);
      return;
    }
    const unary = UNARY_OPERATORS.has(cond.operator);
    if (unary && cond.right) add("warning", "unused_operand", "Rechter Wert wird bei diesem Operator ignoriert", path);
    if (!unary && !cond.right) add("error", "missing_operand", "Vergleichswert fehlt", path);

    for (const [side, op] of [["left", cond.left], ["right", cond.right]] as const) {
      if (!op) continue;
      const p = `${path}.${side}`;
      if (op.kind === "field") {
        const fp = pos(op.fieldId);
        const field = idx.fieldById.get(op.fieldId);
        if (!fp || !field) {
          add("error", "unknown_field", "Bedingung verweist auf ein unbekanntes Feld", p);
          continue;
        }
        const later = fp.page > at.page || (fp.page === at.page && (sameBlockAllowed ? fp.block > at.block : fp.block >= at.block));
        if (later) add("error", "forward_reference", `Bedingung verweist auf „${field.key}“, das erst später gefragt wird`, p);
        // Vergleichswerte gegen Options-IDs prüfen.
        const other = side === "left" ? cond.right : cond.left;
        if ("choices" in field && other?.kind === "value" && other.value !== null) {
          const valid = new Set([...field.choices.map((c) => c.id), OTHER_CHOICE_ID]);
          const vals = Array.isArray(other.value) ? other.value : [String(other.value)];
          if (vals.some((v) => !valid.has(String(v)))) add("warning", "unknown_choice", `Vergleichswert ist keine Option von „${field.key}“`, path);
        }
      } else if (op.kind === "hidden" && !hiddenNames.has(op.name)) {
        add("error", "unknown_hidden", `Hidden Field „${op.name}“ ist nicht deklariert`, p);
      } else if (op.kind === "variable" && !varTypes.has(op.name)) {
        add("error", "unknown_variable", `Variable „${op.name}“ ist nicht deklariert`, p);
      }
    }
  };

  const checkEntryCondition = (cond: Condition, path: string, groupId: string, siblings: Set<string>): void => {
    if (cond.type === "group") return cond.conditions.forEach((c, i) => checkEntryCondition(c, `${path}.conditions[${i}]`, groupId, siblings));
    const unary = UNARY_OPERATORS.has(cond.operator);
    if (!unary && !cond.right) add("error", "missing_operand", "Vergleichswert fehlt", path);
    for (const [side, op] of [["left", cond.left], ["right", cond.right]] as const) {
      if (!op) continue;
      const p = `${path}.${side}`;
      if (op.kind === "field") {
        if (siblings.has(op.fieldId)) continue;
        const at = pos(groupId)!;
        const fp = pos(op.fieldId);
        if (!fp || !idx.fieldById.get(op.fieldId)) add("error", "unknown_field", "Bedingung verweist auf ein unbekanntes Feld oder auf eine spätere Unterfrage im Eintrag", p);
        else if (fp.page > at.page || (fp.page === at.page && fp.block >= at.block)) add("error", "forward_reference", "Bedingung verweist auf eine Frage, die erst später gefragt wird", p);
      } else if (op.kind === "hidden" && !hiddenNames.has(op.name)) add("error", "unknown_hidden", `Hidden Field „${op.name}“ ist nicht deklariert`, p);
      else if (op.kind === "variable" && !varTypes.has(op.name)) add("error", "unknown_variable", `Variable „${op.name}“ ist nicht deklariert`, p);
    }
  };
  for (const g of groupConditions) checkEntryCondition(g.cond, g.path, g.groupId, g.siblings);

  const checkTemplate = (text: string | undefined, path: string, at: { page: number; block: number } | null) => {
    if (!text) return;
    for (const ref of parseTemplateRefs(text)) {
      if (ref.scope === "field") {
        const f = idx.fieldByKey.get(ref.name);
        if (!f) add("error", "unknown_field", `Platzhalter verweist auf unbekanntes Feld „${ref.name}“`, path);
        else if (at) {
          const fp = pos(f.id)!;
          if (fp.page > at.page || (fp.page === at.page && fp.block >= at.block)) {
            add("warning", "forward_recall", `„${ref.name}“ ist an dieser Stelle noch nicht beantwortet`, path);
          }
        }
      } else if (ref.scope === "var" && !varTypes.has(ref.name)) add("error", "unknown_variable", `Variable „${ref.name}“ ist nicht deklariert`, path);
      else if (ref.scope === "hidden" && !hiddenNames.has(ref.name)) add("error", "unknown_hidden", `Hidden Field „${ref.name}“ ist nicht deklariert`, path);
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
    for (const name of collectCalls(ast)) if (!FUNCTIONS[name]) add("error", "unknown_function", `Unbekannte Funktion „${name}()“`, path);
    for (const ref of collectRefs(ast)) {
      if (ref.scope === "answers") {
        const f = idx.fieldByKey.get(ref.name);
        if (!f) add("error", "unknown_field", `Ausdruck verweist auf unbekanntes Feld „${ref.name}“`, path);
        else if (pos(f.id)!.page > pageIndex) add("error", "forward_reference", `„${ref.name}“ wird erst auf einer späteren Seite gefragt`, path);
      } else if (ref.scope === "vars" && !varTypes.has(ref.name)) add("error", "unknown_variable", `Variable „${ref.name}“ ist nicht deklariert`, path);
      else if (ref.scope === "hidden" && !hiddenNames.has(ref.name)) add("error", "unknown_hidden", `Hidden Field „${ref.name}“ ist nicht deklariert`, path);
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
          if (!varTypes.has(action.variable)) add("error", "unknown_variable", `Variable „${action.variable}“ ist nicht deklariert`, ap);
          checkExpression(action.expression, `${ap}.expression`, pi);
          return;
        }
        if (action.to.kind === "ending") {
          if (!idx.endingById.has(action.to.endingId)) add("error", "unknown_ending", "Sprungziel-Endseite existiert nicht", ap);
          else if (!rule.when) unconditionalExit = true;
          return;
        }
        const target = idx.pageById.get(action.to.pageId);
        if (!target) add("error", "unknown_page", "Sprungziel-Seite existiert nicht", ap);
        else if (target.index <= pi) add("error", "backward_jump", "Sprünge sind nur zu späteren Seiten erlaubt", ap);
        else {
          if (reachable.has(pi)) reachable.add(target.index);
          if (!rule.when) unconditionalExit = true;
        }
      });
    });
    if (reachable.has(pi) && !unconditionalExit && pi + 1 < def.pages.length) reachable.add(pi + 1);
  });
  def.pages.forEach((p, pi) => {
    if (!reachable.has(pi)) add("warning", "unreachable_page", `Seite „${p.title ?? p.id}“ ist nie erreichbar`, `pages[${pi}]`);
  });

  def.endings.forEach((e, ei) => {
    checkTemplate(e.title, `endings[${ei}].title`, null);
    checkTemplate(e.body, `endings[${ei}].body`, null);
    checkTemplate(e.redirectUrl, `endings[${ei}].redirectUrl`, null);
  });

  return issues;
}

export const hasLintErrors = (issues: LintIssue[]) => issues.some((i) => i.severity === "error");
