import type { Config } from "../config";

export type IntegrationType = "google_sheets" | "excel" | "hubspot" | "brevo";

/** Eine Zeile Feldzuordnung: Quelle (Feld-Key oder Metadatum) → Ziel (Spalte bzw. Eigenschaft). */
export interface MappingRow {
  /** `field:<key>`, `meta:submittedAt|id|status|version`, `hidden:<name>`, `var:<name>` */
  source: string;
  target: string;
}

export interface IntegrationConfig {
  mapping: MappingRow[];
  /* Google Sheets */
  spreadsheetId?: string;
  sheet?: string;
  /* Excel 365 */
  driveId?: string;
  itemId?: string;
  table?: string;
  /* Brevo */
  listIds?: number[];
}

export interface DeliveryOutcome {
  ok: boolean;
  statusCode: number | null;
  error: string | null;
  note?: string | null;
  /** Wo die Antwort im Ziel steht (z. B. „Leads!A7“), nur zur Anzeige. */
  targetRef?: string | null;
}

/** Schlüssel einer Antwort im Ziel: Spalte mit der Antwort-ID und der Wert. */
export interface RowKey {
  column: string;
  id: string;
}

export interface AdapterContext {
  config: IntegrationConfig;
  /** Entschlüsselter API-Schlüssel (HubSpot, Brevo). */
  secret: string | null;
  env: Config;
  fetch: typeof fetch;
  /** Zugangsdaten zurückschreiben (z. B. erneuertes Microsoft-Refresh-Token). */
  saveSecret?: (secret: string) => Promise<void>;
}

export interface Adapter {
  type: IntegrationType;
  label: string;
  /** Verfügbar? (z. B. Dienstkonto beim Betreiber hinterlegt) – mit Hinweis für die Oberfläche. */
  available(env: Config): { ok: boolean; hint?: string };
  /** Braucht die Verbindung einen eigenen API-Schlüssel? */
  needsSecret: boolean;
  /** Tabellenziel: Zeilen werden über die Antwort-ID wiedergefunden und aktualisiert (statt erneut angehängt). */
  table?: boolean;
  /**
   * Eine Antwort übertragen. `row` ist nach Zielnamen geordnet (lesbare Werte).
   * Tabellen: mit `key` zuerst die vorhandene Zeile suchen und aktualisieren, sonst anhängen –
   * so ist eine Wiederholung nach unklarem Ausgang (Zeitüberschreitung, Abbruch) unschädlich.
   */
  deliver(ctx: AdapterContext, row: Record<string, string>, key?: RowKey): Promise<DeliveryOutcome>;
  /** Verbindung prüfen, ohne Daten zu schreiben. */
  check(ctx: AdapterContext): Promise<DeliveryOutcome>;
}

export class AdapterError extends Error {
  constructor(
    message: string,
    readonly statusCode: number | null = null,
  ) {
    super(message);
  }
}

/** JSON-Antwort lesen und verständliche Fehler liefern. */
export async function readJson(res: Response, what: string): Promise<unknown> {
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* kein JSON */
  }
  if (!res.ok) {
    const msg =
      (body as { error?: { message?: string } } | null)?.error?.message ??
      (body as { message?: string } | null)?.message ??
      (body as { error_description?: string } | null)?.error_description ??
      text.slice(0, 200);
    throw new AdapterError(`${what}: HTTP ${res.status}${msg ? ` – ${msg}` : ""}`, res.status);
  }
  return body;
}
