import { describe, expect, it } from "vitest";
import { screen, waitFor, within } from "@testing-library/preact";
import userEvent from "@testing-library/user-event";
import { workshop } from "@fobu/examples";
import { renderForm } from "./helpers";

describe("Klassischer Modus – Workshop-Anmeldung", () => {
  it("führt mit Fehlerübersicht, Bedingungen und Recall bis zur Endseite", async () => {
    const user = userEvent.setup();
    const { client } = renderForm(workshop);

    expect(screen.getByRole("heading", { level: 1, name: "Anmeldung Robotik-Workshop" })).toBeTruthy();

    // Leere Seite absenden → Fehlerübersicht mit allen Pflichtfeldern, Fokus darauf
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    const summary = await screen.findByRole("alert");
    expect(within(summary).getAllByRole("link")).toHaveLength(5);
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(screen.getByLabelText(/Vorname/).getAttribute("aria-invalid")).toBe("true");

    await user.type(screen.getByLabelText(/Vorname/), "Ada");
    // Fehler verschwindet beim Korrigieren
    expect(screen.getByLabelText(/Vorname/).getAttribute("aria-invalid")).toBeNull();
    await user.type(screen.getByLabelText(/Nachname/), "Lovelace");
    await user.type(screen.getByLabelText(/Geburtsdatum/), "2013-04-02");
    await user.type(screen.getByLabelText(/E-Mail/), "eltern@example.de");
    await user.type(screen.getByLabelText(/Telefon/), "06271 12345");
    await user.click(screen.getByRole("button", { name: "Weiter" }));

    // Seite 2: Überschrift bekommt Fokus, Recall im Label
    const h2 = await screen.findByRole("heading", { level: 2, name: "Termin & Extras" });
    await waitFor(() => expect(document.activeElement).toBe(h2));
    expect(screen.getByText("Welcher Termin passt, Ada?")).toBeTruthy();

    await user.click(screen.getByLabelText(/Samstag/));
    expect(screen.queryByText(/Leihgerät/)).toBeNull();
    const laptop = screen.getByRole("group", { name: /eigenen Laptop/ });
    await user.click(within(laptop).getByLabelText("Nein"));
    expect(screen.getByText(/Leihgerät/)).toBeTruthy();

    // „Sonstiges“ öffnet ein Textfeld
    await user.click(screen.getByLabelText("Sonstiges"));
    await user.type(screen.getByRole("textbox", { name: /Sonstiges/ }), "Laktosefrei");
    await user.click(screen.getByRole("button", { name: "Weiter" }));

    // Seite 3: berechneter Preis
    await screen.findByRole("heading", { level: 2, name: "Fast geschafft" });
    expect(screen.getByText("35 €")).toBeTruthy();
    await user.click(within(screen.getByRole("group", { name: /Fotos/ })).getByLabelText("Ja"));
    await user.click(screen.getByRole("checkbox", { name: /Datenschutzerklärung/ }));
    await user.click(screen.getByRole("button", { name: "Absenden" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Danke, Ada ist angemeldet!" })).toBeTruthy();
    expect(client.submissions).toHaveLength(1);
    const sent = client.submissions[0]!.input;
    expect(sent.answers.f_vorname).toBe("Ada");
    expect(sent.answers.f_termin).toBe("c_sa");
    expect(sent.other).toEqual({ f_essen: "Laktosefrei" });
    expect(sent.hidden).toEqual({ quelle: "direkt" });
  });

  it("geht zurück und behält Antworten", async () => {
    const user = userEvent.setup();
    renderForm(workshop, { initialAnswers: { f_vorname: "Ada", f_nachname: "L", f_geburt: "2013-04-02", f_email: "a@b.de", f_telefon: "0627112345" } });
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    await screen.findByRole("heading", { level: 2, name: "Termin & Extras" });
    await user.click(screen.getByRole("button", { name: "Zurück" }));
    expect((screen.getByLabelText(/Vorname/) as HTMLInputElement).value).toBe("Ada");
  });

  it("zeigt geschlossene Formulare nicht an", () => {
    renderForm({ ...workshop, settings: { ...workshop.settings, closesAt: "2020-01-01T00:00:00+01:00" } });
    expect(screen.getByRole("heading", { name: "Dieses Formular ist geschlossen." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Weiter" })).toBeNull();
  });

  it("markiert ausgebuchte Termine", () => {
    renderForm(workshop, {
      initialAnswers: { f_vorname: "A", f_nachname: "B", f_geburt: "2013-04-02", f_email: "a@b.de", f_telefon: "0627112345" },
      remaining: { "f_termin:c_sa": 0, "f_termin:c_so": 3 },
    });
    return waitFor(async () => {
      await userEvent.setup().click(screen.getByRole("button", { name: "Weiter" }));
      expect((screen.getByLabelText(/Samstag/) as HTMLInputElement).disabled).toBe(true);
      expect(screen.getByText("ausgebucht")).toBeTruthy();
      expect(screen.getByText("noch 3 Plätze")).toBeTruthy();
    });
  });
});
