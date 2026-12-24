import { describe, expect, it } from "vitest";
import type { Block } from "@fobu/schema";
import { prepareSnippet } from "../src/lib/library";

const blocks = [
  { id: "a1", type: "single_choice", key: "teilnahme", label: "Teilnahme?", required: true, choices: [{ id: "c_ja", label: "Ja" }, { id: "c_nein", label: "Nein" }] },
  {
    id: "a2",
    type: "short_text",
    key: "grund",
    label: "Warum nicht?",
    required: false,
    visibleIf: { type: "comparison", left: { kind: "field", fieldId: "a1" }, op: "equals", right: { kind: "value", value: "c_nein" } },
  },
  {
    id: "a3",
    type: "short_text",
    key: "extern",
    label: "Hängt an fremder Frage",
    required: false,
    visibleIf: { type: "comparison", left: { kind: "field", fieldId: "anderswo" }, op: "is_not_empty" },
  },
] as unknown as Block[];

describe("prepareSnippet", () => {
  it("vergibt neue IDs, zieht interne Verweise mit und entfernt Bedingungen auf fremde Fragen", () => {
    const { blocks: out, droppedConditions } = prepareSnippet(blocks, new Set(["teilnahme"]));
    const [q1, q2, q3] = out as unknown as Array<Record<string, any>>;
    expect(q1!.id).not.toBe("a1");
    expect(q1!.choices.map((c: { id: string }) => c.id)).not.toContain("c_nein");
    expect(q1!.key).toBe("teilnahme_2");
    expect(q2!.visibleIf.left.fieldId).toBe(q1!.id);
    expect(q2!.visibleIf.right.value).toBe(q1!.choices[1].id);
    expect(q3!.visibleIf).toBeUndefined();
    expect(droppedConditions).toBe(1);
    // Original unverändert
    expect(blocks[0]!.id).toBe("a1");
  });
});
