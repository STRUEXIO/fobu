import { expect, test as base, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { login } from "./helpers";

const H = { "x-fobu-request": "1" };
const SHOT = process.env.LIVE_SHOTS;
const shot = async (p: Page, n: string) => {
  if (SHOT) await p.screenshot({ path: `${SHOT}/${n}.png` });
};

// Each audience member needs a separate identity. Release every context even on failure.
const test = base.extend<{ phone: (browser: Browser) => Promise<Page> }>({
  phone: async ({}, use) => {
    const contexts: BrowserContext[] = [];
    try {
      await use(async (browser) => {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, locale: "de-DE" });
        contexts.push(ctx);
        return ctx.newPage();
      });
    } finally {
      await Promise.all(contexts.map((ctx) => ctx.close()));
    }
  },
});

async function createLive(page: Page, quiz: boolean) {
  const created = await (await page.request.post("/api/v1/forms", { data: { title: quiz ? "MINT-Quiz live" : "Workshop-Feedback live" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  draft.endings[0].title = "Danke!";
  draft.pages[0].blocks = quiz
    ? [
        { id: "q1", key: "q1", type: "single_choice", label: "Welcher Planet ist der Sonne am nächsten?", required: false, choices: [{ id: "a", label: "Merkur", points: 1 }, { id: "b", label: "Venus" }, { id: "c", label: "Mars" }, { id: "d", label: "Erde" }] },
        { id: "q2", key: "q2", type: "single_choice", label: "Woraus besteht Wasser?", required: false, choices: [{ id: "a", label: "H₂O", points: 1 }, { id: "b", label: "CO₂" }] },
      ]
    : [
        { id: "q1", key: "beste", type: "single_choice", label: "Was fandet ihr am besten?", required: false, choices: [{ id: "a", label: "Roboter bauen" }, { id: "b", label: "Löten" }, { id: "c", label: "3D-Druck" }, { id: "d", label: "Programmieren" }] },
        { id: "q2", key: "wort", type: "short_text", label: "Beschreibt den Tag in einem Wort", required: false },
        { id: "q3", key: "note", type: "nps", label: "Wie wahrscheinlich empfehlt ihr den Workshop weiter?", required: false },
        { id: "q4", key: "wunsch", type: "long_text", label: "Was wünscht ihr euch fürs nächste Mal?", required: false },
      ];
  draft.settings.live = { enabled: true, pacing: "presenter", timeLimit: 20, leaderboard: true, textDisplay: { q4: "moderated" } };
  if (quiz) draft.scoring = { enabled: true, variable: "score" };
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H });
  return created as { id: string; slug: string };
}

test("Live-Umfrage: Lobby, Antworten am Handy, Beamer zeigt Balken und Wortwolke, Pinnwand mit Freigabe", async ({ page, browser, phone }) => {
  await login(page);
  const f = await createLive(page, false);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/app/forms/${f.id}/live`);
  await page.getByRole("button", { name: "Live-Abstimmung starten" }).click();
  await expect(page.getByText("Mitmachen", { exact: true })).toBeVisible();

  const phones = await Promise.all([phone(browser), phone(browser), phone(browser)]);
  for (const p of phones) await p.goto(`/f/${f.slug}`);
  await expect(phones[0]!.getByText("Du bist dabei!")).toBeVisible();
  await expect(page.locator(".lv-lobby-count b")).toHaveText("3");
  await shot(page, "beamer-lobby");
  await shot(phones[0]!, "phone-lobby");

  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("heading", { name: "Was fandet ihr am besten?" })).toBeVisible();
  await phones[0]!.getByRole("button", { name: "Roboter bauen" }).click();
  await phones[1]!.getByRole("button", { name: "Roboter bauen" }).click();
  await phones[2]!.getByRole("button", { name: "Löten" }).click();
  await expect(phones[0]!.getByText("Antwort gesendet")).toBeVisible();
  await expect(page.locator(".lv-answered b")).toHaveText("3");
  await expect(page.locator(".lv-bar-n").first()).toContainText("2");
  await shot(page, "beamer-bars");
  await shot(phones[2]!, "phone-sent");

  await page.keyboard.press("ArrowRight");
  await expect(phones[0]!.getByRole("heading", { name: "Beschreibt den Tag in einem Wort" })).toBeVisible();
  await shot(phones[0]!, "phone-text");
  for (const [i, w] of ["Spannend", "spannend", "Laut"].entries()) {
    await phones[i]!.getByRole("textbox").fill(w);
    await phones[i]!.getByRole("button", { name: "Senden" }).click();
  }
  await expect(page.locator(".lv-cloud span").first()).toHaveText("Spannend");
  await shot(page, "beamer-cloud");

  await page.keyboard.press("ArrowRight");
  await expect(phones[1]!.getByRole("button", { name: "10" })).toBeVisible();
  await shot(phones[1]!, "phone-nps");
  for (const [i, n] of [10, 9, 6].entries()) await phones[i]!.getByRole("button", { name: String(n), exact: true }).click();
  await expect(page.locator(".lv-bignum b")).toHaveText("+33");
  await shot(page, "beamer-nps");

  await page.keyboard.press("ArrowRight");
  await phones[0]!.getByRole("textbox").fill("Mehr Zeit zum Ausprobieren");
  await phones[0]!.getByRole("button", { name: "Senden" }).click();
  await phones[1]!.getByRole("textbox").fill("Pizza!");
  await phones[1]!.getByRole("button", { name: "Senden" }).click();
  await expect(page.getByText("Noch nichts freigegeben")).toBeVisible();
  // Steuerung in zweitem Fenster
  const remote = await page.context().newPage();
  await remote.setViewportSize({ width: 420, height: 860 });
  await remote.goto(`/app/forms/${f.id}/live?view=steuerung`);
  await remote.locator(".lv-mod li", { hasText: "Mehr Zeit zum Ausprobieren" }).getByRole("button", { name: "Zeigen" }).click();
  await expect(page.locator(".lv-note")).toHaveText(["Mehr Zeit zum Ausprobieren"]);
  await shot(page, "beamer-wall");

  // Ergebnisse verpixeln (Steuerung), ausblenden und wieder freigeben (Beamer)
  await remote.getByRole("radio", { name: "Verpixelt" }).click();
  await expect(page.getByRole("img", { name: /Ergebnis noch verdeckt/ })).toBeVisible();
  await expect(page.locator(".lv-note")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Verpixelt" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("heading", { name: "Wie wahrscheinlich empfehlt ihr den Workshop weiter?" })).toBeVisible();
  await expect(page.locator(".lv-mosaic span")).toHaveCount(3);
  await expect(page.locator(".lv-bignum")).toHaveCount(0);
  if (SHOT) await page.waitForTimeout(800);
  await shot(page, "beamer-blur");
  await shot(remote, "remote");
  await page.keyboard.press("h");
  await expect(page.getByText("Ergebnisse ausgeblendet")).toBeVisible();
  await page.getByRole("radio", { name: "Zeigen" }).click();
  await expect(page.locator(".lv-bignum b")).toHaveText("+33");
  await expect(remote.getByRole("radio", { name: "Zeigen" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("heading", { name: "Was wünscht ihr euch fürs nächste Mal?" })).toBeVisible();

  await page.keyboard.press("ArrowRight");
  await expect(page.getByText("Danke fürs Mitmachen!")).toBeVisible();
  await expect(phones[0]!.getByText("Danke fürs Mitmachen!")).toBeVisible();
});

test("Live-Quiz: Spitzname, Countdown, Auflösung mit Rangliste, Siegertreppchen", async ({ page, browser, phone }) => {
  await login(page);
  const f = await createLive(page, true);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/app/forms/${f.id}/live`);
  await page.getByRole("button", { name: "Live-Abstimmung starten" }).click();
  const names = ["Ada", "Ben", "Cleo"];
  const phones = await Promise.all(names.map(() => phone(browser)));
  for (const [i, p] of phones.entries()) {
    await p.goto(`/f/${f.slug}`);
    await p.getByLabel("Dein Spitzname").fill(names[i]!);
    await p.getByRole("button", { name: "Mitspielen" }).click();
    await expect(p.getByText("Du bist dabei!")).toBeVisible();
  }
  await page.keyboard.press("ArrowRight");
  await expect(phones[0]!.getByRole("timer")).toBeVisible();
  await shot(phones[0]!, "phone-quiz");
  await shot(page, "beamer-quiz");
  await phones[0]!.getByRole("button", { name: "Merkur" }).click();
  await expect(phones[0]!.getByText("Antwort gesendet")).toBeVisible();
  await phones[1]!.getByRole("button", { name: "Venus" }).click();
  await phones[2]!.getByRole("button", { name: "Merkur" }).click();
  await page.keyboard.press("r");
  await expect(page.getByRole("list", { name: "Rangliste" })).toBeVisible();
  await expect(phones[0]!.getByText("Richtig!")).toBeVisible();
  await expect(phones[1]!.getByText("Leider falsch")).toBeVisible();
  await shot(page, "beamer-reveal");
  await shot(phones[0]!, "phone-right");
  await page.keyboard.press("ArrowRight");
  // Ada beantwortet beide Fragen richtig und liegt damit sicher vorn (Punkte hängen sonst vom Antworttempo ab).
  await phones[0]!.getByRole("button", { name: "H₂O" }).click();
  await phones[1]!.getByRole("button", { name: "H₂O" }).click();
  await page.keyboard.press("r");
  await expect(page.getByRole("list", { name: "Rangliste" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("heading", { name: "Siegertreppchen" })).toBeVisible();
  await page.waitForTimeout(900);
  await shot(page, "beamer-podium");
  await expect(phones[0]!.getByText(/Platz 1/)).toBeVisible();
  await shot(phones[0]!, "phone-end");
});

test("Live-Umfrage mit vielen Themen: Zeitlimit, automatisch aufdecken, Siegertreppchen und Top 5", async ({ page, browser, phone }) => {
  test.setTimeout(120_000);
  await login(page);
  const themen = ["Robotik", "Künstliche Intelligenz", "Klimaforschung", "Raumfahrt", "3D-Druck", "Programmieren", "Chemie im Alltag", "Elektronik & Löten", "Mathe-Rätsel", "Bionik", "Astronomie", "Energie der Zukunft", "Medizintechnik", "Upcycling", "Game Design"];
  const created = await (await page.request.post("/api/v1/forms", { data: { title: "Themenwahl" }, headers: H })).json();
  const { draft } = await (await page.request.get(`/api/v1/forms/${created.id}`)).json();
  draft.endings[0].title = "Danke!";
  draft.pages[0].blocks = [{ id: "q1", key: "thema", type: "single_choice", label: "Welches Thema ist dein Favorit?", required: false, choices: themen.map((label, i) => ({ id: `t${i}`, label })) }];
  draft.settings.live = { enabled: true, pacing: "presenter", textDisplay: {}, resultsView: "blur", pollTimer: 20, topCount: 5, podium: true };
  await page.request.put(`/api/v1/forms/${created.id}`, { data: { draft }, headers: H });
  await page.request.post(`/api/v1/forms/${created.id}/publish`, { data: {}, headers: H });

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`/app/forms/${created.id}/live`);
  await page.getByRole("button", { name: "Live-Abstimmung starten" }).click();
  const phones: Page[] = [];
  for (let i = 0; i < 6; i++) {
    const participant = await phone(browser);
    await participant.goto(`/f/${created.slug}`);
    phones.push(participant);
  }
  await expect(page.locator(".lv-lobby-count b")).toHaveText("6");

  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("timer")).toBeVisible();
  await expect(phones[0]!.getByRole("timer")).toBeVisible();
  // Stimmen: Raumfahrt 2, Robotik 2 (gleichauf), Bionik 1 – das sechste Handy stimmt nicht ab.
  for (const [i, t] of ["Raumfahrt", "Robotik", "Raumfahrt", "Robotik", "Bionik"].entries()) await phones[i]!.getByRole("button", { name: t, exact: true }).click();
  await expect(page.locator(".lv-answered b")).toHaveText("5");
  await expect(page.locator(".lv-mosaic")).toBeVisible();
  await shot(page, "beamer-poll-timer");

  // Nach Ablauf deckt der Beamer von selbst auf: Siegertreppchen.
  const podium = page.getByRole("list", { name: "Siegertreppchen" });
  await expect(podium).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Abstimmung beendet", { exact: false })).toBeVisible();
  await expect(podium.locator(".lv-step-1")).toContainText("Robotik");
  await expect(podium.locator(".lv-step-1")).toContainText("Raumfahrt");
  await expect(podium.locator(".lv-step-2")).toContainText("Bionik");
  await expect(podium.locator(".lv-step-3")).toHaveCount(0);
  await expect(phones[5]!.getByText("Abstimmung beendet")).toBeVisible();
  await page.waitForTimeout(4200);
  await shot(page, "beamer-poll-podium");

  // A: alle Ergebnisse – höchstens 5, sortiert
  await page.keyboard.press("a");
  await expect(page.locator(".lv-bars li:not(.lv-more)")).toHaveCount(5);
  await expect(page.locator(".lv-bar-label").first()).toHaveText("Robotik");
  await expect(page.locator(".lv-more")).toHaveText("+ 10 weitere Optionen");
  await shot(page, "beamer-poll-top5");

  // Wieder öffnen: ohne Zeitlimit, Stimme nachreichen
  await page.getByRole("button", { name: "Wieder öffnen" }).click();
  await expect(phones[5]!.getByRole("button", { name: "Bionik", exact: true })).toBeVisible();
  await expect(phones[5]!.getByRole("timer")).toHaveCount(0);
  await phones[5]!.getByRole("button", { name: "Bionik", exact: true }).click();
  await page.keyboard.press("r");
  await expect(podium.locator(".lv-step-1")).toHaveCount(1);
  await expect(page.locator(".lv-step-1 .lv-winner span")).toHaveCount(3);
});
