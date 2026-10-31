import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { HTMLElement as HappyHTMLElement } from "happy-dom";
import { clientRuntimeBody } from "./client";

test("opt-in fragment navigation retains chrome CSS and emits one completed navigation", async () => {
  const win = new Window({ url: "https://example.test/a" });
  (win as any).SyntaxError ||= SyntaxError;
  const doc = win.document;
  doc.write('<!doctype html><html data-bext-shell="same"><head><style data-bext-css>.chrome{color:red}</style></head><body><aside class="chrome">Persistent</aside><main><a id="go" href="/b">Go</a></main></body></html>');
  let headers: any;
  let navigated = 0;
  doc.addEventListener("bext:navigated", () => navigated++);
  const fetch = async (_: any, options: any) => {
    headers = options.headers;
    return { ok: true, redirected: false, body: null, text: async () => '<html data-bext-shell="same"><head><title>New</title><style data-bext-css>.page{color:blue}</style></head><body><main><p class="page">Ready</p></main></body></html>' };
  };
  new Function("document", "window", "location", "history", "fetch", "DOMParser", "CustomEvent", clientRuntimeBody({ navigation: true, viewTransitions: false }))(
    doc, win, win.location, win.history, fetch, win.DOMParser, win.CustomEvent,
  );
  const prior = navigated;
  (doc.getElementById("go") as HappyHTMLElement).click();
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
  expect(headers["X-Bext-Shell"]).toBe("same");
  expect(doc.querySelector("style[data-bext-shell-css]")?.textContent).toBe(".chrome{color:red}");
  expect(doc.querySelector("style[data-bext-css]")?.textContent).toBe(".page{color:blue}");
  expect(doc.querySelector("main")?.textContent).toBe("Ready");
  expect(doc.querySelector("aside")?.textContent).toBe("Persistent");
  expect(navigated - prior).toBe(1);
});

test("retained chrome CSS stays before the next route's CSS when the old route CSS trailed <head>", async () => {
  const win = new Window({ url: "https://example.test/a" });
  (win as any).SyntaxError ||= SyntaxError;
  const doc = win.document;
  doc.write('<!doctype html><html data-bext-shell="same"><head><style id="base">.base{}</style><style data-bext-css>.hidden{display:none}</style><style data-bext-css>.grid-cols-2{}</style></head><body><main><a id="go" href="/b">Go</a></main></body></html>');
  const fetch = async () => ({ ok: true, redirected: false, body: null, text: async () => '<html data-bext-shell="same"><head><style data-bext-css>@media(min-width:768px){.md\\:block{display:block}}</style></head><body><main>Ready</main></body></html>' });
  new Function("document", "window", "location", "history", "fetch", "DOMParser", "CustomEvent", clientRuntimeBody({ navigation: true, viewTransitions: false }))(
    doc, win, win.location, win.history, fetch, win.DOMParser, win.CustomEvent,
  );
  (doc.getElementById("go") as HappyHTMLElement).click();
  for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
  const order = [...doc.head.querySelectorAll("style")].map((s: any) => s.id || (s.hasAttribute("data-bext-shell-css") ? "shell" : s.hasAttribute("data-bext-css") ? "route" : "?"));
  expect(order).toEqual(["shell", "shell", "route", "base"]);
});

function hoverFixture(fetcher: (path: string, options: any) => Promise<any>, shell = "same") {
  const win = new Window({ url: "https://example.test/a" });
  (win as any).SyntaxError ||= SyntaxError;
  const doc = win.document;
  doc.write('<html' + (shell ? ' data-bext-shell="' + shell + '"' : '') + '><head></head><body><aside>Persistent</aside><main><a id="go" href="/b">Go</a></main></body></html>');
  let now = 100;
  let nextTimer = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const advance = (ms: number) => {
    const until = now + ms;
    while (true) {
      const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]); now = next[1].at; next[1].fn();
    }
    now = until;
  };
  new Function("document", "window", "location", "history", "fetch", "DOMParser", "CustomEvent", "setTimeout", "clearTimeout", "Date", clientRuntimeBody({ navigation: true, viewTransitions: false }))(
    doc, win, win.location, win.history, fetcher, win.DOMParser, win.CustomEvent,
    (fn: () => void, ms: number) => { const id = ++nextTimer; timers.set(id, { at: now + ms, fn }); return id; },
    (id: number) => timers.delete(id), { now: () => now },
  );
  return { win, doc, advance, hover: (path = "/b") => {
    const a = doc.getElementById("go")!;
    a.setAttribute("href", path);
    a.dispatchEvent(new win.MouseEvent("mouseover", { bubbles: true }));
    advance(65);
  } };
}
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const readyResponse = () => ({ ok: true, redirected: false, body: null, text: async () => '<html data-bext-shell="same"><body><main>Ready</main></body></html>' });

test("hover and an immediate click share one shell partial, including the in-flight request", async () => {
  const requests: any[] = [];
  let release!: (response: any) => void;
  const f = hoverFixture((path, options) => { requests.push({ path, ...options }); return new Promise(resolve => { release = resolve; }); });
  f.hover(); f.hover(); (f.doc.getElementById("go") as HappyHTMLElement).click();
  expect(requests).toHaveLength(1);
  expect(requests[0].headers).toEqual({ "X-Bext-Nav": "1", "X-Bext-Shell": "same" });
  expect(requests[0].cache).toBe("no-store");
  expect(f.doc.querySelector('link[rel="prefetch"]')).toBeNull();
  release(readyResponse()); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Ready");
  expect(f.doc.querySelector("aside")!.textContent).toBe("Persistent");
});

test("prefetched streaming responses paint the shell before the slow tail completes", async () => {
  let release!: () => void;
  let reads = 0;
  const encoder = new TextEncoder();
  const response = { ok: true, redirected: false, text: () => { throw new Error("Must not buffer"); }, body: { getReader: () => ({ read: () => {
    reads++;
    if (reads === 1) return Promise.resolve({ value: encoder.encode('<html data-bext-shell="same"><body><main>Early content</main><!--bext-shell-end-->'), done: false });
    return new Promise(resolve => { release = () => resolve({ done: true }); });
  } }) } };
  const f = hoverFixture(async () => response);
  f.hover(); await settle(); (f.doc.getElementById("go") as HappyHTMLElement).click(); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Early content");
  expect(reads).toBe(2);
  release(); await settle();
});

test("repeated clicks consume a prefetched response body only once", async () => {
  let readers = 0;
  const encoder = new TextEncoder();
  const f = hoverFixture(async () => ({ ok: true, redirected: false, body: { getReader: () => {
    if (++readers > 1) throw new Error("Response body already locked");
    let done = false;
    return { read: async () => {
      if (done) return { done: true };
      done = true;
      return { done: false, value: encoder.encode('<html data-bext-shell="same"><body><main>Ready</main></body></html>') };
    } };
  } } }));
  let navigated = 0;
  f.doc.addEventListener("bext:navigated", () => navigated++);
  f.hover();
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(readers).toBe(1);
  expect(navigated).toBe(1);
  expect(f.doc.querySelector("main")!.textContent).toBe("Ready");
});

test("redirected hover responses do not navigate or cache a login page", async () => {
  let calls = 0;
  const f = hoverFixture(async () => { calls++; return calls === 1 ? { ok: true, redirected: true, url: "https://example.test/login" } : readyResponse(); });
  f.hover(); await settle();
  expect(f.win.location.pathname).toBe("/a");
  (f.doc.getElementById("go") as HappyHTMLElement).click(); await settle();
  expect(calls).toBe(2);
  expect(f.doc.querySelector("main")!.textContent).toBe("Ready");
});

test("speculative results expire, follow shell identity and clear after form submission", async () => {
  let calls = 0;
  const f = hoverFixture(async () => { calls++; return readyResponse(); });
  f.hover(); await settle();
  f.advance(10001); f.hover(); await settle();
  expect(calls).toBe(2);
  f.doc.documentElement.setAttribute("data-bext-shell", "other-user"); f.hover(); await settle();
  expect(calls).toBe(3);
  f.doc.dispatchEvent(new f.win.Event("submit")); f.hover(); await settle();
  expect(calls).toBe(4);
});

test("prefetch remains bounded and non-shell documents keep native document prefetch", async () => {
  let calls = 0;
  const f = hoverFixture(async () => { calls++; return readyResponse(); });
  for (let i = 0; i < 20; i++) f.hover("/page-" + i);
  await settle(); expect(calls).toBe(1);
  const plain = hoverFixture(async () => { throw new Error("Generic page must use document prefetch"); }, "");
  plain.hover();
  expect(plain.doc.querySelector('link[rel="prefetch"]')?.getAttribute("href")).toBe("/b");
});

test("unused prefetches abort at expiry and release even a late response body", async () => {
  let resolve!: (response: any) => void, signal!: AbortSignal, cancelled = false;
  const f = hoverFixture((_path, options) => { signal = options.signal; return new Promise(r => { resolve = r; }); });
  f.hover(); f.advance(10001);
  expect(signal.aborted).toBe(true);
  resolve({ ...readyResponse(), body: { cancel: async () => { cancelled = true; } } }); await settle();
  expect(cancelled).toBe(true);
});

test("navigation cancels an unrelated prefetch and starts its destination immediately", async () => {
  const requests: { signal: AbortSignal; resolve: (r: any) => void }[] = [];
  const f = hoverFixture((_path, options) => new Promise(resolve => requests.push({ signal: options.signal, resolve })));
  f.hover("/b"); f.hover("/c"); (f.doc.getElementById("go") as HappyHTMLElement).click();
  expect(requests).toHaveLength(2);
  expect(requests[0].signal.aborted).toBe(true);
  expect(requests[1].signal.aborted).toBe(false);
  f.advance(10001);
  expect(requests[1].signal.aborted).toBe(false);
  requests[1].resolve(readyResponse()); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Ready");
});

test("hovering other sections cannot compete with an active navigation", async () => {
  const requests: { path: string; resolve: (r: any) => void }[] = [];
  const f = hoverFixture(path => new Promise(resolve => requests.push({ path, resolve })));
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  for (let i = 0; i < 20; i++) f.hover("/section-" + i);
  expect(requests.map(r => r.path)).toEqual(["/b"]);
  f.doc.getElementById("go")!.setAttribute("href", "/c");
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  expect(requests.map(r => r.path)).toEqual(["/b", "/c"]);
  requests[1].resolve(readyResponse()); await settle();
  f.doc.querySelector("aside")!.insertAdjacentHTML("beforeend", '<a id="go" href="/d">Next</a>');
  f.hover("/d");
  expect(requests.map(r => r.path)).toEqual(["/b", "/c", "/d"]);
  requests[0].resolve(readyResponse()); requests[2].resolve(readyResponse()); await settle();
});

test("hovering the current page or an active destination never starts another render", async () => {
  let calls = 0, finish!: (r: any) => void;
  const f = hoverFixture(() => { calls++; return new Promise(resolve => { finish = resolve; }); });
  f.hover("/a"); expect(calls).toBe(0);
  f.doc.getElementById("go")!.setAttribute("href", "/b");
  (f.doc.getElementById("go") as HappyHTMLElement).click(); f.hover("/b"); expect(calls).toBe(1);
  finish(readyResponse()); await settle();
  f.doc.querySelector("aside")!.insertAdjacentHTML("beforeend", '<a id="go" href="/b">Current</a>');
  f.hover("/b"); expect(calls).toBe(1);
});

test("navigation leaves the browser in charge of canceling an unfinished initial HTML stream", async () => {
  let calls = 0, preventedByRuntime: boolean | undefined;
  const f = hoverFixture(async () => { calls++; return readyResponse(); });
  (f.win as any).__bextSuspense = { swap() {} };
  let ready = "loading";
  Object.defineProperty(f.doc, "readyState", { get: () => ready });
  f.doc.addEventListener("click", e => {
    preventedByRuntime = e.defaultPrevented;
    e.preventDefault(); // Stop the test browser's default document navigation.
  });
  f.hover(); (f.doc.getElementById("go") as HappyHTMLElement).click(); await settle();
  expect(calls).toBe(0);
  expect(preventedByRuntime).toBe(false);
  ready = "interactive";
  (f.doc.getElementById("go") as HappyHTMLElement).click(); await settle();
  expect(calls).toBe(1);
  expect(preventedByRuntime).toBe(true);
  expect(f.doc.querySelector("main")!.textContent).toBe("Ready");
});
