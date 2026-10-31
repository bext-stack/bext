// <Show>/<Switch>/<Match> reactive subtree primitives.
//
// Server tests: emit the right initial branch + show markers.
// Client tests: hydrate, flip the condition, verify the inner DOM
// swaps (and that bindings inside the new branch work).

import { describe, expect, test, beforeEach } from "bun:test";
import { signal, computed } from "./core";
import { h, Show, Switch, Match, createRenderContext, setRenderContext } from "./jsx";

beforeEach(() => {
  setRenderContext(createRenderContext("server"));
});

describe("Show — server", () => {
  test("renders body when condition is truthy", () => {
    const loading = signal(true);
    const out = Show({ when: loading, body: () => "<p>loading</p>" });
    expect(out).toBe("<!--bsShow0--><p>loading</p><!--/bsShow0-->");
  });

  test("renders fallback when condition is falsy", () => {
    const ready = signal(false);
    const out = Show({
      when: ready,
      body: () => "<p>ready</p>",
      fallback: () => "<p>not ready</p>",
    });
    expect(out).toBe("<!--bsShow0--><p>not ready</p><!--/bsShow0-->");
  });

  test("renders empty when falsy and no fallback", () => {
    const ready = signal(false);
    const out = Show({ when: ready, body: () => "<p>ready</p>" });
    expect(out).toBe("<!--bsShow0--><!--/bsShow0-->");
  });

  test("body can use h() — JSX inside Show works", () => {
    const ok = signal(true);
    const out = Show({
      when: ok,
      body: () => h("span", { class: "ok" }, "yes"),
    });
    expect(out).toBe('<!--bsShow0--><span class="ok">yes</span><!--/bsShow0-->');
  });

  test("nested Show renders correctly", () => {
    const a = signal(true);
    const b = signal(true);
    const out = Show({
      when: a,
      body: () => Show({ when: b, body: () => "<i>inner</i>" }),
    });
    // Outer marker uses id 0, inner sub-context starts at 0 again.
    expect(out).toBe("<!--bsShow0--><!--bsShow0--><i>inner</i><!--/bsShow0--><!--/bsShow0-->");
  });

  test("function thunk for `when` is supported", () => {
    const a = signal(2);
    const out = Show({
      when: () => a.value > 1,
      body: () => "<b>big</b>",
      fallback: () => "<b>small</b>",
    });
    expect(out).toBe("<!--bsShow0--><b>big</b><!--/bsShow0-->");
  });
});

describe("Switch + Match — server", () => {
  test("first matching branch wins", () => {
    const status = signal<"loading" | "ok" | "err">("ok");
    const out = Switch({
      children: [
        Match({ when: () => status.value === "loading", body: () => "<p>L</p>" }),
        Match({ when: () => status.value === "ok", body: () => "<p>OK</p>" }),
        Match({ when: () => status.value === "err", body: () => "<p>E</p>" }),
      ],
    });
    expect(out).toBe("<!--bsShow0--><p>OK</p><!--/bsShow0-->");
  });

  test("fallback fires when no match", () => {
    const x = signal(0);
    const out = Switch({
      fallback: () => "<p>none</p>",
      children: [Match({ when: () => x.value > 10, body: () => "<p>big</p>" })],
    });
    expect(out).toBe("<!--bsShow0--><p>none</p><!--/bsShow0-->");
  });

  test("empty Switch with no fallback emits empty markers", () => {
    const out = Switch({ children: [] });
    expect(out).toBe("<!--bsShow0--><!--/bsShow0-->");
  });

  test("Match outside Switch is a no-op marker (does not render)", () => {
    const x = signal(true);
    const m = Match({ when: x, body: () => "<p>x</p>" });
    // Match returns a marker object, not a string. Switch unwraps it.
    expect(typeof m).toBe("object");
    expect((m as any).__bextMatch).toBe(true);
  });
});

describe("Show — registers binding in client mode", () => {
  test("client ctx records show binding", () => {
    setRenderContext(createRenderContext("client"));
    const loading = signal(true);
    Show({ when: loading, body: () => "<p>l</p>" });
    const ctx = (require("./jsx") as any).getRenderContext();
    expect(ctx.bindings.length).toBe(1);
    expect(ctx.bindings[0].type).toBe("show");
    expect(ctx.bindings[0].markerId).toBe(0);
  });

  test("Switch records exactly one show binding", () => {
    setRenderContext(createRenderContext("client"));
    const a = signal(true);
    const b = signal(false);
    Switch({
      children: [
        Match({ when: a, body: () => "<p>a</p>" }),
        Match({ when: b, body: () => "<p>b</p>" }),
      ],
    });
    const ctx = (require("./jsx") as any).getRenderContext();
    const showBindings = ctx.bindings.filter((bd: any) => bd.type === "show");
    expect(showBindings.length).toBe(1);
  });
});
