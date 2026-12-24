import { useEffect, useState } from "preact/hooks";
import type { FieldOf } from "@fobu/schema";
import { useFormEnv } from "../../lib/context";
import type { LookupResult } from "../../lib/client";
import { t } from "../../lib/i18n";
import { tx } from "./lookup-texts";
import type { FieldProps } from "./types";

type State = { status: "waiting" } | { status: "loading" } | { status: "error" } | ({ status: "ready" } & LookupResult);

/**
 * Auswahl aus einer Datenquelle: lädt die Optionen vom Server (nur erlaubte Spalten),
 * abhängig von einer vorherigen Antwort. Nach der Wahl werden zugeordnete Felder vorbelegt.
 */
export function Lookup({ field, value, onChange, a11y }: FieldProps<FieldOf<"lookup">>) {
  const { client, versionId, ctl } = useFormEnv();
  const parentId = field.source.filterFieldId;
  const parentRaw = parentId ? ctl.answers[parentId] : undefined;
  const parent = parentRaw === undefined || parentRaw === null ? "" : String(parentRaw);
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (parentId && !parent) return setState({ status: "waiting" });
    if (!client.lookup) return setState({ status: "error" });
    let alive = true;
    setState({ status: "loading" });
    client.lookup(versionId, field, parentId ? parent : null).then(
      (r) => alive && setState({ status: "ready", ...r }),
      () => alive && setState({ status: "error" }),
    );
    return () => void (alive = false);
  }, [parent, attempt, field.id, field.source.sourceId, field.source.valueColumn, field.source.filterColumn]);

  // Passt die bisherige Wahl nicht mehr (z. B. anderes Bundesland), wird sie zurückgesetzt.
  useEffect(() => {
    const stale = (state.status === "ready" && !state.options.some((o) => o.value === value)) || state.status === "waiting";
    if (stale && typeof value === "string" && value) onChange(undefined);
  }, [state]);

  if (state.status === "error") {
    return (
      <div class="fb-alert" role="alert" id={a11y.id} tabIndex={-1}>
        <p>{tx().lookupError}</p>
        <button type="button" class="fb-linkbtn" onClick={() => setAttempt((n) => n + 1)}>
          {tx().lookupRetry}
        </button>
      </div>
    );
  }
  const options = state.status === "ready" ? state.options : [];
  const busy = state.status === "loading";
  const hint = state.status === "waiting" ? tx().lookupWaiting : state.status === "ready" && !options.length ? tx().lookupEmpty : state.status === "ready" && state.truncated ? tx().lookupTruncated : null;
  return (
    <div class="fb-select-wrap">
      <select
        class="fb-input fb-select"
        id={a11y.id}
        value={typeof value === "string" ? value : ""}
        disabled={state.status !== "ready" || !options.length}
        aria-busy={busy || undefined}
        onChange={(e) => {
          const v = e.currentTarget.value || undefined;
          onChange(v);
          const opt = options.find((o) => o.value === v);
          if (opt?.fill) for (const [fid, val] of Object.entries(opt.fill)) ctl.setAnswer(fid, val || undefined);
        }}
        required={field.required}
        aria-required={field.required}
        aria-invalid={a11y.invalid || undefined}
        aria-describedby={[a11y.describedBy, hint ? `${a11y.id}-hint` : ""].filter(Boolean).join(" ") || undefined}
      >
        <option value="">{busy ? tx().lookupLoading : field.placeholder || t.selectPlaceholder}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && (
        <p class="fb-hint" id={`${a11y.id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}
