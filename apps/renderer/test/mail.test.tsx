import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/preact";
import userEvent from "@testing-library/user-event";
import type { FormDefinitionInput } from "@fobu/schema";
import { renderForm } from "./helpers";

const zusage = { id: "f_da", type: "single_choice" as const, key: "dabei", label: "Bist du dabei?", required: true, choices: [{ id: "c_ja", label: "Ja, ich komme" }, { id: "c_nein", label: "Leider nein" }] };
const base = (mode: "classic" | "conversational", pages: FormDefinitionInput["pages"]): FormDefinitionInput => ({ schemaVersion: 1, title: "Kommst du?", settings: { mode }, pages, endings: [{ id: "e1", title: "Danke!" }] });

describe("Antwort aus der Einladungsmail", () => {
  it("Formular mit einer Frage: Antwort ist markiert, gespeichert wird erst beim Absenden", async () => {
    const user = userEvent.setup();
    const { client } = renderForm(base("classic", [{ id: "p1", blocks: [zusage] }]), { initialAnswers: { f_da: "c_ja" }, fromMail: "f_da" });
    expect(screen.getByText(/Antwort aus der E-Mail ist schon markiert/)).toBeTruthy();
    expect((screen.getByLabelText("Ja, ich komme") as HTMLInputElement).checked).toBe(true);
    expect(client.submissions).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Absenden" }));
    await screen.findByText("Danke!");
    expect(client.submissions[0]!.input.answers).toMatchObject({ f_da: "c_ja" });
  });

  it("mehrere Seiten: beginnt bei der ersten offenen Seite, „Zurück“ führt zur Antwort", async () => {
    const user = userEvent.setup();
    renderForm(base("classic", [{ id: "p1", blocks: [zusage] }, { id: "p2", title: "Noch was", blocks: [{ id: "f_t", type: "long_text", key: "t", label: "Möchtest du uns etwas mitteilen?" }] }]), {
      initialAnswers: { f_da: "c_ja" },
      fromMail: "f_da",
    });
    expect(screen.getByLabelText("Möchtest du uns etwas mitteilen?")).toBeTruthy();
    expect(screen.getByText(/Mit „Zurück“ kannst du sie ändern/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Zurück" }));
    expect((screen.getByLabelText("Ja, ich komme") as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText(/Antwort aus der E-Mail/)).toBeNull();
  });

  it("Gesprächsmodus: springt zur ersten offenen Frage", async () => {
    renderForm(base("conversational", [{ id: "p1", blocks: [zusage, { id: "f_t", type: "short_text", key: "t", label: "Was bringst du mit?" }] }]), { initialAnswers: { f_da: "c_ja" }, fromMail: "f_da" });
    expect(await screen.findByLabelText(/Was bringst du mit\?/)).toBeTruthy();
    expect(screen.getByText(/Mit „Zurück“ kannst du sie ändern/)).toBeTruthy();
    expect(screen.queryByText("Bist du dabei?")).toBeNull();
  });
});
