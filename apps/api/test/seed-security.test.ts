import { afterAll, beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { setup } from "./helpers";
import { seed } from "../src/seed";
import { schema } from "../src/db/client";
let fixture: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { fixture = await setup({ SEED_EXAMPLES: "false" }); });
afterAll(async () => { await fixture?.close(); });
it("production bootstrap rejects known defaults and short passwords without creating an account", async () => {
  for (const password of ["admin12345", "change-me-in-production-123456", "short-pass"]) {
    await expect(seed(fixture.db, { ...fixture.config, NODE_ENV: "production", ADMIN_EMAIL: "new@example.test", ADMIN_PASSWORD: password }, () => {})).rejects.toThrow("ADMIN_PASSWORD");
  }
  expect(await fixture.db.select().from(schema.users).where(eq(schema.users.email, "new@example.test"))).toHaveLength(0);
  await seed(fixture.db, { ...fixture.config, NODE_ENV: "production", ADMIN_EMAIL: "new@example.test", ADMIN_PASSWORD: "Synthetic-long-password-2026" }, () => {});
  expect(await fixture.db.select().from(schema.users).where(eq(schema.users.email, "new@example.test"))).toHaveLength(1);
});
it("normal restart does not need the old bootstrap password and an unsafe reset preserves the existing hash", async () => {
  const before = await fixture.db.select().from(schema.users).where(eq(schema.users.email, fixture.config.ADMIN_EMAIL));
  const cfg = { ...fixture.config, NODE_ENV: "production" as const, ADMIN_PASSWORD: "admin12345" };
  await seed(fixture.db, cfg, () => {});
  await expect(seed(fixture.db, { ...cfg, ADMIN_RESET_PASSWORD: true }, () => {})).rejects.toThrow("ADMIN_PASSWORD");
  const after = await fixture.db.select().from(schema.users).where(eq(schema.users.email, fixture.config.ADMIN_EMAIL));
  expect(after[0]?.passwordHash).toBe(before[0]?.passwordHash);
});
