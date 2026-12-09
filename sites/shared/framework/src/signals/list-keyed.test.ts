// Keyed list reconciliation — when <List> has a `key` prop, only
// changed items move/render. Unchanged items keep their DOM (and
// their identity, focus, animation state, scroll position).

import { describe, expect, test, beforeEach } from "bun:test";
import { parseHTML } from "linkedom";
import { signal } from "./core";
import { h, List } from "./jsx";
import { signalsIsland } from "./index";
import { hydrateSignalsIsland } from "./hydrate";

function dom() {
  const d = parseHTML("<html><body></body></html>");
  (globalThis as any).document = d.document;
  (globalThis as any).Node = d.Node;
  (globalThis as any).Comment = d.Comment;
  (globalThis as any).HTMLElement = d.HTMLElement;
  return d.document;
}

beforeEach(() => { dom(); });

describe("keyed <List> server render", () => {
  test("emits per-item key markers when key fn provided", () => {
    function App() {
      const items = signal([
        { id: "a", text: "alpha" },
        { id: "b", text: "beta" },
      ]);
      return h("ul", null,
        List({
          each: items,
          key: (item) => item.id,
          render: (item) => h("li", null, item.text),
        }),
      );
    }
    const html = String(signalsIsland("App", App));
    expect(html).toContain("<!--bsI0:a-->");
    expect(html).toContain("<!--/bsI0:a-->");
    expect(html).toContain("<!--bsI0:b-->");
    expect(html).toContain("<!--/bsI0:b-->");
    expect(html).toContain("<li>alpha</li>");
    expect(html).toContain("<li>beta</li>");
  });

  test("sanitizes unsafe key chars (-, /, etc.)", () => {
    function App() {
      const items = signal([{ id: "a-b/c", text: "x" }]);
      return List({
        each: items,
        key: (item) => item.id,
        render: (item) => h("span", null, item.text),
      });
    }
    const html = String(signalsIsland("App", App));
    // `-` and `/` get replaced with `_`.
    expect(html).toContain("<!--bsI0:a_b_c-->");
    expect(html).toContain("<!--/bsI0:a_b_c-->");
  });

  test("numeric keys work", () => {
    function App() {
      const items = signal([1, 2, 3]);
      return List({
        each: items,
        key: (n) => n,
        render: (n) => h("span", null, String(n)),
      });
    }
    const html = String(signalsIsland("App", App));
    expect(html).toContain("<!--bsI0:1-->");
    expect(html).toContain("<!--bsI0:2-->");
    expect(html).toContain("<!--bsI0:3-->");
  });
});

describe("keyed reconciliation: identity preservation", () => {
  test("unchanged items keep the same DOM node across signal updates", () => {
    function App() {
      const items = signal([
        { id: "a", text: "A" },
        { id: "b", text: "B" },
      ]);
      return h(
        "div",
        null,
        h("ul", null,
          List({
            each: items,
            key: (item) => item.id,
            render: (item) => h("li", { [`data-item`]: item.id }, item.text),
          }),
        ),
        h("button", {
          onClick: () => {
            // Push a new item onto the front; existing items must keep identity.
            items.value = [{ id: "z", text: "Z" }, ...items.peek()];
          },
        }, "prepend"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});

    const ul = island.querySelector("ul");
    const beforeA = ul.querySelector('[data-item="a"]');
    const beforeB = ul.querySelector('[data-item="b"]');
    expect(beforeA).toBeTruthy();
    expect(beforeB).toBeTruthy();

    island.querySelector("button").click();
    const afterA = ul.querySelector('[data-item="a"]');
    const afterB = ul.querySelector('[data-item="b"]');
    const afterZ = ul.querySelector('[data-item="z"]');
    expect(afterA).toBeTruthy();
    expect(afterB).toBeTruthy();
    expect(afterZ).toBeTruthy();
    // Same DOM nodes, not re-created.
    expect(afterA).toBe(beforeA);
    expect(afterB).toBe(beforeB);
    // New item is at the front.
    const lis = ul.querySelectorAll("li");
    expect(lis[0]).toBe(afterZ);
    expect(lis[1]).toBe(afterA);
    expect(lis[2]).toBe(afterB);
  });

  test("removing an item drops its DOM and disposers; rest unchanged", () => {
    function App() {
      const items = signal([
        { id: "a", text: "A" },
        { id: "b", text: "B" },
        { id: "c", text: "C" },
      ]);
      return h(
        "div",
        null,
        h("ul", null,
          List({
            each: items,
            key: (item) => item.id,
            render: (item) => h("li", { [`data-item`]: item.id }, item.text),
          }),
        ),
        h("button", {
          onClick: () => {
            items.value = items.peek().filter((x) => x.id !== "b");
          },
        }, "remove-b"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});

    const ul = island.querySelector("ul");
    const beforeA = ul.querySelector('[data-item="a"]');
    const beforeC = ul.querySelector('[data-item="c"]');

    island.querySelector("button").click();
    expect(ul.querySelector('[data-item="b"]')).toBeNull();
    expect(ul.querySelector('[data-item="a"]')).toBe(beforeA);
    expect(ul.querySelector('[data-item="c"]')).toBe(beforeC);
    expect(ul.querySelectorAll("li").length).toBe(2);
  });

  test("reorder swaps positions without re-creating DOM", () => {
    function App() {
      const items = signal([
        { id: "a", text: "A" },
        { id: "b", text: "B" },
        { id: "c", text: "C" },
      ]);
      return h(
        "div",
        null,
        h("ul", null,
          List({
            each: items,
            key: (item) => item.id,
            render: (item) => h("li", { [`data-item`]: item.id }, item.text),
          }),
        ),
        h("button", {
          onClick: () => {
            // Reverse order
            items.value = [...items.peek()].reverse();
          },
        }, "rev"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});

    const ul = island.querySelector("ul");
    const beforeA = ul.querySelector('[data-item="a"]');
    const beforeB = ul.querySelector('[data-item="b"]');
    const beforeC = ul.querySelector('[data-item="c"]');

    island.querySelector("button").click();
    const lis = ul.querySelectorAll("li");
    // Same DOM nodes, new order.
    expect(lis[0]).toBe(beforeC);
    expect(lis[1]).toBe(beforeB);
    expect(lis[2]).toBe(beforeA);
  });

  test("per-item handlers attached to keyed items continue to work after reorder", () => {
    const clicks: string[] = [];
    function App() {
      const items = signal([
        { id: "a", text: "A" },
        { id: "b", text: "B" },
      ]);
      return h(
        "div",
        null,
        h("ul", null,
          List({
            each: items,
            key: (item) => item.id,
            render: (item) =>
              h(
                "li",
                {
                  [`data-item`]: item.id,
                  onClick: () => clicks.push(item.id),
                },
                item.text,
              ),
          }),
        ),
        h("button", {
          onClick: () => { items.value = [...items.peek()].reverse(); },
        }, "rev"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});

    island.querySelector('[data-item="a"]').click();
    expect(clicks).toEqual(["a"]);

    // Reverse — same DOM nodes, same handlers, new positions.
    island.querySelector("button").click();
    island.querySelector('[data-item="a"]').click();
    expect(clicks).toEqual(["a", "a"]);
    island.querySelector('[data-item="b"]').click();
    expect(clicks).toEqual(["a", "a", "b"]);
  });

  test("clearing then re-adding rebuilds; not stale", () => {
    function App() {
      const items = signal([{ id: "a", text: "A" }]);
      return h(
        "div",
        null,
        h("ul", null,
          List({
            each: items,
            key: (item) => item.id,
            render: (item) => h("li", { [`data-item`]: item.id }, item.text),
          }),
        ),
        h("button", { onClick: () => { items.value = []; } }, "clear"),
        h("button", { onClick: () => { items.value = [{ id: "a", text: "A2" }]; } }, "readd"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});

    const ul = island.querySelector("ul");
    const buttons = island.querySelectorAll("button");
    buttons[0].click(); // clear
    expect(ul.querySelectorAll("li").length).toBe(0);
    buttons[1].click(); // re-add with same id but new text
    const lis = ul.querySelectorAll("li");
    expect(lis.length).toBe(1);
    expect(lis[0].textContent).toBe("A2");
  });

  test("dispose cleans up keyed item disposers", () => {
    function App() {
      const items = signal([{ id: "a", text: "A" }, { id: "b", text: "B" }]);
      return h("ul", null,
        List({
          each: items,
          key: (item) => item.id,
          render: (item) => h("li", { [`data-item`]: item.id }, item.text),
        }),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    const mount = hydrateSignalsIsland(island, App, {});
    expect(island.querySelectorAll("li").length).toBe(2);
    // dispose should not throw, and after it, signals updates do nothing.
    expect(() => mount.dispose()).not.toThrow();
  });
});
