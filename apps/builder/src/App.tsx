import { uiText } from "./lib/editorLanguage";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { api, ApiError, type Me } from "./lib/api";
import { usePath } from "./lib/router";
import { setBranding } from "./lib/branding";
const EditorPage = lazy(() => import("./pages/EditorPage").then((m) => ({ default: m.EditorPage })));
import { FormsPage } from "./pages/FormsPage";
import { LoginPage } from "./pages/LoginPage";
const ResponsesPage = lazy(() => import("./pages/ResponsesPage").then((m) => ({ default: m.ResponsesPage })));
const AcceptInvitePage = lazy(() => import("./pages/AcceptInvitePage").then((m) => ({ default: m.AcceptInvitePage })));
const AccountPage = lazy(() => import("./pages/AccountPage").then((m) => ({ default: m.AccountPage })));
import type { AdminTab } from "./pages/AdminPage";
const AdminPage = lazy(() => import("./pages/AdminPage").then((m) => ({ default: m.AdminPage })));
const PasswordResetPage = lazy(() => import("./pages/PasswordResetPage").then((m) => ({ default: m.PasswordResetPage })));
const AssetsPage = lazy(() => import("./pages/AssetsPage").then((m) => ({ default: m.AssetsPage })));
const LibraryPage = lazy(() => import("./pages/LibraryPage").then((m) => ({ default: m.LibraryPage })));
const MyApprovalsPage = lazy(() => import("./pages/MyApprovalsPage").then((m) => ({ default: m.MyApprovalsPage })));
const CheckinPage = lazy(() => import("./pages/CheckinPage").then((m) => ({ default: m.CheckinPage })));
const ScanPage = lazy(() => import("./pages/ScanPage").then((m) => ({ default: m.ScanPage })));
const LivePage = lazy(() => import("./pages/LivePage").then((m) => ({ default: m.LivePage })));
const RecipientsPage = lazy(() => import("./pages/RecipientsPage").then((m) => ({ default: m.RecipientsPage })));
const InvitationsPage = lazy(() => import("./pages/InvitationsPage").then((m) => ({ default: m.InvitationsPage })));
import { LoadError } from "./components/LoadError";

/** Seiten werden erst bei Bedarf geladen – die Übersicht startet so mit deutlich weniger JavaScript. */
export function App() {
  return (
    <Suspense fallback={<div className="h-full" aria-busy="true" />}>
      <Routes />
    </Suspense>
  );
}

function Routes() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [bootError, setBootError] = useState<string | null>(null);
  const path = usePath();

  const refresh = useCallback(() => {
    setBootError(null);
    api.me().then(
      (m) => {
        setMe(m);
        api.instance().then(setBranding, () => {});
      },
      // Nur 401 heißt „nicht angemeldet“. Offline oder Serverfehler dürfen nicht zur Anmeldeseite führen.
      (e) => {
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) setMe(null);
        else setBootError(e instanceof ApiError ? e.message : uiText("Fobu ist gerade nicht erreichbar."));
      },
    );
  }, []);
  useEffect(refresh, [refresh]);
  // Erscheinungsbild schon auf der Anmeldeseite
  useEffect(() => {
    fetch("/api/v1/public/instance")
      .then((r) => (r.ok ? r.json() : null))
      .then((i) => i && setBranding(i))
      .catch(() => {});
  }, []);

  if (path === "/einladung") return <AcceptInvitePage onDone={refresh} />;
  if (path === "/passwort") return <PasswordResetPage onDone={refresh} />;
  if (me === undefined && bootError) return <LoadError message={bootError} onRetry={refresh} />;
  if (me === undefined) return <div className="h-full" aria-busy="true" />;
  if (me === null) return <LoginPage onLoggedIn={refresh} />;

  const editor = /^\/forms\/([a-z0-9]+)$/.exec(path);
  const responses = /^\/forms\/([a-z0-9]+)\/antworten$/.exec(path);
  if (editor) return <EditorPage formId={editor[1]!} />;
  if (responses) return <ResponsesPage formId={responses[1]!} />;
  const checkin = /^\/forms\/([a-z0-9]+)\/checkin$/.exec(path);
  if (checkin) return <CheckinPage formId={checkin[1]!} />;
  const live = /^\/forms\/([a-z0-9]+)\/live$/.exec(path);
  if (live) return <LivePage formId={live[1]!} />;
  const invites = /^\/forms\/([a-z0-9]+)\/einladungen$/.exec(path);
  if (invites) return <InvitationsPage formId={invites[1]!} />;
  const scan = /^\/c\/([A-Za-z0-9]{10})$/.exec(path);
  if (scan) return <ScanPage key={scan[1]} code={scan[1]!.toUpperCase()} />;
  if (path === "/konto" || path === "/team") return <AccountPage me={me} />;
  if (path === "/dateien") return <AssetsPage />;
  if (path === "/bibliothek") return <LibraryPage />;
  if (path === "/empfaenger") return <RecipientsPage />;
  if (path === "/freigaben") return <MyApprovalsPage />;
  const adminTab = /^\/admin(?:\/([a-z]+))?$/.exec(path);
  if (adminTab && me.role === "admin") return <AdminPage me={me} tab={(adminTab[1] as AdminTab) ?? "benutzer"} />;
  // Alte Adressen
  if (me.role === "admin" && (path === "/system" || path === "/datenschutz")) return <AdminPage me={me} tab={path.slice(1) as AdminTab} />;
  return <FormsPage me={me} onLogout={() => setMe(null)} />;
}
