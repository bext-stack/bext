import type { ManifestIslandLoaderConfig } from "./manifest-island-loader.client";

interface DevIslandElement extends HTMLElement {
  __prism?: boolean;
  __bs_mounted?: boolean;
}

interface DevIslandModule {
  mount?: () => void;
}

interface IdleWindow {
  requestIdleCallback?: (cb: () => void) => number;
}

export default function bootDevIslandLoader(cfg: ManifestIslandLoaderConfig): void {
  const { rm, sm } = cfg;
  const win = window as unknown as IdleWindow;
  document.querySelectorAll("bext-island[data-component]").forEach((node) => {
    const el = node as DevIslandElement;
    if (el.__prism || el.__bs_mounted) return;
    const n = el.dataset.component;
    if (!n) return;
    const rt = el.dataset.runtime;
    const u = rt === "signals" ? sm[n] : rm[n];
    if (!u) return;
    function go(): void {
      import(u)
        .then((mod: DevIslandModule) => {
          if (mod.mount) mod.mount();
        })
        .catch((e: unknown) => {
          console.error("[bext:island]", n, e);
        });
    }
    const lazy = el.dataset.lazy;
    if (lazy === "visible" && "IntersectionObserver" in window) {
      new IntersectionObserver(
        (entries, io) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              io.disconnect();
              go();
            }
          });
        },
        { rootMargin: "200px" },
      ).observe(el);
    } else if (lazy === "idle" && win.requestIdleCallback) {
      win.requestIdleCallback(go);
    } else {
      go();
    }
  });
}
