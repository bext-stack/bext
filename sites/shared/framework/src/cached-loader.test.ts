import { afterEach, beforeEach, expect, test } from "bun:test";
import { join } from "node:path";
import { cachedLoader } from "./cached-loader";
import { findCachedLoaderViolations, loadBaseline, newFindings, scanRepo } from "../tools/check-cached-loader";

const g = globalThis as any;
let store: Map<string, string>;
// `collide` maps every key to one slot, like two keys whose 64-bit hashes are equal.
let collide = false;
beforeEach(() => {
  store = new Map();
  collide = false;
  g.__bextCacheGet = (hi: number, lo: number) => store.get(collide ? "x" : `${hi}:${lo}`) ?? null;
  g.__bextCacheSet = (hi: number, lo: number, json: string) => { store.set(collide ? "x" : `${hi}:${lo}`, json); };
});
afterEach(() => { delete g.__bextCacheGet; delete g.__bextCacheSet; });

const req = (path: string) => ({ request: new Request("https://shop.example" + path) });

test("a repeat render is served from the cache", async () => {
  let runs = 0;
  const load = cachedLoader({ ttl: 60 }, async () => ({ n: ++runs }));
  expect(await load(req("/a"))).toEqual({ n: 1 });
  expect(await load(req("/a"))).toEqual({ n: 1 });
  expect(runs).toBe(1);
});

test("two keys sharing a hash slot never serve each other's data", async () => {
  collide = true;
  const load = cachedLoader({ ttl: 60 }, async ({ request }: { request: Request }) => ({ path: new URL(request.url).pathname }));
  expect(await load(req("/page-a"))).toEqual({ path: "/page-a" });
  // Same slot, other key: a miss, recomputed, not /page-a's data.
  expect(await load(req("/page-b"))).toEqual({ path: "/page-b" });
  expect(await load(req("/page-b"))).toEqual({ path: "/page-b" });
});

test("an entry in the old bare format is a miss", async () => {
  collide = true;
  store.set("x", JSON.stringify({ path: "/stale" }));
  const load = cachedLoader({ ttl: 60 }, async () => ({ path: "/fresh" }));
  expect(await load(req("/fresh"))).toEqual({ path: "/fresh" });
  expect(JSON.parse(store.get("x")!)).toMatchObject({ __bextLc: 1, v: { path: "/fresh" } });
});

test("the check refuses per-user and per-tenant loaders", () => {
  const perUser = `
    import { cachedLoader } from "@bext-stack/framework";
    async function load({ request }) { const s = await getSession(request); return { name: s.user }; }
    export const loader = cachedLoader({ ttl: 60 }, load);`;
  expect(findCachedLoaderViolations("a.ts", perUser).map(f => f.signal)).toContain("session");
  const cookie = `export const loader = cachedLoader({}, async ({ request }) => ({ c: request.headers.get("cookie") }));`;
  expect(findCachedLoaderViolations("b.ts", cookie).map(f => f.signal)).toEqual(["cookie"]);
  const tenant = `
    const rows = (t: string) => db.list(t);
    const inner = async (args) => rows(args.tenantId);
    export const loader = cachedLoader({ vary: () => "" }, (a) => inner(a));`;
  expect(findCachedLoaderViolations("c.ts", tenant)).toMatchObject([{ kind: "tenant", signal: "tenant" }]);
});

test("the check passes public loaders and ignores comments", () => {
  const ok = `
    // Not per user: no session here.
    const cached = cachedLoader<{ request: Request }, Data>({ ttl: 60, tags: ["projects"] }, async (): Promise<Data> => ({ projects: await getProjects() }));`;
  expect(findCachedLoaderViolations("d.ts", ok)).toEqual([]);
});

test("no cachedLoader in this checkout wraps a per-user or per-tenant loader beyond the baseline", () => {
  const root = join(import.meta.dir, "../../../..");
  const fresh = newFindings(scanRepo(root), loadBaseline());
  expect(fresh).toEqual([]);
});
