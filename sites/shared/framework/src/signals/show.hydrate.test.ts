// Hydration tests for <Show>/<Switch>/<Match>: render on the server,
// drop into happy-dom, hydrate, flip signals, assert the inner DOM
// swaps to the new branch (and that handlers/text-bindings INSIDE the
// new branch work after the swap).

import { describe, expect, test, beforeEach } from "bun:test";
import { parseHTML } from "linkedom";
import { signal } from "./core";
import { h, Show, Switch, Match, createRenderContext, setRenderContext } from "./jsx";
import { renderSignalsToString } from "./server";
import { hydrateSignalsIsland } from "./hydrate";

function setupDom(): { document: any } {
  const dom = parseHTML("<html><body></body></html>");
  (globalThis as any).document = dom.document;
  (globalThis as any).Node = dom.Node;
  (globalThis as any).Comment = dom.Comment;
  (globalThis as any).HTMLElement = dom.HTMLElement;
  return { document: dom.document };
}

beforeEach(() => {
  setupDom();
});

describe("Show — hydration", () => {
  test("flips between body and fallback when condition changes", () => {
    const loading = signal(true);

    function Page() {
      return Show({
        when: loading,
        body: () => h("p", { class: "loading" }, "loading"),
        fallback: () => h("p", { class: "ready" }, "ready"),
      });
    }

    // Server render — emits the active branch (loading=true → body).
    const ssr = renderSignalsToString(Page);
    expect(ssr.html).toContain('<p class="loading">loading</p>');
    expect(ssr.html).not.toContain("ready");

    // Drop into a real island element and hydrate.
    const root = document.createElement("bext-island");
    root.innerHTML = ssr.html;
    document.body.appendChild(root);

    hydrateSignalsIsland(root as any, Page);

    // Initial state: still loading.
    expect(root.innerHTML).toContain('class="loading"');

    // Flip the signal — active branch should swap to fallback.
    loading.value = false;
    expect(root.innerHTML).toContain('class="ready"');
    expect(root.innerHTML).not.toContain('class="loading"');

    // Flip back.
    loading.value = true;
    expect(root.innerHTML).toContain('class="loading"');
  });

  test("Switch picks the first matching Match branch, swaps on change", () => {
    type Status = "loading" | "ok" | "err";
    const status = signal<Status>("loading");

    function Page() {
      return Switch({
        fallback: () => '<p class="none">none</p>',
        children: [
          Match({ when: () => status.value === "loading", body: () => '<p class="L">L</p>' }),
          Match({ when: () => status.value === "ok", body: () => '<p class="OK">OK</p>' }),
          Match({ when: () => status.value === "err", body: () => '<p class="E">E</p>' }),
        ],
      });
    }

    const ssr = renderSignalsToString(Page);
    expect(ssr.html).toContain('class="L"');

    const root = document.createElement("bext-island");
    root.innerHTML = ssr.html;
    document.body.appendChild(root);
    hydrateSignalsIsland(root as any, Page);

    expect(root.innerHTML).toContain('class="L"');

    status.value = "ok";
    expect(root.innerHTML).toContain('class="OK"');
    expect(root.innerHTML).not.toContain('class="L"');

    status.value = "err";
    expect(root.innerHTML).toContain('class="E"');

    // Drop to fallback.
    status.value = "" as any;
    expect(root.innerHTML).toContain('class="none"');
  });

  test("handlers inside the swapped subtree fire after the swap", () => {
    const showBtn = signal(false);
    let clicks = 0;

    function Page() {
      return h(
        "div",
        null,
        Show({
          when: showBtn,
          body: () => h("button", { id: "go", onClick: () => { clicks++; } }, "go"),
        }),
      );
    }

    const ssr = renderSignalsToString(Page);
    const root = document.createElement("bext-island");
    root.innerHTML = ssr.html;
    document.body.appendChild(root);
    hydrateSignalsIsland(root as any, Page);

    // Initial branch is empty (when=false). No button.
    expect(root.querySelector("#go")).toBe(null);

    // Flip — the button should appear and its onClick should be wired.
    showBtn.value = true;
    const btn = root.querySelector("#go");
    expect(btn).not.toBe(null);
    // linkedom's `dispatchEvent` chokes on its own Event objects; call
    // any registered click listener directly via the helper that
    // happy-dom-style envs expose. We just need to exercise the wiring.
    (btn as any).click?.();
    expect(clicks).toBe(1);
  });

  test("text bindings inside Show body update reactively after swap", () => {
    const open = signal(false);
    const count = signal(7);

    function Page() {
      return Show({
        when: open,
        body: () => h("p", null, "n=", count),
      });
    }

    const ssr = renderSignalsToString(Page);
    const root = document.createElement("bext-island");
    root.innerHTML = ssr.html;
    document.body.appendChild(root);
    hydrateSignalsIsland(root as any, Page);

    // Initially closed → empty body.
    expect(root.innerHTML).not.toContain("n=");

    open.value = true;
    expect(root.innerHTML).toContain("n=7");

    count.value = 42;
    expect(root.innerHTML).toContain("n=42");
  });
});
