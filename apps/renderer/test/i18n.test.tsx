import { afterEach, describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/preact";
import userEvent from "@testing-library/user-event";
import { workshop } from "@fobu/examples";
import { setLocale } from "../src/lib/i18n";
import { renderForm } from "./helpers";

afterEach(() => setLocale("de"));

const multi = {
  ...workshop,
  settings: { ...workshop.settings, languages: ["en"] },
  translations: { en: { title: "Robotics workshop", "block.f_vorname.label": "First name", "page.p_person.title": "Who is taking part?" } },
};

describe("Sprachen", () => {
  it("nimmt die Browsersprache, schaltet um und behält Antworten", async () => {
    // jsdom meldet navigator.languages = ["en-US"] → Englisch
    const user = userEvent.setup();
    renderForm(multi);
    // Englische Oberflächentexte werden nachgeladen
    expect(await screen.findByRole("heading", { level: 1, name: "Robotics workshop" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next" })).toBeTruthy();
    await user.type(screen.getByLabelText(/First name/), "Ada");
    // Nicht übersetzte Texte fallen auf Deutsch zurück
    expect(screen.getByLabelText(/Nachname/)).toBeTruthy();

    await user.selectOptions(screen.getByLabelText("Language"), "de");
    expect(screen.getByRole("heading", { level: 1, name: "Anmeldung Robotik-Workshop" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Weiter" })).toBeTruthy();
    expect((screen.getByLabelText(/Vorname/) as HTMLInputElement).value).toBe("Ada");
    await waitFor(() => expect(document.documentElement.lang).toBe("de"));
  });

  it("zeigt ohne weitere Sprachen keine Auswahl", () => {
    renderForm(workshop);
    expect(screen.queryByLabelText("Sprache")).toBeNull();
  });
});
