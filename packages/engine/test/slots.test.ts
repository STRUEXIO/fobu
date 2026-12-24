import { describe, expect, it } from "vitest";
import { generateSlots, slotLabel } from "../src/slots";

let n = 0;
const id = () => `s${++n}`;

describe("Zeitfenster erzeugen", () => {
  it("nur an gewählten Wochentagen, im Takt mit Pause, ohne Überhang", () => {
    // 12.10.2026 = Montag
    const s = generateSlots({ from: "2026-10-12", to: "2026-10-18", weekdays: [1, 3], start: "09:00", end: "10:45", duration: 30, gap: 10, capacity: 2, location: "Raum 2" }, id);
    expect(s.map((c) => c.startsAt)).toEqual(["2026-10-12T09:00", "2026-10-12T09:40", "2026-10-14T09:00", "2026-10-14T09:40"]);
    expect(s[0]).toMatchObject({ endsAt: "2026-10-12T09:30", capacity: 2, location: "Raum 2", label: "Mo., 12.10.2026, 09:00–09:30" });
  });

  it("begrenzt die Anzahl und lehnt unsinnige Pläne ab", () => {
    expect(generateSlots({ from: "2026-01-01", to: "2027-12-31", weekdays: [1, 2, 3, 4, 5, 6, 7], start: "00:00", end: "23:59", duration: 5 }, id)).toHaveLength(400);
    expect(generateSlots({ from: "2026-10-12", to: "2026-10-12", weekdays: [1], start: "10:00", end: "09:00", duration: 30 }, id)).toEqual([]);
  });

  it("Beschriftung", () => {
    expect(slotLabel("2026-10-12T09:00", "2026-10-12T09:30", "en")).toContain("09:00–09:30");
  });
});
