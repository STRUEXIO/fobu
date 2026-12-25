import { uiText } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { Copy, LogIn, Plus, Trash2 } from "lucide-react";
import { api, ApiError, type Group, type SsoMapping, type SsoProvider, type SsoProviderInput } from "../lib/api";

/*
 * Administration › Anmeldung: Identitätsanbieter (OpenID Connect, z. B. Keycloak) einrichten,
 * Gruppen/Rollen zuordnen und Passwort-Anmeldung einschränken.
 */

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

const blank: SsoProviderInput = {
  get label() { return uiText("Mit Keycloak anmelden"); },
  issuer: "",
  clientId: "fobu",
  clientSecret: "",
  get scopes() { return uiText("openid profile email"); },
  enabled: true,
  autoCreate: true,
  allowedDomains: [],
  trustEmail: false,
  groupsClaim: "groups",
  mappings: [],
};

export function SsoAdmin() {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.ssoAdmin>> | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [editing, setEditing] = useState<{ id: string | null; value: SsoProviderInput } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => void api.ssoAdmin().then(setData, (e) => setMsg({ ok: false, text: errText(e, uiText("Konnte nicht geladen werden.")) }));
  useEffect(() => {
    load();
    void api.groups().then(setGroups, () => {});
  }, []);
  if (!data) return <p className="text-sm text-mute">{uiText("Lädt …")}</p>;

  const toInput = (p: SsoProvider): SsoProviderInput => ({ label: p.label, issuer: p.issuer, clientId: p.clientId, clientSecret: "", scopes: p.scopes, enabled: p.enabled, autoCreate: p.autoCreate, allowedDomains: p.allowedDomains, trustEmail: p.trustEmail, groupsClaim: p.groupsClaim, mappings: p.mappings });
  const copy = (s: string) => void navigator.clipboard?.writeText(s).then(() => setMsg({ ok: true, text: uiText("Kopiert.") }), () => {});

  return (
    <section className="space-y-5">
      <div>
        <h2 className="text-lg font-bold">{uiText("Anmeldung")}</h2>
        <p className="text-sm text-mute">{uiText("Anmeldung über den Anmeldedienst eurer Organisation (OpenID Connect) – z. B. Keycloak, Microsoft Entra ID, Google, Authentik.")}</p>
      </div>

      <div className="space-y-2 rounded-[var(--radius-card)] bg-paper p-4 text-sm shadow-[var(--shadow-paper)]">
        <p className="font-semibold">{uiText("Für die Einrichtung beim Anbieter")}</p>
        <p className="flex flex-wrap items-center gap-2">
          {uiText("Umleitungs-URI (Valid Redirect URI):")} <code className="rounded bg-desk px-1.5 py-0.5">{data.redirectUri}</code>
          <button className="icon-btn size-7" aria-label={uiText("Umleitungs-URI kopieren")} onClick={() => copy(data.redirectUri)}>
            <Copy size={13} />
          </button>
        </p>
        <p className="flex flex-wrap items-center gap-2">
          {uiText("Nach dem Abmelden (Post Logout Redirect URI):")} <code className="rounded bg-desk px-1.5 py-0.5">{data.postLogoutUri}</code>
          <button className="icon-btn size-7" aria-label={uiText("Abmelde-URI kopieren")} onClick={() => copy(data.postLogoutUri)}>
            <Copy size={13} />
          </button>
        </p>
        <p className="text-xs text-mute">{uiText("Keycloak: Client „OpenID Connect“, Client authentication an, Standard Flow an. Für Gruppen einen Mapper „Group Membership“ mit Token-Claim-Name „groups“ anlegen (Rollen werden automatisch erkannt).")}</p>
      </div>

      <ul className="space-y-2">
        {data.providers.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]">
            <LogIn size={16} className="text-fobu" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {p.label} {!p.enabled && <span className="text-xs font-normal text-mute">{uiText("(aus)")}</span>}
              </p>
              <p className="truncate text-xs text-mute">
                {p.issuer} · {p.users ?? 0} {uiText("verknüpfte Konten ·")} {p.mappings.length} {uiText("Zuordnungen")}
              </p>
            </div>
            <button className="btn-outline h-8" onClick={() => setEditing({ id: p.id, value: toInput(p) })}>
              {uiText("Bearbeiten")}
            </button>
            <button
              className="icon-btn hover:text-danger"
              aria-label={uiText("{0} löschen", p.label)}
              onClick={async () => {
                if (!window.confirm(uiText("Anbieter „{0}“ löschen? Verknüpfte Konten bleiben bestehen, können sich darüber aber nicht mehr anmelden.", p.label))) return;
                try {
                  await api.ssoDelete(p.id);
                  load();
                } catch (e) {
                  setMsg({ ok: false, text: errText(e, uiText("Löschen fehlgeschlagen.")) });
                }
              }}
            >
              <Trash2 size={15} />
            </button>
          </li>
        ))}
      </ul>
      {!editing && (
        <button className="btn-primary h-9" onClick={() => setEditing({ id: null, value: blank })}>
          <Plus size={15} /> {uiText("Anbieter hinzufügen")}
        </button>
      )}
      {editing && (
        <ProviderForm
          key={editing.id ?? "neu"}
          initial={editing.value}
          isNew={!editing.id}
          hasSecret={!!data.providers.find((p) => p.id === editing.id)?.hasSecret}
          groups={groups}
          onCancel={() => setEditing(null)}
          onSave={async (v) => {
            if (editing.id) await api.ssoUpdate(editing.id, v);
            else await api.ssoCreate(v);
            setEditing(null);
            setMsg({ ok: true, text: uiText("Gespeichert. Die Anmeldeseite zeigt den Anbieter jetzt an.") });
            load();
          }}
        />
      )}

      <fieldset className="space-y-2 rounded-[var(--radius-card)] bg-paper p-4 text-sm shadow-[var(--shadow-paper)]">
        <legend className="sr-only">{uiText("Passwort-Anmeldung")}</legend>
        <p className="font-semibold">{uiText("Passwort-Anmeldung")}</p>
        {(
          [
            ["all", uiText("Für alle erlaubt"), uiText("Neben dem Anmeldedienst können sich alle weiterhin mit Passwort anmelden.")],
            ["admins", uiText("Nur für Administratoren"), uiText("Alle anderen melden sich über den Anmeldedienst an. Administratoren behalten den Passwort-Zugang als Notzugang.")],
          ] as const
        ).map(([v, label, hint]) => (
          <label key={v} className="flex items-start gap-2">
            <input
              type="radio"
              name="pwlogin"
              className="mt-1"
              checked={data.passwordLogin === v}
              onChange={async () => {
                try {
                  await api.ssoSettings(v);
                  load();
                } catch (e) {
                  setMsg({ ok: false, text: errText(e, uiText("Konnte nicht gespeichert werden.")) });
                }
              }}
            />
            <span>
              <span className="font-semibold">{label}</span>
              <span className="block text-xs text-mute">{hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-fobu-deep" : "text-danger"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}

function ProviderForm({ initial, isNew, hasSecret, groups, onSave, onCancel }: { initial: SsoProviderInput; isNew: boolean; hasSecret: boolean; groups: Group[]; onSave: (v: SsoProviderInput) => Promise<void>; onCancel: () => void }) {
  const [v, setV] = useState<SsoProviderInput>(initial);
  const [domains, setDomains] = useState(initial.allowedDomains.join(", "));
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<SsoProviderInput>) => setV((cur) => ({ ...cur, ...patch }));
  const setMap = (i: number, patch: Partial<SsoMapping>) => set({ mappings: v.mappings.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  const target = (m: SsoMapping) => (m.admin ? "__admin" : (m.groupId ?? ""));

  return (
    <form
      className="space-y-3 rounded-[var(--radius-card)] bg-paper p-4 text-sm shadow-[var(--shadow-paper)]"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSave({ ...v, allowedDomains: domains.split(/[,\s]+/).map((d) => d.trim().toLowerCase()).filter(Boolean), ...(v.clientSecret ? {} : { clientSecret: undefined }) });
        } catch (err) {
          setError(errText(err, uiText("Konnte nicht gespeichert werden.")));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3 className="font-bold">{isNew ? uiText("Anbieter hinzufügen") : uiText("Anbieter bearbeiten")}</h3>
      <label className="block">
        <span className="label">{uiText("Beschriftung des Knopfs")}</span>
        <input className="input" required value={v.label} onChange={(e) => set({ label: e.target.value })} />
      </label>
      <div className="flex items-end gap-2">
        <label className="block flex-1">
          <span className="label">{uiText("Aussteller-URL (Issuer)")}</span>
          <input className="input" required type="url" placeholder="https://login.example.org/realms/verein" value={v.issuer} onChange={(e) => set({ issuer: e.target.value })} />
        </label>
        <button
          type="button"
          className="btn-outline h-9"
          disabled={!v.issuer}
          onClick={async () => {
            const r = await api.ssoTest(v.issuer).catch((e) => ({ ok: false, error: errText(e, uiText("Test fehlgeschlagen.")) }));
            setTest(r.ok ? { ok: true, text: uiText("Erreichbar{0}.", "logout" in r && r.logout ? (" " + uiText("– Abmeldung beim Anbieter wird unterstützt")) : "") } : { ok: false, text: ("error" in r && r.error) || uiText("Nicht erreichbar.") });
          }}
        >
          {uiText("Prüfen")}
        </button>
      </div>
      {test && <p className={`text-xs ${test.ok ? "text-fobu-deep" : "text-danger"}`}>{test.text}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="label">Client-ID</span>
          <input className="input" required value={v.clientId} onChange={(e) => set({ clientId: e.target.value })} />
        </label>
        <label className="block">
          <span className="label">Client-Secret</span>
          <input className="input font-mono" type="password" autoComplete="off" placeholder={hasSecret ? uiText("gespeichert – leer lassen = unverändert") : uiText("aus dem Anbieter kopieren")} value={v.clientSecret ?? ""} onChange={(e) => set({ clientSecret: e.target.value })} />
        </label>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> {uiText("Aktiv (Knopf auf der Anmeldeseite)")}
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={v.autoCreate} onChange={(e) => set({ autoCreate: e.target.checked })} /> {uiText("Konten beim ersten Login automatisch anlegen (als Mitglied ohne Rechte, bis Gruppen sie geben)")}
      </label>
      <label className="block">
        <span className="label">{uiText("Nur diese E-Mail-Domains (optional, mit Komma)")}</span>
        <input className="input" placeholder="example.org, team.example.org" value={domains} onChange={(e) => setDomains(e.target.value)} />
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={v.trustEmail} onChange={(e) => set({ trustEmail: e.target.checked })} />
        <span>
          {uiText("E-Mail-Adressen des Anbieters vertrauen")}
          <span className="block text-xs text-mute">{uiText("Verknüpft bestehende Fobu-Konten auch dann über die E-Mail, wenn der Anbieter sie nicht als bestätigt meldet. Nur einschalten, wenn dort niemand fremde Adressen eintragen kann.")}</span>
        </span>
      </label>

      <div className="space-y-2">
        <p className="label">{uiText("Gruppen und Rollen zuordnen")}</p>
        <p className="text-xs text-mute">{uiText("Wert = Gruppe oder Rolle beim Anbieter (Keycloak: Gruppenname bzw. -pfad, Realm- oder Client-Rolle). Wird bei jeder Anmeldung abgeglichen: zugeordnete Fobu-Gruppen werden hinzugefügt bzw. entfernt.")}</p>
        <ul className="space-y-1.5">
          {v.mappings.map((m, i) => (
            <li key={i} className="flex items-center gap-1">
              <input className="input h-8 min-w-0 flex-1" aria-label={uiText("Wert {0}", i + 1)} placeholder={uiText("z. B. fobu-redaktion")} value={m.value} onChange={(e) => setMap(i, { value: e.target.value })} />
              <span aria-hidden="true" className="text-mute">
                →
              </span>
              <select
                className="input h-8 min-w-0 flex-1"
                aria-label={uiText("Ziel {0}", i + 1)}
                value={target(m)}
                onChange={(e) => {
                  const t = e.target.value;
                  setMap(i, t === "__admin" ? { admin: true, groupId: undefined } : { admin: undefined, groupId: t || undefined });
                }}
              >
                <option value="">{uiText("Bitte wählen")}</option>
                <option value="__admin">{uiText("Administrator")}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {uiText("Gruppe:")} {g.name}
                  </option>
                ))}
              </select>
              <button type="button" className="icon-btn size-7 hover:text-danger" aria-label={uiText("Zuordnung {0} entfernen", i + 1)} onClick={() => set({ mappings: v.mappings.filter((_, j) => j !== i) })}>
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn-ghost h-8 px-2 text-fobu" onClick={() => set({ mappings: [...v.mappings, { value: "" }] })}>
          <Plus size={14} aria-hidden="true" /> {uiText("Zuordnung")}
        </button>
        <details className="text-xs text-mute">
          <summary className="cursor-pointer">{uiText("Erweitert")}</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="label">{uiText("Claim mit Gruppen")}</span>
              <input className="input" value={v.groupsClaim} onChange={(e) => set({ groupsClaim: e.target.value })} />
            </label>
            <label className="block">
              <span className="label">{uiText("Scopes")}</span>
              <input className="input" value={v.scopes} onChange={(e) => set({ scopes: e.target.value })} />
            </label>
          </div>
        </details>
      </div>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button className="btn-primary h-8" disabled={busy}>
          {uiText("Speichern")}
        </button>
        <button type="button" className="btn-ghost h-8" onClick={onCancel}>
          {uiText("Abbrechen")}
        </button>
      </div>
    </form>
  );
}
