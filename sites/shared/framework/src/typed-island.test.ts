import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { Window } from "happy-dom";
import {
  defineTypedIsland,
  island,
  hydrateTypedIsland,
  isTypedIslandHydrated,
  unmountTypedIsland,
  bootstrapTypedIslands,
  readTypedIslandProps,
  serializeIslandProps,
  registerTypedIslandManifest,
  clearTypedIslandManifest,
  createIslandPageContext,
  withIslandPageContext,
  clearTypedIslandRegistry,
  listTypedIslands,
  IslandPropsValidationError,
} from "./typed-island";
import { s, type StandardSchemaV1 } from "./loader";
import { safe, SafeHtml } from "./jsx";

let win: Window;
let prevDocument: unknown;
let prevWindow: unknown;
let prevHTMLElement: unknown;
let prevIO: unknown;
let prevRIC: unknown;
let prevCancelRIC: unknown;

beforeEach(() => {
  clearTypedIslandRegistry();
  clearTypedIslandManifest();
  win = new Window({ url: "https://example.test/app" });
  prevDocument = (globalThis as any).document;
  prevWindow = (globalThis as any).window;
  prevHTMLElement = (globalThis as any).HTMLElement;
  prevIO = (globalThis as any).IntersectionObserver;
  prevRIC = (globalThis as any).requestIdleCallback;
  prevCancelRIC = (globalThis as any).cancelIdleCallback;

  (globalThis as any).document = win.document;
  (globalThis as any).window = win;
  (globalThis as any).HTMLElement = win.HTMLElement;
});

afterEach(async () => {
  (globalThis as any).document = prevDocument;
  (globalThis as any).window = prevWindow;
  (globalThis as any).HTMLElement = prevHTMLElement;
  (globalThis as any).IntersectionObserver = prevIO;
  (globalThis as any).requestIdleCallback = prevRIC;
  (globalThis as any).cancelIdleCallback = prevCancelRIC;
  await win.happyDOM.close();
});

describe("defineTypedIsland & SSR island()", () => {
  test("validates props at SSR boundary, applies defaults/coercion, and emits SafeHtml", () => {
    const counter = defineTypedIsland({
      id: "counter",
      entry: "/_bext/islands/counter.abc123.js",
      props: s.object({
        initial: s.number({ int: true, min: 0 }),
        step: s.default(s.number({ int: true, min: 1 }), 1),
        label: s.string({ nonempty: true }),
      }),
      mount() {},
    });

    const out = island(
      counter,
      { initial: "5", label: "Clicks" },
      { children: safe("<button>5</button>") },
    );

    expect(out).toBeInstanceOf(SafeHtml);
    const html = out.s;
    expect(html).toContain('<bext-island data-island-id="counter"');
    expect(html).toContain('data-island-entry="/_bext/islands/counter.abc123.js"');
    expect(html).toContain('data-hydrate="load"');
    expect(html).toContain("<button>5</button>");
    expect(html).toContain('<script type="application/json" data-bext-island-props>{"initial":5,"step":1,"label":"Clicks"}</script>');
    expect(html).toContain('<script type="module" src="/_bext/islands/counter.abc123.js"></script>');
  });

  test("throws IslandPropsValidationError at SSR boundary on invalid props", () => {
    const widget = defineTypedIsland({
      id: "widget",
      props: s.object({
        locale: s.enum(["fr", "en"] as const),
        count: s.number({ int: true, min: 1 }),
      }),
      mount() {},
    });

    let caught: unknown;
    try {
      island(widget, { locale: "de" as any, count: 0 });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(IslandPropsValidationError);
    const err = caught as IslandPropsValidationError;
    expect(err.islandId).toBe("widget");
    expect(err.boundary).toBe("ssr");
    expect(err.issues.length).toBe(2);
    expect(err.issues.map((i) => i.path)).toEqual(["locale", "count"]);
    expect(err.message).toContain('island "widget"');
    expect(err.message).toContain("ssr boundary");
  });

  test("supports third-party Standard Schema v1 (~standard) validators", () => {
    const customSchema: StandardSchemaV1<{ code: string }, { code: string; normalized: boolean }> = {
      "~standard": {
        version: 1,
        vendor: "custom-zod-like",
        validate(value: unknown) {
          if (
            typeof value === "object" &&
            value !== null &&
            typeof (value as any).code === "string" &&
            (value as any).code.length === 4
          ) {
            return { value: { code: (value as any).code.toUpperCase(), normalized: true } };
          }
          return { issues: [{ path: ["code"], message: "Must be 4 chars" }] };
        },
      },
    };

    const codeIsland = defineTypedIsland({
      id: "code-box",
      props: customSchema,
      mount() {},
    });

    const html = island(codeIsland, { code: "ab12" }).s;
    expect(html).toContain('{"code":"AB12","normalized":true}');

    expect(() => island(codeIsland, { code: "too-long" })).toThrow(IslandPropsValidationError);
  });

  test("escapes XSS sequences in JSON script payload and round-trips cleanly", () => {
    const nasty = '</script><script>alert("xss")</script><!-- --> & \u2028 \u2029';
    const note = defineTypedIsland({
      id: "note-box",
      props: s.object({ text: s.string() }),
      mount() {},
    });

    const html = island(note, { text: nasty }).s;
    expect(html).not.toContain("</script><script>");
    expect(html).not.toContain("<!--");
    expect(html).toContain("\\u003c/script\\u003e");
    expect(html).toContain("\\u003c!--");
    expect(html).toContain("\\u0026");
    expect(html).toContain("\\u2028");
    expect(html).toContain("\\u2029");

    const match = html.match(/<script type="application\/json" data-bext-island-props>(.*?)<\/script>/s);
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1])).toEqual({ text: nasty });
  });

  test("escapes plain string children while allowing SafeHtml passthrough", () => {
    const box = defineTypedIsland({
      id: "plain-child",
      props: s.object({ ok: s.boolean() }),
      mount() {},
    });

    const escaped = island(box, { ok: true }, { children: "<img src=x onerror=alert(1)>" }).s;
    expect(escaped).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(escaped).not.toContain("<img src=x");

    const trusted = island(box, { ok: true }, { html: '<div class="ok">hi</div>' }).s;
    expect(trusted).toContain('<div class="ok">hi</div>');
  });

  test("resolves hashed entries from manifest and deduplicates <script type=module> per page", () => {
    registerTypedIslandManifest({
      version: 1,
      publicPrefix: "/_bext/islands",
      islands: {
        "dup-widget": {
          id: "dup-widget",
          entry: "/_bext/islands/dup-widget.deadbeef1234.js",
          hash: "deadbeef1234",
        },
      },
    });

    const dup = defineTypedIsland({
      id: "dup-widget",
      props: s.object({ idx: s.number() }),
      mount() {},
    });

    const renderedPage = withIslandPageContext(() => {
      const a = island(dup, { idx: 1 }).s;
      const b = island(dup, { idx: 2 }).s;
      const c = island(dup, { idx: 3 }).s;
      return a + b + c;
    });

    const scriptMatches = renderedPage.match(
      /<script type="module" src="\/_bext\/islands\/dup-widget\.deadbeef1234\.js"><\/script>/g,
    );
    expect(scriptMatches).toHaveLength(1);
    expect(renderedPage.match(/<bext-island /g)).toHaveLength(3);

    // Separate page render MUST still emit its own script tag (no global leak!)
    const page2 = withIslandPageContext(() => island(dup, { idx: 99 }).s);
    expect(page2).toContain(
      '<script type="module" src="/_bext/islands/dup-widget.deadbeef1234.js"></script>',
    );

    // Explicit page context works identically
    const ctx = createIslandPageContext();
    const first = island(dup, { idx: 1 }, { page: ctx }).s;
    const second = island(dup, { idx: 2 }, { page: ctx }).s;
    expect(first).toContain('<script type="module"');
    expect(second).not.toContain('<script type="module"');
  });

  test("rejects unsafe javascript: entry URLs at SSR boundary", () => {
    const evil = defineTypedIsland({
      id: "evil-entry",
      entry: "javascript:alert(1)",
      props: s.object({ x: s.string() }),
      mount() {},
    });

    expect(() => island(evil, { x: "hi" })).toThrow(IslandPropsValidationError);
  });

  test("serializeIslandProps rejects circular objects", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => serializeIslandProps(cyclic, "cyclic")).toThrow(IslandPropsValidationError);
  });
});

describe("Client boundary re-validation & hydration", () => {
  test("hydrates valid SSR output with typed validated props and runs cleanup on unmount", () => {
    const received: Array<{ text: string; props: { locale: "fr" | "en"; count: number } }> = [];
    let cleanedUp = 0;

    const panel = defineTypedIsland({
      id: "status-panel",
      props: s.object({
        locale: s.enum(["fr", "en"] as const),
        count: s.default(s.number({ int: true, min: 0 }), 3),
      }),
      targetSelector: "[data-panel]",
      mount(root, props) {
        received.push({ text: root.textContent ?? "", props });
        return () => {
          cleanedUp++;
        };
      },
    });

    win.document.body.innerHTML = island(
      panel,
      { locale: "fr" },
      { html: '<section data-panel="">Bonjour</section>', emitScript: false },
    ).s;

    const host = win.document.querySelector("bext-island") as unknown as Element;
    const handle1 = hydrateTypedIsland(panel, host)!;
    expect(handle1).not.toBeNull();
    expect(handle1.props).toEqual({ locale: "fr", count: 3 });
    expect(handle1.target.tagName).toBe("SECTION");
    expect(isTypedIslandHydrated(panel, host)).toBe(true);
    expect(host.getAttribute("data-bext-hydrated")).toBe("status-panel");
    expect(received).toEqual([{ text: "Bonjour", props: { locale: "fr", count: 3 } }]);

    // Idempotent second call returns same handle without remounting
    const handle2 = hydrateTypedIsland(panel, host)!;
    expect(handle2).toBe(handle1);
    expect(received).toHaveLength(1);

    // Cleanup on unmount and remount works
    expect(handle1.unmount()).toBe(true);
    expect(handle1.unmount()).toBe(false);
    expect(cleanedUp).toBe(1);
    expect(isTypedIslandHydrated(panel, host)).toBe(false);
    expect(host.hasAttribute("data-bext-hydrated")).toBe(false);

    const handle3 = hydrateTypedIsland(panel, host)!;
    expect(received).toHaveLength(2);
    expect(unmountTypedIsland(panel, host)).toBe(true);
    expect(cleanedUp).toBe(2);
    expect(handle3.id).toBe("status-panel");
  });

  test("fails closed at client boundary when DOM props are tampered, corrupt, or missing", () => {
    let mountCalls = 0;
    const secure = defineTypedIsland({
      id: "secure-panel",
      props: s.object({
        endpoint: s.string({ pattern: /^\/api\/[a-z-]+$/ }),
        role: s.enum(["member", "admin"] as const),
      }),
      mount() {
        mountCalls++;
      },
    });

    // 1. Tampered payload violating schema
    win.document.body.innerHTML = `
      <bext-island data-island-id="secure-panel" data-hydrate="load">
        <script type="application/json" data-bext-island-props>{"endpoint":"https://evil.test/steal","role":"super_hacker"}</script>
      </bext-island>
    `;
    const host1 = win.document.querySelector("bext-island") as unknown as Element;
    let err1: unknown;
    try {
      hydrateTypedIsland(secure, host1);
    } catch (e) {
      err1 = e;
    }
    expect(err1).toBeInstanceOf(IslandPropsValidationError);
    expect((err1 as IslandPropsValidationError).boundary).toBe("client");
    expect(mountCalls).toBe(0);
    expect(isTypedIslandHydrated(secure, host1)).toBe(false);

    // 2. Corrupt JSON payload
    win.document.body.innerHTML = `
      <bext-island data-island-id="secure-panel" data-hydrate="load">
        <script type="application/json" data-bext-island-props>{not-valid-json</script>
      </bext-island>
    `;
    expect(() =>
      readTypedIslandProps(secure, win.document.querySelector("bext-island") as unknown as Element),
    ).toThrow(IslandPropsValidationError);
    expect(mountCalls).toBe(0);

    // 3. Missing payload script
    win.document.body.innerHTML = `<bext-island data-island-id="secure-panel"></bext-island>`;
    expect(() =>
      hydrateTypedIsland(secure, win.document.querySelector("bext-island") as unknown as Element),
    ).toThrow(IslandPropsValidationError);
    expect(mountCalls).toBe(0);

    // 4. Mismatched data-island-id
    win.document.body.innerHTML = `
      <bext-island data-island-id="other-island">
        <script type="application/json" data-bext-island-props>{"endpoint":"/api/ok","role":"member"}</script>
      </bext-island>
    `;
    expect(() =>
      hydrateTypedIsland(secure, win.document.querySelector("bext-island") as unknown as Element),
    ).toThrow(IslandPropsValidationError);
    expect(mountCalls).toBe(0);
  });

  test("nested islands read only their own props payload", () => {
    const outerPropsSeen: unknown[] = [];
    const innerPropsSeen: unknown[] = [];

    const inner = defineTypedIsland({
      id: "inner-box",
      props: s.object({ name: s.string() }),
      mount(_root, props) {
        innerPropsSeen.push(props);
      },
    });
    const outer = defineTypedIsland({
      id: "outer-box",
      props: s.object({ title: s.string() }),
      mount(_root, props) {
        outerPropsSeen.push(props);
      },
    });

    const innerHtml = island(inner, { name: "child" }, { html: "<span>child</span>", emitScript: false });
    const outerHtml = island(outer, { title: "parent" }, { children: innerHtml, emitScript: false });
    win.document.body.innerHTML = outerHtml.s;

    const controller = bootstrapTypedIslands([outer, inner], {
      container: win.document as unknown as ParentNode,
    });
    expect(outerPropsSeen).toEqual([{ title: "parent" }]);
    expect(innerPropsSeen).toEqual([{ name: "child" }]);
    expect(controller.handles).toHaveLength(2);
    controller.dispose();
  });

  test("bootstrapTypedIslands is idempotent, isolates invalid islands, and prunes on bext:navigated", () => {
    const mountedIds: string[] = [];
    const unmountedIds: string[] = [];
    const errors: Array<{ id: string; err: unknown }> = [];

    const card = defineTypedIsland({
      id: "card-item",
      props: s.object({ cardId: s.string({ nonempty: true }) }),
      mount(_root, props) {
        mountedIds.push(props.cardId);
        return () => unmountedIds.push(props.cardId);
      },
    });

    win.document.body.innerHTML =
      island(card, { cardId: "c1" }, { emitScript: false }).s +
      `<bext-island data-island-id="card-item" data-hydrate="load"><script type="application/json" data-bext-island-props>{"cardId":""}</script></bext-island>` +
      island(card, { cardId: "c2" }, { emitScript: false }).s;

    const c1 = bootstrapTypedIslands(card, {
      container: win.document as unknown as ParentNode,
      onError: (err, _root, id) => errors.push({ id, err }),
    });
    // Double bootstrap is idempotent
    const c2 = bootstrapTypedIslands(card, {
      container: win.document as unknown as ParentNode,
      onError: () => {},
    });

    expect(mountedIds).toEqual(["c1", "c2"]);
    expect(errors).toHaveLength(1);
    expect(errors[0].id).toBe("card-item");
    expect(errors[0].err).toBeInstanceOf(IslandPropsValidationError);
    expect(c2.handles).toHaveLength(0);

    // Swap DOM and emit bext:navigated -> c1/c2 pruned, c3 mounted
    win.document.body.innerHTML = island(card, { cardId: "c3" }, { emitScript: false }).s;
    win.document.dispatchEvent(new win.Event("bext:navigated"));

    expect(unmountedIds).toEqual(["c1", "c2"]);
    expect(mountedIds).toEqual(["c1", "c2", "c3"]);

    c1.dispose();
    c2.dispose();
    expect(unmountedIds).toEqual(["c1", "c2", "c3"]);
  });

  test("respects visible, idle, and interaction hydration strategies", () => {
    const order: string[] = [];

    const lazyIsland = defineTypedIsland({
      id: "lazy-box",
      props: s.object({ mode: s.string() }),
      mount(_root, props) {
        order.push(props.mode);
      },
    });

    // Mock IntersectionObserver & requestIdleCallback
    const ioCallbacks: Array<(entries: Array<{ isIntersecting: boolean }>) => void> = [];
    (globalThis as any).IntersectionObserver = class {
      cb: (entries: Array<{ isIntersecting: boolean }>) => void;
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        this.cb = cb;
        ioCallbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    };

    const idleCallbacks: Array<() => void> = [];
    (globalThis as any).requestIdleCallback = (cb: () => void) => {
      idleCallbacks.push(cb);
      return idleCallbacks.length;
    };
    (globalThis as any).cancelIdleCallback = () => {};

    win.document.body.innerHTML =
      island(lazyIsland, { mode: "load" }, { hydrate: "load", emitScript: false }).s +
      island(lazyIsland, { mode: "visible" }, { hydrate: "visible", emitScript: false }).s +
      island(lazyIsland, { mode: "idle" }, { hydrate: "idle", emitScript: false }).s +
      island(
        lazyIsland,
        { mode: "interaction" },
        { hydrate: "interaction", html: "<button>Go</button>", emitScript: false },
      ).s;

    const ctrl = bootstrapTypedIslands(lazyIsland, {
      container: win.document as unknown as ParentNode,
    });
    expect(order).toEqual(["load"]);

    // Trigger visible
    expect(ioCallbacks).toHaveLength(1);
    ioCallbacks[0]([{ isIntersecting: true }]);
    expect(order).toEqual(["load", "visible"]);

    // Trigger idle
    expect(idleCallbacks).toHaveLength(1);
    idleCallbacks[0]();
    expect(order).toEqual(["load", "visible", "idle"]);

    // Trigger interaction
    const interactHost = win.document.querySelector('bext-island[data-hydrate="interaction"]')!;
    interactHost.dispatchEvent(new win.Event("pointerdown", { bubbles: true }));
    expect(order).toEqual(["load", "visible", "idle", "interaction"]);

    // Second interaction does NOT remount
    interactHost.dispatchEvent(new win.Event("click", { bubbles: true }));
    expect(order).toEqual(["load", "visible", "idle", "interaction"]);

    ctrl.dispose();
  });

  test("rolls back hydration state if mount() throws and lists registered islands", () => {
    let shouldFail = true;
    const flaky = defineTypedIsland({
      id: "flaky-box",
      props: s.object({ ok: s.boolean() }),
      mount() {
        if (shouldFail) throw new Error("boom");
      },
    });

    expect(listTypedIslands()).toContain("flaky-box");
    win.document.body.innerHTML = island(flaky, { ok: true }, { emitScript: false }).s;
    const host = win.document.querySelector("bext-island") as unknown as Element;

    expect(() => hydrateTypedIsland(flaky, host)).toThrow("boom");
    expect(isTypedIslandHydrated(flaky, host)).toBe(false);
    expect(host.hasAttribute("data-bext-hydrated")).toBe(false);

    shouldFail = false;
    const handle = hydrateTypedIsland(flaky, host);
    expect(handle).not.toBeNull();
    expect(isTypedIslandHydrated(flaky, host)).toBe(true);
  });
});
