import { expect, test } from "@playwright/test";
import { login } from "./helpers";

/** Termine immer in der Zukunft (feste Daten liefen sonst irgendwann ab und vergangene Zeitfenster fallen weg). */
const day = (plus: number) => new Date(Date.now() + plus * 86_400_000).toISOString().slice(0, 10);
const [D1, D2, D3] = [day(30), day(31), day(32)];
const ch = (labels: string[]) => labels.map((l, i) => ({ id: `c${i + 1}`, label: l }));
const CASES: Array<{ name: string; field: Record<string, unknown>; mode?: string }> = [
  { name: "01-yes_no", field: { type: "yes_no", label: "Kommst du?" } },
  { name: "02-single", field: { type: "single_choice", label: "Welche Gruppe?", choices: ch(["Rot", "Grün", "Blau"]) } },
  { name: "03-single-cards", field: { type: "single_choice", layout: "cards", label: "Welches Paket?", choices: ch(["Basis", "Plus", "Premium"]) } },
  { name: "04-single-images", field: { type: "single_choice", layout: "images", label: "Welches Motiv?", choices: ch(["Wald", "Meer"]).map((c) => ({ ...c, imageUrl: "https://example.com/a.png" })) } },
  { name: "05-slots", field: { type: "single_choice", layout: "slots", label: "Wann passt es?", choices: [{ id: "s1", label: `${D1} 09:00–09:30`, startsAt: `${D1}T09:00`, endsAt: `${D1}T09:30`, capacity: 2 }, { id: "s2", label: `${D1} 09:30–10:00`, startsAt: `${D1}T09:30`, endsAt: `${D1}T10:00`, capacity: 2 }] } },
  { name: "06-multiple", field: { type: "multiple_choice", label: "Was bringst du mit?", choices: ch(["Salat", "Kuchen", "Getränke"]) } },
  { name: "07-dropdown", field: { type: "dropdown", label: "Klasse?", choices: ch(["5a", "5b", "6a", "6b"]) } },
  { name: "08-rating-star", field: { type: "rating", label: "Wie war es?", max: 5, icon: "star" } },
  { name: "09-rating-heart", field: { type: "rating", label: "Wie gern?", max: 5, icon: "heart" } },
  { name: "10-rating-number", field: { type: "rating", label: "Note?", max: 10, icon: "number" } },
  { name: "11-nps", field: { type: "nps", label: "Weiterempfehlen?" } },
  { name: "12-scale", field: { type: "scale", label: "Tempo?", min: 1, max: 5, minLabel: "Zu langsam", maxLabel: "Zu schnell" } },
  { name: "13-scale-0-10", field: { type: "scale", label: "Wie zufrieden?", min: 0, max: 10 } },
  { name: "14-slider", field: { type: "slider", label: "Wie viele Stunden?", min: 0, max: 10, step: 2, unit: "h" } },
  { name: "15-poll-nomaybe", field: { type: "poll", label: "Wann?", allowMaybe: false, options: [{ id: "o1", date: D2, start: "18:00" }, { id: "o2", date: D3, start: "18:00" }] } },
  { name: "16-matrix", field: { type: "matrix", label: "Wie war …", rows: ch(["Essen", "Musik"]), columns: ch(["gut", "mittel", "schlecht"]) } },
  { name: "17-matrix-multi", field: { type: "matrix", multiple: true, label: "Was passt?", rows: ch(["Mo", "Di"]), columns: ch(["vormittags", "nachmittags"]) } },
  { name: "18-single-conversational", mode: "conversational", field: { type: "single_choice", label: "Welche Gruppe?", choices: ch(["Rot", "Grün"]) } },
];

/** Alle Fragetypen, die in der Einladungsmail anklickbar sind: Mail, Klick mit Bestätigen, „sofort werten“ und erneuter Klick. */
test("Einladungsmail: alle anklickbaren Fragetypen", async ({ page, browserName }) => {
  test.setTimeout(600_000);
  await login(page);
  const api = (path: string, init: { method?: string; data?: unknown } = {}) =>
    page.request.fetch(`/api/v1${path}`, { method: init.method ?? "GET", headers: { "x-fobu-request": "1", "content-type": "application/json" }, ...(init.data !== undefined ? { data: init.data } : {}) });
  const report: Record<string, unknown> = {};
  for (const c of CASES) {
    const r: Record<string, unknown> = {};
    report[c.name] = r;
    const def = { schemaVersion: 1, title: `${c.name} ${browserName}`, settings: { mode: c.mode ?? "classic" }, pages: [{ id: "p1", blocks: [{ id: "f_x", key: "x", ...c.field }] }], endings: [{ id: "e1", title: "Danke!" }] };
    const form = await (await api("/forms", { method: "POST", data: { title: def.title, definition: def } })).json();
    const pub = await api(`/forms/${form.id}/publish`, { method: "POST", data: {} });
    r.publish = pub.status();
    if (pub.status() !== 201) { r.publishErr = await pub.text(); continue; }
    await api(`/forms/${form.id}/automations`, { method: "PUT", data: { invitations: { questionInMail: true, answerOnClick: "direct" } } });
    const pv = await (await api(`/forms/${form.id}/invitees/preview`, { method: "POST", data: {} })).json();
    r.question = pv.question;
    await page.setViewportSize({ width: 400, height: 900 });
    await page.setContent(pv.html);
    const values = [...(pv.html as string).matchAll(/[?&](?:amp;)?x=([^&"]+)&amp;fbm=x(&amp;fbd=1)?/g)].map((m) => ({ v: decodeURIComponent(m[1]!), direct: !!m[2] }));
    r.values = values;
    if (!values.length) continue;
    await api(`/forms/${form.id}/invitees`, { method: "POST", data: { text: `a-${c.name}-${browserName}@example.de\nb-${c.name}-${browserName}@example.de` } });
    const inv = (await (await api(`/forms/${form.id}/invitees`)).json()) as Array<{ email: string; link: string }>;
    const linkA = new URL(inv.find((i) => i.email.startsWith("a-"))!.link);
    const linkB = new URL(inv.find((i) => i.email.startsWith("b-"))!.link);
    const first = values[0]!, last = values.at(-1)!;
    await page.setViewportSize({ width: 800, height: 900 });
    // Bestätigen-Weg
    await page.goto(`${linkA.pathname}${linkA.search}&x=${encodeURIComponent(first.v)}&fbm=x`);
    await expect.soft(page.getByText(/Antwort aus der E-Mail/), c.name).toBeVisible();
    // Sofort-Weg
    await page.goto(`${linkB.pathname}${linkB.search}&x=${encodeURIComponent(first.v)}&fbm=x&fbd=1`);
    await page.getByRole("status").getByText(/Danke/).waitFor({ timeout: 10_000 }).catch(() => {});
    r.directStatus1 = await page.locator("[role=status]").first().textContent().catch(() => null);
    const subs = async () => ((await (await api(`/forms/${form.id}/submissions`)).json()) as { items?: Array<{ answers: Record<string, unknown> }> }).items?.map((s) => s.answers.f_x);
    await expect.poll(async () => (await subs())?.length ?? 0, { timeout: 10_000, message: c.name }).toBe(1);
    r.after1 = await subs();
    await page.goto(`${linkB.pathname}${linkB.search}&x=${encodeURIComponent(last.v)}&fbm=x&fbd=1`);
    await expect.poll(async () => JSON.stringify(await subs()), { timeout: 10_000 }).not.toBe(JSON.stringify(r.after1));
    r.directStatus2 = await page.locator("[role=status]").first().textContent().catch(() => null);
    r.after2 = await subs();
  }
  const merged: Record<string, unknown> = { "06-multiple": ["c1", "c3"], "15-poll-nomaybe": { o1: "yes", o2: "no" }, "16-matrix": { c1: "c1", c2: "c3" }, "17-matrix-multi": { c1: ["c1"], c2: ["c2"] } };
  for (const [name, r] of Object.entries(report) as Array<[string, Record<string, unknown>]>) {
    expect.soft(r.publish, name).toBe(201);
    expect.soft(r.question, name).toMatchObject({ ok: true, direct: "all" });
    expect.soft(r.directStatus1, name).toContain("Danke!");
    expect.soft((r.after1 as unknown[]).length, name).toBe(1);
    expect.soft((r.after2 as unknown[]).length, name).toBe(1);
    if (merged[name]) expect.soft((r.after2 as unknown[])[0], name).toEqual(merged[name]);
    else expect.soft((r.after2 as unknown[])[0], name).not.toEqual((r.after1 as unknown[])[0]);
  }
});
