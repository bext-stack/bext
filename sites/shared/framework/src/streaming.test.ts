// Smoke tests for the streaming + Suspense additions to PRISM.
// Run with: bun test sites/shared/framework/src/streaming.test.ts
//
// Goals: verify
//   1. Sync trees still produce a string (no perf regression).
//   2. Async components / Promise children render correctly.
//   3. Suspense emits placeholder + later swap, preserving wire-order
//      invariants the host relies on.

import { test, expect } from "bun:test";
import { h, Fragment, asAsyncIterable, collect, SafeHtml, type Renderable, type SettledRenderable } from "./jsx";
import { jsx } from "./jsx-runtime";
import { Suspense, renderToStream } from "./streaming";

// ── Sync fast-path ────────────────────────────────────────────────────────

test("sync component returns a plain string", () => {
  function Card({ title }: { title: string }) {
    return h("div", { class: "card" }, h("h2", null, title));
  }
  const out = h(Card, { title: "Hi" });
  // Sync renders return the out-of-band SafeHtml brand (no \x01 sentinel);
  // its String() is the wire HTML. The "sync, not a Promise" invariant holds.
  expect(out).toBeInstanceOf(SafeHtml);
  expect(String(out)).toBe('<div class="card"><h2>Hi</h2></div>');
});

test("sync element with sync children stays a string", () => {
  const out = h("div", { className: "x" }, "a", "b", "c");
  expect(out).toBeInstanceOf(SafeHtml);
  expect(String(out)).toBe('<div class="x">abc</div>');
});

test("escapeHtml works on attributes", () => {
  // Safe attribute values are HTML-escaped (", &, <, >).
  const out = h("a", { title: 'a "b" & <c>', href: "/safe" }, "click");
  expect(String(out)).toBe('<a title="a &quot;b&quot; &amp; &lt;c&gt;" href="/safe">click</a>');
  // Dangerous URL schemes are dropped — escaping alone can't neutralize a
  // `javascript:` href, so formatAttrs omits the attribute entirely.
  expect(String(h("a", { href: 'javascript:"x"' }, "click"))).toBe("<a>click</a>");
  // class/className use a dedicated hot path but retain the same escaping.
  const unsafeClass = 'safe" onmouseover="bad';
  const escapedClass = '<div class="safe&quot; onmouseover=&quot;bad"></div>';
  expect(String(h("div", { className: unsafeClass }))).toBe(escapedClass);
  expect(String(h("div", { className: "interleaved" }))).toBe('<div class="interleaved"></div>');
  // Cached class escapes must remain exact and never turn repetition into an
  // injection bypass.
  expect(String(h("div", { class: unsafeClass }))).toBe(escapedClass);
});

test("runtime attribute aliases match compile-pass canonical HTML", () => {
  expect(String(h("meta", { charSet: "utf-8", httpEquiv: "refresh" }))).toBe(
    '<meta charset="utf-8" http-equiv="refresh">',
  );
});

test("dangerouslySetInnerHTML bypasses children", () => {
  const out = h("div", { dangerouslySetInnerHTML: { __html: "<em>raw</em>" } });
  expect(String(out)).toBe("<div><em>raw</em></div>");
});

test("void element emits no closing tag", () => {
  expect(String(h("br", null))).toBe("<br>");
  expect(String(h("img", { src: "x.png" }))).toBe('<img src="x.png">');
});

// Back-compat contract: a sync render IS a string (extends String) so PRISM's
// "components are strings you can manipulate" model survives the brand. If this
// regresses (e.g. brand reverts to a plain object), fleet sites doing string
// ops on component output break — this test is the tripwire.
test("SafeHtml is a usable string (length + string methods) AND branded", () => {
  const out = h("div", { class: "card" }, "Hello") as unknown as SafeHtml;
  expect(out).toBeInstanceOf(SafeHtml);
  expect(out).toBeInstanceOf(String);
  // string methods + .length work directly on the component result
  expect(out.length).toBe('<div class="card">Hello</div>'.length);
  expect(out.s).toBe('<div class="card">Hello</div>');
  expect(out[0]).toBe("<");
  expect(out.includes("card")).toBe(true);
  expect(out.slice(0, 4)).toBe("<div");
  expect(out.replace("Hello", "Hi")).toBe('<div class="card">Hi</div>');
  // composition is clean (no \x01) via both + and ${}
  expect(`X${String(out)}Y`).toBe('X<div class="card">Hello</div>Y');
  expect(`${out}`.indexOf("\x01")).toBe(-1);
  expect(JSON.stringify(out)).toBe('"<div class=\\"card\\">Hello</div>"');
});

// ── Async component / Promise children ────────────────────────────────────

test("async component returns a Promise that resolves to a string", async () => {
  async function Slow(_props: any): Promise<SettledRenderable> {
    return h("p", null, "loaded");
  }
  const result = h(Slow, null);
  // Async components surface as Promises; the host awaits.
  expect(result).toBeInstanceOf(Promise);
  const html = await collect(asAsyncIterable(result as any));
  expect(html).toBe("<p>loaded</p>");
});

test("element with a Promise child enters the async path", async () => {
  const slowChild = Promise.resolve(h("span", null, "hi"));
  const result = h("div", { class: "wrap" }, slowChild);
  // Async path → AsyncIterable, not a string.
  expect(typeof result).not.toBe("string");
  const html = await collect(asAsyncIterable(result as any));
  expect(html).toBe('<div class="wrap"><span>hi</span></div>');
});

test("element with a sync sibling next to a Promise child preserves order", async () => {
  // The contract: sync chunks emit before async resolves, but
  // overall the document HTML order matches source order. The test
  // collects the full output so order is what we read.
  const slow = Promise.resolve("[from-async]");
  const out = h("section", null, "[sync-before]", slow, "[sync-after]");
  const html = await collect(asAsyncIterable(out as any));
  expect(html).toBe("<section>[sync-before][from-async][sync-after]</section>");
});

test("AsyncIterable child is streamed in order", async () => {
  async function* items() {
    yield h("li", null, "a");
    yield h("li", null, "b");
    yield h("li", null, "c");
  }
  const out = h("ul", null, items());
  const html = await collect(asAsyncIterable(out as any));
  expect(html).toBe("<ul><li>a</li><li>b</li><li>c</li></ul>");
});

// ── jsx-runtime entry ─────────────────────────────────────────────────────

test("jsx-runtime extracts children from props", () => {
  // Mirrors how the SWC-emitted JSX-automatic transform invokes us.
  const out = jsx("div", { className: "a", children: "hi" });
  expect(String(out)).toBe('<div class="a">hi</div>');
});

test("jsx-runtime scalar fast path matches intrinsic edge semantics", async () => {
  expect(String(jsx("input", { type: "text", children: "ignored" }))).toBe(
    '<input type="text">',
  );
  expect(String(jsx("script", { children: "if (a < b) ok()" }))).toBe(
    "<script>if (a < b) ok()</script>",
  );
  expect(String(jsx("div", {
    dangerouslySetInnerHTML: { __html: "<em>raw</em>" },
    children: "ignored",
  }))).toBe("<div><em>raw</em></div>");
  expect(String(jsx("div", { children: false }))).toBe("<div></div>");

  const asyncOut = jsx("div", { children: Promise.resolve("later") });
  expect(await collect(asAsyncIterable(asyncOut as Renderable))).toBe("<div>later</div>");
});

test("jsx-runtime invokes childless components with their props", () => {
  function Label(props: { text: string }) {
    return h("span", { className: "label" }, props.text);
  }
  const out = jsx(Label, { text: "fast" });
  expect(String(out)).toBe('<span class="label">fast</span>');
});

test("jsx-runtime preserves component children normalization", () => {
  function Wrapper(props: { children?: any }) {
    return h("section", null, props.children);
  }
  expect(String(jsx(Wrapper, { children: "one" }))).toBe("<section>one</section>");
  expect(String(jsx(Wrapper, { children: ["one", "two"] }))).toBe("<section>onetwo</section>");
  expect(String(jsx(Wrapper, { children: ["one", null, ["two", false]] }))).toBe(
    "<section>onetwo</section>",
  );
});

// ── Suspense ──────────────────────────────────────────────────────────────

test("Suspense with sync children renders inline (no boundary)", () => {
  // Suspense as a function call — directly mimicking a JSX call site.
  const result = Suspense({ fallback: "loading", children: "instant" });
  expect(result).toBe("instant");
});

test("Suspense with async children emits placeholder then swap", async () => {
  async function Slow(): Promise<SettledRenderable> {
    // simulate a tick of delay so this is genuinely async
    await new Promise((r) => setImmediate(r));
    return h("p", null, "real");
  }
  // <Suspense fallback={...}><Slow /></Suspense>
  const tree = h(
    "main",
    null,
    Suspense({ fallback: h("p", null, "loading"), children: h(Slow, null) }),
  );
  const html = await collect(
    asAsyncIterable(tree as any),
  );
  // Placeholder MUST appear; out-of-order template appears AFTER the
  // shell finishes. Here we collected the full output so both are in.
  expect(html).toContain('<bext-suspense data-id="1"><p>loading</p></bext-suspense>');
  // Note: collect() drains the *element-level* iterator. Out-of-order
  // pending boundaries are flushed by `renderToStream`, not by raw
  // element iteration, so we test that explicitly below.
});

test("renderToStream emits shell + out-of-order template + swap script", async () => {
  async function Slow(): Promise<SettledRenderable> {
    await new Promise((r) => setImmediate(r));
    return h("p", null, "loaded-content");
  }
  function Page() {
    return h(
      "main",
      null,
      h("h1", null, "Hello"),
      Suspense({
        fallback: h("p", null, "Loading…"),
        children: h(Slow, null),
      }),
    );
  }

  const chunks: string[] = [];
  for await (const c of renderToStream(Page, {})) chunks.push(c);
  const full = chunks.join("");

  // Shell came first, including the placeholder.
  const placeholderIdx = full.indexOf('<bext-suspense data-id="1">');
  const templateIdx = full.indexOf('<template data-suspense-real="1">');
  const scriptIdx = full.indexOf("__bextSuspense.swap(1)");

  expect(placeholderIdx).toBeGreaterThan(-1);
  expect(templateIdx).toBeGreaterThan(placeholderIdx);
  expect(scriptIdx).toBeGreaterThan(templateIdx);

  // Real content shows up in the template, NOT in the shell.
  expect(full).toContain("<template data-suspense-real=\"1\"><p>loaded-content</p></template>");
  // Placeholder content is the fallback only.
  expect(full).toContain('<bext-suspense data-id="1"><p>Loading…</p></bext-suspense>');
});

test("renderToStream resolves nested Suspense boundaries in subsequent passes", async () => {
  async function Inner(): Promise<SettledRenderable> {
    await new Promise((r) => setImmediate(r));
    return h("span", null, "inner-real");
  }
  async function Outer(): Promise<SettledRenderable> {
    await new Promise((r) => setImmediate(r));
    return Suspense({
      fallback: h("span", null, "inner-loading"),
      children: h(Inner, null),
    });
  }
  function Page() {
    return Suspense({
      fallback: h("p", null, "outer-loading"),
      children: h(Outer, null),
    });
  }

  const chunks: string[] = [];
  for await (const c of renderToStream(Page, {})) chunks.push(c);
  const full = chunks.join("");

  // Both boundaries should resolve and emit their templates+scripts.
  expect(full).toContain('data-suspense-real="1"');
  expect(full).toContain('data-suspense-real="2"');
  expect(full).toContain("inner-real");
});

// ── Fragment ──────────────────────────────────────────────────────────────

test("Fragment with sync children is a string", () => {
  const out = Fragment({ children: ["a", "b", "c"] });
  expect(out).toBeInstanceOf(SafeHtml);
  expect(String(out)).toBe("abc");
});

test("Fragment with async child returns AsyncIterable", async () => {
  const out = Fragment({ children: [Promise.resolve("delayed")] });
  expect(typeof out).not.toBe("string");
  const html = await collect(asAsyncIterable(out as any));
  expect(html).toBe("delayed");
});
