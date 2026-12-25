import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, Copy, KeyRound, ScrollText, Shield, Trash2, UserPlus, Users } from "lucide-react";
import { type AdminUser, api, ApiError, type AuditEntry, type Group, LEVEL_LABEL, LEVELS, type Level, type Me } from "../lib/api";
import { Link } from "../lib/router";
import { ApiKeys } from "../components/ApiKeys";
import { ShareDialog } from "../components/ShareDialog";
import { SystemPage } from "./SystemPage";
import { MediaInput } from "../components/AssetPicker";
import { setBranding } from "../lib/branding";
import type { Instance } from "../lib/api";
import { PrivacyPage } from "./PrivacyPage";
import { SsoAdmin } from "../components/SsoAdmin";

const TABS = () => [
  ["erscheinungsbild", uiText("Erscheinungsbild")],
  ["benutzer", uiText("Benutzer")],
  ["gruppen", uiText("Gruppen")],
  ["anmeldung", uiText("Anmeldung")],
  ["protokoll", uiText("Protokoll")],
  ["system", "System"],
  ["datenschutz", uiText("Datenschutz")],
  ["api", uiText("API-Schlüssel")],
] as const;
export type AdminTab = (ReturnType<typeof TABS>)[number][0];

const dt = (s: string | null) => (s ? new Date(s).toLocaleString(uiRegion(), { dateStyle: "short", timeStyle: "short" }) : "–");

/** Admin-Bereich: nur für Administratoren der Instanz. */
export function AdminPage({ me, tab }: { me: Me; tab: AdminTab }) {
  return (
    <div className="min-h-full">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/" className="icon-btn" aria-label={uiText("Zur Formularübersicht")}>
          <ArrowLeft size={18} />
        </Link>
        <Shield size={18} className="text-fobu" aria-hidden="true" />
        <h1 className="font-bold">{uiText("Administration")}</h1>
      </header>
      <div className="mx-auto grid max-w-6xl gap-6 px-5 py-6 md:grid-cols-[12rem_1fr]">
        <nav aria-label={uiText("Administration")} className="flex gap-1 overflow-x-auto md:flex-col">
          {TABS().map(([id, label]) => (
            <Link key={id} to={`/admin/${id}`} aria-current={tab === id ? "page" : undefined} className={`rounded-md px-3 py-2 text-sm font-semibold ${tab === id ? "bg-fobu-tint text-fobu-deep" : "text-ink-soft hover:bg-black/5"}`}>
              {label}
            </Link>
          ))}
        </nav>
        <main className="min-w-0">
          {tab === "erscheinungsbild" && <BrandingAdmin />}
          {tab === "benutzer" && <UsersAdmin me={me} />}
          {tab === "gruppen" && <GroupsAdmin />}
          {tab === "anmeldung" && <SsoAdmin />}
          {tab === "protokoll" && <AuditAdmin />}
          {tab === "system" && <SystemPage embedded />}
          {tab === "datenschutz" && <PrivacyPage embedded />}
          {tab === "api" && <ApiKeys />}
        </main>
      </div>
    </div>
  );
}

function Msg({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <p role="status" className={`rounded-md p-3 text-sm ${msg.ok ? "bg-fobu-tint text-fobu-deep" : "bg-danger-tint text-danger"}`}>
      {msg.text}
    </p>
  );
}

function UsersAdmin({ me }: { me: Me }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [invites, setInvites] = useState<Array<{ id: string; email: string; role: string; expiresAt: string }>>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [link, setLink] = useState<{ label: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [rootShare, setRootShare] = useState(false);
  // Einladen
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"admin" | "member">("member");
  const [rootLevel, setRootLevel] = useState<Level | "">("");
  const [inviteGroups, setInviteGroups] = useState<string[]>([]);

  const load = () => {
    void api.adminUsers().then(setUsers);
    void api.groups().then(setGroups);
    void api.members().then((m) => setInvites(m.invites));
  };
  useEffect(load, []);
  const act = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) setMsg({ ok: true, text: ok });
      load();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : uiText("Das hat nicht geklappt.") });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-lg font-bold">{uiText("Benutzer")}</h2>
        <button className="btn-outline h-8" onClick={() => setRootShare(true)}>
          {uiText("Freigaben für alle Formulare")}
        </button>
      </div>
      <Msg msg={msg} />
      {link && (
        <div className="space-y-1 rounded-md border border-line bg-paper p-3">
          <p className="text-sm font-semibold">{link.label}</p>
          <div className="flex gap-1">
            <input className="input font-mono text-xs" readOnly value={link.url} aria-label={link.label} onFocus={(e) => e.currentTarget.select()} />
            <button className="icon-btn shrink-0" aria-label={uiText("Link kopieren")} onClick={() => navigator.clipboard?.writeText(link.url).then(() => setCopied(true))}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
        </div>
      )}
      <div className="overflow-x-auto rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-mute">
            <tr>
              <th className="px-3 py-2">{uiText("Person")}</th>
              <th className="px-3 py-2">{uiText("Rolle")}</th>
              <th className="px-3 py-2">{uiText("Gruppen")}</th>
              <th className="px-3 py-2">{uiText("Letzte Anmeldung")}</th>
              <th className="px-3 py-2">
                <span className="sr-only">{uiText("Aktionen")}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {users?.map((u) => (
              <tr key={u.id} className={u.disabledAt ? "opacity-60" : ""}>
                <td className="px-3 py-2">
                  <div className="font-semibold">
                    {u.name || u.email}
                    {u.disabledAt && <span className="ml-2 rounded-full bg-danger-tint px-2 text-[11px] text-danger">{uiText("deaktiviert")}</span>}
                  </div>
                  <div className="text-xs text-mute">
                    {u.email}
                    {u.rootLevel ? (" " + uiText("· alle Formulare: {0}", LEVEL_LABEL[u.rootLevel])) : ""}
                  </div>
                </td>
                <td className="px-3 py-2">
                  <select className="input h-8 w-36" aria-label={uiText("Rolle von {0}", u.email)} value={u.role} onChange={(e) => void act(() => api.updateUser(u.id, { role: e.target.value as "admin" | "member" }), uiText("Rolle geändert."))}>
                    <option value="member">{uiText("Mitglied")}</option>
                    <option value="admin">{uiText("Administrator")}</option>
                  </select>
                </td>
                <td className="px-3 py-2">
                  <details>
                    <summary className="cursor-pointer text-xs">{u.groupIds.length ? groups.filter((g) => u.groupIds.includes(g.id)).map((g) => g.name).join(", ") : uiText("keine")}</summary>
                    <div className="mt-1 space-y-1">
                      {groups.map((g) => (
                        <label key={g.id} className="flex items-center gap-1.5 text-xs">
                          <input
                            type="checkbox"
                            className="accent-[var(--color-fobu)]"
                            checked={u.groupIds.includes(g.id)}
                            onChange={(e) => void act(() => api.updateUser(u.id, { groupIds: e.target.checked ? [...u.groupIds, g.id] : u.groupIds.filter((x) => x !== g.id) }))}
                          />
                          {g.name}
                        </label>
                      ))}
                      {!groups.length && <span className="text-xs text-mute">{uiText("Noch keine Gruppen angelegt.")}</span>}
                    </div>
                  </details>
                </td>
                <td className="px-3 py-2 text-xs text-mute">
                  {dt(u.lastLoginAt)}
                  {u.sso?.length ? <span className="block">{uiText("über Anmeldedienst")}</span> : null}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <button
                    className="icon-btn"
                    title={uiText("Link zum Zurücksetzen des Passworts")}
                    aria-label={uiText("Passwort-Link für {0}", u.email)}
                    onClick={() =>
                      void act(async () => {
                        const r = await api.resetLink(u.id, true);
                        setCopied(false);
                        setLink({ label: uiText("Passwort-Link für {0}{1} – 24 Stunden gültig", u.email, r.mailed ? (" " + uiText("(auch per E-Mail verschickt)")) : ""), url: r.url });
                      })
                    }
                  >
                    <KeyRound size={15} />
                  </button>
                  {u.id !== me.id && (
                    <>
                      <button className="btn-ghost h-8 px-2 text-xs" onClick={() => void act(() => api.updateUser(u.id, { disabled: !u.disabledAt }), u.disabledAt ? uiText("Konto aktiviert.") : uiText("Konto deaktiviert und abgemeldet."))}>
                        {u.disabledAt ? uiText("Aktivieren") : uiText("Deaktivieren")}
                      </button>
                      <button
                        className="icon-btn hover:text-danger"
                        aria-label={uiText("{0} löschen", u.email)}
                        onClick={() => confirm(uiText("{0} endgültig löschen? Formulare bleiben erhalten.", u.email)) && void act(() => api.removeMember(u.id), uiText("Konto gelöscht."))}
                      >
                        <Trash2 size={15} />
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {invites.length > 0 && (
        <section className="rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]">
          <h3 className="mb-2 text-sm font-bold">{uiText("Offene Einladungen")}</h3>
          <ul className="divide-y divide-line text-sm">
            {invites.map((i) => (
              <li key={i.id} className="flex items-center gap-2 py-1.5">
                <span className="flex-1">
                  {i.email} <span className="text-xs text-mute">{uiText("· bis")} {dt(i.expiresAt)}</span>
                </span>
                <button className="icon-btn hover:text-danger" aria-label={uiText("Einladung an {0} zurückziehen", i.email)} onClick={() => void act(() => api.revokeInvite(i.id))}>
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <form
        className="space-y-3 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]"
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            const r = await api.invite(email.trim(), role, rootLevel || null, inviteGroups);
            setCopied(false);
            setLink({ label: uiText("Einladungslink für {0}{1} – 7 Tage gültig", email, r.mailed ? (" " + uiText("(auch per E-Mail verschickt)")) : ""), url: r.inviteUrl });
            setEmail("");
          });
        }}
      >
        <h3 className="text-sm font-bold">{uiText("Person einladen")}</h3>
        <div className="grid gap-2 sm:grid-cols-[1fr_10rem_12rem]">
          <input className="input" type="email" required placeholder="name@example.org" aria-label={uiText("E-Mail-Adresse")} value={email} onChange={(e) => setEmail(e.target.value)} />
          <select className="input" aria-label={uiText("Rolle")} value={role} onChange={(e) => setRole(e.target.value as "admin" | "member")}>
            <option value="member">{uiText("Mitglied")}</option>
            <option value="admin">{uiText("Administrator")}</option>
          </select>
          <select className="input" aria-label={uiText("Recht auf alle Formulare")} value={rootLevel} onChange={(e) => setRootLevel(e.target.value as Level | "")}>
            <option value="">{uiText("Nur über Freigaben")}</option>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {uiText("Alle Formulare:")} {LEVEL_LABEL[l]}
              </option>
            ))}
          </select>
        </div>
        {groups.length > 0 && (
          <fieldset className="flex flex-wrap gap-3 text-sm">
            <legend className="mb-1 text-xs text-mute">{uiText("Gruppen")}</legend>
            {groups.map((g) => (
              <label key={g.id} className="flex items-center gap-1.5">
                <input type="checkbox" className="accent-[var(--color-fobu)]" checked={inviteGroups.includes(g.id)} onChange={(e) => setInviteGroups((cur) => (e.target.checked ? [...cur, g.id] : cur.filter((x) => x !== g.id)))} />
                {g.name}
              </label>
            ))}
          </fieldset>
        )}
        <p className="text-xs text-mute">{uiText("Administratoren dürfen alles, inklusive dieses Bereichs. Mitglieder sehen nur, was ihnen (oder ihren Gruppen) freigegeben ist, und Formulare, die sie selbst anlegen.")}</p>
        <button className="btn-primary">
          <UserPlus size={15} /> {uiText("Einladen")}
        </button>
      </form>
      {rootShare && <ShareDialog type="root" title={uiText("Alle Formulare")} onClose={() => (setRootShare(false), load())} />}
    </div>
  );
}

function GroupsAdmin() {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => {
    void api.groups().then(setGroups);
    void api.adminUsers().then(setUsers);
  };
  useEffect(load, []);
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      load();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : uiText("Das hat nicht geklappt.") });
    }
  };
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-bold">{uiText("Gruppen")}</h2>
      <p className="text-sm text-ink-soft">{uiText("Gruppen bündeln Personen, z. B. „Kursteam Robotik“ oder „Geschäftsstelle“. Freigaben an Ordner oder Formulare gelten dann für alle Mitglieder.")}</p>
      <Msg msg={msg} />
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => api.createGroup(name.trim())).then(() => setName(""));
        }}
      >
        <input className="input max-w-sm" placeholder={uiText("Name der neuen Gruppe")} aria-label={uiText("Name der neuen Gruppe")} required value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn-primary shrink-0">
          <Users size={15} /> {uiText("Anlegen")}
        </button>
      </form>
      <div className="grid gap-3 sm:grid-cols-2">
        {groups?.map((g) => (
          <section key={g.id} className="space-y-2 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]" aria-label={uiText("Gruppe {0}", g.name)}>
            <div className="flex items-center gap-2">
              <input className="input h-8 font-semibold" aria-label={uiText("Gruppenname")} defaultValue={g.name} onBlur={(e) => e.target.value.trim() && e.target.value !== g.name && void act(() => api.updateGroup(g.id, { name: e.target.value.trim() }))} />
              <button className="icon-btn hover:text-danger" aria-label={uiText("Gruppe {0} löschen", g.name)} onClick={() => confirm(uiText("Gruppe „{0}“ löschen? Ihre Freigaben entfallen.", g.name)) && void act(() => api.deleteGroup(g.id))}>
                <Trash2 size={15} />
              </button>
            </div>
            <p className="text-xs text-mute">{g.memberIds.length} {uiText("Mitglieder")}</p>
            <div className="max-h-48 space-y-1 overflow-y-auto">
              {users.map((u) => (
                <label key={u.id} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    className="accent-[var(--color-fobu)]"
                    checked={g.memberIds.includes(u.id)}
                    onChange={(e) => void act(() => api.updateGroup(g.id, { memberIds: e.target.checked ? [...g.memberIds, u.id] : g.memberIds.filter((x) => x !== u.id) }))}
                  />
                  {u.name || u.email}
                </label>
              ))}
            </div>
          </section>
        ))}
      </div>
      {groups && !groups.length && <p className="text-sm text-mute">{uiText("Noch keine Gruppen.")}</p>}
    </div>
  );
}

const ACTIONS: Record<string, string> = {
  "auth.login": uiText("Anmeldung"),
  "auth.login_failed": uiText("Fehlgeschlagene Anmeldung"),
  "auth.password_reset": uiText("Passwort zurückgesetzt"),
  "form.create": uiText("Formular angelegt"),
  "form.delete": uiText("Formular gelöscht"),
  "form.publish": uiText("Veröffentlicht"),
  "form.export": uiText("Antworten exportiert"),
  "form.move": uiText("Formular verschoben"),
  "form.automations": uiText("Automationen geändert"),
  "form.password": uiText("Passwortschutz geändert"),
  "form.domain": uiText("Domain geändert"),
  "submission.delete": uiText("Antwort gelöscht"),
  "submission.edit": uiText("Antwort bearbeitet"),
  "folder.create": uiText("Ordner angelegt"),
  "folder.update": uiText("Ordner geändert"),
  "folder.delete": uiText("Ordner gelöscht"),
  "grant.set": uiText("Freigabe gesetzt"),
  "grant.remove": uiText("Freigabe entfernt"),
  "user.invite": uiText("Person eingeladen"),
  "user.update": uiText("Benutzer geändert"),
  "user.role": uiText("Rolle geändert"),
  "user.delete": uiText("Benutzer gelöscht"),
  "user.reset_link": uiText("Passwort-Link erstellt"),
  "group.create": uiText("Gruppe angelegt"),
  "group.update": uiText("Gruppe geändert"),
  "group.delete": uiText("Gruppe gelöscht"),
  "privacy.export": uiText("Datenschutz-Auskunft"),
  "privacy.delete": uiText("Datenschutz-Löschung"),
};

function AuditAdmin() {
  const [data, setData] = useState<{ items: AuditEntry[]; total: number } | null>(null);
  const [action, setAction] = useState("");
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => void api.audit({ action, q, offset }).then(setData), 250);
    return () => clearTimeout(t);
  }, [action, q, offset]);
  const groups = useMemo(() => [...new Set(Object.keys(ACTIONS).map((a) => a.split(".")[0]!))], []);
  const GROUP_LABEL: Record<string, string> = { auth: uiText("Anmeldungen"), form: uiText("Formulare"), submission: uiText("Antworten"), folder: uiText("Ordner"), grant: uiText("Freigaben"), user: uiText("Benutzer"), group: uiText("Gruppen"), privacy: uiText("Datenschutz") };
  return (
    <div className="space-y-4">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <ScrollText size={18} aria-hidden="true" /> {uiText("Protokoll")}
      </h2>
      <div className="flex flex-wrap gap-2">
        <select className="input w-48" aria-label={uiText("Bereich")} value={action} onChange={(e) => (setAction(e.target.value), setOffset(0))}>
          <option value="">{uiText("Alle Bereiche")}</option>
          {groups.map((g) => (
            <option key={g} value={`${g}.`}>
              {GROUP_LABEL[g] ?? g}
            </option>
          ))}
        </select>
        <input className="input max-w-xs" type="search" placeholder={uiText("Person oder Ziel")} aria-label={uiText("Protokoll durchsuchen")} value={q} onChange={(e) => (setQ(e.target.value), setOffset(0))} />
        <span className="ml-auto self-center text-sm text-mute">{data?.total ?? 0} {uiText("Einträge · Aufbewahrung 1 Jahr")}</span>
      </div>
      <div className="overflow-x-auto rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-mute">
            <tr>
              <th className="px-3 py-2">{uiText("Zeit")}</th>
              <th className="px-3 py-2">{uiText("Wer")}</th>
              <th className="px-3 py-2">{uiText("Was")}</th>
              <th className="px-3 py-2">{uiText("Ziel")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data?.items.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap px-3 py-1.5 text-xs text-mute">{dt(e.createdAt)}</td>
                <td className="px-3 py-1.5">{e.userLabel ?? "–"}</td>
                <td className={`px-3 py-1.5 ${e.action === "auth.login_failed" ? "text-danger" : ""}`}>{ACTIONS[e.action] ?? e.action}</td>
                <td className="px-3 py-1.5 text-ink-soft">
                  {e.targetLabel ?? ""}
                  {e.details && Object.keys(e.details).length > 0 && <span className="ml-1 text-xs text-mute">{Object.entries(e.details).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ").slice(0, 120)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && data.total > offset + 100 && (
        <button className="btn-outline" onClick={() => setOffset(offset + 100)}>
          {uiText("Ältere Einträge")}
        </button>
      )}
      {offset > 0 && (
        <button className="btn-ghost ml-2" onClick={() => setOffset(Math.max(0, offset - 100))}>
          {uiText("Neuere Einträge")}
        </button>
      )}
    </div>
  );
}

function BrandingAdmin() {
  const [s, setS] = useState<Instance | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => void api.instance().then(setS), []);
  if (!s) return <p className="text-mute">{uiText("Lädt …")}</p>;
  const set = <K extends keyof Instance>(k: K, v: Instance[K]) => setS({ ...s, [k]: v });
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  return (
    <form
      className="max-w-2xl space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          const saved = await api.saveInstance(s);
          setS(saved);
          setBranding(saved);
          setMsg({ ok: true, text: uiText("Gespeichert.") });
        } catch (err) {
          setMsg({ ok: false, text: err instanceof ApiError ? err.message : uiText("Speichern fehlgeschlagen.") });
        }
      }}
    >
      <h2 className="text-lg font-bold">{uiText("Erscheinungsbild")}</h2>
      <p className="text-sm text-ink-soft">{uiText("Gilt für den Editor und die öffentliche Startseite. Jedes Formular hat zusätzlich sein eigenes Design.")}</p>
      <Msg msg={msg} />
      <section className="space-y-4 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]">
        <label className="block">
          <span className="label">{uiText("Name der Instanz")}</span>
          <input className="input" required maxLength={80} value={s.name} onChange={(e) => set("name", e.target.value)} />
        </label>
        <MediaInput label={uiText("Logo")} kind="image" value={s.logoUrl} onChange={(v) => set("logoUrl", v)} />
        <label className="block">
          <span className="label">{uiText("Hauptfarbe")}</span>
          <span className="flex items-center gap-2">
            <input type="color" className="h-9 w-12 cursor-pointer rounded border border-line" aria-label={uiText("Hauptfarbe wählen")} value={s.primaryColor} onChange={(e) => set("primaryColor", e.target.value)} />
            <input className="input w-32 font-mono" aria-label={uiText("Hauptfarbe als Hex-Wert")} value={s.primaryColor} onChange={(e) => set("primaryColor", e.target.value)} />
          </span>
        </label>
      </section>
      <section className="space-y-4 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]">
        <h3 className="text-sm font-bold">{uiText("Öffentliche Startseite")}</h3>
        <label className="block">
          <span className="label">{uiText("Überschrift")}</span>
          <input className="input" value={s.welcomeTitle} onChange={(e) => set("welcomeTitle", e.target.value)} />
        </label>
        <label className="block">
          <span className="label">{uiText("Begrüßungstext (Absätze mit Leerzeile, **fett**, [Link](https://…))")}</span>
          <textarea className="input h-28 py-2" value={s.welcomeText} onChange={(e) => set("welcomeText", e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-[var(--color-fobu)]" checked={s.showListed} onChange={(e) => set("showListed", e.target.checked)} />
          {uiText("Formulare zeigen, die für die Startseite markiert sind (pro Formular über „…“ → „Auf Startseite zeigen“)")}
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label">{uiText("Impressum (Link)")}</span>
            <input className="input" type="url" placeholder="https://…" value={s.imprintUrl ?? ""} onChange={(e) => set("imprintUrl", opt(e.target.value))} />
          </label>
          <label className="block">
            <span className="label">{uiText("Datenschutz (Link)")}</span>
            <input className="input" type="url" placeholder="https://…" value={s.privacyUrl ?? ""} onChange={(e) => set("privacyUrl", opt(e.target.value))} />
          </label>
        </div>
        <a className="text-sm font-semibold text-fobu underline-offset-2 hover:underline" href="/" target="_blank" rel="noreferrer">
          {uiText("Startseite ansehen")}
        </a>
      </section>
      <button className="btn-primary">{uiText("Speichern")}</button>
    </form>
  );
}
