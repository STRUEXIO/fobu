import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen, within } from "@testing-library/preact";
import userEvent from "@testing-library/user-event";
import type { FormDefinitionInput } from "@fobu/schema";
import { renderForm } from "./helpers";
import { saveDraft } from "../src/lib/draft";

const antrag = (settings: Record<string, unknown> = {}): FormDefinitionInput => ({
  schemaVersion: 1,
  title: "Antrag",
  settings: { reviewBeforeSubmit: true, ...settings },
  pages: [
    { id: "p1", title: "Person", blocks: [{ id: "f_name", type: "short_text", key: "name", label: "Name", required: true }, { id: "f_mail", type: "email", key: "mail", label: "E-Mail" }] },
    { id: "p2", title: "Anliegen", blocks: [{ id: "f_text", type: "long_text", key: "text", label: "Worum geht es?" }, { id: "f_dring", type: "yes_no", key: "dring", label: "Dringend?" }] },
    { id: "p3", title: "Abschluss", blocks: [{ id: "f_note", type: "short_text", key: "note", label: "Anmerkung" }, { id: "f_ok", type: "consent", key: "ok", label: "Einverstanden", consentText: "Ja", required: true }] },
  ],
  endings: [{ id: "e1", title: "Danke!" }],
});

afterEach(() => (cleanup(), localStorage.clear()));

describe("Prüfen vor dem Absenden, Abschnitte, Dauer", () => {
  it("zeigt alle Angaben, springt zum Ändern zurück und sendet erst nach Bestätigung", async () => {
    const user = userEvent.setup();
    const { client } = renderForm(antrag());
    expect(screen.getByText("Dauer: ca. 2 Minuten")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Abschnitte" });
    expect(within(nav).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["1. Person", "2. Anliegen", "3. Abschluss"]);

    await user.type(screen.getByLabelText(/Name/), "Ada");
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await screen.findByRole("heading", { level: 2, name: "Anliegen" });
    // Erledigter Abschnitt ist anspringbar.
    expect(within(nav).getByRole("button", { name: /1\. Person/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await screen.findByRole("heading", { level: 2, name: "Abschluss" });
    await user.click(screen.getByLabelText("Ja"));
    // Letzte Seite: „Weiter“ statt „Absenden“ → Prüfansicht
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await screen.findByRole("heading", { level: 2, name: "Bitte prüfe deine Angaben" });
    expect(client.submissions).toHaveLength(0);
    expect(screen.getByText("Ada")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Person ändern" }));
    await screen.findByRole("heading", { level: 2, name: "Person" });
    await user.type(screen.getByLabelText(/Name/), " Lovelace");
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole("button", { name: "Weiter" }));
    await screen.findByText("Ada Lovelace");
    await user.click(screen.getByRole("button", { name: "Absenden" }));
    await screen.findByRole("heading", { name: "Danke!" });
    expect(client.submissions).toHaveLength(1);
  });

  it("Entwurf aus älterer Fassung: Zeitstempel, Hinweis, entfernte Fragen fallen weg", () => {
    saveDraft("antrag", { answers: { f_name: "Grace", f_alt: "weg" }, other: {}, position: null, versionId: "v0" });
    renderForm(antrag({ reviewBeforeSubmit: false }), { draftKey: "antrag" });
    expect(screen.getByRole("status").textContent).toMatch(/gespeichert nur in diesem Browser auf diesem Gerät.*inzwischen geändert/);
    expect((screen.getByLabelText(/Name/) as HTMLInputElement).value).toBe("Grace");
  });
});
