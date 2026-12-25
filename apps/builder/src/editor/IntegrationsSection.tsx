import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Plug, Plus, RotateCw, Trash2 } from "lucide-react";
import { api, ApiError, type DeliveryEntry, type Integration, type IntegrationConfig, type IntegrationTarget, type IntegrationType, type MappingRow } from "../lib/api";
import { Section, Toggle } from "./controls";

const fmt = { format: (value: Date | number) => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "short", timeStyle: "short" }).format(value) };
const TARGET_HINT: Record<IntegrationType, string> = {
  get google_sheets() { return uiText("Spaltenüberschrift"); },
  get excel() { return uiText("Spalte der Excel-Tabelle"); },
  hubspot: "HubSpot-Eigenschaft (z. B. email, firstname)",
  get brevo() { return uiText("Brevo-Attribut (email, FIRSTNAME …)"); },
};

/**
 * Verbindungen (Google Sheets, Excel 365, HubSpot, Brevo): Ziel, Feldzuordnung, Zugang,
 * Verbindung prüfen, letzte oder alle Antworten übertragen. Jede Verbindung wird für sich gespeichert.
 */
export function IntegrationsSection({ formId }: { formId: string }) {
  const [targets, setTargets] = useState<IntegrationTarget[]>([]);
  const [data, setData] = useState<Awaited<ReturnType<typeof api.integrations>> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api.integrations(formId).then(
      (d) => (setData(d), setError(null)),
      (e) => setError(e instanceof ApiError ? e.message : uiText("Verbindungen konnten nicht geladen werden.")),
    );
  useEffect(() => {
    void api.integrationTargets().then(setTargets, () => {});
    void load();
  }, [formId]);

  const add = async (t: IntegrationTarget) => {
    if (!t.ok) return;
    try {
      if (t.needsSecret) {
        // Mit Schlüssel erst als Entwurf im Formular – angelegt wird beim Speichern.
        setData((d) => (d ? { ...d, items: [...d.items, { id: "", type: t.type, name: t.label, enabled: true, config: { mapping: d.defaults[t.type] }, hasSecret: false, secretHint: null }] } : d));
        return;
      }
      await api.createIntegration(formId, { type: t.type, config: { mapping: data?.defaults[t.type] ?? [] } });
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Anlegen fehlgeschlagen."));
    }
  };

  return (
    <Section title={uiText("Verbindungen")}>
      <p className="text-xs text-mute">{uiText("Neue Antworten automatisch in eine Tabelle oder ein CRM übertragen – mit Wiederholung bei Fehlern und Zustellprotokoll. Testantworten aus der Vorschau werden nicht übertragen.")}</p>
      {error && <p className="text-sm text-danger">{error}</p>}
      {data?.items.map((i, n) => (
        <IntegrationCard
          key={i.id || `neu-${n}`}
          formId={formId}
          integration={i}
          sources={data.sources}
          serviceAccount={data.serviceAccount}
          googleOAuth={data.googleOAuth}
          onChanged={() => void load()}
          onDiscard={() => setData((d) => (d ? { ...d, items: d.items.filter((x) => x !== i) } : d))}
        />
      ))}
      <div className="flex flex-wrap gap-2">
        {targets.map((t) => (
          <button key={t.type} className="btn-ghost h-8 px-2 text-fobu disabled:text-mute" disabled={!t.ok} title={t.hint} onClick={() => void add(t)}>
            <Plus size={14} aria-hidden="true" /> {t.label}
          </button>
        ))}
      </div>
      {targets.some((t) => !t.ok) && (
        <p className="text-xs text-mute">
          {targets
            .filter((t) => !t.ok)
            .map((t) => `${t.label}: ${t.hint}`)
            .join(" ")}
        </p>
      )}
    </Section>
  );
}

function IntegrationCard({
  formId,
  integration,
  sources,
  serviceAccount,
  googleOAuth,
  onChanged,
  onDiscard,
}: {
  formId: string;
  integration: Integration;
  sources: Array<{ source: string; label: string }>;
  serviceAccount: string | null;
  googleOAuth: boolean;
  onChanged: () => void;
  onDiscard: () => void;
}) {
  const [cfg, setCfg] = useState<IntegrationConfig>(integration.config);
  const [name, setName] = useState(integration.name);
  const [enabled, setEnabled] = useState(integration.enabled);
  const [secret, setSecret] = useState("");
  const [fileLink, setFileLink] = useState("");
  const [tables, setTables] = useState<string[]>([]);
  const [sheets, setSheets] = useState<string[]>([]);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const isNew = !integration.id;
  const t = integration.type;
  const needsSecret = t === "hubspot" || t === "brevo";
  const set = (patch: Partial<IntegrationConfig>) => setCfg((c) => ({ ...c, ...patch }));
  const setRow = (i: number, patch: Partial<MappingRow>) => set({ mapping: cfg.mapping.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const move = (i: number, d: -1 | 1) => {
    const next = [...cfg.mapping];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x!);
    set({ mapping: next });
  };
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setStatus(null);
    try {
      setStatus({ ok: true, text: await fn() });
    } catch (e) {
      setStatus({ ok: false, text: e instanceof ApiError ? e.message : uiText("Fehlgeschlagen.") });
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      if (isNew) await api.createIntegration(formId, { type: t, name, config: cfg, ...(secret ? { secret } : {}) });
      else await api.updateIntegration(formId, integration.id, { name, enabled, config: cfg, ...(secret ? { secret } : {}) });
      setSecret("");
      onChanged();
      return uiText("Gespeichert – gilt für neue Antworten.");
    });

  /** Angemeldetes Konto (Microsoft/Google): neu anmelden oder abmelden; sonst „Mit … anmelden“. */
  const account = (provider: "Microsoft" | "Google", start: () => Promise<{ url: string }>) => {
    const go = () => void run(async () => ((window.location.href = (await start()).url), uiText("Weiter zu {0} …", provider)));
    if (isNew) return <p className="text-xs text-mute">{uiText("Erst anlegen, dann mit dem")} {provider}{uiText("-Konto anmelden, das die Datei bearbeiten darf.")}</p>;
    if (!integration.hasSecret)
      return (
        <button type="button" className="btn-outline h-8" disabled={busy} onClick={go}>
          {uiText("Mit")} {provider} {uiText("anmelden")}
        </button>
      );
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span>
          {uiText("Angemeldet als")} <b>{integration.secretHint}</b>
        </span>
        <button type="button" className="btn-ghost h-7 px-2 text-xs" disabled={busy} onClick={go}>
          {uiText("Neu anmelden")}
        </button>
        <button
          type="button"
          className="btn-ghost h-7 px-2 text-xs hover:text-danger"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api.updateIntegration(formId, integration.id, { secret: null });
              onChanged();
              return uiText("Abgemeldet – Fobu hat keinen Zugriff mehr auf das {0}-Konto.", provider);
            })
          }
        >
          {uiText("Abmelden")}
        </button>
      </p>
    );
  };

  return (
    <div className="space-y-3 rounded-lg border border-line p-3">
      <div className="flex items-center gap-2">
        <Plug size={15} className="text-fobu" aria-hidden="true" />
        <input className="input h-8 flex-1" aria-label={uiText("Name der Verbindung")} value={name} onChange={(e) => setName(e.target.value)} />
        {!isNew && (
          <button
            className="icon-btn hover:text-danger"
            aria-label={uiText("{0} löschen", name)}
            onClick={() =>
              void run(async () => {
                if (!window.confirm(uiText("Verbindung „{0}“ löschen? Bereits übertragene Daten bleiben im Ziel.", name))) return "";
                await api.deleteIntegration(formId, integration.id);
                onChanged();
                return uiText("Gelöscht.");
              })
            }
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
      {!isNew && <Toggle label={uiText("Aktiv")} checked={enabled} onChange={setEnabled} />}

      {t === "google_sheets" && (
        <>
          {googleOAuth && account("Google", () => api.googleStart(formId, integration.id))}
          <div className="flex items-end gap-2">
            <label className="block flex-1">
              <span className="label">{uiText("Google-Tabelle (Link oder ID)")}</span>
              <input className="input" value={cfg.spreadsheetId ?? ""} placeholder="https://docs.google.com/spreadsheets/d/…" onChange={(e) => set({ spreadsheetId: e.target.value })} />
            </label>
            {googleOAuth && !isNew && integration.hasSecret && (
              <button
                type="button"
                className="btn-outline h-9"
                disabled={busy || !cfg.spreadsheetId?.trim()}
                onClick={() =>
                  void run(async () => {
                    const r = await api.googleResolve(formId, integration.id, cfg.spreadsheetId!.trim());
                    setSheets(r.sheets);
                    set({ spreadsheetId: r.spreadsheetId, ...(!cfg.sheet || !r.sheets.includes(cfg.sheet) ? { sheet: r.sheets[0] ?? uiText("Antworten") } : {}) });
                    return uiText("„{0}“ gefunden – Tabellenblatt wählen und speichern.", r.name);
                  })
                }
              >
                {uiText("Tabelle suchen")}
              </button>
            )}
          </div>
          {sheets.length > 0 ? (
            <label className="block">
              <span className="label">{uiText("Tabellenblatt")}</span>
              <select className="input" value={cfg.sheet ?? ""} onChange={(e) => set({ sheet: e.target.value })}>
                {sheets.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          ) : (
            <label className="block">
              <span className="label">{uiText("Tabellenblatt")}</span>
              <input className="input" value={cfg.sheet ?? ""} placeholder={uiText("Antworten")} onChange={(e) => set({ sheet: e.target.value })} />
            </label>
          )}
          {googleOAuth && integration.hasSecret ? (
            <p className="text-xs text-mute">{uiText("Fobu schreibt mit den Rechten des angemeldeten Kontos. Fehlende Spalten werden hinten angelegt; Werte werden nie als Formel ausgewertet. Über die Spalte „Antwort-ID“ werden Antworten wiedergefunden.")}</p>
          ) : serviceAccount && (
            <p className="text-xs text-mute">
              {uiText("Tabelle in Google für")} <span className="font-mono">{serviceAccount}</span> {uiText("als „Bearbeiter“ freigeben. Fehlende Spalten werden hinten angelegt; Werte werden nie als Formel ausgewertet. Über die Spalte „Antwort-ID“ werden Antworten wiedergefunden – Wiederholungen und Korrekturen aktualisieren die Zeile.")}
            </p>
          )}
        </>
      )}
      {t === "excel" && (
        <>
          {account("Microsoft", () => api.microsoftStart(formId, integration.id))}
          {!isNew && integration.hasSecret && (
            <div className="flex items-end gap-2">
              <label className="block flex-1">
                <span className="label">{uiText("Link zur Excel-Datei")}</span>
                <input className="input" value={fileLink} placeholder="https://…sharepoint.com/… (Teilen › Link kopieren)" onChange={(e) => setFileLink(e.target.value)} />
              </label>
              <button
                type="button"
                className="btn-outline h-9"
                disabled={busy || !fileLink.trim()}
                onClick={() =>
                  void run(async () => {
                    const r = await api.microsoftResolve(formId, integration.id, fileLink.trim());
                    setTables(r.tables);
                    set({ driveId: r.driveId, itemId: r.itemId, ...(r.tables.length === 1 || !cfg.table ? { table: r.tables[0] ?? "" } : {}) });
                    return r.tables.length ? uiText("„{0}“ gefunden – Tabelle wählen und speichern.", r.name) : uiText("„{0}“ hat noch keine formatierte Tabelle (Einfügen › Tabelle).", r.name);
                  })
                }
              >
                {uiText("Datei suchen")}
              </button>
            </div>
          )}
          {tables.length > 0 ? (
            <label className="block">
              <span className="label">{uiText("Excel-Tabelle")}</span>
              <select className="input" value={cfg.table ?? ""} onChange={(e) => set({ table: e.target.value })}>
                {tables.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          ) : (
            <label className="block">
              <span className="label">{uiText("Name der Excel-Tabelle")}</span>
              <input className="input" value={cfg.table ?? ""} placeholder={uiText("Antworten")} onChange={(e) => set({ table: e.target.value })} />
            </label>
          )}
          <details className="text-xs text-mute">
            <summary className="cursor-pointer">{uiText("Datei-Kennungen")} {cfg.itemId ? uiText("(gesetzt)") : ""}</summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="block">
                <span className="label">{uiText("Laufwerks-ID")}</span>
                <input className="input" value={cfg.driveId ?? ""} onChange={(e) => set({ driveId: e.target.value })} />
              </label>
              <label className="block">
                <span className="label">{uiText("Datei-ID")}</span>
                <input className="input" value={cfg.itemId ?? ""} onChange={(e) => set({ itemId: e.target.value })} />
              </label>
            </div>
          </details>
          <p className="text-xs text-mute">{uiText("Die Spaltenüberschriften der Excel-Tabelle müssen zu den Zielen unten passen. Die Spalte „Antwort-ID“ ist Pflicht: Daran erkennt Fobu übertragene Antworten und aktualisiert sie, statt sie doppelt anzufügen.")}</p>
        </>
      )}
      {needsSecret && (
        <label className="block">
          <span className="label">{t === "hubspot" ? uiText("Private-App-Token") : uiText("API-Schlüssel")}</span>
          <input className="input font-mono" type="password" autoComplete="off" value={secret} placeholder={integration.secretHint ?? uiText("eintragen")} onChange={(e) => setSecret(e.target.value)} />
          <span className="mt-1 block text-xs text-mute">{uiText("Wird verschlüsselt gespeichert und nie wieder angezeigt. Leer lassen = unverändert.")}</span>
        </label>
      )}
      {t === "brevo" && (
        <label className="block">
          <span className="label">{uiText("Listen-IDs (optional, mit Komma)")}</span>
          <input
            className="input"
            value={(cfg.listIds ?? []).join(", ")}
            onChange={(e) => set({ listIds: e.target.value.split(/[,\s]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0) })}
          />
        </label>
      )}

      <div>
        <p className="label">{uiText("Zuordnung")}</p>
        <ul className="space-y-1.5">
          {cfg.mapping.map((m, i) => (
            <li key={i} className="flex items-center gap-1">
              <select className="input h-8 min-w-0 flex-1 text-sm" aria-label={uiText("Quelle {0}", i + 1)} value={m.source} onChange={(e) => setRow(i, { source: e.target.value })}>
                {!sources.some((s) => s.source === m.source) && <option value={m.source}>{m.source} {uiText("(nicht mehr im Formular)")}</option>}
                {sources.map((s) => (
                  <option key={s.source} value={s.source}>
                    {s.label}
                  </option>
                ))}
              </select>
              <span aria-hidden="true" className="text-mute">
                →
              </span>
              <input className="input h-8 min-w-0 flex-1 text-sm" aria-label={uiText("Ziel {0}", i + 1)} title={TARGET_HINT[t]} value={m.target} onChange={(e) => setRow(i, { target: e.target.value })} />
              <button type="button" className="icon-btn size-7" aria-label={uiText("Zeile {0} nach oben", i + 1)} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp size={13} />
              </button>
              <button type="button" className="icon-btn size-7" aria-label={uiText("Zeile {0} nach unten", i + 1)} disabled={i === cfg.mapping.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown size={13} />
              </button>
              <button type="button" className="icon-btn size-7 hover:text-danger" aria-label={uiText("Zeile {0} entfernen", i + 1)} onClick={() => set({ mapping: cfg.mapping.filter((_, j) => j !== i) })}>
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn-ghost mt-1 h-8 px-2 text-fobu" onClick={() => set({ mapping: [...cfg.mapping, { source: sources[0]?.source ?? "meta:id", target: "" }] })}>
          <Plus size={14} aria-hidden="true" /> {uiText("Zeile")}
        </button>
        {(t === "hubspot" || t === "brevo") && !cfg.mapping.some((m) => m.target === "email") && <p className="text-xs text-danger">{uiText("Ein Ziel „email“ ist nötig.")}</p>}
      </div>

      <div className="flex flex-wrap gap-2">
        <button className="btn-primary h-8" disabled={busy || (isNew && needsSecret && !secret)} onClick={() => void save()}>
          {isNew ? uiText("Verbindung anlegen") : uiText("Speichern")}
        </button>
        {isNew ? (
          <button className="btn-ghost h-8" onClick={onDiscard}>
            {uiText("Verwerfen")}
          </button>
        ) : (
          <>
            <button
              className="btn-outline h-8"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const r = await api.checkIntegration(formId, integration.id);
                  if (!r.ok) throw new ApiError(400, r.error ?? uiText("Verbindung fehlgeschlagen."));
                  return r.note ?? uiText("Verbindung in Ordnung.");
                })
              }
            >
              {uiText("Verbindung prüfen")}
            </button>
            <button className="btn-outline h-8" disabled={busy} onClick={() => void run(async () => uiText("{0} Antwort wird übertragen – Ergebnis siehe Zustellungen.", (await api.sendIntegration(formId, integration.id, "latest")).queued))}>
              {uiText("Letzte Antwort senden")}
            </button>
            <button
              className="btn-ghost h-8"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (!window.confirm(uiText("Alle Antworten übertragen, die noch nicht (oder nicht in der aktuellen Fassung) im Ziel sind?"))) return "";
                  return uiText("{0} Antworten werden übertragen – vorhandene Zeilen werden aktualisiert, nicht verdoppelt.", (await api.sendIntegration(formId, integration.id, "all")).queued);
                })
              }
            >
              {uiText("Alle nachtragen")}
            </button>
          </>
        )}
      </div>
      {status?.text && (
        <p role="status" className={`text-xs ${status.ok ? "text-fobu-deep" : "text-danger"}`}>
          {status.text}
        </p>
      )}
    </div>
  );
}

/** Zustellprotokoll aller Ziele mit „Erneut senden“ für fehlgeschlagene Zustellungen. */
export function DeliveryLog({ formId }: { formId: string }) {
  const [items, setItems] = useState<DeliveryEntry[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = () => api.allDeliveries(formId).then(setItems, () => setItems([]));
  useEffect(() => void load(), [formId]);
  if (!items?.length) return null;
  const failed = items.filter((d) => !d.ok).length;
  return (
    <Section title={uiText("Zustellungen{0}", failed ? (" " + uiText("· {0} fehlgeschlagen", failed)) : "")}>
      <div className="flex justify-end">
        <button className="btn-ghost h-7 px-2 text-xs" onClick={() => void load()}>
          <RotateCw size={12} aria-hidden="true" /> {uiText("Aktualisieren")}
        </button>
      </div>
      <ul className="space-y-1.5 text-xs">
        {items.slice(0, 30).map((d) => (
          <li key={d.id} className="flex flex-wrap items-baseline gap-x-2">
            <span className={`size-2 shrink-0 self-center rounded-full ${d.ok ? "bg-fobu" : "bg-danger"}`} aria-hidden="true" />
            <span className="tabular-nums text-mute">{fmt.format(new Date(d.createdAt))}</span>
            <span className="font-semibold">{d.target}</span>
            <span className="text-mute">{d.event === "test" || d.event === "check" ? uiText("Test") : uiText("Antwort")}</span>
            <span className={d.ok ? "" : "text-danger"}>
              <span className="sr-only">{d.ok ? uiText("erfolgreich") : uiText("fehlgeschlagen")}: </span>
              {d.ok ? (d.note ?? (d.statusCode ? `HTTP ${d.statusCode}` : "ok")) : d.error}
            </span>
            {!d.ok && d.submissionId && (
              <button
                className="font-semibold text-fobu underline"
                onClick={async () => {
                  await api.retryDelivery(formId, d.id).catch(() => null);
                  setNote(uiText("Erneut eingereiht – das Ergebnis erscheint gleich hier."));
                  setTimeout(() => void load(), 3000);
                }}
              >
                {uiText("Erneut senden")}
              </button>
            )}
          </li>
        ))}
      </ul>
      {note && (
        <p role="status" className="text-xs text-mute">
          {note}
        </p>
      )}
    </Section>
  );
}
