import { uiText } from "../lib/editorLanguage";
import { useCallback, useEffect, useRef, useState } from "react";
import type { LintIssue } from "@fobu/engine";
import type { FormDefinition } from "@fobu/schema";
import { api, ApiError } from "../lib/api";
import { setNavigationGuard } from "../lib/router";
import { useEditor } from "../lib/store";

export type SaveState = "saved" | "saving" | "dirty" | "error" | "conflict";

const DEBOUNCE_MS = 700;

/**
 * Verlässliches Speichern des Entwurfs:
 * - immer nur ein Speichervorgang gleichzeitig (Warteschlange) – ein älterer Stand kann keinen neueren überholen,
 * - jede Speicherung nennt die Revision, auf der sie beruht; der Server lehnt veraltete Stände mit 409 ab,
 * - ausstehende Änderungen werden vor einem Seitenwechsel innerhalb der App gespeichert,
 * - Fehler bleiben sichtbar und lassen sich gezielt wiederholen,
 * - solange etwas aussteht, liegt eine Sicherung im Browser (wird beim nächsten Öffnen angeboten).
 */

const backupKey = (formId: string) => `fobu:draft-backup:${formId}`;

export interface DraftBackup {
  def: FormDefinition;
  /** Revision, auf der die Änderungen beruhen. */
  revision: number | null;
  at: string;
}

export function readDraftBackup(formId: string): DraftBackup | null {
  try {
    const raw = localStorage.getItem(backupKey(formId));
    return raw ? (JSON.parse(raw) as DraftBackup) : null;
  } catch {
    return null;
  }
}

export function clearDraftBackup(formId: string) {
  try {
    localStorage.removeItem(backupKey(formId));
  } catch {
    /* Speicher nicht verfügbar */
  }
}

function writeDraftBackup(formId: string, backup: DraftBackup) {
  try {
    localStorage.setItem(backupKey(formId), JSON.stringify(backup));
  } catch {
    /* voll oder gesperrt – Speichern auf dem Server bleibt maßgeblich */
  }
}
export function useDraftSaver(formId: string, initialRevision: number | null, onLint: (lint: LintIssue[]) => void) {
  const def = useEditor((s) => s.def);
  const dirty = useEditor((s) => s.dirty);
  const [state, setState] = useState<SaveState>("saved");
  const [error, setError] = useState<string | null>(null);

  const revision = useRef<number | null>(initialRevision);
  const chain = useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blocked = useRef(false);
  const onLintRef = useRef(onLint);
  onLintRef.current = onLint;

  // Neu geladen (Start oder „Neueren Stand laden“): Revision übernehmen, Konflikt aufheben.
  useEffect(() => {
    revision.current = initialRevision;
    blocked.current = false;
    setError(null);
    setState("saved");
  }, [initialRevision]);

  /** Ein Speichervorgang. „again“: während des Speicherns weitergetippt, neuerer Stand steht aus. */
  const runOnce = useCallback(async (): Promise<"done" | "again" | "failed"> => {
    const { def: snapshot, dirty: isDirty } = useEditor.getState();
    if (!snapshot || !isDirty) return "done";
    if (blocked.current) return "failed";
    setState("saving");
    try {
      const res = await api.saveDraft(formId, snapshot, revision.current ?? undefined);
      revision.current = res.revision;
      onLintRef.current(res.lint);
      setError(null);
      const current = useEditor.getState();
      if (current.def === snapshot) {
        current.markSaved();
        clearDraftBackup(formId);
        setState("saved");
        return "done";
      }
      // Während des Speicherns weitergetippt: der neuere Stand folgt sofort.
      setState("dirty");
      return "again";
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.body.conflict) {
        blocked.current = true;
        setState("conflict");
        setError(uiText("Das Formular wurde inzwischen in einem anderen Tab oder von einer anderen Person geändert."));
        return "failed";
      }
      setState("error");
      const issues = e instanceof ApiError ? (e.body.issues as Array<{ path: string; message: string }> | undefined) : undefined;
      setError(issues?.[0] ? `${issues[0].path}: ${issues[0].message}` : e instanceof ApiError ? e.message : uiText("Speichern fehlgeschlagen."));
      return "failed";
    }
  }, [formId]);

  /** Reiht einen Speichervorgang ein und speichert so lange nach, bis der aktuelle Stand gesichert ist. */
  const flush = useCallback((): Promise<boolean> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const next = chain.current.then(async () => {
      for (let i = 0; i < 10; i++) {
        const r = await runOnce();
        if (r === "done") return true;
        if (r === "failed") return false;
      }
      return !useEditor.getState().dirty;
    });
    chain.current = next.catch(() => false);
    return next;
  }, [runOnce]);

  const stateRef = useRef(state);
  stateRef.current = state;

  // Sicherung im Browser, solange Änderungen ausstehen (auch bei Konflikt oder Fehler).
  useEffect(() => {
    if (def && dirty) writeDraftBackup(formId, { def, revision: revision.current, at: new Date().toISOString() });
  }, [def, dirty, formId]);

  // Entprelltes Autosave nach Änderungen.
  useEffect(() => {
    if (!def || !dirty || blocked.current) return;
    if (stateRef.current !== "saving") setState("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      void flush();
    }, DEBOUNCE_MS);
  }, [def, dirty, flush]);

  // Seitenwechsel innerhalb der App: erst speichern. Schlägt das fehl, bewusst nachfragen.
  useEffect(
    () =>
      setNavigationGuard(() => {
        if (!useEditor.getState().dirty) return true;
        return flush().then(
          (ok) =>
            ok ||
            window.confirm(uiText("Deine letzten Änderungen konnten nicht gespeichert werden. Trotzdem verlassen? Eine Sicherung bleibt in diesem Browser und wird beim nächsten Öffnen angeboten.")),
        );
      }),
    [flush],
  );

  // Verlassen über Browser-Zurück o. Ä.: beim Abbau sofort speichern (die Anfrage läuft in der SPA weiter).
  useEffect(
    () => () => {
      if (useEditor.getState().dirty && !blocked.current) void flush();
    },
    [flush],
  );

  // Schließen/Neuladen des Tabs: Browser-Warnung, solange etwas aussteht.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (useEditor.getState().dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  /** Konflikt: eigene Fassung bewusst über den neueren Stand speichern. */
  const overwrite = useCallback(async () => {
    const fresh = await api.form(formId);
    revision.current = fresh.revision;
    blocked.current = false;
    return flush();
  }, [formId, flush]);

  const retry = useCallback(() => flush(), [flush]);

  return { state, error, flush, retry, overwrite };
}
