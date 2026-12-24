import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AiSummary } from "../src/components/AiSummary";

afterEach(() => (cleanup(), vi.unstubAllGlobals(), sessionStorage.clear()));

describe("KI-Zusammenfassung", () => {
  it("fragt beim ersten Mal nach und zeigt dann Themen mit Zitaten", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ overview: "Pausen sind das große Thema.", analysed: 5, total: 5, themes: [{ title: "Pausen", description: "Zu kurz", count: 3, tone: "negativ", quotes: ["Pausen waren zu kurz"] }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<AiSummary formId="f1" fieldId="f_kritik" query="status=confirmed" answered={5} />);
    await user.click(screen.getByRole("button", { name: "Mit KI zusammenfassen" }));
    expect(screen.getByRole("alertdialog").textContent).toContain("Anthropic");
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Verstanden, zusammenfassen" }));
    expect(await screen.findByText("Pausen sind das große Thema.")).toBeTruthy();
    expect(screen.getByText("kritisch")).toBeTruthy();
    expect(screen.getByText("„Pausen waren zu kurz“")).toBeTruthy();
    expect(String((fetchMock.mock.calls as unknown as unknown[][])[0]![0])).toContain("/forms/f1/ai/summarize?status=confirmed");
  });

  it("bietet bei sehr wenigen Antworten nichts an", () => {
    render(<AiSummary formId="f1" fieldId="x" query="" answered={2} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("KI-Befehl", () => {
  it("zeigt die Änderungen als Vorschau und übernimmt erst nach Bestätigung", async () => {
    const { FormDefinition } = await import("@fobu/schema");
    const { useEditor } = await import("../src/lib/store");
    const { AiCommand } = await import("../src/editor/AiCommand");
    const def = FormDefinition.parse({ schemaVersion: 1, title: "Anmeldung", pages: [{ id: "p1", blocks: [{ id: "f_name", type: "short_text", key: "name", label: "Name", required: true }] }], endings: [{ id: "e1", title: "Danke" }] });
    const next = structuredClone(def);
    next.pages[0]!.blocks.push({ id: "f_allerg", type: "short_text", key: "allergien", label: "Allergien", required: false } as never);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ definition: next, summary: "Frage ergänzt", applied: ["Allergien hinzugefügt"], skipped: [] }), { status: 200, headers: { "content-type": "application/json" } })),
    );
    useEditor.getState().load(def);
    const user = userEvent.setup();
    render(<AiCommand onClose={() => {}} />);
    await user.type(screen.getByRole("textbox", { name: "KI-Befehl" }), "Füge Allergien hinzu");
    await user.click(screen.getByRole("button", { name: "Ausführen" }));
    expect(await screen.findByText(/bitte prüfen/)).toBeTruthy();
    expect(screen.getByText(/Allergien/)).toBeTruthy();
    // Noch nicht übernommen.
    expect(useEditor.getState().def!.pages[0]!.blocks).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Übernehmen" }));
    expect(useEditor.getState().def!.pages[0]!.blocks).toHaveLength(2);
    expect(useEditor.getState().highlight).toContain("f_allerg");
    expect(screen.getByRole("button", { name: /rückgängig/ })).toBeTruthy();
  });
});
