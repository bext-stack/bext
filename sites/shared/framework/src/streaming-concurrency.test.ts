import { test, expect } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";
import { h, type SettledRenderable } from "./jsx";
import { collectRender, renderToStream, renderTree, Suspense } from "./streaming";

// Emulate the request-owner contract supplied by Bext's V8 promise hooks.
// The native HTTP probe also checks these cases through actual V8 workers.
async function withRequestScopes(check: (run: <T>(fn: () => T) => T) => Promise<void>) {
  const storage = new AsyncLocalStorage<object>();
  const globals = globalThis as any;
  const previous = globals.__bextCurrentRequestScope;
  globals.__bextCurrentRequestScope = () => storage.getStore();
  try {
    await check(fn => storage.run({}, fn));
  } finally {
    if (previous === undefined) delete globals.__bextCurrentRequestScope;
    else globals.__bextCurrentRequestScope = previous;
  }
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

test("concurrent renders retain their outer and asynchronously-created nested boundaries", async () => {
  await withRequestScopes(async run => {
    const outputs = await Promise.all(Array.from({ length: 16 }, (_, id) => run(async () => {
      const section = async (index: number): Promise<SettledRenderable> => {
        await delay((id + index) % 5);
        return h("section", { "data-owner": id }, Suspense({
          fallback: "nested pending",
          children: delay(index).then(() => h("b", { "data-owner": id }, "ready")),
        }));
      };
      return collectRender(() => h("main", null, [0, 1, 2].map(index => Suspense({
        fallback: "pending", children: section(index),
      }))), {});
    })));
    for (const [id, html] of outputs.entries()) {
      expect([...html.matchAll(/data-owner="(\d+)"/g)].map(match => Number(match[1]))).toEqual(Array(6).fill(id));
      const placeholders = [...html.matchAll(/bext-suspense data-id="(\d+)"/g)].map(match => match[1]).sort();
      const reveals = [...html.matchAll(/template data-suspense-real="(\d+)"/g)].map(match => match[1]).sort();
      expect(reveals).toEqual(placeholders);
      expect(new Set(placeholders).size).toBe(6);
    }
  });
});

test("a synchronous render cannot reset another request's suspended queue", async () => {
  await withRequestScopes(async run => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const streamed = run(() => collectRender(() => Suspense({
      fallback: "waiting", children: pending.then(() => h("strong", null, "streamed result")),
    }), {}));
    const sync = run(() => renderTree(() => h("p", null, "sync result"), {}));
    expect(sync).toEqual({ html: "<p>sync result</p>" });
    release();
    expect(await streamed).toContain("<strong>streamed result</strong>");
  });
});

test("a ready boundary commits without waiting for its slow sibling", async () => {
  let releaseSlow!: () => void;
  const slow = new Promise<void>(resolve => { releaseSlow = resolve; });
  const iterator = renderToStream(() => h("main", null,
    Suspense({ fallback: "slow loading", children: slow.then(() => h("b", null, "slow-result")) }),
    Suspense({ fallback: "fast loading", children: Promise.resolve(h("b", null, "fast-result")) }),
  ), {})[Symbol.asyncIterator]();
  let firstReveal = "";
  while (!firstReveal.includes("<template")) {
    const chunk = await iterator.next();
    expect(chunk.done).toBe(false);
    firstReveal = chunk.value as string;
  }
  expect(firstReveal).toContain("fast-result");
  expect(firstReveal).toContain("__bextSuspense.swap(2)");
  expect(firstReveal).not.toContain("slow-result");
  releaseSlow();
  let tail = "";
  for (;;) {
    const chunk = await iterator.next();
    if (chunk.done) break;
    tail += chunk.value;
  }
  expect(tail).toContain("slow-result");
});

test("boundary errors propagate and late failures after cancellation stay observed", async () => {
  const failure = new Error("query failed");
  await expect(collectRender(() => Suspense({
    fallback: "waiting", children: Promise.reject(failure),
  }), {})).rejects.toBe(failure);

  let rejectLate!: (error: Error) => void;
  const late = new Promise<string>((_, reject) => { rejectLate = reject; });
  const iterator = renderToStream(() => h("main", null,
    Suspense({ fallback: "loading", children: Promise.resolve(h("b", null, "first")) }),
    Suspense({ fallback: "loading", children: late }),
  ), {})[Symbol.asyncIterator]();
  while (!(await iterator.next()).value?.includes("<template")) {}
  await iterator.return?.();
  rejectLate(new Error("cancelled query"));
  await delay(0);
  expect(await collectRender(() => h("p", null, "next render"), {})).toBe("<p>next render</p>");
});
