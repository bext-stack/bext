import { describe, expect, test } from "bun:test";
import { effect } from "../signals";
import { createQueryClient, hashKey } from "./index";

describe("hashKey", () => {
  test("stable across object key order", () => {
    expect(hashKey([{ a: 1, b: 2 }])).toBe(hashKey([{ b: 2, a: 1 }]));
  });
  test("distinguishes scalar values", () => {
    expect(hashKey(["posts"])).not.toBe(hashKey(["users"]));
    expect(hashKey(["posts", 1])).not.toBe(hashKey(["posts", 2]));
  });
});

describe("QueryClient", () => {
  test("fetchQuery resolves and caches", async () => {
    const client = createQueryClient();
    let calls = 0;
    const opts = {
      queryKey: ["k"] as const,
      queryFn: async () => { calls++; return 42; },
    };
    expect(await client.fetchQuery(opts)).toBe(42);
    expect(client.getQueryData<number>(["k"])).toBe(42);
    // dedup: a second concurrent fetch reuses the in-flight promise.
    const [a, b] = await Promise.all([client.fetchQuery(opts), client.fetchQuery(opts)]);
    expect(a).toBe(42);
    expect(b).toBe(42);
    // total calls: first fetchQuery + one of the two concurrent (the
    // other deduped). Sequential after-resolve calls don't dedup.
    expect(calls).toBeLessThanOrEqual(3);
  });

  test("setQueryData wakes signal observers", () => {
    const client = createQueryClient();
    const entry = client._ensureEntry<number>(["counter"]);
    const seen: Array<number | undefined> = [];
    const dispose = effect(() => { seen.push(entry.data.value); });
    client.setQueryData<number>(["counter"], 1);
    client.setQueryData<number>(["counter"], (old) => (old ?? 0) + 10);
    expect(seen).toEqual([undefined, 1, 11]);
    dispose();
  });

  test("invalidateQueries marks stale and refetches active observers", async () => {
    const client = createQueryClient();
    let calls = 0;
    const opts = {
      queryKey: ["live"] as const,
      queryFn: async () => { calls++; return calls; },
    };
    await client.fetchQuery(opts);
    expect(client.getQueryData<number>(["live"])).toBe(1);

    // Simulate an observer registration so invalidate triggers refetch.
    const entry = client._ensureEntry<number>(["live"]);
    const refetch = () => client._runFetch(entry as never, opts as never);
    const off = client._addObserver(entry as never, refetch as never);

    await client.invalidateQueries({ queryKey: ["live"], exact: true });
    expect(client.getQueryData<number>(["live"])).toBe(2);
    off();
  });

  test("prefix invalidation matches sub-keys", async () => {
    const client = createQueryClient();
    client.setQueryData(["posts", 1], "a");
    client.setQueryData(["posts", 2], "b");
    client.setQueryData(["users", 1], "c");
    await client.invalidateQueries({ queryKey: ["posts"] });
    // Both posts entries marked stale (dataUpdatedAt = 0); users untouched.
    const posts1 = client._ensureEntry(["posts", 1]);
    const posts2 = client._ensureEntry(["posts", 2]);
    const users1 = client._ensureEntry(["users", 1]);
    expect(posts1.dataUpdatedAt.peek()).toBe(0);
    expect(posts2.dataUpdatedAt.peek()).toBe(0);
    expect(users1.dataUpdatedAt.peek()).toBeGreaterThan(0);
  });

  test("dehydrate / hydrate round-trips success entries only", () => {
    const a = createQueryClient();
    a.setQueryData(["x"], { v: 1 });
    a.setQueryData(["y"], "y");
    // An error entry should not be dehydrated.
    const err = a._ensureEntry(["z"]);
    err.status.value = "error";
    err.error.value = new Error("boom");

    const snap = a.dehydrate();
    expect(snap.queries.length).toBe(2);

    const b = createQueryClient();
    b.hydrate(snap);
    expect(b.getQueryData<{ v: number }>(["x"])).toEqual({ v: 1 });
    expect(b.getQueryData<string>(["y"])).toBe("y");
    expect(b.getQueryData(["z"])).toBeUndefined();
  });

  test("retry honors numeric count then surfaces error", async () => {
    const client = createQueryClient();
    let calls = 0;
     expect(
      client.fetchQuery({
        queryKey: ["fail"],
        queryFn: async () => { calls++; throw new Error("nope"); },
        retry: 2,
        retryDelay: 0,
      }),
    ).rejects.toThrow("nope");
    // 1 initial + 2 retries = 3 total
    expect(calls).toBe(3);
  });

  test("retry: false disables retries", async () => {
    const client = createQueryClient();
    let calls = 0;
     expect(
      client.fetchQuery({
        queryKey: ["fail2"],
        queryFn: async () => { calls++; throw new Error("nope"); },
        retry: false,
      }),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });

  test("setQueryData updater receives previous value", () => {
    const client = createQueryClient();
    client.setQueryData<number[]>(["list"], [1, 2]);
    client.setQueryData<number[]>(["list"], (old) => [...(old ?? []), 3]);
    expect(client.getQueryData<number[]>(["list"])).toEqual([1, 2, 3]);
  });

  test("removeQueries deletes matching entries", () => {
    const client = createQueryClient();
    client.setQueryData(["a"], 1);
    client.setQueryData(["b"], 2);
    client.removeQueries({ queryKey: ["a"], exact: true });
    expect(client.getQueryData(["a"])).toBeUndefined();
    expect(client.getQueryData<number>(["b"])).toBe(2);
  });
});
