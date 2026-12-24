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

const TABS = [
  ["erscheinungsbild", "Erscheinungsbild"],
  ["benutzer", "Benutzer"],
  ["gruppen", "Gruppen"],
  ["anmeldung", "Anmeldung"],
  ["protokoll", "Protokoll"],
  ["system", "System"],
  ["datenschutz", "Datenschutz"],
  ["api", "API-Schlüssel"],
] as const;
export type AdminTab = (typeof TABS)[number][0];

const dt = (s: string | null) => (s ? new Date(s).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "–");

/** Admin-Bereich: nur für Administratoren der Instanz. */
export function AdminPage({ me, tab }: { me: Me; tab: AdminTab }) {
  return (
    <div className="min-h-full">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/" className="icon-btn" aria-label="Zur Formularübersicht">
          <ArrowLeft size={18} />
        </Link>
        <Shield size={18} className="text-fobu" aria-hidden="true" />
        <h1 className="font-bold">Administration</h1>
      </header>
      <div className="mx-auto grid max-w-6xl gap-6 px-5 py-6 md:grid-cols-[12rem_1fr]">
        <nav aria-label="Administration" className="flex gap-1 overflow-x-auto md:flex-col">
          {TABS.map(([id, label]) => (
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
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Das hat nicht geklappt." });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-lg font-bold">Benutzer</h2>
        <button className="btn-outline h-8" onClick={() => setRootShare(true)}>
          Freigaben für alle Formulare
        </button>
      </div>
      <Msg msg={msg} />
      {link && (
        <div className="space-y-1 rounded-md border border-line bg-paper p-3">
          <p className="text-sm font-semibold">{link.label}</p>
          <div className="flex gap-1">
            <input className="input font-mono text-xs" readOnly value={link.url} aria-label={link.label} onFocus={(e) => e.currentTarget.select()} />
            <button className="icon-btn shrink-0" aria-label="Link kopieren" onClick={() => navigator.clipboard?.writeText(link.url).then(() => setCopied(true))}>
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </button>
          </div>
        </div>
      )}
      <div className="overflow-x-auto rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-mute">
            <tr>
              <th className="px-3 py-2">Person</th>
              <th className="px-3 py-2">Rolle</th>
              <th className="px-3 py-2">Gruppen</th>
              <th className="px-3 py-2">Letzte Anmeldung</th>
              <th className="px-3 py-2">
                <span className="sr-only">Aktionen</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {users?.map((u) => (
              <tr key={u.id} className={u.disabledAt ? "opacity-60" : ""}>
                <td className="px-3 py-2">
                  <div className="font-semibold">
                    {u.name || u.email}
                    {u.disabledAt && <span className="ml-2 rounded-full bg-danger-tint px-2 text-[11px] text-danger">deaktiviert</span>}
                  </div>
                  <div className="text-xs text-mute">
                    {u.email}
                    {u.rootLevel ? ` · alle Formulare: ${LEVEL_LABEL[u.rootLevel]}` : ""}
                  </div>
                </td>
                <td className="px-3 py-2">
                  <select className="input h-8 w-36" aria-label={`Rolle von ${u.email}`} value={u.role} onChange={(e) => void act(() => api.updateUser(u.id, { role: e.target.value as "admin" | "member" }), "Rolle geändert.")}>
                    <option value="member">Mitglied</option>
                    <option value="admin">Administrator</option>
                  </select>
                </td>
                <td className="px-3 py-2">
                  <details>
                    <summary className="cursor-pointer text-xs">{u.groupIds.length ? groups.filter((g) => u.groupIds.includes(g.id)).map((g) => g.name).join(", ") : "keine"}</summary>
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
                      {!groups.length && <span className="text-xs text-mute">Noch keine Gruppen angelegt.</span>}
                    </div>
                  </details>
                </td>
                <td className="px-3 py-2 text-xs text-mute">
                  {dt(u.lastLoginAt)}
                  {u.sso?.length ? <span className="block">über Anmeldedienst</span> : null}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <button
                    className="icon-btn"
                    title="Link zum Zurücksetzen des Passworts"
                    aria-label={`Passwort-Link für ${u.email}`}
                    onClick={() =>
                      void act(async () => {
                        const r = await api.resetLink(u.id, true);
                        setCopied(false);
                        setLink({ label: `Passwort-Link für ${u.email}${r.mailed ? " (auch per E-Mail verschickt)" : ""} – 24 Stunden gültig`, url: r.url });
                      })
                    }
                  >
                    <KeyRound size={15} />
                  </button>
                  {u.id !== me.id && (
                    <>
                      <button className="btn-ghost h-8 px-2 text-xs" onClick={() => void act(() => api.updateUser(u.id, { disabled: !u.disabledAt }), u.disabledAt ? "Konto aktiviert." : "Konto deaktiviert und abgemeldet.")}>
                        {u.disabledAt ? "Aktivieren" : "Deaktivieren"}
                      </button>
                      <button
                        className="icon-btn hover:text-danger"
                        aria-label={`${u.email} löschen`}
                        onClick={() => confirm(`${u.email} endgültig löschen? Formulare bleiben erhalten.`) && void act(() => api.removeMember(u.id), "Konto gelöscht.")}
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
          <h3 className="mb-2 text-sm font-bold">Offene Einladungen</h3>
          <ul className="divide-y divide-line text-sm">
            {invites.map((i) => (
              <li key={i.id} className="flex items-center gap-2 py-1.5">
                <span className="flex-1">
                  {i.email} <span className="text-xs text-mute">· bis {dt(i.expiresAt)}</span>
                </span>
                <button className="icon-btn hover:text-danger" aria-label={`Einladung an ${i.email} zurückziehen`} onClick={() => void act(() => api.revokeInvite(i.id))}>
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
            setLink({ label: `Einladungslink für ${email}${r.mailed ? " (auch per E-Mail verschickt)" : ""} – 7 Tage gültig`, url: r.inviteUrl });
            setEmail("");
          });
        }}
      >
        <h3 className="text-sm font-bold">Person einladen</h3>
        <div className="grid gap-2 sm:grid-cols-[1fr_10rem_12rem]">
          <input className="input" type="email" required placeholder="name@example.org" aria-label="E-Mail-Adresse" value={email} onChange={(e) => setEmail(e.target.value)} />
          <select className="input" aria-label="Rolle" value={role} onChange={(e) => setRole(e.target.value as "admin" | "member")}>
            <option value="member">Mitglied</option>
            <option value="admin">Administrator</option>
          </select>
          <select className="input" aria-label="Recht auf alle Formulare" value={rootLevel} onChange={(e) => setRootLevel(e.target.value as Level | "")}>
            <option value="">Nur über Freigaben</option>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                Alle Formulare: {LEVEL_LABEL[l]}
              </option>
            ))}
          </select>
        </div>
        {groups.length > 0 && (
          <fieldset className="flex flex-wrap gap-3 text-sm">
            <legend className="mb-1 text-xs text-mute">Gruppen</legend>
            {groups.map((g) => (
              <label key={g.id} className="flex items-center gap-1.5">
                <input type="checkbox" className="accent-[var(--color-fobu)]" checked={inviteGroups.includes(g.id)} onChange={(e) => setInviteGroups((cur) => (e.target.checked ? [...cur, g.id] : cur.filter((x) => x !== g.id)))} />
                {g.name}
              </label>
            ))}
          </fieldset>
        )}
        <p className="text-xs text-mute">Administratoren dürfen alles, inklusive dieses Bereichs. Mitglieder sehen nur, was ihnen (oder ihren Gruppen) freigegeben ist, und Formulare, die sie selbst anlegen.</p>
        <button className="btn-primary">
          <UserPlus size={15} /> Einladen
        </button>
      </form>
      {rootShare && <ShareDialog type="root" title="Alle Formulare" onClose={() => (setRootShare(false), load())} />}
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
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : "Das hat nicht geklappt." });
    }
  };
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-bold">Gruppen</h2>
      <p className="text-sm text-ink-soft">Gruppen bündeln Personen, z. B. „Kursteam Robotik“ oder „Geschäftsstelle“. Freigaben an Ordner oder Formulare gelten dann für alle Mitglieder.</p>
      <Msg msg={msg} />
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void act(() => api.createGroup(name.trim())).then(() => setName(""));
        }}
      >
        <input className="input max-w-sm" placeholder="Name der neuen Gruppe" aria-label="Name der neuen Gruppe" required value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn-primary shrink-0">
          <Users size={15} /> Anlegen
        </button>
      </form>
      <div className="grid gap-3 sm:grid-cols-2">
        {groups?.map((g) => (
          <section key={g.id} className="space-y-2 rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]" aria-label={`Gruppe ${g.name}`}>
            <div className="flex items-center gap-2">
              <input className="input h-8 font-semibold" aria-label="Gruppenname" defaultValue={g.name} onBlur={(e) => e.target.value.trim() && e.target.value !== g.name && void act(() => api.updateGroup(g.id, { name: e.target.value.trim() }))} />
              <button className="icon-btn hover:text-danger" aria-label={`Gruppe ${g.name} löschen`} onClick={() => confirm(`Gruppe „${g.name}“ löschen? Ihre Freigaben entfallen.`) && void act(() => api.deleteGroup(g.id))}>
                <Trash2 size={15} />
              </button>
            </div>
            <p className="text-xs text-mute">{g.memberIds.length} Mitglieder</p>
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
      {groups && !groups.length && <p className="text-sm text-mute">Noch keine Gruppen.</p>}
    </div>
  );
}

const ACTIONS: Record<string, string> = {
  "auth.login": "Anmeldung",
  "auth.login_failed": "Fehlgeschlagene Anmeldung",
  "auth.password_reset": "Passwort zurückgesetzt",
  "form.create": "Formular angelegt",
  "form.delete": "Formular gelöscht",
  "form.publish": "Veröffentlicht",
  "form.export": "Antworten exportiert",
  "form.move": "Formular verschoben",
  "form.automations": "Automationen geändert",
  "form.password": "Passwortschutz geändert",
  "form.domain": "Domain geändert",
  "submission.delete": "Antwort gelöscht",
  "submission.edit": "Antwort bearbeitet",
  "folder.create": "Ordner angelegt",
  "folder.update": "Ordner geändert",
  "folder.delete": "Ordner gelöscht",
  "grant.set": "Freigabe gesetzt",
  "grant.remove": "Freigabe entfernt",
  "user.invite": "Person eingeladen",
  "user.update": "Benutzer geändert",
  "user.role": "Rolle geändert",
  "user.delete": "Benutzer gelöscht",
  "user.reset_link": "Passwort-Link erstellt",
  "group.create": "Gruppe angelegt",
  "group.update": "Gruppe geändert",
  "group.delete": "Gruppe gelöscht",
  "privacy.export": "Datenschutz-Auskunft",
  "privacy.delete": "Datenschutz-Löschung",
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
  const GROUP_LABEL: Record<string, string> = { auth: "Anmeldungen", form: "Formulare", submission: "Antworten", folder: "Ordner", grant: "Freigaben", user: "Benutzer", group: "Gruppen", privacy: "Datenschutz" };
  return (
    <div className="space-y-4">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <ScrollText size={18} aria-hidden="true" /> Protokoll
      </h2>
      <div className="flex flex-wrap gap-2">
        <select className="input w-48" aria-label="Bereich" value={action} onChange={(e) => (setAction(e.target.value), setOffset(0))}>
          <option value="">Alle Bereiche</option>
          {groups.map((g) => (
            <option key={g} value={`${g}.`}>
              {GROUP_LABEL[g] ?? g}
            </option>
          ))}
        </select>
        <input className="input max-w-xs" type="search" placeholder="Person oder Ziel" aria-label="Protokoll durchsuchen" value={q} onChange={(e) => (setQ(e.target.value), setOffset(0))} />
        <span className="ml-auto self-center text-sm text-mute">{data?.total ?? 0} Einträge · Aufbewahrung 1 Jahr</span>
      </div>
      <div className="overflow-x-auto rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-mute">
            <tr>
              <th className="px-3 py-2">Zeit</th>
              <th className="px-3 py-2">Wer</th>
              <th className="px-3 py-2">Was</th>
              <th className="px-3 py-2">Ziel</th>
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
          Ältere Einträge
        </button>
      )}
      {offset > 0 && (
        <button className="btn-ghost ml-2" onClick={() => setOffset(Math.max(0, offset - 100))}>
          Neuere Einträge
        </button>
      )}
    </div>
  );
}

function BrandingAdmin() {
  const [s, setS] = useState<Instance | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => void api.instance().then(setS), []);
  if (!s) return <p className="text-mute">Lädt …</p>;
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
          setMsg({ ok: true, text: "Gespeichert." });
        } catch (err) {
          setMsg({ ok: false, text: err instanceof ApiError ? err.message : "Speichern fehlgeschlagen." });
        }
      }}
    >
      <h2 className="text-lg font-bold">Erscheinungsbild</h2>
      <p className="text-sm text-ink-soft">Gilt für den Editor und die öffentliche Startseite. Jedes Formular hat zusätzlich sein eigenes Design.</p>
      <Msg msg={msg} />
      <section className="space-y-4 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]">
        <label className="block">
          <span className="label">Name der Instanz</span>
          <input className="input" required maxLength={80} value={s.name} onChange={(e) => set("name", e.target.value)} />
        </label>
        <MediaInput label="Logo" kind="image" value={s.logoUrl} onChange={(v) => set("logoUrl", v)} />
        <label className="block">
          <span className="label">Hauptfarbe</span>
          <span className="flex items-center gap-2">
            <input type="color" className="h-9 w-12 cursor-pointer rounded border border-line" aria-label="Hauptfarbe wählen" value={s.primaryColor} onChange={(e) => set("primaryColor", e.target.value)} />
            <input className="input w-32 font-mono" aria-label="Hauptfarbe als Hex-Wert" value={s.primaryColor} onChange={(e) => set("primaryColor", e.target.value)} />
          </span>
        </label>
      </section>
      <section className="space-y-4 rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]">
        <h3 className="text-sm font-bold">Öffentliche Startseite</h3>
        <label className="block">
          <span className="label">Überschrift</span>
          <input className="input" value={s.welcomeTitle} onChange={(e) => set("welcomeTitle", e.target.value)} />
        </label>
        <label className="block">
          <span className="label">Begrüßungstext (Absätze mit Leerzeile, **fett**, [Link](https://…))</span>
          <textarea className="input h-28 py-2" value={s.welcomeText} onChange={(e) => set("welcomeText", e.target.value)} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-[var(--color-fobu)]" checked={s.showListed} onChange={(e) => set("showListed", e.target.checked)} />
          Formulare zeigen, die für die Startseite markiert sind (pro Formular über „…“ → „Auf Startseite zeigen“)
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label">Impressum (Link)</span>
            <input className="input" type="url" placeholder="https://…" value={s.imprintUrl ?? ""} onChange={(e) => set("imprintUrl", opt(e.target.value))} />
          </label>
          <label className="block">
            <span className="label">Datenschutz (Link)</span>
            <input className="input" type="url" placeholder="https://…" value={s.privacyUrl ?? ""} onChange={(e) => set("privacyUrl", opt(e.target.value))} />
          </label>
        </div>
        <a className="text-sm font-semibold text-fobu underline-offset-2 hover:underline" href="/" target="_blank" rel="noreferrer">
          Startseite ansehen
        </a>
      </section>
      <button className="btn-primary">Speichern</button>
    </form>
  );
}
