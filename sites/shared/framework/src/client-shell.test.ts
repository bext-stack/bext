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
  f.advance(15001); f.hover(); await settle();
  expect(calls).toBe(2);
  f.doc.documentElement.setAttribute("data-bext-shell", "other-user"); f.hover(); await settle();
  expect(calls).toBe(3);
  f.doc.dispatchEvent(new f.win.Event("submit")); f.hover(); await settle();
  expect(calls).toBe(4);
});

test("prefetch remains bounded and non-shell documents keep native document prefetch", async () => {
  const requests: { path: string; signal: AbortSignal }[] = [];
  const f = hoverFixture((path, options) => {
    requests.push({ path, signal: options.signal });
    return new Promise(() => {});
  });
  for (let i = 0; i < 20; i++) f.hover("/page-" + i);
  await settle();
  expect(requests).toHaveLength(20);
  // Rapid sweep caps concurrent in-flight prefetches at 2 by aborting the oldest in-flight ones.
  expect(requests.filter(r => !r.signal.aborted).map(r => r.path)).toEqual(["/page-18", "/page-19"]);
  expect(requests.slice(0, 18).every(r => r.signal.aborted)).toBe(true);
  const plain = hoverFixture(async () => { throw new Error("Generic page must use document prefetch"); }, "");
  plain.hover();
  expect(plain.doc.querySelector('link[rel="prefetch"]')?.getAttribute("href")).toBe("/b");
});

test("unused prefetches abort at expiry and release even a late response body", async () => {
  let resolve!: (response: any) => void, signal!: AbortSignal, cancelled = false;
  const f = hoverFixture((_path, options) => { signal = options.signal; return new Promise(r => { resolve = r; }); });
  f.hover(); f.advance(10000);
  expect(signal.aborted).toBe(false);
  f.advance(5001);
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

test("soft navigation preloads and awaits static stylesheets before swapping, then reuses them on revisit", async () => {
  let step = 0;
  const f = hoverFixture(async (path) => {
    step++;
    if (path === "/b") {
      return {
        ok: true, redirected: false, body: null,
        text: async () =>
          '<html data-bext-shell="same"><head>' +
          '<link rel="stylesheet" href="/_bext/manage/head-only.abc.css" data-mng-static-style="head-only">' +
          '</head><body><main>' +
          '<link rel="stylesheet" href="/_bext/manage/hub-org.123.css" data-mng-static-style="hub-org">' +
          '<link rel="stylesheet" href="https://evil.example/ext.css" data-mng-static-style="ext">' +
          '<link rel="stylesheet" href="//evil.example/proto.css" data-mng-static-style="proto">' +
          '<p>Page B</p><a id="go-c" href="/c">C</a></main></body></html>',
      };
    }
    return {
      ok: true, redirected: false, body: null,
      text: async () =>
        '<html data-bext-shell="same"><body><main>' +
        '<link rel="stylesheet" href="/_bext/manage/hub-org.123.css" data-mng-static-style="hub-org">' +
        '<p>Page C</p></main></body></html>',
    };
  });

  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  // Stylesheets appended to <head>, swap waits until both load.
  expect(f.doc.querySelector("main")!.textContent).toBe("Go");
  const headLinks = [...f.doc.head.querySelectorAll('link[rel="stylesheet"][data-mng-static-style]')];
  expect(headLinks.map(l => l.getAttribute("href"))).toEqual([
    "/_bext/manage/head-only.abc.css",
    "/_bext/manage/hub-org.123.css",
  ]);
  headLinks[0].dispatchEvent(new f.win.Event("load"));
  await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Go");
  headLinks[1].dispatchEvent(new f.win.Event("load"));
  await settle();
  expect(f.doc.querySelector("main p")!.textContent).toBe("Page B");
  // Local static stylesheet link removed from <main>, non-local ignored in <head>.
  expect(f.doc.querySelector('main link[href="/_bext/manage/hub-org.123.css"]')).toBeNull();
  expect(f.doc.head.querySelector('link[href*="evil.example"]')).toBeNull();

  // Revisit with an already-loaded stylesheet swaps immediately with no duplicate <link>.
  (f.doc.getElementById("go-c") as HappyHTMLElement).click();
  await settle();
  expect(step).toBe(2);
  expect(f.doc.querySelector("main p")!.textContent).toBe("Page C");
  expect(f.doc.querySelector('main link[data-mng-static-style]')).toBeNull();
  expect(f.doc.head.querySelectorAll('link[href="/_bext/manage/hub-org.123.css"]')).toHaveLength(1);
});

test("static stylesheet preload times out cleanly and respects navigation cancellation", async () => {
  const f = hoverFixture(async (path) => ({
    ok: true, redirected: false, body: null,
    text: async () => path === "/slow"
      ? '<html data-bext-shell="same"><body><main><link rel="stylesheet" href="/_bext/manage/slow.1.css" data-mng-static-style="slow"><p>Slow</p></main></body></html>'
      : '<html data-bext-shell="same"><body><main><p>Fast</p></main></body></html>',
  }));
  f.doc.getElementById("go")!.setAttribute("href", "/slow");
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Go");
  // Start a newer navigation before the slow stylesheet loads.
  f.doc.getElementById("go")!.setAttribute("href", "/fast");
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(f.doc.querySelector("main p")!.textContent).toBe("Fast");
  // When the slow stylesheet eventually loads, the cancelled navigation must not overwrite /fast.
  f.doc.head.querySelector('link[href="/_bext/manage/slow.1.css"]')!.dispatchEvent(new f.win.Event("load"));
  await settle();
  expect(f.doc.querySelector("main p")!.textContent).toBe("Fast");

  // Timeout fallback (2000ms) prevents hanging if a stylesheet never fires load/error.
  const f2 = hoverFixture(async () => ({
    ok: true, redirected: false, body: null,
    text: async () => '<html data-bext-shell="same"><body><main><link rel="stylesheet" href="/_bext/manage/hung.1.css" data-mng-static-style="hung"><p>Recovered</p></main></body></html>',
  }));
  (f2.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(f2.doc.querySelector("main")!.textContent).toBe("Go");
  f2.advance(2000);
  await settle();
  expect(f2.doc.querySelector("main p")!.textContent).toBe("Recovered");
});

test("streaming soft navigation waits for static stylesheet before swapping and applying suspense reveals", async () => {
  const encoder = new TextEncoder();
  let reads = 0;
  const f = hoverFixture(async () => ({
    ok: true, redirected: false,
    body: {
      getReader: () => ({
        read: async () => {
          reads++;
          if (reads === 1) {
            return {
              done: false,
              value: encoder.encode(
                '<html data-bext-shell="same"><body><main>' +
                '<link rel="stylesheet" href="/_bext/manage/stream.1.css" data-mng-static-style="stream">' +
                '<bext-suspense data-id="s1">Loading</bext-suspense></main><!--bext-shell-end-->' +
                '<template data-suspense-real="s1"><p>Revealed</p></template>',
              ),
            };
          }
          return { done: true };
        },
      }),
    },
  }));
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Go");
  const link = f.doc.head.querySelector('link[href="/_bext/manage/stream.1.css"]')!;
  expect(link).not.toBeNull();
  link.dispatchEvent(new f.win.Event("load"));
  await settle();
  expect(f.doc.querySelector("main p")!.textContent).toBe("Revealed");
  expect(f.doc.querySelector('main link[data-mng-static-style]')).toBeNull();
});

function externalRouteCssFixture(fetcher: (path: string, options: any) => Promise<any>) {
  const win = new Window({ url: "https://example.test/a" });
  (win as any).SyntaxError ||= SyntaxError;
  const doc = win.document;
  doc.write(
    '<!doctype html><html data-bext-shell="same"><head>' +
    '<link rel="stylesheet" href="/_bext/route-css/aaa.css" data-bext-css>' +
    '<link rel="stylesheet" href="/_bext/manage/shell-v2.css" id="author-css">' +
    '</head><body><aside class="chrome">Persistent</aside><main><a id="go" href="/b">Go B</a></main></body></html>',
  );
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
  return { win, doc, advance };
}

test("external route-CSS link preloads before swap, promotes shell CSS, swaps cleanly, and reuses shell CSS synchronously on revisit", async () => {
  const pages: Record<string, string> = {
    "/b":
      '<html data-bext-shell="same"><head><title>Page B</title>' +
      '<link rel="stylesheet" href="/_bext/route-css/bbb.css" data-bext-css>' +
      '<link rel="stylesheet" href="https://evil.example/ext.css" data-bext-css>' +
      '<link rel="stylesheet" href="//evil.example/proto.css" data-bext-css>' +
      '</head><body><main><p>Page B</p><a id="go-c" href="/c">Go C</a></main></body></html>',
    "/c":
      '<html data-bext-shell="same"><head><title>Page C</title>' +
      '<link rel="stylesheet" href="/_bext/route-css/ccc.css" data-bext-css>' +
      '</head><body><main><p>Page C</p><a id="go-a" href="/a">Go A</a></main></body></html>',
    "/a":
      '<html data-bext-shell="same"><head><title>Page A</title>' +
      '<link rel="stylesheet" href="/_bext/route-css/aaa.css" data-bext-css>' +
      '</head><body><main><p>Page A</p></main></body></html>',
  };
  const f = externalRouteCssFixture(async (path) => ({
    ok: true, redirected: false, body: null, text: async () => pages[path],
  }));

  // 1. Hard load with aaa.css -> soft nav to /b with bbb.css
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  // Swap must wait for bbb.css to load; pending link sits before author-css.
  expect(f.doc.querySelector("main")!.textContent).toBe("Go B");
  expect(f.doc.head.querySelector('link[href*="evil.example"]')).toBeNull();
  const pendingB = f.doc.head.querySelector('link[rel="stylesheet"][data-bext-css-pending]')!;
  expect(pendingB).not.toBeNull();
  expect(pendingB.getAttribute("href")).toBe("/_bext/route-css/bbb.css");
  expect([...f.doc.head.querySelectorAll('link[rel="stylesheet"]')].map(l => l.getAttribute("href"))).toEqual([
    "/_bext/route-css/aaa.css",
    "/_bext/route-css/bbb.css",
    "/_bext/manage/shell-v2.css",
  ]);
  pendingB.dispatchEvent(new f.win.Event("load"));
  await settle();
  expect(f.doc.querySelector("main p")!.textContent).toBe("Page B");
  expect(f.doc.head.querySelector('link[data-bext-css-pending]')).toBeNull();
  expect(f.doc.head.querySelector('link[data-bext-shell-css]')?.getAttribute("href")).toBe("/_bext/route-css/aaa.css");
  expect(f.doc.head.querySelector('link[data-bext-shell-css]')?.hasAttribute("data-bext-css")).toBe(false);
  expect(f.doc.head.querySelector('link[data-bext-css]')?.getAttribute("href")).toBe("/_bext/route-css/bbb.css");
  expect([...f.doc.head.querySelectorAll('link[rel="stylesheet"]')].map(l => l.getAttribute("href"))).toEqual([
    "/_bext/route-css/aaa.css",
    "/_bext/route-css/bbb.css",
    "/_bext/manage/shell-v2.css",
  ]);

  // 2. Subsequent soft nav to /c with ccc.css keeps aaa.css (shell), removes bbb.css, activates ccc.css
  (f.doc.getElementById("go-c") as HappyHTMLElement).click();
  await settle();
  expect(f.doc.querySelector("main p")!.textContent).toBe("Page B");
  const pendingC = f.doc.head.querySelector('link[rel="stylesheet"][data-bext-css-pending]')!;
  expect(pendingC.getAttribute("href")).toBe("/_bext/route-css/ccc.css");
  pendingC.dispatchEvent(new f.win.Event("load"));
  await settle();
  expect(f.doc.querySelector("main p")!.textContent).toBe("Page C");
  expect(f.doc.head.querySelector('link[data-bext-css-pending]')).toBeNull();
  expect(f.doc.head.querySelector('link[href="/_bext/route-css/bbb.css"]')).toBeNull();
  expect(f.doc.head.querySelector('link[data-bext-shell-css]')?.getAttribute("href")).toBe("/_bext/route-css/aaa.css");
  expect(f.doc.head.querySelector('link[data-bext-css]')?.getAttribute("href")).toBe("/_bext/route-css/ccc.css");
  expect([...f.doc.head.querySelectorAll('link[rel="stylesheet"]')].map(l => l.getAttribute("href"))).toEqual([
    "/_bext/route-css/aaa.css",
    "/_bext/route-css/ccc.css",
    "/_bext/manage/shell-v2.css",
  ]);

  // 3. Soft nav back to /a (aaa.css already data-bext-shell-css) resolves synchronously with 0 new <link> created and removes ccc.css
  let createdLinks = 0;
  const origCreateElement = f.doc.createElement.bind(f.doc);
  (f.doc as any).createElement = (tag: string, options?: any) => {
    if (String(tag).toLowerCase() === "link") createdLinks++;
    return origCreateElement(tag, options);
  };
  (f.doc.getElementById("go-a") as HappyHTMLElement).click();
  await settle();
  expect(createdLinks).toBe(0);
  expect(f.doc.querySelector("main p")!.textContent).toBe("Page A");
  expect(f.doc.head.querySelector('link[href="/_bext/route-css/ccc.css"]')).toBeNull();
  expect(f.doc.head.querySelector('link[data-bext-css]')).toBeNull();
  expect(f.doc.head.querySelector('link[data-bext-shell-css]')?.getAttribute("href")).toBe("/_bext/route-css/aaa.css");
  expect([...f.doc.head.querySelectorAll('link[rel="stylesheet"]')].map(l => l.getAttribute("href"))).toEqual([
    "/_bext/route-css/aaa.css",
    "/_bext/manage/shell-v2.css",
  ]);
});

test("cancelled navigation cleans up pending external route-CSS link without committing", async () => {
  // Case A: superseded navigation's pending link finishes loading while the newer navigation is still in flight.
  let resolveC!: (res: any) => void;
  const f = externalRouteCssFixture((path) => {
    if (path === "/b") {
      return Promise.resolve({
        ok: true, redirected: false, body: null,
        text: async () =>
          '<html data-bext-shell="same"><head>' +
          '<link rel="stylesheet" href="/_bext/route-css/bbb.css" data-bext-css>' +
          '</head><body><main><p>Page B</p></main></body></html>',
      });
    }
    return new Promise((resolve) => { resolveC = resolve; });
  });

  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  const pendingB = f.doc.head.querySelector('link[href="/_bext/route-css/bbb.css"][data-bext-css-pending]')!;
  expect(pendingB).not.toBeNull();
  expect(f.doc.querySelector("main")!.textContent).toBe("Go B");

  // Supersede /b with /c before bbb.css finishes loading.
  f.doc.getElementById("go")!.setAttribute("href", "/c");
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();

  // When bbb.css loads, the cancelled navigation removes its pending link and does not commit.
  pendingB.dispatchEvent(new f.win.Event("load"));
  await settle();
  expect(f.doc.head.querySelector('link[href="/_bext/route-css/bbb.css"]')).toBeNull();
  expect(f.doc.head.querySelector('link[data-bext-css-pending]')).toBeNull();
  expect(f.doc.querySelector("main")!.textContent).toBe("Go B");

  // Finish /c cleanly.
  resolveC({
    ok: true, redirected: false, body: null,
    text: async () =>
      '<html data-bext-shell="same"><head>' +
      '<link rel="stylesheet" href="/_bext/route-css/ccc.css" data-bext-css>' +
      '</head><body><main><p>Page C</p></main></body></html>',
  });
  await settle();
  const pendingC = f.doc.head.querySelector('link[href="/_bext/route-css/ccc.css"][data-bext-css-pending]')!;
  expect(pendingC).not.toBeNull();
  pendingC.dispatchEvent(new f.win.Event("load"));
  await settle();
  expect(f.doc.querySelector("main p")!.textContent).toBe("Page C");
  expect(f.doc.head.querySelector('link[data-bext-css]')?.getAttribute("href")).toBe("/_bext/route-css/ccc.css");

  // Case B: newer navigation commits before the old pending link ever fires load, and timeout fallback works.
  const f2 = externalRouteCssFixture(async (path) => ({
    ok: true, redirected: false, body: null,
    text: async () => path === "/slow"
      ? '<html data-bext-shell="same"><head><link rel="stylesheet" href="/_bext/route-css/slow.css" data-bext-css></head><body><main><p>Slow</p></main></body></html>'
      : '<html data-bext-shell="same"><head><link rel="stylesheet" href="/_bext/route-css/aaa.css" data-bext-css></head><body><main><p>Fast</p></main></body></html>',
  }));
  f2.doc.getElementById("go")!.setAttribute("href", "/slow");
  (f2.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(f2.doc.head.querySelector('link[href="/_bext/route-css/slow.css"][data-bext-css-pending]')).not.toBeNull();
  f2.doc.getElementById("go")!.setAttribute("href", "/fast");
  (f2.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(f2.doc.querySelector("main p")!.textContent).toBe("Fast");
  expect(f2.doc.head.querySelector('link[href="/_bext/route-css/slow.css"]')).toBeNull();
  expect(f2.doc.head.querySelector('link[data-bext-css-pending]')).toBeNull();
});

test("4-slot LRU prefetch cache prefetches multiple links and evicts the oldest on the 5th", async () => {
  const calls: string[] = [];
  const f = hoverFixture(async (path) => {
    calls.push(path);
    return { ok: true, redirected: false, body: null, text: async () => `<html data-bext-shell="same"><body><main>Page ${path}</main></body></html>` };
  });

  // Hovering /p1 then /p2 prefetches both instead of blocking /p2.
  f.hover("/p1"); await settle();
  f.hover("/p2"); await settle();
  f.hover("/p3"); await settle();
  f.hover("/p4"); await settle();
  expect(calls).toEqual(["/p1", "/p2", "/p3", "/p4"]);

  // Re-hovering /p1 hits cache (0 new fetch) and refreshes its LRU recency so /p2 becomes the oldest.
  f.hover("/p1"); await settle();
  expect(calls).toHaveLength(4);

  // Hovering a 5th link (/p5) evicts the LRU entry (/p2), keeping /p1, /p3, /p4, /p5 cached.
  f.hover("/p5"); await settle();
  expect(calls).toEqual(["/p1", "/p2", "/p3", "/p4", "/p5"]);

  // Re-hovering /p1, /p3, /p4 hits cache; re-hovering evicted /p2 triggers a fresh fetch.
  f.hover("/p1"); f.hover("/p3"); f.hover("/p4"); await settle();
  expect(calls).toHaveLength(5);
  f.hover("/p2"); await settle();
  expect(calls).toEqual(["/p1", "/p2", "/p3", "/p4", "/p5", "/p2"]);

  // Clicking /p2 reuses the cached prefetch with 0 additional fetches.
  f.doc.getElementById("go")!.setAttribute("href", "/p2");
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(calls).toHaveLength(6);
  expect(f.doc.querySelector("main")!.textContent).toBe("Page /p2");
});

test("pointerdown triggers 0ms prefetch on primary press and ignores modified or secondary presses", async () => {
  const calls: string[] = [];
  const f = hoverFixture(async (path) => {
    calls.push(path);
    return readyResponse();
  });
  const a = f.doc.getElementById("go")!;

  // Modified / right-click / data-no-prefetch must not trigger prefetch.
  a.dispatchEvent(new f.win.MouseEvent("pointerdown", { bubbles: true, button: 2 }));
  a.dispatchEvent(new f.win.MouseEvent("pointerdown", { bubbles: true, button: 0, ctrlKey: true }));
  a.setAttribute("data-no-prefetch", "");
  a.dispatchEvent(new f.win.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  a.removeAttribute("data-no-prefetch");
  expect(calls).toEqual([]);

  // Primary pointerdown triggers immediately without advancing any timer (0ms).
  a.dispatchEvent(new f.win.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  expect(calls).toEqual(["/b"]);

  // focusin triggers after 45ms delay.
  a.setAttribute("href", "/c");
  a.dispatchEvent(new f.win.FocusEvent("focusin", { bubbles: true }));
  expect(calls).toEqual(["/b"]);
  f.advance(44);
  expect(calls).toEqual(["/b"]);
  f.advance(1);
  expect(calls).toEqual(["/b", "/c"]);
});

test("completed non-streaming shell prefetch eagerly reads HTML and warms local CSS preloads", async () => {
  const calls: string[] = [];
  const htmlB =
    '<html data-bext-shell="same"><head>' +
    '<link rel="stylesheet" href="/_bext/route-css/warm-b.css" data-bext-css>' +
    '<link rel="stylesheet" href="/_bext/manage/already.css" data-mng-static-style="already">' +
    '<link rel="stylesheet" href="https://evil.example/ext.css" data-bext-css>' +
    '</head><body><main>' +
    '<link rel="stylesheet" href="/_bext/manage/static-b.css" data-mng-static-style="static-b">' +
    '<p>Prewarmed B</p></main></body></html>';
  const htmlStream =
    '<html data-bext-shell="same"><head>' +
    '<link rel="stylesheet" href="/_bext/route-css/stream-only.css" data-bext-css>' +
    '</head><body><main><p>Streamed C</p></main></body></html>';

  let textReadsB = 0;
  let textReadsC = 0;
  const f = hoverFixture(async (path) => {
    calls.push(path);
    if (path === "/b") {
      return {
        ok: true,
        redirected: false,
        headers: new Headers({ "content-length": String(htmlB.length) }),
        body: null,
        text: async () => { textReadsB++; return htmlB; },
      };
    }
    return {
      ok: true,
      redirected: false,
      headers: new Headers({ "content-length": String(htmlStream.length), "x-bext-streaming": "1" }),
      body: null,
      text: async () => { textReadsC++; return htmlStream; },
    };
  });

  // Pre-existing stylesheet in head must not get a duplicate preload.
  const existing = f.doc.createElement("link");
  existing.setAttribute("rel", "stylesheet");
  existing.setAttribute("href", "/_bext/manage/already.css");
  f.doc.head.appendChild(existing);

  // Hover /b (non-streaming with Content-Length) -> eagerly reads text and injects preload links.
  f.hover("/b");
  await settle();
  expect(textReadsB).toBe(1);
  const preloads = [...f.doc.head.querySelectorAll('link[rel="preload"][as="style"]')].map(l => l.getAttribute("href"));
  expect(preloads).toEqual(["/_bext/route-css/warm-b.css", "/_bext/manage/static-b.css"]);
  expect(f.doc.head.querySelector('link[href*="evil.example"]')).toBeNull();

  // Hover /c (x-bext-streaming: 1) -> must NOT eagerly read body or inject preloads.
  f.hover("/c");
  await settle();
  expect(textReadsC).toBe(0);
  expect(f.doc.head.querySelector('link[href="/_bext/route-css/stream-only.css"]')).toBeNull();

  // Clicking /b reuses the already-read HTML without calling r.text() again.
  f.doc.getElementById("go")!.setAttribute("href", "/b");
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(calls).toEqual(["/b", "/c"]);
  expect(textReadsB).toBe(1);
  for (const l of [...f.doc.head.querySelectorAll('link[rel="stylesheet"]')]) {
    l.dispatchEvent(new f.win.Event("load"));
  }
  await settle();
  expect(f.doc.querySelector("main p")!.textContent).toBe("Prewarmed B");
});

test("popstate restores instant history snapshot, revalidates stale entries, and clears on submit and bext:cache-invalidate", async () => {
  let version = 1;
  const calls: string[] = [];
  const startDetails: any[] = [];
  const scrolledTo: [number, number][] = [];
  const f = hoverFixture(async (path) => {
    calls.push(path);
    return {
      ok: true,
      redirected: false,
      body: null,
      text: async () =>
        `<html data-bext-shell="same"><head><title>Title ${path} v${version}</title></head>` +
        `<body><main><p>${path} v${version}</p><a id="go" href="${path === "/b" ? "/c" : "/b"}">Next</a></main></body></html>`,
    };
  });
  f.win.scrollTo = ((x: number, y: number) => { scrolledTo.push([x, y]); }) as any;
  f.doc.addEventListener("bext:navigation-start", (e: any) => startDetails.push(e.detail));

  // Navigate /a -> /b (click). Snapshots /a and caches /b.
  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(calls).toEqual(["/b"]);
  expect(f.doc.querySelector("main p")!.textContent).toBe("/b v1");
  expect(startDetails[0]).toEqual({ path: "/b", requestPath: "/b", trigger: "click" });

  // Simulate Back (popstate) to /a within 2s -> instant restore from historyCache with 0 fetches!
  f.win.history.replaceState({ scrollY: 320 }, "", "/a");
  const popBack = new f.win.Event("popstate");
  Object.defineProperty(popBack, "state", { value: { scrollY: 320 } });
  f.win.dispatchEvent(popBack);
  await settle();
  expect(calls).toEqual(["/b"]);
  expect(f.doc.querySelector("main a#go")!.textContent).toBe("Go");
  expect(scrolledTo.at(-1)).toEqual([0, 320]);
  expect(startDetails[1]).toEqual({ path: "/a", requestPath: "/a", trigger: "popstate" });

  // Advance 2500ms (> 2s, < 30s) and simulate Forward (popstate) to /b -> instant swap + background freshness revalidation!
  version = 2;
  f.advance(2500);
  f.win.history.replaceState({ scrollY: 120 }, "", "/b");
  const popFwd = new f.win.Event("popstate");
  Object.defineProperty(popFwd, "state", { value: { scrollY: 120 } });
  f.win.dispatchEvent(popFwd);
  await settle();
  expect(calls).toEqual(["/b", "/b"]);
  expect(f.doc.querySelector("main p")!.textContent).toBe("/b v2");

  // submit clears historyCache -> popstate to /a must now fetch fresh from server.
  version = 3;
  f.doc.dispatchEvent(new f.win.Event("submit"));
  f.win.history.replaceState(null, "", "/a");
  f.win.dispatchEvent(new f.win.Event("popstate"));
  await settle();
  expect(calls).toEqual(["/b", "/b", "/a"]);
  expect(f.doc.querySelector("main p")!.textContent).toBe("/a v3");

  // bext:cache-invalidate clears historyCache too -> popstate to /b must fetch fresh.
  version = 4;
  f.doc.dispatchEvent(new f.win.CustomEvent("bext:cache-invalidate"));
  f.win.history.replaceState(null, "", "/b");
  f.win.dispatchEvent(new f.win.Event("popstate"));
  await settle();
  expect(calls).toEqual(["/b", "/b", "/a", "/b"]);
  expect(f.doc.querySelector("main p")!.textContent).toBe("/b v4");

  // Programmatic navigation reports trigger="programmatic".
  await (f.win as any).__bextNavigate("/c#frag");
  await settle();
  expect(startDetails.at(-1)).toEqual({ path: "/c#frag", requestPath: "/c", trigger: "programmatic" });
});

test("popstate background revalidation skips DOM re-swap when an input is focused or dirty flag is set", async () => {
  let version = 1;
  const f = hoverFixture(async (path) => ({
    ok: true,
    redirected: false,
    body: null,
    text: async () =>
      `<html data-bext-shell="same"><body><main><input id="field" value="v${version}"><div data-dirty="1">dirty v${version}</div></main></body></html>`,
  }));

  (f.doc.getElementById("go") as HappyHTMLElement).click();
  await settle();
  expect(f.doc.querySelector("main div")!.textContent).toBe("dirty v1");

  // Go to /c so /b is in historyCache, then popstate back to /b after >2s with [data-dirty="1"] present.
  f.doc.querySelector("aside")!.insertAdjacentHTML("beforeend", '<a id="go-c" href="/c">C</a>');
  (f.doc.getElementById("go-c") as HappyHTMLElement).click();
  await settle();

  version = 2;
  f.advance(2500);
  f.win.history.replaceState(null, "", "/b");
  f.win.dispatchEvent(new f.win.Event("popstate"));
  await settle();
  // Snapshot is restored immediately and NOT overwritten because [data-dirty="1"] is present.
  expect(f.doc.querySelector("main div")!.textContent).toBe("dirty v1");
});
