import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { BarList, Heatmap, Timeline } from "../src/components/Charts";

describe("Diagramme", () => {
  it("zeigen Werte immer auch als Text", () => {
    render(<BarList rows={[{ id: "a", label: "Ja", count: 3, share: 0.75 }, { id: "b", label: "Nein", count: 1, share: 0.25 }]} />);
    expect(screen.getByText("75 %")).toBeTruthy();
    expect(screen.getByText("Nein")).toBeTruthy();
  });

  it("beschreibt den Verlauf für Screenreader und füllt kurze Zeiträume auf", () => {
    render(<Timeline perDay={[{ day: "2026-10-06", count: 5 }]} />);
    const img = screen.getByRole("img");
    expect(img.getAttribute("aria-label")).toContain("5 Antworten");
    expect(img.children).toHaveLength(14);
  });

  it("stellt Matrizen als echte Tabelle dar", () => {
    render(<Heatmap columns={[{ id: "c1", label: "Gar nicht" }, { id: "c2", label: "Sehr" }]} rows={[{ id: "r", label: "WLAN", counts: [1, 3], answered: 4, mean: 1.75 }]} />);
    expect(screen.getByRole("rowheader", { name: "WLAN" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "75 %" })).toBeTruthy();
    expect(screen.getByText("1,8")).toBeTruthy();
  });
});
