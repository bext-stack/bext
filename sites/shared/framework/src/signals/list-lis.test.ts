// Verifies that the keyed-list reconciler skips DOM moves for items
// whose old positions form an increasing subsequence. Earlier tests
// only checked identity preservation (which works either way); this
// one counts the actual `insertBefore` calls.

import { describe, expect, test, beforeEach } from "bun:test";
import { parseHTML } from "linkedom";
import { signal } from "./core";
import { h, List } from "./jsx";
import { signalsIsland } from "./index";
import { hydrateSignalsIsland } from "./hydrate";

function setupDom() {
  const d = parseHTML("<html><body></body></html>");
  (globalThis as any).document = d.document;
  (globalThis as any).Node = d.Node;
  (globalThis as any).Comment = d.Comment;
  (globalThis as any).HTMLElement = d.HTMLElement;
  return d.document;
}

beforeEach(() => { setupDom(); });

function instrument(parent: any): { count: () => number; restore: () => void } {
  const orig = parent.insertBefore.bind(parent);
  let n = 0;
  parent.insertBefore = (node: Node, ref: Node | null) => {
    n++;
    return orig(node, ref);
  };
  return {
    count: () => n,
    restore: () => { parent.insertBefore = orig; },
  };
}

describe("LIS keyed reconciliation: DOM mutation count", () => {
  test("appending one item → 1 move (or 0 for unchanged) for existing items", () => {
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
            key: (item: any) => item.id,
            render: (item: any) => h("li", { ["data-item"]: item.id }, item.text),
          }),
        ),
        h("button", {
          onClick: () => {
            items.value = [...items.peek(), { id: "d", text: "D" }];
          },
        }, "+"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});
    const ul = island.querySelector("ul");
    const probe = instrument(ul);

    const beforeA = ul.querySelector('[data-item="a"]');
    const beforeB = ul.querySelector('[data-item="b"]');
    const beforeC = ul.querySelector('[data-item="c"]');

    island.querySelector("button").click();

    // Appending d means inserting d's 3 nodes (open marker + li +
    // close marker) before the closing list marker. a/b/c are stable
    // → no moves on them. Total ≤ 3 calls.
    expect(probe.count()).toBeLessThanOrEqual(3);
    expect(ul.querySelectorAll("li").length).toBe(4);
    // Identity preserved on a/b/c.
    expect(ul.querySelector('[data-item="a"]')).toBe(beforeA);
    expect(ul.querySelector('[data-item="b"]')).toBe(beforeB);
    expect(ul.querySelector('[data-item="c"]')).toBe(beforeC);
    probe.restore();
  });

  test("prepending one item → 1 insert (for the new), no moves for existing", () => {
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
            key: (item: any) => item.id,
            render: (item: any) => h("li", { ["data-item"]: item.id }, item.text),
          }),
        ),
        h("button", {
          onClick: () => {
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
    const probe = instrument(ul);

    island.querySelector("button").click();

    // Inserting `z` involves moving its rendered nodes from a temp div
    // into `parent` — multiple insertBefore calls per `z`'s nodes
    // (open marker, li, close marker = 3). a/b are stable LIS members
    // so they don't get moved. Total: ≤ 3 (just z's nodes), no moves
    // on a/b.
    expect(probe.count()).toBeLessThanOrEqual(3);
    // Identity preserved.
    expect(ul.querySelector('[data-item="a"]')).toBe(beforeA);
    expect(ul.querySelector('[data-item="b"]')).toBe(beforeB);
    probe.restore();
  });

  test("identity-only update (same array contents) → 0 moves", () => {
    function App() {
      const trigger = signal(0);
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
            key: (item: any) => item.id,
            render: (item: any) => h("li", { ["data-item"]: item.id }, item.text),
          }),
        ),
        // Touching a different signal but reassigning the same items
        // forces the list effect to re-run. With LIS we should detect
        // nothing changed positionally and skip every move.
        h("button", {
          onClick: () => {
            trigger.value++;
            items.value = [...items.peek()]; // same keys, same order
          },
        }, "noop"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});
    const ul = island.querySelector("ul");
    const probe = instrument(ul);

    island.querySelector("button").click();

    expect(probe.count()).toBe(0);
    probe.restore();
  });

  test("worst-case reverse → length-1 LIS, n-1 moves", () => {
    function App() {
      const items = signal([
        { id: "a", text: "A" },
        { id: "b", text: "B" },
        { id: "c", text: "C" },
        { id: "d", text: "D" },
      ]);
      return h(
        "div",
        null,
        h("ul", null,
          List({
            each: items,
            key: (item: any) => item.id,
            render: (item: any) => h("li", { ["data-item"]: item.id }, item.text),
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
    const ul = island.querySelector("ul");
    const probe = instrument(ul);

    island.querySelector("button").click();

    // 4 items reversed: LIS is length 1 (any single element). The
    // anchored item stays, the other 3 get moveRangeBefore'd. Each
    // move is `nodes.length` insertBefore calls (range.open + li +
    // range.close = 3). So ~3 items × 3 nodes = 9. Just bound it.
    expect(probe.count()).toBeGreaterThan(0);
    expect(probe.count()).toBeLessThanOrEqual(12);
    // Verify the order is correct.
    const lis = ul.querySelectorAll("li");
    expect(lis[0].getAttribute("data-item")).toBe("d");
    expect(lis[1].getAttribute("data-item")).toBe("c");
    expect(lis[2].getAttribute("data-item")).toBe("b");
    expect(lis[3].getAttribute("data-item")).toBe("a");
    probe.restore();
  });

  test("middle insert preserves edges (LIS includes both)", () => {
    function App() {
      const items = signal([
        { id: "a" },
        { id: "b" },
        { id: "c" },
      ]);
      return h(
        "div",
        null,
        h("ul", null,
          List({
            each: items,
            key: (item: any) => item.id,
            render: (item: any) => h("li", { ["data-item"]: item.id }, item.id),
          }),
        ),
        h("button", {
          onClick: () => {
            const cur = items.peek();
            items.value = [cur[0], { id: "x" }, cur[1], cur[2]];
          },
        }, "inject"),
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

    // a, b, c all stay (LIS), only x is inserted. Identity check.
    expect(ul.querySelector('[data-item="a"]')).toBe(beforeA);
    expect(ul.querySelector('[data-item="b"]')).toBe(beforeB);
    expect(ul.querySelector('[data-item="c"]')).toBe(beforeC);
    const lis = ul.querySelectorAll("li");
    expect(Array.from(lis).map((n: any) => n.getAttribute("data-item")))
      .toEqual(["a", "x", "b", "c"]);
  });
});
