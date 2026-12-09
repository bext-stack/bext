export {};

interface ServerIslandState {
  controller?: AbortController;
  io?: IntersectionObserver | null;
  idle?: number | null;
}

interface ServerIslandWindow {
  __bextSI?: number;
  __bextScanServerIslands?: () => void;
  IntersectionObserver?: typeof IntersectionObserver;
  requestIdleCallback?: (cb: () => void) => number;
  cancelIdleCallback?: (id: number) => void;
}

const win = window as unknown as ServerIslandWindow;
if (win.__bextSI === 2) {
  win.__bextScanServerIslands?.();
} else {
  win.__bextSI = 2;
  const pending = new Map<Element, ServerIslandState>();

  function cancel(el: Element, state: ServerIslandState): void {
    if (pending.get(el) !== state) return;
    if (state.controller) state.controller.abort();
    if (state.io) state.io.disconnect();
    if (state.idle != null && win.cancelIdleCallback) win.cancelIdleCallback(state.idle);
    pending.delete(el);
    el.removeAttribute("data-bext-island-state");
  }

  function load(el: Element, state: ServerIslandState): void {
    if (pending.get(el) !== state) return;
    if (!el.isConnected) {
      cancel(el, state);
      return;
    }
    if (state.controller) return;
    if (state.io) {
      state.io.disconnect();
      state.io = null;
    }
    state.idle = null;
    state.controller = new AbortController();
    el.setAttribute("aria-busy", "true");
    Promise.resolve()
      .then(() => {
        const url = new URL(el.getAttribute("data-src") || "", location.href);
        if (url.origin !== location.origin) {
          throw new Error("Cross-origin server island rejected");
        }
        const props = el.getAttribute("data-props");
        if (props) url.searchParams.set("__props", decodeURIComponent(props));
        const fragment = el.getAttribute("data-fragment");
        const headers: Record<string, string> = { "x-bext-server-island": "1" };
        if (fragment) headers["x-bext-fragment"] = fragment;
        return fetch(url.href, {
          headers,
          credentials: "same-origin",
          cache: "no-store",
          signal: state.controller!.signal,
        });
      })
      .then((response) => {
        if (!response.ok || response.redirected) throw new Error("Unavailable server island");
        return response.text();
      })
      .then((rawHtml) => {
        if (!el.isConnected || pending.get(el) !== state) return;
        let html = rawHtml;
        const fragment = el.getAttribute("data-fragment");
        if (fragment) {
          const doc = new DOMParser().parseFromString(html, "text/html");
          const match = Array.from(doc.querySelectorAll("[data-bext-fragment]")).find(
            (node) => node.getAttribute("data-bext-fragment") === fragment,
          );
          if (!match) throw new Error("Missing server island fragment");
          html = match.innerHTML;
        }
        el.innerHTML = html;
        el.setAttribute("data-bext-island-state", "ready");
        el.removeAttribute("aria-busy");
        pending.delete(el);
        el.querySelectorAll("script").forEach((old) => {
          const script = document.createElement("script");
          Array.from(old.attributes).forEach((attr) => {
            script.setAttribute(attr.name, attr.value);
          });
          script.textContent = old.textContent;
          old.replaceWith(script);
        });
        el.dispatchEvent(new CustomEvent("bext:island-loaded", { bubbles: true }));
      })
      .catch(() => {
        if (!el.isConnected || pending.get(el) !== state) return;
        pending.delete(el);
        el.setAttribute("data-bext-island-state", "error");
        el.removeAttribute("aria-busy");
        el.querySelectorAll("[data-bext-island-loading]").forEach((node) => {
          (node as HTMLElement).hidden = true;
        });
        el.querySelectorAll("[data-bext-island-error]").forEach((node) => {
          (node as HTMLElement).hidden = false;
        });
        el.dispatchEvent(new CustomEvent("bext:island-error", { bubbles: true }));
      });
  }

  function scan(): void {
    pending.forEach((state, el) => {
      if (!el.isConnected) cancel(el, state);
    });
    document.querySelectorAll("bext-server-island").forEach((el) => {
      if (el.hasAttribute("data-bext-island-state")) return;
      const state: ServerIslandState = {};
      pending.set(el, state);
      el.setAttribute("data-bext-island-state", "pending");
      const on = el.getAttribute("data-on");
      if (on === "visible" && win.IntersectionObserver) {
        state.io = new win.IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) load(el, state);
        });
        state.io.observe(el);
      } else if (on === "idle" && win.requestIdleCallback) {
        state.idle = win.requestIdleCallback(() => {
          load(el, state);
        });
      } else {
        load(el, state);
      }
    });
  }

  win.__bextScanServerIslands = scan;
  document.addEventListener("bext:navigated", scan);
  document.addEventListener("bext:island-loaded", scan);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scan, { once: true });
  } else {
    scan();
  }
}
