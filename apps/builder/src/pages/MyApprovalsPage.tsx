import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useState } from "react";
import { ArrowLeft, Stamp } from "lucide-react";
import { api, ApiError, type MyApproval } from "../lib/api";
import { Link } from "../lib/router";
import { LoadError } from "../components/LoadError";
import { APPROVAL } from "../components/Approvals";

const fmt = { format: (value: Date | number) => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "medium", timeStyle: "short" }).format(value) };
const fmtDay = { format: (value: Date | number) => new Intl.DateTimeFormat(uiRegion(), { dateStyle: "medium" }).format(value) };

/** Alle offenen Freigaben, bei denen ich im aktuellen Schritt eingetragen bin. */
export function MyApprovalsPage() {
  const [items, setItems] = useState<MyApproval[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => {
    setError(null);
    api.myApprovals().then(setItems, (e) => setError(e instanceof ApiError ? e.message : uiText("Freigaben konnten nicht geladen werden.")));
  };
  useEffect(load, []);
  return (
    <div className="min-h-full">
      <header className="flex h-14 items-center gap-3 border-b border-line bg-paper px-3">
        <Link to="/" className="icon-btn" aria-label={uiText("Zur Formularübersicht")}>
          <ArrowLeft size={18} />
        </Link>
        <Stamp size={18} className="text-fobu" aria-hidden="true" />
        <h1 className="font-bold">{uiText("Meine Freigaben")}</h1>
      </header>
      <main className="mx-auto max-w-4xl space-y-3 px-5 py-6">
        {error && <LoadError message={error} onRetry={load} />}
        {items && items.length === 0 && <p className="text-mute">{uiText("Nichts offen – keine Freigabe wartet auf dich.")}</p>}
        {items && items.length > 0 && (
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)]">
            {items.map((i) => (
              <li key={i.submissionId}>
                <Link to={`/forms/${i.formId}/antworten?open=${i.submissionId}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-fobu-tint/40">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{i.formTitle}</span>
                    <span className="block text-xs text-mute">
                      {uiText("eingegangen")} {fmt.format(new Date(i.createdAt))}
                      {i.stepName ? (" " + uiText("· Schritt „{0}“", i.stepName)) : ""}
                    </span>
                  </span>
                  <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] font-semibold ${APPROVAL[i.status].cls}`}>{APPROVAL[i.status].label}</span>
                  {i.dueAt && <span className={`text-sm ${i.overdue ? "font-semibold text-danger" : "text-mute"}`}>{i.overdue ? (uiText("überfällig seit") + " ") : (uiText("bis") + " ")}{fmtDay.format(new Date(i.dueAt))}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
