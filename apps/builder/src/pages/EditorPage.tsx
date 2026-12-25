import { uiText, uiRegion } from "../lib/editorLanguage";
import { EditorLanguagePicker, useEditorText } from "../lib/editorLanguage";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, ArrowLeft, DoorClosed, DoorOpen, MoreHorizontal, CloudAlert, CloudCheck, CloudUpload, LoaderCircle, Upload, BarChart3, BookmarkPlus, Check, ChevronDown, Copy, CreditCard, Eye, GitBranch, ListTree, Palette, PenSquare, History, Languages, Plug, Redo2, Settings2, Share2, Sparkles, Undo2, type LucideIcon, Presentation } from "lucide-react";
import type { LintIssue } from "@fobu/engine";
import type { FormDefinition } from "@fobu/schema";
import { api, ApiError, atLeast, type FormDetail } from "../lib/api";
import { Link, navigate } from "../lib/router";
import { ops, useEditor } from "../lib/store";
import { Floating } from "../components/Floating";
import { Canvas } from "../editor/Canvas";
import { Inspector, preloadInspectorParts } from "../editor/Inspector";
import { Preview } from "../editor/Preview";
import { clearDraftBackup, type DraftBackup, readDraftBackup, useDraftSaver } from "../editor/useDraftSaver";
import { Outline } from "../editor/Outline";
import type { QualityIssue } from "@fobu/engine";
import { lazyNamed, preloadEditorParts } from "../editor/lazy";

// Dialoge und Seitenbereiche erst bei Bedarf laden (kleinerer Editor-Start).
const SharePanel = lazyNamed(() => import("../editor/SharePanel"), "SharePanel");
const TranslationsPanel = lazyNamed(() => import("../editor/TranslationsPanel"), "TranslationsPanel");
const VersionsPanel = lazyNamed(() => import("../editor/VersionsPanel"), "VersionsPanel");
const LogicView = lazyNamed(() => import("../editor/LogicView"), "LogicView");
const AiCommand = lazyNamed(() => import("../editor/AiCommand"), "AiCommand", null);
const PublishDialog = lazyNamed(() => import("../editor/PublishDialog"), "PublishDialog", null);
const SaveTemplateDialog = lazyNamed(() => import("../editor/Reuse"), "SaveTemplateDialog", null);


function blockIdFromPath(def: NonNullable<ReturnType<typeof useEditor.getState>["def"]>, path: string): string | null {
  const m = /^pages\[(\d+)\]\.blocks\[(\d+)\]/.exec(path);
  return m ? (def.pages[Number(m[1])]?.blocks[Number(m[2])]?.id ?? null) : null;
}

export function EditorPage({ formId }: { formId: string }) {
  const tr = useEditorText();
  const { def, selection, past, future, load, select, undo, redo, change } = useEditor();
  const [form, setForm] = useState<FormDetail | null>(null);
  const [lint, setLint] = useState<LintIssue[]>([]);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  // Nach dem ersten Anzeigen im Leerlauf nachladen: Rich-Text, häufige Einstellungsbereiche.
  useEffect(() => preloadEditorParts(...preloadInspectorParts), []);
  const [savingTemplate, setSavingTemplate] = useState(false);
  /** Bereich: Inhalt (Blatt) oder Logik (Gesamtsicht mit Testantworten). Design/Verbinden öffnen ihre Seitenleiste. */
  const [area, setArea] = useState<"content" | "logic">("content");
  const [outline, setOutline] = useState(() => {
    try {
      return localStorage.getItem("fobu.outline") === "1";
    } catch {
      return false;
    }
  });
  const toggleOutline = () =>
    setOutline((o) => {
      try {
        localStorage.setItem("fobu.outline", o ? "0" : "1");
      } catch {
        /* egal */
      }
      return !o;
    });
  useEffect(() => void api.aiStatus().then((r) => setAiEnabled(r.enabled), () => {}), []);
  const [showIssues, setShowIssues] = useState(false);
  const issuesBtn = useRef<HTMLButtonElement | null>(null);
  /** Unter dem Knopf, rechtsbündig; auf schmalen Bildschirmen volle Breite (inset-x-2). */
  const issuesPos = (btn: HTMLElement | null): React.CSSProperties => {
    const r = btn?.getBoundingClientRect();
    if (!r) return { top: 64 };
    return window.innerWidth >= 640 ? { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) } : { top: r.bottom + 6 };
  };
  const [publishing, setPublishing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [backup, setBackup] = useState<DraftBackup | null>(null);
  const [connectNote, setConnectNote] = useState<{ ok: boolean; text: string } | null>(null);
  // Schmale Geräte: Bereiche (z. B. „Antworten“) liegen rechts außerhalb – Kante ausblenden, damit man es sieht.
  const areasRef = useRef<HTMLElement | null>(null);
  const [areaFade, setAreaFade] = useState({ left: false, right: false });
  const updateAreaFade = useCallback(() => {
    const el = areasRef.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setAreaFade((f) => (f.left === left && f.right === right ? f : { left, right }));
  }, []);
  useEffect(() => {
    updateAreaFade();
    window.addEventListener("resize", updateAreaFade);
    return () => window.removeEventListener("resize", updateAreaFade);
  });

  useEffect(() => {
    api.form(formId).then(
      (f) => {
        // Ohne Bearbeitungsrecht direkt zur Auswertung.
        if (!atLeast(f.access, "edit")) return navigate(`/forms/${formId}/antworten`);
        setForm(f);
        setLint(f.lint);
        load(f.draft);
        // Nicht gespeicherte Änderungen aus einem früheren Besuch (z. B. Verbindung weg, Seite verlassen)?
        const b = readDraftBackup(formId);
        if (b && JSON.stringify(b.def) !== JSON.stringify(f.draft)) setBackup(b);
        else if (b) clearDraftBackup(formId);
        // Rückkehr von der Microsoft- bzw. Google-Anmeldung: Bereich „Verbinden“ öffnen.
        const q = new URLSearchParams(location.search);
        if (q.get("verbinden") === "1") {
          select({ kind: "automations" });
          const ms = q.get("microsoft");
          if (ms) setConnectNote(ms === "ok" ? { ok: true, text: uiText("Mit Microsoft verbunden – jetzt den Link zur Excel-Datei einfügen.") } : { ok: false, text: ms === "abgelehnt" ? uiText("Microsoft-Anmeldung abgebrochen.") : uiText("Microsoft-Anmeldung fehlgeschlagen – bitte erneut versuchen.") });
          const g = q.get("google");
          if (g) setConnectNote(g === "ok" ? { ok: true, text: uiText("Mit Google verbunden – jetzt den Link zur Google-Tabelle einfügen und „Tabelle suchen“.") } : { ok: false, text: g === "abgelehnt" ? uiText("Google-Anmeldung abgebrochen.") : uiText("Google-Anmeldung fehlgeschlagen – bitte erneut versuchen und dem Zugriff auf Tabellen zustimmen.") });
          history.replaceState(history.state, "", location.pathname);
        }
      },
      (e) => setLoadError(e instanceof ApiError && e.status === 404 ? uiText("Formular nicht gefunden.") : uiText("Formular konnte nicht geladen werden.")),
    );
  }, [formId, load, select]);

  /* ---------- Veröffentlichter Stand: gibt es Änderungen, die noch nicht online sind? ---------- */
  const [publishedDef, setPublishedDef] = useState<FormDefinition | null | undefined>(undefined);
  useEffect(() => {
    if (!form?.publishedVersionId) return setPublishedDef(null);
    api.formVersions(formId).then(
      (vs) => setPublishedDef(vs.find((v) => v.id === form.publishedVersionId)?.definition ?? null),
      () => setPublishedDef(null),
    );
  }, [formId, form?.publishedVersionId]);
  const pending = usePendingChanges(def, publishedDef);

  /* ---------- Autosave ---------- */
  const saver = useDraftSaver(formId, form?.revision ?? null, setLint);
  const save = saver.state;
  const saveError = saver.error;

  const reloadFromServer = async () => {
    const f = await api.form(formId);
    setForm(f);
    setLint(f.lint);
    load(f.draft);
  };

  /* ---------- Tastenkürzel ---------- */
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const target = e.target as HTMLElement;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "d" && selection?.kind === "block") {
        e.preventDefault();
        let id: string | null = null;
        change((d) => {
          id = ops.duplicateBlock(d, selection.id);
        });
        if (id) select({ kind: "block", id });
      } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown") && selection?.kind === "block") {
        e.preventDefault();
        change((d) => {
          for (let p = 0; p < d.pages.length; p++) {
            const i = d.pages[p]!.blocks.findIndex((b) => b.id === selection.id);
            if (i < 0) continue;
            const to = e.key === "ArrowUp" ? i - 1 : i + 2;
            if (to >= 0 && to <= d.pages[p]!.blocks.length) ops.moveBlock(d, selection.id, p, to);
          }
        });
      } else if (e.key === "Escape" && !typing) select(null);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [selection, undo, redo, change, select]);

  if (loadError) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div>
          <p className="mb-4 font-semibold">{loadError}</p>
          <Link to="/" className="btn-outline">
            {tr("Zur Übersicht")}
          </Link>
        </div>
      </div>
    );
  }
  if (!def || !form) return <div className="h-full" aria-busy="true" />;

  const errors = lint.filter((l) => l.severity === "error");
  const warnings = lint.filter((l) => l.severity === "warning");
  const publicUrl = `${location.origin}/f/${form.slug}`;

  /** Veröffentlichen läuft über den Dialog mit Änderungen und Qualitätscheck. */
  const publish = () => {
    setNotice(null);
    setPublishing(true);
  };

  /** Hinweis aus dem Qualitätscheck: zur betroffenen Stelle springen. */
  const jumpTo = (issue: QualityIssue | LintIssue) => {
    const p = issue.path;
    setMode("edit");
    setArea("content");
    if (p.startsWith("theme")) return select({ kind: "design" });
    if (p.startsWith("settings")) return select({ kind: "settings" });
    if (p.startsWith("payment")) return select({ kind: "payment" });
    if (p.startsWith("automations")) return select({ kind: "automations" });
    if (p.startsWith("translations")) return select({ kind: "translations" });
    const id = blockIdFromPath(def, p);
    if (id) {
      select({ kind: "block", id });
      setTimeout(() => document.querySelector(`[data-block-id="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
      return;
    }
    const page = /^pages\[(\d+)\]/.exec(p);
    if (page && def.pages[Number(page[1])]) return select({ kind: "page", id: def.pages[Number(page[1])]!.id });
    const ending = /^endings\[(\d+)\]/.exec(p);
    if (ending && def.endings[Number(ending[1])]) return select({ kind: "ending", id: def.endings[Number(ending[1])]!.id });
  };

  const copyLink = () => void navigator.clipboard?.writeText(publicUrl).then(() => setNotice(uiText("Link kopiert.")));
  /** Elementbezogene Eigenschaften erscheinen mobil als Blatt, alles andere als ganze Fläche. */
  const sheet = selection?.kind === "block" || selection?.kind === "page" || selection?.kind === "ending";
  /** Weitere Werkzeuge – beschriftet im Menü „Mehr“. */
  const tools: Array<{ id: string; label: string; title?: string; icon: React.ReactNode; active?: boolean; run?: () => void; to?: string }> = [
    { id: "settings", label: tr("Einstellungen"), icon: <Settings2 size={17} />, active: selection?.kind === "settings", run: () => select({ kind: "settings" }) },
    { id: "payment", label: tr("Zahlung"), icon: <CreditCard size={17} />, active: selection?.kind === "payment", run: () => select({ kind: "payment" }) },
    ...(aiEnabled ? [{ id: "ai", label: tr("KI-Befehl"), title: tr("KI-Befehl: Änderungen in Worten beschreiben"), icon: <Sparkles size={17} />, active: aiOpen, run: () => setAiOpen((v) => !v) }] : []),
    { id: "translations", label: tr("Sprachen & Übersetzungen"), icon: <Languages size={17} />, active: selection?.kind === "translations", run: () => select({ kind: "translations" }) },
    { id: "history", label: tr("Versionen"), icon: <History size={17} />, active: selection?.kind === "history", run: () => select({ kind: "history" }) },
    { id: "share", label: tr("Teilen & Einbetten"), title: tr("Teilen, QR-Code, Einbetten"), icon: <Share2 size={16} />, active: selection?.kind === "share", run: () => select({ kind: "share" }) },
    ...(def?.settings.live?.enabled ? [{ id: "live", label: tr("Live-Abstimmung (Beamer)"), title: tr("Beamer-Ansicht und Steuerung in neuem Tab"), icon: <Presentation size={17} />, active: false, run: () => void window.open(`/app/forms/${formId}/live`, "_blank") }] : []),
    { id: "template", label: tr("Als Vorlage speichern"), title: tr("Als eigene Vorlage fürs Team speichern"), icon: <BookmarkPlus size={17} />, active: savingTemplate, run: () => setSavingTemplate(true) },
  ];

  /** Hauptnavigation des Editors: Inhalt · Logik · Design · Verbinden · Antworten. */
  const canConnect = atLeast(form.access, "manage");
  const current = area === "logic" ? "logic" : selection?.kind === "design" ? "design" : selection?.kind === "automations" ? "connect" : "content";
  const areas: Array<{ id: string; label: string; icon: LucideIcon; run?: () => void; to?: string; hint: string }> = [
    { id: "content", label: tr("Inhalt"), icon: PenSquare, hint: tr("Fragen, Seiten, Endseiten"), run: () => (setArea("content"), setMode("edit"), (selection?.kind === "design" || selection?.kind === "automations") && select(null)) },
    { id: "logic", label: tr("Logik"), icon: GitBranch, hint: tr("Bedingungen und Sprünge mit Testantworten prüfen"), run: () => (setArea("logic"), setMode("edit"), select(null)) },
    { id: "design", label: tr("Design"), icon: Palette, hint: tr("Farben, Schrift, Markenpaket"), run: () => (setArea("content"), select({ kind: "design" })) },
    ...(canConnect ? [{ id: "connect", label: tr("Verbinden"), icon: Plug, hint: tr("E-Mails, Webhooks, Tabellen und CRM"), run: () => (setArea("content"), select({ kind: "automations" })) }] : []),
    { id: "responses", label: tr("Antworten"), icon: BarChart3, hint: tr("Auswertung und Einzelantworten"), to: `/forms/${formId}/antworten` },
  ];
  const jumpToBlock = (id: string) => {
    setArea("content");
    setMode("edit");
    select({ kind: "block", id });
    setTimeout(() => document.querySelector(`[data-block-id="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
  };

  const toggleOpen = async () => {
    const status = form.status === "live" ? "closed" : "live";
    if (status === "closed" && !window.confirm(uiText("Formular schließen? Es nimmt dann keine Antworten mehr an – du kannst es jederzeit wieder öffnen."))) return;
    await api.updateForm(formId, { status });
    setForm({ ...form, status });
  };

  return (
    // Nur Formularfläche und Seitenleiste scrollen – nie die ganze Seite (auch nicht per scrollIntoView).
    <div className="relative flex h-full flex-col overflow-clip">
      {aiOpen && <AiCommand onClose={() => setAiOpen(false)} />}
      {savingTemplate && <SaveTemplateDialog formId={formId} title={form.title} onClose={() => setSavingTemplate(false)} />}
      {publishing && (
        <PublishDialog
          formId={formId}
          publicUrl={publicUrl}
          flush={saver.flush}
          onJump={jumpTo}
          onPublished={(r) => {
            setPublishedDef(useEditor.getState().def);
            setForm((f) => (f ? { ...f, status: "live", publishedVersionId: r.versionId } : f));
          }}
          onClose={() => setPublishing(false)}
        />
      )}
      <header className="flex min-h-14 md:relative md:z-40 shrink-0 items-center gap-1.5 border-b border-line bg-paper px-2 py-1.5 sm:gap-2 sm:px-3">
        <Link to="/" className="icon-btn shrink-0" aria-label={tr("Zurück zur Übersicht")}>
          <ArrowLeft size={18} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <h1 className="truncate font-bold">{def.title || tr("Ohne Titel")}</h1>
            <SaveIndicator state={save} />
          </div>
          {save === "error" ? (
            <p className="flex flex-wrap items-center gap-x-2 text-xs" role="alert">
              <span className="text-danger" title={saveError ?? undefined}>
                {tr("Nicht gespeichert")}<span className="hidden sm:inline">: {saveError}</span>
              </span>
              <button className="font-semibold text-danger underline" onClick={() => void saver.retry()}>
                <span className="sm:hidden">{tr("Erneut")}</span>
                <span className="hidden sm:inline">{tr("Erneut versuchen")}</span>
              </button>
            </p>
          ) : save === "conflict" ? (
            <p className="flex flex-wrap items-center gap-x-2 text-xs" role="alert">
              <span className="text-danger">{saveError}</span>
              <button className="font-semibold underline" onClick={() => void reloadFromServer()}>
                {tr("Neueren Stand laden")}
              </button>
              <button className="font-semibold underline" onClick={() => void saver.overwrite()}>
                {tr("Meine Fassung behalten")}
              </button>
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {/* Ab großer Breite: alle Werkzeuge direkt; darunter im Menü „Mehr“. */}
          <div className="hidden items-center gap-1 lg:flex">
            <button className="icon-btn" aria-label={tr("Rückgängig (Strg+Z)")} title={tr("Rückgängig (Strg+Z)")} disabled={past.length === 0} onClick={undo}>
              <Undo2 size={16} />
            </button>
            <button className="icon-btn" aria-label={tr("Wiederholen (Strg+Umschalt+Z)")} title={tr("Wiederholen")} disabled={future.length === 0} onClick={redo}>
              <Redo2 size={16} />
            </button>
            <span className="mx-1 h-6 w-px bg-line" aria-hidden="true" />
          </div>
          <div className="flex rounded-lg bg-desk p-0.5" role="group" aria-label={tr("Ansicht")}>
            <button className={`btn h-8 px-2 xl:px-3 ${mode === "edit" ? "bg-paper shadow-sm" : "text-mute"}`} title={tr("Bearbeiten")} aria-pressed={mode === "edit"} onClick={() => setMode("edit")}>
              <PenSquare size={15} aria-hidden="true" /> <span className="sr-only xl:not-sr-only">{tr("Bearbeiten")}</span>
            </button>
            <button className={`btn h-8 px-2 xl:px-3 ${mode === "preview" ? "bg-paper shadow-sm" : "text-mute"}`} title={tr("Vorschau")} aria-pressed={mode === "preview"} onClick={() => setMode("preview")}>
              <Eye size={15} aria-hidden="true" /> <span className="sr-only xl:not-sr-only">{tr("Vorschau")}</span>
            </button>
          </div>

          {(errors.length > 0 || warnings.length > 0) && (
            <div className="relative">
              <button
                ref={issuesBtn}
                className={`btn h-8 px-2 sm:px-3 ${errors.length ? "bg-danger-tint text-danger" : "bg-warn-tint text-warn"}`}
                aria-expanded={showIssues}
                aria-label={errors.length ? errors.length + " " + (errors.length === 1 ? uiText("Fehler") : (uiRegion() === "en-GB" ? "Errors" : uiText("Fehler"))) : warnings.length + " " + (warnings.length === 1 ? tr("Hinweis") : tr("Hinweise"))}
                onClick={() => setShowIssues((s) => !s)}
              >
                <AlertCircle size={15} aria-hidden="true" /> <span aria-hidden="true">{errors.length || warnings.length}</span>
                <span className="hidden sm:inline" aria-hidden="true">
                  {errors.length ? (" " + (errors.length === 1 ? uiText("Fehler") : (uiRegion() === "en-GB" ? "Errors" : uiText("Fehler")))) : (" " + (warnings.length === 1 ? tr("Hinweis") : tr("Hinweise")))}
                </span>
              </button>
              {showIssues &&
                // Über allem (Portal, feste Position unter dem Knopf) – sonst verdecken Bereichsleiste oder Banner die ersten Einträge.
                createPortal(
                <ul
                  className="fixed inset-x-2 z-50 max-h-[70vh] overflow-auto rounded-lg border border-line bg-paper p-1 shadow-xl sm:inset-x-auto sm:max-h-96 sm:w-96"
                  style={issuesPos(issuesBtn.current)}
                >
                  {[...errors, ...warnings].map((issue, i) => (
                    <li key={i}>
                      <button
                        className="flex w-full gap-2 rounded-md p-2 text-left text-sm hover:bg-desk"
                        onClick={() => {
                          setShowIssues(false);
                          jumpTo(issue);
                        }}
                      >
                        <span className={`mt-1 size-2 shrink-0 rounded-full ${issue.severity === "error" ? "bg-danger" : "bg-warn"}`} aria-hidden="true" />
                        {issue.message}
                      </button>
                    </li>
                  ))}
                </ul>,
                document.body,
              )}
            </div>
          )}
          {form.status !== "draft" && (
            <div className="hidden items-center gap-1 lg:flex">
              <button className="icon-btn" aria-label={tr("Öffentlichen Link kopieren")} title={publicUrl} onClick={copyLink}>
                <Copy size={16} />
              </button>
            </div>
          )}
          <MoreMenu
            items={[
              { label: tr("Rückgängig"), icon: <Undo2 size={16} />, run: undo, disabled: past.length === 0 },
              { label: tr("Wiederholen"), icon: <Redo2 size={16} />, run: redo, disabled: future.length === 0 },
              ...tools.map((t) => ({ label: t.label, icon: t.icon, run: t.to ? () => navigate(t.to!) : t.run! })),
              ...(form.status !== "draft"
                ? [
                    { label: tr("Öffentlichen Link kopieren"), icon: <Copy size={16} />, run: copyLink },
                  ]
                : []),
            ]}
          />
          {form.publishedVersionId && pending && (
            <button
              className="btn-primary h-8 px-2 sm:px-3"
              disabled={publishing}
              onClick={publish}
              aria-label={tr("Änderungen veröffentlichen")}
              title={errors.length ? tr("Zuerst die Fehler beheben – der Prüfdialog zeigt, wo") : tr("Änderungen veröffentlichen")}
            >
              <Upload size={15} aria-hidden="true" />
              <span className="hidden sm:inline xl:hidden">{tr("Veröffentlichen")}</span>
              <span className="hidden xl:inline">{tr("Änderungen veröffentlichen")}</span>
            </button>
          )}
          <span className="mx-0.5 hidden h-6 w-px bg-line sm:block" aria-hidden="true" />
          {form.status === "draft" ? (
            // Noch nie veröffentlicht: ein klarer Knopf statt Offen/Geschlossen.
            <button className="btn-primary h-8 px-2.5 sm:px-3" disabled={publishing} onClick={publish} title={errors.length ? tr("Zuerst die Fehler beheben – der Prüfdialog zeigt, wo") : undefined}>
              <Upload size={15} aria-hidden="true" /> {tr("Veröffentlichen")}</button>
          ) : (
            <OpenClosedToggle open={form.status === "live"} onChange={(open) => open !== (form.status === "live") && void toggleOpen()} />
          )}
        </div>
      </header>

      <nav
        ref={areasRef}
        onScroll={updateAreaFade}
        aria-label={tr("Bereiche des Editors")}
        className={`flex shrink-0 items-center gap-1 overflow-x-auto md:relative md:z-20 border-b border-line bg-paper px-2 sm:px-3 ${areaFade.right ? "fade-r" : ""} ${areaFade.left ? "fade-l" : ""}`}
      >
        <EditorLanguagePicker />
        {areas.map((a) => {
          const Icon = a.icon;
          const cls = `flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-2.5 text-sm font-semibold ${current === a.id && !a.to ? "border-fobu text-ink" : "border-transparent text-mute hover:text-ink"}`;
          return a.to ? (
            <Link key={a.id} to={a.to} className={cls} title={a.hint}>
              <Icon size={15} aria-hidden="true" /> {a.label}
            </Link>
          ) : (
            <button key={a.id} className={cls} aria-current={current === a.id ? "page" : undefined} title={a.hint} onClick={a.run}>
              <Icon size={15} aria-hidden="true" /> {a.label}
            </button>
          );
        })}
        {area === "content" && mode === "edit" && (
          <button className={`ml-auto hidden h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm lg:flex ${outline ? "bg-fobu-tint text-fobu-deep" : "text-mute hover:text-ink"}`} aria-pressed={outline} onClick={toggleOutline}>
            <ListTree size={15} aria-hidden="true" /> {uiText("Übersicht")}
          </button>
        )}
      </nav>

      {backup && (
        <div role="alert" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-warn-tint px-4 py-2 text-sm text-ink">
          <span>
            {uiText("Nicht gespeicherte Änderungen vom")} {new Date(backup.at).toLocaleString(uiRegion(), { dateStyle: "short", timeStyle: "short" })} {uiText("gefunden")}
            {backup.revision !== form.revision ? (" " + uiText("– das Formular wurde seitdem anderweitig geändert; Wiederherstellen ersetzt diesen neueren Stand")) : ""}.
          </span>
          <button
            className="font-semibold underline"
            onClick={() => {
              useEditor.setState({ def: backup.def, dirty: true, past: [], future: [], selection: null });
              setBackup(null);
            }}
          >
            {tr("Wiederherstellen")}
          </button>
          <button
            className="text-xs underline"
            onClick={() => {
              clearDraftBackup(formId);
              setBackup(null);
            }}
          >
            {tr("Verwerfen")}
          </button>
        </div>
      )}

      {connectNote && (
        <div role={connectNote.ok ? "status" : "alert"} className={`flex items-center justify-center gap-2 px-4 py-2 text-sm ${connectNote.ok ? "bg-fobu-tint text-fobu-deep" : "bg-danger-tint text-danger"}`}>
          {connectNote.text}
          <button className="ml-2 text-xs underline" onClick={() => setConnectNote(null)}>
            {tr("Ausblenden")}
          </button>
        </div>
      )}

      {notice && (
        <div role="status" className="flex items-center justify-center gap-2 bg-fobu-tint px-4 py-2 text-sm text-fobu-deep">
          <Check size={15} aria-hidden="true" /> {notice}
          {form.status === "live" && (
            <a className="font-semibold underline" href={publicUrl} target="_blank" rel="noreferrer">
              {publicUrl}
            </a>
          )}
          <button className="ml-2 text-xs underline" onClick={() => setNotice(null)}>
            {tr("Ausblenden")}
          </button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {outline && area === "content" && mode === "edit" && (
          <div className="hidden w-64 shrink-0 lg:block">
            <Outline />
          </div>
        )}
        <main className={`min-w-0 flex-1 overflow-y-auto ${selection && sheet ? "max-md:pb-[55vh]" : ""}`} onClick={(e) => e.target === e.currentTarget && select(null)}>
          {mode === "preview" ? <Preview def={def} testFormId={formId} /> : area === "logic" ? <LogicView onJump={jumpToBlock} /> : <Canvas />}
        </main>
        {selection && (
          /* Ab mittlerer Breite Seitenleiste; auf dem Smartphone Eigenschaften eines Elements als unteres Blatt
             (Formular bleibt darüber sichtbar), Design/Einstellungen/Teilen als ganze Fläche. */
          <div
            className={`z-30 shrink-0 bg-paper md:z-10 md:min-h-0 md:overflow-hidden max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:shadow-[0_-12px_30px_-12px_rgba(0,0,0,0.35)] md:w-[22rem] ${
              sheet ? "max-md:h-[55vh] max-md:rounded-t-xl max-md:overflow-hidden" : "max-md:top-0"
            }`}
          >
            {selection.kind === "share" ? (
              <SharePanel form={form} />
            ) : selection.kind === "translations" ? (
              <TranslationsPanel slug={form.slug} />
            ) : selection.kind === "history" ? (
              <VersionsPanel
                formId={formId}
                onRestored={(draft, revision) => {
                  load(draft);
                  setForm((f) => (f ? { ...f, draft, revision } : f));
                  setNotice(uiText("Ältere Version als Entwurf übernommen – online bleibt alles, bis du veröffentlichst."));
                  select({ kind: "history" });
                }}
              />
            ) : (
              <Inspector formId={formId} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Menü „Mehr“ für schmale Bildschirme: alle Werkzeuge mit Beschriftung. */
function MoreMenu({ items }: { items: Array<{ label: string; icon: React.ReactNode; run: () => void; disabled?: boolean }> }) {
  const tr = useEditorText();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} className="btn h-8 px-2 text-sm text-ink-soft hover:bg-black/5 sm:px-2.5" aria-haspopup="menu" aria-expanded={open} aria-label={tr("Mehr Werkzeuge")} title={tr("Mehr Werkzeuge")} onClick={() => setOpen((v) => !v)}>
        {/* Auf dem Smartphone nur das Symbol – der Titel bekommt mehr Platz. */}
        <MoreHorizontal size={17} className="sm:hidden" aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">{tr("Mehr")}</span>
        <ChevronDown size={14} className="hidden sm:block" aria-hidden="true" />
      </button>
      {open && (
        <Floating anchor={btn.current} onClose={() => setOpen(false)} role="menu" label={tr("Mehr Werkzeuge")} className="w-64">
          {items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              disabled={it.disabled}
              className="flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-sm hover:bg-black/5 disabled:opacity-40"
              onClick={() => {
                setOpen(false);
                it.run();
              }}
            >
              <span aria-hidden="true" className="text-mute">
                {it.icon}
              </span>
              {it.label}
            </button>
          ))}
        </Floating>
      )}
    </>
  );
}

/** Speicherstand als Symbol neben dem Titel; Text für Screenreader und als Tooltip. */
function SaveIndicator({ state }: { state: string }) {
  const tr = useEditorText();
  const [Icon, text, cls] =
    state === "saving"
      ? [LoaderCircle, tr("Speichert …"), "animate-spin text-mute"]
      : state === "dirty"
        ? [CloudUpload, tr("Ungespeicherte Änderungen"), "text-mute"]
        : state === "error" || state === "conflict"
          ? [CloudAlert, tr("Nicht gespeichert"), "text-danger"]
          : [CloudCheck, tr("Alle Änderungen gespeichert"), "text-fobu"];
  return (
    <span className="inline-flex shrink-0 items-center" role="status" aria-live="polite" title={text}>
      <Icon size={16} className={cls} aria-hidden="true" />
      <span className="sr-only">{text}</span>
    </span>
  );
}

/**
 * Offen / Geschlossen am Ende der Kopfleiste – gleiche Bauart wie Bearbeiten/Vorschau.
 * Der aktive Zustand ist immer beschriftet; die andere Seite erst ab mittlerer Breite (auf dem Smartphone nur das Tür-Symbol).
 */
function OpenClosedToggle({ open, onChange }: { open: boolean; onChange: (open: boolean) => void }) {
  const tr = useEditorText();
  const item = (value: boolean, Icon: LucideIcon, label: string, hint: string) => {
    const active = open === value;
    return (
      <button
        className={`btn h-8 px-2 lg:px-3 ${active ? (value ? "bg-paper text-fobu-deep shadow-sm" : "bg-paper text-warn shadow-sm") : "text-mute"}`}
        aria-pressed={active}
        title={hint}
        onClick={() => onChange(value)}
      >
        <Icon size={15} aria-hidden="true" /> <span className={active ? "" : "sr-only lg:not-sr-only"}>{label}</span>
      </button>
    );
  };
  return (
    <div className="flex shrink-0 rounded-lg bg-desk p-0.5" role="group" aria-label={tr("Antworten annehmen")}>
      {item(true, DoorOpen, tr("Offen"), open ? tr("Offen – nimmt Antworten an") : tr("Wieder öffnen – nimmt dann wieder Antworten an"))}
      {item(false, DoorClosed, tr("Geschlossen"), open ? tr("Schließen – keine neuen Antworten mehr") : tr("Geschlossen – nimmt keine Antworten an"))}
    </div>
  );
}

/** Weicht der Entwurf vom veröffentlichten Stand ab? (Unbekannt = ja, damit Veröffentlichen nie fehlt.) */
function usePendingChanges(def: FormDefinition | null, published: FormDefinition | null | undefined) {
  const [pending, setPending] = useState(true);
  useEffect(() => {
    if (!def || !published) return setPending(true);
    // Etwas verzögert vergleichen – nicht bei jedem Tastendruck.
    const t = setTimeout(() => setPending(stable(def) !== stable(published)), 250);
    return () => clearTimeout(t);
  }, [def, published]);
  return pending;
}

function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
}
