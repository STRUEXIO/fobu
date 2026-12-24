import { useEffect, useState } from "react";

const BASE = "/app";

/**
 * Wächter vor einem Seitenwechsel (z. B. Editor: ausstehende Änderungen erst speichern).
 * Liefert `false`, wenn die Navigation abgebrochen werden soll.
 */
type NavigationGuard = () => boolean | Promise<boolean>;
let guard: NavigationGuard | null = null;

/** Registriert einen Wächter; Rückgabe entfernt ihn wieder. */
export function setNavigationGuard(fn: NavigationGuard): () => void {
  guard = fn;
  return () => {
    if (guard === fn) guard = null;
  };
}

/*
 * Jeder Eintrag im Verlauf trägt seine Position (idx). Bei Browser-Zurück/-Vor bleibt die bisherige Seite
 * stehen, bis der Wächter zustimmt (z. B. erst gespeichert ist). Lehnt er ab, kommt die Adresse der
 * bisherigen Seite als neuer Eintrag zurück. Bewusst ohne history.go(): das bringt WebKit aus dem Tritt.
 */
const CHANGE = "fobu:navigate";
const idxOf = (state: unknown) => (state && typeof state === "object" && typeof (state as { idx?: unknown }).idx === "number" ? (state as { idx: number }).idx : null);
const readPath = () => location.pathname.replace(/^\/app/, "") || "/";
let current = 0;
let committedPath = "";
let pending = false;

function commit() {
  committedPath = readPath();
  window.dispatchEvent(new Event(CHANGE));
}

if (typeof window !== "undefined") {
  current = idxOf(history.state) ?? 0;
  if (idxOf(history.state) === null) history.replaceState({ ...(history.state ?? {}), idx: current }, "");
  committedPath = readPath();
  window.addEventListener("popstate", () => {
    if (pending) return; // Während der Wächter arbeitet, weitere Sprünge abwarten.
    const idx = idxOf(history.state) ?? current;
    const g = guard;
    const ok = !g || readPath() === committedPath ? true : g();
    const accept = () => {
      current = idx;
      commit();
    };
    if (ok === true) return accept();
    const back = committedPath;
    const refuse = () => {
      current = idx + 1;
      history.pushState({ idx: current }, "", BASE + back);
    };
    if (ok === false) return refuse();
    pending = true;
    void ok.then(
      (v) => {
        pending = false;
        if (v) accept();
        else refuse();
      },
      () => {
        pending = false;
        accept();
      },
    );
  });
}

function go(path: string) {
  current += 1;
  history.pushState({ idx: current }, "", BASE + path);
  commit();
}

/** Winziger Router auf der History-API – drei Ansichten brauchen keine Bibliothek. */
export function navigate(path: string) {
  const g = guard;
  if (!g) return go(path);
  const ok = g();
  if (ok === true) return go(path);
  if (ok === false) return;
  void ok.then((v) => v && go(path), () => go(path));
}

export function usePath(): string {
  const [path, setPath] = useState(readPath);
  useEffect(() => {
    const on = () => setPath(readPath());
    window.addEventListener(CHANGE, on);
    return () => window.removeEventListener(CHANGE, on);
  }, []);
  return path;
}

export function Link({ to, children, ...rest }: { to: string; children: React.ReactNode } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  return (
    <a
      {...rest}
      href={BASE + to}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}
