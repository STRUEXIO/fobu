import { uiText, uiRegion } from "../lib/editorLanguage";
import { useEffect, useMemo, useRef, useState } from "react";
import { LoadError } from "../components/LoadError";
import { ArrowLeft, Camera, Check, Printer, Search, X } from "lucide-react";
import { api, ApiError, type Attendee, type FormDetail } from "../lib/api";
import { Link } from "../lib/router";

const time = (iso: string) => new Date(iso).toLocaleTimeString(uiRegion(), { hour: "2-digit", minute: "2-digit" });

/** Kamera-Scanner im Browser (Chrome/Android: BarcodeDetector). Sonst reicht die normale Handykamera. */
type Detector = { detect(src: CanvasImageSource): Promise<Array<{ rawValue: string }>> };
const detectorAvailable = typeof window !== "undefined" && "BarcodeDetector" in window;

function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let stream: MediaStream | null = null;
    let stop = false;
    let last = "";
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        video.current!.srcObject = stream;
        await video.current!.play();
        const det = new (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector({ formats: ["qr_code"] });
        while (!stop) {
          const found = await det.detect(video.current!).catch(() => []);
          const raw = found[0]?.rawValue ?? "";
          const code = /\/c\/([A-Za-z0-9]{10})\b/.exec(raw)?.[1] ?? (/^[A-Za-z0-9]{10}$/.test(raw) ? raw : "");
          if (code && code !== last) {
            last = code;
            onCode(code.toUpperCase());
          }
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        setErr(uiText("Kamera nicht verfügbar. Erlaube den Zugriff oder scanne mit der normalen Kamera-App."));
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <div className="relative overflow-hidden rounded-[var(--radius-card)] bg-black">
      <video ref={video} className="aspect-[4/3] w-full object-cover" muted playsInline aria-label={uiText("Kamerabild zum Scannen")} />
      <div className="pointer-events-none absolute inset-[18%] rounded-xl border-4 border-white/80" aria-hidden="true" />
      <button className="absolute right-2 top-2 grid size-10 place-items-center rounded-full bg-black/60 text-white" aria-label={uiText("Scanner schließen")} onClick={onClose}>
        <X size={18} />
      </button>
      {err && <p className="absolute inset-x-0 bottom-0 bg-danger p-3 text-sm text-white">{err}</p>}
    </div>
  );
}

export function CheckinPage({ formId }: { formId: string }) {
  const [form, setForm] = useState<FormDetail | null>(null);
  const [list, setList] = useState<Attendee[] | null>(null);
  const [q, setQ] = useState("");
  const [option, setOption] = useState("");
  const [scan, setScan] = useState(false);
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);

  const [loadError, setLoadError] = useState<string | null>(null);
  // Fehler beim (regelmäßigen) Nachladen sichtbar machen – die zuletzt geladene Liste bleibt stehen.
  const load = () =>
    api.attendees(formId).then(
      (l) => (setList(l), setLoadError(null)),
      (e) => setLoadError(e instanceof ApiError ? e.message : uiText("Teilnehmerliste konnte nicht geladen werden.")),
    );
  useEffect(() => {
    void api.form(formId).then(setForm, () => {});
    void load();
    // Mehrere Helfer*innen am Eingang: Liste regelmäßig auffrischen.
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [formId]);

  const active = useMemo(() => (list ?? []).filter((a) => a.status !== "cancelled"), [list]);
  const options = useMemo(() => [...new Set(active.flatMap((a) => a.options))].sort(), [active]);
  const shown = active.filter((a) => (!option || a.options.includes(option)) && (!q || `${a.name} ${a.code ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const checked = shown.filter((a) => a.checkedInAt).length;

  const toggle = async (a: Attendee) => {
    const next = !a.checkedInAt;
    const allowWaitlist = next && a.status === "waitlist";
    if (allowWaitlist && !window.confirm(uiText("{0} steht auf der Warteliste. Trotzdem einchecken? Das wird protokolliert.", a.name))) return;
    setList((l) => l?.map((x) => (x.id === a.id ? { ...x, checkedInAt: next ? new Date().toISOString() : null } : x)) ?? null);
    try {
      await api.setCheckin(formId, a.id, next, allowWaitlist);
    } catch (e) {
      setFlash({ ok: false, text: e instanceof ApiError ? `${a.name}: ${e.message}` : uiText("{0}: Check-in nicht gespeichert – bitte erneut versuchen.", a.name) });
      void load();
    }
  };

  const onScan = async (code: string) => {
    try {
      const a = await api.checkinLookup(code);
      if (a.formId !== formId) return setFlash({ ok: false, text: uiText("{0}: gehört zu „{1}“", a.name, a.formTitle) });
      if (a.status === "cancelled") return setFlash({ ok: false, text: uiText("{0}: Anmeldung storniert", a.name) });
      const allowWaitlist = a.status === "waitlist" && !a.checkedInAt;
      if (allowWaitlist && !window.confirm(uiText("{0} steht auf der Warteliste. Trotzdem einchecken? Das wird protokolliert.", a.name))) {
        return setFlash({ ok: false, text: uiText("{0}: Warteliste – nicht eingecheckt", a.name) });
      }
      const r = await api.checkin(code, true, allowWaitlist);
      setFlash({ ok: !r.alreadyCheckedIn, text: r.alreadyCheckedIn ? uiText("{0}: schon um {1} eingecheckt", a.name, time(r.checkedInAt!)) : uiText("{0} eingecheckt", a.name) });
      navigator.vibrate?.(r.alreadyCheckedIn ? [80, 60, 80] : 60);
      void load();
    } catch (e) {
      setFlash({ ok: false, text: e instanceof ApiError ? e.message : uiText("Code nicht erkannt") });
    }
  };

  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-line bg-paper px-3 print:hidden">
        <Link to={`/forms/${formId}/antworten`} className="icon-btn" aria-label={uiText("Zurück zu den Antworten")}>
          <ArrowLeft size={18} />
        </Link>
        <h1 className="min-w-0 flex-1 truncate font-bold">{uiText("Check-in ·")} {form?.draft.title ?? ""}</h1>
        <button className="btn-outline h-9" onClick={() => window.print()}>
          <Printer size={15} aria-hidden="true" /> <span className="sr-only sm:not-sr-only">{uiText("Liste drucken")}</span>
        </button>
      </header>
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-5">
        <h1 className="hidden text-xl font-bold print:block">
          {uiText("Teilnehmerliste:")} {form?.draft.title} {option && `– ${option}`}
        </h1>
        <div className="flex items-end justify-between gap-3 print:hidden">
          <div role="status">
            <div className="text-4xl font-bold tabular-nums">
              {checked}
              <span className="text-xl text-mute"> / {shown.length}</span>
            </div>
            <div className="text-sm text-mute">{uiText("eingecheckt")}</div>
          </div>
          {detectorAvailable && !scan && (
            <button className="btn-primary h-11" onClick={() => setScan(true)}>
              <Camera size={18} /> {uiText("Scannen")}
            </button>
          )}
        </div>
        {scan && <Scanner onCode={(c) => void onScan(c)} onClose={() => setScan(false)} />}
        {flash && (
          <p role="alert" className={`rounded-md p-3 font-semibold ${flash.ok ? "bg-fobu-tint text-fobu-deep" : "bg-warn-tint text-warn"}`}>
            {flash.text}
          </p>
        )}
        <div className="flex flex-wrap gap-2 print:hidden">
          <label className="relative min-w-48 flex-1">
            <span className="sr-only">{uiText("Suchen")}</span>
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute" aria-hidden="true" />
            <input className="input h-11 pl-9" placeholder={uiText("Name oder Code")} value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          {options.length > 0 && (
            <select className="input h-11 w-auto" aria-label={uiText("Termin / Option")} value={option} onChange={(e) => setOption(e.target.value)}>
              <option value="">{uiText("Alle Termine")}</option>
              {options.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          )}
        </div>
        {loadError && <LoadError compact message={list ? uiText("{0} Angezeigt wird der letzte Stand.", loadError) : loadError} onRetry={() => void load()} />}
        {!list ? (
          loadError ? null : <p className="text-mute">{uiText("Lädt …")}</p>
        ) : shown.length === 0 ? (
          <p className="text-mute">{uiText("Keine Anmeldungen gefunden.")}</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-[var(--radius-card)] bg-paper shadow-[var(--shadow-paper)] print:shadow-none">
            {shown.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-4 py-2.5">
                <button
                  className={`grid size-11 shrink-0 place-items-center rounded-full border-2 print:size-6 print:rounded-sm ${a.checkedInAt ? "border-fobu bg-fobu text-white" : "border-line-strong text-transparent"}`}
                  aria-pressed={!!a.checkedInAt}
                  aria-label={`${a.name} ${a.checkedInAt ? uiText("auschecken") : uiText("einchecken")}`}
                  onClick={() => void toggle(a)}
                >
                  <Check size={20} />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{a.name}</div>
                  <div className="truncate text-sm text-mute">
                    {a.options.join(" · ")}
                    {a.status === "waitlist" && <span className="ml-1 font-semibold text-warn">{uiText("Warteliste")}</span>}
                  </div>
                </div>
                <div className="shrink-0 text-right text-sm tabular-nums text-mute">{a.checkedInAt ? time(a.checkedInAt) : <span className="font-mono text-xs">{a.code}</span>}</div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
