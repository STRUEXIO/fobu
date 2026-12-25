import { expect, test, type Page } from "@playwright/test";
import { login } from "./helpers";

const capture = async (page: Page, name: string) => {
  const dir = process.env.FOBU_LANGUAGE_SHOTS;
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await page.screenshot({ path: dir + "/" + name + ".png", animations: "disabled" });

};

test("a bilingual form keeps its answers when switching languages", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await login(page);
  await page.getByLabel("Editorsprache", { exact: true }).selectOption("en");
  await page.getByRole("button", { name: "New form", exact: true }).click();
  await expect(page.getByText("Workshop registration", { exact: true }).first()).toBeVisible();
  await capture(page, "templates");
  await page.keyboard.press("Escape");
  const headers = { "x-fobu-request": "1", "accept-language": "en-GB" };
  const path = "/api/v1/forms";
  const { id, slug } = await (await page.request.post(path, { headers, data: { title: "Design workshop feedback" } })).json();
  const url = path + "/" + id;
  const { draft } = await (await page.request.get(url)).json();
  draft.settings.language = "en";
  draft.settings.languages = ["de"];
  draft.pages = [{ id: "p1", title: "Your experience", blocks: [
    { type: "rating", key: "rating", id: "score", label: "How would you rate the workshop?", max: 5 },
    { type: "short_text", key: "highlight", id: "topic", label: "What did you enjoy most?", required: true },
    { type: "yes_no", key: "returning", id: "again", label: "Would you attend again?" },
  ] }];
  draft.endings[0].title = "Thank you for your feedback";
  draft.endings[0].body = "Your answers help us plan the next workshop.";
  draft.translations = { de: {
    title: "Workshop-Feedback", "page.p1.title": "Deine Erfahrung",
    "block.score.label": "Wie bewertest du den Workshop?",
    "block.topic.label": "Was hat dir am besten gefallen?",
    "block.again.label": "Würdest du wieder teilnehmen?",
  } };
  const saved = await page.request.put(url, { headers, data: { draft } });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const pub = await page.request.post(url + "/publish", { headers, data: {} });
  expect(pub.ok(), await pub.text()).toBeTruthy();
  await page.goto("/app/forms/" + id);
  await expect(page.getByRole("navigation", { name: "Editor sections" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Question", exact: true }).nth(1)).toBeVisible();
  await capture(page, "editor");
  await page.getByRole("textbox", { name: "Question", exact: true }).nth(1).click();
  await capture(page, "field");
  await page.goto("/f/" + slug + "?lang=en");
  const answer = page.getByLabel(/What did you enjoy most/);
  await expect(answer).toBeVisible();
  await capture(page, "form");
  await page.setViewportSize({ width: 390, height: 844 });
  const picker = await page.locator("#fb-lang-select").boundingBox();
  const heading = await page.getByText("Design workshop feedback", { exact: true }).first().boundingBox();
  expect(picker!.y + picker!.height).toBeLessThanOrEqual(heading!.y);
  await capture(page, "mobile");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  // The production spam filter discards submissions completed in under 2.5 seconds.
  await page.waitForTimeout(2600);
  await page.getByRole("radio").nth(4).check({ force: true });
  await answer.fill("Prototyping with the team");
  await page.locator("#fb-lang-select").selectOption("de");
  await expect(page.getByLabel(/Was hat dir/)).toHaveValue("Prototyping with the team");
  await page.locator("#fb-lang-select").selectOption("en");
  await expect(answer).toHaveValue("Prototyping with the team");
  await page.getByRole("radio", { name: "Yes", exact: true }).check({ force: true });
  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByText("Thank you for your feedback")).toBeVisible();
  const csv = await (await page.request.get(url + "/export.csv?lang=en")).text();
  expect(csv).toContain("Submitted on");
  expect(csv).toContain("Prototyping with the team");
  expect(csv).toContain("Yes");
  const german = await (await page.request.get(url + "/export.csv?lang=de")).text();
  expect(german).toContain("Eingereicht am");
  expect(german).toContain("Prototyping with the team");
  await page.goto("/app/forms/" + id + "/antworten");
  await expect(page.getByText("Design workshop feedback").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "How would you rate the workshop?" })).toBeVisible();
  await capture(page, "responses");
  await page.goto("/app/admin/anmeldung");
  await expect(page.getByRole("navigation", { name: "Administration" })).toBeVisible();
  await capture(page, "admin");
});
