// Reactive list tests — server render, hydrate, signal pushes/removes
// drive DOM updates inside the list range without re-rendering the
// surrounding markup.

import { describe, expect, test, beforeEach } from "bun:test";
import { parseHTML } from "linkedom";
import { signal } from "./core";
import { h, Fragment, List } from "./jsx";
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

describe("<List> server render", () => {
  test("emits paired list markers around items", () => {
    function App() {
      const items = signal(["a", "b", "c"]);
      return h(
        "ul",
        null,
        List({
          each: items,
          render: (x) => h("li", null, x),
        }),
      );
    }
    const html = String(signalsIsland("App", App));
    expect(html).toContain("<!--bsList0-->");
    expect(html).toContain("<!--/bsList0-->");
    expect(html).toContain("<li>a</li>");
    expect(html).toContain("<li>b</li>");
    expect(html).toContain("<li>c</li>");
  });

  test("empty array still emits markers", () => {
    function App() {
      const items = signal<string[]>([]);
      return h(
        "ul",
        null,
        List({ each: items, render: (x) => h("li", null, x) }),
      );
    }
    const html = String(signalsIsland("App", App));
    expect(html).toContain("<!--bsList0--><!--/bsList0-->");
  });

  test("works with thunk source", () => {
    function App() {
      const items = signal([1, 2]);
      return List({
        each: () => items.peek().map((n) => n * 10),
        render: (x) => h("span", null, String(x)),
      });
    }
    const html = String(signalsIsland("App", App));
    expect(html).toContain("<span>10</span>");
    expect(html).toContain("<span>20</span>");
  });
});

describe("<List> hydration: append / remove / replace", () => {
  test("push adds new <li> nodes; pop removes them", () => {
    function App() {
      const items = signal(["a", "b"]);
      return h(
        "div",
        null,
        h("ul", null,
          List({ each: items, render: (x) => h("li", null, x) }),
        ),
        h("button", { onClick: () => { items.value = [...items.peek(), "c"]; } }, "+"),
        h("button", { onClick: () => { items.value = items.peek().slice(0, -1); } }, "-"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});

    const ul = island.querySelector("ul");
    expect(ul.querySelectorAll("li").length).toBe(2);

    const buttons = island.querySelectorAll("button");
    buttons[0].click(); // +
    expect(ul.querySelectorAll("li").length).toBe(3);
    expect(ul.textContent).toContain("c");

    buttons[0].click(); // +
    buttons[0].click(); // +
    expect(ul.querySelectorAll("li").length).toBe(5);

    buttons[1].click(); // -
    expect(ul.querySelectorAll("li").length).toBe(4);
  });

  test("replace whole array", () => {
    function App() {
      const items = signal(["x"]);
      return h(
        "div",
        null,
        h("ul", null,
          List({ each: items, render: (x) => h("li", null, x) }),
        ),
        h("button", { onClick: () => { items.value = ["a", "b", "c"]; } }, "go"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});

    const ul = island.querySelector("ul");
    expect(ul.querySelectorAll("li").length).toBe(1);
    expect(ul.textContent).toBe("x");

    island.querySelector("button").click();
    expect(ul.querySelectorAll("li").length).toBe(3);
    expect(ul.textContent).toContain("a");
    expect(ul.textContent).toContain("b");
    expect(ul.textContent).toContain("c");
  });

  test("clear to empty", () => {
    function App() {
      const items = signal([1, 2, 3]);
      return h(
        "div",
        null,
        h("ul", null,
          List({ each: items, render: (n) => h("li", null, String(n)) }),
        ),
        h("button", { onClick: () => { items.value = []; } }, "clear"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});
    expect(island.querySelectorAll("li").length).toBe(3);
    island.querySelector("button").click();
    expect(island.querySelectorAll("li").length).toBe(0);
  });

  test("per-item handlers attach after re-render", () => {
    const clicks: string[] = [];
    function App() {
      const items = signal(["a", "b"]);
      return h(
        "div",
        null,
        h("ul", null,
          List({
            each: items,
            render: (x) => h("li", { onClick: () => clicks.push(x) }, x),
          }),
        ),
        h("button", { onClick: () => { items.value = ["x", "y", "z"]; } }, "swap"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, App, {});

    // Initial items: handlers were collected in the OUTER ctx during
    // the first run, so they're already attached.
    const items0 = island.querySelectorAll("li");
    items0[0].click();
    expect(clicks).toEqual(["a"]);

    // Trigger re-render with new items.
    island.querySelector("button").click();
    const items1 = island.querySelectorAll("li");
    expect(items1.length).toBe(3);
    items1[2].click();
    expect(clicks).toEqual(["a", "z"]);
  });

  test("dispose stops list reactivity", () => {
    function App() {
      const items = signal([1]);
      return h(
        "div",
        null,
        h("ul", null,
          List({ each: items, render: (n) => h("li", null, String(n)) }),
        ),
        h("button", { onClick: () => { items.value = [...items.peek(), items.peek().length + 1]; } }, "+"),
      );
    }
    document.body.innerHTML = signalsIsland("App", App);
    const island = document.querySelector("bext-island") as any;
    const mount = hydrateSignalsIsland(island, App, {});
    expect(island.querySelectorAll("li").length).toBe(1);
    island.querySelector("button").click();
    expect(island.querySelectorAll("li").length).toBe(2);
    mount.dispose();
    island.querySelector("button").click();
    // After dispose, list effect doesn't re-run.
    expect(island.querySelectorAll("li").length).toBe(2);
  });
});
