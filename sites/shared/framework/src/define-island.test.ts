import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
  clearIslandRegistry,
  defineIsland,
  getIsland,
  listIslands,
  mountIslands,
  readIslandProps,
} from "./define-island";
import { island } from "./island";

function createDom(html = ""): { win: Window; doc: Document } {
  const win = new Window({ url: "https://bext.test/" });
  const doc = win.document as unknown as Document;
  doc.write(`<!doctype html><html><body>${html}</body></html>`);
  return { win, doc };
}

afterEach(() => {
  clearIslandRegistry();
});

describe("readIslandProps", () => {
  test("parses data-bext-props with precedence over data-props and merges defaults + override", () => {
    const { doc } = createDom(
      `<div id="a" data-bext-props='{"count":5,"label":"from-bext"}' data-props='{"count":99}'></div>` +
        `<div id="b" data-props='{"count":2}'></div>` +
        `<div id="c"></div>`,
    );

    const a = readIslandProps<{ count: number; label: string; step: number }>(
      doc.getElementById("a")!,
      { defaults: { count: 0, label: "default", step: 1 } },
    );
    expect(a).toEqual({ count: 5, label: "from-bext", step: 1 });

    const b = readIslandProps<{ count: number; step: number }>(
      doc.getElementById("b")!,
      { defaults: { count: 0, step: 1 }, override: { step: 10 } },
    );
    expect(b).toEqual({ count: 2, step: 10 });

    const c = readIslandProps<{ count: number }>(doc.getElementById("c")!, {
      defaults: { count: 7 },
    });
    expect(c).toEqual({ count: 7 });
  });

  test("falls back safely on malformed or non-object JSON and runs parseProps + validate", () => {
    const { doc } = createDom(
      `<div id="bad" data-bext-props="{not-json" data-locale="en"></div>` +
        `<div id="arr" data-props='[1,2,3]'></div>`,
    );

    const bad = readIslandProps<{ locale: "fr" | "en"; limit: number }>(
      doc.getElementById("bad")!,
      {
        defaults: { limit: 10 },
        parseProps: (raw, root) => ({
          locale: root.getAttribute("data-locale") === "en" ? "en" : "fr",
          limit: typeof raw.limit === "number" ? raw.limit : 10,
        }),
        validate: (value) => {
          const v = value as { locale: "fr" | "en"; limit: number };
          return { locale: v.locale, limit: Math.max(1, v.limit) };
        },
      },
    );
    expect(bad).toEqual({ locale: "en", limit: 10 });

    const arr = readIslandProps<{ ok: boolean }>(doc.getElementById("arr")!, {
      defaults: { ok: true },
    });
    expect(arr).toEqual({ ok: true });
  });
});

describe("defineIsland lifecycle & idempotency", () => {
  test("mounts once per element (WeakMap + data-bext-mounted), runs cleanup on unmount, and allows remount", () => {
    const { doc } = createDom(
      `<section id="box" data-bext-props='{"initial":3}'><button id="inc">0</button></section>`,
    );
    const root = doc.getElementById("box")!;
    const btn = doc.getElementById("inc")!;

    let setups = 0;
    let cleanups = 0;

    const counter = defineIsland<{ initial: number }>({
      name: "counter",
      defaults: { initial: 0 },
      setup(el, props) {
        setups++;
        let n = props.initial;
        const b = el.querySelector("button")!;
        b.textContent = String(n);
        const onClick = () => {
          n++;
          b.textContent = String(n);
        };
        b.addEventListener("click", onClick);
        return () => {
          cleanups++;
          b.removeEventListener("click", onClick);
        };
      },
    });

    const h1 = counter.mount(root);
    const h2 = counter.mount(root);
    expect(h1).not.toBeNull();
    expect(h2).toBe(h1);
    expect(setups).toBe(1);
    expect(counter.isMounted(root)).toBe(true);
    expect(root.getAttribute("data-bext-mounted")).toBe("counter");

    btn.click();
    expect(btn.textContent).toBe("4");

    expect(h1!.unmount()).toBe(true);
    expect(h1!.unmount()).toBe(false);
    expect(cleanups).toBe(1);
    expect(counter.isMounted(root)).toBe(false);
    expect(root.hasAttribute("data-bext-mounted")).toBe(false);

    // Listener was actually cleaned up
    btn.click();
    expect(btn.textContent).toBe("4");

    // Remount works cleanly
    const h3 = counter.mount(root, { initial: 10 });
    expect(h3?.props).toEqual({ initial: 10 });
    expect(setups).toBe(2);
    expect(btn.textContent).toBe("10");
  });

  test("two distinct islands can mount and unmount on the same element without token collision", () => {
    const { doc } = createDom(`<div id="shared"></div>`);
    const root = doc.getElementById("shared")!;

    const first = defineIsland({ name: "alpha", setup() {} });
    const second = defineIsland({ name: "beta", setup() {} });

    first.mount(root);
    second.mount(root);
    expect(root.getAttribute("data-bext-mounted")).toBe("alpha beta");

    first.unmount(root);
    expect(root.getAttribute("data-bext-mounted")).toBe("beta");
    expect(first.isMounted(root)).toBe(false);
    expect(second.isMounted(root)).toBe(true);

    second.unmount(root);
    expect(root.hasAttribute("data-bext-mounted")).toBe(false);
  });

  test("rolls back mounted state when setup throws so retries work", () => {
    const { doc } = createDom(`<div id="flaky"></div>`);
    const root = doc.getElementById("flaky")!;
    let fail = true;

    const flaky = defineIsland({
      name: "flaky",
      setup() {
        if (fail) throw new Error("boom");
      },
    });

    expect(() => flaky.mount(root)).toThrow("boom");
    expect(flaky.isMounted(root)).toBe(false);
    expect(root.hasAttribute("data-bext-mounted")).toBe(false);

    fail = false;
    expect(flaky.mount(root)).not.toBeNull();
    expect(flaky.isMounted(root)).toBe(true);
    expect(root.getAttribute("data-bext-mounted")).toBe("flaky");
  });

  test("supports function and (selector, setup) shorthand overloads", () => {
    const { doc } = createDom(`<div class="pill" data-props='{"tag":"a"}'></div><div class="pill" data-props='{"tag":"b"}'></div>`);
    const seen: string[] = [];

    const fnIsland = defineIsland<{ tag: string }>((root, props) => {
      seen.push(`fn:${props.tag}:${root.className}`);
    });
    fnIsland.mount(doc.querySelector(".pill")!);
    expect(seen).toEqual(["fn:a:pill"]);

    const selIsland = defineIsland<{ tag: string }>(".pill", (_root, props) => {
      seen.push(`sel:${props.tag}`);
    });
    const handles = selIsland.mountAll(doc);
    expect(handles).toHaveLength(2);
    expect(seen).toEqual(["fn:a:pill", "sel:a", "sel:b"]);
  });
});

describe("mountIslands & registry discovery", () => {
  test("mountIslands(definedIsland, container) mounts only unmounted matches", () => {
    const { doc } = createDom(`<div data-card></div><div data-card></div>`);
    let count = 0;
    const card = defineIsland({
      name: "card",
      selector: "[data-card]",
      setup() {
        count++;
      },
    });

    const first = mountIslands(card, doc);
    expect(first).toHaveLength(2);
    expect(count).toBe(2);

    const second = mountIslands(card, doc);
    expect(second).toHaveLength(0);
    expect(count).toBe(2);
  });

  test("mountIslands(selector, setup, container) and registry-based mountIslands(selector, container)", () => {
    const { doc } = createDom(
      `<section id="zone">` +
        `<div data-bext-island="greeting" data-bext-props='{"who":"Ada"}'></div>` +
        island("Badge", { tone: "ok" }, "<span>ok</span>").replace(/^\x01/, "") +
        `<span class="inline-widget" data-props='{"n":42}'></span>` +
      `</section>`,
    );

    const log: string[] = [];
    defineIsland<{ who: string }>({
      name: "greeting",
      setup(_root, props) {
        log.push(`hi:${props.who}`);
      },
    });
    defineIsland<{ tone: string }>({
      name: "Badge",
      setup(_root, props) {
        log.push(`badge:${props.tone}`);
      },
    });

    expect(getIsland("greeting")).toBeDefined();
    expect(listIslands()).toEqual(["greeting", "Badge"]);

    const fromRegistry = mountIslands(undefined, doc.getElementById("zone")!);
    expect(fromRegistry).toHaveLength(2);
    expect(log).toEqual(["hi:Ada", "badge:ok"]);

    const inlineHandles = mountIslands<{ n: number }>(
      ".inline-widget",
      (_root, props) => {
        log.push(`inline:${props.n}`);
      },
      doc,
    );
    expect(inlineHandles).toHaveLength(1);
    expect(log).toEqual(["hi:Ada", "badge:ok", "inline:42"]);
  });

  test("exposes globalThis.__bextDefineIsland for classic script interop", () => {
    expect((globalThis as any).__bextDefineIsland).toBe(defineIsland);
  });
});

describe("boot() & soft-navigation swaps", () => {
  test("mounts on boot, re-mounts new nodes on bext:navigated, prunes disconnected nodes, and disposes cleanly", () => {
    const { win, doc } = createDom(`<main><div data-widget="a"></div></main>`);
    const prevDocument = globalThis.document;
    (globalThis as any).document = doc;

    try {
      const mountedIds: string[] = [];
      const cleanedIds: string[] = [];

      const widget = defineIsland({
        name: "widget",
        selector: "[data-widget]",
        setup(root) {
          const id = root.getAttribute("data-widget") ?? "";
          mountedIds.push(id);
          return () => {
            cleanedIds.push(id);
          };
        },
      });

      const stop = widget.boot();
      expect(mountedIds).toEqual(["a"]);
      expect(cleanedIds).toEqual([]);

      // Simulate soft navigation replacing <main> contents
      const main = doc.querySelector("main")!;
      main.innerHTML = `<div data-widget="b"></div><div data-widget="c"></div>`;
      doc.dispatchEvent(new (win as any).CustomEvent("bext:navigated"));

      expect(cleanedIds).toEqual(["a"]);
      expect(mountedIds).toEqual(["a", "b", "c"]);

      // Re-firing navigation without DOM change must NOT double-mount
      doc.dispatchEvent(new (win as any).CustomEvent("bext:navigated"));
      expect(mountedIds).toEqual(["a", "b", "c"]);
      expect(cleanedIds).toEqual(["a"]);

      // Stopping boot unmounts remaining active islands and removes listener
      stop();
      expect(cleanedIds).toEqual(["a", "b", "c"]);

      main.innerHTML = `<div data-widget="d"></div>`;
      doc.dispatchEvent(new (win as any).CustomEvent("bext:navigated"));
      expect(mountedIds).toEqual(["a", "b", "c"]);
    } finally {
      (globalThis as any).document = prevDocument;
    }
  });
});
