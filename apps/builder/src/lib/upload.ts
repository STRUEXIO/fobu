import { uiText, uiRegion } from "./editorLanguage";
/**
 * Vorschaubilder entstehen im Browser (WebP, sonst JPEG/PNG) – der Server braucht dafür keine Bild-, Video- oder PDF-Bibliothek.
 * Bilder: verkleinert; Videos: Standbild; PDFs: erste Seite (pdf.js, nur bei Bedarf geladen).
 * Große Bilder bekommen zusätzlich eine Web-Fassung (längste Seite ≤ 2400 px), die Formulare statt des Originals ausliefern.
 */
type Thumb = { thumb: Blob | null; width: number | null; height: number | null; web?: Blob | null };
const NONE: Thumb = { thumb: null, width: null, height: null };
const MAX_THUMB_BYTES = 500 * 1024;
/** Web-Fassung: längste Seite in Pixeln (reicht für ganze Bildschirmbreite bei doppelter Pixeldichte). */
export const WEB_MAX_SIDE = 2400;
/** Darunter lohnt sich eine Web-Fassung nicht (Server prüft dieselbe Grenze für das Nachreichen). */
export const WEB_MIN_BYTES = 300 * 1024;

const toBlob = (canvas: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, q));

/** Hat das Bild durchsichtige Stellen? (Stichprobe; JPEG hätte dort schwarzen Hintergrund) */
function hasAlpha(canvas: HTMLCanvasElement) {
  try {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    const step = Math.max(1, Math.floor(data.length / 4 / 200_000)) * 4;
    for (let i = 3; i < data.length; i += step) if (data[i]! < 255) return true;
    return false;
  } catch {
    return true;
  }
}

/** Canvas → WebP (Safari kann kein WebP erzeugen → JPEG, bei Transparenz PNG). */
async function encode(canvas: HTMLCanvasElement, maxBytes = MAX_THUMB_BYTES, quality = 0.82): Promise<Blob | null> {
  const webp = await toBlob(canvas, "image/webp", quality);
  if (webp && webp.type === "image/webp" && webp.size <= maxBytes) return webp;
  const out = hasAlpha(canvas) ? await toBlob(canvas, "image/png") : await toBlob(canvas, "image/jpeg", quality);
  return out && out.size <= maxBytes ? out : null;
}

function canvasFor(w: number, h: number, max: number) {
  const scale = Math.min(1, max / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  return canvas;
}

const withTimeout = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(uiText("Zeitüberschreitung"))), ms))]);

/** Standbild eines Videos (bei ~1 s, sonst in der Mitte) – dient auch als Vorschaubild im Formular. */
async function videoThumbnail(file: Blob | string): Promise<Thumb> {
  // Datei aus der Bibliothek direkt über ihre Adresse (kein Herunterladen ganzer Videos), sonst lokale Kopie.
  const url = typeof file === "string" ? file : URL.createObjectURL(file);
  const v = document.createElement("video");
  try {
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    await withTimeout(
      new Promise<void>((res, rej) => {
        v.onloadeddata = () => res();
        v.onerror = () => rej(new Error(uiText("Video lässt sich nicht lesen")));
      }),
      15000,
    );
    const at = Number.isFinite(v.duration) && v.duration > 0 ? Math.min(1, v.duration / 2) : 0;
    if (at > 0) {
      await withTimeout(
        new Promise<void>((res) => {
          v.onseeked = () => res();
          v.currentTime = at;
        }),
        15000,
      );
    }
    if (!v.videoWidth) return NONE;
    const canvas = canvasFor(v.videoWidth, v.videoHeight, 960);
    canvas.getContext("2d")!.drawImage(v, 0, 0, canvas.width, canvas.height);
    return { thumb: await encode(canvas), width: v.videoWidth, height: v.videoHeight };
  } catch {
    return NONE;
  } finally {
    v.removeAttribute("src");
    v.load();
    if (typeof file !== "string") URL.revokeObjectURL(url);
  }
}

async function imageThumbnail(file: Blob, type: string): Promise<Thumb> {
  try {
    const bmp = await createImageBitmap(file);
    const canvas = canvasFor(bmp.width, bmp.height, 480);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const thumb = await encode(canvas);
    return { thumb, width: bmp.width, height: bmp.height, web: await webVariant(bmp, file.size, type) };
  } catch {
    return NONE;
  }
}

/**
 * Web-Fassung großer Bilder: verkleinert und komprimiert (z. B. 6 MB-Logo → wenige hundert KB).
 * Nur wenn sie deutlich kleiner ist als das Original; GIF bleibt unangetastet (Animationen).
 */
async function webVariant(bmp: ImageBitmap, size: number, type: string): Promise<Blob | null> {
  if (!/^image\/(png|jpeg|webp|avif)$/.test(type) || size <= WEB_MIN_BYTES) return null;
  try {
    const canvas = canvasFor(bmp.width, bmp.height, WEB_MAX_SIDE);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const out = await encode(canvas, 20 * 1024 * 1024, 0.86);
    return out && out.size < size * 0.8 ? out : null;
  } catch {
    return null;
  }
}

/** Erste Seite eines PDFs (pdf.js wird erst hier geladen). */
async function pdfThumbnail(file: Blob): Promise<Thumb> {
  try {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // Legacy-Build: läuft auch in nicht ganz aktuellen Browsern. Als eigener Worker gebündelt (.js) – „.mjs“ liefern manche Server mit falschem MIME-Typ aus.
    if (!pdfjs.GlobalWorkerOptions.workerPort) {
      const { default: PdfWorker } = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker");
      pdfjs.GlobalWorkerOptions.workerPort = new PdfWorker();
    }
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await withTimeout(task.promise, 20000);
    try {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(2, 480 / Math.max(base.width, base.height)) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await withTimeout(page.render({ canvas, canvasContext: ctx, viewport }).promise, 20000);
      return { thumb: await encode(canvas), width: null, height: null };
    } finally {
      void task.destroy();
    }
  } catch (e) {
    console.warn("[fobu] PDF-Vorschau", e);
    return NONE;
  }
}

/** Vorschau für eine Datei; `type` ist der MIME-Typ (bei nachträglich geladenen Dateien vom Server). */
export function thumbnailFor(file: Blob, type = file.type): Promise<Thumb> {
  if (/^video\//.test(type)) return videoThumbnail(file);
  if (type === "application/pdf") return pdfThumbnail(file);
  if (/^image\/(png|jpeg|webp|gif|avif)$/.test(type)) return imageThumbnail(file, type);
  return Promise.resolve(NONE);
}

/** Für vorhandene Dateien: Vorschau aus der Bibliothek erzeugen. */
export async function thumbnailFromUrl(url: string, mime: string): Promise<Thumb> {
  if (/^video\//.test(mime)) return videoThumbnail(url);
  try {
    const r = await fetch(url);
    if (!r.ok) return NONE;
    return thumbnailFor(await r.blob(), mime);
  } catch {
    return NONE;
  }
}

export const canThumbnail = (mime: string) => /^video\//.test(mime) || mime === "application/pdf" || /^image\/(png|jpeg|webp|gif|avif)$/.test(mime);

export async function assetFormData(file: File, folderId: string | null, categories: string[] = []): Promise<FormData> {
  const fd = new FormData();
  fd.set("file", file);
  if (folderId) fd.set("folderId", folderId);
  if (categories.length) fd.set("categories", JSON.stringify(categories));
  const t = await thumbnailFor(file);
  if (t.thumb) fd.set("thumb", t.thumb, t.thumb.type === "image/webp" ? "thumb.webp" : "thumb.jpg");
  setWeb(fd, file.type, t);
  if (t.width) fd.set("width", String(t.width));
  if (t.height) fd.set("height", String(t.height));
  return fd;
}

/** Web-Fassung anhängen; bei Bildern sonst vermerken, dass geprüft wurde (kein erneutes Nachreichen). */
export function setWeb(fd: FormData, type: string, t: Thumb) {
  if (t.web) fd.set("web", t.web, t.web.type === "image/webp" ? "web.webp" : t.web.type === "image/png" ? "web.png" : "web.jpg");
  else if (/^image\/(png|jpeg|webp|avif)$/.test(type) && t.width) fd.set("webChecked", "1");
}

/** Braucht eine ältere Bilddatei noch eine Web-Fassung? */
export const needsWeb = (a: { mime: string; size: number; webChecked: boolean }) => !a.webChecked && a.size > WEB_MIN_BYTES && /^image\/(png|jpeg|webp|avif)$/.test(a.mime);

export const fmtSize = (n: number) => (n >= 1e6 ? `${(n / 1e6).toLocaleString(uiRegion(), { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
