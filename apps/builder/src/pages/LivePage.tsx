import { uiText, uiRegion } from "../lib/editorLanguage";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Grid3x3,
  Maximize,
  MonitorUp,
  Play,
  QrCode,
  RotateCcw,
  Square,
  Trash2,
} from "lucide-react";
import { api, ApiError, type LiveView } from "../lib/api";
import { podiumPlaces, richTextPlain } from "@fobu/engine";

const plain = (s: string) => richTextPlain(s.replace(/\{\{[^}]*\}\}/g, "…"));
import "./live.css";

const COLORS = [
  "#2563EB",
  "#059669",
  "#D97706",
  "#7C3AED",
  "#E11D48",
  "#0891B2",
];

/**
 * Live-Abstimmung: Beamer-Ansicht (Vollbild, große Schrift, QR-Code) und Steuerung (Handy/Laptop).
 * Tasten am Beamer: → / Leertaste weiter, ← zurück, R auflösen bzw. aufdecken, H Ergebnisse aus-/einblenden, P verpixeln/freigeben, A alle Ergebnisse statt Siegertreppchen, F Vollbild, Q QR-Code.
 * Ergebnisse zeigen/verpixeln/ausblenden gilt für die ganze Runde und lässt sich am Beamer wie in der Steuerung umschalten.
 */
export function LivePage({ formId }: { formId: string }) {
  const remote =
    new URLSearchParams(location.search).get("view") === "steuerung";
  const [data, setData] = useState<LiveView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bigQr, setBigQr] = useState(false);
  const [idle, setIdle] = useState(false);
  /** Siegertreppchen aufgedeckt: stattdessen alle Ergebnisse zeigen (Taste A). */
  const [showAll, setShowAll] = useState(false);
  const autoRevealed = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.live(formId));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }, [formId]);

  const status = data?.state?.status;
  useEffect(() => {
    void load();
    const t = setInterval(
      () => !document.hidden && void load(),
      status === "question" ? 1000 : 2000,
    );
    return () => clearInterval(t);
  }, [load, status]);

  const sid = data?.session?.id;
  const act = useCallback(
    async (action: Parameters<typeof api.liveControl>[2], index?: number, view?: ResultsMode) => {
      if (!sid || busy) return;
      setBusy(true);
      try {
        await api.liveControl(formId, sid, action, index, view);
        await load();
      } catch (e) {
        setError(e instanceof ApiError ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [formId, sid, busy, load],
  );

  const start = async () => {
    setBusy(true);
    try {
      await api.liveStart(formId);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Quiz und Umfrage mit Zeitlimit: bei abgelaufener Zeit automatisch auflösen bzw. aufdecken (nur der Beamer, nicht die Steuerung).
  const st = data?.state;
  /** Ergebnisansicht (nur Umfrage – im Quiz regelt das Auflösen die Sichtbarkeit). */
  const view: ResultsMode | null = st && !st.quiz ? (st.resultsView ?? "show") : null;
  useEffect(() => setShowAll(false), [st?.sessionId, st?.index, st?.status]);
  useEffect(() => {
    if (
      remote ||
      !st ||
      st.status !== "question" ||
      st.remainingMs === null
    )
      return;
    const key = `${st.sessionId}:${st.index}`;
    if (autoRevealed.current === key) return;
    const t = setTimeout(() => {
      autoRevealed.current = key;
      void act("reveal");
    }, st.remainingMs + 600);
    return () => clearTimeout(t);
  }, [
    remote,
    st?.status,
    st?.index,
    st?.sessionId,
    st?.remainingMs === null,
    act,
  ]);

  // Tastatur
  useEffect(() => {
    if (remote) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input,textarea,select")) return;
      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
        e.preventDefault();
        void act("next");
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") void act("prev");
      else if (e.key.toLowerCase() === "r")
        void act(status === "reveal" ? "hide" : "reveal");
      else if (e.key.toLowerCase() === "a") setShowAll((a) => !a);
      else if (e.key.toLowerCase() === "h" && view) void act("view", undefined, view === "hide" ? "show" : "hide");
      else if (e.key.toLowerCase() === "p" && view) void act("view", undefined, view === "blur" ? "show" : "blur");
      else if (e.key.toLowerCase() === "q") setBigQr((q) => !q);
      else if (e.key.toLowerCase() === "f") void toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [remote, act, status, view]);

  // Bedienleiste am Beamer nach 3 s ohne Maus ausblenden
  useEffect(() => {
    if (remote) return;
    let t: ReturnType<typeof setTimeout>;
    const wake = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), 3000);
    };
    wake();
    window.addEventListener("mousemove", wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener("mousemove", wake);
    };
  }, [remote]);

  const joinUrl = data ? `${location.origin}/f/${data.slug}` : "";
  const qr = useMemo(() => {
    if (!joinUrl) return "";
    const q = qrcode(0, "M");
    q.addData(joinUrl);
    q.make();
    return q.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
  }, [joinUrl]);

  useEffect(() => {
    if (data)
      document.title = `${remote ? uiText("Steuerung") : uiText("Live")} · ${data.title}`;
  }, [data?.title, remote]);

  if (!data)
    return (
      <div className="lv-root lv-center">
        {error ? (
          <p className="lv-error">{error}</p>
        ) : (
          <p aria-busy="true">{uiText("Lädt …")}</p>
        )}
      </div>
    );

  if (!data.enabled || !data.published)
    return (
      <div className="lv-root lv-center">
        <div className="lv-panel">
          <h1>{uiText("Live-Abstimmung")}</h1>
          <p>
            {!data.enabled
              ? uiText("Für dieses Formular ist die Live-Abstimmung noch nicht eingeschaltet: im Editor unter Mehr › Einstellungen › Live-Abstimmung (Beamer).")
              : uiText("Bitte das Formular zuerst veröffentlichen.")}
          </p>
          <a className="lv-btn" href={`/app/forms/${formId}`}>
            {uiText("Zum Editor")}
          </a>
        </div>
      </div>
    );

  if (!data.session || !st)
    return (
      <StartScreen
        formId={formId}
        data={data}
        busy={busy}
        onStart={start}
        error={error}
      />
    );

  if (remote)
    return (
      <Remote
        formId={formId}
        data={data}
        act={act}
        busy={busy}
        reload={load}
        onStart={start}
      />
    );

  const host = joinUrl.replace(/^https?:\/\//, "");
  return (
    <div className={`lv-root lv-beamer${idle ? " is-idle" : ""}`}>
      <header className="lv-top">
        <div className="lv-brand">
          <span className="lv-live">LIVE</span>
          <span className="lv-title">{data.title}</span>
        </div>
        {st.status !== "lobby" && (
          <button
            type="button"
            className="lv-join"
            onClick={() => setBigQr(true)}
            title={uiText("QR-Code groß zeigen (Q)")}
          >
            <span
              className="lv-join-qr"
              dangerouslySetInnerHTML={{ __html: qr }}
            />
            <span>
              {uiText("Mitmachen:")} <b>{host}</b>
            </span>
          </button>
        )}
        <div className="lv-count" aria-live="polite">
          <b>{st.participants}</b> {uiText("dabei")}
        </div>
      </header>

      <main className="lv-stage">
        {st.status === "lobby" ? (
          <Lobby qr={qr} host={host} data={data} />
        ) : st.status === "ended" ? (
          <Ended data={data} />
        ) : data.question && data.results ? (
          <QuestionView data={data} showAll={showAll} />
        ) : (
          <p className="lv-muted">{uiText("Keine Frage ausgewählt.")}</p>
        )}
      </main>

      {bigQr && (
        <div
          className="lv-qrlayer"
          role="dialog"
          aria-label={uiText("QR-Code zum Mitmachen")}
          onClick={() => setBigQr(false)}
        >
          <div className="lv-qrbig" dangerouslySetInnerHTML={{ __html: qr }} />
          <p>{host}</p>
        </div>
      )}

      <nav className="lv-bar" aria-label={uiText("Steuerung")}>
        <a
          className="lv-icon"
          href={`/app/forms/${formId}`}
          title={uiText("Zurück zum Editor")}
        >
          <ArrowLeft size={18} aria-hidden="true" />
        </a>
        <button
          type="button"
          className="lv-icon"
          onClick={() => void act("prev")}
          disabled={busy || st.status === "lobby"}
          title={uiText("Zurück (←)")}
        >
          <ChevronLeft size={20} aria-hidden="true" />
        </button>
        <span className="lv-pos">
          {st.status === "lobby"
            ? uiText("Start")
            : st.status === "ended"
              ? uiText("Ende")
              : `${st.index + 1} / ${st.total}`}
        </span>
        <button
          type="button"
          className="lv-btn"
          onClick={() => void act("next")}
          disabled={busy || st.status === "ended"}
          title={uiText("Weiter (→ oder Leertaste)")}
        >
          {st.status === "lobby"
            ? uiText("Erste Frage")
            : st.index + 1 >= st.total
              ? uiText("Beenden")
              : uiText("Weiter")}{" "}
          <ChevronRight size={18} aria-hidden="true" />
        </button>
        {st.status !== "lobby" && st.status !== "ended" && (st.quiz || st.pacing === "presenter") && (
          <button
            type="button"
            className="lv-ghost"
            onClick={() => void act(st.status === "reveal" ? "hide" : "reveal")}
            title={st.quiz ? uiText("Auflösen (R)") : st.status === "reveal" ? uiText("Abstimmung wieder öffnen (R)") : uiText("Abstimmung schließen und Ergebnis zeigen (R)")}
          >
            {st.status === "reveal" ? (st.quiz ? uiText("Frage wieder öffnen") : uiText("Wieder öffnen")) : st.quiz ? uiText("Auflösen") : uiText("Aufdecken")}
          </button>
        )}
        {hasPodium(data) && (
          <button type="button" className="lv-ghost" onClick={() => setShowAll((a) => !a)} title={uiText("Siegertreppchen oder alle Ergebnisse (A)")}>
            {showAll ? uiText("Siegertreppchen") : uiText("Alle Ergebnisse")}
          </button>
        )}
        {view && st.status === "question" && (
          <ResultsSwitch value={view} busy={busy} onChange={(v) => void act("view", undefined, v)} />
        )}
        <span className="lv-spacer" />
        <button
          type="button"
          className="lv-icon"
          onClick={() => setBigQr((q) => !q)}
          title={uiText("QR-Code (Q)")}
        >
          <QrCode size={18} aria-hidden="true" />
        </button>
        <a
          className="lv-icon"
          href={`/app/forms/${formId}/live?view=steuerung`}
          target="fobu-steuerung"
          title={uiText("Steuerung in neuem Fenster (z. B. auf dem Handy)")}
        >
          <MonitorUp size={18} aria-hidden="true" />
        </a>
        <button
          type="button"
          className="lv-icon"
          onClick={() => void toggleFullscreen()}
          title={uiText("Vollbild (F)")}
        >
          <Maximize size={18} aria-hidden="true" />
        </button>
        {st.status === "ended" ? (
          <button
            type="button"
            className="lv-ghost"
            onClick={() => void start()}
            disabled={busy}
          >
            <RotateCcw size={16} aria-hidden="true" /> {uiText("Neue Runde")}
          </button>
        ) : (
          <button
            type="button"
            className="lv-ghost"
            onClick={() =>
              confirm(uiText("Live-Abstimmung beenden?")) && void act("end")
            }
            disabled={busy}
          >
            <Square size={14} aria-hidden="true" /> {uiText("Beenden")}
          </button>
        )}
      </nav>
      {error && (
        <p className="lv-toast" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    /* nicht unterstützt */
  }
}

function StartScreen({
  formId,
  data,
  busy,
  onStart,
  error,
}: {
  formId: string;
  data: LiveView;
  busy: boolean;
  onStart: () => void;
  error: string | null;
}) {
  return (
    <div className="lv-root lv-center">
      <div className="lv-panel">
        <p className="lv-kicker">{uiText("Live-Abstimmung")}</p>
        <h1>{data.title}</h1>
        <p>
          {data.questions.length}{" "}
          {data.questions.length === 1 ? uiText("Frage") : uiText("Fragen")} ·{" "}
          {data.quiz ? uiText("Quiz mit Rangliste") : uiText("Umfrage")} ·{" "}
          {data.pacing === "presenter" ? uiText("Frage für Frage") : uiText("eigenes Tempo")}
        </p>
        <button
          type="button"
          className="lv-btn lv-btn-big"
          onClick={onStart}
          disabled={busy}
        >
          <Play size={20} aria-hidden="true" /> {uiText("Live-Abstimmung starten")}
        </button>
        <p className="lv-muted">
          {uiText("Danach erscheint ein großer QR-Code zum Mitmachen. Am besten dieses Fenster auf den Beamer ziehen und mit F ins Vollbild schalten.")}
        </p>
        {error && <p className="lv-error">{error}</p>}
        <a className="lv-link" href={`/app/forms/${formId}`}>
          {uiText("Zurück zum Editor")}
        </a>
      </div>
    </div>
  );
}

function Lobby({
  qr,
  host,
  data,
}: {
  qr: string;
  host: string;
  data: LiveView;
}) {
  return (
    <div className="lv-lobby">
      <div className="lv-qr" dangerouslySetInnerHTML={{ __html: qr }} />
      <div className="lv-lobby-text">
        <p className="lv-kicker">{uiText("Mitmachen")}</p>
        <p className="lv-host">{host}</p>
        <p className="lv-hint">
          {uiText("QR-Code mit der Handykamera scannen oder Adresse im Browser öffnen.")}
        </p>
        <p className="lv-lobby-count">
          <b>{data.state?.participants ?? 0}</b>{" "}
          {data.state?.participants === 1 ? uiText("Person ist") : uiText("Personen sind")}{" "}
          {uiText("dabei")}
        </p>
        {data.quiz && (
          <p className="lv-hint">
            {uiText("Quiz: Spitzname eingeben – schnelle richtige Antworten bringen mehr Punkte.")}
          </p>
        )}
      </div>
    </div>
  );
}

function Countdown({ remaining, limit }: { remaining: number; limit: number }) {
  const [end, setEnd] = useState(() => Date.now() + remaining);
  const [left, setLeft] = useState(remaining);
  useEffect(
    () => setEnd(Date.now() + remaining),
    [Math.round(remaining / 1000)],
  );
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, end - Date.now())), 200);
    return () => clearInterval(t);
  }, [end]);
  const secs = Math.ceil(left / 1000);
  const text = secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : String(secs);
  return (
    <div
      className={`lv-timer${secs <= 5 ? " is-low" : ""}`}
      role="timer"
      aria-label={uiText("{0} Sekunden", secs)}
    >
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="16" className="lv-timer-bg" />
        <circle
          cx="18"
          cy="18"
          r="16"
          className="lv-timer-fg"
          style={{ strokeDasharray: `${(left / limit) * 100.5} 100.5` }}
        />
      </svg>
      <span className={text.length > 2 ? "is-long" : undefined}>{text}</span>
    </div>
  );
}

type ResultsMode = "show" | "blur" | "hide";

const MODES: Array<{ id: ResultsMode; label: string; key: string; Icon: typeof Eye }> = [
  { id: "show", get label() { return uiText("Zeigen"); }, key: "", Icon: Eye },
  { id: "blur", get label() { return uiText("Verpixelt"); }, key: "P", Icon: Grid3x3 },
  { id: "hide", get label() { return uiText("Aus"); }, key: "H", Icon: EyeOff },
];

/** Ergebnisse am Beamer: zeigen, verpixeln (nur die Menge ist zu sehen) oder ausblenden – am Beamer und in der Steuerung. */
function ResultsSwitch({ value, onChange, busy, wide }: { value: ResultsMode; onChange: (v: ResultsMode) => void; busy: boolean; wide?: boolean }) {
  return (
    <div className={`lv-seg${wide ? " lv-wide" : ""}`} role="radiogroup" aria-label={uiText("Ergebnisse am Beamer")}>
      {MODES.map(({ id, label, key, Icon }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={value === id}
          className={value === id ? "is-on" : ""}
          disabled={busy}
          onClick={() => value !== id && onChange(id)}
          title={uiText("Ergebnisse {0}{1}", id === "show" ? uiText("zeigen") : id === "blur" ? uiText("verpixeln – man sieht, wie viele abgestimmt haben, aber nicht wofür") : uiText("ausblenden"), key ? ` (${key})` : "")}
        >
          <Icon size={16} aria-hidden="true" /> {label}
        </button>
      ))}
    </div>
  );
}

/** Verpixelt: jedes Kästchen eine Antwort, Farben zufällig – die Menge wächst sichtbar, die Verteilung bleibt geheim. */
function Mosaic({ data }: { data: LiveView }) {
  const r = data.results!;
  const q = data.question!;
  const n = r.display && r.display !== "cloud" ? (r.wall ?? []).filter((w) => (r.display === "moderated" ? w.approved === true : w.approved !== false)).length || r.answered : r.answered;
  const per = Math.max(1, Math.ceil(n / 240));
  const cells = Math.ceil(n / per);
  // Farbe je Kästchen aus der Position (nicht aus der Antwort): stabil zwischen Aktualisierungen, ohne Aussage.
  const color = (i: number) => COLORS[(Math.imul(i + 1, 2654435761) >>> 0) % COLORS.length];
  return (
    <div className="lv-mosaic-wrap">
      {q.choices && q.choices.length > 0 && (
        <ul className="lv-chips" aria-label={uiText("Antwortmöglichkeiten")}>
          {q.choices.map((c) => (
            <li key={c.id}>{c.label}</li>
          ))}
        </ul>
      )}
      <div className="lv-mosaic" style={{ "--cell": cells <= 24 ? "2.6rem" : cells <= 80 ? "1.7rem" : "1.1rem" } as CSSProperties} role="img" aria-label={uiText("{0} {1} – Ergebnis noch verdeckt", n, n === 1 ? uiText("Antwort") : uiText("Antworten"))}>
        {Array.from({ length: cells }, (_, i) => (
          <span key={i} style={{ background: color(i) }} />
        ))}
      </div>
      <p className="lv-muted">
        {uiText("Ergebnis noch verdeckt")}{per > 1 ? (" " + uiText("· ein Kästchen = {0} Antworten", per)) : ""}
      </p>
    </div>
  );
}

/** Umfrage aufgedeckt, Auswahlfrage, Siegertreppchen eingeschaltet. */
function hasPodium(data: LiveView) {
  return !!data.podium && !data.state?.quiz && data.state?.status === "reveal" && data.results?.summary.kind === "choice" && !data.results.display;
}

function QuestionView({ data, showAll }: { data: LiveView; showAll: boolean }) {
  const st = data.state!;
  // Umfrage aufgedeckt: Ergebnis immer zeigen, egal ob vorher verpixelt oder ausgeblendet.
  const view: ResultsMode = st.quiz || st.status === "reveal" ? "show" : (st.resultsView ?? "show");
  const q = data.question!;
  const r = data.results!;
  const reveal = st.status === "reveal";
  const quizHidden = st.quiz && !reveal; // Quiz: Verteilung erst bei der Auflösung
  return (
    <div
      className={`lv-question${reveal && st.quiz && data.leaderboard?.length ? " has-board" : ""}`}
    >
      <div className="lv-qhead">
        <p className="lv-kicker">
          {uiText("Frage")} {st.index + 1} {uiText("von")} {st.total}
        </p>
        <h1 className="lv-qtitle">{plain(q.label)}</h1>
        <p className="lv-answered">
          <b>{r.answered}</b> {r.answered === 1 ? uiText("Antwort") : uiText("Antworten")}
          {st.participants > 0 && uiText(" von {0}", st.participants)}
          {reveal &&
            st.quiz &&
            r.correct.length > 0 &&
            (" " + uiText("· {0} richtig", r.rightCount))}
          {reveal && !st.quiz && (" " + uiText("· Abstimmung beendet"))}
        </p>
        {st.status === "question" &&
          st.remainingMs !== null &&
          st.timeLimitMs && (
            <Countdown remaining={st.remainingMs} limit={st.timeLimitMs} />
          )}
      </div>
      <div className="lv-body">
        {view === "hide" ? (
          <p className="lv-muted lv-hidden">{uiText("Ergebnisse ausgeblendet")}</p>
        ) : view === "blur" ? (
          <Mosaic data={data} />
        ) : quizHidden ? (
          <QuizChoices q={q} />
        ) : hasPodium(data) && !showAll ? (
          <ChoicePodium data={data} />
        ) : (
          <Results data={data} />
        )}
        {reveal &&
          st.quiz &&
          data.leaderboard &&
          data.leaderboard.length > 0 && (
            <Leaderboard rows={data.leaderboard.slice(0, 5)} />
          )}
      </div>
    </div>
  );
}

function QuizChoices({ q }: { q: NonNullable<LiveView["question"]> }) {
  return (
    <div className="lv-quizgrid">
      {(q.choices ?? []).map((c, i) => (
        <div
          key={c.id}
          className="lv-quizopt"
          style={{ background: COLORS[i % COLORS.length] }}
        >
          {c.label}
        </div>
      ))}
    </div>
  );
}

function Results({ data }: { data: LiveView }) {
  const r = data.results!;
  const s = r.summary;
  const reveal = data.state?.status === "reveal";
  if (r.display) return <TextResults data={data} />;
  switch (s.kind) {
    case "choice":
      return <ChoiceBars data={data} />;
    case "nps":
    case "scale": {
      const rows = s.kind === "scale" ? s.rows : s.rows;
      const max = Math.max(1, ...rows.map((x) => x.count));
      const big =
        s.kind === "nps"
          ? s.score === null
            ? "–"
            : `${s.score > 0 ? "+" : ""}${s.score}`
          : s.stats
            ? s.stats.mean.toLocaleString(uiRegion(), { maximumFractionDigits: 1 })
            : "–";
      return (
        <div className="lv-scale">
          <div className="lv-bignum">
            <b>{big}</b>
            <span>{s.kind === "nps" ? "NPS" : uiText("Durchschnitt")}</span>
          </div>
          <div className="lv-cols">
            {rows.map((row) => (
              <div key={row.id} className="lv-col">
                <span className="lv-col-n">{row.count || ""}</span>
                <span
                  className="lv-col-bar"
                  style={{ height: `${(row.count / max) * 100}%` }}
                />
                <span className="lv-col-label">{row.label}</span>
              </div>
            ))}
          </div>
        </div>
      );
    }
    case "number":
      return (
        <div className="lv-scale">
          <div className="lv-bignum">
            <b>
              {s.stats
                ? s.stats.mean.toLocaleString(uiRegion(), {
                    maximumFractionDigits: 1,
                  })
                : "–"}
            </b>
            <span>
              {uiText("Durchschnitt")}
              {s.stats
                ? (" " + uiText("· Median {0}", s.stats.median.toLocaleString(uiRegion())))
                : ""}
            </span>
          </div>
        </div>
      );
    default:
      return <p className="lv-muted">{r.answered} {uiText("Antworten")}</p>;
  }
}

/**
 * Balken einer Auswahlfrage. Mit „höchstens N zeigen“ nach Stimmen sortiert (Farben nach Position).
 * Viele Balken werden so eng gesetzt, dass alle auf die Leinwand passen – Zeilenhöhe aus der verfügbaren Höhe.
 */
function ChoiceBars({ data }: { data: LiveView }) {
  const r = data.results!;
  const s = r.summary;
  const reveal = data.state?.status === "reveal";
  const ref = useRef<HTMLUListElement>(null);
  const [space, setSpace] = useState(0);
  const all = s.kind === "choice" ? s.rows : [];
  const top = data.topCount ?? 0;
  const rows = top > 0 ? [...all].sort((a, b) => b.count - a.count).slice(0, top) : all;
  const rest = all.length - rows.length;
  const dense = rows.length > 6;
  useEffect(() => {
    const box = ref.current?.parentElement;
    if (!dense || !box) return;
    const measure = () => setSpace(box.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, [dense]);
  const max = Math.max(1, ...all.map((x) => x.count));
  const lines = rows.length + (rest > 0 ? 0.8 : 0);
  const row = space ? Math.max(18, Math.min(64, Math.floor(space / lines))) : 40;
  return (
    <ul ref={ref} className={`lv-bars${dense ? " is-dense" : ""}`} style={dense ? ({ "--row": `${row}px` } as CSSProperties) : undefined}>
      {rows.map((row, i) => {
        const right = r.correct.includes(row.id);
        return (
          <li key={row.id} className={reveal && r.correct.length ? (right ? "is-right" : "is-wrong") : ""}>
            <span className="lv-bar-label">
              {reveal && right && <span aria-label={uiText("richtig")}>✓ </span>}
              {row.label}
            </span>
            <span className="lv-bar-track">
              <span className="lv-bar-fill" style={{ width: `${(row.count / max) * 100}%`, background: COLORS[i % COLORS.length] }} />
            </span>
            <span className="lv-bar-n">
              {row.count} <small>{Math.round(row.share * 100)} %</small>
            </span>
          </li>
        );
      })}
      {rest > 0 && (
        <li className="lv-more" aria-label={uiText("{0} weitere Optionen nicht angezeigt", rest)}>
          + {rest} {rest === 1 ? uiText("weitere Option") : uiText("weitere Optionen")}
        </li>
      )}
    </ul>
  );
}

function TextResults({ data }: { data: LiveView }) {
  const r = data.results!;
  if (r.display === "cloud") {
    const words = r.cloud ?? [];
    if (!words.length)
      return (
        <p className="lv-muted lv-hidden">
          {uiText("Noch keine Antworten – die Wortwolke wächst mit jeder Antwort.")}
        </p>
      );
    const max = Math.max(...words.map((w) => w.count));
    // Größte in die Mitte: abwechselnd links/rechts einsortieren
    const ordered: typeof words = [];
    words.forEach((w, i) => (i % 2 ? ordered.push(w) : ordered.unshift(w)));
    return (
      <div className="lv-cloud" aria-label={uiText("Wortwolke")}>
        {ordered.map((w, i) => (
          <span
            key={w.text}
            style={{
              fontSize: `${1.1 + (w.count / max) * 3.6}rem`,
              color: COLORS[i % COLORS.length],
              fontWeight: w.count === max ? 800 : 650,
            }}
            title={`${w.count}×`}
          >
            {w.text}
          </span>
        ))}
      </div>
    );
  }
  const items = (r.wall ?? [])
    .filter((w) =>
      r.display === "moderated" ? w.approved === true : w.approved !== false,
    )
    .slice(0, 30);
  if (!items.length)
    return (
      <p className="lv-muted lv-hidden">
        {r.display === "moderated"
          ? uiText("Noch nichts freigegeben – Freigabe in der Steuerung.")
          : uiText("Noch keine Antworten.")}
      </p>
    );
  return (
    <div className="lv-wall">
      {items.map((w, i) => (
        <div
          key={w.id}
          className="lv-note"
          style={{ borderTopColor: COLORS[i % COLORS.length] }}
        >
          {w.text}
        </div>
      ))}
    </div>
  );
}

/** Siegertreppchen einer Umfrage – Platz 3, 2 und 1 erscheinen nacheinander. */
function ChoicePodium({ data }: { data: LiveView }) {
  const s = data.results!.summary;
  if (s.kind !== "choice") return null;
  const places = podiumPlaces(s.rows);
  if (!places.length) return <p className="lv-muted lv-hidden">{uiText("Noch keine Stimmen.")}</p>;
  const order = [places[1], places[0], places[2]];
  return (
    <div className="lv-end lv-poll-end">
      <div className="lv-podium is-poll" role="list" aria-label={uiText("Siegertreppchen")}>
        {order.map((p, i) =>
          p ? (
            <div key={p.rank} role="listitem" className={`lv-step lv-step-${p.rank}`} aria-label={uiText("Platz {0}: {1} – {2} {3}", p.rank, p.labels.join(", "), p.count, p.count === 1 ? uiText("Stimme") : uiText("Stimmen"))}>
              <span className="lv-medal" aria-hidden="true">{["🥇", "🥈", "🥉"][p.rank - 1]}</span>
              <span className="lv-winner">
                {p.labels.slice(0, 4).map((l) => (
                  <span key={l}>{l}</span>
                ))}
                {p.labels.length > 4 && <small>+ {p.labels.length - 4} {uiText("weitere")}</small>}
              </span>
              <span className="lv-pts">
                {p.count} {p.count === 1 ? uiText("Stimme") : uiText("Stimmen")}
              </span>
              <span className="lv-block">{p.rank}</span>
            </div>
          ) : (
            <div key={`leer-${i}`} className="lv-step lv-step-empty" />
          ),
        )}
      </div>
    </div>
  );
}

function Leaderboard({ rows }: { rows: NonNullable<LiveView["leaderboard"]> }) {
  return (
    <ol className="lv-board" aria-label={uiText("Rangliste")}>
      {rows.map((r) => (
        <li key={r.id}>
          <span className="lv-rank">{r.rank}</span>
          <span className="lv-nick">{r.nickname}</span>
          <span className="lv-pts">{r.points.toLocaleString(uiRegion())}</span>
        </li>
      ))}
    </ol>
  );
}

function Ended({ data }: { data: LiveView }) {
  const board = data.leaderboard ?? [];
  if (data.quiz && board.length) {
    const podium = [board[1], board[0], board[2]];
    return (
      <div className="lv-end">
        <h1 className="lv-qtitle">{uiText("Siegertreppchen")}</h1>
        <div className="lv-podium">
          {podium.map((p, i) =>
            p ? (
              <div key={p.id} className={`lv-step lv-step-${p.rank}`}>
                <span className="lv-medal">{["🥈", "🥇", "🥉"][i]}</span>
                <span className="lv-nick">{p.nickname}</span>
                <span className="lv-pts">
                  {p.points.toLocaleString(uiRegion())}
                </span>
                <span className="lv-block">{p.rank}</span>
              </div>
            ) : (
              <div key={i} className="lv-step lv-step-empty" />
            ),
          )}
        </div>
        {board.length > 3 && <Leaderboard rows={board.slice(3, 10)} />}
      </div>
    );
  }
  return (
    <div className="lv-end">
      <h1 className="lv-qtitle">{uiText("Danke fürs Mitmachen!")}</h1>
      <p className="lv-muted">
        {data.state?.participants ?? 0} {uiText("Personen haben teilgenommen.")}
      </p>
    </div>
  );
}

/** Steuerung auf Handy oder Laptop – ohne Beamer-Layout, mit Moderation der Pinnwand. */
function Remote({
  formId,
  data,
  act,
  busy,
  reload,
  onStart,
}: {
  formId: string;
  data: LiveView;
  act: (
    a: Parameters<typeof api.liveControl>[2],
    index?: number,
    view?: ResultsMode,
  ) => Promise<void>;
  busy: boolean;
  reload: () => Promise<void>;
  onStart: () => void;
}) {
  const st = data.state!;
  const sid = data.session!.id;
  const r = data.results;
  const moderate = async (ids: string[], approved: boolean) => {
    await api.liveModerate(formId, sid, ids, approved);
    await reload();
  };
  return (
    <div className="lv-root">
      <div className="lv-remote">
        <header>
          <p className="lv-kicker">{uiText("Steuerung ·")} {st.participants} {uiText("dabei")}</p>
          <h1>{data.title}</h1>
        </header>
        <div className="lv-remote-pos">
          {st.status === "lobby"
            ? uiText("Startbildschirm (QR-Code)")
            : st.status === "ended"
              ? uiText("Beendet")
              : uiText("Frage {0} / {1}: {2}", st.index + 1, st.total, plain(data.question?.label ?? ""))}
          {r && (" " + uiText("· {0} Antworten", r.answered))}
        </div>
        <div className="lv-remote-main">
          <button
            type="button"
            className="lv-btn lv-btn-big"
            onClick={() => void act("prev")}
            disabled={busy || st.status === "lobby"}
          >
            <ChevronLeft aria-hidden="true" /> {uiText("Zurück")}
          </button>
          <button
            type="button"
            className="lv-btn lv-btn-big"
            onClick={() => void act("next")}
            disabled={busy || st.status === "ended"}
          >
            {st.status === "lobby" ? uiText("Erste Frage") : uiText("Weiter")}{" "}
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
        {st.quiz && (st.status === "question" || st.status === "reveal") && (
          <button
            type="button"
            className="lv-ghost lv-wide"
            onClick={() => void act(st.status === "reveal" ? "hide" : "reveal")}
            disabled={busy}
          >
            {st.status === "reveal" ? uiText("Frage wieder öffnen") : uiText("Jetzt auflösen")}
          </button>
        )}
        {!st.quiz && (st.status === "question" || st.status === "reveal") && (
          <>
            {st.pacing === "presenter" && (
              <button
                type="button"
                className={st.status === "reveal" ? "lv-ghost lv-wide" : "lv-btn lv-wide"}
                onClick={() => void act(st.status === "reveal" ? "hide" : "reveal")}
                disabled={busy}
              >
                {st.status === "reveal" ? uiText("Abstimmung wieder öffnen") : uiText("Jetzt aufdecken")}
              </button>
            )}
            {st.status === "question" && <ResultsSwitch value={st.resultsView ?? "show"} busy={busy} wide onChange={(v) => void act("view", undefined, v)} />}
            {st.status === "question" && st.resultsView !== "show" && r && <PrivatePreview data={data} />}
          </>
        )}
        <details className="lv-jump">
          <summary>{uiText("Zu Frage springen")}</summary>
          <ol>
            {data.questions.map((q, i) => (
              <li key={q.id}>
                <button
                  type="button"
                  className={i === st.index ? "is-current" : ""}
                  onClick={() => void act("goto", i)}
                >
                  {i + 1}. {plain(q.label)}
                </button>
              </li>
            ))}
          </ol>
        </details>
        {r?.display && r.display !== "cloud" && (
          <section className="lv-mod">
            <h2>
              {uiText("Pinnwand")} {r.display === "moderated" ? uiText("– Freigabe") : ""}
              {r.display === "moderated" &&
                (r.wall ?? []).some((w) => w.approved === null) && (
                  <button
                    type="button"
                    className="lv-link"
                    onClick={async () => {
                      await api.liveApproveAll(formId, sid, r.fieldId);
                      await reload();
                    }}
                  >
                    {uiText("Alle freigeben")}
                  </button>
                )}
            </h2>
            <ul>
              {(r.wall ?? []).map((w) => (
                <li
                  key={w.id}
                  className={
                    w.approved === false ? "is-off" : w.approved ? "is-on" : ""
                  }
                >
                  <span>{w.text}</span>
                  {w.approved !== true && (
                    <button
                      type="button"
                      onClick={() => void moderate([w.id], true)}
                    >
                      {r.display === "moderated" ? uiText("Zeigen") : uiText("Wieder zeigen")}
                    </button>
                  )}
                  {w.approved !== false && (
                    <button
                      type="button"
                      onClick={() => void moderate([w.id], false)}
                    >
                      {uiText("Ausblenden")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        <PastRounds formId={formId} current={sid} />
      <div className="lv-remote-foot">
          <a className="lv-link" href={`/app/forms/${formId}/live`}>
            {uiText("Beamer-Ansicht")}
          </a>
          <a
            className="lv-link"
            href={`/api/v1/forms/${formId}/live/${sid}/export.csv?lang=${document.documentElement.lang}`}
          >
            <Download size={14} aria-hidden="true" /> {uiText("Export (CSV)")}
          </a>
          {st.status === "ended" ? (
            <button type="button" className="lv-link" onClick={onStart}>
              {uiText("Neue Runde starten")}
            </button>
          ) : (
            <button
              type="button"
              className="lv-link"
              onClick={() =>
                confirm(uiText("Live-Abstimmung beenden?")) && void act("end")
              }
            >
              {uiText("Beenden")}
            </button>
          )}
          <button
            type="button"
            className="lv-link lv-danger"
            onClick={async () => {
              if (!confirm(uiText("Diese Runde mit allen Live-Antworten löschen?")))
                return;
              await api.liveDelete(formId, sid);
              await reload();
            }}
          >
            <Trash2 size={14} aria-hidden="true" /> {uiText("Runde löschen")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Steuerung: Zwischenstand nur für die Moderation, solange der Beamer verpixelt oder ausgeblendet ist. */
function PrivatePreview({ data }: { data: LiveView }) {
  const s = data.results!.summary;
  const rows = s.kind === "choice" || s.kind === "scale" || s.kind === "nps" ? s.rows.filter((x) => x.count > 0) : [];
  if (!rows.length) return null;
  return (
    <details className="lv-jump">
      <summary>{uiText("Zwischenstand – nur hier sichtbar")}</summary>
      <ol>
        {[...rows]
          .sort((a, b) => b.count - a.count)
          .map((x) => (
            <li key={x.id} className="lv-muted">
              {x.label}: <b>{x.count}</b>
            </li>
          ))}
      </ol>
    </details>
  );
}

function PastRounds({ formId, current }: { formId: string; current: string }) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof api.liveSessions>> | null>(null);
  const fmt = (d: string) => new Date(d).toLocaleString(uiRegion(), { dateStyle: "short", timeStyle: "short" });
  return (
    <details className="lv-jump" onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && !rows && void api.liveSessions(formId).then(setRows)}>
      <summary>{uiText("Alle Runden & Exporte")}</summary>
      <ol>
        {(rows ?? []).map((r) => (
          <li key={r.id}>
            <a className="lv-link" href={`/api/v1/forms/${formId}/live/${r.id}/export.csv?lang=${document.documentElement.lang}`}>
              {fmt(r.createdAt)} · {r.participants} {uiText("Personen ·")} {r.answers} {uiText("Antworten")}{r.id === current ? (" " + uiText("(aktuell)")) : ""}
            </a>
          </li>
        ))}
        {rows && !rows.length && <li className="lv-muted">{uiText("Noch keine Runden.")}</li>}
      </ol>
    </details>
  );
}
