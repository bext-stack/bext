import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { ServerIsland, serverIslandScript } from "./server-island";

const windows: Window[] = [];
const markup = (props: Parameters<typeof ServerIsland>[0]) => String(ServerIsland(props)).split('<script>')[0];
const tick = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
const ok = (html: string) => ({ ok: true, redirected: false, text: async () => html });
function fixture(html: string, fetch: any) {
  const win = new Window({ url: "https://fixture.test/page" }); windows.push(win);
  win.document.body.innerHTML = html;
  const script = String(serverIslandScript()).slice(8, -9);
  const install = () => new Function("window", "document", "location", "fetch", "DOMParser", "CustomEvent", "AbortController", script)(win, win.document, win.location, fetch, win.DOMParser, win.CustomEvent, AbortController);
  install();
  const scan = () => (win as any).__bextScanServerIslands();
  scan();
  return { win, doc: win.document, scan, install };
}
afterEach(async () => { for (const win of windows.splice(0)) await win.happyDOM.close(); });

test("named partial fetch preserves query, props and hash; repeated scans do not refetch", async () => {
  const requests: any[] = [];
  const f = fixture(markup({ src: "/page?tab=one#details", fragment: "stats", props: { q: "100% & %2F" } }), async (url: string, options: any) => {
    requests.push({ url, options });
    return ok('<html><body><p>Ignore page chrome</p><div data-bext-fragment="stats"><p id="result">Ready</p></div></body></html>');
  });
  let navigations = 0, loaded = 0;
  f.doc.addEventListener("bext:navigated", () => navigations++);
  f.doc.addEventListener("bext:island-loaded", () => loaded++);
  f.scan(); f.install(); await tick(); await tick(); f.scan();
  expect(requests.length).toBe(1);
  const { url, options } = requests[0];
  expect(JSON.parse(new URL(url).searchParams.get("__props")!)).toEqual({ q: "100% & %2F" });
  expect(new URL(url).searchParams.get("tab")).toBe("one");
  expect(new URL(url).hash).toBe("#details");
  expect(options.headers).toEqual({ "x-bext-server-island": "1", "x-bext-fragment": "stats" });
  expect(options.cache).toBe("no-store"); expect(options.credentials).toBe("same-origin");
  expect(f.doc.body.textContent).toBe("Ready");
  expect(loaded).toBe(1); expect(navigations).toBe(0);
});

test("navigation aborts detached requests and scans newly inserted islands", async () => {
  let finish!: (value: any) => void; const requests: any[] = [];
  const f = fixture(markup({ src: "/slow" }), (url: string, opts: any) => {
    requests.push(opts);
    return requests.length === 1 ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(ok("Fresh"));
  });
  await tick();
  f.doc.body.innerHTML = markup({ src: "/new" });
  f.doc.dispatchEvent(new f.win.CustomEvent("bext:navigated"));
  await tick(); await tick();
  expect(requests[0].signal.aborted).toBe(true);
  finish(ok("Stale")); await tick(); await tick();
  expect(f.doc.body.textContent).toBe("Fresh"); expect(requests.length).toBe(2);
});

test("HTTP failures, login redirects and mismatched partials preserve the error fallback", async () => {
  for (const response of [ { ...ok("Private"), ok: false }, { ...ok("Login"), redirected: true }, ok('<div data-bext-fragment="other">Wrong</div>') ]) {
    const f = fixture(markup({ src: "/stats", fragment: "stats", fallback: '<span data-bext-island-loading>Loading</span><a data-bext-island-error hidden href="/stats?eager=1">Retry</a>' }), async () => response);
    await tick(); await tick();
    const el = f.doc.querySelector("bext-server-island")!;
    expect(el.getAttribute("data-bext-island-state")).toBe("error");
    expect(el.hasAttribute("aria-busy")).toBe(false);
    expect(f.doc.querySelector("[data-bext-island-error]")!.hasAttribute("hidden")).toBe(false);
    expect(f.doc.querySelector("[data-bext-island-loading]")!.hasAttribute("hidden")).toBe(true);
    expect(el.textContent).toBe("LoadingRetry");
  }
});

test("nested islands are discovered after their parent finishes", async () => {
  const calls: string[] = [];
  const f = fixture(markup({ src: "/outer" }), async (url: string) => {
    calls.push(url); return ok(url.endsWith("/outer") ? markup({ src: "/inner" }) : '<b>Nested ready</b>');
  });
  await tick(); await tick(); await tick();
  expect(calls.length).toBe(2); expect(f.doc.querySelector("b")?.textContent).toBe("Nested ready");
});

test("visible and idle schedules are deduplicated and cancelled on navigation", async () => {
  let fetches = 0;
  const f = fixture("", async () => { fetches++; return ok("Ready"); });
  const observers: any[] = [], idle = new Map<number, () => void>(); const cancelled: number[] = [];
  (f.win as any).IntersectionObserver = class {
    disconnected = false;
    constructor(public callback: any) { observers.push(this); }
    observe() {} disconnect() { this.disconnected = true; }
  };
  (f.win as any).requestIdleCallback = (callback: () => void) => { idle.set(idle.size + 1, callback); return idle.size; };
  (f.win as any).cancelIdleCallback = (id: number) => { cancelled.push(id); };
  f.doc.body.innerHTML = markup({ src: "/visible", on: "visible" }) + markup({ src: "/idle", on: "idle" });
  f.scan(); f.scan();
  expect(observers.length).toBe(1); expect(idle.size).toBe(1); expect(fetches).toBe(0);
  f.doc.body.innerHTML = ""; f.scan();
  expect(observers[0].disconnected).toBe(true); expect(cancelled).toEqual([1]);
  observers[0].callback([{ isIntersecting: true }]); idle.get(1)!(); await tick();
  expect(fetches).toBe(0);
  f.doc.body.innerHTML = markup({ src: "/visible", on: "visible" }) + markup({ src: "/idle", on: "idle" }); f.scan();
  observers[1].callback([{ isIntersecting: true }]); idle.get(2)!(); await tick(); await tick();
  expect(fetches).toBe(2);
});

test("cancelled idle callbacks cannot load a reinserted element's new lifecycle", async () => {
  let fetches = 0;
  const f = fixture("", async () => { fetches++; return ok("Ready"); });
  const callbacks: Array<() => void> = [];
  (f.win as any).requestIdleCallback = (cb: () => void) => { callbacks.push(cb); return callbacks.length; };
  (f.win as any).cancelIdleCallback = () => {};
  f.doc.body.innerHTML = markup({ src: "/idle", on: "idle" }); f.scan();
  const el = f.doc.querySelector("bext-server-island")!;
  el.remove(); f.scan(); f.doc.body.append(el); f.scan();
  callbacks[0](); await tick(); expect(fetches).toBe(0);
  callbacks[1](); await tick(); await tick(); expect(fetches).toBe(1);
  expect(el.textContent).toBe("Ready");
});
