import { describe, expect, test } from "bun:test";
import {
  createL1Cache,
  createSingleFlightGroup,
  fetchWithTimeout,
  getIslandAbortSignal,
  onIslandCleanup,
  singleFlight,
  sweepDisconnectedIslands,
  teardownIsland,
} from "./resilience";

describe("singleFlight", () => {
  test("coalesces concurrent calls on the same key and cleans up after settlement", async () => {
    const sf = createSingleFlightGroup();
    let calls = 0;
    const work = () =>
      sf.run("k1", async () => {
        calls++;
        await Bun.sleep(15);
        return calls * 10;
      });
    const [a, b, c] = await Promise.all([work(), work(), work()]);
    expect(calls).toBe(1);
    expect([a, b, c]).toEqual([10, 10, 10]);
    expect(sf.inFlightCount()).toBe(0);

    // Next call after settlement executes fresh.
    const d = await work();
    expect(calls).toBe(2);
    expect(d).toBe(20);
  });

  test("propagates rejection and clears in-flight slot", async () => {
    let calls = 0;
    const key = `reject-${Date.now()}`;
    const p1 = singleFlight(key, async () => {
      calls++;
      throw new Error("boom");
    });
    const p2 = singleFlight(key, async () => {
      calls++;
      return "should-not-run";
    });
    await expect(p1).rejects.toThrow("boom");
    await expect(p2).rejects.toThrow("boom");
    expect(calls).toBe(1);
    const ok = await singleFlight(key, async () => "recovered");
    expect(ok).toBe("recovered");
  });
});

describe("createL1Cache", () => {
  test("enforces maxEntries LRU, TTL, negative caching, and single-flight getOrLoad", async () => {
    const cache = createL1Cache<string | null>({
      maxEntries: 2,
      ttlMs: 5_000,
      negativeTtlMs: 2_000,
    });
    cache.set("a", "1", { etag: '"e1"' });
    cache.set("b", "2");
    expect(cache.getEntry("a")?.etag).toBe('"e1"'); // touches "a"
    cache.set("c", "3"); // evicts "b"
    expect(cache.get("a")).toBe("1");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("c")).toBe("3");

    // Negative cache stores null when negativeTtlMs > 0
    cache.clear();
    let negCalls = 0;
    const v1 = await cache.getOrLoad("missing", async () => {
      negCalls++;
      return null;
    });
    const v2 = await cache.getOrLoad("missing", async () => {
      negCalls++;
      return "late";
    });
    expect(v1).toBeNull();
    expect(v2).toBeNull();
    expect(negCalls).toBe(1);
  });
});

describe("fetchWithTimeout", () => {
  test("aborts when caller outer signal is already aborted", async () => {
    const ctl = new AbortController();
    ctl.abort("cancelled");
    await expect(
      fetchWithTimeout("http://127.0.0.1:1/never", {
        timeoutMs: 5_000,
        signal: ctl.signal,
      }),
    ).rejects.toThrow();
  });
});

describe("island soft-navigation lifecycle", () => {
  test("aborts signal and invokes cleanups on teardown and disconnect sweep", () => {
    const root = { isConnected: true };
    const signal = getIslandAbortSignal(root);
    expect(signal?.aborted).toBe(false);
    let cleaned = 0;
    onIslandCleanup(root, () => {
      cleaned++;
    });
    // Connected root is not swept.
    expect(sweepDisconnectedIslands()).toBe(0);
    expect(cleaned).toBe(0);

    // Disconnecting root triggers automatic teardown on sweep.
    root.isConnected = false;
    expect(sweepDisconnectedIslands()).toBe(1);
    expect(signal?.aborted).toBe(true);
    expect(cleaned).toBe(1);

    // Explicit teardown is idempotent.
    teardownIsland(root);
    expect(cleaned).toBe(1);
  });
});
