import { z } from "zod";
import { Id, Key } from "./common";

/** Linke/rechte Seite einer Bedingung. */
export const Operand = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("field"), fieldId: Id }),
  z.object({ kind: z.literal("hidden"), name: Key }),
  z.object({ kind: z.literal("variable"), name: Key }),
  z.object({
    kind: z.literal("value"),
    value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]),
  }),
]);
export type Operand = z.infer<typeof Operand>;

export const ComparisonOperator = z.enum([
  "equals",
  "not_equals",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "is_empty",
  "is_not_empty",
  "gt",
  "gte",
  "lt",
  "lte",
  /** Mehrfachauswahl enthält mindestens eine der Optionen */
  "includes_any",
  /** Mehrfachauswahl enthält alle Optionen */
  "includes_all",
  /** Mehrfachauswahl enthält keine der Optionen */
  "includes_none",
]);
export type ComparisonOperator = z.infer<typeof ComparisonOperator>;

export const Comparison = z.object({
  type: z.literal("comparison"),
  left: Operand,
  operator: ComparisonOperator,
  right: Operand.optional(),
});
export type Comparison = z.infer<typeof Comparison>;

export type ConditionGroup = {
  type: "group";
  combinator: "and" | "or";
  conditions: Condition[];
};
export type Condition = Comparison | ConditionGroup;

export const ConditionGroup: z.ZodType<ConditionGroup, ConditionGroup> = z.object({
  type: z.literal("group"),
  combinator: z.enum(["and", "or"]),
  get conditions() {
    return z.array(Condition);
  },
});

export const Condition: z.ZodType<Condition, Condition> = z.union([Comparison, ConditionGroup]);

/** Ziel eines Sprungs: eine Seite oder eine Endseite. */
export const JumpTarget = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("page"), pageId: Id }),
  z.object({ kind: z.literal("ending"), endingId: Id }),
]);
export type JumpTarget = z.infer<typeof JumpTarget>;

export const Action = z.discriminatedUnion("type", [
  /** Springt nach Abschluss der Seite zum Ziel. Erste passende Sprung-Aktion gewinnt. */
  z.object({ type: z.literal("jump"), to: JumpTarget }),
  /**
   * Setzt eine Variable auf das Ergebnis eines Ausdrucks.
   * Ausdruckssprache siehe @fobu/engine (z. B. `vars.preis + answers.anzahl * 12`).
   */
  z.object({ type: z.literal("set_variable"), variable: Key, expression: z.string().min(1).max(2000) }),
]);
export type Action = z.infer<typeof Action>;

/** Regel einer Seite: wenn `when` (oder immer, falls leer) → `actions`. */
export const Rule = z.object({
  id: Id,
  when: Condition.optional(),
  actions: z.array(Action).min(1),
});
export type Rule = z.infer<typeof Rule>;

export const Variable = z.object({
  name: Key,
  type: z.enum(["number", "text"]),
  initial: z.union([z.number(), z.string()]),
});
export type Variable = z.infer<typeof Variable>;
