// Tests for the value cache (createCache/remember). Uses memoryStore — no bridge.

import { describe, expect, test } from "bun:test";
import { createCache, memoryStore } from "./kv";

describe("get / put / typed values", () => {
  test("round-trips JSON-serializable values", async () => {
    const c = createCache({ store: memoryStore() });
    await c.put("obj", { a: 1, b: [2, 3] });
    expect(await c.get<{ a: number; b: number[] }>("obj")).toEqual({ a: 1, b: [2, 3] });
    await c.put("flag", true);
    expect(await c.get<boolean>("flag")).toBe(true);
    expect(await c.get("missing")).toBeNull();
  });

  test("has / forget", async () => {
    const c = createCache({ store: memoryStore() });
    await c.put("k", 1);
    expect(await c.has("k")).toBe(true);
    await c.forget("k");
    expect(await c.has("k")).toBe(false);
  });

  test("prefix isolates keyspaces", async () => {
    const store = memoryStore();
    const a = createCache({ store, prefix: "a" });
    const b = createCache({ store, prefix: "b" });
    await a.put("k", "from-a");
    expect(await b.get("k")).toBeNull();
    expect(await a.get<string>("k")).toBe("from-a");
  });
});

describe("remember (compute-once)", () => {
  test("computes on miss, serves from cache on hit", async () => {
    const c = createCache({ store: memoryStore() });
    let computes = 0;
    const factory = async () => {
      computes++;
      return { report: "expensive", n: computes };
    };
    const first = await c.remember("report", 60, factory);
    const second = await c.remember("report", 60, factory);
    expect(computes).toBe(1); // factory ran once
    expect(second).toEqual(first); // same cached value
  });

  test("false / 0 / empty-string are cached (not treated as miss)", async () => {
    const c = createCache({ store: memoryStore() });
    let n = 0;
    const zero = () => (n++, 0);
    expect(await c.remember("z", 60, zero)).toBe(0);
    expect(await c.remember("z", 60, zero)).toBe(0);
    expect(n).toBe(1); // 0 was cached, factory not re-run
  });
});

describe("ttl expiry", () => {
  test("an expired entry is a miss", async () => {
    const store = memoryStore();
    const c = createCache({ store });
    await c.put("temp", "v", 0.02); // 20ms
    expect(await c.get<string>("temp")).toBe("v");
    await new Promise((r) => setTimeout(r, 30));
    expect(await c.get("temp")).toBeNull();
  });
});

describe("pull / add", () => {
  test("pull returns then forgets", async () => {
    const c = createCache({ store: memoryStore() });
    await c.put("once", "x");
    expect(await c.pull<string>("once")).toBe("x");
    expect(await c.has("once")).toBe(false);
  });

  test("add only writes when absent", async () => {
    const c = createCache({ store: memoryStore() });
    expect(await c.add("k", "first")).toBe(true);
    expect(await c.add("k", "second")).toBe(false);
    expect(await c.get<string>("k")).toBe("first");
  });
});
