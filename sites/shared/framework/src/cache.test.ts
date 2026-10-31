import { afterEach, expect, test } from "bun:test";
import { ISR } from "./cache";
import { isSafe } from "./jsx";
afterEach(() => { delete globalThis.__bextIsrFragmentLookup; delete globalThis.__bextIsrFragmentStore; });

test("native cache hit skips the lazy renderer and keeps JSX synchronous", () => {
  let calls = 0;
  const entries = new Map<string, string>();
  globalThis.__bextIsrFragmentLookup = (key, path) => entries.get(path + key) ?? null;
  globalThis.__bextIsrFragmentStore = (key, path, html) => { entries.set(path + key, html); };
  const props = { cacheKey: "scope-a", routePath: "/shared", children: () => { calls++; return "<b>Ready</b>"; } };
  const first = ISR(props), second = ISR(props);
  expect(isSafe(first)).toBe(true); expect(isSafe(second)).toBe(true);
  expect(String(second)).toBe("<b>Ready</b>"); expect(calls).toBe(1);
  ISR({ ...props, cacheKey: "scope-b" }); ISR({ ...props, routePath: "/other" });
  expect(calls).toBe(3);
});

test("async fragments only store successful resolved HTML", async () => {
  const stored: string[] = [];
  globalThis.__bextIsrFragmentStore = (_key, _path, html) => { stored.push(html); };
  expect(String(await ISR({ cacheKey: "async", children: async () => "<p>Async</p>" }))).toBe("<p>Async</p>");
  await expect(ISR({ cacheKey: "failure", children: async () => { throw new Error("failed"); } })).rejects.toThrow("failed");
  expect(stored).toEqual(["<p>Async</p>"]);
});

test("absent or failing bridges render normally; an empty key bypasses caching", () => {
  const props = { cacheKey: "fallback", children: () => "<p>Live</p>" };
  expect(String(ISR(props))).toBe("<p>Live</p>");
  let reads = 0, writes = 0;
  globalThis.__bextIsrFragmentLookup = () => { reads++; throw new Error("offline"); };
  globalThis.__bextIsrFragmentStore = () => { writes++; throw new Error("offline"); };
  expect(String(ISR(props))).toBe("<p>Live</p>");
  expect(String(ISR({ ...props, cacheKey: "" }))).toBe("<p>Live</p>");
  expect(reads).toBe(1); expect(writes).toBe(1);
});
