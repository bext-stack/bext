import { afterEach, beforeEach, expect, test } from "bun:test";
import { routeOptsOutOfLoaderCache, runRoute } from "./prism-runtime";

// Process-wide cache host functions the auto loader cache reads through.
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  const g = globalThis as any;
  g.__bextCacheGet = (a: number, b: number) => store.get(`${a}:${b}`) ?? null;
  g.__bextCacheSet = (a: number, b: number, v: string) => {
    store.set(`${a}:${b}`, v);
  };
});
afterEach(() => {
  const g = globalThis as any;
  delete g.__bextCacheGet;
  delete g.__bextCacheSet;
});

function envelope(path: string) {
  return {
    request: { method: "GET", url: `https://shop.test${path}`, headers: {} },
    params: { ref: "GTO-1" },
    searchParams: {},
  } as any;
}

async function renderTwice(extra: Record<string, unknown>, path: string): Promise<number> {
  let calls = 0;
  const loader = async () => {
    calls++;
    return { status: `v${calls}` };
  };
  const Page = (props: any) => `<p>${props.data.status}</p>`;
  for (let i = 0; i < 2; i++) {
    await runRoute({ Page, layouts: [], loader, envelope: envelope(path), ...extra } as any);
  }
  return calls;
}

test("a default route's anonymous GET loader is served from the auto cache", async () => {
  expect(await renderTwice({}, "/commandes/GTO-1?t=a")).toBe(1);
});

test("force-dynamic and revalidate 0/false routes run their loader on every request", async () => {
  expect(await renderTwice({ dynamic: "force-dynamic" }, "/commandes/GTO-1?t=b")).toBe(2);
  expect(await renderTwice({ revalidate: false }, "/commandes/GTO-1?t=c")).toBe(2);
  expect(await renderTwice({ revalidate: 0 }, "/commandes/GTO-1?t=d")).toBe(2);
});

test("other declarations keep the cache", async () => {
  expect(await renderTwice({ dynamic: "force-static" }, "/p?e=1")).toBe(1);
  expect(await renderTwice({ dynamic: "auto", revalidate: 60 }, "/p?e=2")).toBe(1);
  expect(routeOptsOutOfLoaderCache(undefined, undefined)).toBe(false);
});
