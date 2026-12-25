import { uiText } from "../lib/editorLanguage";
import { DateInput } from "../components/DateInput";
import { Plus, Trash2 } from "lucide-react";
import { type Field, type FormDefinition, isField } from "@fobu/schema";
import { canShowPublicly } from "@fobu/engine";
import { useEditor } from "../lib/store";
import { Section, Toggle, NumberInput, TextInput, Select, Panel } from "./controls";

/* Formular-Einstellungen: Verhalten, Grenzen, Selbstbearbeitung, Live und öffentliche Ergebnisse. */

export function SettingsInspector() {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const s = def.settings;
  const setS = <K extends keyof FormDefinition["settings"]>(k: K, v: FormDefinition["settings"][K] | undefined) =>
    change((d) => void (v === undefined ? delete d.settings[k] : ((d.settings as Record<string, unknown>)[k] = v)), `set:${k}`);
  const toLocalInput = (iso?: string) => (iso ? new Date(iso).toLocaleString("sv-SE", { timeZone: "Europe/Berlin" }).replace(" ", "T").slice(0, 16) : "");
  const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : undefined);
  const advancedInUse =
    s.publicResults.mode !== "off" ||
    !!s.live?.enabled ||
    def.hiddenFields.length > 0 ||
    def.variables.length > 0 ||
    def.scoring.enabled ||
    def.pages.some((p) => p.blocks.some((b) => b.type === "poll"));

  return (
    <Panel title={uiText("Einstellungen")} onClose={() => select(null)}>
      <Section title={uiText("Ablauf")}>
        <Toggle label={uiText("Fortschritt anzeigen")} checked={s.showProgress} onChange={(v) => setS("showProgress", v)} />
        <Toggle label={uiText("Zurück erlauben")} checked={s.allowBack} onChange={(v) => setS("allowBack", v)} />
        <Toggle label={uiText("Angaben vor dem Absenden prüfen")} hint={uiText("Zeigt am Ende alle Antworten mit „Ändern“ je Abschnitt – gut für Anträge und Bewerbungen")} checked={s.reviewBeforeSubmit} onChange={(v) => setS("reviewBeforeSubmit", v)} />
        <Toggle label={uiText("Geschätzte Dauer anzeigen")} hint={uiText("Ab sechs Fragen, z. B. „Dauer: ca. 3 Minuten“")} checked={s.showDuration} onChange={(v) => setS("showDuration", v)} />
        <Toggle label={uiText("Entwurf im Browser merken")} hint={uiText("Ausfüllende können auf demselben Gerät später weitermachen")} checked={s.savePartial} onChange={(v) => setS("savePartial", v)} />
        <Toggle
          label={uiText("Abbrüche auswerten")}
          hint={uiText("Speichert Zwischenstände auf dem Server – gelöscht beim Absenden, nach der Löschfrist, spätestens nach 30 Tagen")}
          checked={s.collectPartials ?? s.savePartial}
          onChange={(v) => setS("collectPartials", v)}
        />
        <Toggle
          label={uiText("„Später weitermachen“ anbieten")}
          hint={uiText("Persönlicher Link, um auf einem anderen Gerät fortzusetzen (optional per E-Mail). Der Zwischenstand liegt bis zu 30 Tage auf dem Server.")}
          checked={s.resumeLinks}
          onChange={(v) => setS("resumeLinks", v)}
        />
      </Section>
      <Section title={uiText("Zeitraum & Limit")}>
        <DateInput label={uiText("Öffnet am")} type="datetime-local" emptyText={uiText("Sofort")} value={toLocalInput(s.opensAt)} clearLabel={uiText("Öffnungszeitpunkt entfernen")} onChange={(v) => setS("opensAt", fromLocalInput(v))} />
        <div>
          <DateInput label={uiText("Schließt am (Anmeldeschluss)")} type="datetime-local" emptyText={uiText("Kein Anmeldeschluss")} value={toLocalInput(s.closesAt)} clearLabel={uiText("Anmeldeschluss entfernen")} onChange={(v) => setS("closesAt", fromLocalInput(v))} />
          <span className="mt-1 block text-xs text-mute">{uiText("Ohne Datum bleibt das Formular offen, bis du es schließt.")}</span>
        </div>
        <NumberInput label={uiText("Höchstzahl Antworten")} value={s.maxSubmissions} min={1} placeholder={uiText("unbegrenzt")} onChange={(v) => setS("maxSubmissions", v)} />
        <TextInput label={uiText("Text, wenn geschlossen")} value={s.closedMessage} onChange={(v) => setS("closedMessage", v)} />
      </Section>
      <Section title={uiText("Darstellung")}>
        <Toggle label={uiText("Hinweis „Erstellt mit Fobu“ zeigen")} hint={uiText("Unter dem Formular und auf der Endseite")} checked={s.showBranding !== false} onChange={(v) => setS("showBranding", v)} />
      </Section>
      <Section title={uiText("Doppelte Antworten verhindern")}>
        <label className="block">
          <span className="label">{uiText("Nur eine Antwort pro …")}</span>
          <select className="input" value={s.uniqueFieldId ?? ""} onChange={(e) => setS("uniqueFieldId", e.target.value || undefined)}>
            <option value="">{uiText("keine Prüfung")}</option>
            {def.pages
              .flatMap((p) => p.blocks.filter(isField))
              .filter((f) => ["email", "short_text", "phone", "number"].includes(f.type))
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label.replace(/\{\{[^}]*\}\}/g, "…") || f.key}
                </option>
              ))}
          </select>
          <span className="mt-1 block text-xs text-mute">
            {s.updateExisting ? uiText("Wer mit derselben bestätigten E-Mail erneut absendet, aktualisiert seine vorhandene Antwort.") : uiText("Zweite Antwort mit derselben Angabe (z. B. E-Mail) wird freundlich abgelehnt. Stornierte zählen nicht.")}
          </span>
        </label>
        {s.uniqueFieldId && (() => {
          const uf = def.pages.flatMap((p) => p.blocks).find((b) => b.id === s.uniqueFieldId);
          const ready = !!uf && uf.type === "email" && !!uf.verify;
          return (
            <div>
              <Toggle label={uiText("Vorhandene Antwort aktualisieren statt ablehnen")} checked={!!s.updateExisting} onChange={(v) => setS("updateExisting", v || undefined)} />
              <p className="mt-1 text-xs text-mute">
                {ready
                  ? uiText("Z. B. für „Mitgliederdaten aktualisieren“: Nach der Bestätigung per Code lädt das Formular die bisherigen Angaben; Absenden ändert die vorhandene Antwort (mit Verlauf und Bestätigungsmail).")
                  : uiText("Braucht ein E-Mail-Feld mit „Adresse per Code bestätigen“ – sonst könnte jede*r fremde Angaben ändern.")}
              </p>
            </div>
          );
        })()}
        <Select
          label={uiText("Mehrfach ausfüllen")}
          value={s.limitOnePer === "login" ? "none" : s.limitOnePer}
          options={[
            ["none", uiText("erlaubt")],
            ["browser", uiText("einmal pro Gerät (weicher Schutz)")],
            ["token", uiText("nur über persönlichen Einladungslink, je Link einmal")],
          ]}
          onChange={(v) => setS("limitOnePer", v)}
        />
        <p className="-mt-2 text-xs text-mute">
          {s.limitOnePer === "token"
            ? uiText("Ohne gültigen Einladungslink ist das Formular nicht erreichbar. Einladungen verschickst du unter Antworten → Einladungen.")
            : s.limitOnePer === "browser"
              ? uiText("Nach dem Absenden zeigt dasselbe Gerät einen Hinweis statt des Formulars – leicht zu umgehen, gut gegen versehentliches Doppelt-Ausfüllen.")
              : uiText("Jede Person kann beliebig oft antworten.")}
        </p>
      </Section>
      <Section title={uiText("Nach dem Absenden")}>
        <NumberInput
          label={uiText("Angaben selbst ändern (Tage)")}
          value={s.selfEditDays}
          min={1}
          max={365}
          placeholder={uiText("aus")}
          hint={uiText("Link in der Bestätigungsmail; geändert wird mit derselben Prüfung wie beim Ausfüllen, jede Änderung steht im Verlauf. Je Frage einstellbar: änderbar, nur anzeigen oder ausblenden. Braucht eine aktive Bestätigungsmail.")}
          onChange={(v) => setS("selfEditDays", v)}
        />
      </Section>
      <Section title={uiText("Datenschutz")}>
        <Toggle label={uiText("Anonym")} hint={uiText("Speichert keine Browserdaten (Gerät, Sprache). Namen oder E-Mail-Adressen in Antworten und persönliche Einladungen bleiben zuordenbar.")} checked={s.anonymous} onChange={(v) => setS("anonymous", v)} />
        <NumberInput label={uiText("Antworten löschen nach (Tagen)")} value={s.retentionDays} min={1} placeholder={uiText("nie automatisch")} onChange={(v) => setS("retentionDays", v)} />
      </Section>
      {/* Selten gebraucht: zugeklappt, außer es ist schon etwas davon in Gebrauch. */}
      <details className="group border-b border-line last:border-0" open={advancedInUse}>
        <summary className="cursor-pointer px-4 py-3 text-xs font-bold text-ink-soft">
          {uiText("Erweitert")} <span className="font-normal text-mute">{uiText("– Ergebnisse für Teilnehmende, Live-Abstimmung, URL-Parameter, Variablen")}</span>
        </summary>
        <PublicResultsSection />
        <LiveSection />
        <Section title={uiText("URL-Parameter (Hidden Fields)")}>
          <p className="text-xs text-mute">{uiText("Werden unsichtbar mitgespeichert, z. B. …/f/abc?quelle=newsletter")}</p>
          {def.hiddenFields.map((h, i) => (
            <div key={i} className="flex gap-2">
              <input
                className="input font-mono text-xs"
                aria-label={uiText("Name")}
                value={h.name}
                onChange={(e) => change((d) => void (d.hiddenFields[i]!.name = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_")), `hidden:${i}`)}
              />
              <input className="input" aria-label={uiText("Standardwert")} placeholder={uiText("Standard")} value={h.defaultValue ?? ""} onChange={(e) => change((d) => void (d.hiddenFields[i]!.defaultValue = e.target.value || undefined), `hiddendef:${i}`)} />
              <button className="icon-btn shrink-0" aria-label={uiText("{0} entfernen", h.name)} onClick={() => change((d) => void d.hiddenFields.splice(i, 1))}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <button className="btn-ghost h-8 px-2 text-fobu" onClick={() => change((d) => void d.hiddenFields.push({ name: `param${d.hiddenFields.length + 1}` }))}>
            <Plus size={14} /> {uiText("Parameter")}
          </button>
        </Section>
        <Section title={uiText("Variablen & Punkte")}>
          <Toggle label={uiText("Punkte zählen (Quiz)")} hint={uiText("Punkte je Option bei den Auswahlfragen")} checked={def.scoring.enabled} onChange={(v) => change((d) => void (d.scoring.enabled = v))} />
          {def.variables.map((v, i) => (
            <div key={i} className="flex gap-2">
              <input
                className="input font-mono text-xs"
                aria-label={uiText("Variablenname")}
                value={v.name}
                onChange={(e) => change((d) => void (d.variables[i]!.name = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_")), `var:${i}`)}
              />
              <select className="input w-24" aria-label={uiText("Typ")} value={v.type} onChange={(e) => change((d) => void ((d.variables[i]!.type = e.target.value as "number" | "text"), (d.variables[i]!.initial = e.target.value === "number" ? 0 : "")))}>
                <option value="number">{uiText("Zahl")}</option>
                <option value="text">{uiText("Text")}</option>
              </select>
              <button className="icon-btn shrink-0" aria-label={uiText("{0} entfernen", v.name)} onClick={() => change((d) => void d.variables.splice(i, 1))}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <button className="btn-ghost h-8 px-2 text-fobu" onClick={() => change((d) => void d.variables.push({ name: `wert${d.variables.length + 1}`, type: "number", initial: 0 }))}>
            <Plus size={14} /> {uiText("Variable")}
          </button>
        </Section>
      </details>
    </Panel>
  );
}
/** Ergebnisse für Teilnehmende (wie bei Rallly): anonym oder mit Namen, nach oder schon vor dem Abstimmen. */
/** Live-Abstimmung am Beamer (Mentimeter/Kahoot-artig). */
function LiveSection() {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const live = def.settings.live;
  const set = (patch: Partial<NonNullable<FormDefinition["settings"]["live"]>>) =>
    change((d) => void (d.settings.live = { enabled: false, pacing: "presenter", textDisplay: {}, timeLimit: 20, leaderboard: true, resultsView: "show", pollTimer: 0, topCount: 0, podium: false, ...d.settings.live, ...patch }), "set:live");
  const formId = typeof location !== "undefined" ? /\/forms\/([a-z0-9]+)/.exec(location.pathname)?.[1] : undefined;
  const quiz = def.scoring.enabled;
  return (
    <Section title={uiText("Live-Abstimmung (Beamer)")}>
      <Toggle
        label={uiText("Als Live-Abstimmung nutzen")}
        hint={uiText("Teilnehmende antworten am Handy, die Ergebnisse erscheinen live am Beamer – für Veranstaltungen, Unterricht, Workshops. Antworten landen getrennt von normalen Einreichungen.")}
        checked={!!live?.enabled}
        onChange={(v) => set({ enabled: v })}
      />
      {live?.enabled && (
        <>
          <Select
            label={uiText("Tempo")}
            value={live.pacing}
            options={[
              ["presenter", uiText("Moderiert – ihr schaltet Frage für Frage weiter")],
              ["self", uiText("Eigenes Tempo – alle Fragen sofort offen")],
            ]}
            onChange={(v) => set({ pacing: v })}
          />
          {quiz ? (
            <>
              {live.pacing === "presenter" && <NumberInput label={uiText("Sekunden je Quizfrage")} value={live.timeLimit} min={5} max={300} onChange={(v) => set({ timeLimit: v ?? 20 })} hint={uiText("Richtig: 500 Punkte plus bis zu 500 für Schnelligkeit.")} />}
              <Toggle label={uiText("Rangliste nach jeder Frage")} checked={live.leaderboard} onChange={(v) => set({ leaderboard: v })} />
              <p className="text-xs text-mute">{uiText("Quiz ist an („Punkte zählen“ unter Variablen & Punkte): Teilnehmende geben einen Spitznamen ein, richtige Optionen erkennt Fobu an den Punkten.")}</p>
            </>
          ) : (
            <>
              <Select
                label={uiText("Ergebnisse am Beamer zu Beginn")}
                value={live.resultsView ?? "show"}
                options={[
                  ["show", uiText("Zeigen – live mitverfolgen")],
                  ["blur", uiText("Verpixelt – nur sichtbar, wie viele abgestimmt haben")],
                  ["hide", uiText("Ausgeblendet")],
                ]}
                onChange={(v) => set({ resultsView: v })}
              />
              <p className="text-xs text-mute">{uiText("Umschalten und am Ende freigeben jederzeit am Beamer oder in der Steuerung.")}</p>
              {live.pacing === "presenter" && (
                <NumberInput
                  label={uiText("Zeitlimit je Frage (Sekunden)")}
                  value={live.pollTimer || undefined}
                  min={5}
                  max={3600}
                  placeholder={uiText("ohne – von Hand aufdecken")}
                  onChange={(v) => set({ pollTimer: v ? Math.min(3600, Math.max(1, Math.round(v))) : 0 })}
                  hint={uiText("Countdown am Beamer und am Handy; danach schließt die Abstimmung und das Ergebnis wird automatisch aufgedeckt. Aufdecken von Hand (R) geht immer.")}
                />
              )}
              <Toggle
                label={uiText("Siegertreppchen beim Aufdecken")}
                hint={uiText("Auswahlfragen: Platz 3, 2 und 1 erscheinen nacheinander; gleich viele Stimmen teilen sich den Platz. Mit A am Beamer alle Ergebnisse.")}
                checked={!!live.podium}
                onChange={(v) => set({ podium: v })}
              />
            </>
          )}
          <NumberInput
            label={uiText("Am Beamer höchstens zeigen")}
            value={live.topCount || undefined}
            min={1}
            max={50}
            placeholder={uiText("alle Optionen")}
            onChange={(v) => set({ topCount: v ? Math.min(50, Math.max(1, Math.round(v))) : 0 })}
            hint={uiText("Auswahlfragen: nur die Optionen mit den meisten Stimmen, sortiert – z. B. 5 bei vielen Themen.")}
          />
          {!quiz && <p className="text-xs text-mute">{uiText("Für ein Quiz mit Rangliste unten „Punkte zählen (Quiz)“ einschalten und richtigen Optionen Punkte geben.")}</p>}
          <p className="text-xs text-mute">{uiText("Gestellt werden Auswahl-, Bewertungs-, Zahl- und Textfragen ohne Bedingung. Freitext: Darstellung am Beamer in den Einstellungen der Frage.")}</p>
          {formId && (
            <a className="btn-outline h-9 justify-center text-sm" href={`/app/forms/${formId}/live`} target="_blank" rel="noopener">
              {uiText("Beamer & Steuerung öffnen")}
            </a>
          )}
        </>
      )}
    </Section>
  );
}
function PublicResultsSection() {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const pr = def.settings.publicResults;
  const set = (fn: (p: FormDefinition["settings"]["publicResults"]) => void, scope?: string) => change((d) => void fn(d.settings.publicResults), scope ?? "set:publicResults");
  const fields = def.pages.flatMap((p) => p.blocks.filter(isField));
  const mode = pr.mode === "off" ? "summary" : pr.mode;
  const eligible = fields.filter((f) => f.id !== pr.nameFieldId && canShowPublicly(f, mode));
  const nameCandidates = fields.filter((f) => f.type === "short_text" || f.type === "lookup");
  const chosen = new Set(pr.fieldIds);
  const toggleField = (id: string, on: boolean) =>
    set((p) => {
      // Leer = „alle geeigneten“: beim ersten Abwählen die aktuelle Auswahl ausschreiben.
      const base = p.fieldIds.length ? p.fieldIds : eligible.filter((f) => canShowPublicly(f, "summary")).map((f) => f.id);
      p.fieldIds = on ? [...new Set([...base, id])] : base.filter((x) => x !== id);
    });
  const isOn = (id: string, f: Field) => (pr.fieldIds.length ? chosen.has(id) : canShowPublicly(f, "summary"));
  return (
    <Section title={uiText("Ergebnisse für Teilnehmende")}>
      <Select
        label={uiText("Nach dem Absenden zeigen")}
        value={pr.mode}
        options={[
          ["off", uiText("Nichts (nur das Team sieht Antworten)")],
          ["summary", uiText("Zusammenfassung – anonym")],
          ["detailed", uiText("Antworten je Person – mit Namen")],
        ]}
        onChange={(v) =>
          set((p) => {
            p.mode = v;
            // Name vorschlagen: erstes Feld mit Schlüssel wie „name“/„vorname“
            if (v === "detailed" && !p.nameFieldId) {
              const guess = nameCandidates.find((f) => /^(name|vorname|vor_und_nachname|dein_name|first_?name)$/.test(f.key)) ?? nameCandidates[0];
              if (guess) p.nameFieldId = guess.id;
            }
          })
        }
      />
      {pr.mode !== "off" && (
        <>
          {pr.mode === "detailed" && (
            <>
              <label className="block">
                <span className="label">{uiText("Name aus")}</span>
                <select className="input" value={pr.nameFieldId ?? ""} onChange={(e) => set((p) => void (e.target.value ? (p.nameFieldId = e.target.value) : delete p.nameFieldId))}>
                  <option value="">{uiText("– keine Namen („Person 1, 2 …“)")}</option>
                  {nameCandidates.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label || f.key}
                    </option>
                  ))}
                </select>
              </label>
              <p className="rounded-md bg-warn-tint px-2.5 py-2 text-xs text-warn">
                {uiText("Alle, die abgestimmt haben, sehen Namen und Antworten der anderen. Vor dem Absenden steht ein Hinweis darauf. E-Mail, Telefon, Dateien und Unterschriften werden nie gezeigt.")}
              </p>
            </>
          )}
          {pr.mode === "summary" && (
            <NumberInput
              label={uiText("Erst ab so vielen Antworten")}
              value={pr.minResponses}
              min={1}
              max={100}
              hint={uiText("Bei wenigen Antworten ließe sich sonst zurückrechnen, wer was gewählt hat. Freitexte („Sonstiges“) werden nie gezeigt.")}
              onChange={(v) => set((p) => void (p.minResponses = v ?? 3))}
            />
          )}
          <Toggle
            label={uiText("Schon vor dem Abstimmen zeigen")}
            hint={uiText("„Bisherige Antworten ansehen“ am Anfang des Formulars – wie bei Terminumfragen üblich. Sonst erst nach dem eigenen Absenden.")}
            checked={pr.beforeSubmit}
            onChange={(v) => set((p) => void (p.beforeSubmit = v))}
          />
          <fieldset>
            <legend className="label">{uiText("Gezeigte Fragen")}</legend>
            {eligible.length === 0 ? (
              <p className="text-xs text-mute">{uiText("Keine geeigneten Fragen – z. B. Auswahl, Bewertung oder Terminumfrage hinzufügen.")}</p>
            ) : (
              <div className="space-y-1">
                {eligible.map((f) => (
                  <label key={f.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={isOn(f.id, f)} onChange={(e) => toggleField(f.id, e.target.checked)} />
                    <span className="truncate">{f.label || f.key}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <p className="text-xs text-mute">{uiText("Der Link „Bisherige Ergebnisse ansehen“ steht auch in der Bestätigungsmail und auf der Seite zum Ändern der Angaben.")}</p>
        </>
      )}
    </Section>
  );
}
