import type { CardPreview } from "../lib/api";

/** Miniatur eines Formulars in seinem Design: Hintergrund, Karte, Logo, Titel, erste Fragen. */
export function FormThumb({ title, p, className = "h-36" }: { title: string; p: CardPreview; className?: string }) {
  const c = p.colors;
  const primary = c.primary ?? "#0b7a75";
  const surface = c.surface ?? "#ffffff";
  const text = c.text ?? "#111827";
  const bg = p.background;
  const background =
    bg.kind === "image" && bg.url
      ? `center / cover no-repeat url("${bg.url}")`
      : bg.kind === "gradient" && bg.from && bg.to
        ? `linear-gradient(${bg.angle ?? 135}deg, ${bg.from}, ${bg.to})`
        : (c.background ?? "#f3f4f6");
  const conversational = p.mode === "conversational";
  return (
    <div className={`relative overflow-hidden ${className}`} style={{ background }} aria-hidden="true">
      <div
        className={`absolute inset-x-4 top-4 bottom-0 rounded-t-lg p-3 shadow-sm ${conversational ? "flex flex-col justify-center" : ""}`}
        style={{ background: surface, color: text }}
      >
        {p.logoUrl && <img src={p.logoUrl} alt="" className="mb-1.5 h-4 w-auto max-w-20 object-contain" loading="lazy" />}
        <div className="truncate text-[11px] font-bold leading-tight">{title}</div>
        {!conversational && <div className="mt-1 h-1 w-1/3 rounded-full" style={{ background: primary, opacity: 0.85 }} />}
        <div className="mt-2 space-y-1.5">
          {(conversational ? p.questions.slice(0, 1) : p.questions.slice(0, 2)).map((q, i) => (
            <div key={i}>
              <div className="truncate text-[9px] leading-tight opacity-75">{q}</div>
              <div className="mt-0.5 h-3 rounded-sm border" style={{ borderColor: `${text}22` }} />
            </div>
          ))}
          {p.questions.length === 0 && <div className="h-3 w-2/3 rounded-sm" style={{ background: `${text}12` }} />}
        </div>
        <div className="mt-2 h-3.5 w-12 rounded-sm" style={{ background: primary }} />
      </div>
    </div>
  );
}
