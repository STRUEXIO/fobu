import { describe, expect, it } from "vitest";
import { FormDefinition } from "@fobu/schema";
import { lintForm } from "@fobu/engine";
import { EXAMPLES } from "../src";

describe("Beispielformulare", () => {
  for (const ex of EXAMPLES) {
    it(`${ex.slug} ist gültig und fehlerfrei`, () => {
      const def = FormDefinition.parse(ex.input);
      expect(lintForm(def).filter((i) => i.severity === "error")).toEqual([]);
    });
  }
});
