import { uiText } from "../uiLanguage";
import type { Config } from "../config";
import { HttpError } from "../services";

export interface ToolCall {
  system: string;
  user: string;
  toolName: string;
  description: string;
  /** JSON-Schema der erwarteten Antwort. */
  schema: Record<string, unknown>;
  maxTokens?: number;
}

export interface AiClient {
  readonly enabled: boolean;
  /** Erzwingt eine strukturierte Antwort über ein Werkzeug und liefert dessen Eingabe. */
  tool<T>(call: ToolCall): Promise<T>;
}

export const disabledAi: AiClient = {
  enabled: false,
  async tool() {
    throw new HttpError(503, uiText("KI-Funktionen sind nicht eingerichtet (ANTHROPIC_API_KEY fehlt)."));
  },
};

/**
 * Schlanker Client für die Anthropic Messages API. Der Schlüssel bleibt auf dem Server;
 * der Browser spricht nur mit unserer API.
 */
export function createAiClient(cfg: Config, fetchImpl: typeof fetch = fetch): AiClient {
  if (!cfg.ANTHROPIC_API_KEY) return disabledAi;
  const key = cfg.ANTHROPIC_API_KEY;
  return {
    enabled: true,
    async tool<T>(call: ToolCall): Promise<T> {
      let res: Response;
      try {
        res = await fetchImpl(`${cfg.AI_BASE_URL.replace(/\/$/, "")}/v1/messages`, {
          method: "POST",
          signal: AbortSignal.timeout(120_000),
          headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
          body: JSON.stringify({
            model: cfg.AI_MODEL,
            max_tokens: call.maxTokens ?? 8000,
            system: call.system,
            messages: [{ role: "user", content: call.user }],
            tools: [{ name: call.toolName, description: call.description, input_schema: call.schema }],
            tool_choice: { type: "tool", name: call.toolName },
          }),
        });
      } catch (e) {
        throw new HttpError(502, uiText("KI nicht erreichbar: {0}", e instanceof Error ? e.message : String(e)));
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        // Schlüssel nie ins Log oder an den Browser – nur Status und Fehlertyp.
        const type = /"type"\s*:\s*"([a-z_]+_error)"/.exec(detail)?.[1] ?? "";
        const msg = res.status === 401 ? uiText("KI-Schlüssel ungültig") : res.status === 429 ? uiText("KI gerade ausgelastet – bitte gleich noch einmal versuchen") : uiText("KI-Fehler (HTTP {0}{1})", res.status, type ? `, ${type}` : "");
        throw new HttpError(502, msg);
      }
      const data = (await res.json()) as { content?: Array<{ type: string; name?: string; input?: unknown }>; stop_reason?: string };
      const block = data.content?.find((b) => b.type === "tool_use" && b.name === call.toolName);
      if (!block) throw new HttpError(502, uiText("Die KI hat keine verwertbare Antwort geliefert."));
      if (data.stop_reason === "max_tokens") throw new HttpError(502, uiText("Die KI-Antwort war zu lang und wurde abgeschnitten – bitte die Beschreibung kürzen."));
      return block.input as T;
    },
  };
}
