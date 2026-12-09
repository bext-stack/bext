// First-class PRISM resilience & island lifecycle primitives.
//
// Promoted from proven production patterns (Manage Waves 16-20) so every PRISM
// site gets single-flight coalescing, V8-safe fetch deadlines, bounded L1/ETag
// caching with negative caching, and leak-free soft-navigation island cleanup
// out of the box.

// ---------------------------------------------------------------------------
// 1. Single-flight request coalescing
// ---------------------------------------------------------------------------

const DEFAULT_MAX_INFLIGHT = 2048;

export interface SingleFlightGroup {
  run<T>(key: string, fn: () => Promise<T>): Promise<T>;
  inFlightCount(): number;
  clear(): void;
}

/**
 * Create an isolated single-flight coalescing group. Concurrent callers with
 * the same key share one in-flight promise and all receive its result or error.
 */
export function createSingleFlightGroup(maxKeys = DEFAULT_MAX_INFLIGHT): SingleFlightGroup {
  const inflight = new Map<string, Promise<unknown>>();
  return {
    run<T>(key: string, fn: () => Promise<T>): Promise<T> {
      const existing = inflight.get(key);
      if (existing) return existing as Promise<T>;
      if (inflight.size >= maxKeys) {
        // Bound map growth under extreme key cardinality by falling through.
        return fn();
      }
      let p: Promise<T>;
      try {
        p = Promise.resolve(fn());
      } catch (err) {
        return Promise.reject(err);
      }
      const wrapped = p.finally(() => {
        if (inflight.get(key) === wrapped) {
          inflight.delete(key);
        }
      });
      inflight.set(key, wrapped);
      return wrapped;
    },
    inFlightCount(): number {
      return inflight.size;
    },
    clear(): void {
      inflight.clear();
    },
  };
}

const defaultSingleFlight = createSingleFlightGroup();

/**
 * Coalesce concurrent async work sharing `key` onto a single in-flight call.
 */
export function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  return defaultSingleFlight.run(key, fn);
}

// ---------------------------------------------------------------------------
// 2. V8-safe fetch with guaranteed AbortController deadline & timer cleanup
// ---------------------------------------------------------------------------

export interface FetchWithTimeoutInit extends RequestInit {
  /** Request deadline in milliseconds (default: 15_000). Pass 0 to disable. */
  timeoutMs?: number;
}

/**
 * `fetch()` wrapper that enforces a default deadline via `AbortController`,
 * respects any caller-supplied `init.signal`, and guarantees `clearTimeout`
 * in `finally` so V8 timers never leak across renders.
 */
export async function fetchWithTimeout(
  input: string | URL | Request,
  init: FetchWithTimeoutInit = {},
): Promise<Response> {
  const { timeoutMs = 15_000, signal: outerSignal, ...rest } = init;
  if (!timeoutMs || timeoutMs <= 0 || typeof AbortController === "undefined") {
    return fetch(input, outerSignal ? { ...rest, signal: outerSignal } : rest);
  }
  const ctl = new AbortController();
  const onOuterAbort = () => ctl.abort(outerSignal?.reason);
  if (outerSignal) {
    if (outerSignal.aborted) {
      ctl.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    ctl.abort(new Error(`fetchWithTimeout: exceeded ${timeoutMs}ms`));
  }, timeoutMs);
  try {
    return await fetch(input, { ...rest, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
    if (outerSignal) {
      outerSignal.removeEventListener("abort", onOuterAbort);
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Bounded L1 / ETag memoization cache with optional negative caching
// ---------------------------------------------------------------------------

export interface L1CacheOptions {
  /** Maximum cached entries (default: 128). */
  maxEntries?: number;
  /** Default positive TTL in milliseconds (default: 30_000). */
  ttlMs?: number;
  /** Optional negative-cache TTL for `null`/`undefined` values (default: 0 = don't cache). */
  negativeTtlMs?: number;
}

export interface L1CacheEntry<T> {
  value: T;
  etag?: string;
  expiresAt: number;
}

export interface L1Cache<T> {
  get(key: string): T | undefined;
  getEntry(key: string): L1CacheEntry<T> | undefined;
  set(key: string, value: T, opts?: { ttlMs?: number; etag?: string }): void;
  delete(key: string): boolean;
  clear(): void;
  size(): number;
  /**
   * Read-through helper backed by single-flight coalescing so thundering herds
   * on an expired key trigger only one upstream load.
   */
  getOrLoad(
    key: string,
    loader: () => Promise<T | { value: T; etag?: string; ttlMs?: number }>,
  ): Promise<T>;
}

function isEnvelope<T>(
  v: T | { value: T; etag?: string; ttlMs?: number },
): v is { value: T; etag?: string; ttlMs?: number } {
  return (
    typeof v === "object" &&
    v !== null &&
    "value" in v &&
    ("etag" in v || "ttlMs" in v)
  );
}

export function createL1Cache<T>(options: L1CacheOptions = {}): L1Cache<T> {
  const maxEntries = Math.max(1, options.maxEntries ?? 128);
  const defaultTtlMs = Math.max(1, options.ttlMs ?? 30_000);
  const negativeTtlMs = Math.max(0, options.negativeTtlMs ?? 0);
  const store = new Map<string, L1CacheEntry<T>>();
  const sf = createSingleFlightGroup(Math.max(maxEntries * 2, 64));

  const getEntry = (key: string): L1CacheEntry<T> | undefined => {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      store.delete(key);
      return undefined;
    }
    // LRU touch: move to end of Map iteration order.
    store.delete(key);
    store.set(key, entry);
    return entry;
  };

  const set = (
    key: string,
    value: T,
    opts?: { ttlMs?: number; etag?: string },
  ): void => {
    const isNegative = value === null || value === undefined;
    const ttl = opts?.ttlMs ?? (isNegative ? negativeTtlMs : defaultTtlMs);
    if (ttl <= 0) return;
    if (store.has(key)) store.delete(key);
    while (store.size >= maxEntries) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) break;
      store.delete(oldest);
    }
    store.set(key, {
      value,
      etag: opts?.etag,
      expiresAt: Date.now() + ttl,
    });
  };

  return {
    get(key: string): T | undefined {
      return getEntry(key)?.value;
    },
    getEntry,
    set,
    delete(key: string): boolean {
      return store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    size(): number {
      return store.size;
    },
    async getOrLoad(key, loader): Promise<T> {
      const hit = getEntry(key);
      if (hit !== undefined) return hit.value;
      return sf.run(key, async () => {
        const again = getEntry(key);
        if (again !== undefined) return again.value;
        const loaded = await loader();
        if (isEnvelope(loaded)) {
          set(key, loaded.value, { ttlMs: loaded.ttlMs, etag: loaded.etag });
          return loaded.value;
        }
        set(key, loaded);
        return loaded;
      });
    },
  };
}

// ---------------------------------------------------------------------------
// 4. Unified island soft-navigation cleanup & AbortSignal lifecycle
// ---------------------------------------------------------------------------

type CleanupFn = () => void;

interface IslandScopeState {
  controller: AbortController | null;
  cleanups: Set<CleanupFn>;
}

const islandScopes = new WeakMap<object, IslandScopeState>();
const activeIslands = new Set<object>();
let teardownListenerInstalled = false;

function getOrCreateScope(root: object): IslandScopeState {
  let state = islandScopes.get(root);
  if (!state) {
    state = {
      controller: typeof AbortController !== "undefined" ? new AbortController() : null,
      cleanups: new Set(),
    };
    islandScopes.set(root, state);
    activeIslands.add(root);
  }
  return state;
}

/**
 * Return an `AbortSignal` tied to an island root element. Automatically aborts
 * when the island is torn down or detached during PRISM soft navigation.
 */
export function getIslandAbortSignal(root: object): AbortSignal | undefined {
  installIslandTeardownListener();
  return getOrCreateScope(root).controller?.signal;
}

/**
 * Register a cleanup callback (clearInterval, removeEventListener, close WS,
 * etc.) bound to an island root. Runs automatically when the island is torn
 * down or removed from the document on soft navigation.
 */
export function onIslandCleanup(root: object, cleanup: CleanupFn): () => void {
  installIslandTeardownListener();
  const state = getOrCreateScope(root);
  state.cleanups.add(cleanup);
  return () => {
    state.cleanups.delete(cleanup);
  };
}

/**
 * Explicitly abort an island's signal and invoke all registered cleanups.
 */
export function teardownIsland(root: object): void {
  const state = islandScopes.get(root);
  activeIslands.delete(root);
  if (!state) return;
  islandScopes.delete(root);
  try {
    state.controller?.abort();
  } catch {
    // ignore abort listener errors
  }
  for (const fn of state.cleanups) {
    try {
      fn();
    } catch {
      // isolate cleanup errors so sibling cleanups always run
    }
  }
  state.cleanups.clear();
}

/**
 * Sweep any tracked island roots that are no longer connected to the live DOM.
 */
export function sweepDisconnectedIslands(): number {
  let tornDown = 0;
  for (const root of Array.from(activeIslands)) {
    const maybeNode = root as { isConnected?: boolean };
    if (maybeNode.isConnected === false) {
      teardownIsland(root);
      tornDown++;
    }
  }
  return tornDown;
}

/**
 * Install idempotent document/window listeners that sweep disconnected islands
 * on `bext:navigated` and `bext:navigation-start` (handling both document and
 * window dispatch targets cleanly).
 */
export function installIslandTeardownListener(): void {
  if (teardownListenerInstalled) return;
  if (typeof document === "undefined") return;
  teardownListenerInstalled = true;
  const sweep = () => {
    sweepDisconnectedIslands();
  };
  document.addEventListener("bext:navigated", sweep);
  document.addEventListener("bext:navigation-start", sweep);
  if (typeof window !== "undefined") {
    window.addEventListener("bext:navigated", sweep);
    window.addEventListener("pagehide", sweep);
  }
}
