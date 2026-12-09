/**
 * Typed route link helpers for PRISM file-based routes.
 *
 * V8-isolate safe (zero `node:*` imports, pure ES2022).
 *
 * Supports PRISM / Next.js App Router path patterns:
 * - Static routes: `"/pricing"` -> no params required (optional `{ query, hash }`)
 * - Dynamic params: `"/blog/[slug]"` -> `{ slug: string }`
 * - Multi-param routes: `"/store/[slug]/produit/[handle]"` -> `{ slug: string; handle: string }`
 * - Catch-all params: `"/docs/[...path]"` -> `{ path: string | readonly string[] }`
 * - Optional catch-all: `"/shop/[[...segments]]"` -> `{ segments?: string | readonly string[] }`
 * - Route groups `(marketing)` and parallel slots `@modal` are stripped from URLs and require no params.
 */

export type RouteManifest = readonly string[];

export type RoutePattern<Routes extends RouteManifest> = Routes[number];

export type RouteParamValue = string;

export type CatchAllParamValue = string | readonly string[];

export type HrefQueryPrimitive = string | number | boolean;

export type HrefQueryValue =
  | HrefQueryPrimitive
  | undefined
  | readonly HrefQueryPrimitive[];

export interface HrefOptions {
  readonly query?: Readonly<Record<string, HrefQueryValue>>;
  readonly hash?: string;
}

type StripLeadingSlash<S extends string> = S extends `/${infer Rest}` ? Rest : S;

type StripTrailingSlash<S extends string> = S extends `${infer Rest}/` ? Rest : S;

type IsOptionalCatchAll<Seg extends string> =
  Seg extends `[[...${infer Name}]]` ? (Name extends "" ? never : Name) : never;

type IsCatchAll<Seg extends string> =
  Seg extends `[[...${string}]]`
    ? never
    : Seg extends `[...${infer Name}]`
      ? Name extends ""
        ? never
        : Name
      : never;

type IsDynamic<Seg extends string> =
  Seg extends `[[...${string}]]` | `[...${string}]`
    ? never
    : Seg extends `[${infer Name}]`
      ? Name extends ""
        ? never
        : Name
      : never;

type IsIgnoredSegment<Seg extends string> =
  Seg extends `(${string})` | `@${string}` ? true : false;

type RequiredParamsFromSegment<Seg extends string> =
  IsIgnoredSegment<Seg> extends true
    ? {}
    : IsCatchAll<Seg> extends infer CatchName extends string
      ? [CatchName] extends [never]
        ? IsDynamic<Seg> extends infer DynName extends string
          ? [DynName] extends [never]
            ? {}
            : { [K in DynName]: RouteParamValue }
          : {}
        : { [K in CatchName]: CatchAllParamValue }
      : {};

type RequiredParamsFromPath<S extends string> =
  S extends `${infer Head}/${infer Tail}`
    ? RequiredParamsFromSegment<Head> & RequiredParamsFromPath<Tail>
    : RequiredParamsFromSegment<S>;

type OptionalParamsFromSegment<Seg extends string> =
  IsIgnoredSegment<Seg> extends true
    ? {}
    : IsOptionalCatchAll<Seg> extends infer OptName extends string
      ? [OptName] extends [never]
        ? {}
        : { [K in OptName]?: CatchAllParamValue }
      : {};

type OptionalParamsFromPath<S extends string> =
  S extends `${infer Head}/${infer Tail}`
    ? OptionalParamsFromSegment<Head> & OptionalParamsFromPath<Tail>
    : OptionalParamsFromSegment<S>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

export type ExtractRouteParams<Pattern extends string> = Simplify<
  RequiredParamsFromPath<StripTrailingSlash<StripLeadingSlash<Pattern>>> &
    OptionalParamsFromPath<StripTrailingSlash<StripLeadingSlash<Pattern>>>
>;

type HasRequiredKeys<T> = {
  [K in keyof T]-?: {} extends Pick<T, K> ? never : K;
}[keyof T] extends never
  ? false
  : true;

export type HrefArgs<Pattern extends string> =
  keyof ExtractRouteParams<Pattern> extends never
    ? [options?: HrefOptions]
    : HasRequiredKeys<ExtractRouteParams<Pattern>> extends true
      ? [params: ExtractRouteParams<Pattern>, options?: HrefOptions]
      : [params?: ExtractRouteParams<Pattern>, options?: HrefOptions];

export type HrefFunction<Routes extends RouteManifest> = <
  Pattern extends Routes[number],
>(
  pattern: Pattern,
  ...args: HrefArgs<Pattern>
) => string;

export type RouteHrefErrorCode =
  | "UNKNOWN_ROUTE"
  | "INVALID_PATTERN"
  | "MISSING_PARAM"
  | "INVALID_PARAM"
  | "INVALID_OPTIONS";

export class RouteHrefError extends Error {
  readonly code: RouteHrefErrorCode;

  constructor(code: RouteHrefErrorCode, message: string) {
    super(message);
    this.name = "RouteHrefError";
    this.code = code;
  }
}

type ParsedSegment =
  | { readonly kind: "static"; readonly value: string }
  | { readonly kind: "param"; readonly name: string }
  | { readonly kind: "catchAll"; readonly name: string }
  | { readonly kind: "optionalCatchAll"; readonly name: string };

interface ParsedRoute {
  readonly pattern: string;
  readonly segments: readonly ParsedSegment[];
  readonly hasParams: boolean;
}

function stripInterceptPrefix(segment: string): string {
  if (segment.startsWith("(...)")) return segment.slice(5);
  if (segment.startsWith("(..)")) return segment.slice(4);
  if (segment.startsWith("(.)")) return segment.slice(3);
  return segment;
}

function parseRoutePattern(pattern: string): ParsedRoute {
  if (typeof pattern !== "string" || !pattern.startsWith("/")) {
    throw new RouteHrefError(
      "INVALID_PATTERN",
      `Route pattern must start with "/": ${String(pattern)}`,
    );
  }

  const rawSegments = pattern.split("/").filter((s) => s.length > 0);
  const segments: ParsedSegment[] = [];
  const seenParams = new Set<string>();
  let hasParams = false;

  for (let i = 0; i < rawSegments.length; i++) {
    const raw = rawSegments[i];

    // Route groups `(marketing)` and intercepting markers `(.)`, `(..)`, `(...)`
    if (raw.startsWith("(") && raw.endsWith(")")) {
      continue;
    }

    // Parallel route slots `@modal`
    if (raw.startsWith("@")) {
      continue;
    }

    const seg = stripInterceptPrefix(raw);
    if (seg.length === 0) continue;

    if (seg.startsWith("[[...") && seg.endsWith("]]")) {
      const name = seg.slice(5, -2);
      if (!name) {
        throw new RouteHrefError(
          "INVALID_PATTERN",
          `Empty optional catch-all parameter name in route "${pattern}"`,
        );
      }
      if (i !== rawSegments.length - 1) {
        throw new RouteHrefError(
          "INVALID_PATTERN",
          `Optional catch-all parameter "[[...${name}]]" must be the final segment in route "${pattern}"`,
        );
      }
      if (seenParams.has(name)) {
        throw new RouteHrefError(
          "INVALID_PATTERN",
          `Duplicate route parameter "${name}" in route "${pattern}"`,
        );
      }
      seenParams.add(name);
      hasParams = true;
      segments.push({ kind: "optionalCatchAll", name });
      continue;
    }

    if (seg.startsWith("[...") && seg.endsWith("]")) {
      const name = seg.slice(4, -1);
      if (!name) {
        throw new RouteHrefError(
          "INVALID_PATTERN",
          `Empty catch-all parameter name in route "${pattern}"`,
        );
      }
      if (i !== rawSegments.length - 1) {
        throw new RouteHrefError(
          "INVALID_PATTERN",
          `Catch-all parameter "[...${name}]" must be the final segment in route "${pattern}"`,
        );
      }
      if (seenParams.has(name)) {
        throw new RouteHrefError(
          "INVALID_PATTERN",
          `Duplicate route parameter "${name}" in route "${pattern}"`,
        );
      }
      seenParams.add(name);
      hasParams = true;
      segments.push({ kind: "catchAll", name });
      continue;
    }

    if (seg.startsWith("[") && seg.endsWith("]")) {
      const name = seg.slice(1, -1);
      if (!name) {
        throw new RouteHrefError(
          "INVALID_PATTERN",
          `Empty dynamic parameter name in route "${pattern}"`,
        );
      }
      if (seenParams.has(name)) {
        throw new RouteHrefError(
          "INVALID_PATTERN",
          `Duplicate route parameter "${name}" in route "${pattern}"`,
        );
      }
      seenParams.add(name);
      hasParams = true;
      segments.push({ kind: "param", name });
      continue;
    }

    segments.push({ kind: "static", value: seg });
  }

  return { pattern, segments, hasParams };
}

/**
 * Normalize a route pattern by stripping route groups `(group)` and parallel
 * slots `@slot`, ensuring a leading `/`, and removing trailing slashes (except root `/`).
 */
export function normalizeRoutePattern(pattern: string): string {
  const parsed = parseRoutePattern(pattern);
  if (parsed.segments.length === 0) return "/";
  const parts = parsed.segments.map((seg) => {
    switch (seg.kind) {
      case "static":
        return seg.value;
      case "param":
        return `[${seg.name}]`;
      case "catchAll":
        return `[...${seg.name}]`;
      case "optionalCatchAll":
        return `[[...${seg.name}]]`;
    }
  });
  return "/" + parts.join("/");
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function validateAndEncodeSegment(paramName: string, value: unknown): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new RouteHrefError(
      "MISSING_PARAM",
      `Route parameter "${paramName}" must be a non-empty string`,
    );
  }

  if (
    value === "." ||
    value === ".." ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("\0")
  ) {
    throw new RouteHrefError(
      "INVALID_PARAM",
      `Route parameter "${paramName}" contains an unsafe path segment: ${JSON.stringify(value)}`,
    );
  }

  const decoded = safeDecode(value);
  if (
    decoded === "." ||
    decoded === ".." ||
    decoded.includes("/") ||
    decoded.includes("\\") ||
    decoded.includes("\0")
  ) {
    throw new RouteHrefError(
      "INVALID_PARAM",
      `Route parameter "${paramName}" decodes to an unsafe path segment: ${JSON.stringify(value)}`,
    );
  }

  return encodeURIComponent(value);
}

function encodeCatchAll(
  paramName: string,
  raw: unknown,
  required: boolean,
): string[] {
  if (raw === undefined || raw === null) {
    if (required) {
      throw new RouteHrefError(
        "MISSING_PARAM",
        `Missing required catch-all route parameter "${paramName}"`,
      );
    }
    return [];
  }

  if (typeof raw === "string") {
    if (raw.length === 0) {
      if (required) {
        throw new RouteHrefError(
          "MISSING_PARAM",
          `Required catch-all route parameter "${paramName}" cannot be empty`,
        );
      }
      return [];
    }
    if (raw.startsWith("/") || raw.endsWith("/")) {
      throw new RouteHrefError(
        "INVALID_PARAM",
        `Catch-all route parameter "${paramName}" must not have leading or trailing slashes: ${JSON.stringify(raw)}`,
      );
    }
    const parts = raw.split("/");
    return parts.map((part) => validateAndEncodeSegment(paramName, part));
  }

  if (Array.isArray(raw)) {
    if (raw.length === 0) {
      if (required) {
        throw new RouteHrefError(
          "MISSING_PARAM",
          `Required catch-all route parameter "${paramName}" cannot be empty`,
        );
      }
      return [];
    }
    return raw.map((part) => validateAndEncodeSegment(paramName, part));
  }

  throw new RouteHrefError(
    "INVALID_PARAM",
    `Catch-all route parameter "${paramName}" must be a string or string[]`,
  );
}

function serializeQuery(
  query: Readonly<Record<string, HrefQueryValue>> | undefined,
): string {
  if (!query) return "";
  if (typeof query !== "object" || Array.isArray(query)) {
    throw new RouteHrefError(
      "INVALID_OPTIONS",
      "Href options.query must be a plain record object",
    );
  }

  const keys = Object.keys(query).sort();
  const pairs: string[] = [];

  for (const key of keys) {
    const val = query[key];
    if (val === undefined) continue;
    const encodedKey = encodeURIComponent(key);

    if (Array.isArray(val)) {
      for (const item of val) {
        if (item === undefined) continue;
        if (
          typeof item !== "string" &&
          typeof item !== "number" &&
          typeof item !== "boolean"
        ) {
          throw new RouteHrefError(
            "INVALID_OPTIONS",
            `Query parameter "${key}" array elements must be string, number, or boolean`,
          );
        }
        pairs.push(`${encodedKey}=${encodeURIComponent(String(item))}`);
      }
      continue;
    }

    if (
      typeof val !== "string" &&
      typeof val !== "number" &&
      typeof val !== "boolean"
    ) {
      throw new RouteHrefError(
        "INVALID_OPTIONS",
        `Query parameter "${key}" must be string, number, boolean, or array`,
      );
    }
    pairs.push(`${encodedKey}=${encodeURIComponent(String(val))}`);
  }

  return pairs.length > 0 ? "?" + pairs.join("&") : "";
}

function serializeHash(hash: string | undefined): string {
  if (hash === undefined) return "";
  if (typeof hash !== "string") {
    throw new RouteHrefError(
      "INVALID_OPTIONS",
      "Href options.hash must be a string",
    );
  }
  if (hash.includes("\r") || hash.includes("\n") || hash.includes("\0")) {
    throw new RouteHrefError(
      "INVALID_OPTIONS",
      "Href options.hash contains invalid control characters",
    );
  }
  const clean = hash.startsWith("#") ? hash.slice(1) : hash;
  return clean.length > 0 ? "#" + clean : "";
}

/**
 * Runtime type guard checking whether a string is a registered route pattern
 * in the given route manifest.
 */
export function isKnownRoute<Routes extends RouteManifest>(
  routes: Routes,
  candidate: string,
): candidate is Routes[number] {
  return routes.includes(candidate);
}

/**
 * Create a strongly-typed `href()` link builder bound to a route manifest.
 *
 * Unknown routes, missing required parameters, or misnamed parameters fail
 * TypeScript type-checking AND fail closed at runtime with `RouteHrefError`.
 */
export function createHref<Routes extends RouteManifest>(
  routes: Routes,
): HrefFunction<Routes> {
  const routeMap = new Map<string, ParsedRoute>();
  for (const pattern of routes) {
    const parsed = parseRoutePattern(pattern);
    routeMap.set(pattern, parsed);
  }

  return function href<Pattern extends Routes[number]>(
    pattern: Pattern,
    ...args: HrefArgs<Pattern>
  ): string {
    const parsed = routeMap.get(pattern);
    if (!parsed) {
      throw new RouteHrefError(
        "UNKNOWN_ROUTE",
        `Unknown route pattern: ${JSON.stringify(pattern)}`,
      );
    }

    let params: Record<string, unknown> | undefined;
    let options: HrefOptions | undefined;

    if (parsed.hasParams) {
      params = args[0] as Record<string, unknown> | undefined;
      options = args[1] as HrefOptions | undefined;
    } else {
      options = args[0] as HrefOptions | undefined;
      if (args.length > 1 && args[1] !== undefined) {
        throw new RouteHrefError(
          "INVALID_OPTIONS",
          `Static route "${pattern}" does not accept route parameters`,
        );
      }
    }

    const outSegments: string[] = [];
    for (const seg of parsed.segments) {
      switch (seg.kind) {
        case "static":
          outSegments.push(seg.value);
          break;
        case "param": {
          if (!params || typeof params !== "object") {
            throw new RouteHrefError(
              "MISSING_PARAM",
              `Missing required route parameters for "${pattern}"`,
            );
          }
          outSegments.push(validateAndEncodeSegment(seg.name, params[seg.name]));
          break;
        }
        case "catchAll": {
          if (!params || typeof params !== "object") {
            throw new RouteHrefError(
              "MISSING_PARAM",
              `Missing required catch-all parameter "${seg.name}" for "${pattern}"`,
            );
          }
          outSegments.push(...encodeCatchAll(seg.name, params[seg.name], true));
          break;
        }
        case "optionalCatchAll": {
          const rawVal =
            params && typeof params === "object" ? params[seg.name] : undefined;
          outSegments.push(...encodeCatchAll(seg.name, rawVal, false));
          break;
        }
      }
    }

    const pathname = outSegments.length > 0 ? "/" + outSegments.join("/") : "/";
    const queryStr = serializeQuery(options?.query);
    const hashStr = serializeHash(options?.hash);
    return pathname + queryStr + hashStr;
  };
}
