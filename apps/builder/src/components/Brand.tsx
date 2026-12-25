import { uiText } from "../lib/editorLanguage";
import { useBranding } from "../lib/branding";

export function Brand() {
  const b = useBranding();
  const name = b?.name ?? "Fobu";
  return (
    <span className="flex items-center gap-2">
      {b?.logoUrl ? (
        <img src={b.logoUrl} alt="" className="h-7 w-auto max-w-32 object-contain" />
      ) : (
        <span className="grid size-7 place-items-center rounded-md bg-fobu text-sm font-bold text-white" aria-hidden="true">
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="font-bold tracking-tight">{name}</span>
    </span>
  );
}

export function StatusPill({ status }: { status: "draft" | "live" | "closed" }) {
  const map = {
    draft: [uiText("Entwurf"), "bg-black/5 text-ink-soft"],
    live: [uiText("Online"), "bg-fobu-tint text-fobu-deep"],
    closed: [uiText("Geschlossen"), "bg-warn-tint text-warn"],
  } as const;
  const [label, cls] = map[status];
  return <span className={`inline-flex h-6 items-center rounded-full px-2.5 text-xs font-semibold ${cls}`}>{label}</span>;
}
