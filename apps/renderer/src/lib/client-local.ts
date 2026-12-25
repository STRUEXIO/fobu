import { uiText } from "./standaloneLanguage";
import type { AnswerIssue } from "@fobu/engine";
import type { FileRef } from "@fobu/schema";
import { type FormClient, getJson, type LookupFieldDef, type LookupResult, type OutgoingSubmission, randomId, type SubmitResult } from "./client";

/*
 * Clients für Beispielseiten und die Editor-Vorschau – eigener Teil, nicht im Bundle veröffentlichter Formulare.
 */

/** Editor-Vorschau/Testmodus: direkt aus der Konfiguration (angemeldet). */
const adminLookup = (field: LookupFieldDef, parent: string | null) => {
  const q = new URLSearchParams({ valueColumn: field.source.valueColumn });
  if (field.source.labelColumn) q.set("labelColumn", field.source.labelColumn);
  if (field.source.filterColumn) q.set("filterColumn", field.source.filterColumn);
  if (parent !== null) q.set("parent", parent);
  if (field.fill.length) q.set("fill", JSON.stringify(field.fill));
  return getJson<LookupResult>(`/api/v1/data-sources/${encodeURIComponent(field.source.sourceId)}/options?${q}`, { credentials: "same-origin" });
};


/** Für Demos und die Builder-Vorschau: nichts verlässt den Browser. */
export class LocalClient implements FormClient {
  readonly submissions: Array<{ versionId: string; input: OutgoingSubmission }> = [];

  async submit(versionId: string, input: OutgoingSubmission): Promise<SubmitResult> {
    this.submissions.push({ versionId, input });
    if (import.meta.env.DEV) console.info("[fobu] Einreichung (lokal)", input);
    return { ok: true };
  }

  async upload(_versionId: string, file: File): Promise<FileRef> {
    return { fileId: `local-${randomId()}`, name: file.name, size: file.size, mimeType: file.type || "application/octet-stream" };
  }

  lookup(_versionId: string, field: LookupFieldDef, parent: string | null) {
    return adminLookup(field, parent);
  }
}

/**
 * Vorschau mit „Testantworten speichern“: schickt an die Editor-API (angemeldet, gleicher Ursprung).
 * Testantworten zählen nirgends mit; Mails/Webhooks laufen gekennzeichnet als Test.
 */
export class TestClient implements FormClient {
  constructor(private readonly formId: string) {}

  async submit(_versionId: string, input: OutgoingSubmission): Promise<SubmitResult> {
    const { _hp, startedAt, sessionId, ...rest } = input;
    void [_hp, startedAt, sessionId];
    let res: Response;
    try {
      res = await fetch(`/api/v1/forms/${encodeURIComponent(this.formId)}/test-submissions`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-fobu-request": "1" },
        body: JSON.stringify(rest),
      });
    } catch {
      return { ok: false, message: "network" };
    }
    if (res.ok) return (await res.json()) as SubmitResult;
    const body = (await res.json().catch(() => ({}))) as { errors?: Record<string, AnswerIssue[]> };
    return { ok: false, ...(body.errors ? { errors: body.errors } : { message: "network" }) };
  }

  async upload(_versionId: string, file: File, fieldId: string): Promise<FileRef> {
    const body = new FormData();
    body.append("file", file);
    body.append("fieldId", fieldId);
    const res = await fetch(`/api/v1/forms/${encodeURIComponent(this.formId)}/test-uploads`, { method: "POST", body, credentials: "same-origin", headers: { "x-fobu-request": "1" } });
    if (!res.ok) throw new Error(uiText("Upload fehlgeschlagen (HTTP {0})", res.status));
    return (await res.json()) as FileRef;
  }

  lookup(_versionId: string, field: LookupFieldDef, parent: string | null) {
    return adminLookup(field, parent);
  }
}

