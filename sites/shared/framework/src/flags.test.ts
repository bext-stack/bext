// Tests for the feature-flags client. Local-only (no server / fetch touched).

import { describe, expect, test } from "bun:test";
import { defineFlags, percentage, forUsers, forAttribute } from "./flags";

describe("local flag rules", () => {
  const flags = defineFlags({
    flags: {
      always: true,
      never: false,
      beta: forUsers("u_1", "u_2"),
      french: forAttribute("country", "FR"),
      dynamic: (ctx) => ctx.attributes?.plan === "pro",
    },
  });

  test("constants + predicates", async () => {
    expect(await flags.isEnabled("always")).toBe(true);
    expect(await flags.isEnabled("never")).toBe(false);
  });

  test("forUsers gates by id", async () => {
    expect(await flags.isEnabled("beta", { userId: "u_1" })).toBe(true);
    expect(await flags.isEnabled("beta", { userId: "u_9" })).toBe(false);
    expect(await flags.isEnabled("beta", {})).toBe(false);
  });

  test("forAttribute + function rule", async () => {
    expect(await flags.isEnabled("french", { attributes: { country: "FR" } })).toBe(true);
    expect(await flags.isEnabled("french", { attributes: { country: "US" } })).toBe(false);
    expect(await flags.isEnabled("dynamic", { attributes: { plan: "pro" } })).toBe(true);
  });

  test("unknown key (no remote) → default", async () => {
    expect(await flags.isEnabled("missing")).toBe(false);
    const withDefault = defineFlags({ flags: {}, default: true });
    expect(await withDefault.isEnabled("missing")).toBe(true);
  });

  test("isEnabledSync + all() + defined", () => {
    expect(flags.isEnabledSync("always")).toBe(true);
    expect(flags.all({ userId: "u_1" }).beta).toBe(true);
    expect(flags.defined.sort()).toEqual(["always", "beta", "dynamic", "french", "never"]);
  });
});

describe("percentage rollout is deterministic & sticky", () => {
  const flags = defineFlags({ flags: { rollout: percentage(30) } });

  test("same user always gets the same answer", async () => {
    const a = await flags.isEnabled("rollout", { userId: "user-42" });
    const b = await flags.isEnabled("rollout", { userId: "user-42" });
    const c = await flags.isEnabled("rollout", { userId: "user-42" });
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  test("roughly the configured fraction over many users, within tolerance", async () => {
    let on = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) if (await flags.isEnabled("rollout", { userId: `u${i}` })) on++;
    const pct = (on / N) * 100;
    expect(pct).toBeGreaterThan(24); // 30% ± a few points
    expect(pct).toBeLessThan(36);
  });

  test("0% is always off, 100% always on, no subject → off", async () => {
    const f = defineFlags({ flags: { zero: percentage(0), full: percentage(100) } });
    expect(await f.isEnabled("zero", { userId: "x" })).toBe(false);
    expect(await f.isEnabled("full", { userId: "x" })).toBe(true);
    expect(await f.isEnabled("full", {})).toBe(false); // no subject → not sticky → off
  });

  test("two 50% flags don't enable the identical half (salted by key)", async () => {
    const f = defineFlags({ flags: { a: percentage(50), b: percentage(50) } });
    let differ = 0;
    for (let i = 0; i < 500; i++) {
      const ctx = { userId: `u${i}` };
      if ((await f.isEnabled("a", ctx)) !== (await f.isEnabled("b", ctx))) differ++;
    }
    expect(differ).toBeGreaterThan(50); // the two halves are largely independent
  });
});

describe("variant assignment", () => {
  const flags = defineFlags({ flags: {} });

  test("deterministic per subject, spread across arms", () => {
    const arms = ["control", "b", "c"];
    const v1 = flags.variant("hero", arms, { userId: "u1" });
    expect(flags.variant("hero", arms, { userId: "u1" })).toBe(v1); // sticky
    const counts: Record<string, number> = {};
    for (let i = 0; i < 900; i++) {
      const v = flags.variant("hero", arms, { userId: `u${i}` });
      counts[v] = (counts[v] ?? 0) + 1;
    }
    for (const arm of arms) expect(counts[arm]).toBeGreaterThan(150); // all arms used
  });
});
