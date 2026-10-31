import { describe, expect, test, beforeEach } from "bun:test";
import { signal, computed } from "./core";
import { h, Fragment, createRenderContext, setRenderContext } from "./jsx";

beforeEach(() => {
  setRenderContext(createRenderContext("server"));
});

describe("h() — server mode", () => {
  test("static element", () => {
    const out = h("div", { className: "x" }, "hello");
    expect(out).toBe('<div class="x">hello</div>');
  });

  test("escapes attribute values", () => {
    const out = h("div", { title: 'he said "hi" & <bye>' }, "ok");
    expect(out).toContain('title="he said &quot;hi&quot; &amp; &lt;bye&gt;"');
  });

  test("void element has no closing tag", () => {
    expect(h("br", null)).toBe("<br>");
    expect(h("img", { src: "/x.png", alt: "x" })).toBe('<img src="/x.png" alt="x">');
  });

  test("dangerouslySetInnerHTML bypasses children + escape", () => {
    const out = h("div", { dangerouslySetInnerHTML: { __html: "<b>raw</b>" } });
    expect(out).toBe("<div><b>raw</b></div>");
  });

  test("style object serializes to CSS", () => {
    const out = h("div", { style: { fontSize: 16, color: "red" } });
    expect(out).toBe('<div style="font-size:16;color:red"></div>');
  });

  test("className alias", () => {
    expect(h("p", { className: "x y" })).toBe('<p class="x y"></p>');
  });

  test("boolean true emits bare attr", () => {
    expect(h("input", { disabled: true, type: "text" })).toBe(
      '<input disabled type="text">',
    );
  });

  test("null/false attrs are dropped", () => {
    expect(h("div", { hidden: false, title: null })).toBe("<div></div>");
  });

  test("function component", () => {
    function Card({ title }: { title: string }) {
      return h("h2", null, title);
    }
    expect(h(Card, { title: "Hi" })).toBe("<h2>Hi</h2>");
  });
});

describe("h() — reactive markers (server mode)", () => {
  test("signal as text child emits paired markers + initial value", () => {
    const c = signal(7);
    const out = h("span", null, "Count: ", c);
    expect(out).toBe("<span>Count: <!--bs0-->7<!--/bs0--></span>");
  });

  test("multiple signals get distinct IDs", () => {
    const a = signal(1);
    const b = signal(2);
    const out = h("p", null, a, " / ", b);
    expect(out).toBe("<p><!--bs0-->1<!--/bs0--> / <!--bs1-->2<!--/bs1--></p>");
  });

  test("computed renders like a signal", () => {
    const a = signal(2);
    const c = computed(() => a.value * 10);
    const out = h("span", null, c);
    expect(out).toBe("<span><!--bs0-->20<!--/bs0--></span>");
  });

  test("thunk child treated as reactive", () => {
    const out = h("span", null, () => "live");
    expect(out).toBe("<span><!--bs0-->live<!--/bs0--></span>");
  });

  test("escapes initial reactive text", () => {
    const s = signal("<x>");
    const out = h("span", null, s);
    expect(out).toBe("<span><!--bs0-->&lt;x&gt;<!--/bs0--></span>");
  });

  test("event handler emits data-bs-on attr with index, no inline onclick", () => {
    const out = h("button", { onClick: () => {} }, "ok");
    expect(out).toContain('data-bs-onclick="0"');
    // No bare `onclick="..."` (must match boundary, not the data- prefix).
    expect(out).not.toMatch(/(?:^|[\s>])onclick=/);
  });

  test("multiple handlers get distinct indices", () => {
    const out = h(
      "div",
      null,
      h("button", { onClick: () => {} }, "a"),
      h("button", { onInput: () => {} }, "b"),
    );
    expect(out).toContain('data-bs-onclick="0"');
    expect(out).toContain('data-bs-oninput="1"');
  });

  test("reactive attribute emits placeholder marker + initial value", () => {
    const cls = signal("red");
    const out = h("div", { className: cls }, "x");
    expect(out).toContain('data-bs-attr0="class"');
    expect(out).toContain('class="red"');
  });

  test("server mode does NOT collect handlers/bindings into ctx", () => {
    const ctx = createRenderContext("server");
    setRenderContext(ctx);
    const c = signal(0);
    h("button", { onClick: () => {} }, c);
    expect(ctx.handlers).toEqual([]);
    expect(ctx.bindings).toEqual([]);
    // counters DID advance though — so IDs match client.
    expect(ctx.nextHandler).toBe(1);
    expect(ctx.nextMarker).toBe(1);
  });
});

describe("h() — client mode", () => {
  test("collects handlers in order", () => {
    const ctx = createRenderContext("client");
    setRenderContext(ctx);
    const fn1 = () => "a";
    const fn2 = () => "b";
    h("button", { onClick: fn1, onMouseOver: fn2 }, "x");
    expect(ctx.handlers[0]).toBe(fn1);
    expect(ctx.handlers[1]).toBe(fn2);
  });

  test("collects text bindings", () => {
    const ctx = createRenderContext("client");
    setRenderContext(ctx);
    const c = signal(5);
    h("p", null, c);
    expect(ctx.bindings).toHaveLength(1);
    expect(ctx.bindings[0]).toMatchObject({ type: "text", markerId: 0 });
  });

  test("collects attr bindings", () => {
    const ctx = createRenderContext("client");
    setRenderContext(ctx);
    const cls = signal("active");
    h("div", { className: cls });
    expect(ctx.bindings).toHaveLength(1);
    expect(ctx.bindings[0]).toMatchObject({ type: "attr", markerId: 0, name: "class" });
  });

  test("counter parity — server and client allocate IDs in same order", () => {
    function App() {
      const c = signal(0);
      return h("button", { onClick: () => {} }, "Count: ", c);
    }
    const sCtx = createRenderContext("server");
    setRenderContext(sCtx);
    h(App, null);
    const cCtx = createRenderContext("client");
    setRenderContext(cCtx);
    h(App, null);
    expect(sCtx.nextHandler).toBe(cCtx.nextHandler);
    expect(sCtx.nextMarker).toBe(cCtx.nextMarker);
  });
});

describe("Fragment", () => {
  test("renders children only", () => {
    const out = Fragment({ children: [h("a", null), h("b", null)] });
    expect(out).toBe("<a></a><b></b>");
  });

  test("reactive child in fragment gets a marker", () => {
    const c = signal(1);
    const out = Fragment({ children: [c] });
    expect(out).toBe("<!--bs0-->1<!--/bs0-->");
  });
});
