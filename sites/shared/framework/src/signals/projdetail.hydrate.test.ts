// Faithful repro of cloud ProjectDetail: a `computed` derived from a fetched
// `data` signal, passed DIRECTLY as <Show when={project}> inside a <Switch>
// fallback (Match loading / Match error / fallback Show). Simulates the fetch
// completing (data set, loading cleared) and asserts the DOM swaps to the body.

import { describe, expect, test, beforeEach } from "bun:test";
import { parseHTML } from "linkedom";
import { signal, computed } from "./core";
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

describe("ProjectDetail shape — computed when in Show inside Switch", () => {
  test("swaps to body when the fetched data signal populates the computed", () => {
    const data = signal<any>(null);
    const loading = signal(true);
    const error = signal<string | null>(null);
    const project = computed(() => data.value?.project ?? null);

    function Page() {
      return Switch({
        fallback: () =>
          Show({
            when: project, // computed passed DIRECTLY (as in ProjectDetail)
            body: () => '<div class="body">PROJECT</div>',
            fallback: () => '<div class="nf">not found</div>',
          }),
        children: [
          Match({ when: loading, body: () => '<div class="L">loading</div>' }),
          Match({ when: error, body: () => '<div class="E">err</div>' }),
        ],
      });
    }

    const ssr = renderSignalsToString(Page);
    const root = document.createElement("bext-island");
    root.innerHTML = ssr.html;
    document.body.appendChild(root);
    hydrateSignalsIsland(root as any, Page);

    // Simulate fetch completion: data arrives, loading clears.
    data.value = { project: { name: "jacqueline" } };
    loading.value = false;

    expect(root.innerHTML).toContain('class="body"');
    expect(root.innerHTML).not.toContain('class="nf"');
    expect(root.innerHTML).not.toContain('class="L"');
  });
});

describe("ProjectDetail real flow — SSR rendered nested fallback, then swaps", () => {
  test("swaps cleanly through Match and back to fallback body (no dangling markers)", () => {
    const data = signal<any>(null);
    const loading = signal(false); // SSR: no Match -> fallback Show -> "not found" (NESTED markers)
    const error = signal<string | null>(null);
    const project = computed(() => data.value?.project ?? null);
    function Page() {
      return Switch({
        fallback: () => Show({ when: project, body: () => '<div class="body">PROJECT</div>', fallback: () => '<div class="nf">not found</div>' }),
        children: [
          Match({ when: loading, body: () => '<div class="L">loading</div>' }),
          Match({ when: error, body: () => '<div class="E">err</div>' }),
        ],
      });
    }
    const ssr = renderSignalsToString(Page);
    const root = document.createElement("bext-island");
    root.innerHTML = ssr.html;
    document.body.appendChild(root);
    hydrateSignalsIsland(root as any, Page);

    // loading flips true (Switch -> Match), replacing the nested-marker range.
    loading.value = true;
    expect(root.innerHTML).toContain('class="L"');
    expect(root.innerHTML).not.toContain('class="nf"');

    // fetch completes: data arrives, loading clears -> fallback Show -> body.
    data.value = { project: { name: "jacqueline" } };
    loading.value = false;
    expect(root.innerHTML).toContain('class="body"');
    expect(root.innerHTML).not.toContain('class="nf"');
    expect(root.innerHTML).not.toContain('class="L"');
  });
});
