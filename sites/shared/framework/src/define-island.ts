/**
 * Typed wrapper for vanilla client island scripts (`defineIsland`).
 *
 * Gives existing vanilla DOM scripts strict `(root, props)` types, safe JSON
 * prop parsing (`data-bext-props` / `data-props`), idempotent WeakMap +
 * `data-bext-mounted` mount guards, optional `() => void` cleanup on unmount /
 * soft-navigation swaps, and zero-dependency browser bundling.
 *
 * Compatible with:
 *  - Bundled standalone scripts (`autoBoot: true` or `.boot()`)
 *  - `<bext-island data-component="Name" data-props="...">` (`export const { mount } = defineIsland(...)`)
 *  - Manual / delegated discovery (`mountIslands(selector, root?)`)
 *  - Browser global interoperability (`globalThis.__bextDefineIsland`, `globalThis.__bextIslands`)
 */

export type IslandCleanup = () => void;

export type IslandSetup<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
> = (root: E, props: Props) => IslandCleanup | void;

export type IslandPropsReader<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
> = (raw: Record<string, unknown>, root: E) => Props;

export type IslandValidator<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
> = (raw: unknown, root: E) => Props;

export interface DefineIslandSpec<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
> {
  /** Optional island name used in `data-bext-mounted` and the island registry. */
  name?: string;
  /** Optional CSS selector used by `mountAll()`, `boot()`, and `mountIslands()`. */
  selector?: string;
  /** Default prop values merged beneath parsed JSON attributes. */
  defaults?: Partial<Props>;
  /** Custom props extractor receiving parsed JSON attributes (`{}` if absent) and `root`. */
  parseProps?: IslandPropsReader<Props, E>;
  /** Optional validator/coercer executed after defaults + JSON parsing (and `parseProps` if set). */
  validate?: IslandValidator<Props, E>;
  /** Setup callback run once per mounted root. May return a cleanup function. */
  setup: IslandSetup<Props, E>;
  /** Automatically call `boot()` when loaded in a browser environment. */
  autoBoot?: boolean;
  /** Navigation event name to re-scan on during `boot()` (default `"bext:navigated"`). Pass `false` to disable. */
  navEvent?: string | false;
}

export interface ReadIslandPropsOptions<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
> {
  defaults?: Partial<Props>;
  parseProps?: IslandPropsReader<Props, E>;
  validate?: IslandValidator<Props, E>;
  override?: Partial<Props>;
}

export interface IslandHandle<
  E extends Element = HTMLElement,
  Props extends Record<string, unknown> = Record<string, unknown>,
> {
  readonly root: E;
  readonly props: Props;
  readonly name: string;
  unmount(): boolean;
}

export interface BootOptions {
  /** Container to scan (default `document`). */
  container?: ParentNode;
  /** Navigation event to re-mount on (overrides spec `navEvent`; default `"bext:navigated"`). */
  navEvent?: string | false;
  /** Automatically unmount tracked elements that are no longer connected to the DOM on re-boot/nav. Default `true`. */
  pruneDisconnected?: boolean;
}

export interface DefinedIsland<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
> {
  readonly name: string;
  readonly selector: string | undefined;
  mount(root: E, propsOverride?: Partial<Props>): IslandHandle<E, Props> | null;
  unmount(root: Element): boolean;
  isMounted(root: Element): boolean;
  mountAll(container?: ParentNode): IslandHandle<E, Props>[];
  unmountAll(container?: ParentNode): number;
  prune(): number;
  boot(options?: BootOptions): () => void;
}

interface MountedRecord<
  E extends Element,
  Props extends Record<string, unknown>,
> {
  handle: IslandHandle<E, Props>;
  cleanup?: IslandCleanup;
}

interface BextIslandGlobal {
  __bextIslands?: Map<string, DefinedIsland<any, any>>;
  __bextDefineIsland?: typeof defineIsland;
}

const MOUNTED_ATTR = "data-bext-mounted";
const PROPS_ATTRS = ["data-bext-props", "data-props"] as const;

function getRegistry(): Map<string, DefinedIsland<any, any>> {
  const g = globalThis as unknown as BextIslandGlobal;
  if (!g.__bextIslands) {
    g.__bextIslands = new Map<string, DefinedIsland<any, any>>();
  }
  return g.__bextIslands;
}

function addMountedToken(el: Element, token: string): void {
  const cur = el.getAttribute(MOUNTED_ATTR);
  if (!cur) {
    el.setAttribute(MOUNTED_ATTR, token);
    return;
  }
  const parts = cur.split(/\s+/).filter(Boolean);
  if (!parts.includes(token)) {
    parts.push(token);
    el.setAttribute(MOUNTED_ATTR, parts.join(" "));
  }
}

function removeMountedToken(el: Element, token: string): void {
  const cur = el.getAttribute(MOUNTED_ATTR);
  if (!cur) return;
  const next = cur.split(/\s+/).filter((p) => p && p !== token);
  if (next.length === 0) {
    el.removeAttribute(MOUNTED_ATTR);
  } else {
    el.setAttribute(MOUNTED_ATTR, next.join(" "));
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Safely parse island props from `data-bext-props` or `data-props` JSON attributes,
 * merge optional `defaults` and runtime `override`, and run optional `parseProps` / `validate`.
 */
export function readIslandProps<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
>(root: E, options: ReadIslandPropsOptions<Props, E> = {}): Props {
  let rawAttr: string | null = null;
  for (const attr of PROPS_ATTRS) {
    const val = root.getAttribute(attr);
    if (val !== null) {
      rawAttr = val;
      break;
    }
  }

  let parsed: Record<string, unknown> = {};
  if (rawAttr !== null && rawAttr.trim() !== "") {
    try {
      const value: unknown = JSON.parse(rawAttr);
      if (isPlainRecord(value)) {
        parsed = value;
      }
    } catch {
      parsed = {};
    }
  }

  const merged: Record<string, unknown> = {
    ...(options.defaults ?? {}),
    ...parsed,
    ...(options.override ?? {}),
  };

  const extracted: unknown = options.parseProps
    ? options.parseProps(merged, root)
    : merged;

  if (options.validate) {
    return options.validate(extracted, root);
  }
  return extracted as Props;
}

/**
 * Wrap a vanilla island script in a typed, idempotent, cleanup-aware mount controller.
 */
export function defineIsland<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
>(spec: DefineIslandSpec<Props, E>): DefinedIsland<Props, E>;
export function defineIsland<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
>(setup: IslandSetup<Props, E>): DefinedIsland<Props, E>;
export function defineIsland<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
>(selector: string, setup: IslandSetup<Props, E>): DefinedIsland<Props, E>;
export function defineIsland<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
>(
  specOrSelectorOrSetup: DefineIslandSpec<Props, E> | IslandSetup<Props, E> | string,
  maybeSetup?: IslandSetup<Props, E>,
): DefinedIsland<Props, E> {
  const spec: DefineIslandSpec<Props, E> =
    typeof specOrSelectorOrSetup === "function"
      ? { setup: specOrSelectorOrSetup }
      : typeof specOrSelectorOrSetup === "string"
        ? { selector: specOrSelectorOrSetup, setup: maybeSetup! }
        : specOrSelectorOrSetup;

  if (typeof spec.setup !== "function") {
    throw new TypeError("defineIsland requires a setup(root, props) function");
  }

  const islandName = spec.name ?? "";
  const mountedToken = islandName || "1";
  const mounted = new WeakMap<Element, MountedRecord<E, Props>>();
  const live = new Set<E>();

  function isMounted(root: Element): boolean {
    return mounted.has(root);
  }

  function unmount(root: Element): boolean {
    const rec = mounted.get(root);
    if (!rec) return false;
    mounted.delete(root);
    live.delete(root as E);
    removeMountedToken(root, mountedToken);
    if (typeof rec.cleanup === "function") {
      rec.cleanup();
    }
    return true;
  }

  function mount(root: E, propsOverride?: Partial<Props>): IslandHandle<E, Props> | null {
    if (!root) return null;
    const existing = mounted.get(root);
    if (existing) {
      return existing.handle;
    }

    const props = readIslandProps<Props, E>(root, {
      defaults: spec.defaults,
      parseProps: spec.parseProps,
      validate: spec.validate,
      override: propsOverride,
    });

    const handle: IslandHandle<E, Props> = {
      root,
      props,
      name: islandName,
      unmount: () => unmount(root),
    };

    const record: MountedRecord<E, Props> = { handle };
    mounted.set(root, record);
    live.add(root);
    addMountedToken(root, mountedToken);

    try {
      const cleanup = spec.setup(root, props);
      if (typeof cleanup === "function") {
        record.cleanup = cleanup;
      }
    } catch (error) {
      mounted.delete(root);
      live.delete(root);
      removeMountedToken(root, mountedToken);
      throw error;
    }

    return handle;
  }

  function prune(): number {
    let removed = 0;
    for (const el of Array.from(live)) {
      if (!el.isConnected) {
        if (unmount(el)) removed++;
      }
    }
    return removed;
  }

  function queryMatching(container: ParentNode, selector: string): E[] {
    const nodes: E[] = [];
    if (
      "matches" in container &&
      typeof (container as unknown as Element).matches === "function" &&
      (container as unknown as Element).matches(selector)
    ) {
      nodes.push(container as unknown as E);
    }
    const found = container.querySelectorAll(selector);
    for (let i = 0; i < found.length; i++) {
      nodes.push(found[i] as E);
    }
    return nodes;
  }

  function mountAll(container?: ParentNode): IslandHandle<E, Props>[] {
    if (!spec.selector) return [];
    const target: ParentNode | null =
      container ?? (typeof document !== "undefined" ? document : null);
    if (!target) return [];
    const handles: IslandHandle<E, Props>[] = [];
    for (const el of queryMatching(target, spec.selector)) {
      if (mounted.has(el)) continue;
      const handle = mount(el);
      if (handle) handles.push(handle);
    }
    return handles;
  }

  function unmountAll(container?: ParentNode): number {
    let count = 0;
    for (const el of Array.from(live)) {
      if (container && "contains" in container && typeof (container as Node).contains === "function") {
        if (!(container as Node).contains(el)) continue;
      }
      if (unmount(el)) count++;
    }
    return count;
  }

  function boot(options: BootOptions = {}): () => void {
    if (typeof document === "undefined") {
      return () => {};
    }
    const navEvent =
      options.navEvent !== undefined
        ? options.navEvent
        : spec.navEvent !== undefined
          ? spec.navEvent
          : "bext:navigated";
    const pruneDisconnected = options.pruneDisconnected !== false;

    const scan = () => {
      if (pruneDisconnected) prune();
      mountAll(options.container);
    };

    const doc = document;
    let onDomReady: (() => void) | null = null;
    if (doc.readyState === "loading") {
      onDomReady = () => {
        onDomReady = null;
        scan();
      };
      doc.addEventListener("DOMContentLoaded", onDomReady, { once: true });
    } else {
      scan();
    }

    if (navEvent) {
      doc.addEventListener(navEvent, scan);
    }

    return () => {
      if (onDomReady) {
        doc.removeEventListener("DOMContentLoaded", onDomReady);
        onDomReady = null;
      }
      if (navEvent) {
        doc.removeEventListener(navEvent, scan);
      }
      unmountAll(options.container);
    };
  }

  const defined: DefinedIsland<Props, E> = {
    name: islandName,
    selector: spec.selector,
    mount,
    unmount,
    isMounted,
    mountAll,
    unmountAll,
    prune,
    boot,
  };

  if (islandName) {
    getRegistry().set(islandName, defined);
  }

  if (spec.autoBoot && typeof document !== "undefined") {
    boot();
  }

  return defined;
}

/**
 * Discover and mount islands matching a selector or `DefinedIsland` under `root` (default `document`).
 *
 * Overloads:
 *  - `mountIslands(definedIsland, container?)`
 *  - `mountIslands(selector, definedIslandOrSetup, container?)`
 *  - `mountIslands(selector?, container?)` — mounts matching registered islands by selector or
 *    `data-bext-island` / `data-component` attribute.
 */
export function mountIslands<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
>(island: DefinedIsland<Props, E>, container?: ParentNode): IslandHandle<E, Props>[];
export function mountIslands<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
>(
  selector: string,
  islandOrSetup: DefinedIsland<Props, E> | IslandSetup<Props, E>,
  container?: ParentNode,
): IslandHandle<E, Props>[];
export function mountIslands(
  selector?: string,
  container?: ParentNode,
): IslandHandle<Element, Record<string, unknown>>[];
export function mountIslands(
  first?: string | DefinedIsland<any, any>,
  second?: ParentNode | DefinedIsland<any, any> | IslandSetup<any, any>,
  third?: ParentNode,
): IslandHandle<any, any>[] {
  const defaultContainer = typeof document !== "undefined" ? document : null;

  // Overload 1: mountIslands(definedIsland, container?)
  if (first && typeof first === "object" && typeof first.mountAll === "function") {
    return first.mountAll((second as ParentNode | undefined) ?? defaultContainer ?? undefined);
  }

  const selector = typeof first === "string" ? first : undefined;

  // Overload 2: mountIslands(selector, definedIsland | setupFn, container?)
  if (selector && second && (typeof second === "function" || (typeof second === "object" && "mount" in second && typeof second.mount === "function"))) {
    const target = third ?? defaultContainer;
    if (!target) return [];
    const island: DefinedIsland<any, any> =
      typeof second === "function"
        ? defineIsland({ selector, setup: second })
        : second;
    const handles: IslandHandle<any, any>[] = [];
    const elements: Element[] = [];
    if (
      "matches" in target &&
      typeof (target as unknown as Element).matches === "function" &&
      (target as unknown as Element).matches(selector)
    ) {
      elements.push(target as unknown as Element);
    }
    const found = target.querySelectorAll(selector);
    for (let i = 0; i < found.length; i++) elements.push(found[i]);
    for (const el of elements) {
      if (island.isMounted(el)) continue;
      const handle = island.mount(el);
      if (handle) handles.push(handle);
    }
    return handles;
  }

  // Overload 3: mountIslands(selector?, container?) using the global registry
  const target = (second as ParentNode | undefined) ?? defaultContainer;
  if (!target) return [];
  const registry = getRegistry();
  const handles: IslandHandle<any, any>[] = [];

  if (selector) {
    // 1. Registered islands explicitly declaring this selector
    for (const island of registry.values()) {
      if (island.selector === selector) {
        handles.push(...island.mountAll(target));
      }
    }
    // 2. Elements matching `selector` with `data-bext-island` or `data-component`
    const found = target.querySelectorAll(selector);
    for (let i = 0; i < found.length; i++) {
      const el = found[i];
      const name = el.getAttribute("data-bext-island") ?? el.getAttribute("data-component");
      if (!name) continue;
      const island = registry.get(name);
      if (!island || island.isMounted(el)) continue;
      const handle = island.mount(el);
      if (handle) handles.push(handle);
    }
    return handles;
  }

  // No selector: mount every registered island with a selector, plus attribute-named islands
  for (const island of registry.values()) {
    if (island.selector) {
      handles.push(...island.mountAll(target));
    }
  }
  const namedEls = target.querySelectorAll("[data-bext-island], bext-island[data-component]");
  for (let i = 0; i < namedEls.length; i++) {
    const el = namedEls[i];
    const name = el.getAttribute("data-bext-island") ?? el.getAttribute("data-component");
    if (!name) continue;
    const island = registry.get(name);
    if (!island || island.isMounted(el)) continue;
    const handle = island.mount(el);
    if (handle) handles.push(handle);
  }
  return handles;
}

/** Look up a named island in the global registry. */
export function getIsland<
  Props extends Record<string, unknown> = Record<string, unknown>,
  E extends Element = HTMLElement,
>(name: string): DefinedIsland<Props, E> | undefined {
  return getRegistry().get(name) as DefinedIsland<Props, E> | undefined;
}

/** Return all registered island names. */
export function listIslands(): string[] {
  return Array.from(getRegistry().keys());
}

/** Remove all islands from the global registry (primarily for tests). */
export function clearIslandRegistry(): void {
  getRegistry().clear();
}

// Expose browser-global hook for interoperability with classic vanilla scripts.
if (typeof globalThis !== "undefined") {
  const g = globalThis as unknown as BextIslandGlobal;
  if (!g.__bextDefineIsland) {
    g.__bextDefineIsland = defineIsland;
  }
}
