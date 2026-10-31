// Tests for the rate limiter. Pure — memory store, no bridge.

import { describe, expect, test } from "bun:test";
import { createRateLimiter, memoryRateStore, keyForRequest } from "./rate-limit";

describe("fixed-window limiting", () => {
  test("allows up to max, then blocks with retry-after", async () => {
    const rl = createRateLimiter({ store: memoryRateStore() });
    const opts = { max: 3, windowSecs: 60 };
    const verdicts: boolean[] = [];
    for (let i = 0; i < 5; i++) verdicts.push((await rl.check("k", opts)).allowed);
    expect(verdicts).toEqual([true, true, true, false, false]);

    const blocked = await rl.check("k", opts);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterSecs).toBeGreaterThan(0);
    expect(blocked.retryAfterSecs).toBeLessThanOrEqual(60);
  });

  test("remaining counts down", async () => {
    const rl = createRateLimiter({ store: memoryRateStore() });
    const opts = { max: 3, windowSecs: 60 };
    expect((await rl.check("k", opts)).remaining).toBe(2);
    expect((await rl.check("k", opts)).remaining).toBe(1);
    expect((await rl.check("k", opts)).remaining).toBe(0);
  });

  test("different keys are independent", async () => {
    const rl = createRateLimiter({ store: memoryRateStore() });
    const opts = { max: 1, windowSecs: 60 };
    expect((await rl.check("a", opts)).allowed).toBe(true);
    expect((await rl.check("a", opts)).allowed).toBe(false);
    expect((await rl.check("b", opts)).allowed).toBe(true); // b untouched
  });

  test("window expiry resets the counter", async () => {
    const rl = createRateLimiter({ store: memoryRateStore() });
    const opts = { max: 1, windowSecs: 0.02 }; // 20ms
    expect((await rl.check("k", opts)).allowed).toBe(true);
    expect((await rl.check("k", opts)).allowed).toBe(false);
    await new Promise((r) => setTimeout(r, 30));
    expect((await rl.check("k", opts)).allowed).toBe(true); // fresh window
  });
});

describe("peek / attempt / reset", () => {
  test("peek reports state without consuming", async () => {
    const rl = createRateLimiter({ store: memoryRateStore() });
    const opts = { max: 2, windowSecs: 60 };
    await rl.check("k", opts); // count 1
    expect((await rl.peek("k", opts)).remaining).toBe(1);
    expect((await rl.peek("k", opts)).remaining).toBe(1); // peek didn't consume
    expect((await rl.check("k", opts)).remaining).toBe(0);
  });

  test("attempt runs fn only when allowed", async () => {
    const rl = createRateLimiter({ store: memoryRateStore() });
    const opts = { max: 1, windowSecs: 60 };
    let ran = 0;
    const first = await rl.attempt("k", opts, () => { ran++; return "done"; });
    expect(first.allowed).toBe(true);
    expect(first.result).toBe("done");
    const second = await rl.attempt("k", opts, () => { ran++; return "done"; });
    expect(second.allowed).toBe(false);
    expect(second.result).toBeUndefined();
    expect(ran).toBe(1);
  });

  test("reset clears a key", async () => {
    const rl = createRateLimiter({ store: memoryRateStore() });
    const opts = { max: 1, windowSecs: 60 };
    await rl.check("k", opts);
    expect((await rl.check("k", opts)).allowed).toBe(false);
    await rl.reset("k");
    expect((await rl.check("k", opts)).allowed).toBe(true);
  });
});

describe("keyForRequest", () => {
  test("derives ip + bucket from proxy headers", () => {
    const req = new Request("https://x", { headers: { "x-forwarded-for": "1.2.3.4, 9.9.9.9" } });
    expect(keyForRequest(req, "login")).toBe("login:1.2.3.4");
    expect(keyForRequest(new Request("https://x"))).toBe("default:unknown");
  });
});
