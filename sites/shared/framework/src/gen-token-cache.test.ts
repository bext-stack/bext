// Gen-token cross-isolate cache tests.
import { describe, expect, test } from "bun:test";
import { createGenTokenCache, type GenTokenKv } from "./gen-token-cache";

// A shared in-memory KV that multiple cache instances ("isolates") point at.
function fakeKv() {
  const store = new Map<string, string>();
  let down = false;
  const kv: GenTokenKv = {
    async get(k) {
      return down ? null : store.has(k) ? store.get(k)! : null;
    },
    async set(k, v) {
      if (down) return false;
      store.set(k, v);
      return true;
    },
  };
  return { store, kv, setDown: (v: boolean) => (down = v) };
}

describe("createGenTokenCache", () => {
  test("caches within a scope and re-fetches after TTL", async () => {
    const clock = { ms: 1000 };
    const f = fakeKv();
    const c = createGenTokenCache({ appId: "app", kv: f.kv, ttlMs: 5000, now: () => clock.ms });
    let calls = 0;
    const fetcher = async () => `v${++calls}`;

    expect(await c.read("s", "k", fetcher)).toBe("v1");
    expect(await c.read("s", "k", fetcher)).toBe("v1"); // served from cache
    expect(calls).toBe(1);

    clock.ms += 6000; // past the TTL backstop
    expect(await c.read("s", "k", fetcher)).toBe("v2"); // re-fetched
    expect(calls).toBe(2);
  });

  test("bump invalidates the cache on every isolate (zero stale-after-write)", async () => {
    const f = fakeKv();
    const a = createGenTokenCache({ appId: "app", kv: f.kv });
    const b = createGenTokenCache({ appId: "app", kv: f.kv });
    let calls = 0;
    const fetcher = async () => `v${++calls}`;

    expect(await a.read("s", "k", fetcher)).toBe("v1");
    expect(await a.read("s", "k", fetcher)).toBe("v1"); // isolate A cached
    expect(calls).toBe(1);

    await b.bump("s"); // a WRITE on isolate B bumps the shared generation

    expect(await a.read("s", "k", fetcher)).toBe("v2"); // A sees the new gen → refetch
    expect(calls).toBe(2);
  });

  test("fails open (bypass, no caching) when KV is unavailable", async () => {
    const f = fakeKv();
    f.setDown(true);
    const c = createGenTokenCache({ appId: "app", kv: f.kv });
    let calls = 0;
    const fetcher = async () => `v${++calls}`;

    // KV down → never verifiable → always a live read, never a stale serve.
    expect(await c.read("s", "k", fetcher)).toBe("v1");
    expect(await c.read("s", "k", fetcher)).toBe("v2");
    expect(calls).toBe(2);
  });

  test("bump only drops its own scope", async () => {
    const f = fakeKv();
    const c = createGenTokenCache({ appId: "app", kv: f.kv });
    let x = 0;
    let y = 0;
    await c.read("X", "kx", async () => `x${++x}`);
    await c.read("Y", "ky", async () => `y${++y}`);

    await c.bump("Y"); // only scope Y invalidated

    expect(await c.read("X", "kx", async () => `x${++x}`)).toBe("x1"); // X still cached
    expect(await c.read("Y", "ky", async () => `y${++y}`)).toBe("y2"); // Y refetched
    expect(x).toBe(1);
    expect(y).toBe(2);
  });

  test("never caches undefined or thrown errors", async () => {
    const f = fakeKv();
    const c = createGenTokenCache({ appId: "app", kv: f.kv });

    let u = 0;
    await c.read("s", "ku", async () => {
      u++;
      return undefined;
    });
    await c.read("s", "ku", async () => {
      u++;
      return undefined;
    });
    expect(u).toBe(2); // undefined is not a cacheable answer

    let t = 0;
    const boom = async () => {
      t++;
      throw new Error("boom");
    };
     expect(c.read("s", "kt", boom)).rejects.toThrow("boom");
     expect(c.read("s", "kt", boom)).rejects.toThrow("boom");
    expect(t).toBe(2); // errors are never cached
  });

  test("flush clears all local entries and seen generations", async () => {
    const f = fakeKv();
    const c = createGenTokenCache({ appId: "app", kv: f.kv });
    let calls = 0;
    const fetcher = async () => `v${++calls}`;
    await c.read("s", "k", fetcher);
    c.flush();
    await c.read("s", "k", fetcher); // cache gone → refetch
    expect(calls).toBe(2);
  });
});
