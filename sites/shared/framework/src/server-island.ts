// server-island.ts — Astro-style Server Islands for bext/PRISM.
// (steal from Astro server islands — see plan/bun-steals/)
//
// THE PROBLEM: today any personalized fragment (logged-in menu, cart count, an
// A/B block) forces the whole route to `force-dynamic` → no ISR caching at all.
//
// THE FIX: keep the page shell aggressively ISR-cached and render the dynamic
// hole separately. `<ServerIsland src="/_frag/user-menu" />` emits a cacheable
// placeholder in the page; on the client a tiny loader fetches `src` (a
// force-dynamic PRISM route that reads the session) and swaps the fragment in.
// So "one personalized block" no longer un-caches the entire page.
//
// Pure framework — no server change. The placeholder is plain HTML baked into
// the ISR-cached page; the loader is a self-guarding inline script (zero-config);
// the fragment is just another PRISM route.

import { safe, SafeHtml } from "./jsx";
import { SERVER_ISLAND_RUNTIME_JS } from "./runtime-assets/generated/manifest";

export interface ServerIslandProps {
  /** URL of a route/handler that renders this island's HTML fragment
   *  server-side. Typically a force-dynamic PRISM route that reads cookies. */
  src: string;
  /** Named partial in the same route. The route must still authenticate the
   * request, then return its HTML inside `data-bext-fragment="name"`. */
  fragment?: string;
  /** Optional props passed to `src` as a `?__props=` query param. NOT encrypted
   *  — the fragment route must treat them as untrusted; read the session for
   *  anything sensitive. (Encryption is a planned hardening.) */
  props?: Record<string, unknown>;
  /** HTML shown until the fragment loads (a skeleton/spinner). */
  fallback?: SafeHtml | string;
  /** When to fetch: "load" (default), "visible" (on scroll-into-view), or
   *  "idle" (requestIdleCallback). */
  on?: "load" | "visible" | "idle";
}

function escAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** URL-safe encode of props JSON. URLSearchParams performs the URL decoding. */
export function encodeServerIslandProps(props: Record<string, unknown>): string {
  return encodeURIComponent(JSON.stringify(props));
}

// Bundled from `./runtime-assets/server-island.client.ts`.
const LOADER = `<script>${SERVER_ISLAND_RUNTIME_JS}</script>`;

/**
 * Render a server island: a cacheable placeholder + a deferred client fetch of
 * `src`. The enclosing page stays ISR-cacheable; the fragment loads dynamically.
 */
export function ServerIsland(p: ServerIslandProps): SafeHtml {
  if (!p.src || !p.src.startsWith("/") || p.src.startsWith("//")) {
    throw new Error(`ServerIsland src must be a same-origin root-relative path: "${p.src}"`);
  }
  const fb =
    p.fallback == null ? "" : typeof p.fallback === "string" ? p.fallback : String(p.fallback);
  const propsAttr = p.props ? ` data-props="${escAttr(encodeServerIslandProps(p.props))}"` : "";
  const fragmentAttr = p.fragment ? ` data-fragment="${escAttr(p.fragment)}"` : "";
  const on = p.on === "visible" || p.on === "idle" ? p.on : "load";
  return safe(
    `<bext-server-island data-src="${escAttr(p.src)}" data-on="${on}"${propsAttr}${fragmentAttr}>${fb}</bext-server-island>` +
      LOADER,
  );
}

/** Optional: emit the loader once in a layout instead of relying on the
 *  per-island self-guarding copy (identical guard, so mixing is safe). */
export function serverIslandScript(): SafeHtml {
  return safe(LOADER);
}

/** Rendering hint only: never replaces a route's session/scope/permission gate. */
export function isServerIslandRequest(request: { headers: { get(name: string): string | null } }, fragment: string): boolean {
  return request.headers.get("x-bext-server-island") === "1" && request.headers.get("x-bext-fragment") === fragment;
}

/** Server-side helper for the FRAGMENT route: decode `?__props=` back to an
 *  object (returns `{}` when absent/invalid). */
export function readServerIslandProps(search: URLSearchParams | string): Record<string, unknown> {
  const raw =
    typeof search === "string"
      ? new URLSearchParams(search).get("__props")
      : search.get("__props");
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
