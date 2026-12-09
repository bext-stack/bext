/**
 * Typed Islands API (`defineTypedIsland`, `island`, `hydrateTypedIsland`, `bootstrapTypedIslands`)
 * for PRISM (`@bext-stack/framework`).
 *
 * Replaces raw `<script type="module" src="/islands/...">` tags + ad-hoc `data-*`
 * string attributes with:
 *  - Compile-time typed props inferred from any Standard Schema v1 (`~standard`)
 *    validator (`s.*`, Zod, Valibot, ArkType).
 *  - Runtime prop validation at BOTH the SSR emission boundary (`island()`) and
 *    the client hydration boundary (`hydrateTypedIsland()`), failing closed if
 *    props are invalid or tampered with in the DOM.
 *  - XSS-safe `<script type="application/json" data-bext-island-props>` payload
 *    encoding (`<`, `>`, `&`, `\u2028`, `\u2029` escaped).
 *  - Compiler-emitted, content-hashed client bundle entries resolved from
 *    `island-manifest.generated.json` with per-page `<script type="module">`
 *    deduplication.
 *  - Lazy hydration strategies (`load`, `visible`, `idle`, `interaction`),
 *    WeakMap-guarded idempotency, cleanup handles, and soft-navigation pruning.
 *
 * 100% V8-isolate safe: zero `node:*` imports and zero external dependencies.
 */

import {
  formatStandardIssues,
  isStandardSchema,
  type FormattedValidationIssue,
  type StandardSchemaInput,
  type StandardSchemaOutput,
  type StandardSchemaV1,
  type StandardSchemaV1Result,
} from "./loader";
import { escapeHtml, safe, SafeHtml } from "./jsx";

// ─── Types ──────────────────────────────────────────────────────────────────

export type IslandCleanup = () => void;

export type IslandHydrateStrategy = "load" | "visible" | "idle" | "interaction";

export type IslandValidationBoundary = "ssr" | "client";

export interface TypedIslandManifestEntry {
  readonly id: string;
  readonly entry: string;
  readonly source?: string;
  readonly hash?: string;
  readonly bytes?: number;
}

export interface TypedIslandManifestFile {
  readonly version: 1;
  readonly publicPrefix?: string;
  readonly islands: Readonly<Record<string, TypedIslandManifestEntry>>;
}

export type TypedIslandManifest =
  | Readonly<Record<string, string | TypedIslandManifestEntry>>
  | TypedIslandManifestFile;

export interface TypedIslandSpec<
  TSchema extends StandardSchemaV1<any, any> = StandardSchemaV1<Record<string, unknown>, Record<string, unknown>>,
  E extends Element = HTMLElement,
> {
  /** Stable unique island identifier (e.g. `"cloud-next-deploy"`). */
  readonly id: string;
  /**
   * Optional explicit client entry URL (e.g. `"/_bext/islands/foo.<hash>.js"`).
   * When omitted, resolved from the registered compiler-emitted island manifest
   * (`island-manifest.generated.json`), falling back to `"/_bext/islands/<id>.js"`.
   */
  readonly entry?: string;
  /** Standard Schema v1 validator (`s.*`, Zod, Valibot, ArkType) for island props. */
  readonly props: TSchema;
  /** Client mount function receiving the resolved root element and validated props. */
  readonly mount: (root: E, props: StandardSchemaOutput<TSchema>) => IslandCleanup | void;
  /** Default hydration strategy (default `"load"`). */
  readonly hydrate?: IslandHydrateStrategy;
  /**
   * Optional CSS selector within `<bext-island>` to resolve the element passed
   * as `root` to `mount(root, props)`. Defaults to the `<bext-island>` element itself.
   */
  readonly targetSelector?: string;
}

export interface TypedIslandDefinition<
  TSchema extends StandardSchemaV1<any, any> = StandardSchemaV1<any, any>,
  E extends Element = HTMLElement,
> {
  readonly __bextTypedIsland: true;
  readonly id: string;
  readonly entry?: string;
  readonly props: TSchema;
  readonly mount: (root: E, props: StandardSchemaOutput<TSchema>) => IslandCleanup | void;
  readonly hydrate: IslandHydrateStrategy;
  readonly targetSelector?: string;
}

/** Extract the SSR input props type accepted by `island(def, props)`. */
export type TypedIslandInput<TDef extends TypedIslandDefinition<any, any>> =
  StandardSchemaInput<TDef["props"]>;

/** Extract the validated client props type received by `def.mount(root, props)`. */
export type TypedIslandOutput<TDef extends TypedIslandDefinition<any, any>> =
  StandardSchemaOutput<TDef["props"]>;

export interface IslandPageContext {
  readonly emittedEntries: Set<string>;
}

export interface RenderTypedIslandOptions {
  /** SSR children rendered inside `<bext-island>` (`SafeHtml` passthrough, plain string escaped). */
  readonly children?: SafeHtml | string | number | null | undefined;
  /** Pre-rendered trusted HTML string placed inside `<bext-island>`. */
  readonly html?: string | SafeHtml;
  /** Override the default hydration strategy for this island instance. */
  readonly hydrate?: IslandHydrateStrategy;
  /** Override the resolved compiler-emitted client entry URL for this instance. */
  readonly entry?: string;
  /** Explicit manifest map or manifest file used to resolve `entry` by `def.id`. */
  readonly manifest?: TypedIslandManifest;
  /** Per-page script deduplication context (prevents duplicate `<script type="module">` tags). */
  readonly page?: IslandPageContext;
  /** Whether to emit the `<script type="module" src="...">` tag (default `true`, deduplicated per page). */
  readonly emitScript?: boolean;
  /** Optional HTML `id` attribute on the `<bext-island>` host element. */
  readonly id?: string;
  /** Optional CSS `class` attribute on the `<bext-island>` host element. */
  readonly className?: string;
  /** Optional HTML `id` attribute on the `<script type="application/json">` payload element. */
  readonly propsScriptId?: string;
}

export interface TypedIslandHandle<
  E extends Element = HTMLElement,
  TProps = unknown,
> {
  readonly id: string;
  readonly root: Element;
  readonly target: E;
  readonly props: TProps;
  unmount(): boolean;
}

export interface HydrateTypedIslandOptions<TProps = unknown> {
  /** Override props (still validated against `def.props` at the client boundary). */
  readonly props?: TProps;
}

export interface BootstrapTypedIslandsOptions {
  /** Root container to scan (default `document`). */
  readonly container?: ParentNode;
  /** Soft-navigation event name to re-scan on (default `"bext:navigated"`). Pass `false` to disable. */
  readonly navEvent?: string | false;
  /** Automatically unmount tracked elements removed from the DOM on rescan (default `true`). */
  readonly pruneDisconnected?: boolean;
  /** Error callback when an island fails client validation or mount. Failing islands stay unmounted. */
  readonly onError?: (error: unknown, root: Element, islandId: string) => void;
}

export interface TypedIslandBootstrapController {
  readonly handles: ReadonlyArray<TypedIslandHandle<any, any>>;
  rescan(): void;
  prune(): number;
  dispose(): void;
}

// ─── Validation Error ───────────────────────────────────────────────────────

/**
 * Thrown when typed island props fail Standard Schema validation at either
 * the SSR boundary (`island()`) or the client hydration boundary
 * (`readTypedIslandProps()` / `hydrateTypedIsland()`).
 */
export class IslandPropsValidationError extends Error {
  readonly islandId: string;
  readonly boundary: IslandValidationBoundary;
  readonly issues: ReadonlyArray<FormattedValidationIssue>;

  constructor(
    islandId: string,
    boundary: IslandValidationBoundary,
    issues: ReadonlyArray<FormattedValidationIssue>,
  ) {
    const detail =
      issues.length > 0
        ? issues
            .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
            .join("; ")
        : "Invalid props";
    super(`Invalid props for island "${islandId}" at ${boundary} boundary: ${detail}`);
    this.name = "IslandPropsValidationError";
    this.islandId = islandId;
    this.boundary = boundary;
    this.issues = issues;
  }
}

// ─── Constants & Internal Registries ────────────────────────────────────────

const ISLAND_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const SAFE_ENTRY_RE = /^(?:\/(?!\/)|\.\/|\.\.\/|https?:\/\/)/;
const VALID_HYDRATE_STRATEGIES = new Set<IslandHydrateStrategy>([
  "load",
  "visible",
  "idle",
  "interaction",
]);
const INTERACTION_EVENTS = ["pointerdown", "keydown", "focusin", "touchstart", "click"] as const;
const HYDRATED_ATTR = "data-bext-hydrated";
const PROPS_SCRIPT_ATTR = "data-bext-island-props";

interface MountedTypedRecord {
  handle: TypedIslandHandle<any, any>;
  cleanup?: IslandCleanup;
}

interface BextTypedIslandGlobal {
  __bextTypedIslands?: Map<string, TypedIslandDefinition<any, any>>;
  __bextTypedIslandManifest?: Map<string, string>;
}

const mountedByDef = new WeakMap<
  TypedIslandDefinition<any, any>,
  WeakMap<Element, MountedTypedRecord>
>();

let activePageContext: IslandPageContext | null = null;

function getTypedRegistry(): Map<string, TypedIslandDefinition<any, any>> {
  const g = globalThis as unknown as BextTypedIslandGlobal;
  if (!g.__bextTypedIslands) {
    g.__bextTypedIslands = new Map<string, TypedIslandDefinition<any, any>>();
  }
  return g.__bextTypedIslands;
}

function getManifestRegistry(): Map<string, string> {
  const g = globalThis as unknown as BextTypedIslandGlobal;
  if (!g.__bextTypedIslandManifest) {
    g.__bextTypedIslandManifest = new Map<string, string>();
  }
  return g.__bextTypedIslandManifest;
}

function getMountedMap(
  def: TypedIslandDefinition<any, any>,
): WeakMap<Element, MountedTypedRecord> {
  let map = mountedByDef.get(def);
  if (!map) {
    map = new WeakMap<Element, MountedTypedRecord>();
    mountedByDef.set(def, map);
  }
  return map;
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function addAttrToken(el: Element, attr: string, token: string): void {
  const current = el.getAttribute(attr);
  if (!current) {
    el.setAttribute(attr, token);
    return;
  }
  const parts = current.split(/\s+/).filter(Boolean);
  if (!parts.includes(token)) {
    parts.push(token);
    el.setAttribute(attr, parts.join(" "));
  }
}

function removeAttrToken(el: Element, attr: string, token: string): void {
  const current = el.getAttribute(attr);
  if (!current) return;
  const next = current.split(/\s+/).filter((p) => p && p !== token);
  if (next.length === 0) {
    el.removeAttribute(attr);
  } else {
    el.setAttribute(attr, next.join(" "));
  }
}

function normalizeStrategy(value: string | null | undefined, fallback: IslandHydrateStrategy): IslandHydrateStrategy {
  if (value && VALID_HYDRATE_STRATEGIES.has(value as IslandHydrateStrategy)) {
    return value as IslandHydrateStrategy;
  }
  return fallback;
}

function extractManifestEntries(manifest: TypedIslandManifest): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (
    "version" in manifest &&
    manifest.version === 1 &&
    "islands" in manifest &&
    typeof manifest.islands === "object" &&
    manifest.islands !== null
  ) {
    const islands = (manifest as TypedIslandManifestFile).islands;
    for (const [id, rec] of Object.entries(islands)) {
      if (rec && typeof rec.entry === "string") {
        out.push([id, rec.entry]);
      }
    }
    return out;
  }
  for (const [id, value] of Object.entries(manifest)) {
    if (typeof value === "string") {
      out.push([id, value]);
    } else if (value && typeof value === "object" && "entry" in value && typeof value.entry === "string") {
      out.push([id, value.entry]);
    }
  }
  return out;
}

function lookupManifestEntry(manifest: TypedIslandManifest, id: string): string | undefined {
  if (
    "version" in manifest &&
    manifest.version === 1 &&
    "islands" in manifest &&
    typeof manifest.islands === "object" &&
    manifest.islands !== null
  ) {
    const rec = (manifest as TypedIslandManifestFile).islands[id];
    return rec && typeof rec.entry === "string" ? rec.entry : undefined;
  }
  const value = (manifest as Readonly<Record<string, string | TypedIslandManifestEntry>>)[id];
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof value.entry === "string") return value.entry;
  return undefined;
}

function assertSafeEntryUrl(islandId: string, entry: string): string {
  const trimmed = entry.trim();
  if (!trimmed || !SAFE_ENTRY_RE.test(trimmed) || /[\x00-\x20"'<>]/.test(trimmed)) {
    throw new IslandPropsValidationError(islandId, "ssr", [
      { path: "entry", message: `Unsafe or invalid island entry URL: ${JSON.stringify(entry)}` },
    ]);
  }
  return trimmed;
}

function validatePropsSync<TSchema extends StandardSchemaV1<any, any>>(
  islandId: string,
  schema: TSchema,
  rawProps: unknown,
  boundary: IslandValidationBoundary,
): StandardSchemaOutput<TSchema> {
  let result: StandardSchemaV1Result<StandardSchemaOutput<TSchema>> | Promise<StandardSchemaV1Result<StandardSchemaOutput<TSchema>>>;
  try {
    result = schema["~standard"].validate(rawProps);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new IslandPropsValidationError(islandId, boundary, [{ path: "", message: msg }]);
  }
  if (isPromiseLike(result)) {
    throw new IslandPropsValidationError(islandId, boundary, [
      {
        path: "",
        message: "Async Standard Schema validators are not supported for synchronous island props",
      },
    ]);
  }
  if (result.issues) {
    throw new IslandPropsValidationError(
      islandId,
      boundary,
      formatStandardIssues(result.issues),
    );
  }
  return result.value;
}

// ─── Public Helpers: Manifest, Page Context, Registry, Serialization ────────

/**
 * Register a compiler-emitted island manifest (`island-manifest.generated.json`
 * or `{ [id]: "/_bext/islands/<id>.<hash>.js" }`) so `island(def, props)`
 * resolves hashed bundle URLs automatically.
 */
export function registerTypedIslandManifest(manifest: TypedIslandManifest): void {
  const reg = getManifestRegistry();
  for (const [id, entry] of extractManifestEntries(manifest)) {
    reg.set(id, entry);
  }
}

/** Clear all entries from the registered typed island manifest (primarily for tests). */
export function clearTypedIslandManifest(): void {
  getManifestRegistry().clear();
}

/** Resolve the client bundle entry URL for a typed island definition. */
export function resolveTypedIslandEntry(
  def: Pick<TypedIslandDefinition<any, any>, "id" | "entry">,
  options?: Pick<RenderTypedIslandOptions, "entry" | "manifest">,
): string {
  const candidate =
    options?.entry ??
    (options?.manifest ? lookupManifestEntry(options.manifest, def.id) : undefined) ??
    getManifestRegistry().get(def.id) ??
    def.entry ??
    `/_bext/islands/${def.id}.js`;
  return assertSafeEntryUrl(def.id, candidate);
}

/** Create a per-page script deduplication context for `island(def, props, { page })`. */
export function createIslandPageContext(): IslandPageContext {
  return { emittedEntries: new Set<string>() };
}

/**
 * Run a synchronous page render within an isolated per-page script deduplication
 * scope. Repeated `island(def, props)` calls targeting the same entry URL emit
 * `<script type="module" src="...">` only once within the scope.
 */
export function withIslandPageContext<T>(fn: (ctx: IslandPageContext) => T): T {
  const prev = activePageContext;
  const ctx = createIslandPageContext();
  activePageContext = ctx;
  try {
    return fn(ctx);
  } finally {
    activePageContext = prev;
  }
}

/** Reset the currently active page script deduplication set (if any). */
export function resetTypedIslandPageScripts(): void {
  if (activePageContext) {
    activePageContext.emittedEntries.clear();
  }
}

/**
 * Safely serialize JSON for embedding inside `<script type="application/json">`.
 * Escapes `<`, `>`, `&`, U+2028, and U+2029 so untrusted values can never break
 * out of the script element (`</script>`, `<!--`, etc.) while round-tripping
 * identically through `JSON.parse()`.
 */
export function serializeIslandProps(props: unknown, islandId = "island"): string {
  let json: string | undefined;
  try {
    json = JSON.stringify(props);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new IslandPropsValidationError(islandId, "ssr", [
      { path: "", message: `Props are not JSON-serializable: ${msg}` },
    ]);
  }
  if (json === undefined) {
    throw new IslandPropsValidationError(islandId, "ssr", [
      { path: "", message: "Props serialized to undefined" },
    ]);
  }
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Runtime type guard for a `TypedIslandDefinition` created by `defineTypedIsland()`. */
export function isTypedIslandDefinition(
  value: unknown,
): value is TypedIslandDefinition<any, any> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { __bextTypedIsland?: unknown }).__bextTypedIsland === true &&
    typeof (value as { id?: unknown }).id === "string" &&
    isStandardSchema((value as { props?: unknown }).props) &&
    typeof (value as { mount?: unknown }).mount === "function"
  );
}

/** Look up a registered typed island definition by `id`. */
export function getTypedIsland(id: string): TypedIslandDefinition<any, any> | undefined {
  return getTypedRegistry().get(id);
}

/** List all registered typed island IDs. */
export function listTypedIslands(): string[] {
  return Array.from(getTypedRegistry().keys());
}

/** Clear all registered typed island definitions (primarily for tests). */
export function clearTypedIslandRegistry(): void {
  getTypedRegistry().clear();
}

// ─── Core Definition API (`defineTypedIsland`) ──────────────────────────────

/**
 * Declare a typed island backed by a Standard Schema v1 props contract and a
 * compiler-emitted client entry.
 */
export function defineTypedIsland<
  TSchema extends StandardSchemaV1<any, any>,
  E extends Element = HTMLElement,
>(spec: TypedIslandSpec<TSchema, E>): TypedIslandDefinition<TSchema, E> {
  if (!spec || typeof spec !== "object") {
    throw new TypeError("defineTypedIsland requires a specification object");
  }
  if (typeof spec.id !== "string" || !ISLAND_ID_RE.test(spec.id)) {
    throw new TypeError(
      `defineTypedIsland requires a valid id matching ${ISLAND_ID_RE.source}, got ${JSON.stringify(spec.id)}`,
    );
  }
  if (!isStandardSchema(spec.props)) {
    throw new TypeError(
      `defineTypedIsland("${spec.id}") requires a Standard Schema v1 (~standard) props validator`,
    );
  }
  if (typeof spec.mount !== "function") {
    throw new TypeError(`defineTypedIsland("${spec.id}") requires a mount(root, props) function`);
  }
  if (spec.hydrate !== undefined && !VALID_HYDRATE_STRATEGIES.has(spec.hydrate)) {
    throw new TypeError(
      `defineTypedIsland("${spec.id}") received invalid hydrate strategy: ${JSON.stringify(spec.hydrate)}`,
    );
  }

  const def: TypedIslandDefinition<TSchema, E> = Object.freeze({
    __bextTypedIsland: true as const,
    id: spec.id,
    entry: spec.entry,
    props: spec.props,
    mount: spec.mount,
    hydrate: spec.hydrate ?? "load",
    targetSelector: spec.targetSelector,
  });

  getTypedRegistry().set(def.id, def);
  return def;
}

// ─── SSR Rendering API (`island`) ───────────────────────────────────────────

function renderInnerHtml(options?: RenderTypedIslandOptions): string {
  if (!options) return "";
  if (options.html !== undefined) {
    return options.html instanceof SafeHtml ? options.html.s : String(options.html);
  }
  const children = options.children;
  if (children == null) return "";
  if (children instanceof SafeHtml) return children.s;
  if (typeof children === "string") return escapeHtml(children);
  return String(children);
}

/**
 * Render a typed island at SSR time.
 *
 * 1. Validates `props` against `def.props` (Standard Schema v1) — throwing
 *    `IslandPropsValidationError` on invalid input.
 * 2. Emits `<bext-island data-island-id="..." data-island-entry="..." data-hydrate="...">`
 *    containing optional SSR fallback HTML and an XSS-escaped
 *    `<script type="application/json" data-bext-island-props>` payload.
 * 3. Emits a deduplicated `<script type="module" src="...">` tag pointing to
 *    the compiler-emitted client bundle entry.
 */
export function island<TDef extends TypedIslandDefinition<any, any>>(
  def: TDef,
  props: TypedIslandInput<TDef>,
  options?: RenderTypedIslandOptions,
): SafeHtml {
  if (!isTypedIslandDefinition(def)) {
    throw new TypeError("island(def, props) requires a definition created by defineTypedIsland()");
  }

  const validated = validatePropsSync(def.id, def.props, props, "ssr");
  const entry = resolveTypedIslandEntry(def, options);
  const hydrate = normalizeStrategy(options?.hydrate, def.hydrate);
  const payload = serializeIslandProps(validated, def.id);
  const innerHtml = renderInnerHtml(options);

  let hostAttrs =
    ` data-island-id="${escapeHtml(def.id)}"` +
    ` data-island-entry="${escapeHtml(entry)}"` +
    ` data-hydrate="${escapeHtml(hydrate)}"`;

  if (options?.id) {
    hostAttrs += ` id="${escapeHtml(options.id)}"`;
  }
  if (options?.className) {
    hostAttrs += ` class="${escapeHtml(options.className)}"`;
  }

  const scriptIdAttr = options?.propsScriptId
    ? ` id="${escapeHtml(options.propsScriptId)}"`
    : "";
  const propsTag = `<script type="application/json"${scriptIdAttr} ${PROPS_SCRIPT_ATTR}>${payload}</script>`;

  const shouldEmitScript = options?.emitScript !== false;
  let scriptTag = "";
  if (shouldEmitScript) {
    const pageCtx = options?.page ?? activePageContext;
    if (!pageCtx || !pageCtx.emittedEntries.has(entry)) {
      if (pageCtx) {
        pageCtx.emittedEntries.add(entry);
      }
      scriptTag = `<script type="module" src="${escapeHtml(entry)}"></script>`;
    }
  }

  return safe(`<bext-island${hostAttrs}>${innerHtml}${propsTag}</bext-island>${scriptTag}`);
}

/** Alias for `island` useful when importing alongside the legacy `island()` helper. */
export const typedIsland = island;

// ─── Client Hydration & Bootstrap API ───────────────────────────────────────

function findOwnedPropsScript(root: Element): HTMLScriptElement | null {
  const candidates = root.querySelectorAll<HTMLScriptElement>(
    `script[type="application/json"][${PROPS_SCRIPT_ATTR}]`,
  );
  for (let i = 0; i < candidates.length; i++) {
    const script = candidates[i];
    const owner = script.closest("bext-island");
    if (owner === root || owner === null) {
      return script;
    }
  }
  return null;
}

/**
 * Read and validate the `<script type="application/json" data-bext-island-props>`
 * payload for a typed island root at the client boundary.
 * Fails closed (`IslandPropsValidationError`) if missing, malformed, or schema-invalid.
 */
export function readTypedIslandProps<TDef extends TypedIslandDefinition<any, any>>(
  def: TDef,
  root: Element,
): TypedIslandOutput<TDef> {
  const script = findOwnedPropsScript(root);
  if (!script) {
    throw new IslandPropsValidationError(def.id, "client", [
      { path: "", message: "Missing island props payload script" },
    ]);
  }
  const rawText = script.textContent ?? "";
  if (rawText.trim() === "") {
    throw new IslandPropsValidationError(def.id, "client", [
      { path: "", message: "Empty island props payload" },
    ]);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch {
    throw new IslandPropsValidationError(def.id, "client", [
      { path: "", message: "Malformed JSON in island props payload" },
    ]);
  }
  return validatePropsSync(def.id, def.props, parsed, "client");
}

/**
 * Hydrate a single `<bext-island>` root element with a typed island definition.
 *
 * - Idempotent: calling twice on the same `(def, root)` returns the existing handle.
 * - Fail-closed: verifies `data-island-id` (if set) and re-validates props against
 *   `def.props` (Standard Schema v1) before invoking `def.mount(target, props)`.
 * - Cleanup-aware: `handle.unmount()` invokes the cleanup callback returned by
 *   `def.mount` and clears hydration markers so remounting works cleanly.
 */
export function hydrateTypedIsland<
  TSchema extends StandardSchemaV1<any, any>,
  E extends Element = HTMLElement,
>(
  def: TypedIslandDefinition<TSchema, E>,
  root: Element,
  options?: HydrateTypedIslandOptions<unknown>,
): TypedIslandHandle<E, StandardSchemaOutput<TSchema>> | null {
  if (!root) return null;

  const mountedMap = getMountedMap(def);
  const existing = mountedMap.get(root);
  if (existing) {
    return existing.handle as TypedIslandHandle<E, StandardSchemaOutput<TSchema>>;
  }

  const declaredId = root.getAttribute("data-island-id");
  if (declaredId !== null && declaredId !== def.id) {
    throw new IslandPropsValidationError(def.id, "client", [
      {
        path: "data-island-id",
        message: `Island id mismatch: expected "${def.id}", got "${declaredId}"`,
      },
    ]);
  }

  const validatedProps =
    options && "props" in options && options.props !== undefined
      ? validatePropsSync(def.id, def.props, options.props, "client")
      : readTypedIslandProps(def, root);

  const target: E =
    def.targetSelector
      ? ((root.querySelector(def.targetSelector) as E | null) ?? (root as unknown as E))
      : (root as unknown as E);

  const unmount = (): boolean => {
    const rec = mountedMap.get(root);
    if (!rec) return false;
    mountedMap.delete(root);
    removeAttrToken(root, HYDRATED_ATTR, def.id);
    if (typeof rec.cleanup === "function") {
      rec.cleanup();
    }
    return true;
  };

  const handle: TypedIslandHandle<E, StandardSchemaOutput<TSchema>> = {
    id: def.id,
    root,
    target,
    props: validatedProps,
    unmount,
  };

  const record: MountedTypedRecord = { handle };
  mountedMap.set(root, record);
  addAttrToken(root, HYDRATED_ATTR, def.id);

  try {
    const cleanup = def.mount(target, validatedProps);
    if (typeof cleanup === "function") {
      record.cleanup = cleanup;
    }
  } catch (err) {
    mountedMap.delete(root);
    removeAttrToken(root, HYDRATED_ATTR, def.id);
    throw err;
  }

  return handle;
}

/** Check whether a root element is currently hydrated for `def`. */
export function isTypedIslandHydrated(
  def: TypedIslandDefinition<any, any>,
  root: Element,
): boolean {
  return getMountedMap(def).has(root);
}

/** Unmount a hydrated typed island instance on `root` (running its cleanup if any). */
export function unmountTypedIsland(
  def: TypedIslandDefinition<any, any>,
  root: Element,
): boolean {
  const rec = getMountedMap(def).get(root);
  if (!rec) return false;
  return rec.handle.unmount();
}

function scheduleElementHydration(
  root: Element,
  strategy: IslandHydrateStrategy,
  trigger: () => void,
): () => void {
  let cancelled = false;
  const runOnce = () => {
    if (cancelled) return;
    cancelled = true;
    trigger();
  };

  if (strategy === "load") {
    runOnce();
    return () => {
      cancelled = true;
    };
  }

  if (strategy === "visible") {
    if (typeof IntersectionObserver === "undefined") {
      runOnce();
      return () => {
        cancelled = true;
      };
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (let i = 0; i < entries.length; i++) {
          if (entries[i].isIntersecting) {
            io.disconnect();
            runOnce();
            return;
          }
        }
      },
      { rootMargin: "200px" },
    );
    io.observe(root);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }

  if (strategy === "idle") {
    const g = globalThis as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof g.requestIdleCallback === "function") {
      const idleId = g.requestIdleCallback(() => runOnce(), { timeout: 2000 });
      return () => {
        cancelled = true;
        if (typeof g.cancelIdleCallback === "function") {
          g.cancelIdleCallback(idleId);
        }
      };
    }
    const timer = setTimeout(() => runOnce(), 1);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }

  // strategy === "interaction"
  const listenerOpts: AddEventListenerOptions = { once: true, capture: true, passive: true };
  const onInteract = () => {
    cleanupListeners();
    runOnce();
  };
  const cleanupListeners = () => {
    for (const ev of INTERACTION_EVENTS) {
      root.removeEventListener(ev, onInteract, listenerOpts);
    }
  };
  for (const ev of INTERACTION_EVENTS) {
    root.addEventListener(ev, onInteract, listenerOpts);
  }
  return () => {
    cancelled = true;
    cleanupListeners();
  };
}

function defaultBootstrapErrorHandler(error: unknown, _root: Element, islandId: string): void {
  if (typeof console !== "undefined" && typeof console.error === "function") {
    console.error(`[bext-island:${islandId}] hydration failed:`, error);
  }
}

const scheduledByDef = new WeakMap<TypedIslandDefinition<any, any>, WeakSet<Element>>();

function getScheduledSet(def: TypedIslandDefinition<any, any>): WeakSet<Element> {
  let set = scheduledByDef.get(def);
  if (!set) {
    set = new WeakSet<Element>();
    scheduledByDef.set(def, set);
  }
  return set;
}

/**
 * Discover and hydrate typed `<bext-island data-island-id="...">` elements in the DOM.
 *
 * Overloads:
 *  - `bootstrapTypedIslands(def, options?)` — hydrate instances of one typed island.
 *  - `bootstrapTypedIslands(defs, options?)` — hydrate instances of specific typed islands.
 *  - `bootstrapTypedIslands(options?)` — hydrate all registered typed islands.
 *
 * Idempotent across repeated calls, respects `data-hydrate` (`load`, `visible`,
 * `idle`, `interaction`), fails closed per-island on validation errors, and
 * re-scans / prunes disconnected roots on `bext:navigated`.
 */
export function bootstrapTypedIslands(
  def: TypedIslandDefinition<any, any>,
  options?: BootstrapTypedIslandsOptions,
): TypedIslandBootstrapController;
export function bootstrapTypedIslands(
  defs: ReadonlyArray<TypedIslandDefinition<any, any>>,
  options?: BootstrapTypedIslandsOptions,
): TypedIslandBootstrapController;
export function bootstrapTypedIslands(
  options?: BootstrapTypedIslandsOptions,
): TypedIslandBootstrapController;
export function bootstrapTypedIslands(
  first?:
    | TypedIslandDefinition<any, any>
    | ReadonlyArray<TypedIslandDefinition<any, any>>
    | BootstrapTypedIslandsOptions,
  second?: BootstrapTypedIslandsOptions,
): TypedIslandBootstrapController {
  let explicitDefs: Map<string, TypedIslandDefinition<any, any>> | null = null;
  let options: BootstrapTypedIslandsOptions = {};

  if (isTypedIslandDefinition(first)) {
    explicitDefs = new Map([[first.id, first]]);
    options = second ?? {};
  } else if (Array.isArray(first)) {
    explicitDefs = new Map(first.map((d) => [d.id, d]));
    options = second ?? {};
  } else if (first && typeof first === "object") {
    options = first as BootstrapTypedIslandsOptions;
  }

  const handles: TypedIslandHandle<any, any>[] = [];
  const liveHandles = new Set<TypedIslandHandle<any, any>>();
  const pendingCancels = new Map<Element, { def: TypedIslandDefinition<any, any>; cancel: () => void }>();

  const onError = options.onError ?? defaultBootstrapErrorHandler;
  const pruneDisconnected = options.pruneDisconnected !== false;
  const navEvent = options.navEvent !== undefined ? options.navEvent : "bext:navigated";

  const lookupDef = (id: string): TypedIslandDefinition<any, any> | undefined => {
    if (explicitDefs) return explicitDefs.get(id);
    return getTypedRegistry().get(id);
  };

  function prune(): number {
    let removed = 0;
    for (const handle of Array.from(liveHandles)) {
      if (!handle.root.isConnected) {
        if (handle.unmount()) {
          liveHandles.delete(handle);
          removed++;
        }
      }
    }
    for (const [el, entry] of Array.from(pendingCancels.entries())) {
      if (!el.isConnected) {
        entry.cancel();
        getScheduledSet(entry.def).delete(el);
        pendingCancels.delete(el);
      }
    }
    return removed;
  }

  function scan(): void {
    const container: ParentNode | null =
      options.container ?? (typeof document !== "undefined" ? document : null);
    if (!container) return;

    if (pruneDisconnected) prune();

    const roots: Element[] = [];
    if (
      "matches" in container &&
      typeof (container as unknown as Element).matches === "function" &&
      (container as unknown as Element).matches("bext-island[data-island-id]")
    ) {
      roots.push(container as unknown as Element);
    }
    const found = container.querySelectorAll("bext-island[data-island-id]");
    for (let i = 0; i < found.length; i++) {
      roots.push(found[i]);
    }

    for (const root of roots) {
      const id = root.getAttribute("data-island-id");
      if (!id) continue;
      const def = lookupDef(id);
      if (!def) continue;

      const mountedMap = getMountedMap(def);
      const scheduled = getScheduledSet(def);
      if (mountedMap.has(root) || scheduled.has(root)) continue;

      const strategy = normalizeStrategy(root.getAttribute("data-hydrate"), def.hydrate);
      scheduled.add(root);

      const cancel = scheduleElementHydration(root, strategy, () => {
        pendingCancels.delete(root);
        scheduled.delete(root);
        try {
          const handle = hydrateTypedIsland(def, root);
          if (handle) {
            handles.push(handle);
            liveHandles.add(handle);
          }
        } catch (err) {
          onError(err, root, def.id);
        }
      });

      if (scheduled.has(root)) {
        pendingCancels.set(root, { def, cancel });
      }
    }
  }

  let onDomReady: (() => void) | null = null;
  const doc = typeof document !== "undefined" ? document : null;

  if (doc) {
    if (!options.container && doc.readyState === "loading") {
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
  } else if (options.container) {
    scan();
  }

  function dispose(): void {
    if (doc && onDomReady) {
      doc.removeEventListener("DOMContentLoaded", onDomReady);
      onDomReady = null;
    }
    if (doc && navEvent) {
      doc.removeEventListener(navEvent, scan);
    }
    for (const [el, entry] of Array.from(pendingCancels.entries())) {
      entry.cancel();
      getScheduledSet(entry.def).delete(el);
      pendingCancels.delete(el);
    }
    for (const handle of Array.from(liveHandles)) {
      handle.unmount();
      liveHandles.delete(handle);
    }
  }

  return {
    handles,
    rescan: scan,
    prune,
    dispose,
  };
}
