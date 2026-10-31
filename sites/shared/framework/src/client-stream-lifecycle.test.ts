import { test, expect } from "bun:test";
import { Window } from "happy-dom";
import type { HTMLElement as HappyHTMLElement } from "happy-dom";
import { clientRuntimeBody } from "./client";

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const documentHtml = (body: string) => '<html data-bext-shell="same"><body><main>' + body + '</main></body></html>';
const buffered = (body: string) => ({ ok: true, redirected: false, body: null, text: async () => documentHtml(body) });

function fixture(viewTransitions = false) {
  const win = new Window({ url: "https://example.test/a" });
  (win as any).SyntaxError ||= SyntaxError;
  const doc = win.document;
  doc.write('<html data-bext-shell="same"><head></head><body><aside><a id="a" href="/a">A</a><a id="b" href="/b">B</a><a id="c" href="/c">C</a></aside><main>Initial</main></body></html>');
  const requests: { path: string; options: any; resolve: (r: any) => void; reject: (error: Error) => void }[] = [];
  const fetch = (path: string, options: any) => new Promise((resolve, reject) => requests.push({ path, options, resolve, reject }));
  const transitions: (() => void)[] = [];
  if (viewTransitions) (doc as any).startViewTransition = (fn: () => void) => { transitions.push(fn); };
  new Function("document", "window", "location", "history", "fetch", "DOMParser", "CustomEvent", clientRuntimeBody({ navigation: true, viewTransitions }))(
    doc, win, win.location, win.history, fetch, win.DOMParser, win.CustomEvent,
  );
  return { win, doc, requests, transitions, click: (id: string) => (doc.getElementById(id) as HappyHTMLElement).click() };
}

function controlledStream() {
  const reads: ((result: any) => void)[] = [];
  let cancelled = false;
  const reader = {
    read: () => new Promise(resolve => reads.push(resolve)),
    cancel: async () => { cancelled = true; },
  };
  return {
    response: { ok: true, redirected: false, body: { getReader: () => reader } },
    chunk(html: string) { reads.shift()!({ value: new TextEncoder().encode(html), done: false }); },
    bytes(value: Uint8Array) { reads.shift()!({ value, done: false }); },
    end() { reads.shift()!({ done: true }); },
    get cancelled() { return cancelled; },
  };
}

test("a superseded response cannot replace the newer page or change its URL", async () => {
  const f = fixture();
  f.click("b"); f.click("c");
  f.requests[1].resolve(buffered("Current C")); await settle();
  f.requests[0].resolve(buffered("Obsolete B")); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Current C");
  expect(f.win.location.pathname).toBe("/c");
  expect(f.requests[0].options.signal.aborted).toBe(true);
});

test("obsolete fetch failures and redirects never send the current page elsewhere", async () => {
  for (const redirect of [false, true]) {
    const f = fixture();
    f.click("b"); f.click("c");
    f.requests[1].resolve(buffered("Current C")); await settle();
    if (redirect) f.requests[0].resolve({ ...buffered("Login"), redirected: true, url: "https://example.test/login" });
    else f.requests[0].reject(new Error("Disconnected"));
    await settle();
    expect(f.win.location.pathname).toBe("/c");
    expect(f.doc.querySelector("main")!.textContent).toBe("Current C");
  }
});

test("a buffered body finishing late cannot replace the current document", async () => {
  const f = fixture();
  let finish!: (html: string) => void;
  f.click("b");
  f.requests[0].resolve({ ...buffered(""), text: () => new Promise(resolve => { finish = resolve; }) });
  await settle();
  f.click("c"); f.requests[1].resolve(buffered("Current C")); await settle();
  finish(documentHtml("Obsolete B")); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Current C");
  expect(f.win.location.pathname).toBe("/c");
});

test("a delayed view transition cannot overwrite a newer navigation", async () => {
  const f = fixture(true);
  f.click("b"); f.requests[0].resolve(buffered("Obsolete B")); await settle();
  f.click("c"); f.requests[1].resolve(buffered("Current C")); await settle();
  f.transitions[1](); f.transitions[0]();
  expect(f.doc.querySelector("main")!.textContent).toBe("Current C");
  expect(f.win.location.pathname).toBe("/c");
});

test("clicking the current URL cancels another pending destination", async () => {
  const f = fixture();
  f.click("b"); f.click("a");
  f.requests[0].resolve(buffered("Obsolete B")); await settle();
  expect(f.requests[0].options.signal.aborted).toBe(true);
  expect(f.doc.querySelector("main")!.textContent).toBe("Initial");
  expect(f.win.location.pathname).toBe("/a");
});

test("pagehide cancels streaming work and bfcache restoration reloads the partial page", async () => {
  const f = fixture(), stream = controlledStream();
  f.click("b"); f.requests[0].resolve(stream.response); await settle();
  stream.chunk(documentHtml("Loading B") + '<!--bext-shell-end-->'); await settle();
  f.win.dispatchEvent(new f.win.Event("pagehide"));
  expect(stream.cancelled).toBe(true);
  expect(f.requests[0].options.signal.aborted).toBe(true);
  const restored = new f.win.Event("pageshow");
  Object.defineProperty(restored, "persisted", { value: true });
  f.win.dispatchEvent(restored);
  expect(f.requests).toHaveLength(2);
  expect(f.requests[1].path).toBe("/b");
  f.requests[1].resolve(buffered("Restored B")); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Restored B");
});

test("restoring a completed page from bfcache does not fetch it again", async () => {
  const f = fixture();
  f.click("b"); f.requests[0].resolve(buffered("Ready B")); await settle();
  f.win.dispatchEvent(new f.win.Event("pagehide"));
  const restored = new f.win.Event("pageshow");
  Object.defineProperty(restored, "persisted", { value: true });
  f.win.dispatchEvent(restored);
  expect(f.requests).toHaveLength(1);
  expect(f.doc.querySelector("main")!.textContent).toBe("Ready B");
});

test("an in-page form submission leaves current streamed sections running", async () => {
  const f = fixture(), stream = controlledStream();
  f.click("b"); f.requests[0].resolve(stream.response); await settle();
  stream.chunk(documentHtml('<bext-suspense data-id="1">Loading</bext-suspense>') + '<!--bext-shell-end-->'); await settle();
  const submit = new f.win.Event("submit", { cancelable: true });
  submit.preventDefault(); f.doc.dispatchEvent(submit);
  expect(f.requests[0].options.signal.aborted).toBe(false);
  stream.chunk('<template data-suspense-real="1">Ready</template>'); await settle();
  stream.end(); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Ready");
});

test("stream parsing handles byte-split markers, UTF-8, and adjacent nested boundaries", async () => {
  const f = fixture(), stream = controlledStream();
  f.click("b"); f.requests[0].resolve(stream.response); await settle();
  const shell = documentHtml('<bext-suspense data-id="1">Loading</bext-suspense>') + '<!--bext-shell-end-->';
  const tail = '<template data-suspense-real="1">Café <bext-suspense data-id="2">Wait</bext-suspense></template><script>ignored()</script><template data-suspense-real="2">☕ prêt</template>';
  for (const part of [shell, tail]) {
    for (const byte of new TextEncoder().encode(part)) { stream.bytes(new Uint8Array([byte])); await settle(); }
    if (part === shell) expect(f.doc.querySelector("main")!.textContent).toBe("Loading");
  }
  stream.end(); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Café ☕ prêt");
  expect(f.win.location.pathname).toBe("/b");
});

test("leaving a streamed page cancels its reader and ignores late matching boundary IDs", async () => {
  const f = fixture();
  const old = controlledStream(), current = controlledStream();
  f.click("b"); f.requests[0].resolve(old.response); await settle();
  old.chunk(documentHtml('<bext-suspense data-id="1">Loading B</bext-suspense>') + '<!--bext-shell-end-->');
  await settle();
  f.click("c"); f.requests[1].resolve(current.response); await settle();
  current.chunk(documentHtml('<bext-suspense data-id="1">Loading C</bext-suspense>') + '<!--bext-shell-end-->');
  await settle();
  // Model a chunk already buffered when cancellation arrived.
  old.chunk('<template data-suspense-real="1">Obsolete B data</template>'); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Loading C");
  expect(old.cancelled).toBe(true);
  expect(f.requests[0].options.signal.aborted).toBe(true);
  current.chunk('<template data-suspense-real="1">Current C data</template>'); await settle();
  current.end(); await settle();
  expect(f.doc.querySelector("main")!.textContent).toBe("Current C data");
});
