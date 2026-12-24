import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BookmarkPlus, Check, Library, Link2, Link2Off, X } from "lucide-react";
import { type Block, isField } from "@fobu/schema";
import { themeContrastWarnings } from "@fobu/engine";
import { api, ApiError, type BrandKit, type LibraryItem, type OwnTemplate } from "../lib/api";
import { useModal } from "../lib/useModal";
import { allKeys, useEditor } from "../lib/store";
import { prepareSnippet } from "../lib/library";
import { shortId } from "../lib/ids";

/*
 * Wiederverwendung im Editor: Markenpakete (Design), Bausteine (Bibliothek) und eigene Vorlagen.
 * Grundsatz: Bausteine und Vorlagen werden immer als Kopie übernommen; nur Markenpakete können
 * zentral verknüpft sein – und das ist im Design-Bereich jederzeit sichtbar.
 */

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function Swatches({ colors }: { colors: Record<string, string> }) {
  return (
    <span className="flex" aria-hidden="true">
      {["primary", "background", "text", "surface"].map((k) => (
        <span key={k} className="size-4 border border-line first:rounded-l last:rounded-r" style={{ background: colors[k] }} />
      ))}
    </span>
  );
}

/* ---------- Markenpaket im Design-Bereich ---------- */

export function BrandKitSection() {
  const def = useEditor((s) => s.def)!;
  const change = useEditor((s) => s.change);
  const [kits, setKits] = useState<BrandKit[] | null>(null);
  const [mode, setMode] = useState<null | "save">(null);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [propagate, setPropagate] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => void api.brandKits().then(setKits, () => setKits([]));
  useEffect(load, []);
  const linkedId = def.theme.brandKitId;
  const linked = kits?.find((k) => k.id === linkedId);
  const contrastOk = themeContrastWarnings(def.theme).length === 0;

  const apply = (kit: BrandKit, link: boolean) =>
    change((d) => {
      d.theme = { ...JSON.parse(JSON.stringify(kit.theme)), ...(link ? { brandKitId: kit.id } : {}) };
    });

  if (!kits) return <p className="text-xs text-mute">Markenpakete werden geladen …</p>;
  return (
    <div className="space-y-2">
      {linkedId ? (
        <div className="rounded-md bg-fobu-tint p-2.5 text-sm text-fobu-deep">
          <p className="flex items-center gap-1.5 font-semibold">
            <Link2 size={14} aria-hidden="true" /> Verknüpft mit „{linked?.name ?? "gelöschtes Paket"}“
          </p>
          <p className="mt-1 text-xs">Die Gestaltung kommt zentral aus dem Paket. Wird das Paket geändert und übernommen, ändert sich auch dieses Formular. Zum Anpassen die Verknüpfung lösen.</p>
          <button className="btn-outline mt-2 h-8 bg-paper" onClick={() => change((d) => void delete d.theme.brandKitId)}>
            <Link2Off size={14} /> Verknüpfung lösen (eigene Kopie)
          </button>
        </div>
      ) : (
        kits.length > 0 && (
          <ul className="space-y-1.5" aria-label="Markenpakete">
            {kits.map((k) => (
              <li key={k.id} className="flex items-center gap-2 rounded-md border border-line p-2 text-sm">
                <Swatches colors={k.theme.colors} />
                <span className="min-w-0 flex-1 truncate font-semibold">{k.name}</span>
                <button className="btn-ghost h-7 px-2 text-xs" title="Gestaltung bleibt zentral mit dem Paket verbunden" onClick={() => apply(k, true)}>
                  Verknüpfen
                </button>
                <button className="btn-ghost h-7 px-2 text-xs" title="Einmalig übernehmen, danach frei anpassbar" onClick={() => apply(k, false)}>
                  Als Kopie
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      {kits.length === 0 && !linkedId && <p className="text-xs text-mute">Noch keine Markenpakete. Speichere eine gelungene Gestaltung, um sie in allen Formularen zu verwenden.</p>}

      {!linkedId && mode === null && (
        <button className="btn-ghost h-8 px-2 text-fobu" onClick={() => (setMode("save"), setMsg(null), setName(""), setTarget(""))}>
          <BookmarkPlus size={14} /> Gestaltung als Markenpaket speichern
        </button>
      )}
      {mode === "save" && (
        <form
          className="space-y-2 rounded-md border border-line p-2.5"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              if (target) {
                const r = await api.updateBrandKit(target, { theme: def.theme, propagate });
                change((d) => void (d.theme.brandKitId = target));
                setMsg({ ok: true, text: r.updated > 1 ? `Paket aktualisiert – in ${r.updated} verknüpfte Formulare übernommen.` : "Paket aktualisiert." });
              } else {
                const kit = await api.createBrandKit(name.trim(), def.theme);
                change((d) => void (d.theme.brandKitId = kit.id));
                setMsg({ ok: true, text: `Markenpaket „${kit.name}“ gespeichert und verknüpft.` });
              }
              setMode(null);
              load();
            } catch (err) {
              setMsg({ ok: false, text: errText(err, "Speichern fehlgeschlagen.") });
            }
          }}
        >
          <label className="block">
            <span className="label">Speichern als</span>
            <select className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Neues Markenpaket</option>
              {kits
                .filter((k) => k.canChange)
                .map((k) => (
                  <option key={k.id} value={k.id}>
                    „{k.name}“ ersetzen
                  </option>
                ))}
            </select>
          </label>
          {target ? (
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={propagate} onChange={(e) => setPropagate(e.target.checked)} />
              <span>
                In alle verknüpften Formulare übernehmen ({kits.find((k) => k.id === target)?.forms ?? 0}) – auch in deren veröffentlichte Fassung. Ohne Haken gilt die Änderung nur für neue
                Verknüpfungen.
              </span>
            </label>
          ) : (
            <label className="block">
              <span className="label">Name</span>
              <input className="input" value={name} maxLength={80} placeholder="z. B. Hausfarben Verein" onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          {!contrastOk && <p className="text-xs text-danger">Erst die Kontrastwarnungen unten beheben – Markenpakete müssen gut lesbar sein.</p>}
          <div className="flex gap-2">
            <button className="btn-primary h-8" disabled={!contrastOk || (!target && !name.trim())}>
              Speichern
            </button>
            <button type="button" className="btn-ghost h-8" onClick={() => setMode(null)}>
              Abbrechen
            </button>
          </div>
        </form>
      )}
      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`text-xs ${msg.ok ? "text-fobu-deep" : "text-danger"}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}

/* ---------- Bausteine ---------- */

/** „In Bibliothek speichern“ für eine Seite oder eine einzelne Frage. */
export function SaveToLibrary({ kind, title, blocks, defaultName }: { kind: LibraryItem["kind"]; title?: string | undefined; blocks: Block[]; defaultName: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(defaultName);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (!open)
    return (
      <div>
        <button className="btn-ghost h-8 px-2 text-fobu" disabled={blocks.length === 0} onClick={() => (setOpen(true), setName(defaultName), setMsg(null))}>
          <Library size={14} /> {kind === "page" ? "Seite als Baustein speichern" : "In Bausteinbibliothek speichern"}
        </button>
        {msg && (
          <p role="status" className="px-2 text-xs text-fobu-deep">
            {msg.text}
          </p>
        )}
      </div>
    );
  return (
    <form
      className="space-y-2 rounded-md border border-line p-2.5"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api.addToLibrary(name.trim(), kind, { ...(title ? { title } : {}), blocks });
          setOpen(false);
          setMsg({ ok: true, text: `„${name.trim()}“ liegt jetzt in der Bausteinbibliothek – für alle im Team.` });
        } catch (err) {
          setMsg({ ok: false, text: errText(err, "Speichern fehlgeschlagen.") });
        }
      }}
    >
      <label className="block">
        <span className="label">Name des Bausteins</span>
        <input className="input" value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="text-xs text-mute">Beim Einfügen entsteht immer eine Kopie; spätere Änderungen am Baustein wirken nicht auf bestehende Formulare.</p>
      {msg && !msg.ok && (
        <p role="alert" className="text-xs text-danger">
          {msg.text}
        </p>
      )}
      <div className="flex gap-2">
        <button className="btn-primary h-8" disabled={!name.trim()}>
          Speichern
        </button>
        <button type="button" className="btn-ghost h-8" onClick={() => setOpen(false)}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

/** Baustein aus der Bibliothek einfügen – als neue Seite oder ans Ende einer Seite. */
export function LibraryInsertDialog({ pageIndex, onClose }: { pageIndex: number; onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(onClose);
  const change = useEditor((s) => s.change);
  const select = useEditor((s) => s.select);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => void api.library().then(setItems, (e) => setError(errText(e, "Bibliothek konnte nicht geladen werden."))), []);

  const insert = (item: LibraryItem, asPage: boolean) => {
    let firstId: string | null = null;
    change((d) => {
      const { blocks } = prepareSnippet(item.content.blocks, allKeys(d as never));
      firstId = blocks[0]?.id ?? null;
      if (asPage) d.pages.splice(pageIndex + 1, 0, { id: shortId(), title: item.content.title ?? item.name, blocks, rules: [] } as never);
      else d.pages[pageIndex]!.blocks.push(...(blocks as never[]));
    });
    if (firstId) select({ kind: "block", id: firstId });
    onClose();
  };
  const shown = (items ?? []).filter((i) => !q.trim() || `${i.name} ${i.content.blocks.map((b) => ("label" in b ? b.label : "")).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase()));

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lib-h"
        className="flex max-h-[80vh] w-full max-w-xl flex-col rounded-[var(--radius-card)] bg-paper shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Library size={17} className="text-fobu" aria-hidden="true" />
          <h2 id="lib-h" className="flex-1 font-bold">
            Aus Bausteinbibliothek einfügen
          </h2>
          <button className="icon-btn" aria-label="Schließen" autoFocus onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <div className="space-y-3 overflow-y-auto p-4">
          <p className="text-xs text-mute">Eingefügt wird eine Kopie mit neuen Feldern. Bedingungen, die sich auf Fragen außerhalb des Bausteins beziehen, entfallen.</p>
          {items && items.length > 4 && <input className="input" type="search" aria-label="Bausteine durchsuchen" placeholder="Suchen" value={q} onChange={(e) => setQ(e.target.value)} />}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          {items && items.length === 0 && <p className="text-sm text-mute">Noch keine Bausteine. Speichere eine Seite oder Frage über ihre Einstellungen („Als Baustein speichern“).</p>}
          <ul className="space-y-2">
            {shown.map((i) => {
              const labels = i.content.blocks.filter(isField).map((b) => b.label);
              return (
                <li key={i.id} className="rounded-lg border border-line p-3">
                  <p className="font-semibold">{i.name}</p>
                  <p className="text-xs text-mute">
                    {i.kind === "page" ? "Seite" : "Fragen"} · {labels.length} {labels.length === 1 ? "Frage" : "Fragen"}
                    {i.author ? ` · von ${i.author}` : ""}
                  </p>
                  {labels.length > 0 && <p className="mt-1 line-clamp-2 text-sm text-ink-soft">{labels.slice(0, 5).join(" · ")}</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button className="btn-outline h-8" onClick={() => insert(i, false)}>
                      Auf diese Seite einfügen
                    </button>
                    <button className="btn-ghost h-8" onClick={() => insert(i, true)}>
                      Als neue Seite einfügen
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ---------- Eigene Vorlage ---------- */

export function SaveTemplateDialog({ formId, title, onClose }: { formId: string; title: string; onClose: () => void }) {
  const dialogRef = useModal<HTMLDivElement>(onClose);
  const [templates, setTemplates] = useState<OwnTemplate[]>([]);
  const [replaceId, setReplaceId] = useState("");
  const [name, setName] = useState(title);
  const [description, setDescription] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const def = useEditor((s) => s.def);
  useEffect(
    () =>
      void api.templates().then(
        (t) => setTemplates(t.filter((x) => x.canChange)),
        () => {},
      ),
    [],
  );
  const mine = templates.find((t) => t.sourceFormId === formId);
  useEffect(() => {
    if (mine) setReplaceId(mine.id);
  }, [mine?.id]);
  useEffect(() => {
    const t = templates.find((x) => x.id === replaceId);
    if (t) setName(t.name), setDescription(t.description);
    else setName(title);
  }, [replaceId]);

  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/30 p-4" onClick={onClose}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="tpl-h" className="w-full max-w-md rounded-[var(--radius-card)] bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <BookmarkPlus size={17} className="text-fobu" aria-hidden="true" />
          <h2 id="tpl-h" className="flex-1 font-bold">
            Als Vorlage speichern
          </h2>
          <button className="icon-btn" aria-label="Schließen" autoFocus onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        {done ? (
          <div className="space-y-3 p-4">
            <p role="status" className="flex items-center gap-2 text-sm text-fobu-deep">
              <Check size={16} aria-hidden="true" /> {done}
            </p>
            <button className="btn-primary" onClick={onClose}>
              Fertig
            </button>
          </div>
        ) : (
          <form
            className="space-y-3 p-4"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const r = await api.saveAsTemplate(formId, name.trim(), description.trim(), replaceId || undefined, def ?? undefined);
                setDone(
                  r.replaced
                    ? `Vorlage „${name.trim()}“ aktualisiert. Bestehende Formulare aus dieser Vorlage bleiben unverändert.`
                    : `Vorlage „${name.trim()}“ gespeichert – sie erscheint unter „Neues Formular“ → „Eigene Vorlagen“.`,
                );
              } catch (err) {
                setError(errText(err, "Speichern fehlgeschlagen."));
              }
            }}
          >
            <p className="text-sm text-ink-soft">Gespeichert wird der aktuelle Entwurf mit Fragen, Logik, Design und Einstellungen. Wer die Vorlage nutzt, bekommt eine eigene Kopie.</p>
            {templates.length > 0 && (
              <label className="block">
                <span className="label">Speichern als</span>
                <select className="input" value={replaceId} onChange={(e) => setReplaceId(e.target.value)}>
                  <option value="">Neue Vorlage</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      „{t.name}“ ersetzen
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">
              <span className="label">Name der Vorlage</span>
              <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="block">
              <span className="label">Beschreibung (optional)</span>
              <input className="input" value={description} maxLength={300} placeholder="Wofür ist die Vorlage gedacht?" onChange={(e) => setDescription(e.target.value)} />
            </label>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <button className="btn-primary" disabled={!name.trim()}>
              {replaceId ? "Vorlage aktualisieren" : "Vorlage speichern"}
            </button>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
