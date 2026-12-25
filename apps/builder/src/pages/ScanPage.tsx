import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, AlertTriangle, ListChecks, Undo2 } from "lucide-react";
import { api, ApiError, type Attendee } from "../lib/api";
import { Link } from "../lib/router";

const time = (iso: string) => new Date(iso).toLocaleTimeString(uiRegion(), { hour: "2-digit", minute: "2-digit" });

/**
 * Landeseite eines gescannten Tickets (Handy-Kamera → Link → hier).
 * Checkt automatisch ein – so reicht am Eingang ein Scan pro Person.
 */
export function ScanPage({ code }: { code: string }) {
  const [data, setData] = useState<(Attendee & { formId: string; formTitle: string }) | null>(null);
  /** new = gerade eingecheckt, again = war schon eingecheckt, undone = zurückgenommen, waitlist = wartet auf Bestätigung */
  const [result, setResult] = useState<"new" | "again" | "undone" | "waitlist" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const checkIn = async (a: Attendee & { formId: string; formTitle: string }, allowWaitlist = false) => {
    setBusy(true);
    try {
      const r = await api.checkin(code, true, allowWaitlist);
      setData({ ...a, checkedInAt: r.checkedInAt });
      setResult(r.alreadyCheckedIn ? "again" : "new");
      navigator.vibrate?.(r.alreadyCheckedIn ? [80, 60, 80] : 60);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Der Check-in konnte nicht gespeichert werden."));
    } finally {
      setBusy(false);
    }
  };

  const ran = useRef(false);
  useEffect(() => {
    // Nur einmal einchecken (React StrictMode ruft Effekte in der Entwicklung doppelt auf).
    if (ran.current) return;
    ran.current = true;
    (async () => {
      try {
        const a = await api.checkinLookup(code);
        if (a.status === "cancelled") return setData(a);
        // Warteliste: nicht automatisch einchecken, sondern bewusst bestätigen lassen.
        if (a.status === "waitlist" && !a.checkedInAt) {
          setData(a);
          setResult("waitlist");
          navigator.vibrate?.([80, 60, 80]);
          return;
        }
        await checkIn(a);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : uiText("Der Code konnte nicht geprüft werden."));
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  const undo = async () => {
    if (!data) return;
    setBusy(true);
    try {
      await api.checkin(code, false);
      setData({ ...data, checkedInAt: null });
      setResult("undone");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : uiText("Zurücknehmen fehlgeschlagen."));
    } finally {
      setBusy(false);
    }
  };

  const tone =
    error || data?.status === "cancelled" ? "bg-danger" : result === "undone" ? "bg-[#4b5563]" : result === "again" || result === "waitlist" || data?.status === "waitlist" ? "bg-warn" : "bg-fobu";

  return (
    <main className="flex min-h-full flex-col">
      <div className={`${tone} px-6 py-10 text-center text-white`} role="status" aria-live="assertive">
        {error ? (
          <>
            <AlertTriangle size={56} className="mx-auto" aria-hidden="true" />
            <p className="mt-3 text-2xl font-bold">{data ? uiText("Nicht gespeichert") : uiText("Unbekannter Code")}</p>
            <p className="mt-1 opacity-90">{error}</p>
          </>
        ) : !data ? (
          <p className="text-xl">{uiText("Wird geprüft …")}</p>
        ) : data.status === "cancelled" ? (
          <>
            <AlertTriangle size={56} className="mx-auto" aria-hidden="true" />
            <p className="mt-3 text-2xl font-bold">{uiText("Storniert")}</p>
            <p className="mt-1 text-lg">{data.name}</p>
          </>
        ) : result === "waitlist" ? (
          <>
            <AlertTriangle size={56} className="mx-auto" aria-hidden="true" />
            <p className="mt-3 text-3xl font-bold">{data.name}</p>
            <p className="mt-1 text-lg">{uiText("Steht auf der Warteliste – nicht eingecheckt")}</p>
          </>
        ) : result === "undone" ? (
          <>
            <Undo2 size={56} className="mx-auto" aria-hidden="true" />
            <p className="mt-3 text-3xl font-bold">{data.name}</p>
            <p className="mt-1 text-lg">{uiText("Check-in zurückgenommen")}</p>
          </>
        ) : (
          <>
            {result === "again" ? <AlertTriangle size={56} className="mx-auto" aria-hidden="true" /> : <CheckCircle2 size={56} className="mx-auto" aria-hidden="true" />}
            <p className="mt-3 text-3xl font-bold">{data.name}</p>
            <p className="mt-1 text-lg">
              {result === "again" ? uiText("Schon eingecheckt um {0}", time(data.checkedInAt!)) : uiText("Eingecheckt")}
              {data.status === "waitlist" && (" " + uiText("· Warteliste (bestätigt)"))}
            </p>
          </>
        )}
      </div>
      {data && (
        <div className="mx-auto w-full max-w-md space-y-4 p-6">
          <p className="text-sm text-mute">{data.formTitle}</p>
          {data.options.length > 0 && (
            <ul className="space-y-1">
              {data.options.map((o) => (
                <li key={o} className="font-semibold">
                  {o}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Link to={`/forms/${data.formId}/checkin`} className="btn-primary">
              <ListChecks size={16} /> {uiText("Teilnehmerliste")}
            </Link>
            {data.status !== "cancelled" && data.checkedInAt && (
              <button className="btn-outline" disabled={busy} onClick={() => void undo()}>
                <Undo2 size={16} /> {uiText("Rückgängig")}
              </button>
            )}
            {data.status !== "cancelled" && !data.checkedInAt && (result === "undone" || result === "waitlist") && (
              <button className="btn-outline" disabled={busy} onClick={() => void checkIn(data, data.status === "waitlist")}>
                <CheckCircle2 size={16} /> {data.status === "waitlist" ? uiText("Trotzdem einchecken (wird protokolliert)") : uiText("Erneut einchecken")}
              </button>
            )}
          </div>
          <p className="text-sm text-mute">{uiText("Nächstes Ticket einfach mit der Handykamera scannen.")}</p>
        </div>
      )}
    </main>
  );
}
