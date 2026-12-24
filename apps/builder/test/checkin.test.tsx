import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CheckinPage } from "../src/pages/CheckinPage";
import { ScanPage } from "../src/pages/ScanPage";

afterEach(() => (cleanup(), vi.unstubAllGlobals()));

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

describe("Check-in", () => {
  it("checkt nach dem Scan genau einmal ein und meldet Doppel-Scans", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (init?.method === "POST") return json({ ok: true, alreadyCheckedIn: true, checkedInAt: "2026-11-14T08:12:00Z" });
        return json({ formId: "f1", formTitle: "Robotik", id: "s1", name: "Ada Lovelace", options: ["Samstag"], status: "confirmed", checkedInAt: null, code: "ABCDEFGHJK", createdAt: "" });
      }),
    );
    render(<ScanPage code="ABCDEFGHJK" />);
    expect(await screen.findByText(/Schon eingecheckt um/)).toBeTruthy();
    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    expect(calls.filter((c) => c.startsWith("POST"))).toHaveLength(1);
  });

  it("zählt Eingecheckte, filtert nach Termin und hakt per Knopf ab", async () => {
    const list = [
      { id: "a", name: "Ada", options: ["Samstag"], status: "confirmed", checkedInAt: "2026-11-14T08:00:00Z", code: "AAAAAAAAAA", createdAt: "" },
      { id: "b", name: "Ben", options: ["Sonntag"], status: "confirmed", checkedInAt: null, code: "BBBBBBBBBB", createdAt: "" },
      { id: "c", name: "Cleo", options: ["Samstag"], status: "cancelled", checkedInAt: null, code: "CCCCCCCCCC", createdAt: "" },
    ];
    const posts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "POST") (posts.push(url), (list[1]!.checkedInAt = "2026-11-14T08:30:00Z"));
        if (url.endsWith("/attendees")) return json(list);
        if (init?.method === "POST") return json({ ok: true, checkedInAt: "2026-11-14T08:30:00Z" });
        return json({ id: "f1", draft: { title: "Robotik" }, status: "live" });
      }),
    );
    const user = userEvent.setup();
    render(<CheckinPage formId="f1" />);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("1 / 2"));
    expect(screen.queryByText("Cleo")).toBeNull(); // Stornierte erscheinen nicht
    await user.selectOptions(screen.getByLabelText("Termin / Option"), "Sonntag");
    expect(screen.queryByText("Ada")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Ben einchecken" }));
    expect(posts[0]).toContain("/forms/f1/submissions/b/checkin");
    expect(screen.getByRole("button", { name: "Ben auschecken" }).getAttribute("aria-pressed")).toBe("true");
  });
});
