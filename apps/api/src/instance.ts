import { z } from "zod";
import { MediaUrl } from "@fobu/schema";

/** Erscheinungsbild der Instanz: Editor-Kopf, öffentliche Startseite, Fußzeilen-Links. */
export const InstanceSettings = z.object({
  name: z.string().trim().min(1).max(80).default("Fobu"),
  logoUrl: MediaUrl.optional(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#0f766e"),
  welcomeTitle: z.string().max(200).default("Formulare"),
  welcomeText: z.string().max(4000).default(""),
  imprintUrl: z.string().url().max(500).optional(),
  privacyUrl: z.string().url().max(500).optional(),
  /** Startseite zeigt markierte Formulare */
  showListed: z.boolean().default(true),
  /** Passwort-Anmeldung: für alle oder nur Administratoren (wenn ein Identitätsanbieter eingerichtet ist) */
  passwordLogin: z.enum(["all", "admins"]).default("all"),
});
export type InstanceSettings = z.infer<typeof InstanceSettings>;

export const parseInstance = (raw: unknown): InstanceSettings => {
  const r = InstanceSettings.safeParse(raw ?? {});
  return r.success ? r.data : InstanceSettings.parse({});
};

/** Kleine Vorschau-Daten für Karten (aus dem Entwurf, ohne volle Normalisierung). */
export function cardPreview(draft: unknown) {
  const d = (draft ?? {}) as {
    description?: string;
    settings?: { mode?: string };
    theme?: { colors?: Record<string, string>; background?: { kind?: string; url?: string; from?: string; to?: string; angle?: number }; logoUrl?: string; radius?: number };
    pages?: Array<{ blocks?: Array<{ type?: string; label?: string; key?: string }> }>;
  };
  const questions: string[] = [];
  for (const p of d.pages ?? []) for (const b of p.blocks ?? []) if (b.key && b.label && questions.length < 3) questions.push(b.label.slice(0, 80));
  const fieldCount = (d.pages ?? []).reduce((n, p) => n + (p.blocks ?? []).filter((b) => b.key).length, 0);
  return {
    description: (d.description ?? "").slice(0, 200),
    mode: d.settings?.mode ?? "classic",
    colors: d.theme?.colors ?? {},
    background: d.theme?.background ?? { kind: "color" },
    logoUrl: d.theme?.logoUrl ?? null,
    questions,
    fieldCount,
    pageCount: (d.pages ?? []).length,
  };
}
