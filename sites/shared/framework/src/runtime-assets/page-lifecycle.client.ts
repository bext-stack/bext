import type { BextRuntimeWindow } from "./client-config.client";
import { PAGE_LIFECYCLE_ARGUMENTS } from "./page-lifecycle-args";

interface PageScope {
  root: Element;
  readonly alive: boolean;
  run: (fn: (...args: unknown[]) => void, key?: string) => void;
  onDispose: (fn: () => void) => void;
  load: (url: string, script: HTMLScriptElement | null, vendor?: boolean) => void;
  cancelReads: () => void;
  dispose: () => void;
}

interface GlobalEntry {
  before: PropertyDescriptor | undefined;
  value: unknown;
}

type ObserverCtor = new (
  callback: (...args: unknown[]) => void,
  ...rest: unknown[]
) => { disconnect: () => void };

type LocationKey = "href" | "origin" | "protocol" | "host" | "hostname" | "port" | "pathname" | "search" | "hash";

const winGlobal = window as unknown as BextRuntimeWindow & Record<PropertyKey, unknown>;

if (!winGlobal.__bextPage) {
  const scopes = new WeakMap<Element, PageScope>();
  let current: PageScope | null = null;
  const vendors = new Set<string>();
  const nativeFetch = window.fetch.bind(window);

  // Each abandoned chain must become unreachable; a shared pending promise retains its reactions.
  function pending<T = never>(): Promise<T> {
    return new Promise<T>(() => {});
  }

  function rootOf(script: Element | null): Element | null {
    return (script && script.closest("main")) || document.querySelector("main");
  }

  function scopeFor(root: Element | null): PageScope | null {
    if (!root || !root.isConnected) return null;
    const hit = scopes.get(root);
    if (hit) return hit;

    const cleanups: Array<() => void> = [];
    const reads = new Set<AbortController>();
    const globals = new Map<PropertyKey, GlobalEntry>();
    const keys = new Set<string>();
    let alive = true;
    let queue: Promise<unknown> = Promise.resolve();

    function guard<T>(p: Promise<T>): Promise<T> {
      return Promise.resolve(p).then(
        (v) => (alive ? v : pending<T>()),
        (e) => {
          if (!alive) return pending<T>();
          throw e;
        },
      );
    }

    function listen(
      target: EventTarget,
      type: string,
      fn: EventListenerOrEventListenerObject,
      opts?: boolean | AddEventListenerOptions,
    ): void {
      if (!alive) return;
      target.addEventListener(type, fn, opts);
      cleanups.push(() => {
        target.removeEventListener(type, fn, opts);
      });
    }

    function timer(kind: "setTimeout" | "setInterval", fn: (...a: unknown[]) => void, ms: number | undefined, args: unknown[]): number {
      if (!alive) return 0;
      const invoke = (): void => {
        if (alive) fn.apply(window, args);
      };
      const id = kind === "setInterval" ? window.setInterval(invoke, ms) : window.setTimeout(invoke, ms);
      cleanups.push(() => {
        if (kind === "setInterval") window.clearInterval(id);
        else window.clearTimeout(id);
      });
      return id;
    }

    function timeout(fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]): number {
      return timer("setTimeout", fn, ms, args);
    }

    function interval(fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]): number {
      return timer("setInterval", fn, ms, args);
    }

    function frame(fn: FrameRequestCallback): number {
      if (!alive) return 0;
      const id = window.requestAnimationFrame((t) => {
        if (alive) fn(t);
      });
      cleanups.push(() => {
        window.cancelAnimationFrame(id);
      });
      return id;
    }

    function observer(
      Ctor: ObserverCtor | undefined,
    ): ((fn: (...args: unknown[]) => void, ...rest: unknown[]) => { disconnect: () => void }) | undefined {
      if (!Ctor) return undefined;
      return function ScopedObserver(fn: (...args: unknown[]) => void, ...rest: unknown[]) {
        const wrapped = function (this: unknown, ...cbArgs: unknown[]): void {
          if (alive) fn.apply(this, cbArgs);
        };
        const instance = new Ctor(wrapped, ...rest);
        cleanups.push(() => {
          instance.disconnect();
        });
        return instance;
      };
    }

    function request(input: RequestInfo | URL, options?: RequestInit): Promise<Response> {
      if (!alive) return pending<Response>();
      const reqMethod = (options && options.method) || (input && typeof input === "object" && "method" in input ? input.method : undefined) || "GET";
      const method = String(reqMethod).toUpperCase();
      const read = method === "GET" || method === "HEAD";
      const init: RequestInit = Object.assign({}, options);
      let controller: AbortController | null = null;
      const inputSignal = input && typeof input === "object" && "signal" in input ? input.signal : undefined;
      const signal = init.signal || inputSignal;
      let remove: (() => void) | null = null;
      if (read) {
        controller = new AbortController();
        reads.add(controller);
        init.signal = controller.signal;
        if (signal) {
          const abort = (): void => {
            controller!.abort(signal.reason);
          };
          if (signal.aborted) abort();
          else {
            signal.addEventListener("abort", abort, { once: true });
            remove = () => {
              signal.removeEventListener("abort", abort);
            };
          }
        }
      }
      function release(): void {
        if (controller) reads.delete(controller);
        if (remove) remove();
      }
      return guard(
        nativeFetch(input, init).then(
          (response) => {
            if (!alive) {
              release();
              return pending<Response>();
            }
            return new Proxy(response, {
              get(target, key) {
                const value = Reflect.get(target, key, target);
                if (typeof value !== "function") return value;
                if (typeof key === "string" && ["json", "text", "blob", "arrayBuffer", "formData"].indexOf(key) >= 0) {
                  return function (...args: unknown[]) {
                    return guard(
                      (value.apply(target, args) as Promise<unknown>)
                        .catch((error: unknown) => {
                          if (controller && controller.signal.aborted && !signal?.aborted) return pending();
                          throw error;
                        })
                        .finally(release),
                    );
                  };
                }
                return value.bind(target);
              },
            });
          },
          (error: unknown) => {
            release();
            if (controller && controller.signal.aborted && !signal?.aborted) return pending<Response>();
            throw error;
          },
        ),
      );
    }

    // Location's methods are non-configurable in browsers: a Proxy cannot
    // replace them. A facade also prevents a stale callback redirecting a new page.
    const loc: Record<string, unknown> = {
      assign(url: string): void {
        if (alive) {
          if (winGlobal.__bextNavigate) winGlobal.__bextNavigate(url);
          else window.location.assign(url);
        }
      },
      replace(url: string): void {
        if (alive) {
          if (winGlobal.__bextNavigate) winGlobal.__bextNavigate(url, { replace: true });
          else window.location.replace(url);
        }
      },
      reload(): void {
        if (alive) {
          if (winGlobal.bextReload) winGlobal.bextReload();
          else window.location.reload();
        }
      },
      toString(): string {
        return window.location.href;
      },
    };
    const locKeys: LocationKey[] = ["href", "origin", "protocol", "host", "hostname", "port", "pathname", "search", "hash"];
    locKeys.forEach((key) => {
      Object.defineProperty(loc, key, {
        get() {
          return window.location[key];
        },
        set(value: string) {
          if (alive) {
            if (key === "href") (loc.assign as (url: string) => void)(value);
            else (window.location as unknown as Record<string, string>)[key] = value;
          }
        },
      });
    });

    const doc = new Proxy(document, {
      get(target, key) {
        if (key === "addEventListener") {
          return (type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
            listen(target, type, fn, opts);
          };
        }
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
      set(target, key, value) {
        if (alive) Reflect.set(target, key, value, target);
        return true;
      },
    });

    const mutation = observer(window.MutationObserver as unknown as ObserverCtor | undefined);
    const intersection = observer(window.IntersectionObserver as unknown as ObserverCtor | undefined);

    const win = new Proxy(window, {
      get(target, key) {
        if (key === "document") return doc;
        if (key === "location") return loc;
        if (key === "fetch") return request;
        if (key === "setTimeout") return timeout;
        if (key === "setInterval") return interval;
        if (key === "requestAnimationFrame") return frame;
        if (key === "MutationObserver") return mutation;
        if (key === "IntersectionObserver") return intersection;
        if (key === "addEventListener") {
          return (type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
            listen(target, type, fn, opts);
          };
        }
        const value = Reflect.get(target, key, target);
        return typeof value === "function" &&
          /^(?:alert|confirm|prompt|scroll|open|close|matchMedia|clear|cancel)/.test(String(key))
          ? value.bind(target)
          : value;
      },
      set(target, key, value) {
        if (!alive) return true;
        if (key === "location") {
          loc.href = value;
          return true;
        }
        if (!globals.has(key)) {
          globals.set(key, { before: Object.getOwnPropertyDescriptor(target, key), value });
        } else {
          globals.get(key)!.value = value;
        }
        Reflect.set(target, key, value, target);
        return true;
      },
    });

    const scope: PageScope = {
      root,
      get alive() {
        return alive;
      },
      run(fn, key) {
        if (!alive || !root.isConnected || (key && keys.has(key))) return;
        if (key) keys.add(key);
        fn(
          win,
          win,
          win,
          doc,
          request,
          timeout,
          interval,
          window.clearTimeout.bind(window),
          window.clearInterval.bind(window),
          frame,
          window.cancelAnimationFrame.bind(window),
          mutation,
          intersection,
          loc,
        );
      },
      onDispose(fn) {
        if (alive) cleanups.push(fn);
        else fn();
      },
      load(url, script, vendor) {
        if (vendor && vendors.has(url)) return;
        const body = request(url, { cache: "default" }).then((r) => {
          if (!r.ok) throw Error("Script " + r.status);
          return r.text();
        });
        // Observe rejection immediately even when an earlier script is still loading.
        body.catch(() => {});
        queue = queue
          .then(() => body)
          .then((code) => {
            if (!alive || !script || !script.isConnected) return;
            const node = document.createElement("script");
            node.setAttribute("data-bext-page", "");
            node.textContent = vendor
              ? code
              : "window.__bextPage.run(function(" + PAGE_LIFECYCLE_ARGUMENTS + "){\n" + code + "\n});";
            script.replaceWith(node);
            if (vendor) vendors.add(url);
          })
          .catch((error: unknown) => {
            if (alive) {
              console.error("[bext page script]", error);
              document.dispatchEvent(new CustomEvent("bext:script-error", { detail: { url } }));
            }
          });
      },
      cancelReads() {
        reads.forEach((c) => {
          c.abort();
        });
        reads.clear();
      },
      dispose() {
        if (!alive) return;
        alive = false;
        scope.cancelReads();
        cleanups.splice(0).forEach((clean) => {
          try {
            clean();
          } catch {
            // Isolate cleanup failures
          }
        });
        globals.forEach((entry, key) => {
          if (winGlobal[key] !== entry.value) return;
          try {
            if (entry.before) Object.defineProperty(window, key, entry.before);
            else delete winGlobal[key];
          } catch {
            // Non-configurable property
          }
        });
        globals.clear();
      },
    };
    scopes.set(root, scope);
    current = scope;
    return scope;
  }

  winGlobal.__bextPage = {
    run(fn, key) {
      const scope = scopeFor(rootOf(document.currentScript));
      if (scope) scope.run(fn, key);
    },
    load(url, script, vendor) {
      const scope = scopeFor(rootOf(script));
      if (scope) scope.load(url, script, vendor);
    },
    onDispose(fn) {
      const scope = scopeFor(rootOf(document.currentScript));
      if (scope) scope.onDispose(fn);
    },
    dispose() {
      if (current) current.dispose();
      current = null;
    },
    cancelReads() {
      if (current) current.cancelReads();
    },
  };

  window.addEventListener("pagehide", (e: PageTransitionEvent) => {
    if (!e.persisted && winGlobal.__bextPage) winGlobal.__bextPage.dispose();
  });
}
