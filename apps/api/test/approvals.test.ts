import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { schema } from "../src/db/client";
import { processDueJobs } from "../src/jobs";
import { scheduleApprovalReminders } from "../src/approvals";
import { hashPassword } from "../src/auth";
import { setup } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const body = async (r: Response): Promise<any> => r.json();

let t: Awaited<ReturnType<typeof setup>>;
afterEach(() => t?.close());
const worker = () => processDueJobs({ db: t.db, mailer: t.mailer, config: t.config, policy: t.webhookPolicy });

async function formWithApproval() {
  t = await setup();
  await t.login();
  const me = await body(await t.req("/v1/me"));
  const created = await body(await t.req("/v1/forms", { method: "POST", json: { title: "Beschaffungsantrag" } }));
  const detail = await body(await t.req(`/v1/forms/${created.id}`));
  const [nameId, emailId] = detail.draft.pages[0].blocks.map((b: { id: string }) => b.id);
  const { versionId } = await body(await t.req(`/v1/forms/${created.id}/publish`, { method: "POST", json: {} }));
  const submit = async (name: string) => (await body(await t.req(`/v1/public/versions/${versionId}/submissions`, { method: "POST", json: { answers: { [nameId]: name, [emailId]: `${name.toLowerCase()}@example.org` } } }))).submissionId as string;
  return { id: created.id as string, me, emailId: emailId as string, submit };
}

describe("Freigabeprozess", () => {
  it("Antrag mit Rückfrage, zwei Schritten und Protokoll", async () => {
    const f = await formWithApproval();
    // Freigebende müssen die Antworten sehen dürfen.
    const [ws] = await t.db.select().from(schema.workspaces);
    await t.db.insert(schema.users).values({ id: "u_lea", email: "lea@test.de", name: "Lea", passwordHash: await hashPassword("geheim12345") });
    await t.db.insert(schema.memberships).values({ workspaceId: ws!.id, userId: "u_lea", role: "member" });
    const denied = await t.req(`/v1/forms/${f.id}/approval`, { method: "PUT", json: { enabled: true, steps: [{ name: "Leitung", approverIds: ["u_lea"] }] } });
    expect(denied.status).toBe(400);
    expect((await body(denied)).message).toContain("Lea darf die Antworten");

    const cfg = await body(
      await t.req(`/v1/forms/${f.id}/approval`, {
        method: "PUT",
        json: { enabled: true, applicantEmailFieldId: f.emailId, steps: [{ name: "Teamleitung", approverIds: [f.me.id], deadlineDays: 2 }, { name: "Einkauf", approverIds: [f.me.id] }] },
      }),
    );
    expect(cfg).toMatchObject({ enabled: true, notifyApplicant: true, steps: [{ name: "Teamleitung", deadlineDays: 2 }, { name: "Einkauf", deadlineDays: null }] });

    const sid = await f.submit("Anna");
    await worker();
    expect(t.mailer.sent.at(-1)).toMatchObject({ to: ["admin@test.de"], subject: "Freigabe erbeten: Beschaffungsantrag" });
    expect(t.mailer.sent.at(-1)!.text).toContain(`/antworten?open=${sid}`);

    const mine = await body(await t.req("/v1/approvals/mine"));
    expect(mine).toMatchObject([{ submissionId: sid, stepName: "Teamleitung", status: "pending", overdue: false }]);

    // Rückfrage → Mail mit Antwortlink an die antwortende Person.
    expect((await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`, { method: "POST", json: { action: "query" } })).status).toBe(400);
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`, { method: "POST", json: { action: "query", comment: "Welche Kostenstelle?" } }))).status).toBe("query");
    await worker();
    const q = t.mailer.sent.at(-1)!;
    expect(q).toMatchObject({ to: "anna@example.org", subject: "Rückfrage zu deiner Antwort: Beschaffungsantrag" });
    const token = /rueckfrage#([A-Za-z0-9_-]+)/.exec(q.text)![1]!;
    expect(await body(await t.req(`/v1/public/approval-query/${token}`))).toMatchObject({ title: "Beschaffungsantrag", question: "Welche Kostenstelle?" });
    expect((await t.req(`/v1/public/approval-query/${token}`, { method: "POST", json: { reply: "" } })).status).toBe(400);
    expect((await t.req(`/v1/public/approval-query/${token}`, { method: "POST", json: { reply: "KST 4711" } })).status).toBe(200);
    // Link ist danach verbraucht.
    expect((await t.req(`/v1/public/approval-query/${token}`)).status).toBe(404);
    await worker();
    expect(t.mailer.sent.at(-1)!.subject).toBe("Freigabe erbeten: Beschaffungsantrag");

    // Zwei Schritte freigeben → Entscheidung per Mail.
    expect(await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`, { method: "POST", json: { action: "approve" } }))).toMatchObject({ status: "pending", step: 1 });
    expect(await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`, { method: "POST", json: { action: "approve", comment: "Passt." } }))).toMatchObject({ status: "approved" });
    await worker();
    expect(t.mailer.sent.some((m) => m.subject === "Freigegeben: Beschaffungsantrag" && m.to === "anna@example.org" && m.text.includes("Passt."))).toBe(true);
    expect((await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`, { method: "POST", json: { action: "reject" } })).status).toBe(409);

    const detail = await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`));
    expect(detail.approval.status).toBe("approved");
    expect(detail.canDecide).toBe(false);
    expect(detail.events.map((e: { action: string }) => e.action)).toEqual(["started", "query", "answered", "approved", "approved"]);
    expect(detail.events[2].comment).toBe("KST 4711");

    // Liste: Freigabestatus je Antwort, Filter; Antwortstatus bleibt unberührt.
    const list = await body(await t.req(`/v1/forms/${f.id}/submissions?approval=approved`));
    expect(list.total).toBe(1);
    expect(list.items[0]).toMatchObject({ status: "confirmed", approval: { status: "approved", step: 1 } });
    expect(await body(await t.req("/v1/approvals/mine"))).toEqual([]);
  });

  it("erinnert einmal bei überschrittener Frist, Ablehnung geht an die antwortende Person", async () => {
    const f = await formWithApproval();
    await t.req(`/v1/forms/${f.id}/approval`, { method: "PUT", json: { enabled: true, steps: [{ name: "Leitung", approverIds: [f.me.id], deadlineDays: 1 }] } });
    const sid = await f.submit("Ben");
    await worker();
    await t.db.update(schema.approvals).set({ dueAt: new Date(Date.now() - 1000) }).where(eq(schema.approvals.submissionId, sid));
    expect(await scheduleApprovalReminders(t.db)).toBe(1);
    expect(await scheduleApprovalReminders(t.db)).toBe(0);
    await worker();
    expect(t.mailer.sent.at(-1)!.subject).toBe("Erinnerung – Freigabe überfällig: Beschaffungsantrag");
    expect((await body(await t.req("/v1/approvals/mine")))[0].overdue).toBe(true);

    await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`, { method: "POST", json: { action: "reject", comment: "Budget erschöpft" } });
    await worker();
    // Ohne eigenes Feld: erstes E-Mail-Feld des Formulars.
    expect(t.mailer.sent.at(-1)).toMatchObject({ to: "ben@example.org", subject: "Abgelehnt: Beschaffungsantrag" });
    const ev = (await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`))).events.map((e: { action: string }) => e.action);
    expect(ev).toEqual(["started", "overdue", "rejected"]);
  });

  it("ohne Prozess: keine Freigabe, Testantworten starten keine", async () => {
    const f = await formWithApproval();
    const sid = await f.submit("Cem");
    expect((await body(await t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`))).approval).toBeNull();
    expect((await t.req(`/v1/forms/${f.id}/approval`, { method: "PUT", json: { enabled: true, steps: [] } })).status).toBe(400);
  });

  it("laufende Vorgänge behalten ihren Ablauf; Umstellen nur ausdrücklich mit Protokoll (N11)", async () => {
    const f = await formWithApproval();
    const put = (json: unknown) => t.req(`/v1/forms/${f.id}/approval`, { method: "PUT", json });
    const two = await body(await put({ enabled: true, steps: [{ id: "s_team", name: "Teamleitung", approverIds: [f.me.id] }, { id: "s_buy", name: "Einkauf", approverIds: [f.me.id] }] }));
    expect(two.openOutdated).toBe(0);
    const anna = await f.submit("Anna");
    const ben = await f.submit("Ben");
    const decide = (sid: string) => t.req(`/v1/forms/${f.id}/submissions/${sid}/approval`, { method: "POST", json: { action: "approve" } });

    // Auf einen Schritt reduziert: laufende Vorgänge bleiben bei zwei Schritten
    const one = await body(await put({ enabled: true, steps: [{ id: "s_buy", name: "Einkauf", approverIds: [f.me.id] }] }));
    expect(one.openOutdated).toBe(2);
    expect((await body(await decide(anna))).status).toBe("pending"); // noch Schritt 2 „Einkauf“
    const detail = await body(await t.req(`/v1/forms/${f.id}/submissions/${anna}/approval`));
    expect(detail).toMatchObject({ outdated: true, approval: { step: 1 }, steps: [{ name: "Teamleitung" }, { name: "Einkauf" }] });

    // Vorschau und ausdrückliche Umstellung: Ben steht noch bei „Teamleitung“ (gibt es nicht mehr → erster Schritt),
    // Anna bei „Einkauf“ (gleiche ID → bleibt „Einkauf“)
    const preview = await body(await t.req(`/v1/forms/${f.id}/approval/open`));
    expect(preview.count).toBe(2);
    expect(preview.moves).toEqual(expect.arrayContaining([{ from: "Teamleitung", to: "Einkauf", count: 1 }, { from: "Einkauf", to: "Einkauf", count: 1 }]));
    const migrated = await body(await put({ enabled: true, steps: [{ id: "s_buy", name: "Einkauf", approverIds: [f.me.id] }], applyToOpen: true }));
    expect(migrated).toMatchObject({ migrated: 2, openOutdated: 0 });
    const benDetail = await body(await t.req(`/v1/forms/${f.id}/submissions/${ben}/approval`));
    expect(benDetail.events.map((e: { action: string }) => e.action)).toEqual(["started", "migrated"]);
    expect(benDetail.events[1].comment).toContain("„Teamleitung“ → „Einkauf“");
    expect((await body(await decide(ben))).status).toBe("approved");

    // Neue Antworten laufen gleich mit dem neuen Ablauf
    const cleo = await f.submit("Cleo");
    expect((await body(await decide(cleo))).status).toBe("approved");
  });
});

