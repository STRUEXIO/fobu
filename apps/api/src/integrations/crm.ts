import { uiText } from "../uiLanguage";
import { type Adapter, AdapterError, readJson } from "./types";

const EMAIL = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)*\.[A-Za-z]{2,}$/;

function emailOf(row: Record<string, string>, key: string) {
  const email = row[key]?.trim().toLowerCase();
  if (!email || !EMAIL.test(email)) throw new AdapterError(uiText("Keine gültige E-Mail-Adresse in „{0}“ – Kontakt wird nicht angelegt.", key));
  return email;
}

/** HubSpot: Kontakt per E-Mail anlegen oder aktualisieren (Private-App-Token mit crm.objects.contacts.write). */
export const hubspot: Adapter = {
  type: "hubspot",
  label: "HubSpot",
  needsSecret: true,
  available: () => ({ ok: true, hint: uiText("Private App in HubSpot anlegen (Bereich crm.objects.contacts.write) und das Token hier eintragen. Ziel „email“ ist Pflicht.") }),
  async check(ctx) {
    if (!ctx.secret) throw new AdapterError(uiText("Token fehlt."));
    const res = await ctx.fetch("https://api.hubapi.com/crm/v3/properties/contacts?archived=false", { headers: { authorization: `Bearer ${ctx.secret}` }, signal: AbortSignal.timeout(15_000) });
    const body = (await readJson(res, "HubSpot")) as { results: Array<{ name: string }> };
    const names = new Set(body.results.map((p) => p.name));
    const missing = ctx.config.mapping.map((m) => m.target).filter((t) => !names.has(t));
    return { ok: true, statusCode: res.status, error: null, note: missing.length ? `Unbekannte Kontakt-Eigenschaften: ${missing.join(", ")}` : "Verbindung in Ordnung" };
  },
  async deliver(ctx, row) {
    if (!ctx.secret) throw new AdapterError(uiText("Token fehlt."));
    const email = emailOf(row, "email");
    const properties = Object.fromEntries(Object.entries(row).filter(([k, v]) => k !== "email" && v !== ""));
    const res = await ctx.fetch("https://api.hubapi.com/crm/v3/objects/contacts/batch/upsert", {
      method: "POST",
      headers: { authorization: `Bearer ${ctx.secret}`, "content-type": "application/json" },
      body: JSON.stringify({ inputs: [{ idProperty: "email", id: email, properties: { ...properties, email } }] }),
      signal: AbortSignal.timeout(15_000),
    });
    await readJson(res, "HubSpot-Kontakt");
    return { ok: true, statusCode: res.status, error: null };
  },
};

/** Brevo: Kontakt anlegen bzw. aktualisieren, optional in Listen aufnehmen (API-Schlüssel v3). */
export const brevo: Adapter = {
  type: "brevo",
  label: "Brevo",
  needsSecret: true,
  available: () => ({ ok: true, hint: uiText("API-Schlüssel aus Brevo › SMTP & API eintragen. Ziel „email“ ist Pflicht; weitere Ziele sind Kontakt-Attribute (z. B. VORNAME).") }),
  async check(ctx) {
    if (!ctx.secret) throw new AdapterError(uiText("API-Schlüssel fehlt."));
    const res = await ctx.fetch("https://api.brevo.com/v3/account", { headers: { "api-key": ctx.secret, accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
    const body = (await readJson(res, "Brevo")) as { companyName?: string; email?: string };
    return { ok: true, statusCode: res.status, error: null, note: uiText("Verbunden mit {0}", body.companyName || body.email || "Brevo-Konto") };
  },
  async deliver(ctx, row) {
    if (!ctx.secret) throw new AdapterError(uiText("API-Schlüssel fehlt."));
    const email = emailOf(row, "email");
    const attributes = Object.fromEntries(Object.entries(row).filter(([k, v]) => k !== "email" && v !== ""));
    const res = await ctx.fetch("https://api.brevo.com/v3/contacts", {
      method: "POST",
      headers: { "api-key": ctx.secret, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ email, attributes, updateEnabled: true, ...(ctx.config.listIds?.length ? { listIds: ctx.config.listIds } : {}) }),
      signal: AbortSignal.timeout(15_000),
    });
    await readJson(res, "Brevo-Kontakt");
    return { ok: true, statusCode: res.status, error: null };
  },
};
