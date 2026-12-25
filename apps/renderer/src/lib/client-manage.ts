import { uiText } from "./standaloneLanguage";
import type { AnswerIssue } from "@fobu/engine";
import type { FileRef } from "@fobu/schema";
import { emailCodeApi, type FormClient, type LookupFieldDef, type OutgoingSubmission, publicLookup, type SubmitResult } from "./client";
import { markKnown } from "./verify";

/**
 * Selbstbearbeitung über den Verwaltungslink: schickt die Neufassung samt Stand (Revision),
 * damit keine neueren Änderungen überschrieben werden.
 */
export class ManageClient implements FormClient {
  constructor(
    private readonly token: string,
    private revision: number,
    known: Record<string, unknown> = {},
  ) {
    markKnown(known);
  }

  private codes = emailCodeApi(() => ({}));
  emailCode = this.codes.emailCode;
  verifyEmailCode = this.codes.verifyEmailCode;

  async submit(_versionId: string, input: OutgoingSubmission): Promise<SubmitResult> {
    let res: Response;
    try {
      res = await fetch(`/api/v1/public/manage/${encodeURIComponent(this.token)}/edit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ answers: input.answers, other: input.other, revision: this.revision, ...(input.verifications ? { verifications: input.verifications } : {}) }),
      });
    } catch {
      return { ok: false, message: "network" };
    }
    if (res.ok) {
      const b = (await res.json()) as { revision?: number };
      if (typeof b.revision === "number") this.revision = b.revision;
      return { ok: true };
    }
    if (res.status === 403) return { ok: false, message: "closed" };
    const body = (await res.json().catch(() => ({}))) as { errors?: Record<string, AnswerIssue[]> };
    // 409 mit Feldfehlern: ausgebucht oder Betrag bereits bezahlt – am Feld zeigen; sonst Bearbeitungskonflikt.
    if (res.status === 409 && !body.errors) return { ok: false, message: "conflict" };
    return { ok: false, ...(body.errors ? { errors: body.errors } : { message: "network" }) };
  }

  /** Datei austauschen: Upload über den Verwaltungslink (gilt auch bei Formularen mit Passwort). */
  async upload(_versionId: string, file: File, fieldId: string): Promise<FileRef> {
    const body = new FormData();
    body.append("file", file);
    body.append("fieldId", fieldId);
    const res = await fetch(`/api/v1/public/manage/${encodeURIComponent(this.token)}/uploads`, { method: "POST", body });
    if (!res.ok) throw new Error(uiText("Upload fehlgeschlagen (HTTP {0})", res.status));
    return (await res.json()) as FileRef;
  }

  lookup(versionId: string, field: LookupFieldDef, parent: string | null) {
    return publicLookup(versionId, field, parent);
  }
}

