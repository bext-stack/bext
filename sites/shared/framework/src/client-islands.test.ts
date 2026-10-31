import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { clientRuntimeBody } from "./client";
import { runRoute } from "./prism-runtime";
import { safe } from "./jsx";

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function fixture(fetcher: () => Promise<any>) {
  const win = new Window({ url: "https://demo.test/" });
  (win as any).SyntaxError ||= SyntaxError;
  const doc = win.document;
  doc.write('<html><body><main><a id="go" href="/counter">Counter</a></main></body></html>');
  new Function("document", "window", "location", "history", "fetch", "DOMParser", "CustomEvent", clientRuntimeBody({ viewTransitions: false }))(
    doc, win, win.location, win.history, fetcher, win.DOMParser, win.CustomEvent,
  );
  return { win, doc, go() { (doc.getElementById("go") as any).click(); } };
}

test("buffered navigation replays a marked classic bootstrap, not persistent layout scripts", async () => {
  const f = fixture(async () => ({ ok: true, redirected: false, body: null, text: async () => '<html><body><main><bext-island></bext-island></main><script>window.shellRuns++;</script><script data-bext-island-loader>window.mountCounter();</script></body></html>' }));
  f.go(); await settle();
  const scripts = [...f.doc.querySelectorAll('script[data-prism-nav]')];
  expect(scripts).toHaveLength(1);
  expect(scripts[0].textContent).toBe("window.mountCounter();");
});

test("streamed navigation replays a tail bootstrap split across chunks after the reveal", async () => {
  const chunks = [
    '<html><body><main><bext-suspense data-id="x"></bext-suspense></main><!--bext-shell-end-->',
    '<template data-suspense-real="x"><bext-island>ready</bext-island></template><scr',
    'ipt data-bext-island-loader>window.mountCounter();</scr',
    'ipt></body></html>',
  ];
  const encoder = new TextEncoder();
  const f = fixture(async () => ({ ok: true, redirected: false, body: { getReader: () => ({ read: async () => chunks.length ? { value: encoder.encode(chunks.shift()!), done: false } : { done: true }, releaseLock() {} }) } }));
  f.go(); await settle();
  expect(f.doc.querySelector("bext-island")?.textContent).toBe("ready");
  expect(f.doc.querySelectorAll('script[data-prism-nav]')).toHaveLength(1);
});

test("replaying the server bootstrap disposes its prior lazy listeners", async () => {
  const bootstrap = '<script>document.addEventListener("click",function(){window.events++;},true);</script>';
  const result: any = await runRoute({
    Page: () => safe("<bext-island></bext-island>"),
    layouts: [(p: any) => safe('<html><body><main>' + p.children + '</main></body></html>')],
    envelope: { request: { method: "GET", url: "https://demo.test/", headers: {} }, params: {}, searchParams: {} },
    islandLoaderHtml: bootstrap,
  } as any);
  const win = new Window();
  win.document.write(result.body);
  const script = win.document.querySelector('script[data-bext-island-loader]')!;
  expect(script).not.toBeNull();
  const execute = new Function("window", "document", script.textContent!);
  (win as any).events = 0;
  execute(win, win.document); execute(win, win.document);
  win.document.dispatchEvent(new win.Event("click"));
  expect((win as any).events).toBe(1);
});
