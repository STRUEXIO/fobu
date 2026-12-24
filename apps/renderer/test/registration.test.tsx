import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/preact";
import userEvent from "@testing-library/user-event";
import { workshop } from "@fobu/examples";
import { ManageView } from "../src/components/ManageView";
import { renderForm } from "./helpers";

afterEach(() => vi.unstubAllGlobals());

const filled = { f_vorname: "A", f_nachname: "B", f_geburt: "2013-04-02", f_email: "a@b.de", f_telefon: "0627112345" };

describe("Warteliste", () => {
  it("lässt ausgebuchte Optionen mit Warteliste wählbar und kennzeichnet sie", async () => {
    const input = structuredClone(workshop);
    (input.pages[1]!.blocks[0] as { waitlist?: boolean }).waitlist = true;
    renderForm(input, { initialAnswers: filled, remaining: { "f_termin:c_sa": 0, "f_termin:c_so": 2 } });
    await userEvent.setup().click(screen.getByRole("button", { name: "Weiter" }));
    const sa = await screen.findByRole("radio", { name: /Samstag/ });
    expect((sa as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByText("ausgebucht – Warteliste")).toBeTruthy();
  });
});

describe("Anmeldung verwalten", () => {
  it("zeigt die Anmeldung und storniert erst nach Bestätigung", async () => {
    const state = { status: "confirmed" };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        state.status = "cancelled";
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          title: "Robotik-Workshop",
          theme: { colors: { primary: "#0F766E", background: "#FFFFFF", text: "#111111", muted: "#555555", surface: "#FFFFFF", danger: "#B91C1C" }, radius: 8, fontHeading: "Inter", fontBody: "Inter", buttonStyle: "solid", background: { kind: "color" } },
          status: state.status,
          createdAt: "2026-10-01T10:00:00Z",
          items: [{ label: "Vorname", value: "Ada" }],
          cancellable: true,
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    history.replaceState(null, "", "/f/workshop/verwalten#abcdefghijklmnopqrstuvwxyz");
    const user = userEvent.setup();
    render(<ManageView />);
    expect(await screen.findByText("Bestätigt")).toBeTruthy();
    expect(screen.getByText("Ada")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Anmeldung stornieren" }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Ja, endgültig stornieren" }));
    await waitFor(() => expect(screen.getByText("Storniert")).toBeTruthy());
    expect(fetchMock.mock.calls[1]![0]).toBe("/api/v1/public/manage/abcdefghijklmnopqrstuvwxyz/cancel");
  });
});

describe("Nur einmal pro Gerät", () => {
  it("zeigt nach dem Absenden beim nächsten Besuch einen Hinweis", async () => {
    const { feedback } = await import("@fobu/examples");
    const input = { ...structuredClone(feedback), settings: { ...feedback.settings, limitOnePer: "browser" as const } };
    localStorage.setItem("fobu:done:feedback", "1");
    renderForm(input, { onceKey: "feedback" });
    expect(screen.getByRole("heading", { name: "Du hast dieses Formular bereits ausgefüllt." })).toBeTruthy();
  });
});

describe("Branding", () => {
  it("blendet den Fobu-Hinweis auf Wunsch aus", async () => {
    const { feedback } = await import("@fobu/examples");
    renderForm({ ...feedback, settings: { ...feedback.settings, showBranding: false } });
    expect(screen.queryByText(/Fobu/)).toBeNull();
  });
});

describe("Stil-Einstellungen", () => {
  it("setzt die Stil-Attribute und Prozent-Fortschritt", async () => {
    const { survey } = await import("@fobu/examples");
    const { container } = renderForm({ ...survey, theme: { ...survey.theme, choiceStyle: "pills", fieldStyle: "underlined", motion: "lively", glow: true, progress: "percent", card: "glass" } });
    const root = container.querySelector(".fb-root")!;
    expect(root.getAttribute("data-choice")).toBe("pills");
    expect(root.getAttribute("data-field")).toBe("underlined");
    expect(root.getAttribute("data-motion")).toBe("lively");
    expect(root.getAttribute("data-card")).toBe("glass");
    expect(root.hasAttribute("data-glow")).toBe(true);
    expect(screen.getByText(/\d+ %/)).toBeTruthy();
  });
});
