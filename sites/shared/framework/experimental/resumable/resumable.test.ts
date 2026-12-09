// Resumability end-to-end (v2): the server serializes plain-signal values + the
// list of computed ids + a marker→readSym map; the client resumes WITHOUT
// re-running the component, re-derives computeds from their `__ccomp` formulas,
// wires DOM markers to re-evaluate `__rexpr` read formulas, and runs a handler
// on click. Arbitrary multi-signal reads and computeds resume reactively.
// Uses happy-dom for the client half.

import { describe, expect, test, beforeAll } from "bun:test";
import { Window } from "happy-dom";
import { signal, computed } from "../../src/signals/core";
import { h } from "../../src/signals/jsx";
import {
  __rsig,
  __rcomp,
  __rread,
  __rhref,
  renderResumableToString,
  resumeIsland,
  wrapResumableIsland,
  type ResumeModule,
} from "./resumable";

// ── Counter in COMPILER-OUTPUT form (v2, matches prism_resumable.rs) ──
// Instrumented so the test can prove the render fn never runs on resume.
let counterRenders = 0;
function Counter(props: any): string {
  counterRenders++;
  const count = __rsig("count", signal(props.start ?? 0));
  return h(
    "button",
    { onClick: __rhref("Counter@0") },
    "Count: ",
    __rread("Counter$0", () => count.value),
  ) as string;
}
const Counter_mod: ResumeModule = {
  rh: {
    "Counter@0": (scope: any) => {
      const count = scope.count;
      return () => {
        count.value++;
      };
    },
  },
  rexpr: {
    "Counter$0": (scope: any) => {
      const count = scope.count;
      return count.value;
    },
  },
};

// ── Sum in COMPILER-OUTPUT form (v2): two plain signals + a computed, a
//    multi-signal read `a.value + b.value`, and a read of the computed. ──
let sumRenders = 0;
function Sum(props: any): string {
  sumRenders++;
  const a = __rsig("a", signal(props.a ?? 1));
  const b = __rsig("b", signal(props.b ?? 2));
  const total = __rcomp("total", computed(() => a.value + b.value));
  return h(
    "button",
    { onClick: __rhref("Sum@0") },
    __rread("Sum$0", () => a.value),
    " + ",
    __rread("Sum$1", () => b.value),
    " = ",
    __rread("Sum$2", () => total.value),
    " (x2: ",
    __rread("Sum$3", () => total.value * 2),
    ")",
  ) as string;
}
const Sum_mod: ResumeModule = {
  rh: {
    "Sum@0": (scope: any) => {
      const a = scope.a;
      return () => {
        a.value++;
      };
    },
  },
  rexpr: {
    "Sum$0": (scope: any) => {
      const a = scope.a;
      return a.value;
    },
    "Sum$1": (scope: any) => {
      const b = scope.b;
      return b.value;
    },
    "Sum$2": (scope: any) => {
      const total = scope.total;
      return total.value;
    },
    "Sum$3": (scope: any) => {
      const total = scope.total;
      return total.value * 2;
    },
  },
  ccomp: {
    "total": (scope: any) => {
      const a = scope.a;
      const b = scope.b;
      return a.value + b.value;
    },
  },
};

beforeAll(() => {
  const win = new Window();
  const g = globalThis as any;
  g.document = win.document;
  g.NodeFilter = win.NodeFilter;
  g.Event = win.Event;
  g.Node = win.Node;
});

describe("resumability — server serialize", () => {
  test("serializes signal values + marker→readSym + handler symbols", () => {
    counterRenders = 0;
    const r = renderResumableToString(Counter, { start: 5 });
    expect(counterRenders).toBe(1); // ran once, on the server
    expect(r.state.signals).toEqual({ count: 5 });
    expect(r.state.computeds).toEqual([]); // no computeds in Counter
    expect(r.state.markers).toEqual({ "0": "Counter$0" }); // marker → read symbol
    expect(r.html).toContain('data-bs-onclick="Counter@0"'); // handler by symbol, no closure
    expect(r.html).toContain("<!--bs0-->5<!--/bs0-->"); // reactive marker w/ initial value
  });

  test("wrapResumableIsland emits the host + state container", () => {
    const r = renderResumableToString(Counter, { start: 1 });
    const wrapped = wrapResumableIsland("Counter", r);
    expect(wrapped).toContain('data-runtime="resumable"');
    expect(wrapped).toContain('<script type="application/bext-resume">');
    expect(wrapped).toContain('"signals":{"count":1}');
  });

  test("Sum: computeds are listed (not serialized as values), reads map to symbols", () => {
    sumRenders = 0;
    const r = renderResumableToString(Sum, { a: 3, b: 4 });
    expect(sumRenders).toBe(1);
    // Only PLAIN signals are serialized — the computed `total` is NOT.
    expect(r.state.signals).toEqual({ a: 3, b: 4 });
    expect(r.state.computeds).toEqual(["total"]);
    // Each marker maps to its read symbol.
    expect(r.state.markers).toEqual({
      "0": "Sum$0",
      "1": "Sum$1",
      "2": "Sum$2",
      "3": "Sum$3",
    });
    // Initial values rendered server-side.
    expect(r.html).toContain("<!--bs0-->3<!--/bs0-->"); // a
    expect(r.html).toContain("<!--bs1-->4<!--/bs1-->"); // b
    expect(r.html).toContain("<!--bs2-->7<!--/bs2-->"); // total = 3 + 4
    expect(r.html).toContain("<!--bs3-->14<!--/bs3-->"); // total * 2
  });
});

describe("resumability — client resume (no component re-run)", () => {
  test("Counter resumes from server state, handler works, component never re-runs", () => {
    counterRenders = 0;
    const r = renderResumableToString(Counter, { start: 5 }); // counterRenders → 1
    const host = (globalThis as any).document.createElement("div");
    host.innerHTML = r.html;

    const rendersAfterServer = counterRenders; // 1
    resumeIsland(host, Counter_mod, r.state);
    // The component render fn was NOT called during resume:
    expect(counterRenders).toBe(rendersAfterServer);
    expect(host.textContent).toContain("Count: 5"); // server value shown

    // Click → only the lifted handler runs (component still never re-runs):
    const btn = host.getElementsByTagName("button")[0] as any;
    btn.dispatchEvent(new (globalThis as any).Event("click"));
    expect(host.textContent).toContain("Count: 6"); // resumed 5 → 6 (a re-init would show 1)
    expect(counterRenders).toBe(rendersAfterServer); // STILL not re-run

    // Reactivity is live after resume:
    btn.dispatchEvent(new (globalThis as any).Event("click"));
    expect(host.textContent).toContain("Count: 7");
    expect(counterRenders).toBe(rendersAfterServer);
  });

  test("Sum: multi-signal read + computed read resume reactively on click", () => {
    sumRenders = 0;
    const r = renderResumableToString(Sum, { a: 3, b: 4 }); // sumRenders → 1
    const host = (globalThis as any).document.createElement("div");
    host.innerHTML = r.html;

    const rendersAfterServer = sumRenders; // 1
    resumeIsland(host, Sum_mod, r.state);
    // Component NOT re-run on resume:
    expect(sumRenders).toBe(rendersAfterServer);
    // Server-rendered text is correct: "3 + 4 = 7 (x2: 14)".
    expect(host.textContent).toBe("3 + 4 = 7 (x2: 14)");

    // Click → handler does `a.value++`. With NO component re-run, the multi-
    // signal read (`a.value + b.value`) AND the computed reads (`total.value`,
    // `total.value * 2`) must BOTH update — proving v2 reactive resume.
    const btn = host.getElementsByTagName("button")[0] as any;
    btn.dispatchEvent(new (globalThis as any).Event("click"));
    // a: 3 → 4, b stays 4, total: 4 + 4 = 8, total*2 = 16.
    expect(host.textContent).toBe("4 + 4 = 8 (x2: 16)");
    expect(sumRenders).toBe(rendersAfterServer); // STILL not re-run

    // Another click confirms live reactivity through the computed.
    btn.dispatchEvent(new (globalThis as any).Event("click"));
    expect(host.textContent).toBe("5 + 4 = 9 (x2: 18)");
    expect(sumRenders).toBe(rendersAfterServer);
  });
});
