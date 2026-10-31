// End-to-end hydration tests with happy-dom.
//
// We render a component to HTML on "server" mode, drop it into a
// happy-dom document, run `hydrateSignalsIsland`, then drive signal
// updates / DOM events and assert the page reflects them.

import { describe, expect, test, beforeEach } from "bun:test";
import { parseHTML } from "linkedom";
import { signal, computed } from "./core";
import { h, createRenderContext, setRenderContext } from "./jsx";
import { renderSignalsToString, wrapSignalsIsland } from "./server";
import { hydrateSignalsIsland } from "./hydrate";

function setupDom(): { document: any } {
  const dom = parseHTML("<html><body></body></html>");
  // Expose the globals our hydrator uses.
  (globalThis as any).document = dom.document;
  (globalThis as any).Node = dom.Node;
  (globalThis as any).Comment = dom.Comment;
  (globalThis as any).HTMLElement = dom.HTMLElement;
  return { document: dom.document };
}

beforeEach(() => {
  setupDom();
});

describe("hydration: text bindings", () => {
  test("counter — server-rendered initial value, client increments via handler", () => {
    function Counter() {
      const count = signal(0);
      return h(
        "button",
        { onClick: () => { count.value++; } },
        "Count: ",
        count,
      );
    }

    // Server render → HTML string with markers.
    const result = renderSignalsToString(Counter);
    expect(result.html).toContain("<!--bs0-->0<!--/bs0-->");
    expect(result.html).toContain('data-bs-onclick="0"');

    // Drop into a doc.
    const wrapped = wrapSignalsIsland("Counter", result);
    document.body.innerHTML = wrapped;
    const island = document.querySelector("bext-island") as any;
    expect(island).toBeTruthy();
    expect(island.textContent).toContain("Count: 0");

    // Hydrate.
    hydrateSignalsIsland(island, Counter, {});
    // After hydration the marker comments should have been swapped
    // for a Text node and the data-bs-onclick attribute removed.
    expect(island.querySelector("[data-bs-onclick]")).toBeNull();

    // Click the button.
    const btn = island.querySelector("button");
    btn.click();
    expect(island.textContent).toContain("Count: 1");
    btn.click();
    btn.click();
    expect(island.textContent).toContain("Count: 3");
  });

  test("computed text updates when its inputs change", () => {
    function Sum() {
      const a = signal(2);
      const b = signal(3);
      const total = computed(() => a.value + b.value);
      return h(
        "div",
        null,
        h("button", { onClick: () => { a.value++; } }, "+a"),
        " ",
        total,
      );
    }
    const result = renderSignalsToString(Sum);
    document.body.innerHTML = wrapSignalsIsland("Sum", result);
    const island = document.querySelector("bext-island") as any;
    expect(island.textContent).toContain(" 5");
    hydrateSignalsIsland(island, Sum, {});
    island.querySelector("button").click();
    expect(island.textContent).toContain(" 6");
  });

  test("conditional branches via thunk child", () => {
    function Toggle() {
      const on = signal(false);
      return h(
        "div",
        null,
        h("button", { onClick: () => { on.value = !on.value; } }, "toggle"),
        " ",
        () => (on.value ? "ON" : "off"),
      );
    }
    const result = renderSignalsToString(Toggle);
    document.body.innerHTML = wrapSignalsIsland("Toggle", result);
    const island = document.querySelector("bext-island") as any;
    expect(island.textContent).toContain(" off");
    hydrateSignalsIsland(island, Toggle, {});
    island.querySelector("button").click();
    expect(island.textContent).toContain(" ON");
    island.querySelector("button").click();
    expect(island.textContent).toContain(" off");
  });
});

describe("hydration: attribute bindings", () => {
  test("class attribute reacts to signal changes", () => {
    function Tag() {
      const cls = signal("idle");
      return h(
        "div",
        null,
        h("span", { className: cls }, "x"),
        h("button", { onClick: () => { cls.value = "active"; } }, "go"),
      );
    }
    const result = renderSignalsToString(Tag);
    document.body.innerHTML = wrapSignalsIsland("Tag", result);
    const island = document.querySelector("bext-island") as any;
    const span = island.querySelector("span");
    expect(span.getAttribute("class")).toBe("idle");
    hydrateSignalsIsland(island, Tag, {});
    expect(span.hasAttribute("data-bs-attr0")).toBe(false);
    island.querySelector("button").click();
    expect(span.getAttribute("class")).toBe("active");
  });

  test("boolean attribute with reactive false → removed", () => {
    function Btn() {
      const disabled = signal(true);
      return h(
        "div",
        null,
        h("button", { disabled, onClick: () => {} }, "click"),
        h("button", { onClick: () => { disabled.value = false; } }, "enable"),
      );
    }
    const result = renderSignalsToString(Btn);
    document.body.innerHTML = wrapSignalsIsland("Btn", result);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, Btn, {});
    const buttons = island.querySelectorAll("button");
    // Note: with reactive boolean true, server renders `data-bs-attr0="disabled" disabled`
    expect(buttons[0].hasAttribute("disabled")).toBe(true);
    buttons[1].click();
    expect(buttons[0].hasAttribute("disabled")).toBe(false);
  });
});

describe("hydration: dispose", () => {
  test("dispose() stops further reactivity", () => {
    function App() {
      const c = signal(0);
      return h(
        "div",
        null,
        h("button", { onClick: () => { c.value++; } }, "+"),
        " ",
        c,
      );
    }
    const result = renderSignalsToString(App);
    document.body.innerHTML = wrapSignalsIsland("App", result);
    const island = document.querySelector("bext-island") as any;
    const mount = hydrateSignalsIsland(island, App, {});
    island.querySelector("button").click();
    expect(island.textContent).toContain(" 1");
    mount.dispose();
    // After dispose, the click handler is detached; further clicks
    // don't reach the (now-disposed) effect either.
    island.querySelector("button").click();
    // Text didn't update; should still be 1.
    expect(island.textContent).toContain(" 1");
  });
});

describe("ID parity (server vs client)", () => {
  test("same Component invocation allocates the same marker count", () => {
    function App() {
      const a = signal(1);
      const b = signal(2);
      return h(
        "div",
        { className: a },
        h("span", null, b),
        h("button", { onClick: () => {} }, "x"),
      );
    }
    const sCtx = createRenderContext("server");
    setRenderContext(sCtx);
    h(App, null);
    setRenderContext(null);

    const cCtx = createRenderContext("client");
    setRenderContext(cCtx);
    h(App, null);
    setRenderContext(null);

    expect(sCtx.nextMarker).toBe(cCtx.nextMarker);
    expect(sCtx.nextHandler).toBe(cCtx.nextHandler);
  });
});
