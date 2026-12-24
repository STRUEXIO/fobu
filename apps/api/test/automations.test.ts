import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { processDueJobs } from "../src/jobs";
import { checkTarget, isPrivateAddress, sign } from "../src/webhooks";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

/* Lokaler Empfänger für Webhooks */
let server: Server;
let received: Array<{ headers: Record<string, string | string[] | undefined>; body: string }> = [];
let respondWith = 200;
let hookUrl = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      received.push({ headers: req.headers, body: data });
      res.writeHead(respondWith).end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  hookUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

let t: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  received = [];
  respondWith = 200;
  t = await setup({ PUBLIC_BASE_URL: "https://fobu.example" }, { webhookPolicy: { allowPrivate: true, allowedHosts: [] } });
});
afterEach(() => t.close());

const answers = {
  f_vorname: "Ada",
  f_nachname: "Lovelace",
  f_geburt: "2013-04-02",
  f_email: "eltern@example.de",
  f_telefon: "06271 12345",
  f_termin: "c_sa",
  f_laptop: false,
  f_foto: true,
  f_datenschutz: true,
};

async function workshop() {
  await t.login();
  const forms = (await body(await t.req("/v1/forms"))) as Array<{ id: string; slug: string }>;
  const id = forms.find((f) => f.slug === "workshop")!.id;
  const versionId = (await body(await t.req("/v1/public/forms/workshop"))).versionId as string;
  return { id, versionId };
}

const worker = () => processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });

describe("Automationen", () => {
  it("speichert Automationen, erzeugt Webhook-Schlüssel und liefert sie nie öffentlich aus", async () => {
    const { id } = await workshop();
    const res = await t.req(`/v1/forms/${id}/automations`, {
      method: "PUT",
      json: { notifications: [{ id: "n1", to: ["Team@Example.de"] }], webhooks: [{ id: "w1", url: hookUrl }] },
    });
    expect(res.status).toBe(200);
    const saved = await body(res);
    expect(saved.automations.notifications[0].to).toEqual(["team@example.de"]);
    expect(saved.automations.webhooks[0].secret).toMatch(/^whsec_/);
    // Erneutes Speichern ohne Schlüssel behält ihn
    const again = await body(await t.req(`/v1/forms/${id}/automations`, { method: "PUT", json: { webhooks: [{ id: "w1", url: hookUrl }] } }));
    expect(again.automations.webhooks[0].secret).toBe(saved.automations.webhooks[0].secret);

    const pub = await (await t.req("/v1/public/forms/workshop")).text();
    expect(pub).not.toContain("whsec_");
    expect(pub).not.toContain("team@example.de");
  });

  it("verschickt Team-Mail, Bestätigung und signierten Webhook nach einer Anmeldung", async () => {
    const { id, versionId } = await workshop();
    await t.req(`/v1/forms/${id}/automations`, {
      method: "PUT",
      json: {
        notifications: [{ id: "n1", to: ["team@example.de"], subject: "Neu: {{field:vorname}}", replyToFieldId: "f_email" }],
        confirmation: { enabled: true, emailFieldId: "f_email", subject: "Danke, {{field:vorname}}!", body: "Hallo **{{field:vorname}}**, bis bald." },
        webhooks: [{ id: "w1", url: hookUrl }],
      },
    });
    const secret = (await body(await t.req(`/v1/forms/${id}/automations`))).automations.webhooks[0].secret as string;
    expect((await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers } })).status).toBe(201);
    expect(t.mailer.sent).toHaveLength(0); // erst der Worker verschickt

    expect(await worker()).toBe(3);
    const [team, confirm] = [t.mailer.sent.find((m) => m.to.includes("team@example.de"))!, t.mailer.sent.find((m) => m.to === "eltern@example.de")!];
    expect(team.subject).toBe("Neu: Ada");
    expect(team.replyTo).toBe("eltern@example.de");
    expect(team.text).toContain("Samstag, 14. November");
    expect(team.text).toContain("https://fobu.example/app/forms/");
    expect(confirm.subject).toBe("Danke, Ada!");
    expect(confirm.html).toContain("<strong>Ada</strong>");

    expect(received).toHaveLength(1);
    const hit = received[0]!;
    const [tPart, vPart] = String(hit.headers["x-fobu-signature"]).split(",");
    const ts = tPart!.slice(2);
    expect(vPart!.slice(3)).toBe(createHmac("sha256", secret).update(`${ts}.${hit.body}`).digest("hex"));
    const payload = JSON.parse(hit.body);
    expect(payload.event).toBe("submission.created");
    expect(payload.submission.answers.vorname).toBe("Ada");
    expect(payload.submission.display.termin).toBe("Samstag, 14. November, 10–16 Uhr");
    expect(payload.submission.hidden).toEqual({ quelle: "direkt" });

    const deliveries = await body(await t.req(`/v1/forms/${id}/webhooks/deliveries`));
    expect(deliveries[0]).toMatchObject({ ok: 1, statusCode: 200, event: "submission.created" });
    expect(await worker()).toBe(0);
  });

  it("berücksichtigt Bedingungen und wiederholt fehlgeschlagene Webhooks später", async () => {
    const { id, versionId } = await workshop();
    await t.req(`/v1/forms/${id}/automations`, {
      method: "PUT",
      json: {
        // Nur bei Leihgerät (kein eigener Laptop)
        notifications: [{ id: "n1", to: ["technik@example.de"], when: { type: "comparison", left: { kind: "field", fieldId: "f_laptop" }, operator: "equals", right: { kind: "value", value: false } } }],
        webhooks: [{ id: "w1", url: hookUrl }],
      },
    });
    respondWith = 500;
    await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { ...answers, f_laptop: true } } });
    await worker();
    expect(t.mailer.sent).toHaveLength(0);
    const [job] = await t.db.select().from(schema.jobs).where(eq(schema.jobs.type, "webhook"));
    expect(job).toMatchObject({ status: "pending", attempts: 1 });
    expect(job!.runAt.getTime()).toBeGreaterThan(Date.now() + 20_000);
    expect(job!.lastError).toContain("HTTP 500");

    // Fällig machen → zweiter Versuch klappt
    respondWith = 200;
    await t.db.update(schema.jobs).set({ runAt: new Date(0) }).where(eq(schema.jobs.id, job!.id));
    await worker();
    expect((await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, job!.id)))[0]!.status).toBe("done");
  });

  it("schickt einen Test-Webhook und zeigt Sperren für private Ziele", async () => {
    const { id } = await workshop();
    await t.req(`/v1/forms/${id}/automations`, { method: "PUT", json: { webhooks: [{ id: "w1", url: hookUrl }] } });
    const res = await body(await t.req(`/v1/forms/${id}/webhooks/w1/test`, { method: "POST", json: {} }));
    expect(res).toMatchObject({ ok: true, statusCode: 200 });
    expect(JSON.parse(received[0]!.body).event).toBe("test");
  });
});

describe("SSRF-Schutz", () => {
  const strict = { allowPrivate: false, allowedHosts: ["n8n.lan", ".intern.example"], resolve: async (h: string) => (h === "evil.example" ? ["10.0.0.5"] : ["93.184.216.34"]) };
  it("erkennt private Adressen", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["93.184.216.34", "2a00:1450:4001::1"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it("sperrt private Ziele, erlaubt freigegebene Hosts", async () => {
    expect(await checkTarget("http://127.0.0.1:5678/webhook", strict)).toMatch(/privaten Netz/);
    expect(await checkTarget("https://evil.example/x", strict)).toMatch(/privaten Netz/);
    expect(await checkTarget("https://user:pw@hooks.example/x", strict)).toMatch(/Zugangsdaten/);
    expect(await checkTarget("ftp://x.example", strict)).toMatch(/http/);
    expect(await checkTarget("http://n8n.lan:5678/webhook/abc", strict)).toBeNull();
    expect(await checkTarget("https://flows.intern.example/h", strict)).toBeNull();
    expect(await checkTarget("https://hooks.example/x", strict)).toBeNull();
  });
  it("signiert reproduzierbar", () => {
    expect(sign("geheim", "{}", 1700000000)).toBe(`t=1700000000,v1=${createHmac("sha256", "geheim").update("1700000000.{}").digest("hex")}`);
  });
});
