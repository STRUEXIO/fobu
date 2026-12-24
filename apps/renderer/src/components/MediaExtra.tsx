import { useState } from "preact/hooks";
import type { ContentBlock } from "@fobu/schema";
import { useFormEnv } from "../lib/context";
import { t } from "../lib/i18n";
import { MediaDialog } from "./MediaBlocks";

type Of<T extends ContentBlock["type"]> = Extract<ContentBlock, { type: T }>;

const VIDEO_FILE = /\.(mp4|webm|ogg|ogv|mov|m4v)(\?|#|$)/i;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function VideoBlock({ block }: { block: Of<"video"> }) {
  const { tpl } = useFormEnv();
  const [open, setOpen] = useState(false);
  const title = tpl(block.title);
  if (!VIDEO_FILE.test(block.url)) {
    // Plattform-Videos (YouTube, Vimeo …) bewusst nicht einbetten (DSGVO) – nur verlinken.
    return (
      <p class="fb-paragraph">
        <a href={block.url} target="_blank" rel="noopener noreferrer">
          {t.videoOpen}: {title}
        </a>
      </p>
    );
  }
  const auto = block.autoplay && !reducedMotion();
  const video = (inDialog: boolean) => (
    <video
      class={inDialog ? "fb-dialog-media" : undefined}
      src={block.url}
      poster={block.poster}
      title={title || undefined}
      controls={block.controls || inDialog}
      // Automatisch nur stumm – sonst blockieren Browser das Abspielen.
      autoplay={inDialog || auto}
      muted={block.muted || (!inDialog && auto)}
      loop={block.loop}
      playsInline
      preload={inDialog || auto ? "auto" : "metadata"}
    />
  );
  if (block.display === "inline") return <figure class="fb-figure fb-figure--video">{video(false)}</figure>;
  return (
    <figure class="fb-figure fb-figure--video">
      <button type="button" class="fb-video-teaser" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {block.poster ? <img src={block.poster} alt="" loading="lazy" /> : <span class="fb-video-blank" />}
        <span class="fb-video-play" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="28" height="28">
            <path d="M8 5v14l11-7z" />
          </svg>
        </span>
        <span class="fb-video-label">
          {t.videoPlay}
          {title ? `: ${title}` : ""}
        </span>
      </button>
      {open && (
        <MediaDialog label={title || t.videoPlay} onClose={() => setOpen(false)}>
          {video(true)}
        </MediaDialog>
      )}
    </figure>
  );
}

export function DocumentBlock({ block }: { block: Of<"document"> }) {
  const { tpl } = useFormEnv();
  const [open, setOpen] = useState(false);
  const name = block.fileName ?? decodeURIComponent(block.url.split("/").pop() ?? "");
  const pdf = /\.pdf$/i.test(name);
  const title = tpl(block.title);
  const size = block.size ? ` · ${block.size >= 1e6 ? `${(block.size / 1e6).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(block.size / 1e3))} KB`}` : "";
  const body = (
    <>
      <span class="fb-document-badge" aria-hidden="true">
        {(/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? "DOC").toUpperCase().slice(0, 4)}
      </span>
      <span class="fb-document-text">
        <strong>{title}</strong>
        <small>
          {name}
          {size}
        </small>
      </span>
    </>
  );
  const link = (cls: string, label: string) => (
    <a class={cls} href={block.url} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  );
  const modal = pdf && block.display === "modal";
  return (
    <figure class="fb-document">
      {block.display === "embed" && pdf && <iframe class="fb-document-frame" src={`${block.url}#view=FitH`} title={title} loading="lazy" />}
      {modal ? (
        <button type="button" class="fb-document-link" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {body}
          <span class="fb-document-open">{t.mediaEnlarge}</span>
        </button>
      ) : (
        <a class="fb-document-link" href={block.url} target="_blank" rel="noopener noreferrer">
          {body}
          <span class="fb-document-open">{pdf ? t.documentOpen : t.documentDownload}</span>
        </a>
      )}
      {block.display === "embed" && pdf && (
        <button type="button" class="fb-linkbtn fb-document-enlarge" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {t.mediaEnlarge}
        </button>
      )}
      {open && (
        <MediaDialog label={title || name} onClose={() => setOpen(false)} extra={link("fb-dialog-open", t.documentOpen)}>
          <iframe class="fb-dialog-frame" src={`${block.url}#view=FitH`} title={title || name} />
        </MediaDialog>
      )}
    </figure>
  );
}
