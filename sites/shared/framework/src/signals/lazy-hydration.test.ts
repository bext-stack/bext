// Lazy hydration for signals islands (steal: Astro client:visible/idle).
// wrapSignalsIsland emits `data-lazy`; the browser loader (generated in
// prism.rs) defers the mount off the critical path. Default = eager (unchanged).

import { describe, expect, test } from "bun:test";
import { wrapSignalsIsland } from "./server";

const result = { html: "<button>x</button>", propsJson: '{"a":1}', markerCount: 0, handlerCount: 0 };

describe("signals island lazy hydration", () => {
  test("no opts → eager (no data-lazy, unchanged behavior)", () => {
    const out = String(wrapSignalsIsland("Counter", result));
    expect(out).toContain('data-runtime="signals"');
    expect(out).not.toContain("data-lazy");
  });

  test("lazy=visible → data-lazy=\"visible\"", () => {
    expect(String(wrapSignalsIsland("Counter", result, { lazy: "visible" }))).toContain('data-lazy="visible"');
  });

  test("lazy=idle / interaction emitted", () => {
    expect(String(wrapSignalsIsland("C", result, { lazy: "idle" }))).toContain('data-lazy="idle"');
    expect(String(wrapSignalsIsland("C", result, { lazy: "interaction" }))).toContain('data-lazy="interaction"');
  });

  test("invalid lazy value is ignored (eager)", () => {
    // @ts-expect-error invalid value
    expect(String(wrapSignalsIsland("C", result, { lazy: "bogus" }))).not.toContain("data-lazy");
  });

  test("still carries props + html", () => {
    const out = String(wrapSignalsIsland("Counter", result, { lazy: "visible" }));
    expect(out).toContain(`data-props='{"a":1}'`);
    expect(out).toContain("<button>x</button>");
  });
});
