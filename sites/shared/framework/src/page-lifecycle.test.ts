import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { pageLifecycleBody, pageScript, scopePageScripts, scopedPageContent } from "./page-lifecycle";

const windows: Window[] = [];
afterEach(() => { for (const win of windows.splice(0)) win.happyDOM.cancelAsync(); });
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise(resolve => setTimeout(resolve, 0)); };
function fixture() {
  const win: any = new Window({ url: "https://example.test/app/a", settings: { enableJavaScriptEvaluation: true } });
  windows.push(win);
  win.document.body.innerHTML = "<main><button>Action</button></main>";
  const calls: any[] = [];
  win.fetch = (url: string, opts: any) => new Promise((resolve, reject) => {
    calls.push({ url, opts, resolve, reject });
    opts.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
  win.eval(pageLifecycleBody());
  const api = { ...win.__bextPage, run(fn: any, key?: string) {
    win.__bextPage.run((window: any, _global: any, _self: any, ...args: any[]) => fn(window, ...args), key);
  } };
  return { win, calls, api };
}

test("document/window listeners, timers, observers and globals belong to their page", async () => {
  const { win, api } = fixture();
  let events = 0, timers = 0, mutations = 0;
  api.run((window: any, document: any, _fetch: any, timeout: any, interval: any, _ct: any, _ci: any, _raf: any, _caf: any, Observer: any) => {
    document.addEventListener("custom", () => events++);
    window.addEventListener("custom", () => events++);
    window.__pageReady = true;
    timeout(() => timers++, 20); interval(() => timers++, 20);
    new Observer(() => mutations++).observe(document.body, { childList: true });
  });
  win.document.dispatchEvent(new win.Event("custom"));win.dispatchEvent(new win.Event("custom"));
  expect(events).toBe(2);expect(win.__pageReady).toBe(true);
  api.dispose();
  win.document.dispatchEvent(new win.Event("custom"));win.dispatchEvent(new win.Event("custom"));
  win.document.body.appendChild(win.document.createElement("div"));
  await new Promise(resolve => setTimeout(resolve, 40));
  expect(events).toBe(2);expect(timers).toBe(0);expect(mutations).toBe(0);expect(win.__pageReady).toBeUndefined();
});

test("abandoned reads are aborted, submitted mutations finish without stale UI callbacks", async () => {
  const { api, calls } = fixture();let completed = 0, failed = 0;
  api.run((_w: any, _d: any, fetch: any) => {
    fetch("/read").then((r: any) => r.json()).then(() => completed++).catch(() => failed++);
    fetch("/save", { method: "POST", body: "save" }).then((r: any) => r.json()).then(() => completed++).catch(() => failed++);
  });
  api.dispose();
  expect(calls[0].opts.signal.aborted).toBe(true);
  expect(calls[1].opts.signal).toBeUndefined();
  calls[1].resolve(Response.json({ ok: true }));await settle();
  expect(completed).toBe(0);expect(failed).toBe(0);
});

test("navigation cancels read bodies and prevents late fragment replacement", async () => {
  const { api, calls } = fixture();let finish!: (value: any) => void, completed = 0;
  api.run((_w: any, _d: any, fetch: any) => fetch("/read").then((r: any) => r.text()).then(() => completed++));
  calls[0].resolve({ text: () => new Promise(resolve => { finish = resolve; }) });await settle();
  api.dispose();finish("old page");await settle();
  expect(calls[0].opts.signal.aborted).toBe(true);expect(completed).toBe(0);
});

test("caller abort signals still reject normally while page navigation owns its cancellations", async () => {
  const { api, calls } = fixture();const controller = new AbortController();let rejected = 0;
  api.run((_w: any, _d: any, fetch: any) => fetch("/read", { signal: controller.signal }).catch(() => rejected++));
  controller.abort();await settle();expect(rejected).toBe(1);
  api.run((_w: any, _d: any, fetch: any) => fetch("/other").catch(() => rejected++));
  api.cancelReads();await settle();expect(calls[1].opts.signal.aborted).toBe(true);expect(rejected).toBe(1);
});

test("each content root gets fresh keyed initialization and stale scripts cannot mount", () => {
  const { win, api } = fixture();let mounted = 0;
  api.run(() => mounted++, "console");api.run(() => mounted++, "console");expect(mounted).toBe(1);
  api.dispose();win.document.querySelector("main").replaceWith(win.document.createElement("main"));
  api.run(() => mounted++, "console");expect(mounted).toBe(2);
});

test("scoped location delegates to navigation and cannot redirect after disposal", () => {
  const { win, api } = fixture();const navigations: any[] = [];let oldLocation: any;
  win.__bextNavigate = (...args: any[]) => navigations.push(args);
  api.run((window: any, _d: any, _f: any, _t: any, _i: any, _ct: any, _ci: any, _rf: any, _cf: any, _mo: any, _io: any, location: any) => {
    oldLocation = location;location.href = "/app/b";window.location.replace("/app/c");
  });
  expect(navigations).toEqual([["/app/b"], ["/app/c", { replace: true }]]);
  api.dispose();oldLocation.href = "/app/stale";expect(navigations).toHaveLength(2);
});

test("external page islands run in order, reinitialize on revisit and never run after leaving", async () => {
  const { win, api, calls } = fixture();const main = win.document.querySelector("main");
  const first = win.document.createElement("script"), second = win.document.createElement("script");main.append(first, second);
  api.load("/islands/first.js", first);api.load("/islands/second.js", second);
  calls[1].resolve(new Response("window.sequence+='b';"));await settle();expect(win.sequence).toBeUndefined();
  calls[0].resolve(new Response("window.sequence='a';"));await settle();expect(win.sequence).toBe("ab");
  const late = win.document.createElement("script");main.append(late);api.load("/islands/late.js", late);
  api.dispose();calls[2].resolve(new Response("window.stale=true;"));await settle();expect(win.stale).toBeUndefined();
});

test("SSR transformation preserves data scripts and vendor semantics while scoping classic code", () => {
  const html = scopePageScripts('<main><script type="application/json">{"a":1}</script><script type="module">import x from "x";</script><script src="/vendor/lib.js" integrity="hash"></script><script src="/islands/a.js?v=1&amp;x=2" defer></script><script>document.addEventListener("click",function(){});</script></main>');
  expect(html).toContain('<script type="application/json">{"a":1}</script>');
  expect(html).toContain('<script type="module">import x from "x";</script>');
  expect(html).toContain('<script src="/vendor/lib.js" integrity="hash"></script>');
  expect(html).toContain('window.__bextPage.load("/islands/a.js?v=1&x=2",document.currentScript,false)');
  expect(html).toContain("window.__bextPage.run");
  new Function(pageScript("document.title='works';"));new Function(pageLifecycleBody());
});

test("vendor dependencies run before islands, persist across visits and page cleanup runs once", async () => {
  const { win, api, calls } = fixture();const main = win.document.querySelector("main");
  const vendor = win.document.createElement("script"), island = win.document.createElement("script");main.append(vendor, island);
  api.load("/vendor/map.js", vendor, true);api.load("/islands/map.js", island);
  calls[1].resolve(new Response("window.mapValue=globalThis.Library.value; window.__bextPage.onDispose(function(){document.body.setAttribute('data-cleaned','yes');});"));
  calls[0].resolve(new Response("window.Library={value:42};"));await settle();
  expect(win.mapValue).toBe(42);api.dispose();expect(win.Library.value).toBe(42);expect(win.mapValue).toBeUndefined();expect(win.document.body.getAttribute("data-cleaned")).toBe("yes");
  main.replaceWith(win.document.createElement("main"));const again = win.document.createElement("script");win.document.querySelector("main").append(again);
  api.load("/vendor/map.js", again, true);expect(calls).toHaveLength(2);
});

test("streamed markup emits early content and scopes scripts across arbitrary chunk boundaries", async () => {
  const html = '<main>Ready<script>window.a="<script";</script><script src="/islands/x.js"></script></main>';
  for (let split = 1; split < html.length; split++) {
    const output: string[] = [];
    for await (const chunk of scopedPageContent((async function*(){ yield html.slice(0,split); yield html.slice(split); })())) output.push(chunk);
    expect(output.join("")).toBe(scopePageScripts(html));
  }
  let release!: () => void;
  const content = scopedPageContent((async function*(){yield "<main>Ready";await new Promise<void>(r=>{release=r;});yield "</main>";})());
  const iterator = (content as AsyncIterable<string>)[Symbol.asyncIterator]();
  expect((await iterator.next()).value).toBe("<main>Ready");
  const end=iterator.next();await Promise.resolve();release();expect((await end).value).toBe("</main>");
});
