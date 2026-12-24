import { describe, expect, it } from "vitest";
import axe from "axe-core";
import { screen } from "@testing-library/preact";
import userEvent from "@testing-library/user-event";
import { EXAMPLES } from "@fobu/examples";
import { renderForm } from "./helpers";

async function violations(container: Element) {
  const res = await axe.run(container, {
    // Farbkontraste kann jsdom nicht berechnen – die prüft themeContrastWarnings.
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  return res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

describe("Barrierefreiheit (axe-core, WCAG 2.2 A/AA)", () => {
  for (const ex of EXAMPLES) {
    it(`${ex.slug}: erste Seite ohne Verstöße`, async () => {
      const { container } = renderForm(ex.input);
      expect(await violations(container)).toEqual([]);
    });
  }

  it("Fehlerzustand ohne Verstöße", async () => {
    const { container } = renderForm(EXAMPLES[0]!.input);
    await userEvent.setup().click(screen.getByRole("button", { name: "Weiter" }));
    await screen.findByRole("alert");
    expect(await violations(container)).toEqual([]);
  });
});
