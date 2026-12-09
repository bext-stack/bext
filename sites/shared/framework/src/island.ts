/**
 * Islands architecture for bext — server renders static HTML with hydration
 * markers. Client-side JS progressively enhances interactive components.
 *
 * Server usage:
 * ```tsx
 * import { island } from "@bext-stack/framework/island";
 * <div>{island("Counter", { initial: 0 }, "<span>0</span>")}</div>
 * ```
 *
 * Client: call `islandScript()` and inject it near `</body>`. It emits a
 * lazy loader that `import()`s + `mount(el, props)`s each island only as it
 * nears the viewport (IntersectionObserver) or on first interaction — the
 * server-rendered fallback stays interactive until hydration happens.
 */

import { escapeHtml, safe, type SafeHtml } from "./jsx";
import { ISLAND_LOADER_RUNTIME_FN } from "./runtime-assets/generated/manifest";

/**
 * Render an island marker with server-side fallback HTML.
 *
 * @param name — Component name (matches `/islands/{name}.js` on the client)
 * @param props — Serializable props passed to the client component
 * @param fallback — Static HTML rendered server-side (shown before hydration)
 */
export function island(name: string, props: Record<string, any>, fallback = ""): SafeHtml {
  const propsJson = JSON.stringify(props)
    .replace(/&/g, "&amp;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "\\u003c");
  return safe(
    `<bext-island data-component="${escapeHtml(name)}" data-props='${propsJson}'>${fallback}</bext-island>`,
  );
}

/**
 * Generate the minimal client-side hydration script.
 * Include this in your template's `<body>` or as a separate `<script>`.
 *
 * Hydration is LAZY: each `<bext-island>`'s module is `import()`-ed and mounted
 * only when the element approaches the viewport (IntersectionObserver, with
 * `rootMargin: "200px"` so it hydrates just BEFORE it scrolls into view to
 * avoid interaction lag) OR on the first user interaction that reaches it
 * (`focusin` / `pointerover` / `touchstart`) — whichever comes first, so a fast
 * user is never blocked waiting for the observer.
 *
 * Safety:
 *  - Above-the-fold islands hydrate immediately: `IntersectionObserver` queues
 *    an initial callback for every observed target, and already-visible ones
 *    report `isIntersecting` on the first tick.
 *  - No `IntersectionObserver` (old browsers) → falls back to the original eager
 *    behavior (import + mount every island up-front). No regression.
 *  - The server-rendered fallback HTML inside `<bext-island>` stays visible and
 *    interactive before hydration — nothing is hidden or gated on JS.
 *  - Each island hydrates exactly once: a per-element `__bextHydrated` flag
 *    guards against the observer and the interaction listeners both firing.
 *
 * Opt out of laziness for a critical island (e.g. primary nav): add a
 * `data-eager` attribute to its `<bext-island>` marker and it hydrates on load.
 */
export function islandScript(basePath = "/islands"): SafeHtml {
  // Bundled from `./runtime-assets/island-loader.client.ts`.
  const safeBase = JSON.stringify(basePath).replace(/</g, "\\u003c");
  return safe(`<script type="module">${ISLAND_LOADER_RUNTIME_FN}(${safeBase});</script>`);
}
