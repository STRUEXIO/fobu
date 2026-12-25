import { uiText, uiRegion } from "../lib/editorLanguage";
import { Floating } from "../components/Floating";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Download, ListChecks, Mail, Share2, Paperclip, PenSquare, Rows3, Rows4, Settings2, Stamp } from "lucide-react";
import { type Field, type FileRef, isField } from "@fobu/schema";
import { columnField, formatAnswer, versionedColumns, type VersionedColumn } from "@fobu/engine";
import { api, ApiError, type DocumentRef, type FormDetail, type FormVersion, type ApprovalConfig, type ProcessConfig, type SavedView, type Stats, type Submission, type SubmissionFilter, atLeast, saveBlob } from "../lib/api";
import { LoadError } from "../components/LoadError";
import { Link } from "../lib/router";
import { StatusPill } from "../components/Brand";
import { AnalysisView } from "./AnalysisView";
import { type Member, SubmissionDrawer, TONE } from "../components/SubmissionDrawer";
import { BulkBar, ProcessSettings, ViewPicker } from "./Workbench";
import { ApprovalBadge, ApprovalSettings } from "../components/Approvals";
import { PaymentBadge } from "../components/Payments";
import { ShareResults } from "../components/ShareResults";

const fmt = { format: (value: Date | number) => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "short", timeStyle: "short" }).format(value) };
const plain = (s: string) => s.replace(/\{\{[^}]*\}\}/g, "…").replace(/\*\*|\*/g, "");

function formatDuration(ms: number) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}:${String(s % 60).padStart(2, "0")} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function Kpi({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[var(--radius-card)] bg-paper p-4 shadow-[var(--shadow-paper)]">
      <div className="text-sm text-mute">{label}</div>
      <div className="mt-1 text-2xl font-bold tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-mute">{hint}</div>}
    </div>
  );
}

const STATUS = () => ({
  confirmed: [uiText("bestätigt"), "bg-fobu-tint text-fobu-deep"],
  waitlist: [uiText("Warteliste"), "bg-warn-tint text-warn"],
  cancelled: [uiText("storniert"), "bg-black/5 text-mute line-through"],
} as const);

function StatusBadge({ status }: { status: Submission["status"] }) {
  const [label, cls] = STATUS()[status] ?? STATUS().confirmed;
  return <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold ${cls}`}>{label}</span>;
}

function AnswerValue({ field, sub }: { field: Field; sub: Submission }) {
  const v = sub.answers[field.id];
  if ((field.type === "file_upload" || field.type === "signature") && Array.isArray(v)) {
    return (
      <span className="flex flex-wrap gap-2">
        {(v as FileRef[]).map((f) => (
          <a key={f.fileId} className="inline-flex items-center gap-1 text-fobu underline" href={`/api/v1/files/${f.fileId}`}>
            <Paperclip size={13} aria-hidden="true" />
            {f.name}
          </a>
        ))}
      </span>
    );
  }
  return <>{formatAnswer(field, v, sub.other[field.id]) || <span className="text-mute">–</span>}</>;
}

/** Anmeldeformular? (Kontingente an Optionen oder QR-Ticket in der Bestätigungsmail) */
function isRegistration(form: FormDetail) {
  const ticket = !!(form as FormDetail & { automations?: { confirmation?: { includeTicket?: boolean } } }).automations?.confirmation?.includeTicket;
  return ticket || form.draft.pages.some((p) => p.blocks.some((b) => "choices" in b && b.choices.some((c) => c.capacity !== undefined)));
}

export function ResponsesPage({ formId }: { formId: string }) {
  const [form, setForm] = useState<FormDetail | null>(null);
  const [subs, setSubs] = useState<Submission[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<Stats | null>(null);
  const [open, setOpen] = useState<Submission | null>(null);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"auswertung" | "antworten">("auswertung");
  const [tag, setTag] = useState("");
  const [sharing, setSharing] = useState(false);
  const [allTags, setAllTags] = useState<Array<{ tag: string; n: number }>>([]);
  const [versions, setVersions] = useState<FormVersion[]>([]);
  const [versionFilter, setVersionFilter] = useState("");
  /** Testantworten aus der Vorschau getrennt ansehen und löschen. */
  const [showTests, setShowTests] = useState(false);
  const [testCount, setTestCount] = useState(0);
  /** Gewählte Spalten (Feld-IDs); null = Standard (erste sechs Fragen des aktuellen Stands). */
  const [chosen, setChosen] = useState<string[] | null>(null);
  /* Arbeitsoberfläche */
  const [process, setProcess] = useState<ProcessConfig | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [stateFilter, setStateFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [sort, setSort] = useState<"desc" | "asc">("desc");
  const [views, setViews] = useState<SavedView[]>([]);
  const [activeView, setActiveView] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [documents, setDocuments] = useState<DocumentRef[]>([]);
  useEffect(() => void api.documents(formId).then(setDocuments, () => setDocuments([])), [formId]);
  const [processOpen, setProcessOpen] = useState(false);
  const [approvalCfg, setApprovalCfg] = useState<ApprovalConfig | null>(null);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [approvalFilter, setApprovalFilter] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("");
  const [dense, setDense] = useState(() => {
    try {
      return localStorage.getItem("fobu.dense") === "1";
    } catch {
      return false;
    }
  });
  const toggleDense = () =>
    setDense((d) => {
      try {
        localStorage.setItem("fobu.dense", d ? "0" : "1");
      } catch {
        /* egal */
      }
      return !d;
    });

  const [loadingMore, setLoadingMore] = useState(false);
  // Suche läuft auf dem Server über alle Antworten (nicht nur die geladenen 100).
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  // Einzelantworten nur mit Recht „Antworten“ laden – mit „Ansehen“ gibt es nur die Auswertung.
  const mayRead = (f: FormDetail | null) => !!f && atLeast(f.access, "responses");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
  const filter: SubmissionFilter = {
    tag: tag || undefined,
    q: debounced || undefined,
    versionId: versionFilter || undefined,
    state: stateFilter || undefined,
    assignee: assigneeFilter || undefined,
    sort,
    test: showTests,
    approval: approvalFilter || undefined,
    payment: paymentFilter || undefined,
  };
  const loadList = (f: FormDetail | null = form) => {
    if (!mayRead(f)) return Promise.resolve();
    setListError(null);
    return api.submissions(formId, 0, filter).then(
      (r) => (setSubs(r.items), setTotal(r.total), setSelected((cur) => new Set([...cur].filter((id) => r.items.some((x) => x.id === id))))),
      // Filter und Suche bleiben erhalten; nur die Liste meldet den Fehler.
      (e) => setListError(message(e, uiText("Antworten konnten nicht geladen werden."))),
    );
  };
  const load = () => {
    setLoadError(null);
    void api.form(formId).then(
      (f) => {
        setForm(f);
        if (mayRead(f)) {
          void loadList(f);
          void api.formTags(formId).then(setAllTags, () => {});
          void api.formVersions(formId).then(setVersions, () => {});
          void api.process(formId).then(setProcess, () => {});
          void api.approvalConfig(formId).then(setApprovalCfg, () => {});
          void api.members().then(
            (r) => setMembers(r.members),
            () => {},
          );
          void api.views(formId).then(setViews, () => {});
        }
      },
      (e) => setLoadError(e instanceof ApiError && e.status === 404 ? uiText("Formular nicht gefunden.") : message(e, uiText("Formular konnte nicht geladen werden."))),
    );
    void api.stats(formId).then(setStats, () => setStats(null));
  };
  useEffect(load, [formId]);
  useEffect(() => void loadList(), [tag, debounced, versionFilter, showTests, stateFilter, assigneeFilter, sort, approvalFilter, paymentFilter]);
  // Link aus der Freigabe-Mail: ?open=<Antwort-ID> öffnet das Detail direkt.
  useEffect(() => {
    const sid = new URLSearchParams(location.search).get("open");
    if (!sid || !form || !mayRead(form)) return;
    setTab("antworten");
    void api.submission(formId, sid).then(
      async (d) => {
const appr = await api.submissionApproval(formId, sid).catch(() => null);
        const pay = await api.submissionPayment(formId, sid).catch(() => null);
        setOpen({ ...d.submission,approval: appr?.approval ? { status: appr.approval.status, step: appr.approval.step, dueAt: appr.approval.dueAt } : null, payment: pay ? { status: pay.status, amountCents: pay.amountCents, currency: pay.currency } : null });
      },
      () => {},
    );
  }, [form?.id]);
  const loadTestCount = () =>
    void api.submissions(formId, 0, { test: true }, 1).then(
      (r) => setTestCount(r.total),
      () => {},
    );
  useEffect(() => {
    if (form && mayRead(form)) loadTestCount();
  }, [form?.id]);
  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const r = await api.submissions(formId, subs.length, filter);
      setSubs((cur) => [...cur, ...r.items.filter((x) => !cur.some((c) => c.id === x.id))]);
      setTotal(r.total);
    } catch (e) {
      setListError(message(e, uiText("Weitere Antworten konnten nicht geladen werden.")));
    } finally {
      setLoadingMore(false);
    }
  };

  const fields = useMemo(() => (form ? form.draft.pages.flatMap((p) => p.blocks.filter(isField)) : []), [form]);
  // Versionsfestes Spaltenmodell: entfernte oder umbenannte Fragen bleiben erreichbar,
  // jede Antwort wird mit der Fassung angezeigt, mit der sie gegeben wurde.
  const columns = useMemo(() => (form ? versionedColumns(versions, form.draft) : []), [form, versions]);
  const filtered = subs;

  if (loadError) return <LoadError message={loadError} onRetry={load} />;
  if (!form) return <div className="h-full" aria-busy="true" />;
  const startedN = stats ? Math.max(stats.starts, stats.started) : 0;
  const rate = stats && startedN > 0 ? Math.min(100, Math.round((stats.completed / startedN) * 100)) : null;
  const tableColumns = chosen ? columns.filter((c) => chosen.includes(c.id)) : columns.filter((c) => c.current).slice(0, 6);
  // Status nur zeigen, wo er etwas aussagt (Anmeldungen mit Warteliste/Storno).
  const hasStatus = subs.some((x) => x.status !== "confirmed");
  const showProcess = !!process?.enabled;
  const showAssignee = members.length > 1 || subs.some((x) => x.assigneeId);
  const showApproval = !!approvalCfg?.enabled || subs.some((x) => x.approval);
  const showPayment = form.draft.payment?.enabled || subs.some((x) => x.payment);
  const memberName = (id: string) => {
    const m = members.find((x) => x.id === id);
    return m ? m.name || m.email : uiText("ehemaliges Mitglied");
  };
  const stateOf = (id: string) => process?.states.find((x) => x.id === id);
  const cell = dense ? "px-3 py-1" : "px-3 py-2.5";
  const allSelected = subs.length > 0 && subs.every((x) => selected.has(x.id));
  const openIdx = open ? filtered.findIndex((x) => x.id === open.id) : -1;
  const applyView = (v: SavedView | null) => {
    setActiveView(v?.id ?? "");
    const q = v?.query ?? {};
    setQuery(q.q ?? "");
    setTag(q.tag ?? "");
    setVersionFilter(q.versionId ?? "");
    setStateFilter(q.state ?? "");
    setAssigneeFilter(q.assignee ?? "");
    setSort(q.sort === "asc" ? "asc" : "desc");
    setShowTests(q.test === "1");
    setChosen(q.columns?.length ? q.columns : null);
  };
  const currentQuery = (): SavedView["query"] => ({
    ...(query.trim() ? { q: query.trim() } : {}),
    ...(tag ? { tag } : {}),
    ...(versionFilter ? { versionId: versionFilter } : {}),
    ...(stateFilter ? { state: stateFilter } : {}),
    ...(assigneeFilter ? { assignee: assigneeFilter } : {}),
    ...(sort === "asc" ? { sort } : {}),
    ...(chosen ? { columns: chosen } : {}),
  });

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/" className="icon-btn" aria-label={uiText("Zurück zur Übersicht")}>
          <ArrowLeft size={18} />
        </Link>
        <h1 className="truncate font-bold">{form.title}</h1>
        <StatusPill status={form.status} />
        <div className="ml-auto flex min-w-0 gap-2 overflow-x-auto">
          {atLeast(form.access, "manage") && (
            <button className="btn-outline h-8" onClick={() => setSharing(true)}>
              <Share2 size={15} /> {uiText("Ergebnisse teilen")}
            </button>
          )}
          {atLeast(form.access, "responses") && (
            <>
              <Link to={`/forms/${formId}/einladungen`} className="btn-outline h-8">
                <Mail size={15} /> {uiText("Einladungen")}
              </Link>
              {/* Check-in nur, wo er Sinn ergibt: Anmeldungen mit Kontingent/Warteliste oder Ticket in der Bestätigung. */}
              {(isRegistration(form) || hasStatus) && (
                <Link to={`/forms/${formId}/checkin`} className="btn-outline h-8">
                  <ListChecks size={15} /> {uiText("Check-in")}
                </Link>
              )}
            </>
          )}
          {atLeast(form.access, "edit") && (
            <Link to={`/forms/${formId}`} className="btn-outline h-8">
              <PenSquare size={15} /> {uiText("Bearbeiten")}
            </Link>
          )}
          {atLeast(form.access, "responses") && (
            <>
              <a className="btn-primary h-8" href={`/api/v1/forms/${formId}/export.xlsx?lang=${document.documentElement.lang}`}>
                <Download size={15} /> {uiText("Excel")}
              </a>
              <a className="btn-outline h-8" href={`/api/v1/forms/${formId}/export.csv?lang=${document.documentElement.lang}`} title={uiText("CSV (Semikolon, UTF-8) – z. B. für andere Programme")}>
                CSV
              </a>
            </>
          )}
        </div>
      </header>

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl space-y-6 px-5 py-8">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label={uiText("Aufrufe")} value={stats ? String(stats.views) : "–"} hint={stats && stats.views < startedN ? uiText("Zählung läuft erst seit Kurzem") : uiText("Formular geöffnet")} />
            <Kpi
              label={uiText("Gestartet")}
              value={stats ? String(Math.max(stats.starts, stats.started)) : "–"}
              hint={stats && stats.views >= startedN && stats.views > 0 ? uiText("{0} % der Aufrufe", Math.round((startedN / stats.views) * 100)) : uiText("erste Antwort eingegeben")}
            />
            <Kpi label={uiText("Abgeschickt")} value={String(total)} hint={rate === null ? undefined : uiText("{0} % der Gestarteten", rate)} />
            <Kpi label={uiText("Ausfüllzeit")} value={stats?.medianDurationMs ? formatDuration(stats.medianDurationMs) : "–"} hint={uiText("Median")} />
          </div>

          {stats && stats.abandoned > 0 && (
            <section className="rounded-[var(--radius-card)] bg-paper p-5 shadow-[var(--shadow-paper)]">
              <h2 className="mb-3 text-sm font-bold">{uiText("Wo brechen Leute ab?")}</h2>
              <ul className="space-y-2">
                {form.draft.pages.map((p, i) => {
                  const n = stats.abandonedAtPage[p.id] ?? 0;
                  const pct = Math.round((n / stats.abandoned) * 100);
                  return (
                    <li key={p.id} className="grid grid-cols-[10rem_1fr_3rem] items-center gap-3 text-sm">
                      <span className="truncate">{p.title ?? uiText("Seite {0}", i + 1)}</span>
                      <span className="h-2 overflow-hidden rounded-full bg-desk" aria-hidden="true">
                        <span className="block h-full rounded-full bg-warn" style={{ width: `${pct}%` }} />
                      </span>
                      <span className="text-right tabular-nums text-mute">{n}</span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <div role="tablist" aria-label={uiText("Ansicht")} className="flex gap-1 border-b border-line print:hidden">
            {(
              [
                ["auswertung", uiText("Auswertung")],
                ["antworten", uiText("Einzelantworten ({0})", total)],
              ] as const
            )
              .filter(([v]) => v === "auswertung" || atLeast(form.access, "responses"))
              .map(([v, l]) => (
                <button
                  key={v}
                  role="tab"
                  aria-selected={tab === v}
                  className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === v ? "border-fobu text-ink" : "border-transparent text-mute hover:text-ink"}`}
                  onClick={() => setTab(v)}
                >
                  {l}
                </button>
              ))}
          </div>

          {tab === "auswertung" && <AnalysisView formId={formId} def={form.draft} hasStatus={hasStatus} canReadTexts={atLeast(form.access, "responses")} />}

          {tab === "antworten" && (
            <section className="overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
              <div className="flex items-center justify-between gap-3 border-b border-line p-3">
                <div className="flex flex-wrap gap-2">
                  <input className="input max-w-xs" type="search" placeholder={uiText("Antworten durchsuchen")} aria-label={uiText("Antworten durchsuchen")} value={query} onChange={(e) => setQuery(e.target.value)} />
                  {versions.length > 1 && (
                    <select className="input w-auto" aria-label={uiText("Nach Formularversion filtern")} value={versionFilter} onChange={(e) => setVersionFilter(e.target.value)}>
                      <option value="">{uiText("Alle Versionen")}</option>
                      {versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          {uiText("Version")} {v.version}
                          {v.current ? (" " + uiText("(aktuell)")) : ""} · {v.submissions}
                        </option>
                      ))}
                    </select>
                  )}
                  {showProcess && (
                    <select className="input w-auto" aria-label={uiText("Nach Bearbeitungsstatus filtern")} value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
                      <option value="">{uiText("Alle Status")}</option>
                      <option value="none">{uiText("ohne Status")}</option>
                      {process!.states.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  )}
                  {showAssignee && (
                    <select className="input w-auto" aria-label={uiText("Nach Zuständigkeit filtern")} value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)}>
                      <option value="">{uiText("Alle Zuständigen")}</option>
                      <option value="me">{uiText("Mir zugewiesen")}</option>
                      <option value="none">{uiText("Niemandem zugewiesen")}</option>
                      {members.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name || m.email}
                        </option>
                      ))}
                    </select>
                  )}
                  {showPayment && (
                    <select className="input w-auto" aria-label={uiText("Nach Zahlung filtern")} value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)}>
                      <option value="">{uiText("Alle Zahlungen")}</option>
                      <option value="unpaid">{uiText("noch nicht bezahlt")}</option>
                      <option value="paid">{uiText("bezahlt")}</option>
                      <option value="pending">{uiText("wird bestätigt")}</option>
                      <option value="refunded">{uiText("erstattet")}</option>
                    </select>
                  )}
                  {showApproval && (
                    <select className="input w-auto" aria-label={uiText("Nach Freigabe filtern")} value={approvalFilter} onChange={(e) => setApprovalFilter(e.target.value)}>
                      <option value="">{uiText("Alle Freigaben")}</option>
                      <option value="pending">{uiText("wartet auf Freigabe")}</option>
                      <option value="query">{uiText("Rückfrage offen")}</option>
                      <option value="approved">{uiText("freigegeben")}</option>
                      <option value="rejected">{uiText("abgelehnt")}</option>
                      <option value="withdrawn">{uiText("zurückgezogen")}</option>
                    </select>
                  )}
                  <select className="input w-auto" aria-label={uiText("Sortierung")} value={sort} onChange={(e) => setSort(e.target.value === "asc" ? "asc" : "desc")}>
                    <option value="desc">{uiText("Neueste zuerst")}</option>
                    <option value="asc">{uiText("Älteste zuerst")}</option>
                  </select>
                  {columns.length > 0 && <ColumnPicker columns={columns} shown={tableColumns.map((c) => c.id)} onChange={setChosen} />}
                  {allTags.length > 0 && (
                    <select className="input w-auto" aria-label={uiText("Nach Schlagwort filtern")} value={tag} onChange={(e) => setTag(e.target.value)}>
                      <option value="">{uiText("Alle Schlagwörter")}</option>
                      {allTags.map((t) => (
                        <option key={t.tag} value={t.tag}>
                          {t.tag} ({t.n})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-sm text-mute tabular-nums">
                    {filtered.length} {uiText("von")} {total}
                    {debounced ? (" " + uiText("Treffern")) : ""}
                  </span>
                  <button className="icon-btn" onClick={toggleDense} aria-pressed={dense} aria-label={uiText("Kompakte Zeilen")} title={dense ? uiText("Normale Zeilen") : uiText("Kompakte Zeilen")}>
                    {dense ? <Rows3 size={16} /> : <Rows4 size={16} />}
                  </button>
                  {atLeast(form.access, "manage") && (
                    <button className="icon-btn" onClick={() => setApprovalOpen((o) => !o)} aria-expanded={approvalOpen} aria-label={uiText("Freigabeprozess einrichten")} title={uiText("Freigabeprozess einrichten")}>
                      <Stamp size={16} />
                    </button>
                  )}
                  {atLeast(form.access, "manage") && (
                    <button className="icon-btn" onClick={() => setProcessOpen((o) => !o)} aria-expanded={processOpen} aria-label={uiText("Bearbeitungsstatus einrichten")} title={uiText("Bearbeitungsstatus einrichten")}>
                      <Settings2 size={16} />
                    </button>
                  )}
                </div>
              </div>
              <ViewPicker
                views={views}
                active={activeView}
                canManage={atLeast(form.access, "manage")}
                onApply={applyView}
                onSave={async (name, shared) => {
                  const v = await api.saveView(formId, name, shared, currentQuery());
                  setViews((cur) => [...cur, v].sort((a, b) => a.name.localeCompare(b.name)));
                  setActiveView(v.id);
                }}
                onDelete={async (id) => {
                  await api.deleteView(formId, id);
                  setViews((cur) => cur.filter((v) => v.id !== id));
                  if (activeView === id) setActiveView("");
                }}
              />
              {approvalOpen && approvalCfg && (
                <ApprovalSettings
                  value={approvalCfg}
                  members={members}
                  emailFields={fields.filter((f) => f.type === "email").map((f) => ({ id: f.id, label: plain(f.label) }))}
                  formId={formId}
                  onCancel={() => setApprovalOpen(false)}
                  onSave={async (cfg, applyToOpen) => {
                    const saved = await api.saveApprovalConfig(formId, cfg, applyToOpen);
                    setApprovalCfg(saved);
                    if (applyToOpen) void load();
                    return saved;
                  }}
                />
              )}
              {processOpen && process && (
                <ProcessSettings
                  value={process}
                  onCancel={() => setProcessOpen(false)}
                  onSave={async (cfg) => {
                    setProcess(await api.saveProcess(formId, cfg));
                    setProcessOpen(false);
                  }}
                />
              )}
              {selected.size > 0 && (
                <BulkBar
                  count={selected.size}
                  process={process}
                  members={members}
                  tags={allTags.map((t) => t.tag)}
                canDelete={atLeast(form.access, "edit")}
                canMarkPaid={showPayment && atLeast(form.access, "edit")}
                  documents={documents}
                  onDocument={async (tid) => {
                    const blob = await api.documentBatch(formId, tid, [...selected]);
                    saveBlob(blob, `${documents.find((d) => d.id === tid)?.name ?? uiText("Dokumente")}.pdf`);
                  }}
                  onClear={() => setSelected(new Set())}
                  onAction={async (action, value) => {
                    const r = await api.bulkSubmissions(formId, [...selected], action, value);
                    setSelected(new Set());
                    await loadList();
                    void api.formTags(formId).then(setAllTags, () => {});
                    return r.count;
                  }}
                />
              )}
              {(testCount > 0 || showTests) && (
                <div className={`flex flex-wrap items-center gap-3 border-b border-line px-3 py-2 text-sm ${showTests ? "bg-warn-tint" : ""}`}>
                  {showTests ? (
                    <>
                      <span className="font-semibold text-warn">{uiText("Testantworten aus der Vorschau – zählen nirgends mit")}</span>
                      <button
                        className="btn-outline h-8 text-danger"
                        disabled={testCount === 0}
                        onClick={async () => {
                          if (!window.confirm(uiText("Alle {0} Testantworten löschen?", testCount))) return;
                          await api.deleteTestSubmissions(formId);
                          setTestCount(0);
                          setShowTests(false);
                        }}
                      >
                        {uiText("Alle löschen")}
                      </button>
                      <button className="btn-ghost h-8" onClick={() => setShowTests(false)}>
                        {uiText("Zurück zu echten Antworten")}
                      </button>
                    </>
                  ) : (
                    <button className="text-mute underline" onClick={() => setShowTests(true)}>
                      {testCount === 1 ? uiText("1 Testantwort") : uiText("{0} Testantworten", testCount)} {uiText("anzeigen")}
                    </button>
                  )}
                </div>
              )}
              {listError && (
                <div className="p-3">
                  <LoadError compact message={listError} onRetry={() => void loadList()} />
                </div>
              )}
              {subs.length === 0 && !listError ? (
                <p className="p-10 text-center text-mute">
                  {uiText("Noch keine Antworten.")}{" "}
                  {form.status === "live" && (
                    <a className="text-fobu underline" href={`/f/${form.slug}`} target="_blank" rel="noreferrer">
                      {uiText("Formular öffnen")}
                    </a>
                  )}
                </p>
              ) : subs.length === 0 ? null : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-desk/60 text-xs text-ink-soft">
                      <tr>
                        <th scope="col" className="sticky left-0 z-10 whitespace-nowrap bg-desk px-3 py-2 font-semibold">
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              aria-label={uiText("Alle geladenen Antworten auswählen")}
                              checked={allSelected}
                              onChange={(e) => setSelected(e.target.checked ? new Set(subs.map((x) => x.id)) : new Set())}
                            />
                            {uiText("Eingereicht")}
                          </span>
                        </th>
                        {showProcess && (
                          <th scope="col" className="px-3 py-2 font-semibold">
                            {uiText("Bearbeitung")}
                          </th>
                        )}
                        {showAssignee && (
                          <th scope="col" className="px-3 py-2 font-semibold">
                            {uiText("Zuständig")}
                          </th>
                        )}
                        {showPayment && (
                          <th scope="col" className="px-3 py-2 font-semibold">
                            {uiText("Zahlung")}
                          </th>
                        )}
                        {showApproval && (
                          <th scope="col" className="px-3 py-2 font-semibold">
                            {uiText("Freigabe")}
                          </th>
                        )}
                        {hasStatus && (
                          <th scope="col" className="px-3 py-2 font-semibold">
                            {uiText("Status")}
                          </th>
                        )}
                        {tableColumns.map((c) => (
                          <th
                            key={c.id}
                            scope="col"
                            className="max-w-56 truncate px-3 py-2 font-semibold"
                            title={c.previousLabels.length ? uiText("Früher: {0}", c.previousLabels.map(plain).join(" · ")) : undefined}
                          >
                            {plain(c.label)}
                            {!c.current && <span className="ml-1 font-normal text-mute">{uiText("(entfernt)")}</span>}
                            {c.current && c.previousLabels.length > 0 && <span className="ml-1 font-normal text-mute">{uiText("(geändert)")}</span>}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {filtered.map((s) => (
                        <tr key={s.id} className={`group cursor-pointer hover:bg-fobu-tint/40 ${selected.has(s.id) ? "bg-fobu-tint/30" : ""}`} onClick={() => setOpen(s)}>
                          <td className={`sticky left-0 whitespace-nowrap bg-paper tabular-nums group-hover:bg-[color-mix(in_srgb,var(--color-fobu-tint)_40%,var(--color-paper))] ${cell}`}>
                            <span className="flex items-start gap-2">
                              <input
                                type="checkbox"
                                className="mt-0.5"
                                aria-label={uiText("Antwort vom {0} auswählen", fmt.format(new Date(s.createdAt)))}
                                checked={selected.has(s.id)}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) =>
                                  setSelected((cur) => {
                                    const next = new Set(cur);
                                    if (e.target.checked) next.add(s.id);
                                    else next.delete(s.id);
                                    return next;
                                  })
                                }
                              />
                              <span>
                                <button className="text-left font-semibold text-fobu underline-offset-2 hover:underline" aria-label={uiText("Antwort vom {0} öffnen", fmt.format(new Date(s.createdAt)))} onClick={() => setOpen(s)}>
                                  {fmt.format(new Date(s.createdAt))}
                                </button>
                                {(s.tags?.length ?? 0) > 0 && (
                                  <span className="mt-1 flex flex-wrap gap-1">
                                    {s.tags!.map((t) => (
                                      <span key={t} className="rounded-full bg-fobu-tint px-1.5 text-[11px] text-fobu-deep">
                                        {t}
                                      </span>
                                    ))}
                                  </span>
                                )}
                              </span>
                            </span>
                          </td>
                          {showProcess && (
                            <td className={cell}>
                              {s.processState ? (
                                <span className={`inline-flex h-5 items-center whitespace-nowrap rounded-full px-2 text-[11px] font-semibold ${TONE[stateOf(s.processState)?.tone ?? "neutral"]}`}>
                                  {stateOf(s.processState)?.label ?? s.processState}
                                </span>
                              ) : (
                                <span className="text-mute">–</span>
                              )}
                            </td>
                          )}
                          {showAssignee && <td className={`whitespace-nowrap ${cell}`}>{s.assigneeId ? memberName(s.assigneeId) : <span className="text-mute">–</span>}</td>}
                          {showPayment && <td className={cell}>{s.payment ? <PaymentBadge payment={s.payment} /> : <span className="text-mute">–</span>}</td>}
                          {showApproval && <td className={cell}>{s.approval ? <ApprovalBadge approval={s.approval} steps={approvalCfg?.steps ?? []} /> : <span className="text-mute">–</span>}</td>}
                          {hasStatus && (
                            <td className={cell}>
                              <StatusBadge status={s.status} />
                            </td>
                          )}
                          {tableColumns.map((c) => (
                            <td key={c.id} className={`max-w-56 truncate ${cell}`}>
                              <AnswerValue field={columnField(c, s.versionId)} sub={s} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {subs.length < total && (
                    <div className="border-t border-line p-3 text-center">
                      <button className="btn-outline" disabled={loadingMore} onClick={() => void loadMore()}>
                        {loadingMore ? uiText("Lädt …") : uiText("Weitere {0} laden", Math.min(100, total - subs.length))}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </main>

      {sharing && form && <ShareResults formId={formId} title={form.draft.title} onClose={() => setSharing(false)} />}
      {open && (
        <SubmissionDrawer
          key={open.id}
          formId={formId}
          access={form.access}
          sub={open}
          onClose={() => setOpen(null)}
          onChanged={() => (void loadList(), void api.formTags(formId).then(setAllTags, () => {}))}
          process={process}
          members={members}
          onPrev={openIdx > 0 ? () => setOpen(filtered[openIdx - 1]!) : undefined}
          onNext={openIdx >= 0 && openIdx < filtered.length - 1 ? () => setOpen(filtered[openIdx + 1]!) : undefined}
          position={openIdx >= 0 ? `${openIdx + 1}/${total}` : undefined}
          onCancel={async () => {
            if (!confirm(uiText("Anmeldung stornieren? Der Platz wird frei, die Warteliste rückt nach."))) return;
            const r = await api.cancelSubmission(formId, open.id);
            setOpen(null);
            load();
            const notes = [
              r.promoted.length ? uiText("{0} Person(en) von der Warteliste nachgerückt – sie werden per E-Mail benachrichtigt.", r.promoted.length) : "",
              r.refundDue ? uiText("Diese Anmeldung ist bereits bezahlt. Bitte die Erstattung prüfen (Antwort öffnen › Zahlung).") : "",
            ].filter(Boolean);
            if (notes.length) alert(notes.join("\n\n"));
          }}
          onDelete={async () => {
            if (!confirm(uiText("Diese Antwort endgültig löschen?"))) return;
            await api.deleteSubmission(formId, open.id);
            setOpen(null);
            load();
          }}
        />
      )}
    </div>
  );
}

/** Spaltenauswahl: aktuelle und frühere Fragen (aus älteren Versionen) ein- und ausblenden. */
function ColumnPicker({ columns, shown, onChange }: { columns: VersionedColumn[]; shown: string[]; onChange: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} className="btn-outline h-10" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {uiText("Spalten (")}{shown.length})
      </button>
      {open && (
        <Floating anchor={btn.current} onClose={() => setOpen(false)} align="start" role="dialog" label={uiText("Spalten")} className="max-h-80 w-72 p-2">
          {columns.map((c) => (
            <label key={c.id} className="flex items-start gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-black/5">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={shown.includes(c.id)}
                onChange={(e) => onChange(e.target.checked ? columns.filter((x) => x.id === c.id || shown.includes(x.id)).map((x) => x.id) : shown.filter((id) => id !== c.id))}
              />
              <span>
                {plain(c.label)}
                {!c.current && <span className="ml-1 text-mute">{uiText("(nur in älteren Versionen)")}</span>}
              </span>
            </label>
          ))}
        </Floating>
      )}
    </>
  );
}
