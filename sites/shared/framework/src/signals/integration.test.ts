// End-to-end signals integration: render → embed → hydrate → click.
//
// Covers the full server→client trip: server emits HTML with markers,
// the page wraps it, the hydrator picks up the existing DOM, attaches
// reactivity, and DOM events drive signal updates that propagate
// through computeds back into the live DOM.

import { describe, expect, test, beforeEach } from "bun:test";
import { parseHTML } from "linkedom";
import { signal, computed } from "./core";
import { h } from "./jsx";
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

// A SignalCounter mirroring the prism-demo fixture (sites/prism-demo/
// src/components/SignalCounter.tsx). We can't import the .tsx file
// directly in this test because it uses the JSX pragma; reproduce the
// shape inline.
function SignalCounter(props: { initial?: number }) {
  const count = signal(props.initial ?? 0);
  const doubled = computed(() => count.value * 2);
  return h(
    "div",
    { dataCounter: "" },
    h("p", null,
      "Count: ", count, " (×2 = ", doubled, ")",
    ),
    h("button", { type: "button", onClick: () => { count.value++; } }, "+1"),
    h("button", { type: "button", onClick: () => { count.value--; } }, "-1"),
    h("button", { type: "button", onClick: () => { count.value = props.initial ?? 0; } }, "reset"),
  );
}

describe("signal counter end-to-end", () => {
  test("server-renders correct initial state with markers", () => {
    const html = String(signalsIsland("SignalCounter", SignalCounter, { initial: 5 }));
    expect(html).toContain('data-component="SignalCounter"');
    expect(html).toContain('data-runtime="signals"');
    // 4 reactive text bindings: count, doubled in <p>; per-button has none.
    expect(html).toContain("<!--bs0-->5<!--/bs0-->");
    expect(html).toContain("<!--bs1-->10<!--/bs1-->");
    // 3 handlers (+1, -1, reset).
    expect(html).toContain('data-bs-onclick="0"');
    expect(html).toContain('data-bs-onclick="1"');
    expect(html).toContain('data-bs-onclick="2"');
    // Initial props serialized into the data-props attribute.
    expect(html).toContain(`data-props='{"initial":5}'`);
  });

  test("hydration: +1 increments count and doubled", () => {
    const html = signalsIsland("SignalCounter", SignalCounter, { initial: 5 });
    document.body.innerHTML = html;
    const island = document.querySelector(
      'bext-island[data-runtime="signals"][data-component="SignalCounter"]',
    ) as any;
    expect(island).toBeTruthy();

    hydrateSignalsIsland(island, SignalCounter, { initial: 5 });
    const buttons = island.querySelectorAll("button");
    expect(buttons.length).toBe(3);
    expect(island.textContent).toContain("Count: 5");
    expect(island.textContent).toContain("×2 = 10");

    buttons[0].click(); // +1
    expect(island.textContent).toContain("Count: 6");
    expect(island.textContent).toContain("×2 = 12");

    buttons[0].click(); // +1
    buttons[0].click(); // +1
    expect(island.textContent).toContain("Count: 8");
    expect(island.textContent).toContain("×2 = 16");

    buttons[1].click(); // -1
    expect(island.textContent).toContain("Count: 7");
    expect(island.textContent).toContain("×2 = 14");

    buttons[2].click(); // reset
    expect(island.textContent).toContain("Count: 5");
    expect(island.textContent).toContain("×2 = 10");
  });

  test("post-hydration DOM is clean (no data-bs-* leftovers)", () => {
    const html = signalsIsland("SignalCounter", SignalCounter, { initial: 0 });
    document.body.innerHTML = html;
    const island = document.querySelector("bext-island") as any;
    hydrateSignalsIsland(island, SignalCounter, { initial: 0 });
    // No more data-bs-onclick attributes after hydration.
    expect(island.querySelector("[data-bs-onclick]")).toBeNull();
    // No data-bs-attr* either.
    expect(island.querySelector('[class*="data-bs-attr"]')).toBeNull();
  });

  test("two SignalCounter islands on the same page hydrate independently", () => {
    const a = signalsIsland("SignalCounter", SignalCounter, { initial: 1 });
    const b = signalsIsland("SignalCounter", SignalCounter, { initial: 100 });
    document.body.innerHTML = a + b;
    const islands = document.querySelectorAll("bext-island");
    expect(islands.length).toBe(2);

    // Each island runs Component(props) again — fresh signals per mount.
    hydrateSignalsIsland(islands[0] as any, SignalCounter, { initial: 1 });
    hydrateSignalsIsland(islands[1] as any, SignalCounter, { initial: 100 });

    expect(islands[0].textContent).toContain("Count: 1");
    expect(islands[1].textContent).toContain("Count: 100");

    (islands[0] as any).querySelector("button").click(); // first island's +1
    expect(islands[0].textContent).toContain("Count: 2");
    // Second island unchanged.
    expect(islands[1].textContent).toContain("Count: 100");
  });
});
