import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/preact";
import userEvent from "@testing-library/user-event";
import { FormDefinition } from "@fobu/schema";
import axe from "axe-core";
import { renderForm } from "./helpers";

const def = FormDefinition.parse({
  schemaVersion: 1,
  title: "Familienanmeldung",
  pages: [
    {
      id: "p1",
      blocks: [
        {
          id: "f_kinder",
          type: "group",
          key: "kinder",
          label: "Eure Kinder",
          required: true,
          itemLabel: "Kind",
          maxItems: 3,
          fields: [
            { id: "k_name", type: "short_text", key: "name", label: "Vorname", required: true },
            { id: "k_kurs", type: "single_choice", key: "kurs", label: "Kurs", choices: [{ id: "robo", label: "Robotik" }, { id: "code", label: "Coding" }] },
          ],
        },
      ],
    },
  ],
  endings: [{ id: "e1", title: "Danke!" }],
});

describe("Wiederholbare Gruppe im Formular", () => {
  it("fügt Einträge hinzu, zeigt Fehler am richtigen Eintrag und schickt eine Liste", async () => {
    const user = userEvent.setup();
    const { client } = renderForm(def);
    const first = screen.getByRole("group", { name: "Kind 1" });
    await user.type(within(first).getByLabelText(/Vorname/), "Mia");
    await user.click(within(first).getByLabelText("Robotik"));

    await user.click(screen.getByRole("button", { name: "+ Kind hinzufügen" }));
    const second = screen.getByRole("group", { name: "Kind 2" });
    // Neuer Eintrag bekommt den Fokus
    await waitFor(() => expect(document.activeElement).toBe(within(second).getByLabelText(/Vorname/)));
    expect(screen.getByText("Kind 2 hinzugefügt.")).toBeTruthy();

    // Leerer zweiter Eintrag: Fehler am Vornamen von Kind 2
    await user.click(screen.getByRole("button", { name: "Absenden" }));
    const err = await within(second).findByText("Dieses Feld ist erforderlich.");
    expect(err).toBeTruthy();
    expect(within(first).queryByText("Dieses Feld ist erforderlich.")).toBeNull();

    await user.type(within(second).getByLabelText(/Vorname/), "Ben");
    await user.click(screen.getByRole("button", { name: "Absenden" }));
    await screen.findByRole("heading", { level: 1, name: "Danke!" });
    expect(client.submissions[0]!.input.answers.f_kinder).toEqual([{ k_name: "Mia", k_kurs: "robo" }, { k_name: "Ben" }]);
  });

  it("entfernt Einträge und begrenzt die Anzahl", async () => {
    const user = userEvent.setup();
    renderForm(def);
    await user.click(screen.getByRole("button", { name: "+ Kind hinzufügen" }));
    await user.click(screen.getByRole("button", { name: "+ Kind hinzufügen" }));
    expect(screen.queryByRole("button", { name: "+ Kind hinzufügen" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Kind 2 entfernen" }));
    expect(screen.getAllByRole("group", { name: /^Kind \d$/ })).toHaveLength(2);
  });

  it("ist ohne axe-Befunde", async () => {
    const user = userEvent.setup();
    const { container } = renderForm(def);
    await user.click(screen.getByRole("button", { name: "+ Kind hinzufügen" }));
    await user.click(screen.getByRole("button", { name: "Absenden" }));
    await screen.findAllByText("Dieses Feld ist erforderlich.");
    const res = await axe.run(container, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
});
