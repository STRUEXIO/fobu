import { beforeAll, describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/preact";
import userEvent from "@testing-library/user-event";
import { feedback, quiz } from "@fobu/examples";
import { renderForm } from "./helpers";
import { LazyConversational } from "../src/components/Common";

// Der Gesprächsmodus wird nachgeladen – für die Tests vorab.
beforeAll(async () => {
  await LazyConversational.preload();
});

describe("Conversational-Modus – Feedback", () => {
  it("zeigt eine Frage pro Schritt, springt nach Auswahl weiter und folgt der Logik", async () => {
    const user = userEvent.setup();
    const { client } = renderForm(feedback, { hidden: { kurs: "Robotik" } });

    expect(screen.getByRole("heading", { name: "Feedback zu „Robotik“" })).toBeTruthy();
    const nps = screen.getByRole("group", { name: /weiterempfiehlst/ });
    await user.click(within(nps).getByRole("radio", { name: "3" }));

    // Niedriger NPS → Folgefrage „besser machen“, nicht „gefallen“
    expect(await screen.findByLabelText(/besser machen/)).toBeTruthy();
    expect(screen.queryByText(/am besten gefallen/)).toBeNull();
    await user.type(screen.getByLabelText(/besser machen/), "Mehr Pausen");
    // Enter = weiter (auch im mehrzeiligen Feld), Umschalt+Enter = neue Zeile
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    expect((screen.getByLabelText(/besser machen/) as HTMLTextAreaElement).value).toBe("Mehr Pausen\n");
    await user.keyboard("{Enter}");

    const rating = await screen.findByRole("group", { name: /Kursleitung/ });
    await user.click(within(rating).getByRole("radio", { name: "4 von 5" }));
    const tempo = await screen.findByRole("group", { name: /Tempo/ });
    await user.click(within(tempo).getByRole("radio", { name: "3" }));

    // Tastenkürzel: B = „Vielleicht“
    await screen.findByRole("group", { name: /wieder einen Kurs/ });
    // Effekte (Tasten-Listener) laufen in Preact erst nach dem Zeichnen.
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.keyDown(document.body, { key: "b" });
    // Letzter Schritt: optional, absenden
    const email = await screen.findByLabelText(/E-Mail/);
    expect(email).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Absenden" }));

    expect(await screen.findByRole("heading", { level: 1, name: /Danke für dein Feedback/ })).toBeTruthy();
    const sent = client.submissions[0]!.input;
    expect(sent.answers).toMatchObject({ f_nps: 3, f_kritik: "Mehr Pausen\n", f_rating: 4, f_tempo: 3, f_wieder: "c_vielleicht" });
    expect(sent.answers).not.toHaveProperty("f_lob");
  });

  it("blockiert Pflichtfragen und fokussiert sie", async () => {
    const user = userEvent.setup();
    renderForm(feedback);
    // NPS hat Auto-Weiter und daher keinen OK-Knopf – Enter bzw. „Weiter“ in der Navigation prüft.
    await user.click(screen.getByRole("button", { name: "Weiter" }));
    expect(await screen.findByText("Dieses Feld ist erforderlich.")).toBeTruthy();
    await user.keyboard("{Enter}");
    expect(screen.getAllByText("Dieses Feld ist erforderlich.")).toHaveLength(1);
  });
});

describe("Funnel – Quiz", () => {
  it("summiert Punkte und wählt die Ergebnisseite", async () => {
    const user = userEvent.setup();
    renderForm(quiz);
    await user.click(screen.getByRole("radio", { name: "Wasserstoff und Sauerstoff" }));
    await user.click(await screen.findByRole("radio", { name: "Merkur" }));
    await screen.findByRole("group", { name: /Primzahlen/ });
    await user.click(screen.getByRole("checkbox", { name: "2" }));
    await user.click(screen.getByRole("checkbox", { name: "11" }));
    await user.click(screen.getByRole("button", { name: "Absenden" }));
    expect(await screen.findByRole("heading", { level: 1, name: /Volle Punktzahl/ })).toBeTruthy();
  });
});

describe("Zurück-Navigation", () => {
  it("springt zur vorigen Frage", async () => {
    const user = userEvent.setup();
    renderForm(quiz);
    await user.click(screen.getByRole("radio", { name: "Wasserstoff und Sauerstoff" }));
    await screen.findByRole("radio", { name: "Merkur" });
    await user.click(screen.getByRole("button", { name: "Zurück" }));
    await waitFor(() => expect(screen.getByRole("radio", { name: "Wasserstoff und Sauerstoff" })).toBeTruthy());
    expect((screen.getByRole("radio", { name: "Wasserstoff und Sauerstoff" }) as HTMLInputElement).checked).toBe(true);
  });
});
