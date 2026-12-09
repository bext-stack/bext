// Partial Prerendering (PPR) primitives for @bext-stack/framework (RUN-03).
//
// Build-time static shell rendering + request-time out-of-order dynamic hole
// streaming over Bext's existing `window.__bextSuspense.swap(id)` protocol
// (`./runtime-assets/suspense.client.ts`).
//
// V8-isolate safe: zero `node:*` imports, deterministic pure-TS SHA-256,
// compatible with `tsc-rs --pipe` transpilation.
//
// Wire format (shared identically with `crates/bext-server/src/ppr.rs` and
// `scripts/host/bext_ppr_shells.py`):
//
//   Static shell placeholder (emitted at build time):
//     <bext-suspense id="bext-s-<holeId>" data-id="<holeId>" data-bext-ppr-hole="<holeId>">{fallback}</bext-suspense>
//
//   Streamed dynamic hole chunk (emitted per request as each hole resolves):
//     <template id="bext-t-<holeId>" data-suspense-real="<holeId>">{safeHtml}</template>
//     <script>window.__bextSuspense.swap("<holeId>")</script>

import { asAsyncIterable, collect, escapeHtml, SafeHtml, safe, type Renderable } from "./jsx";
import { Suspense, SUSPENSE_CLIENT_RUNTIME } from "./streaming";

export const PPR_SCHEMA_VERSION = 1 as const;

/** Strict identifier pattern for PPR dynamic hole IDs.
 *  Guarantees safety in HTML attributes, CSS selectors (`[data-id="..."]`),
 *  and inline swap script arguments without escaping ambiguity. */
export const PPR_HOLE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Canonical `<site>@<rev>` release identifier pattern (REL-03). */
export const PPR_RELEASE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}@[a-z0-9][a-z0-9._-]{0,63}$/;

export function isValidPprHoleId(id: string): boolean {
  return typeof id === "string" && PPR_HOLE_ID_RE.test(id);
}

export function assertValidPprHoleId(id: string): string {
  if (!isValidPprHoleId(id)) {
    throw new Error(
      `Invalid PPR hole id "${String(id)}": must match ${PPR_HOLE_ID_RE.source}`,
    );
  }
  return id;
}

export function isValidPprReleaseId(releaseId: string): boolean {
  return typeof releaseId === "string" && PPR_RELEASE_ID_RE.test(releaseId);
}

export function assertValidPprReleaseId(releaseId: string): string {
  if (!isValidPprReleaseId(releaseId)) {
    throw new Error(
      `Invalid PPR releaseId "${String(releaseId)}": expected "<site>@<rev>"`,
    );
  }
  return releaseId;
}

export function assertValidPprRoute(route: string): string {
  if (
    typeof route !== "string" ||
    !route.startsWith("/") ||
    /[\s\0]/.test(route)
  ) {
    throw new Error(
      `Invalid PPR route "${String(route)}": must start with "/" and contain no whitespace`,
    );
  }
  return route;
}

// ── Build-time static shell capture context ──────────────────────────────────

interface PprCaptureContext {
  readonly holeIds: string[];
  readonly seen: Set<string>;
  autoCounter: number;
}

interface AsyncLocalStorageLike<T> {
  getStore(): T | undefined;
  run<R>(store: T, callback: () => R): R;
}

let pprCaptureAls: AsyncLocalStorageLike<PprCaptureContext> | null | undefined;
function getPprCaptureAls(): AsyncLocalStorageLike<PprCaptureContext> | null {
  if (pprCaptureAls !== undefined) return pprCaptureAls;
  try {
    const getBuiltin = (globalThis as any).process?.getBuiltinModule;
    const mod = typeof getBuiltin === "function" ? getBuiltin("node:async_hooks") : null;
    if (mod && typeof mod.AsyncLocalStorage === "function") {
      pprCaptureAls = new mod.AsyncLocalStorage();
      return pprCaptureAls!;
    }
  } catch {}
  pprCaptureAls = null;
  return null;
}

const captureStack: PprCaptureContext[] = [];

function currentCapture(): PprCaptureContext | undefined {
  const als = getPprCaptureAls();
  if (als) return als.getStore();
  return captureStack.length > 0 ? captureStack[captureStack.length - 1] : undefined;
}

/** Whether code is currently executing inside `renderPprStaticShell`. */
export function isPprStaticShellCapture(): boolean {
  return currentCapture() !== undefined;
}

// ── Pure-TS FIPS 180-4 SHA-256 (V8-isolate safe, zero node:crypto) ───────────

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function encodeUtf8(str: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str);
  }
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

/** Deterministic UTF-8 SHA-256 hex digest (V8-isolate safe). */
export function sha256Hex(input: string): string {
  const data = encodeUtf8(input);
  const bitLen = data.length * 8;
  const paddedLen = (((data.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = [h0, h1, h2, h3, h4, h5, h6, h7];
  let hex = "";
  for (let i = 0; i < out.length; i++) {
    hex += out[i]!.toString(16).padStart(8, "0");
  }
  return hex;
}

// ── Placeholder & Out-of-Order Chunk Formatting ──────────────────────────────

/** Neutralize closing `</template>` and `<script>`/`</script>` tags so untrusted
 *  or edge-case hole HTML cannot prematurely close `<template data-suspense-real>`
 *  or inject executable scripts when streamed into a PPR page. */
export function escapePprHoleHtml(resolvedHtml: string): string {
  return resolvedHtml
    .replace(/<\/template/gi, "&lt;/template")
    .replace(/<\/script/gi, "&lt;/script")
    .replace(/<script/gi, "&lt;script");
}

/** Build the deterministic placeholder markup placed inside a static PPR shell. */
export function formatPprPlaceholder(holeId: string, fallbackHtml: string): string {
  const id = assertValidPprHoleId(holeId);
  return (
    `<bext-suspense id="bext-s-${id}" data-id="${id}" data-bext-ppr-hole="${id}">` +
    fallbackHtml +
    `</bext-suspense>`
  );
}

/** Format a single streamed dynamic hole reveal chunk compatible with
 *  `window.__bextSuspense.swap(id)` from `runtime-assets/suspense.client.ts`. */
export function formatPprHoleChunk(holeId: string, resolvedHtml: string): string {
  const id = assertValidPprHoleId(holeId);
  const safeHtml = escapePprHoleHtml(resolvedHtml);
  const jsId = JSON.stringify(id).replace(/</g, "\\u003c");
  return (
    `<template id="bext-t-${id}" data-suspense-real="${id}">${safeHtml}</template>` +
    `<script>window.__bextSuspense.swap(${jsId})</script>`
  );
}

// ── Components ───────────────────────────────────────────────────────────────

export interface PprHoleProps {
  readonly id: string;
  readonly fallback?: Renderable;
  readonly children?: Renderable;
}

/** Declarative dynamic hole inside a PPR static shell.
 *
 *  - During `renderPprStaticShell(...)`: records `id` in the static shell
 *    manifest, skips evaluating `children` completely, and emits the
 *    deterministic `<bext-suspense>` placeholder containing `fallback`.
 *  - During normal runtime SSR (non-PPR): falls back to standard `<Suspense>`
 *    streaming so the same component tree renders cleanly in dev mode. */
export function PprHole(props: PprHoleProps): Renderable {
  const id = assertValidPprHoleId(props.id);
  const capture = currentCapture();
  if (capture) {
    if (capture.seen.has(id)) {
      throw new Error(`Duplicate PPR hole id "${id}" in the same static shell`);
    }
    capture.seen.add(id);
    capture.holeIds.push(id);

    const fallback = props.fallback ?? "";
    if (typeof fallback === "string") {
      return safe(formatPprPlaceholder(id, escapeHtml(fallback)));
    }
    if (fallback instanceof SafeHtml) {
      return safe(formatPprPlaceholder(id, fallback.s));
    }
    return (async function* () {
      yield `<bext-suspense id="bext-s-${id}" data-id="${id}" data-bext-ppr-hole="${id}">`;
      for await (const chunk of asAsyncIterable(fallback)) yield chunk;
      yield `</bext-suspense>`;
    })();
  }

  return Suspense({ fallback: props.fallback, children: props.children });
}

export interface PprSuspenseProps {
  readonly id?: string;
  readonly fallback?: Renderable;
  readonly children?: Renderable;
}

/** `<Suspense>` wrapper aware of build-time PPR capture. If `id` is omitted,
 *  assigns a deterministic sequential hole id (`hole-1`, `hole-2`, …) during
 *  static shell rendering. */
export function PprSuspense(props: PprSuspenseProps): Renderable {
  const capture = currentCapture();
  if (capture) {
    const id = props.id ?? `hole-${++capture.autoCounter}`;
    return PprHole({ id, fallback: props.fallback, children: props.children });
  }
  return Suspense({ fallback: props.fallback, children: props.children });
}

// ── Route Definition & Static Shell Manifest ─────────────────────────────────

export type PprHoleResolver<TContext = unknown> = (
  ctx: TContext,
) => Renderable | Promise<Renderable>;

export interface PprRouteDefinition<TContext = unknown> {
  readonly route: string;
  readonly staticShell: () => Renderable;
  readonly holes: Readonly<Record<string, PprHoleResolver<TContext>>>;
  readonly holeTimeoutMs?: number;
}

export interface PprShellManifest {
  readonly schemaVersion: typeof PPR_SCHEMA_VERSION;
  readonly route: string;
  readonly releaseId: string;
  readonly shellHtml: string;
  readonly shellPrefix: string;
  readonly shellSuffix: string;
  readonly holeIds: readonly string[];
  readonly shellSha256: string;
  readonly shellPrefixSha256: string;
  readonly shellBytes: number;
}

export interface RenderPprStaticShellOptions {
  readonly route: string;
  readonly releaseId: string;
  readonly includeSuspenseRuntime?: boolean;
}

/** Declare a Partial Prerendering route separating its build-time static shell
 *  from its per-request dynamic hole resolvers. */
export function definePprRoute<TContext = unknown>(
  spec: PprRouteDefinition<TContext>,
): PprRouteDefinition<TContext> {
  assertValidPprRoute(spec.route);
  for (const holeId of Object.keys(spec.holes)) {
    assertValidPprHoleId(holeId);
  }
  if (
    spec.holeTimeoutMs !== undefined &&
    (!Number.isFinite(spec.holeTimeoutMs) || spec.holeTimeoutMs <= 0)
  ) {
    throw new Error(`Invalid holeTimeoutMs: ${spec.holeTimeoutMs}`);
  }
  return spec;
}

/** Split a rendered static shell document at its closing `</body>` tag so the
 *  server can flush `shellPrefix` immediately (TTFB < 20ms), stream dynamic
 *  `<template>` + `__bextSuspense.swap` chunks in-flight, and close with
 *  `shellSuffix`. Ensures `SUSPENSE_CLIENT_RUNTIME` is embedded in `shellPrefix`
 *  when `includeSuspenseRuntime` is true (default). */
export function splitShellDocument(
  rawHtml: string,
  includeSuspenseRuntime = true,
): { shellHtml: string; shellPrefix: string; shellSuffix: string } {
  // ASCII case-insensitive search for the last `</body>` (avoids UTF-16 index
  // shift from locale/Unicode `.toLowerCase()` expansions like U+0130 `İ`).
  let bodyCloseIdx = -1;
  const bodyCloseRe = /<\/body>/gi;
  let m: RegExpExecArray | null;
  while ((m = bodyCloseRe.exec(rawHtml)) !== null) {
    bodyCloseIdx = m.index;
  }
  const hasRuntime = rawHtml.includes("__bextSuspense");
  const runtimeSnippet = includeSuspenseRuntime && !hasRuntime ? SUSPENSE_CLIENT_RUNTIME : "";

  if (bodyCloseIdx >= 0) {
    const shellPrefix = rawHtml.slice(0, bodyCloseIdx) + runtimeSnippet;
    const shellSuffix = rawHtml.slice(bodyCloseIdx);
    return {
      shellHtml: shellPrefix + shellSuffix,
      shellPrefix,
      shellSuffix,
    };
  }

  const shellPrefix = rawHtml + runtimeSnippet;
  return {
    shellHtml: shellPrefix,
    shellPrefix,
    shellSuffix: "",
  };
}

/** Render a route's static shell at build time, replacing every `<PprHole>` /
 *  `<PprSuspense>` boundary with its deterministic placeholder + fallback and
 *  emitting a content-hashed `PprShellManifest`. */
export async function renderPprStaticShell(
  treeOrFactory: Renderable | (() => Renderable),
  options: RenderPprStaticShellOptions,
): Promise<PprShellManifest> {
  const route = assertValidPprRoute(options.route);
  const releaseId = assertValidPprReleaseId(options.releaseId);
  const includeSuspenseRuntime = options.includeSuspenseRuntime ?? true;

  const ctx: PprCaptureContext = {
    holeIds: [],
    seen: new Set<string>(),
    autoCounter: 0,
  };
  const renderCaptured = async (): Promise<string> => {
    const tree = typeof treeOrFactory === "function" ? treeOrFactory() : treeOrFactory;
    if (typeof tree === "string") return tree;
    if (tree instanceof SafeHtml) return tree.s;
    return collect(asAsyncIterable(tree));
  };
  let rawHtml: string;
  const als = getPprCaptureAls();
  if (als) {
    rawHtml = await als.run(ctx, renderCaptured);
  } else {
    captureStack.push(ctx);
    try {
      rawHtml = await renderCaptured();
    } finally {
      captureStack.pop();
    }
  }

  const { shellHtml, shellPrefix, shellSuffix } = splitShellDocument(
    rawHtml,
    includeSuspenseRuntime,
  );
  const shellBytes = encodeUtf8(shellHtml).length;

  return {
    schemaVersion: PPR_SCHEMA_VERSION,
    route,
    releaseId,
    shellHtml,
    shellPrefix,
    shellSuffix,
    holeIds: [...ctx.holeIds],
    shellSha256: sha256Hex(shellHtml),
    shellPrefixSha256: sha256Hex(shellPrefix),
    shellBytes,
  };
}

/** Build a `PprShellManifest` from a `definePprRoute` definition and verify
 *  every static-shell hole has a registered dynamic resolver. */
export async function buildPprRouteShell<TContext>(
  def: PprRouteDefinition<TContext>,
  releaseId: string,
  includeSuspenseRuntime = true,
): Promise<PprShellManifest> {
  const manifest = await renderPprStaticShell(def.staticShell, {
    route: def.route,
    releaseId,
    includeSuspenseRuntime,
  });
  for (const id of manifest.holeIds) {
    if (!(id in def.holes)) {
      throw new Error(
        `PPR route "${def.route}" shell declares hole "${id}" with no resolver in holes`,
      );
    }
  }
  return manifest;
}

// ── Request-Time Out-of-Order Streaming Helper ───────────────────────────────

export interface StreamPprOptions {
  readonly holeTimeoutMs?: number;
  readonly onHoleError?: (holeId: string, error: unknown) => string | undefined;
}

/** Stream a pre-built PPR static shell followed immediately by out-of-order
 *  dynamic hole chunks as each hole resolver settles. */
export async function* streamPprRoute<TContext>(
  manifest: PprShellManifest,
  holes: Readonly<Record<string, PprHoleResolver<TContext>>>,
  ctx: TContext,
  options?: StreamPprOptions,
): AsyncIterable<string> {
  // 1. Flush the pre-built static shell immediately (zero dynamic wait).
  if (manifest.shellPrefix) {
    yield manifest.shellPrefix;
  }

  if (manifest.holeIds.length > 0) {
    type HoleSettled =
      | { readonly ok: true; readonly id: string; readonly html: string }
      | { readonly ok: false; readonly id: string; readonly error: unknown };

    const ready: HoleSettled[] = [];
    let pending = 0;
    let wake: (() => void) | undefined;
    let closed = false;
    const timeoutMs = options?.holeTimeoutMs;

    const push = (item: HoleSettled): void => {
      if (closed) return;
      ready.push(item);
      const notify = wake;
      wake = undefined;
      notify?.();
    };

    const resolveOne = async (id: string, resolver: PprHoleResolver<TContext>): Promise<string> => {
      const rendered = await resolver(ctx);
      if (typeof rendered === "string") return rendered;
      if (rendered instanceof SafeHtml) return rendered.s;
      return collect(asAsyncIterable(rendered));
    };

    const activeTimers = new Set<ReturnType<typeof setTimeout>>();

    for (const id of manifest.holeIds) {
      const resolver = holes[id];
      if (!resolver) {
        push({ ok: false, id, error: new Error(`Missing resolver for PPR hole "${id}"`) });
        pending++;
        continue;
      }
      pending++;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const work = resolveOne(id, resolver);
      const guarded =
        timeoutMs !== undefined && timeoutMs > 0
          ? Promise.race([
              work,
              new Promise<never>((_, reject) => {
                timer = setTimeout(
                  () => reject(new Error(`PPR hole "${id}" timed out after ${timeoutMs}ms`)),
                  timeoutMs,
                );
                activeTimers.add(timer);
              }),
            ])
          : work;
      guarded.then(
        (html) => {
          if (timer !== undefined) {
            clearTimeout(timer);
            activeTimers.delete(timer);
          }
          push({ ok: true, id, html });
        },
        (error) => {
          if (timer !== undefined) {
            clearTimeout(timer);
            activeTimers.delete(timer);
          }
          push({ ok: false, id, error });
        },
      );
    }

    try {
      while (pending > 0) {
        if (ready.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
        const item = ready.shift()!;
        pending--;
        if (item.ok) {
          yield formatPprHoleChunk(item.id, item.html);
        } else {
          const fallbackHtml = options?.onHoleError?.(item.id, item.error);
          if (typeof fallbackHtml === "string") {
            yield formatPprHoleChunk(item.id, fallbackHtml);
          }
        }
      }
    } finally {
      closed = true;
      for (const t of activeTimers) clearTimeout(t);
      activeTimers.clear();
    }
  }

  // 3. Close the document after all dynamic holes settle.
  if (manifest.shellSuffix) {
    yield manifest.shellSuffix;
  }
}
