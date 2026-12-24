import { useEffect, useRef, useState } from "preact/hooks";
import type { FormDefinition } from "@fobu/schema";
import type { LiveState } from "@fobu/engine";
import type { FormClient, LiveEndpoint } from "../lib/client";
import { Markdown } from "../lib/markdown";
import "./live-participant.css";

interface Choice {
  id: string;
  label: string;
  imageUrl?: string;
}
interface Question {
  id: string;
  type: string;
  label: string;
  description: string | null;
  choices?: Choice[];
  maxSelected?: number | null;
  max?: number;
  min?: number;
  step?: number;
  unit?: string | null;
  minLabel?: string | null;
  maxLabel?: string | null;
  maxLength?: number;
}
interface Me {
  nickname: string;
  answered: string[];
  score: number;
  rank: number | null;
  last?: { correct: boolean | null; points: number };
}
interface Snapshot {
  state: LiveState | null;
  question?: Question | null;
  questions?: Question[];
  correct?: string[];
  me?: Me | null;
}

const TEXT = {
  de: {
    waiting: "Die Live-Abstimmung startet gleich",
    waitingBody: "Lass diese Seite offen – sobald es losgeht, erscheint hier die erste Frage.",
    joined: "Du bist dabei!",
    joinedBody: "Gleich geht's los. Schau nach vorn auf die Leinwand.",
    nickname: "Dein Spitzname",
    nicknameHint: "Erscheint in der Rangliste – bitte keinen vollen Namen.",
    join: "Mitspielen",
    send: "Senden",
    sent: "Antwort gesendet",
    sentBody: "Schau auf die Leinwand!",
    change: "Antwort ändern",
    right: "Richtig!",
    wrong: "Leider falsch",
    tooLate: "Keine Antwort",
    points: (n: number) => `+${n} Punkte`,
    rank: (r: number, s: number) => `Platz ${r} · ${s} Punkte`,
    question: (i: number, n: number) => `Frage ${i} von ${n}`,
    ended: "Danke fürs Mitmachen!",
    endedBody: "Die Live-Abstimmung ist beendet.",
    closed: "Abstimmung beendet",
    closedBody: "Das Ergebnis siehst du auf der Leinwand.",
    done: "Geschafft – danke!",
    doneBody: "Alle Fragen sind beantwortet. Die Ergebnisse siehst du auf der Leinwand.",
    next: "Weiter",
    skip: "Überspringen",
    seconds: (s: number) => `${s} s`,
    offline: "Keine Verbindung – wir versuchen es weiter …",
    yes: "Ja",
    no: "Nein",
    textPh: "Deine Antwort …",
  },
  en: {
    waiting: "The live poll starts soon",
    waitingBody: "Keep this page open – the first question will appear here.",
    joined: "You're in!",
    joinedBody: "We'll start in a moment. Watch the screen.",
    nickname: "Your nickname",
    nicknameHint: "Shown on the leaderboard – please don't use your full name.",
    join: "Join",
    send: "Send",
    sent: "Answer sent",
    sentBody: "Watch the screen!",
    change: "Change answer",
    right: "Correct!",
    wrong: "Sorry, wrong",
    tooLate: "No answer",
    points: (n: number) => `+${n} points`,
    rank: (r: number, s: number) => `Rank ${r} · ${s} points`,
    question: (i: number, n: number) => `Question ${i} of ${n}`,
    ended: "Thanks for taking part!",
    endedBody: "The live poll has ended.",
    closed: "Voting closed",
    closedBody: "See the result on the screen.",
    done: "All done – thank you!",
    doneBody: "You answered every question. See the results on the screen.",
    next: "Next",
    skip: "Skip",
    seconds: (s: number) => `${s} s`,
    offline: "No connection – retrying …",
    yes: "Yes",
    no: "No",
    textPh: "Your answer …",
  },
};
type T = (typeof TEXT)["de"];

type Res = { ok: boolean; status: number; message?: string };
function liveApi(ep: LiveEndpoint) {
  const url = (versionId: string, path = "") => `${ep.base}/public/versions/${encodeURIComponent(versionId)}/live${path}`;
  const post = async (versionId: string, path: string, token: string, body: unknown): Promise<Res> => {
    try {
      const r = await fetch(url(versionId, path), { method: "POST", headers: { ...ep.headers(), "content-type": "application/json", "x-fobu-live": token }, body: JSON.stringify(body) });
      const b = (await r.json().catch(() => ({}))) as { message?: string };
      return { ok: r.ok, status: r.status, ...(b.message ? { message: b.message } : {}) };
    } catch {
      return { ok: false, status: 0 };
    }
  };
  return {
    state: async (versionId: string, token: string): Promise<Snapshot> => {
      const r = await fetch(url(versionId), { headers: { ...ep.headers(), "x-fobu-live": token }, cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as Snapshot;
    },
    join: (versionId: string, token: string, nickname?: string) => post(versionId, "/join", token, { token, ...(nickname !== undefined ? { nickname } : {}) }),
    answer: (versionId: string, token: string, fieldId: string, value: unknown) => post(versionId, "/answer", token, { token, fieldId, value }),
  };
}

const randomToken = () => {
  const a = new Uint8Array(18);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
function useToken(versionId: string) {
  const [token] = useState(() => {
    const key = `fobu:live:${versionId}`;
    try {
      const old = localStorage.getItem(key);
      if (old) return old;
      const t = randomToken();
      localStorage.setItem(key, t);
      return t;
    } catch {
      return randomToken();
    }
  });
  return token;
}

/** Teilnahme an der Live-Abstimmung am Handy. */
export function LiveParticipant({ def, client, versionId }: { def: FormDefinition; client: FormClient; versionId: string }) {
  const L: T = def.settings.language.startsWith("de") ? TEXT.de : TEXT.en;
  const token = useToken(versionId);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [offline, setOffline] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [selfIndex, setSelfIndex] = useState(0);
  const joinedFor = useRef<string | null>(null);
  const [live] = useState(() => liveApi(client.live!));

  const refresh = async () => {
    try {
      const s = await live.state(versionId, token);
      setSnap(s);
      setOffline(false);
      // Ohne Quiz: automatisch beitreten (zählt in der Lobby mit).
      if (s.state && !s.state.quiz && s.state.status !== "ended" && !s.me && joinedFor.current !== s.state.sessionId) {
        joinedFor.current = s.state.sessionId;
        await live.join(versionId, token);
      }
    } catch {
      setOffline(true);
    }
  };

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (!alive) return;
      if (!document.hidden) await refresh();
      const st = snap?.state?.status;
      timer = setTimeout(loop, st === "ended" ? 10_000 : snap?.state?.pacing === "self" ? 5000 : 1500);
    };
    void loop();
    const onVis = () => !document.hidden && void refresh();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap?.state?.status, snap?.state?.pacing]);

  const st = snap?.state ?? null;
  const me = snap?.me ?? null;

  const body = (() => {
    if (!snap) return <div class="fl-card fl-center" aria-busy="true" />;
    if (!st) return <Message title={L.waiting} body={L.waitingBody} pulse />;
    if (st.status === "ended")
      return (
        <Message title={L.ended} body={st.quiz && me ? (me.rank ? L.rank(me.rank, me.score) : `${me.score}`) : L.endedBody}>
          {st.quiz && me?.rank && me.rank <= 3 && <div class="fl-medal" aria-hidden="true">{["🥇", "🥈", "🥉"][me.rank - 1]}</div>}
        </Message>
      );
    if (st.quiz && !me?.nickname) return <Nickname L={L} onJoin={async (n) => { const r = await live.join(versionId, token, n); if (r.ok) await refresh(); return r; }} />;

    // Eigenes Tempo: Fragen nacheinander
    if (st.pacing === "self") {
      const qs = snap.questions ?? [];
      const open = qs.filter((q) => !me?.answered.includes(q.id));
      const q = editing ? qs.find((x) => x.id === editing) : open[Math.min(selfIndex, open.length - 1)];
      if (!q) return <Message title={L.done} body={L.doneBody} />;
      const pos = qs.findIndex((x) => x.id === q.id) + 1;
      return (
        <QuestionCard
          key={q.id}
          L={L}
          q={q}
          head={L.question(pos, qs.length)}
          onAnswer={async (v) => {
            const r = await live.answer(versionId, token, q.id, v);
            if (r.ok) {
              setEditing(null);
              await refresh();
            }
            return r;
          }}
          onSkip={open.length > 1 ? () => setSelfIndex((i) => (i + 1) % open.length) : undefined}
        />
      );
    }

    if (st.status === "lobby" || !snap.question) return <Message title={L.joined} body={L.joinedBody}>{me?.nickname && <p class="fl-nick">{me.nickname}</p>}</Message>;
    const q = snap.question;
    const answered = me?.answered.includes(q.id) ?? false;
    const head = L.question(st.index + 1, st.total);
    if (st.quiz && st.status === "reveal") {
      const last = me?.last;
      return (
        <div class={`fl-card fl-center fl-result ${last?.correct ? "is-right" : "is-wrong"}`} role="status">
          <p class="fl-head">{head}</p>
          <p class="fl-big">{!last ? L.tooLate : last.correct ? L.right : L.wrong}</p>
          {last?.correct && <p class="fl-points">{L.points(last.points)}</p>}
          {me?.rank && <p class="fl-rank">{L.rank(me.rank, me.score)}</p>}
        </div>
      );
    }
    if (answered && editing !== q.id)
      return (
        <Message title={L.sent} body={L.sentBody} check>
          {!st.quiz && st.status === "question" && (
            <button type="button" class="fl-link" onClick={() => setEditing(q.id)}>
              {L.change}
            </button>
          )}
        </Message>
      );
    if (st.status !== "question") return answered ? <Message title={L.sent} body={L.sentBody} check /> : <Message title={L.closed} body={L.closedBody} />;
    return (
      <QuestionCard
        key={q.id + st.index}
        L={L}
        q={q}
        head={head}
        timer={st.remainingMs !== null && st.timeLimitMs ? { remaining: st.remainingMs, limit: st.timeLimitMs } : undefined}
        instant={st.quiz}
        onAnswer={async (v) => {
          const r = await live.answer(versionId, token, q.id, v);
          if (r.ok || r.status === 409) {
            setEditing(null);
            await refresh();
          }
          return r;
        }}
      />
    );
  })();

  return (
    <div class="fl-root">
      <header class="fl-top">
        <span class="fl-title">{def.title}</span>
        {st && st.status !== "ended" && <span class="fl-live" aria-hidden="true">LIVE</span>}
      </header>
      {offline && (
        <p class="fl-offline" role="alert">
          {L.offline}
        </p>
      )}
      <div class="fl-main">{body}</div>
    </div>
  );
}

function Message({ title, body, pulse, check, children }: { title: string; body?: string | null; pulse?: boolean; check?: boolean; children?: preact.ComponentChildren }) {
  return (
    <div class="fl-card fl-center" role="status">
      {pulse && <span class="fl-pulse" aria-hidden="true" />}
      {check && (
        <span class="fl-check" aria-hidden="true">
          ✓
        </span>
      )}
      <h1 class="fl-h">{title}</h1>
      {body && <p class="fl-muted">{body}</p>}
      {children}
    </div>
  );
}

function Nickname({ L, onJoin }: { L: T; onJoin: (n: string) => Promise<{ ok: boolean; message?: string }> }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      class="fl-card"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        const r = await onJoin(name.trim());
        setBusy(false);
        if (!r.ok) setErr(r.message ?? "Fehler");
      }}
    >
      <label class="fl-label" for="fl-nick">
        {L.nickname}
      </label>
      <input id="fl-nick" class="fl-input" value={name} maxLength={24} autoComplete="nickname" autoFocus onInput={(e) => setName(e.currentTarget.value)} aria-describedby="fl-nick-hint" />
      <p id="fl-nick-hint" class="fl-muted fl-small">
        {L.nicknameHint}
      </p>
      {err && <p class="fl-error">{err}</p>}
      <button class="fl-btn" type="submit" disabled={!name.trim() || busy}>
        {L.join}
      </button>
    </form>
  );
}

function Countdown({ remaining, limit }: { remaining: number; limit: number }) {
  const [end] = useState(() => Date.now() + remaining);
  const [left, setLeft] = useState(remaining);
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, end - Date.now())), 200);
    return () => clearInterval(t);
  }, [end]);
  return (
    <div class="fl-timer" role="timer" aria-label={`${Math.ceil(left / 1000)} s`}>
      <span class="fl-timer-track">
        <span class="fl-timer-bar" style={{ width: `${(left / limit) * 100}%` }} />
      </span>
      <span class="fl-timer-n">{Math.ceil(left / 1000)}</span>
    </div>
  );
}

function QuestionCard({ L, q, head, timer, instant, onAnswer, onSkip }: { L: T; q: Question; head: string; timer?: { remaining: number; limit: number }; instant?: boolean; onAnswer: (v: unknown) => Promise<{ ok: boolean; message?: string }>; onSkip?: () => void }) {
  const [value, setValue] = useState<unknown>(q.type === "multiple_choice" ? [] : q.type === "slider" ? Math.round(((q.min ?? 0) + (q.max ?? 100)) / 2) : undefined);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (v: unknown) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    const r = await onAnswer(v);
    setBusy(false);
    if (!r.ok) setErr(r.message ?? "Fehler");
  };
  const pick = (v: unknown) => (instant || !["multiple_choice"].includes(q.type) ? void send(v) : setValue(v));

  let input: preact.JSX.Element;
  switch (q.type) {
    case "single_choice":
    case "dropdown":
      input = (
        <div class="fl-choices">
          {q.choices!.map((c, i) => (
            <button key={c.id} type="button" class={`fl-choice fl-c${i % 6}`} disabled={busy} onClick={() => pick(c.id)}>
              {c.imageUrl && <img src={c.imageUrl} alt="" />}
              <span>{c.label}</span>
            </button>
          ))}
        </div>
      );
      break;
    case "yes_no":
      input = (
        <div class="fl-choices fl-two">
          <button type="button" class="fl-choice fl-c1" disabled={busy} onClick={() => pick(true)}>
            {L.yes}
          </button>
          <button type="button" class="fl-choice fl-c0" disabled={busy} onClick={() => pick(false)}>
            {L.no}
          </button>
        </div>
      );
      break;
    case "multiple_choice": {
      const sel = (value as string[]) ?? [];
      input = (
        <>
          <div class="fl-choices">
            {q.choices!.map((c, i) => {
              const on = sel.includes(c.id);
              return (
                <button key={c.id} type="button" aria-pressed={on} class={`fl-choice fl-c${i % 6}${on ? " is-on" : ""}`} onClick={() => setValue(on ? sel.filter((x) => x !== c.id) : [...sel, c.id])}>
                  <span>{c.label}</span>
                </button>
              );
            })}
          </div>
          <button type="button" class="fl-btn" disabled={!sel.length || busy} onClick={() => void send(sel)}>
            {L.send}
          </button>
        </>
      );
      break;
    }
    case "rating":
      input = (
        <div class="fl-scale" role="group" aria-label={q.label}>
          {Array.from({ length: q.max ?? 5 }, (_, i) => (
            <button key={i} type="button" class="fl-star" aria-label={`${i + 1}`} disabled={busy} onClick={() => pick(i + 1)}>
              ★
            </button>
          ))}
        </div>
      );
      break;
    case "scale":
    case "nps": {
      const min = q.type === "nps" ? 0 : (q.min ?? 1);
      const max = q.type === "nps" ? 10 : (q.max ?? 5);
      input = (
        <>
          <div class={`fl-scale${max - min > 6 ? " is-wide" : ""}`} role="group" aria-label={q.label}>
            {Array.from({ length: max - min + 1 }, (_, i) => (
              <button key={i} type="button" class="fl-num" disabled={busy} onClick={() => pick(min + i)}>
                {min + i}
              </button>
            ))}
          </div>
          {(q.minLabel || q.maxLabel) && (
            <div class="fl-ends">
              <span>{q.minLabel}</span>
              <span>{q.maxLabel}</span>
            </div>
          )}
        </>
      );
      break;
    }
    case "slider":
    case "number":
      input = (
        <>
          {q.type === "slider" ? (
            <div class="fl-slider">
              <input type="range" min={q.min} max={q.max} step={q.step ?? 1} value={Number(value)} aria-label={q.label} onInput={(e) => setValue(Number(e.currentTarget.value))} />
              <output class="fl-big">
                {String(value)} {q.unit ?? ""}
              </output>
            </div>
          ) : (
            <input class="fl-input fl-numinput" type="number" inputMode="decimal" min={q.min ?? undefined} max={q.max ?? undefined} aria-label={q.label} value={value === undefined ? "" : String(value)} onInput={(e) => setValue(e.currentTarget.value === "" ? undefined : Number(e.currentTarget.value))} />
          )}
          <button type="button" class="fl-btn" disabled={value === undefined || busy} onClick={() => void send(value)}>
            {L.send}
          </button>
        </>
      );
      break;
    default: {
      const text = typeof value === "string" ? value : "";
      input = (
        <>
          <textarea class="fl-input fl-text" rows={q.type === "long_text" ? 4 : 2} maxLength={q.maxLength ?? 280} placeholder={L.textPh} aria-label={q.label} value={text} onInput={(e) => setValue(e.currentTarget.value)} />
          <button type="button" class="fl-btn" disabled={!text.trim() || busy} onClick={() => void send(text.trim())}>
            {L.send}
          </button>
        </>
      );
    }
  }
  return (
    <section class="fl-card" aria-labelledby={`fl-q-${q.id}`}>
      <p class="fl-head">{head}</p>
      {timer && <Countdown remaining={timer.remaining} limit={timer.limit} />}
      <h1 class="fl-q" id={`fl-q-${q.id}`}>
        <Markdown text={q.label} />
      </h1>
      {q.description && (
        <div class="fl-muted">
          <Markdown text={q.description} as="p" />
        </div>
      )}
      {input}
      {err && (
        <p class="fl-error" role="alert">
          {err}
        </p>
      )}
      {onSkip && (
        <button type="button" class="fl-link" onClick={onSkip}>
          {L.skip}
        </button>
      )}
    </section>
  );
}
