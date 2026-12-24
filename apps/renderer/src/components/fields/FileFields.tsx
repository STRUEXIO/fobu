import { useEffect, useRef, useState } from "preact/hooks";
import type { FieldOf, FileRef } from "@fobu/schema";
import { useFormEnv } from "../../lib/context";
import { t } from "../../lib/i18n";
import { ft } from "./file-texts";
import type { FieldProps } from "./types";

const fmtSize = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);

export function FileUpload({ field, value, onChange, a11y }: FieldProps<FieldOf<"file_upload">>) {
  const { client, versionId, ctl } = useFormEnv();
  const files = Array.isArray(value) ? (value as FileRef[]) : [];
  const [busy, setBusy] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [failed, setFailed] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef(files);
  filesRef.current = files;

  // Fehlgeschlagene Auswahl formularweit melden: Weiter/Absenden laufen dann nicht still ohne Datei weiter.
  useEffect(() => ctl.uploadFailed(field.id, failed.length ? ft().uploadFailedBlocking : null), [failed.length > 0]);
  useEffect(() => () => ctl.uploadFailed(field.id, null), []);

  const add = async (list: FileList | File[] | null) => {
    if (!list?.length) return;
    setProblem(null);
    setFailed([]);
    const room = Math.max(0, field.maxFiles - filesRef.current.length);
    const run = async () => {
      for (const file of Array.from(list).slice(0, room || 0)) {
        setBusy((b) => [...b, file.name]);
        try {
          const ref = await client.upload(versionId, file, field.id);
          filesRef.current = [...filesRef.current, ref];
          onChange(filesRef.current);
        } catch {
          setProblem(ft().filesFailed(file.name));
          setFailed((f) => [...f, file]);
        } finally {
          setBusy((b) => b.filter((n, i) => i !== b.indexOf(file.name)));
        }
      }
    };
    // Formularweit anmelden: Weiter/Absenden warten auf den Abschluss.
    await ctl.track(run());
    if (inputRef.current) inputRef.current.value = "";
  };

  const remove = (fileId: string) => {
    const next = files.filter((f) => f.fileId !== fileId);
    onChange(next.length ? next : undefined);
    inputRef.current?.focus();
  };

  const full = files.length >= field.maxFiles;
  return (
    <div
      class={`fb-upload${dragging ? " is-dragging" : ""}${full ? " is-full" : ""}`}
      onDragOver={(e) => {
        if (full) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!full) void add(e.dataTransfer?.files ?? null);
      }}
    >
      {!full && (
        <div class="fb-upload-zone">
          <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" class="fb-upload-icon">
            <path d="M12 16V4m0 0l-4.5 4.5M12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
          <label class="fb-btn fb-btn--ghost" for={a11y.id}>
            {ft().filesChoose}
          </label>
          <span class="fb-upload-or">{ft().filesDrop}</span>
          <input
            ref={inputRef}
            id={a11y.id}
            class="fb-file-input"
            type="file"
            multiple={field.maxFiles > 1}
            accept={field.accept.join(",") || undefined}
            onChange={(e) => void add(e.currentTarget.files)}
            aria-invalid={a11y.invalid || undefined}
            aria-describedby={a11y.describedBy}
          />
        </div>
      )}
      <ul class="fb-files" aria-live="polite">
        {files.map((f) => (
          <li key={f.fileId} class="fb-file">
            <span class="fb-file-name">{f.name}</span>
            <span class="fb-file-size">{fmtSize(f.size)}</span>
            <button type="button" class="fb-iconbtn" onClick={() => remove(f.fileId)} aria-label={ft().filesRemove(f.name)}>
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
            </button>
          </li>
        ))}
        {busy.map((name, i) => (
          <li key={`busy-${i}`} class="fb-file is-busy">
            <span class="fb-file-name">{name}</span>
            <span class="fb-file-size">{ft().filesUploading}</span>
          </li>
        ))}
      </ul>
      {problem && (
        <p class="fb-error" role="alert">
          {problem}{" "}
          {failed.length > 0 && (
            <>
              <button type="button" class="fb-linkbtn" onClick={() => void add(failed)}>
                {ft().filesRetry}
              </button>{" "}
              <button
                type="button"
                class="fb-linkbtn"
                onClick={() => {
                  setFailed([]);
                  setProblem(null);
                }}
              >
                {ft().filesSkip}
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * Unterschrift: zeichnen (Maus, Stift, Finger) oder Namen tippen – die Tipp-Variante
 * ist die barrierefreie Alternative ohne Zeigergeste (WCAG 2.5.7).
 */
export function Signature({ field, value, onChange, a11y }: FieldProps<FieldOf<"signature">>) {
  const { client, versionId, ctl } = useFormEnv();
  /** Nur das Ergebnis der jüngsten Speicherung zählt – ältere, später fertige Uploads werden verworfen. */
  const seq = useRef(0);
  const [failed, setFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  const [mode, setMode] = useState<"draw" | "type">("draw");
  const [typed, setTyped] = useState("");
  const [status, setStatus] = useState("");
  const saved = Array.isArray(value) && value.length > 0;

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 3);
    c.width = c.clientWidth * ratio;
    c.height = c.clientHeight * ratio;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = getComputedStyle(c).color || "#111";
  }, [mode]);

  const point = (e: PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const persist = async () => {
    const c = canvasRef.current;
    if (!c) return;
    const mine = ++seq.current;
    setFailed(false);
    const run = async () => {
      const blob: Blob | null = await new Promise((res) => c.toBlob(res, "image/png"));
      if (!blob) throw new Error("toBlob");
      return client.upload(versionId, new File([blob], "unterschrift.png", { type: "image/png" }), field.id);
    };
    try {
      const ref = await ctl.track(run());
      if (mine !== seq.current) return;
      onChange([ref]);
      setStatus(ft().signatureSaved);
    } catch {
      if (mine !== seq.current) return;
      setFailed(true);
      setStatus("");
    }
  };
  useEffect(() => ctl.uploadFailed(field.id, failed ? ft().uploadFailedBlocking : null), [failed]);
  useEffect(() => () => ctl.uploadFailed(field.id, null), []);

  const clear = () => {
    seq.current++;
    setFailed(false);
    const c = canvasRef.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    dirty.current = false;
    setTyped("");
    onChange(undefined);
    setStatus("");
  };

  const renderTyped = (text: string) => {
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.font = `italic 34px "Segoe Script", "Brush Script MT", "Snell Roundhand", cursive`;
    ctx.fillStyle = getComputedStyle(c).color || "#111";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 16, c.clientHeight / 2, c.clientWidth - 32);
  };

  return (
    <div class="fb-signature">
      <canvas
        ref={canvasRef}
        class="fb-signature-pad"
        role="img"
        aria-label={mode === "draw" ? ft().signatureDraw : `${ft().signatureTypedLabel}: ${typed}`}
        aria-describedby={a11y.describedBy}
        onPointerDown={(e) => {
          if (mode !== "draw") return;
          const ctx = canvasRef.current!.getContext("2d")!;
          canvasRef.current!.setPointerCapture(e.pointerId);
          drawing.current = true;
          const [x, y] = point(e);
          ctx.beginPath();
          ctx.moveTo(x, y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = canvasRef.current!.getContext("2d")!;
          const [x, y] = point(e);
          ctx.lineTo(x, y);
          ctx.stroke();
          dirty.current = true;
        }}
        onPointerUp={() => {
          if (!drawing.current) return;
          drawing.current = false;
          if (dirty.current) void persist();
        }}
      />
      {mode === "draw" && !saved && (
        <span class="fb-signature-placeholder" aria-hidden="true">
          {ft().signatureDraw}
        </span>
      )}
      {mode === "type" && (
        <div class="fb-signature-type">
          <label class="fb-sr" for={`${a11y.id}-typed`}>
            {ft().signatureTypedLabel}
          </label>
          <input
            id={`${a11y.id}-typed`}
            class="fb-input"
            type="text"
            value={typed}
            autoComplete="name"
            placeholder={ft().signatureTypedLabel}
            onInput={(e) => {
              setTyped(e.currentTarget.value);
              renderTyped(e.currentTarget.value);
            }}
          />
          <button type="button" class="fb-btn fb-btn--ghost" disabled={!typed.trim()} onClick={() => void persist()}>
            {ft().signatureSave}
          </button>
        </div>
      )}
      <div class="fb-signature-actions">
        <button type="button" class="fb-linkbtn" onClick={clear}>
          {t.signatureClear}
        </button>
        <button
          type="button"
          class="fb-linkbtn"
          onClick={() => {
            clear();
            setMode(mode === "draw" ? "type" : "draw");
          }}
        >
          {mode === "draw" ? ft().signatureType : ft().signatureDrawInstead}
        </button>
      </div>
      {failed && (
        <p class="fb-error" role="alert">
          {ft().signatureFailed}{" "}
          <button type="button" class="fb-linkbtn" onClick={() => void persist()}>
            {ft().filesRetry}
          </button>
        </p>
      )}
      <p class="fb-sr" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
