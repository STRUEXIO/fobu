import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FormDefinition } from "@fobu/schema";
import { workshop } from "@fobu/examples";
import { SubmissionDrawer } from "../src/components/SubmissionDrawer";

afterEach(() => (cleanup(), vi.unstubAllGlobals()));
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

const sub = {
  id: "s1", versionId: "v1", answers: { f_vorname: "Ada", f_nachname: "L", f_email: "ada@example.de", f_termin: "c_sa" }, other: {}, hidden: {}, variables: {},
  endingId: null, status: "confirmed" as const, createdAt: "2026-10-01T10:00:00Z", tags: ["bezahlt"],
};

describe("Antwort-Details", () => {
  it("bearbeitet Angaben, zeigt Feldfehler und speichert nur Änderungen", async () => {
    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (url.endsWith("/me")) return json({ id: "u1", email: "a@b.de", name: "A", workspaceId: "w", role: "editor" });
        if (url.endsWith("/tags")) return json([{ tag: "bezahlt", n: 3 }, { tag: "Rückfrage", n: 1 }]);
        if (method === "PATCH") {
          const b = JSON.parse(String(init!.body));
          if (b.answers.f_email === "kaputt") return json({ message: "Ungültige Angaben", errors: { f_email: [{ code: "email", message: "Bitte eine gültige E-Mail-Adresse." }] } }, 422);
          return json({ ok: true, changed: true, promoted: [] });
        }
        return json({ submission: sub, definition: FormDefinition.parse(workshop), editable: ["f_vorname", "f_email", "f_termin"], notes: [], edits: [] });
      }),
    );
    const user = userEvent.setup();
    render(<SubmissionDrawer formId="f1" access="manage" sub={sub} onClose={() => {}} onChanged={() => {}} onCancel={() => {}} onDelete={() => {}} />);
    await user.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    const mail = screen.getByRole("textbox", { name: "E-Mail der Erziehungsberechtigten" });
    await user.clear(mail);
    await user.type(mail, "kaputt");
    await user.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    expect(await screen.findByText("Bitte eine gültige E-Mail-Adresse.")).toBeTruthy();
    expect(calls.find((c) => c.method === "PATCH")!.body).toEqual({ answers: { f_email: "kaputt" } });
    await user.clear(mail);
    await user.type(mail, "neu@example.de");
    await user.selectOptions(screen.getByRole("combobox", { name: "Welcher Termin passt, …?" }), "c_so");
    await user.click(screen.getByRole("button", { name: "Änderungen speichern" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Gespeichert"));
    expect(calls.filter((c) => c.method === "PATCH").at(-1)!.body).toEqual({ answers: { f_email: "neu@example.de", f_termin: "c_so" } });
  });
});
