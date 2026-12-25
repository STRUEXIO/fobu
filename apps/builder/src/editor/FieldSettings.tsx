import { uiText } from "../lib/editorLanguage";
import { DateInput } from "../components/DateInput";
import { DividerSettings } from "./DividerSettings";
import { MediaInput } from "../components/AssetPicker";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { ADDRESS_COUNTRIES, type Block, type Field, type FormDefinition, isField } from "@fobu/schema";
import { COUNTRY_NAMES, validCreditorId } from "@fobu/engine";
import { convertField, convertibleTypes } from "../lib/field-type";
import { catalogFor } from "../lib/catalog";
import { allKeys, isAutoKey, locate, ops, useEditor } from "../lib/store";
import { lazyNamed } from "./lazy";
import { ConditionEditor, fieldsBefore } from "./ConditionEditor";
import { Section, Toggle, NumberInput, TextInput, Choice, Select, Panel, useBlockPatch } from "./controls";

/* Einstellungen einer Frage bzw. eines Inhaltsblocks im Seitenpanel. */

const LookupSettings = lazyNamed(() => import("./LookupSettings"), "LookupSettings");
const SlotGenerator = lazyNamed(() => import("./SlotGenerator"), "SlotGenerator", null);
const SaveToLibrary = lazyNamed(() => import("./Reuse"), "SaveToLibrary", null);

function KeyEditor({ field, def }: { field: Field; def: FormDefinition }) {
  const patch = useBlockPatch(field.id);
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? field.key;
  const valid = /^[a-z][a-z0-9_]*$/.test(value) && value.length <= 64;
  const taken = allKeys(def, field.id).has(value);
  return (
    <label className="block">
      <span className="label">{uiText("Feld-Key (Export, URL-Vorbelegung, Formeln)")}</span>
      <input
        className={`input font-mono text-xs ${!valid || taken ? "border-danger" : ""}`}
        value={value}
        onChange={(e) => setDraft(e.target.value.toLowerCase())}
        onBlur={() => {
          if (draft !== null && valid && !taken) patch((b) => void (b.key = draft));
          setDraft(null);
        }}
      />
      <span className={`mt-1 block text-xs ${!valid || taken ? "text-danger" : "text-mute"}`}>
        {!valid ? uiText("Nur a–z, 0–9 und _; beginnt mit einem Buchstaben.") : taken ? uiText("Dieser Key ist schon vergeben.") : `Recall: {{field:${field.key}}} · ${uiText("Vorbelegen")}: ?${field.key}=…`}
      </span>
    </label>
  );
}
function FieldSettings({ field }: { field: Field }) {
  const patch = useBlockPatch(field.id);
  const def = useEditor((s) => s.def)!;
  const liveChange = useEditor((s) => s.change);
  const set = (key: string, value: unknown) => patch((b) => void (value === undefined ? delete b[key] : (b[key] = value)), `${key}:${field.id}`);

  switch (field.type) {
    case "short_text":
    case "long_text":
      return (
        <>
          {def.settings.live?.enabled && (
            <Select
              label={uiText("Am Beamer zeigen als")}
              value={def.settings.live.textDisplay[field.id] ?? "cloud"}
              options={[
                ["cloud", uiText("Wortwolke")],
                ["wall", uiText("Pinnwand – Antworten erscheinen sofort")],
                ["moderated", uiText("Pinnwand mit Freigabe durch euch")],
              ]}
              onChange={(v) => liveChange((d) => void (d.settings.live!.textDisplay[field.id] = v))}
            />
          )}
          <TextInput label={uiText("Platzhalter")} value={field.placeholder} onChange={(v) => set("placeholder", v)} />
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label={uiText("Min. Zeichen")} value={field.minLength} min={0} onChange={(v) => set("minLength", v)} />
            <NumberInput label={uiText("Max. Zeichen")} value={field.maxLength} min={1} onChange={(v) => set("maxLength", v)} />
          </div>
        </>
      );
    case "email":
      return (
        <>
          <TextInput label={uiText("Platzhalter")} value={field.placeholder} onChange={(v) => set("placeholder", v)} />
          <Toggle
            label={uiText("E-Mail-Adresse per Code bestätigen")}
            hint={uiText("Vor dem Absenden bekommt die Person einen 6-stelligen Code per E-Mail. So landen nur Adressen in den Antworten, die wirklich erreichbar sind und der Person gehören.")}
            checked={field.verify}
            onChange={(v) => set("verify", v)}
          />
        </>
      );
    case "number":
      return (
        <>
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label={uiText("Minimum")} value={field.min} onChange={(v) => set("min", v)} />
            <NumberInput label={uiText("Maximum")} value={field.max} onChange={(v) => set("max", v)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label={uiText("Nachkommastellen")} value={field.decimals} min={0} max={10} onChange={(v) => set("decimals", v ?? 0)} />
            <TextInput label={uiText("Einheit")} value={field.unit} placeholder={uiText("z. B. €")} onChange={(v) => set("unit", v)} />
          </div>
        </>
      );
    case "address":
      return (
        <>
          <Toggle label={uiText("Zeile „Adresszusatz“")} hint={uiText("Für c/o, Wohnung, Gebäude")} checked={field.line2} onChange={(v) => set("line2", v)} />
          <Select
            label={uiText("Land")}
            value={field.country}
            options={[
              ["hidden", uiText("Nicht abfragen")],
              [uiText("optional"), uiText("Auswählbar")],
              ["required", uiText("Pflichtangabe")],
            ]}
            onChange={(v) => set("country", v)}
          />
          <Select label={field.country === "hidden" ? uiText("Postleitzahlen prüfen für") : uiText("Voreingestelltes Land")} value={field.defaultCountry} options={ADDRESS_COUNTRIES.map((c) => [c, COUNTRY_NAMES[c]!.de] as [typeof c, string])} onChange={(v) => set("defaultCountry", v)} />
          <p className="text-xs text-mute">{uiText("Für Deutschland, Österreich und die Schweiz wird der Ort zur PLZ vorgeschlagen. Im Export stehen Straße, PLZ und Ort in eigenen Spalten.")}</p>
        </>
      );
    case "sepa":
      return (
        <>
          <TextInput label={uiText("Zahlungsempfänger")} value={field.creditorName} placeholder={uiText("z. B. Beispielverein e.V.")} onChange={(v) => set("creditorName", v ?? "")} />
          <TextInput
            label={uiText("Gläubiger-Identifikationsnummer")}
            value={field.creditorId}
            placeholder="DE98ZZZ09999999999"
            hint={field.creditorId && !validCreditorId(field.creditorId) ? uiText("Diese Nummer ist ungültig – bitte prüfen.") : uiText("Bekommt ihr von der Bundesbank (glaeubiger-id.bundesbank.de).")}
            onChange={(v) => set("creditorId", (v ?? "").toUpperCase().replace(/\s+/g, ""))}
          />
          <Toggle label={uiText("Wiederkehrende Zahlungen")} hint={uiText("Z. B. Mitgliedsbeitrag. Aus = einmalige Lastschrift.")} checked={field.recurring} onChange={(v) => set("recurring", v)} />
          <Toggle label={uiText("BIC abfragen")} hint={uiText("Nur für Konten außerhalb des Euro-Raums nötig.")} checked={field.askBic} onChange={(v) => set("askBic", v)} />
          <TextInput label={uiText("Zusätzlicher Hinweis (optional)")} value={field.note} placeholder={uiText("z. B. Der Beitrag wird jährlich zum 15.03. eingezogen.")} onChange={(v) => set("note", v)} />
          <p className="text-xs text-mute">
            {uiText("Der Standard-Mandatstext wird angezeigt; die Mandatsreferenz vergibt Fobu beim Absenden. In der Bestätigungsmail steht das Mandat mit maskierter IBAN. Im Export (CSV/Excel) stehen Kontoinhaber, IBAN, Mandatsreferenz und Datum in eigenen Spalten.")}
          </p>
        </>
      );
    case "amount":
      return (
        <>
          <PresetInput values={field.presets} onChange={(v) => set("presets", v)} />
          <Toggle label={uiText("Eigenen Betrag erlauben")} checked={field.allowCustom} onChange={(v) => set("allowCustom", v)} />
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label={uiText("Mindestens")} value={field.min} min={0} step={0.01} placeholder="0,01" onChange={(v) => set("min", v)} />
            <NumberInput label={uiText("Höchstens")} value={field.max} min={0} step={0.01} onChange={(v) => set("max", v)} />
          </div>
          <ChargeSettings field={field} set={set} />
        </>
      );
    case "order":
      return <ChargeSettings field={field} set={set} />;
    case "date_range":
      return (
        <>
          <div className="grid grid-cols-2 gap-2">
            <DateInput label={uiText("Frühestens")} emptyText={uiText("Keine Grenze")} value={field.minDate ?? ""} clearLabel={uiText("Frühestes Datum entfernen")} onChange={(v) => set("minDate", v || undefined)} />
            <DateInput label={uiText("Spätestens")} emptyText={uiText("Keine Grenze")} value={field.maxDate ?? ""} clearLabel={uiText("Spätestes Datum entfernen")} onChange={(v) => set("maxDate", v || undefined)} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label={uiText("Mindestens (Tage)")} value={field.minDays} min={1} onChange={(v) => set("minDays", v)} />
            <NumberInput label={uiText("Höchstens (Tage)")} value={field.maxDays} min={1} onChange={(v) => set("maxDays", v)} />
          </div>
          <p className="text-xs text-mute">{uiText("Tage zählen inklusive Start- und Endtag.")}</p>
        </>
      );
    case "date":
      return (
        <div className="grid grid-cols-2 gap-2">
          <DateInput label={uiText("Frühestens")} emptyText={uiText("Keine Grenze")} value={field.minDate ?? ""} clearLabel={uiText("Frühestes Datum entfernen")} onChange={(v) => set("minDate", v || undefined)} />
          <DateInput label={uiText("Spätestens")} emptyText={uiText("Keine Grenze")} value={field.maxDate ?? ""} clearLabel={uiText("Spätestes Datum entfernen")} onChange={(v) => set("maxDate", v || undefined)} />
        </div>
      );
    case "single_choice":
    case "multiple_choice":
      return (
        <>
          <Select
            label={uiText("Darstellung")}
            value={field.layout}
            options={field.type === "single_choice" ? [["list", uiText("Liste")], ["cards", uiText("Karten")], ["images", uiText("Bilder")], ["slots", uiText("Zeitfenster (Termin buchen)")]] : [["list", uiText("Liste")], ["cards", uiText("Karten")], ["images", uiText("Bilder")]]}
            onChange={(v) => set("layout", v)}
          />
          {field.type === "single_choice" && field.layout === "slots" && <SlotGenerator field={field} />}
          <Toggle label={uiText("„Sonstiges“ mit Freitext")} checked={field.allowOther} onChange={(v) => set("allowOther", v)} />
          <Toggle label={uiText("Reihenfolge zufällig")} checked={field.randomize} onChange={(v) => set("randomize", v)} hint={uiText("Gegen Reihenfolge-Effekte in Umfragen")} />
          {field.type === "single_choice" && <Toggle label={uiText("Automatisch weiter")} checked={field.autoAdvance} onChange={(v) => set("autoAdvance", v)} hint={uiText("Im Fragemodus nach der Auswahl")} />}
          {field.type === "multiple_choice" && (
            <div className="grid grid-cols-2 gap-2">
              <NumberInput label={uiText("Mind. Auswahl")} value={field.minSelected} min={0} onChange={(v) => set("minSelected", v)} />
              <NumberInput label={uiText("Max. Auswahl")} value={field.maxSelected} min={1} onChange={(v) => set("maxSelected", v)} />
            </div>
          )}
          <ChoiceExtras field={field} />
        </>
      );
    case "dropdown":
      return (
        <>
          <Toggle label={uiText("Reihenfolge zufällig")} checked={field.randomize} onChange={(v) => set("randomize", v)} />
          <ChoiceExtras field={field} />
        </>
      );
    case "lookup":
      return <LookupSettings field={field} />;
    case "ranking":
      return <Toggle label={uiText("Startreihenfolge zufällig")} checked={field.randomize} onChange={(v) => set("randomize", v)} />;
    case "poll":
      return (
        <>
          <Toggle label={uiText("„Wenn nötig“ anbieten")} hint={uiText("Dritte Antwort neben „passt“ und „passt nicht“ – zählt bei der Auswertung halb.")} checked={field.allowMaybe} onChange={(v) => set("allowMaybe", v)} />
          <TextInput label={uiText("Ort (optional)")} value={field.location} placeholder={uiText("z. B. Vereinsheim oder Online")} hint={uiText("Steht im Kalendereintrag, wenn ihr den Termin festlegt.")} onChange={(v) => set("location", v)} />
          <p className="text-xs text-mute">
            {uiText("„Pflichtfeld“ heißt hier: für jeden Termin eine Antwort. Den Termin legt ihr später unter")} <strong>{uiText("Antworten → Auswertung")}</strong> {uiText("fest – auf Wunsch mit Mail und Kalendereintrag an alle. Damit andere die Abstimmung sehen, unter Einstellungen „Ergebnisse für Teilnehmende“ einschalten.")}
          </p>
        </>
      );
    case "matrix":
      return (
        <>
          <Toggle label={uiText("Mehrere Antworten pro Zeile")} checked={field.multiple} onChange={(v) => set("multiple", v)} />
          <Toggle label={uiText("Zeilen zufällig")} checked={field.randomizeRows} onChange={(v) => set("randomizeRows", v)} />
        </>
      );
    case "rating":
      return (
        <>
          <NumberInput label={uiText("Anzahl")} value={field.max} min={3} max={10} onChange={(v) => set("max", v ?? 5)} />
          <Select label={uiText("Symbol")} value={field.icon} options={[["star", uiText("Sterne")], ["heart", uiText("Herzen")], ["thumb", uiText("Daumen")], ["number", uiText("Zahlen")]]} onChange={(v) => set("icon", v)} />
        </>
      );
    case "nps":
      return (
        <>
          <TextInput label={uiText("Beschriftung 0")} value={field.minLabel} onChange={(v) => set("minLabel", v ?? "")} />
          <TextInput label={uiText("Beschriftung 10")} value={field.maxLabel} onChange={(v) => set("maxLabel", v ?? "")} />
        </>
      );
    case "scale":
      return (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Select label={uiText("Von")} value={String(field.min) as "0" | "1"} options={[["0", "0"], ["1", "1"]]} onChange={(v) => set("min", Number(v))} />
            <NumberInput label={uiText("Bis")} value={field.max} min={2} max={10} onChange={(v) => set("max", v ?? 5)} />
          </div>
          <TextInput label={uiText("Beschriftung links")} value={field.minLabel} onChange={(v) => set("minLabel", v)} />
          <TextInput label={uiText("Beschriftung Mitte")} value={field.midLabel} onChange={(v) => set("midLabel", v)} />
          <TextInput label={uiText("Beschriftung rechts")} value={field.maxLabel} onChange={(v) => set("maxLabel", v)} />
        </>
      );
    case "slider":
      return (
        <div className="grid grid-cols-2 gap-2">
          <NumberInput label={uiText("Minimum")} value={field.min} onChange={(v) => set("min", v ?? 0)} />
          <NumberInput label={uiText("Maximum")} value={field.max} onChange={(v) => set("max", v ?? 100)} />
          <NumberInput label={uiText("Schrittweite")} value={field.step} min={0.01} step={0.5} onChange={(v) => set("step", v ?? 1)} />
          <TextInput label={uiText("Einheit")} value={field.unit} onChange={(v) => set("unit", v)} />
        </div>
      );
    case "group":
      return (
        <>
          <TextInput label={uiText("Bezeichnung eines Eintrags")} value={field.itemLabel} placeholder={uiText("z. B. Kind, Person, Position")} onChange={(v) => set("itemLabel", v ?? uiText("Eintrag"))} hint={uiText("Erscheint als „{0} 1“, „{1} 2“ …", field.itemLabel, field.itemLabel)} />
          <TextInput label={uiText("Text des Hinzufügen-Knopfs")} value={field.addLabel} placeholder={uiText("{0} hinzufügen", field.itemLabel)} onChange={(v) => set("addLabel", v)} />
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label={uiText("Mindestens")} value={field.minItems} min={0} max={50} onChange={(v) => set("minItems", v ?? 1)} />
            <NumberInput label={uiText("Höchstens")} value={field.maxItems} min={1} max={50} onChange={(v) => set("maxItems", v ?? 10)} />
          </div>
          <p className="text-xs text-mute">{uiText("Unterfragen bearbeitest du direkt im Formular. Im Export erscheinen alle Einträge einer Antwort lesbar in einer Spalte, in Excel zusätzlich als eigenes Blatt.")}</p>
        </>
      );
    case "file_upload":
      return (
        <>
          <div className="grid grid-cols-2 gap-2">
            <NumberInput label={uiText("Max. Dateien")} value={field.maxFiles} min={1} max={20} onChange={(v) => set("maxFiles", v ?? 1)} />
            <NumberInput label={uiText("Max. Größe (MB)")} value={field.maxSizeMb} min={1} max={100} onChange={(v) => set("maxSizeMb", v ?? 10)} />
          </div>
          <TextInput
            label={uiText("Erlaubte Typen")}
            value={field.accept.join(", ")}
            placeholder=".pdf, image/*"
            hint={uiText("Leer = alle Dateien außer ausführbaren")}
            onChange={(v) => set("accept", (v ?? "").split(",").map((s) => s.trim()).filter(Boolean))}
          />
        </>
      );
    default:
      return null;
  }
}
/** Punkte (Quiz/Lead-Scoring), Kontingente und Termine (Anmeldungen) je Option. */
function ChoiceExtras({ field }: { field: Extract<Field, { choices: unknown }> }) {
  const def = useEditor((s) => s.def)!;
  const patch = useBlockPatch(field.id);
  const [open, setOpen] = useState<string | null>(null);
  const showPoints = def.scoring.enabled;
  const setChoice = (i: number, key: string, value: unknown, scope: string) =>
    patch((b) => {
      const c = (b as unknown as { choices: Array<Record<string, unknown>> }).choices[i]!;
      if (value === undefined || value === "") delete c[key];
      else c[key] = value;
    }, `${scope}:${field.id}:${i}`);
  const hasCapacity = field.choices.some((c) => c.capacity !== undefined);

  return (
    <div className="space-y-2">
      <span className="label">{showPoints ? uiText("Punkte, Plätze und Termine je Option") : uiText("Plätze und Termine je Option")}</span>
      <div className="space-y-1.5">
        {field.choices.map((c, i) => (
          <div key={c.id} className="rounded-md border border-line">
            <div className="flex items-center gap-2 p-1.5">
              <button
                type="button"
                className="min-w-0 flex-1 truncate text-left text-sm hover:text-fobu"
                aria-expanded={open === c.id}
                title={uiText("Termin & Ort festlegen")}
                onClick={() => setOpen(open === c.id ? null : c.id)}
              >
                {c.label || uiText("Option {0}", i + 1)}
                {c.startsAt && <span className="ml-1 text-xs text-mute">· {c.startsAt.replace("T", " ")}</span>}
              </button>
              {showPoints && (
                <input className="input h-8 w-16" type="number" aria-label={uiText("Punkte für {0}", c.label)} placeholder={uiText("Pkt.")} value={c.points ?? ""} onChange={(e) => setChoice(i, "points", e.target.value === "" ? undefined : Number(e.target.value), "points")} />
              )}
              <input
                className="input h-8 w-20"
                type="number"
                min={1}
                aria-label={uiText("Plätze für {0}", c.label)}
                placeholder="∞"
                value={c.capacity ?? ""}
                onChange={(e) => setChoice(i, "capacity", e.target.value === "" ? undefined : Math.max(1, Math.round(Number(e.target.value))), "cap")}
              />
            </div>
            {open === c.id && (
              <div className="grid gap-2 border-t border-line p-2">
                <div className="grid grid-cols-2 gap-2">
                  <DateInput label={uiText("Beginn")} type="datetime-local" emptyText={uiText("Ohne Zeit")} value={c.startsAt ?? ""} clearLabel={uiText("Beginn entfernen")} onChange={(v) => setChoice(i, "startsAt", v, "start")} />
                  <DateInput label={uiText("Ende")} type="datetime-local" emptyText={uiText("Ohne Zeit")} value={c.endsAt ?? ""} min={c.startsAt} clearLabel={uiText("Ende entfernen")} onChange={(v) => setChoice(i, "endsAt", v, "end")} />
                </div>
                <label className="block">
                  <span className="label">{uiText("Ort")}</span>
                  <input className="input" value={c.location ?? ""} placeholder={uiText("z. B. Beispiel-Labor, Raum 2")} onChange={(e) => setChoice(i, "location", e.target.value, "loc")} />
                </label>
                <span className="text-xs text-mute">{uiText("Mit Termin hängt die Bestätigung eine Kalenderdatei (.ics) an.")}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs text-mute">{uiText("Plätze leer = unbegrenzt. Klick auf eine Option für Termin und Ort.")}</p>
      {"waitlist" in field && hasCapacity && (
        <Toggle
          label={uiText("Warteliste bei ausgebucht")}
          hint={uiText("Statt zu sperren: Anmeldung auf die Warteliste, Nachrücken automatisch bei Storno")}
          checked={field.waitlist}
          onChange={(v) => patch((b) => void ((b as { waitlist?: boolean }).waitlist = v))}
        />
      )}
    </div>
  );
}
/** Feste Beträge als Liste „10, 25, 50“. */
function PresetInput({ values, onChange }: { values: number[]; onChange: (v: number[]) => void }) {
  const [text, setText] = useState(values.map((v) => String(v).replace(".", ",")).join(", "));
  return (
    <label className="block">
      <span className="label">{uiText("Beträge zum Antippen")}</span>
      <input
        className="input"
        value={text}
        placeholder="10, 25, 50"
        onChange={(e) => {
          setText(e.target.value);
          const list = e.target.value
            .split(/[;\s]+|,(?=\s)|,(?=\d{3,})/)
            .map((x) => Number(x.trim().replace(",", ".")))
            .filter((n) => Number.isFinite(n) && n > 0)
            .slice(0, 8);
          onChange([...new Set(list)]);
        }}
      />
      <span className="mt-1 block text-xs text-mute">{uiText("Durch Komma und Leerzeichen getrennt, z. B. „10, 25, 50“ – höchstens acht.")}</span>
    </label>
  );
}
/** Währung und „in die Zahlung übernehmen“ für Betrag und Bestellliste. */
function ChargeSettings({ field, set }: { field: Extract<Field, { type: "amount" | "order" }>; set: (k: "currency" | "charge", v: unknown) => void }) {
  const payment = useEditor((s) => s.def!.payment);
  const select = useEditor((s) => s.select);
  return (
    <>
      <Select label={uiText("Währung")} value={field.currency} options={[["EUR", uiText("Euro (€)")], ["CHF", uiText("Franken (CHF)")]]} onChange={(v) => set("currency", v)} />
      <Toggle label={uiText("In die Zahlung übernehmen")} hint={uiText("Der Betrag wird nach dem Absenden zusammen mit den übrigen Positionen bezahlt.")} checked={field.charge} onChange={(v) => set("charge", v)} />
      {field.charge && !payment.enabled && (
        <p className="rounded-md bg-warn-tint px-2.5 py-2 text-xs text-warn">
          {uiText("Die Zahlung ist noch ausgeschaltet.")}{" "}
          <button className="font-semibold underline" onClick={() => select({ kind: "payment" })}>
            {uiText("Zahlung einrichten")}
          </button>
        </p>
      )}
    </>
  );
}
export function BlockInspector({ blockId }: { blockId: string }) {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const patch = useBlockPatch(blockId);
  const loc = locate(def, blockId);
  if (!loc) return null;
  const block = def.pages[loc.pageIndex]!.blocks[loc.blockIndex]!;
  const entry = catalogFor(block.type);
  const fld = isField(block) ? block : null;

  return (
    <Panel title={entry.label} onClose={() => select(null)}>
      {fld && (
        <Section title={uiText("Allgemein")}>
          <TypeSelect field={fld} />
          <Toggle label={uiText("Pflichtfeld")} checked={fld.required} onChange={(v) => patch((b) => void (b.required = v))} />
          <FieldSettings field={fld} />
          {/* Einfach als Standard: Technisches (Datenkey für Export, Vorbelegung, Formeln) aufklappbar. */}
          <details className="rounded-md border border-line px-2.5 py-1.5" open={!isAutoKey(fld.key, fld.label)}>
            <summary className="cursor-pointer text-xs font-semibold text-mute">{uiText("Erweitert: Datenkey")}</summary>
            <div className="pt-2">
              <KeyEditor key={fld.id} field={fld} def={def} />
            </div>
          </details>
        </Section>
      )}
      {block.type === "heading" && (
        <Section title={uiText("Allgemein")}>
          <Select label={uiText("Ebene")} value={String(block.level) as "1" | "2" | "3"} options={[["1", uiText("Groß")], ["2", uiText("Mittel")], ["3", uiText("Klein")]]} onChange={(v) => patch((b) => void (b.level = Number(v)))} />
        </Section>
      )}
      {block.type === "divider" && <DividerSettings block={block} theme={def.theme} />}
      {block.type === "banner" && (
        <Section title={uiText("Allgemein")}>
          <Select label={uiText("Art")} value={block.tone} options={[["info", uiText("Info")], ["success", uiText("Erfolg")], ["warning", uiText("Warnung")], ["danger", uiText("Wichtig")]]} onChange={(v) => patch((b) => void (b.tone = v))} />
        </Section>
      )}
      {block.type === "image" && (
        <Section title={uiText("Bild")}>
          <MediaInput label={uiText("Bild")} kind="image" value={block.url} onChange={(v) => v && patch((b) => void (b.url = v))} onAsset={(a) => !block.alt && patch((b) => void (b.alt = a.name))} />
          <TextInput label={uiText("Alternativtext (für Screenreader)")} value={block.alt} hint={uiText("Beschreibe, was zu sehen ist. Leer nur bei reiner Dekoration.")} onChange={(v) => patch((b) => void (b.alt = v ?? ""))} />
          <TextInput label={uiText("Bildunterschrift (optional)")} value={block.caption} onChange={(v) => patch((b) => void (b.caption = v ?? ""))} />
        </Section>
      )}
      {block.type === "image" && (
        <Section title={uiText("Darstellung")}>
          <Choice
            label={uiText("Anordnung")}
            value={block.layout}
            options={[
              ["inline", uiText("Im Text"), uiText("Innerhalb der Textbreite")],
              ["full", uiText("Ganze Breite"), uiText("Randlos bis an die Kante")],
              ["card", uiText("Als Karte"), uiText("Mit Rahmen und Unterschrift")],
            ]}
            onChange={(v) => patch((b) => void (b.layout = v))}
          />
          {block.layout !== "full" && (
            <Select
              label={uiText("Größe")}
              value={block.size}
              options={[
                ["small", uiText("Klein (z. B. Logo, Porträt)")],
                ["medium", uiText("Mittel")],
                ["large", uiText("Volle Textbreite")],
              ]}
              onChange={(v) => patch((b) => void (b.size = v))}
            />
          )}
          <Select
            label={uiText("Beim Anklicken")}
            value={block.click}
            options={[
              ["none", uiText("Nichts")],
              ["zoom", uiText("Groß anzeigen")],
              ["link", uiText("Link öffnen")],
            ]}
            onChange={(v) => patch((b) => void (b.click = v))}
          />
          {block.click === "link" && (
            <TextInput
              label={uiText("Link-Adresse")}
              value={block.href}
              placeholder="https://…"
              hint={block.href && !/^(https?:\/\/|mailto:)/i.test(block.href) ? uiText("Bitte mit https:// beginnen.") : uiText("Öffnet in einem neuen Tab.")}
              onChange={(v) => patch((b) => void (v ? (b.href = v.trim()) : delete b.href))}
            />
          )}
        </Section>
      )}
      {block.type === "video" && (
        <Section title={uiText("Video")}>
          <MediaInput
            label={uiText("Videodatei")}
            kind="video"
            value={block.url}
            onChange={(v) => v && patch((b) => void (b.url = v))}
            onAsset={(a) =>
              patch((b) => {
                b.fileName = a.fileName;
                b.size = a.size;
                if (a.thumbUrl && !b.poster) b.poster = a.thumbUrl;
                if (!b.title) b.title = a.name;
              })
            }
          />
          <TextInput label={uiText("Titel")} value={block.title} hint={uiText("Für Screenreader und als Beschriftung der Vorschau.")} onChange={(v) => patch((b) => void (b.title = v ?? ""))} />
          {!/\.(mp4|webm|ogg|ogv|mov|m4v)(\?|#|$)/i.test(block.url) && block.url && !block.url.startsWith("https://example.org/") && (
            <p className="rounded-md bg-warn-tint px-2.5 py-2 text-xs text-warn">
              {uiText("Videos von Plattformen wie YouTube werden aus Datenschutzgründen nicht eingebettet, sondern als Link angezeigt. Für die Wiedergabe im Formular eine Videodatei (MP4/WebM) aus der Bibliothek wählen.")}
            </p>
          )}
          <MediaInput label={uiText("Vorschaubild (optional)")} kind="image" value={block.poster} onChange={(v) => patch((b) => void (v ? (b.poster = v) : delete b.poster))} />
        </Section>
      )}
      {block.type === "video" && (
        <Section title={uiText("Wiedergabe")}>
          <Choice
            label={uiText("Darstellung")}
            value={block.display}
            options={[
              ["inline", uiText("Im Formular"), uiText("Direkt an dieser Stelle abspielen")],
              ["modal", uiText("Groß im Fenster"), uiText("Vorschaubild, das ein großes Fenster öffnet")],
            ]}
            onChange={(v) => patch((b) => void (b.display = v))}
          />
          {block.display === "inline" && (
            <Toggle
              label={uiText("Automatisch starten")}
              hint={uiText("Startet stumm, sobald das Formular geöffnet wird (Browser erlauben Ton erst nach einem Klick). Bei „Bewegung reduzieren“ startet es nicht.")}
              checked={block.autoplay}
              onChange={(v) => patch((b) => void (b.autoplay = v))}
            />
          )}
          <Toggle label={uiText("Stumm starten")} hint={uiText("Ton lässt sich über die Steuerung einschalten.")} checked={block.muted || (block.display === "inline" && block.autoplay)} onChange={(v) => patch((b) => void (b.muted = v))} />
          <Toggle label={uiText("In Schleife abspielen")} checked={block.loop} onChange={(v) => patch((b) => void (b.loop = v))} />
          {block.display === "inline" && (
            <Toggle
              label={uiText("Steuerung anzeigen")}
              hint={!block.controls && block.autoplay ? uiText("Ohne Steuerung lässt sich ein automatisch startendes Video nicht anhalten – das ist nicht barrierefrei.") : uiText("Abspielen, Pause, Lautstärke, Vollbild.")}
              checked={block.controls}
              onChange={(v) => patch((b) => void (b.controls = v))}
            />
          )}
        </Section>
      )}

      {block.type === "document" && (
        <Section title={uiText("Dokument")}>
          <MediaInput
            label={uiText("Datei")}
            kind="any"
            value={block.url}
            onChange={(v) => v && patch((b) => void (b.url = v))}
            onAsset={(a) =>
              patch((b) => {
                b.fileName = a.fileName;
                b.size = a.size;
                if (!b.title || b.title === "Teilnahmebedingungen") b.title = a.name;
              })
            }
          />
          <TextInput label={uiText("Titel")} value={block.title} onChange={(v) => patch((b) => void (b.title = v ?? ""))} />
          <Select
            label={uiText("Darstellung")}
            value={block.display}
            options={[
              ["embed", uiText("Im Formular anzeigen (PDF) + „Groß anzeigen“")],
              ["modal", uiText("Als Karte, öffnet groß im Fenster (PDF)")],
              ["link", uiText("Nur als Link")],
            ]}
            onChange={(v) => patch((b) => void (b.display = v))}
          />
          <p className="text-xs text-mute">{uiText("Auf dem Handy erscheint immer nur der Link – dort zeigen viele Browser eingebettete PDFs unvollständig an.")}</p>
          <button
            className="btn-outline h-8"
            onClick={() =>
              change((d) => {
                const idx = d.pages[loc.pageIndex]!.blocks.findIndex((b) => b.id === blockId);
                // Über ops.insertBlock: bekommt einen eindeutigen Feldnamen (kein Konflikt mit „Datenschutz“).
                ops.insertBlock(
                  d,
                  {
                    ...(catalogFor("consent").create() as Block),
                    label: uiText("Bestätigung"),
                    consentText: uiText("Ich habe „{0}“ gelesen und bin einverstanden.", block.title),
                    required: true,
                  } as Block,
                  loc.pageIndex,
                  idx + 1,
                );
              })
            }
          >
            {uiText("Bestätigungs-Haken darunter einfügen")}
          </button>
        </Section>
      )}

      <Section title={uiText("Sichtbarkeit")}>
        <ConditionEditor
          value={block.visibleIf}
          sources={{ def, fields: fieldsBefore(def, loc.pageIndex, loc.blockIndex) }}
          emptyLabel={uiText("Immer sichtbar.")}
          onChange={(c) => patch((b) => void (c ? (b.visibleIf = c) : delete b.visibleIf), `vis:${blockId}`)}
        />
      </Section>

      {isField(block) && def.settings.selfEditDays !== undefined && (
        <Section title={uiText("Selbstbearbeitung")}>
          {["consent", "signature", "sepa", "poll"].includes(block.type) ? (
            <p className="text-xs text-mute">{uiText("Diese Angabe ist über den Link aus der Bestätigung nur sichtbar, nicht änderbar.")}</p>
          ) : (
            <Select
              label={uiText("Über den Link aus der Bestätigung")}
              value={block.selfEdit ?? "edit"}
              options={[
                ["edit", uiText("Änderbar")],
                ["readonly", uiText("Nur anzeigen")],
                ["hidden", uiText("Ausblenden")],
              ]}
              onChange={(v) => patch((b) => void (v === "edit" ? delete (b as { selfEdit?: string }).selfEdit : ((b as { selfEdit?: string }).selfEdit = v)))}
            />
          )}
        </Section>
      )}

      {def.pages.length > 1 && (
        <Section title={uiText("Seite")}>
          <Select
            label={uiText("Auf Seite verschieben")}
            value={String(loc.pageIndex)}
            options={def.pages.map((p, i) => [String(i), uiText("Seite {0}{1}", i + 1, p.title ? ` – ${p.title}` : "")])}
            onChange={(v) => change((d) => ops.moveBlock(d, blockId, Number(v), d.pages[Number(v)]!.blocks.length))}
          />
        </Section>
      )}

      <div className="space-y-2 p-4">
        <SaveToLibrary key={block.id} kind="blocks" blocks={[block]} defaultName={"label" in block && block.label ? block.label.replace(/\{\{[^}]*\}\}/g, "…").slice(0, 80) : entry.label} />
        <button
          className="btn-outline w-full text-danger hover:border-danger"
          onClick={() => {
            change((d) => ops.removeBlock(d, blockId));
            select(null);
          }}
        >
          <Trash2 size={15} /> {uiText("Element löschen")}
        </button>
      </div>
    </Panel>
  );
}


/** Fragetyp ändern – nur zwischen verwandten Typen; Kennung, Text, Pflicht und Logik bleiben. */
function TypeSelect({ field }: { field: Field }) {
  const change = useEditor((s) => s.change);
  const types = convertibleTypes(field);
  if (types.length < 2) return null;
  return (
    <label className="block">
      <span className="label">{uiText("Fragetyp")}</span>
      <select
        className="input"
        value={field.type}
        onChange={(e) => {
          const to = e.target.value as Field["type"];
          change((d) => {
            const loc = locate(d, field.id);
            if (!loc) return;
            d.pages[loc.pageIndex]!.blocks[loc.blockIndex] = convertField(field, to);
          });
        }}
      >
        {types.map((t) => (
          <option key={t} value={t}>
            {catalogFor(t).label}
          </option>
        ))}
      </select>
    </label>
  );
}
