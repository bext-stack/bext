import { AsyncLocalStorage } from "node:async_hooks";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { markRenderUncacheable, runRoute } from "./prism-runtime";

// A helper with no request in hand (fallback chrome after a failed load) marks
// only ITS render "vary on all", so the engine keeps that render out of the
// path-keyed ISR cache and the auto loader cache does not store it either.
const storage = new AsyncLocalStorage<object>();
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  const g = globalThis as any;
  g.__bextCacheGet = (a: number, b: number) => store.get(`${a}:${b}`) ?? null;
  g.__bextCacheSet = (a: number, b: number, v: string) => { store.set(`${a}:${b}`, v); };
  g.__bextCurrentRequestScope = () => storage.getStore();
});
afterEach(() => {
  const g = globalThis as any;
  delete g.__bextCacheGet;
  delete g.__bextCacheSet;
  delete g.__bextCurrentRequestScope;
});

const envelope = (path: string) => ({ request: { method: "GET", url: `https://mag.test${path}`, headers: {} }, params: {}, searchParams: {} }) as any;
const Page = (props: any) => `<p>${props.data.v}</p>`;
const gate = () => { let open!: () => void; const p = new Promise<void>((r) => (open = r)); return { p, open }; };

test("outside a render it is a no-op", () => {
  expect(markRenderUncacheable()).toBe(false);
});

test("only the render that marked itself is reported as varying on all headers", async () => {
  const g1 = gate();
  const fallback = async () => { await g1.p; markRenderUncacheable(); return { v: "fallback" }; };
  const normal = async () => ({ v: "live" });
  const a = storage.run({}, () => runRoute({ Page, layouts: [], loader: fallback, envelope: envelope("/a") } as any));
  const b = storage.run({}, () => runRoute({ Page, layouts: [], loader: normal, envelope: envelope("/b") } as any));
  const rb = await b;
  g1.open();
  const ra = await a;
  expect((ra as any).__varyHdrs).toBe("*");
  expect((rb as any).__varyHdrs).toEqual([]);
});

test("a marked render's loader result is not stored in the auto loader cache", async () => {
  let calls = 0;
  const loader = async () => { calls++; markRenderUncacheable(); return { v: "fallback" }; };
  for (let i = 0; i < 2; i++) await storage.run({}, () => runRoute({ Page, layouts: [], loader, envelope: envelope("/c") } as any));
  expect(calls).toBe(2);
});

test("a second copy of the runtime (shared context: one per route) sees the first copy's renders", async () => {
  // Simulate another route bundle's inlined runtime overwriting the global hook.
  const fresh = await import("./prism-runtime?copy=" + Date.now());
  const g1 = gate();
  const loader = async () => { await g1.p; return { v: "x" }; };
  let marked: boolean | undefined;
  const a = storage.run({}, () => runRoute({ Page, layouts: [], loader: async (args: any) => { const r = await loader(); marked = (fresh as any).markRenderUncacheable(); return r; }, envelope: envelope("/d") } as any));
  g1.open();
  const ra = await a;
  expect(marked).toBe(true);
  expect((ra as any).__varyHdrs).toBe("*");
});
