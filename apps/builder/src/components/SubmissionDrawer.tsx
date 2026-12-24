import { DateInput } from "./DateInput";
import { useEffect, useMemo, useState } from "react";
import { useModal } from "../lib/useModal";
import { ApprovalPanel } from "./Approvals";
import { PaymentPanel } from "./Payments";
import { createPortal } from "react-dom";
import { Check, ChevronDown, ChevronUp, FileDown, FileText, History, Paperclip, Pencil, Printer, Tag, Trash2, X } from "lucide-react";
import { type Field, type FileRef, isField } from "@fobu/schema";
import { formatAnswer } from "@fobu/engine";
import { api, ApiError, type DocumentRef, type Me, type ProcessConfig, type Submission, type SubmissionDetail, atLeast, type Level } from "../lib/api";

export interface Member {
  id: string;
  name: string;
  email: string;
}

export const TONE = {
  neutral: "bg-black/5 text-ink-soft",
  info: "bg-fobu-tint text-fobu-deep",
  warn: "bg-warn-tint text-warn",
  ok: "bg-fobu-deep text-paper",
} as const;

const fmt = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" });
const plain = (s: string) => s.replace(/\{\{[^}]*\}\}/g, "…").replace(/\*\*|\*/g, "");

const STATUS = {
  confirmed: ["bestätigt", "bg-fobu-tint text-fobu-deep"],
  waitlist: ["Warteliste", "bg-warn-tint text-warn"],
  cancelled: ["storniert", "bg-black/5 text-mute line-through"],
} as const;

function Value({ field, sub }: { field: Field; sub: Submission }) {
  const v = sub.answers[field.id];
  if ((field.type === "file_upload" || field.type === "signature") && Array.isArray(v)) {
    return (
      <span className="flex flex-wrap gap-2">
        {(v as FileRef[]).map((f) => (
          <a key={f.fileId} className="inline-flex items-center gap-1 text-fobu underline" href={`/api/v1/files/${f.fileId}`}>
            <Paperclip size={13} aria-hidden="true" />
            {f.name}
          </a>
        ))}
      </span>
    );
  }
  return <>{formatAnswer(field, v, sub.other[field.id]) || <span className="text-mute">–</span>}</>;
}

/** Eingabe zum Bearbeiten einer Angabe – passend zum Feldtyp. */
function EditInput({ field, value, onChange, invalid }: { field: Field; value: unknown; onChange: (v: unknown) => void; invalid: boolean }) {
  const common = { className: `input ${invalid ? "border-danger" : ""}`, "aria-invalid": invalid || undefined, "aria-label": plain(field.label) };
  switch (field.type) {
    case "long_text":
      return <textarea {...common} className={`${common.className} h-24 py-2`} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "number":
    case "slider":
    case "rating":
    case "nps":
    case "scale":
      return <input {...common} type="number" value={value === undefined || value === null ? "" : String(value)} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />;
    case "date":
      return <DateInput type="date" className={common.className} aria-label={common["aria-label"]} emptyText="Keine Angabe" clearLabel={`${common["aria-label"]} leeren`} value={String(value ?? "")} onChange={onChange} />;
    case "time":
      return <DateInput type="time" className={common.className} aria-label={common["aria-label"]} emptyText="Keine Angabe" clearLabel={`${common["aria-label"]} leeren`} value={String(value ?? "")} onChange={onChange} />;
    case "datetime":
      return <DateInput type="datetime-local" className={common.className} aria-label={common["aria-label"]} emptyText="Keine Angabe" clearLabel={`${common["aria-label"]} leeren`} value={String(value ?? "")} onChange={onChange} />;
    case "yes_no":
      return (
        <select {...common} value={value === true ? "yes" : value === false ? "no" : ""} onChange={(e) => onChange(e.target.value === "" ? null : e.target.value === "yes")}>
          <option value="">–</option>
          <option value="yes">Ja</option>
          <option value="no">Nein</option>
        </select>
      );
    case "single_choice":
    case "dropdown":
      return (
        <select {...common} value={String(value ?? "")} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">–</option>
          {field.choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      );
    case "multiple_choice": {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <fieldset className="space-y-1" aria-label={plain(field.label)}>
          {field.choices.map((c) => (
            <label key={c.id} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="accent-[var(--color-fobu)]"
                checked={arr.includes(c.id)}
                onChange={(e) => onChange(e.target.checked ? [...arr, c.id] : arr.filter((x) => x !== c.id))}
              />
              {c.label}
            </label>
          ))}
        </fieldset>
      );
    }
    default:
      return <input {...common} type={field.type === "email" ? "email" : "text"} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
  }
}

function TagEditor({ tags, suggestions, onChange, disabled }: { tags: string[]; suggestions: string[]; onChange: (t: string[]) => void; disabled: boolean }) {
  const [input, setInput] = useState("");
  const add = (t: string) => {
    const v = t.trim();
    if (v && !tags.some((x) => x.toLowerCase() === v.toLowerCase())) onChange([...tags, v]);
    setInput("");
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Tag size={14} className="text-mute" aria-hidden="true" />
      {tags.map((t) => (
        <span key={t} className="inline-flex items-center gap-1 rounded-full bg-fobu-tint px-2.5 py-0.5 text-sm text-fobu-deep">
          {t}
          {!disabled && (
            <button className="rounded-full hover:text-danger" aria-label={`Schlagwort ${t} entfernen`} onClick={() => onChange(tags.filter((x) => x !== t))}>
              <X size={12} />
            </button>
          )}
        </span>
      ))}
      {!disabled && (
        <>
          <input
            className="h-7 min-w-28 flex-1 rounded border border-transparent bg-transparent px-1 text-sm outline-none focus:border-line"
            placeholder={tags.length ? "+ Schlagwort" : "Schlagwort hinzufügen, z. B. bezahlt"}
            aria-label="Schlagwort hinzufügen"
            list="fobu-tag-suggestions"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                add(input);
              }
            }}
            onBlur={() => input && add(input)}
          />
          <datalist id="fobu-tag-suggestions">
            {suggestions
              .filter((s) => !tags.includes(s))
              .map((s) => (
                <option key={s} value={s} />
              ))}
          </datalist>
        </>
      )}
    </div>
  );
}

export function SubmissionDrawer(props: {
  formId: string;
  access: Level;
  sub: Submission;
  onClose: () => void;
  onChanged: () => void;
  onCancel: () => void;
  onDelete: () => void;
  process?: ProcessConfig | null;
  members?: Member[];
  /** Blättern in der aktuellen Liste */
  onPrev?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  position?: string | undefined;
}) {
  const { formId, onClose, onChanged, access } = props;
  const dialogRef = useModal<HTMLElement>(onClose);
  const [detail, setDetail] = useState<SubmissionDetail | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => void api.me().then(setMe, () => {}), []);
  const canEdit = !!me && atLeast(access, "edit");
  const canWork = atLeast(access, "responses");
  const members = props.members ?? [];
  const states = props.process?.states ?? [];

  const load = () => api.submission(formId, props.sub.id).then(setDetail);
  useEffect(() => {
    setDetail(null);
    setEditing(false);
    setMessage(null);
    void load();
    void api.formTags(formId).then(
      (t) => setSuggestions(t.map((x) => x.tag)),
      () => {},
    );
  }, [props.sub.id]);

  // Druck: nur diese Antwort drucken.
  useEffect(() => {
    const root = document.getElementById("root");
    root?.classList.add("fobu-print-hide");
    return () => root?.classList.remove("fobu-print-hide");
  }, []);

  const fields = useMemo(() => (detail ? detail.definition.pages.flatMap((p) => p.blocks.filter(isField)) : []), [detail]);
  const sub = detail?.submission ?? props.sub;
  const fieldLabel = (id: string) => (id === "__state" ? "Bearbeitungsstatus" : id === "__assignee" ? "Zuständig" : plain(fields.find((f) => f.id === id)?.label ?? id));
  const setProcess = async (patch: { state?: string | null; assigneeId?: string | null }) => {
    try {
      await api.setProcess(formId, sub.id, patch);
      await load();
      onChanged();
    } catch (e) {
      setMessage(e instanceof ApiError ? e.message : "Konnte nicht gespeichert werden.");
    }
  };
  const memberName = (id: unknown) => {
    if (id === null || id === undefined) return "niemand";
    const m = members.find((x) => x.id === id);
    return m ? m.name || m.email : "ehemaliges Mitglied";
  };
  const show = (id: string, v: unknown) => {
    if (id === "__state") return v === null || v === undefined ? "ohne Status" : (states.find((s) => s.id === v)?.label ?? String(v));
    if (id === "__assignee") return memberName(v);
    const f = fields.find((x) => x.id === id);
    return v === null || v === undefined ? "–" : f ? formatAnswer(f, v) || "–" : String(v);
  };

  const save = async () => {
    const changes = Object.fromEntries(Object.entries(draft).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(sub.answers[k] ?? null)));
    if (!Object.keys(changes).length) return setEditing(false);
    try {
      const r = await api.editSubmission(formId, sub.id, changes, sub.revision);
      setEditing(false);
      setErrors({});
      setMessage(r.promoted.length ? `Gespeichert. ${r.promoted.length} Person(en) sind von der Warteliste nachgerückt und werden benachrichtigt.` : "Gespeichert.");
      await load();
      onChanged();
    } catch (e) {
      if (e instanceof ApiError && e.body.errors) {
        const errs = e.body.errors as Record<string, Array<{ message: string }>>;
        setErrors(Object.fromEntries(Object.entries(errs).map(([k, v]) => [k, v[0]?.message ?? "Ungültig"])));
        setMessage(null);
      } else setMessage(e instanceof ApiError ? e.message : "Speichern fehlgeschlagen.");
    }
  };

  const [statusLabel, statusCls] = STATUS[sub.status] ?? STATUS.confirmed;

  return createPortal(
    <div className="fobu-print-root fixed inset-0 z-50 flex justify-end bg-ink/30" onClick={onClose}>
      <aside ref={dialogRef} role="dialog" aria-modal="true" aria-label="Antwort" className="flex h-full w-full max-w-xl flex-col bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-4">
          <h2 className="min-w-0 flex-1 truncate font-bold">
            Antwort vom {fmt.format(new Date(sub.createdAt))}{" "}
            <span className={`ml-1 inline-flex h-5 items-center rounded-full px-2 align-middle text-[11px] font-semibold ${statusCls}`}>{statusLabel}</span>
          </h2>
          <span className="hidden text-sm print:inline">{detail?.definition.title}</span>
          {(props.onPrev || props.onNext) && (
            <span className="flex items-center print:hidden">
              <button className="icon-btn" aria-label="Vorherige Antwort" title="Vorherige Antwort" disabled={!props.onPrev} onClick={props.onPrev}>
                <ChevronUp size={16} />
              </button>
              {props.position && <span className="px-1 text-xs tabular-nums text-mute">{props.position}</span>}
              <button className="icon-btn" aria-label="Nächste Antwort" title="Nächste Antwort" disabled={!props.onNext} onClick={props.onNext}>
                <ChevronDown size={16} />
              </button>
            </span>
          )}
          {canEdit && !editing && detail && (
            <button className="btn-outline h-8 print:hidden" onClick={() => (setDraft({ ...sub.answers }), setEditing(true), setMessage(null))}>
              <Pencil size={14} /> Bearbeiten
            </button>
          )}
          <a className="icon-btn print:hidden" href={`/api/v1/forms/${formId}/submissions/${sub.id}/pdf`} aria-label="Als PDF herunterladen" title="PDF herunterladen">
            <FileDown size={16} />
          </a>
          <button className="icon-btn print:hidden" aria-label="Drucken" title="Drucken" onClick={() => window.print()}>
            <Printer size={16} />
          </button>
          <button className="icon-btn print:hidden" aria-label="Schließen" autoFocus onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto">
          <DocumentStrip formId={formId} sid={props.sub.id} status={props.sub.status} />
          {props.sub.payment && <PaymentPanel formId={formId} sid={props.sub.id} access={access} onChanged={onChanged} />}
          {props.sub.approval && <ApprovalPanel formId={formId} sid={props.sub.id} onChanged={onChanged} />}
          {canWork && (props.process?.enabled || members.length > 1) && (
            <div className="flex flex-wrap gap-3 border-b border-line px-4 py-3 print:hidden">
              {props.process?.enabled && (
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-mute">Status</span>
                  <select className="input h-8 w-auto py-0" aria-label="Bearbeitungsstatus" value={sub.processState ?? ""} onChange={(e) => void setProcess({ state: e.target.value || null })}>
                    <option value="">ohne Status</option>
                    {states.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex items-center gap-2 text-sm">
                <span className="text-mute">Zuständig</span>
                <select className="input h-8 w-auto py-0" aria-label="Zuständig" value={sub.assigneeId ?? ""} onChange={(e) => void setProcess({ assigneeId: e.target.value || null })}>
                  <option value="">niemand</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.id === me?.id ? `${m.name || m.email} (ich)` : m.name || m.email}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <div className="border-b border-line px-4 py-3 print:hidden">
            <TagEditor
              tags={sub.tags ?? []}
              suggestions={suggestions}
              disabled={!canEdit}
              onChange={async (t) => {
                setDetail((d) => (d ? { ...d, submission: { ...d.submission, tags: t } } : d));
                await api.setTags(formId, sub.id, t);
                onChanged();
              }}
            />
          </div>

          {message && (
            <p role="status" className="mx-4 mt-3 rounded-md bg-fobu-tint p-2.5 text-sm text-fobu-deep print:hidden">
              {message}
            </p>
          )}

          <dl className="divide-y divide-line">
            {fields.map((f) => {
              const editable = editing && detail?.editable.includes(f.id);
              return (
                <div key={f.id} className="px-4 py-3">
                  <dt className="text-xs font-semibold text-mute">
                    {plain(f.label)}
                    {editing && !editable && <span className="ml-1 font-normal">(nicht änderbar)</span>}
                  </dt>
                  <dd className="mt-1 whitespace-pre-wrap">
                    {editable ? <EditInput field={f} value={draft[f.id]} invalid={!!errors[f.id]} onChange={(v) => setDraft((d) => ({ ...d, [f.id]: v }))} /> : <Value field={f} sub={sub} />}
                    {errors[f.id] && (
                      <span role="alert" className="mt-1 block text-sm text-danger">
                        {errors[f.id]}
                      </span>
                    )}
                  </dd>
                </div>
              );
            })}
            {Object.entries(sub.hidden).map(([k, v]) => (
              <div key={k} className="px-4 py-3">
                <dt className="text-xs font-semibold text-mute">URL: {k}</dt>
                <dd className="mt-0.5">{v}</dd>
              </div>
            ))}
            {Object.entries(sub.variables).map(([k, v]) => (
              <div key={k} className="px-4 py-3">
                <dt className="text-xs font-semibold text-mute">Variable: {k}</dt>
                <dd className="mt-0.5 tabular-nums">{String(v)}</dd>
              </div>
            ))}
          </dl>

          {editing && (
            <div className="sticky bottom-0 flex gap-2 border-t border-line bg-paper p-4">
              <button className="btn-primary" onClick={() => void save()}>
                <Check size={15} /> Änderungen speichern
              </button>
              <button className="btn-ghost" onClick={() => (setEditing(false), setErrors({}))}>
                Abbrechen
              </button>
            </div>
          )}

          {!editing && detail && (
            <>
              <section className="border-t border-line px-4 py-4" aria-labelledby="notes-h">
                <h3 id="notes-h" className="mb-2 text-sm font-bold">
                  Interne Notizen
                </h3>
                <ul className="space-y-2">
                  {detail.notes.map((n) => (
                    <li key={n.id} className="rounded-md bg-desk/70 p-2.5 text-sm">
                      <p className="whitespace-pre-wrap">{n.text}</p>
                      <p className="mt-1 flex items-center gap-2 text-xs text-mute">
                        {n.author || n.authorEmail || "Gelöschtes Konto"} · {fmt.format(new Date(n.createdAt))}
                        {canEdit && (n.userId === me?.id || me?.role === "admin") && (
                          <button
                            className="ml-auto hover:text-danger print:hidden"
                            aria-label="Notiz löschen"
                            onClick={async () => {
                              await api.deleteNote(formId, sub.id, n.id);
                              void load();
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </p>
                    </li>
                  ))}
                </ul>
                {canEdit && (
                  <form
                    className="mt-2 print:hidden"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!note.trim()) return;
                      const r = await api.addNote(formId, sub.id, note);
                      setDetail((d) => (d ? { ...d, notes: r.notes } : d));
                      setNote("");
                    }}
                  >
                    <label className="sr-only" htmlFor="note-input">
                      Neue Notiz
                    </label>
                    <textarea
                      id="note-input"
                      className="input h-16 py-2"
                      placeholder="Notiz fürs Team, z. B. „Rückruf am Montag“ – nur intern sichtbar"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                    <button className="btn-outline mt-1.5 h-8" disabled={!note.trim()}>
                      Notiz hinzufügen
                    </button>
                  </form>
                )}
              </section>

              {detail.hasManageLink && atLeast(props.access, "edit") && (
                <section className="border-t border-line px-4 py-4 text-sm">
                  <p className="text-ink-soft">Die Person hat einen persönlichen Link zum Stornieren bzw. Ändern ihrer Angaben.</p>
                  <button
                    className="btn-outline mt-2 h-8"
                    onClick={async () => {
                      if (!window.confirm("Link sperren? Die Person kann ihre Angaben dann nicht mehr selbst ändern oder stornieren.")) return;
                      await api.revokeManageLink(formId, sub.id);
                      setMessage("Link gesperrt.");
                      await load();
                    }}
                  >
                    Link sperren
                  </button>
                </section>
              )}

              {detail.edits.length > 0 && (
                <section className="border-t border-line px-4 py-4" aria-labelledby="hist-h">
                  <h3 id="hist-h" className="mb-2 flex items-center gap-1.5 text-sm font-bold">
                    <History size={14} aria-hidden="true" /> Änderungsverlauf
                  </h3>
                  <ol className="space-y-2 text-sm">
                    {detail.edits.map((e) => (
                      <li key={e.id}>
                        <p className="text-xs text-mute">
                          {e.source === "self" ? "Selbst geändert (Link aus der Bestätigung)" : e.source === "mail" ? "Selbst geändert (Klick in der Einladungsmail)" : e.author || e.authorEmail || "Gelöschtes Konto"} · {fmt.format(new Date(e.createdAt))}
                        </p>
                        <ul>
                          {Object.entries(e.changes).map(([k, c]) => (
                            <li key={k}>
                              <span className="font-semibold">{fieldLabel(k)}:</span> <del className="text-mute">{show(k, c.from)}</del> → {show(k, c.to)}
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ol>
                </section>
              )}

              {canEdit && (
                <div className="space-y-2 border-t border-line p-4 print:hidden">
                  {sub.status !== "cancelled" && (
                    <button className="btn-outline w-full" onClick={props.onCancel}>
                      Stornieren
                    </button>
                  )}
                  <button className="btn-outline w-full text-danger hover:border-danger" onClick={props.onDelete}>
                    <Trash2 size={15} /> Antwort löschen
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}

/** Dokumentvorlagen, die für diese Antwort gelten – Download (vergibt beim ersten Mal die Nummer). */
function DocumentStrip({ formId, sid, status }: { formId: string; sid: string; status: string }) {
  const [docs, setDocs] = useState<DocumentRef[]>([]);
  const load = () => void api.submissionDocuments(formId, sid).then(setDocs, () => setDocs([]));
  useEffect(load, [formId, sid]);
  if (!docs.length || status === "cancelled") return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5 text-sm print:hidden" role="group" aria-label="Dokumente">
      <span className="text-mute">Dokumente</span>
      {docs.map((d) => (
        <a
          key={d.id}
          className="btn-outline h-8"
          href={`/api/v1/forms/${formId}/submissions/${sid}/documents/${d.id}`}
          onClick={() => setTimeout(load, 1500)}
          title={d.number ? `${d.name} ${d.number} herunterladen` : `${d.name} herunterladen`}
        >
          <FileText size={14} /> {d.name}
          {d.number && <span className="text-xs text-mute">{d.number}</span>}
        </a>
      ))}
    </div>
  );
}
