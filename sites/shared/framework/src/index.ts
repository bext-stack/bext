// @bext-stack/framework — the bext template framework runtime.

// Types
export type {
  AuthUser,
  Page,
  PageMap,
  PagesModule,
  RenderContext,
  TemplateModule,
  BextRequest,
  BextResponse,
  CacheHint,
  RouteContext,
  RouteHandler,
  SeoConfig,
  SiteConfig,
} from "./types";

// Response helpers
export { json, html, text, xml, redirect, notFound, cached } from "./response";

// Loader read-through cache — wrap a page `loader` so its return value is
// cached process-wide (shared across workers, tag-invalidatable) keyed by
// route + params + query. Opt-in; for loaders whose output is not per-user.
export { cachedLoader } from "./cached-loader";
export type { LoaderCacheConfig } from "./cached-loader";

// Typed loaders, pages, Standard Schema v1 validation, and typed actions
export {
  defineLoader,
  defineAction,
  actionOk,
  actionErr,
  isActionOk,
  isActionErr,
  LoaderValidationError,
  isStandardSchema,
  validateStandardSchema,
  formatStandardIssues,
  extractSearchParams,
  s,
} from "./loader";
export type {
  StandardSchemaV1,
  StandardSchemaV1Props,
  StandardSchemaV1Result,
  StandardSchemaV1SuccessResult,
  StandardSchemaV1FailureResult,
  StandardSchemaV1Issue,
  StandardSchemaV1PathSegment,
  StandardSchemaV1Types,
  StandardSchemaInput,
  StandardSchemaOutput,
  StandardSchemaIssue,
  FormattedValidationIssue,
  BextSchema,
  StringSchemaOptions,
  NumberSchemaOptions,
  BooleanSchemaOptions,
  ArraySchemaOptions,
  InferObjectInput,
  InferObjectOutput,
  ValidationTarget,
  RawSearchParams,
  RawLoaderArgs,
  LoaderContext,
  DefinedLoaderMeta,
  DefinedLoader,
  LoaderValidationErrorHandler,
  DefineLoaderSpec,
  LoaderData,
  LoaderParams,
  LoaderSearchParams,
  ActionOk,
  ActionErr,
  ActionResult,
  RawActionArgs,
  ActionContext,
  DefinedActionMeta,
  DefinedAction,
  ActionValidationErrorHandler,
  DefineActionSpec,
  ActionData,
  PageProps,
} from "./loader";

// SEO
export { robotsTxt, sitemapXml } from "./seo";

// JSX
export { h, Fragment, Raw, escapeHtml, renderChild } from "./jsx";
export type { Renderable } from "./jsx";
// Out-of-band safe-HTML brand (replaces the in-band \x01 sentinel for the
// sync path — zerostrip). `safe()` marks vetted HTML; `isSafe()` narrows.
export { SafeHtml, safe, isSafe } from "./jsx";

// Auto-escaping tagged template + passthrough (T1.2 — additive; `htmlTpl`
// NOT `html`, which is the BextResponse helper above; `rawHtml` lowercase,
// distinct from the `Raw` JSX component).
export { htmlTpl, safeHtml, rawHtml } from "./html-tpl";

// Component-to-string test/preview helper (awaits async + streaming output).
export { renderToString } from "./render-component";

// Component-authoring type aliases (reuse the `Renderable` re-exported above).
export type {
  PropsWithChildren,
  Component,
  JSX,
  HTMLAttributes,
  SVGAttributes,
} from "./jsx-types";

// Streaming + Suspense
export {
  Suspense,
  renderToStream,
  SUSPENSE_CLIENT_RUNTIME,
} from "./streaming";

// Server-action forms
export { Form, FORM_CLIENT_RUNTIME } from "./form";
export type { FormProps } from "./form";

// Islands
import { island as legacyIsland } from "./island";
import {
  island as renderTypedIsland,
  isTypedIslandDefinition,
  type RenderTypedIslandOptions,
  type TypedIslandDefinition,
  type TypedIslandInput,
} from "./typed-island";
import type { SafeHtml } from "./jsx";

export { islandScript } from "./island";
export function island<TDef extends TypedIslandDefinition<any, any>>(
  def: TDef,
  props: TypedIslandInput<TDef>,
  options?: RenderTypedIslandOptions,
): SafeHtml;
export function island(
  name: string,
  props: Record<string, any>,
  fallback?: string,
): SafeHtml;
export function island(
  defOrName: TypedIslandDefinition<any, any> | string,
  props: any,
  optionsOrFallback?: RenderTypedIslandOptions | string,
): SafeHtml {
  if (isTypedIslandDefinition(defOrName)) {
    return renderTypedIsland(
      defOrName,
      props,
      typeof optionsOrFallback === "object" ? optionsOrFallback : undefined,
    );
  }
  return legacyIsland(
    defOrName,
    props,
    typeof optionsOrFallback === "string" ? optionsOrFallback : "",
  );
}

export {
  defineTypedIsland,
  typedIsland,
  hydrateTypedIsland,
  isTypedIslandHydrated,
  unmountTypedIsland,
  bootstrapTypedIslands,
  readTypedIslandProps,
  serializeIslandProps,
  resolveTypedIslandEntry,
  registerTypedIslandManifest,
  clearTypedIslandManifest,
  createIslandPageContext,
  withIslandPageContext,
  resetTypedIslandPageScripts,
  isTypedIslandDefinition,
  getTypedIsland,
  listTypedIslands,
  clearTypedIslandRegistry,
  IslandPropsValidationError,
} from "./typed-island";
export type {
  IslandHydrateStrategy,
  IslandValidationBoundary,
  TypedIslandManifestEntry,
  TypedIslandManifestFile,
  TypedIslandManifest,
  TypedIslandSpec,
  TypedIslandDefinition,
  TypedIslandInput,
  TypedIslandOutput,
  IslandPageContext,
  RenderTypedIslandOptions,
  TypedIslandHandle,
  HydrateTypedIslandOptions,
  BootstrapTypedIslandsOptions,
  TypedIslandBootstrapController,
} from "./typed-island";
export {
  defineIsland,
  readIslandProps,
  mountIslands,
  getIsland,
  listIslands,
  clearIslandRegistry,
} from "./define-island";
export type {
  IslandCleanup,
  IslandSetup,
  IslandPropsReader,
  IslandValidator,
  DefineIslandSpec,
  ReadIslandPropsOptions,
  IslandHandle,
  BootOptions,
  DefinedIsland,
} from "./define-island";

// Server Islands (steal from Astro) — keep the page shell ISR-cached while a
// personalized/dynamic fragment loads separately. See plan/bun-steals/.
export { ServerIsland, serverIslandScript, readServerIslandProps, encodeServerIslandProps, isServerIslandRequest } from "./server-island";
export type { ServerIslandProps } from "./server-island";

// Partytown — run third-party scripts in a web worker, off the main thread
// (steal from Builder.io Partytown). See plan/bun-steals/.
export { Partytown, partytownScript, partytownSrc } from "./partytown";
export type { PartytownConfig } from "./partytown";

// PRISM helpers (re-exported for convenience). `redirect` and
// `notFound` are already exported from `./response` above. These come from
// ./helpers, not ./serve: bext's compiler does not tree-shake, and importing
// ./serve put the whole Bun dev server (120 KB, plus Tailwind, route CSS and
// the client runtime) in every bundle that touched the barrel.
export { Redirect, NotFound, revalidatePath, revalidateTag } from "./helpers";

// Assets
export { stylesheet, script, preload, preconnect, loadManifest, asset } from "./assets";

// Router
export { createRouter, defineRoutes, Router } from "./router";
export type { PageComponent, LayoutComponent, ApiHandler, RouteTree, RouteNode } from "./router";

// Object storage (S3 / R2 / MinIO via [storage] in bext.config.toml).
export {
  presign,
  presignGet,
  presignPut,
  presignDelete,
  presignHead,
  publicUrl,
  deleteObject,
  head,
  uploadDirect,
} from "./storage";
export type { PresignMethod, PresignOptions, HeadResult } from "./storage";

// Injection-safe tagged-template SQL over the SDK's SQLite bridge (steal #3
// from Bun.SQL — see plan/bun-steals/). `sql\`...\`` → { text, params }.
export { sql, database, SQLITE_DIALECT, POSTGRES_DIALECT, SqlQuery } from "./sql";
export type { SqlDialect, SqlTag, BextDb } from "./sql";

// Declarative streaming HTML rewrite (lol-html via `__htmlRewrite`) — CSP
// nonces, CDN URL rewrites, fragment injection (steal from Bun's HTMLRewriter).
export { htmlRewrite } from "./bridge";
export type { HtmlRule } from "./bridge";

// Password hashing + PBKDF2 on bext's native pool, off the isolate thread
// (steal from Bun.password). See plan/bun-steals/.
export { password, pbkdf2 } from "./password";
export type { PasswordAlgorithm, PasswordHashOptions, Pbkdf2Options } from "./password";

// Partial Prerendering (RUN-03): static shell + out-of-order Suspense holes.
export {
  PprHole,
  PprSuspense,
  definePprRoute,
  renderPprStaticShell,
  buildPprRouteShell,
  streamPprRoute,
} from "./ppr";
export type {
  PprHoleProps,
  PprSuspenseProps,
  PprHoleResolver,
  PprRouteDefinition,
  PprShellManifest,
  RenderPprStaticShellOptions,
  StreamPprOptions,
} from "./ppr";

// Resilience & soft-navigation island lifecycle primitives.
export {
  singleFlight,
  createSingleFlightGroup,
  fetchWithTimeout,
  createL1Cache,
  getIslandAbortSignal,
  onIslandCleanup,
  teardownIsland,
  sweepDisconnectedIslands,
  installIslandTeardownListener,
} from "./resilience";
export type {
  SingleFlightGroup,
  FetchWithTimeoutInit,
  L1CacheOptions,
  L1CacheEntry,
  L1Cache,
} from "./resilience";

// Client runtime externalization helpers (additive alongside inline clientRuntime).
export { clientRuntimeExternal, clientRuntimeConfigJson } from "./client";
