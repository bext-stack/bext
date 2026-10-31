// Regression: a <Show> nested inside a <Switch> fallback (the cloud
// ProjectDetail shape). Switch and the nested Show both emit
// `<!--bsShow{id}-->` markers; because Switch renders its body in a fresh
// sub-context (marker counter resets to 0), the nested Show also gets id 0 —
// producing duplicate `bsShow0` markers. The hydrator's naive open/close
// matching then grabs the inner close, so the region never swaps when the
// inner Show's condition flips. This reproduces "project loads (data arrives)
// but the page still shows 'Project not found'".

import { describe, expect, test, beforeEach } from "bun:test";
import { parseHTML } from "linkedom";
import { signal } from "./core";
import { Show, Switch, Match } from "./jsx";
import { renderSignalsToString } from "./server";
import { hydrateSignalsIsland } from "./hydrate";

function setupDom() {
  const dom = parseHTML("<html><body></body></html>");
  (globalThis as any).document = dom.document;
  (globalThis as any).Node = dom.Node;
  (globalThis as any).Comment = dom.Comment;
  (globalThis as any).HTMLElement = dom.HTMLElement;
}
beforeEach(() => setupDom());

describe("Show nested in Switch fallback — hydration", () => {
  test("inner Show swaps when its condition flips (ProjectDetail shape)", () => {
    const loading = signal(false); // past the loading state
    const project = signal<any>(null); // not loaded yet → fallback Show shows "not found"

    function Page() {
      return Switch({
        fallback: () =>
          Show({
            when: () => !!project.value,
            body: () => '<div class="body">PROJECT</div>',
            fallback: () => '<div class="nf">not found</div>',
          }),
        children: [
          Match({ when: loading, body: () => '<div class="L">loading</div>' }),
        ],
      });
    }

    const ssr = renderSignalsToString(Page);
    // SSR shows the not-found fallback (mirrors the real page).
    expect(ssr.html).toContain('class="nf"');

    const root = document.createElement("bext-island");
    root.innerHTML = ssr.html;
    document.body.appendChild(root);
    hydrateSignalsIsland(root as any, Page);

    expect(root.innerHTML).toContain('class="nf"');

    // Data arrives — the inner Show should swap from "not found" to the body.
    project.value = { name: "x" };
    expect(root.innerHTML).toContain('class="body"');
    expect(root.innerHTML).not.toContain('class="nf"');
  });
});
