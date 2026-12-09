/**
 * Client-side runtime for bext template sites.
 *
 * Provides:
 * 1. **Client-side navigation** — intercepts link clicks, fetches HTML,
 *    morphs the page without full reload (like Turbo/PJAX)
 * 2. **Live reload** — listens for server rebuild events via SSE,
 *    refreshes the page when the bundle changes
 * 3. **View transitions** — uses the View Transitions API when available
 *
 * The browser runtime logic lives in real type-checked `*.client.ts` modules
 * under `./runtime-assets/` and is bundled deterministically into
 * `./runtime-assets/generated/manifest.ts` by
 * `sites/shared/framework/tools/build-runtime-assets.ts`.
 *
 * Include in your template:
 * ```tsx
 * import { clientRuntime } from "@bext-stack/framework/client";
 * // In template <body>:
 * {clientRuntime({ liveReload: true })}
 * ```
 */

import { safe, type SafeHtml } from "./jsx";
import {
  LIVE_RELOAD_AUTO_RUNTIME_FN,
  LIVE_RELOAD_POLL_RUNTIME_FN,
  LIVE_RELOAD_SSE_RUNTIME_FN,
  NAVIGATE_RUNTIME_FN,
} from "./runtime-assets/generated/manifest";

export interface ClientRuntimeOptions {
  /** Enable client-side navigation (SPA-like link interception). Default: true */
  navigation?: boolean;
  /** Restrict soft navigation to this pathname subtree. Other documents load normally. */
  navigationRoot?: string;
  /** Query keys that change document-owned context and require a full navigation. */
  hardNavigationParams?: string[];
  /** Values already represented by the rendered shell. Matching query values may navigate softly.
   * Capture these on the server; mutable browser cookies may already name a different shell. */
  navigationContext?: Record<string, string>;
  /** Disable speculative requests on private/data-heavy consoles. Default: true. */
  prefetch?: boolean;
  /** Keep the current page and emit bext:navigation-error on failure. Default: false. */
  softErrors?: boolean;
  /** Enable live reload (auto-refresh on server rebuild). Default: false.
   *  - `"sse"` — uses Server-Sent Events (requires realtime feature)
   *  - `"poll"` — polls a version endpoint every few seconds (no server deps)
   *  - `true` — auto-detect: tries SSE, falls back to polling
   *  - `false` — disabled
   */
  liveReload?: boolean | "sse" | "poll";
  /** Polling interval in ms (for "poll" mode). Default: 2000 */
  pollInterval?: number;
  /** CSS selector for the content container to swap. Default: "main" */
  contentSelector?: string;
  /** CSS selector for elements to persist across navigations. Default: "nav, header, footer" */
  persistSelector?: string;
  /** Enable View Transitions API. Default: true */
  viewTransitions?: boolean;
  /** SSE endpoint for live reload events. Default: "/__bext/events?topics=reload" */
  sseEndpoint?: string;
  /** Emit `console.debug` lines from the runtime for diagnosing nav /
   *  prefetch behaviour. Default: false. Enabled output is gated under
   *  the `[bext]` prefix and grouped, so filtering for "bext" in
   *  DevTools shows the full lifecycle of each navigation. */
  debug?: boolean;
}

/**
 * Generate the client-side runtime `<script>` tag (inline).
 */
export function clientRuntime(opts: ClientRuntimeOptions = {}): SafeHtml {
  return safe(`<script data-bext-runtime>${clientRuntimeBody(opts)}</script>`);
}

/**
 * Serialize only the client runtime JSON config (escaped for `<script>`).
 */
export function clientRuntimeConfigJson(opts: ClientRuntimeOptions = {}): string {
  return JSON.stringify({
    sel: opts.contentSelector ?? "main",
    vt: opts.viewTransitions !== false,
    sse: opts.sseEndpoint ?? "/__bext/events?topics=reload",
    pollMs: opts.pollInterval ?? 2000,
    debug: !!opts.debug,
    navRoot: opts.navigationRoot ?? "",
    hardParams: opts.hardNavigationParams ?? [],
    prefetch: opts.prefetch !== false,
    softErrors: !!opts.softErrors,
    navContext: opts.navigationContext ?? {},
  }).replace(/</g, "\\u003c");
}

/**
 * Generate an externalized, immutable-cacheable client runtime `<script>` pair:
 * a tiny JSON config element plus a deferred `<script src>` pointing at a
 * static content-hashed copy of the navigate runtime instead of inlining ~24 KB
 * into every HTML document.
 */
export function clientRuntimeExternal(
  src: string,
  opts: ClientRuntimeOptions = {},
): SafeHtml {
  const safeSrc = src.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const cfgJson = clientRuntimeConfigJson(opts);
  return safe(
    `<script data-bext-runtime-config type="application/json">${cfgJson}</script>` +
      `<script data-bext-runtime src="${safeSrc}" defer></script>`,
  );
}

/**
 * Same as `clientRuntime()` but returns just the JavaScript body (no
 * `<script>` tag wrapper). Use this from React layouts where you want
 * to render a `<script>` element via JSX:
 *
 * ```tsx
 * <script
 *   data-bext-runtime
 *   dangerouslySetInnerHTML={{ __html: clientRuntimeBody({ navigation: true }) }}
 * />
 * ```
 */
export function clientRuntimeBody(opts: ClientRuntimeOptions = {}): string {
  const nav = opts.navigation !== false;
  const lr = opts.liveReload;
  const useSSE = lr === "sse" || lr === true;
  const usePoll = lr === "poll" || lr === true;

  let reloadFn = "";
  if (useSSE && usePoll) reloadFn = LIVE_RELOAD_AUTO_RUNTIME_FN;
  else if (useSSE) reloadFn = LIVE_RELOAD_SSE_RUNTIME_FN;
  else if (usePoll) reloadFn = LIVE_RELOAD_POLL_RUNTIME_FN;

  if (!nav && !reloadFn) return "";

  const cfgJson = JSON.stringify({
    sel: opts.contentSelector ?? "main",
    vt: opts.viewTransitions !== false,
    sse: opts.sseEndpoint ?? "/__bext/events?topics=reload",
    pollMs: opts.pollInterval ?? 2000,
    debug: !!opts.debug,
    navRoot: opts.navigationRoot ?? "",
    hardParams: opts.hardNavigationParams ?? [],
    prefetch: opts.prefetch !== false,
    softErrors: !!opts.softErrors,
    navContext: opts.navigationContext ?? {},
  }).replace(/</g, "\\u003c");

  const parts: string[] = [];
  if (nav) parts.push(`${NAVIGATE_RUNTIME_FN}(${cfgJson});`);
  if (reloadFn) parts.push(`${reloadFn}(${cfgJson});`);
  return parts.join("\n");
}

/**
 * Generate a content-hashed URL for cache busting.
 * The hash is computed from the file content at build time.
 */
export function hashedUrl(path: string, hash: string): string {
  const ext = path.lastIndexOf(".");
  if (ext === -1) return `${path}?v=${hash}`;
  return `${path.slice(0, ext)}.${hash}${path.slice(ext)}`;
}
