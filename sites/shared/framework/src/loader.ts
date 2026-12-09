/**
 * Typed loaders, pages, Standard Schema v1 validation, and typed server actions
 * for PRISM (`@bext-stack/framework`).
 *
 * 100% V8-isolate safe: zero `node:*` imports and zero external dependencies.
 *
 * Highlights:
 *  - Standard Schema v1 (`~standard`) TypeScript spec + runtime validator, so
 *    Zod, Valibot, ArkType, or any Standard Schema v1 library plugs right in.
 *  - Tiny built-in zero-dep schema helper `s` (`s.string`, `s.number`,
 *    `s.boolean`, `s.enum`, `s.literal`, `s.optional`, `s.nullable`,
 *    `s.default`, `s.array`, `s.object`) implementing `~standard`.
 *  - `defineLoader(...)` — concise or schema-validated loaders, callable
 *    directly by PRISM's `loader({ request, params })` runtime with phantom
 *    brands for exact `PageProps<typeof loader>` inference.
 *  - `PageProps<TLoader, TAction = never>` — exact `data` (with `Response`
 *    excluded), `params`, `searchParams`, and optional `actionData`.
 *  - `defineAction(...)` + `actionOk` / `actionErr` / `ActionResult<TData, TError>`
 *    with automatic JSON / FormData / URL-encoded body parsing and Standard
 *    Schema validation.
 */

// ─── Standard Schema v1 (`~standard`) ───────────────────────────────────────

/** A single path segment object in Standard Schema v1. */
export interface StandardSchemaV1PathSegment {
  readonly key: PropertyKey;
}

/** A single validation issue in Standard Schema v1. */
export interface StandardSchemaV1Issue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | StandardSchemaV1PathSegment> | undefined;
}

/** Successful Standard Schema v1 validation result. */
export interface StandardSchemaV1SuccessResult<Output> {
  readonly value: Output;
  readonly issues?: undefined;
}

/** Failed Standard Schema v1 validation result. */
export interface StandardSchemaV1FailureResult {
  readonly issues: ReadonlyArray<StandardSchemaV1Issue>;
}

/** Standard Schema v1 validation result union. */
export type StandardSchemaV1Result<Output> =
  | StandardSchemaV1SuccessResult<Output>
  | StandardSchemaV1FailureResult;

/** Phantom input/output type carrier in Standard Schema v1. */
export interface StandardSchemaV1Types<Input = unknown, Output = Input> {
  readonly input: Input;
  readonly output: Output;
}

/** The `~standard` property shape required by Standard Schema v1. */
export interface StandardSchemaV1Props<Input = unknown, Output = Input> {
  readonly version: 1;
  readonly vendor: string;
  readonly validate: (
    value: unknown,
  ) => StandardSchemaV1Result<Output> | Promise<StandardSchemaV1Result<Output>>;
  readonly types?: StandardSchemaV1Types<Input, Output> | undefined;
}

/**
 * Official Standard Schema v1 interface (`~standard`).
 * Compatible with Zod (>=3.24 / v4), Valibot (>=1.0), ArkType (>=2.0), and
 * the built-in zero-dep `s.*` helpers below.
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": StandardSchemaV1Props<Input, Output>;
}

/** Extract the input type of a Standard Schema v1 validator. */
export type StandardSchemaInput<Schema extends StandardSchemaV1> = NonNullable<
  Schema["~standard"]["types"]
>["input"];

/** Extract the output type of a Standard Schema v1 validator. */
export type StandardSchemaOutput<Schema extends StandardSchemaV1> = NonNullable<
  Schema["~standard"]["types"]
>["output"];

/** Convenience alias for a Standard Schema v1 issue. */
export type StandardSchemaIssue = StandardSchemaV1Issue;

/** Normalized issue representation for HTTP 400 responses and form UIs. */
export interface FormattedValidationIssue {
  readonly path: string;
  readonly message: string;
}

/** Runtime type guard for any Standard Schema v1 object (`~standard.version === 1`). */
export function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  if (typeof value !== "object" && typeof value !== "function") return false;
  if (value === null) return false;
  const std = (value as { "~standard"?: unknown })["~standard"];
  return (
    typeof std === "object" &&
    std !== null &&
    (std as { version?: unknown }).version === 1 &&
    typeof (std as { validate?: unknown }).validate === "function"
  );
}

/** Convert Standard Schema v1 issue paths into dot/bracket-formatted strings. */
export function formatStandardIssues(
  issues: ReadonlyArray<StandardSchemaV1Issue>,
): FormattedValidationIssue[] {
  return issues.map((issue) => {
    const rawPath = issue.path;
    let path = "";
    if (rawPath && rawPath.length > 0) {
      for (let i = 0; i < rawPath.length; i++) {
        const seg = rawPath[i];
        const key =
          typeof seg === "object" && seg !== null && "key" in seg
            ? seg.key
            : seg;
        if (typeof key === "number") {
          path += `[${key}]`;
        } else {
          const k = String(key);
          path += path.length === 0 ? k : `.${k}`;
        }
      }
    }
    return { path, message: issue.message };
  });
}

/** Validate an unknown value against any Standard Schema v1 (sync or async). */
export async function validateStandardSchema<S extends StandardSchemaV1>(
  schema: S,
  value: unknown,
): Promise<StandardSchemaV1Result<StandardSchemaOutput<S>>> {
  const result = schema["~standard"].validate(value);
  return (await result) as StandardSchemaV1Result<StandardSchemaOutput<S>>;
}

// ─── Built-in zero-dep Standard Schema v1 helper (`s`) ──────────────────────

type MaybePromise<T> = T | Promise<T>;

function isPromiseLike<T>(v: unknown): v is PromiseLike<T> {
  return (
    (typeof v === "object" || typeof v === "function") &&
    v !== null &&
    typeof (v as { then?: unknown }).then === "function"
  );
}

export interface BextSchema<Input = unknown, Output = Input>
  extends StandardSchemaV1<Input, Output> {
  optional(): BextSchema<Input | undefined, Output | undefined>;
  nullable(): BextSchema<Input | null, Output | null>;
  default(fallback: Output | (() => Output)): BextSchema<Input | undefined, Output>;
  refine(
    predicate: (value: Output) => boolean,
    message?: string,
  ): BextSchema<Input, Output>;
  transform<Next>(
    mapper: (value: Output) => Next,
  ): BextSchema<Input, Next>;
}

function makeSchema<Input, Output>(
  validate: (value: unknown) => MaybePromise<StandardSchemaV1Result<Output>>,
): BextSchema<Input, Output> {
  const schema: BextSchema<Input, Output> = {
    "~standard": {
      version: 1,
      vendor: "bext-framework",
      validate,
    },
    optional() {
      return optionalSchema(schema);
    },
    nullable() {
      return nullableSchema(schema);
    },
    default(fallback) {
      return defaultSchema(schema, fallback);
    },
    refine(predicate, message = "Validation failed") {
      return makeSchema<Input, Output>((input) => {
        const res = validate(input);
        const apply = (r: StandardSchemaV1Result<Output>): StandardSchemaV1Result<Output> => {
          if (r.issues) return r;
          if (!predicate(r.value)) {
            return { issues: [{ message }] };
          }
          return r;
        };
        return isPromiseLike<StandardSchemaV1Result<Output>>(res)
          ? res.then(apply)
          : apply(res);
      });
    },
    transform<Next>(mapper: (value: Output) => Next) {
      return makeSchema<Input, Next>((input) => {
        const res = validate(input);
        const apply = (r: StandardSchemaV1Result<Output>): StandardSchemaV1Result<Next> => {
          if (r.issues) return r;
          return { value: mapper(r.value) };
        };
        return isPromiseLike<StandardSchemaV1Result<Output>>(res)
          ? res.then(apply)
          : apply(res);
      });
    },
  };
  return schema;
}

export interface StringSchemaOptions {
  min?: number;
  max?: number;
  nonempty?: boolean;
  trim?: boolean;
  pattern?: RegExp;
  message?: string;
}

export interface NumberSchemaOptions {
  coerce?: boolean;
  int?: boolean;
  min?: number;
  max?: number;
  message?: string;
}

export interface BooleanSchemaOptions {
  coerce?: boolean;
  message?: string;
}

export interface ArraySchemaOptions {
  min?: number;
  max?: number;
  /** Wrap a single non-array defined value into `[value]` (useful for query params & FormData). Default `true`. */
  coerceSingle?: boolean;
  message?: string;
}

function stringSchema(options: StringSchemaOptions = {}): BextSchema<string, string> {
  return makeSchema<string, string>((raw) => {
    if (typeof raw !== "string") {
      return { issues: [{ message: options.message ?? "Expected a string" }] };
    }
    const val = options.trim ? raw.trim() : raw;
    if (options.nonempty && val.length === 0) {
      return { issues: [{ message: options.message ?? "Must not be empty" }] };
    }
    if (options.min !== undefined && val.length < options.min) {
      return {
        issues: [{ message: options.message ?? `Must be at least ${options.min} characters` }],
      };
    }
    if (options.max !== undefined && val.length > options.max) {
      return {
        issues: [{ message: options.message ?? `Must be at most ${options.max} characters` }],
      };
    }
    if (options.pattern && !options.pattern.test(val)) {
      return {
        issues: [{ message: options.message ?? "Invalid string format" }],
      };
    }
    return { value: val };
  });
}

function numberSchema(options: NumberSchemaOptions = {}): BextSchema<number | string, number> {
  const coerce = options.coerce ?? true;
  return makeSchema<number | string, number>((raw) => {
    let n: number;
    if (typeof raw === "number") {
      n = raw;
    } else if (coerce && typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed === "") {
        return { issues: [{ message: options.message ?? "Expected a number" }] };
      }
      n = Number(trimmed);
    } else {
      return { issues: [{ message: options.message ?? "Expected a number" }] };
    }

    if (Number.isNaN(n)) {
      return { issues: [{ message: options.message ?? "Expected a number" }] };
    }
    if (!Number.isFinite(n)) {
      return { issues: [{ message: options.message ?? "Expected a finite number" }] };
    }
    if (options.int && !Number.isInteger(n)) {
      return { issues: [{ message: options.message ?? "Expected an integer" }] };
    }
    if (options.min !== undefined && n < options.min) {
      return {
        issues: [{ message: options.message ?? `Must be at least ${options.min}` }],
      };
    }
    if (options.max !== undefined && n > options.max) {
      return {
        issues: [{ message: options.message ?? `Must be at most ${options.max}` }],
      };
    }
    return { value: n };
  });
}

function booleanSchema(options: BooleanSchemaOptions = {}): BextSchema<boolean | string, boolean> {
  const coerce = options.coerce ?? true;
  return makeSchema<boolean | string, boolean>((raw) => {
    if (typeof raw === "boolean") {
      return { value: raw };
    }
    if (coerce && typeof raw === "string") {
      const norm = raw.trim().toLowerCase();
      if (norm === "true" || norm === "1" || norm === "on" || norm === "yes") {
        return { value: true };
      }
      if (norm === "false" || norm === "0" || norm === "off" || norm === "no") {
        return { value: false };
      }
    }
    return { issues: [{ message: options.message ?? "Expected a boolean" }] };
  });
}

function enumSchema<const T extends readonly [string, ...string[]]>(
  values: T,
  message?: string,
): BextSchema<T[number], T[number]> {
  const allowed = new Set<string>(values);
  return makeSchema<T[number], T[number]>((raw) => {
    if (typeof raw === "string" && allowed.has(raw)) {
      return { value: raw as T[number] };
    }
    return {
      issues: [{ message: message ?? `Expected one of: ${values.join(", ")}` }],
    };
  });
}

function literalSchema<const T extends string | number | boolean>(
  expected: T,
  message?: string,
): BextSchema<T, T> {
  return makeSchema<T, T>((raw) => {
    if (raw === expected) {
      return { value: expected };
    }
    return {
      issues: [{ message: message ?? `Expected ${JSON.stringify(expected)}` }],
    };
  });
}

function optionalSchema<S extends StandardSchemaV1>(
  inner: S,
): BextSchema<StandardSchemaInput<S> | undefined, StandardSchemaOutput<S> | undefined> {
  return makeSchema<StandardSchemaInput<S> | undefined, StandardSchemaOutput<S> | undefined>(
    (raw) => {
      if (raw === undefined) {
        return { value: undefined };
      }
      return inner["~standard"].validate(raw) as MaybePromise<
        StandardSchemaV1Result<StandardSchemaOutput<S> | undefined>
      >;
    },
  );
}

function nullableSchema<S extends StandardSchemaV1>(
  inner: S,
): BextSchema<StandardSchemaInput<S> | null, StandardSchemaOutput<S> | null> {
  return makeSchema<StandardSchemaInput<S> | null, StandardSchemaOutput<S> | null>((raw) => {
    if (raw === null) {
      return { value: null };
    }
    return inner["~standard"].validate(raw) as MaybePromise<
      StandardSchemaV1Result<StandardSchemaOutput<S> | null>
    >;
  });
}

function defaultSchema<S extends StandardSchemaV1>(
  inner: S,
  fallback: StandardSchemaOutput<S> | (() => StandardSchemaOutput<S>),
): BextSchema<StandardSchemaInput<S> | undefined, StandardSchemaOutput<S>> {
  return makeSchema<StandardSchemaInput<S> | undefined, StandardSchemaOutput<S>>((raw) => {
    if (raw === undefined) {
      const value =
        typeof fallback === "function"
          ? (fallback as () => StandardSchemaOutput<S>)()
          : fallback;
      return { value };
    }
    return inner["~standard"].validate(raw) as MaybePromise<
      StandardSchemaV1Result<StandardSchemaOutput<S>>
    >;
  });
}

function arraySchema<S extends StandardSchemaV1>(
  itemSchema: S,
  options: ArraySchemaOptions = {},
): BextSchema<StandardSchemaInput<S>[], StandardSchemaOutput<S>[]> {
  const coerceSingle = options.coerceSingle ?? true;
  return makeSchema<StandardSchemaInput<S>[], StandardSchemaOutput<S>[]>((raw) => {
    let items: unknown[];
    if (Array.isArray(raw)) {
      items = raw;
    } else if (coerceSingle && raw !== undefined) {
      items = [raw];
    } else {
      return { issues: [{ message: options.message ?? "Expected an array" }] };
    }

    if (options.min !== undefined && items.length < options.min) {
      return {
        issues: [{ message: options.message ?? `Must contain at least ${options.min} items` }],
      };
    }
    if (options.max !== undefined && items.length > options.max) {
      return {
        issues: [{ message: options.message ?? `Must contain at most ${options.max} items` }],
      };
    }

    const out: StandardSchemaOutput<S>[] = new Array(items.length);
    const issuesBySlot: Array<StandardSchemaV1Issue[] | undefined> = new Array(items.length);
    const pending: Array<Promise<void>> = [];

    for (let i = 0; i < items.length; i++) {
      const idx = i;
      const res = itemSchema["~standard"].validate(items[idx]);
      const handle = (r: StandardSchemaV1Result<unknown>) => {
        if (r.issues) {
          issuesBySlot[idx] = r.issues.map((issue) => ({
            message: issue.message,
            path: [idx, ...(issue.path ?? [])],
          }));
        } else {
          out[idx] = r.value as StandardSchemaOutput<S>;
        }
      };
      if (isPromiseLike<StandardSchemaV1Result<unknown>>(res)) {
        pending.push(Promise.resolve(res).then(handle));
      } else {
        handle(res);
      }
    }

    const finalize = (): StandardSchemaV1Result<StandardSchemaOutput<S>[]> => {
      const issues: StandardSchemaV1Issue[] = [];
      for (let i = 0; i < issuesBySlot.length; i++) {
        const slot = issuesBySlot[i];
        if (slot) issues.push(...slot);
      }
      return issues.length > 0 ? { issues } : { value: out };
    };

    if (pending.length > 0) {
      return Promise.all(pending).then(finalize);
    }
    return finalize();
  });
}

type OptionalPropertyKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? K : never;
}[keyof T];

type RequiredPropertyKeys<T> = Exclude<keyof T, OptionalPropertyKeys<T>>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type RawShapeOutput<Shape extends Record<string, StandardSchemaV1>> = {
  [K in keyof Shape]: StandardSchemaOutput<Shape[K]>;
};

type RawShapeInput<Shape extends Record<string, StandardSchemaV1>> = {
  [K in keyof Shape]: StandardSchemaInput<Shape[K]>;
};

export type InferObjectOutput<Shape extends Record<string, StandardSchemaV1>> = Simplify<
  {
    [K in RequiredPropertyKeys<RawShapeOutput<Shape>>]: RawShapeOutput<Shape>[K];
  } & {
    [K in OptionalPropertyKeys<RawShapeOutput<Shape>>]?: RawShapeOutput<Shape>[K];
  }
>;

export type InferObjectInput<Shape extends Record<string, StandardSchemaV1>> = Simplify<
  {
    [K in RequiredPropertyKeys<RawShapeInput<Shape>>]: RawShapeInput<Shape>[K];
  } & {
    [K in OptionalPropertyKeys<RawShapeInput<Shape>>]?: RawShapeInput<Shape>[K];
  }
>;

function objectSchema<Shape extends Record<string, StandardSchemaV1>>(
  shape: Shape,
): BextSchema<InferObjectInput<Shape>, InferObjectOutput<Shape>> {
  const entries = Object.entries(shape);
  return makeSchema<InferObjectInput<Shape>, InferObjectOutput<Shape>>((raw) => {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      return { issues: [{ message: "Expected an object" }] };
    }
    const input = raw as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const issuesBySlot: Array<StandardSchemaV1Issue[] | undefined> = new Array(entries.length);
    const pending: Array<Promise<void>> = [];

    for (let i = 0; i < entries.length; i++) {
      const idx = i;
      const [key, fieldSchema] = entries[idx];
      const res = fieldSchema["~standard"].validate(input[key]);
      const handle = (r: StandardSchemaV1Result<unknown>) => {
        if (r.issues) {
          issuesBySlot[idx] = r.issues.map((issue) => ({
            message: issue.message,
            path: [key, ...(issue.path ?? [])],
          }));
        } else if (r.value !== undefined) {
          out[key] = r.value;
        }
      };
      if (isPromiseLike<StandardSchemaV1Result<unknown>>(res)) {
        pending.push(Promise.resolve(res).then(handle));
      } else {
        handle(res);
      }
    }

    const finalize = (): StandardSchemaV1Result<InferObjectOutput<Shape>> => {
      const issues: StandardSchemaV1Issue[] = [];
      for (let i = 0; i < issuesBySlot.length; i++) {
        const slot = issuesBySlot[i];
        if (slot) issues.push(...slot);
      }
      return issues.length > 0
        ? { issues }
        : { value: out as InferObjectOutput<Shape> };
    };

    if (pending.length > 0) {
      return Promise.all(pending).then(finalize);
    }
    return finalize();
  });
}

/**
 * Built-in zero-dependency Standard Schema v1 builders for V8-isolate use.
 * Every builder implements `~standard` (v1) and works interchangeably with
 * Zod, Valibot, ArkType, or any other Standard Schema v1 validator.
 */
export const s = {
  string: stringSchema,
  number: numberSchema,
  boolean: booleanSchema,
  enum: enumSchema,
  literal: literalSchema,
  optional: optionalSchema,
  nullable: nullableSchema,
  default: defaultSchema,
  array: arraySchema,
  object: objectSchema,
} as const;

// ─── Validation Errors & URL/Body Helpers ───────────────────────────────────

export type ValidationTarget = "params" | "searchParams" | "input";

/**
 * Structured 400 validation error produced when `defineLoader` or `defineAction`
 * rejects invalid `params`, `searchParams`, or `input` / `formData`.
 */
export class LoaderValidationError extends Error {
  readonly status: number;
  readonly target: ValidationTarget;
  readonly issues: ReadonlyArray<FormattedValidationIssue>;

  constructor(
    target: ValidationTarget,
    issues: ReadonlyArray<FormattedValidationIssue>,
    status = 400,
  ) {
    const detail =
      issues.length > 0
        ? issues
            .map((i) => (i.path ? `${i.path}: ${i.message}` : i.message))
            .join("; ")
        : `Invalid ${target}`;
    super(`Invalid ${target}: ${detail}`);
    this.name = "LoaderValidationError";
    this.status = status;
    this.target = target;
    this.issues = issues;
  }

  /** Serialize this validation error into a JSON HTTP 400 Response for PRISM. */
  toResponse(): Response {
    return new Response(
      JSON.stringify({
        ok: false,
        error: this.message,
        target: this.target,
        issues: this.issues,
      }),
      {
        status: this.status,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  }
}

export type RawSearchParams = Record<string, string | string[] | undefined>;

function safeParseUrl(request: Request | undefined): URL {
  const rawUrl = request && typeof request.url === "string" ? request.url : "/";
  try {
    return new URL(rawUrl, "http://localhost");
  } catch {
    return new URL("http://localhost/");
  }
}

/** Extract `Record<string, string | string[]>` search params from a Request, URL, or URL string. */
export function extractSearchParams(
  input: Request | URL | string | undefined,
): RawSearchParams {
  if (!input) return {};
  let sp: URLSearchParams;
  try {
    if (typeof input === "string") {
      sp = new URL(input, "http://localhost").searchParams;
    } else if (input instanceof URL) {
      sp = input.searchParams;
    } else {
      sp = new URL(input.url, "http://localhost").searchParams;
    }
  } catch {
    return {};
  }
  const out: RawSearchParams = {};
  for (const [k, v] of sp.entries()) {
    const existing = out[k];
    if (existing === undefined) {
      out[k] = v;
    } else if (Array.isArray(existing)) {
      existing.push(v);
    } else {
      out[k] = [existing, v];
    }
  }
  return out;
}

function formDataToRecord(fd: FormData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  fd.forEach((value, key) => {
    const existing = out[key];
    if (existing === undefined) {
      out[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      out[key] = [existing, value];
    }
  });
  return out;
}

function searchParamsToRecord(sp: URLSearchParams): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of sp.entries()) {
    const existing = out[key];
    if (existing === undefined) {
      out[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      out[key] = [existing, value];
    }
  }
  return out;
}

async function readActionPayload(
  request: Request,
  preferFormData: boolean,
): Promise<
  | { ok: true; value: unknown }
  | { ok: false; error: LoaderValidationError }
> {
  const contentType = (request.headers?.get("content-type") ?? "").toLowerCase();

  if (
    preferFormData ||
    contentType.includes("multipart/form-data") ||
    contentType.includes("application/x-www-form-urlencoded")
  ) {
    try {
      if (contentType.includes("application/x-www-form-urlencoded")) {
        const bodyText = await request.text();
        return { ok: true, value: searchParamsToRecord(new URLSearchParams(bodyText)) };
      }
      if (typeof request.formData === "function") {
        const fd = await request.formData();
        return { ok: true, value: formDataToRecord(fd) };
      }
    } catch {
      return {
        ok: false,
        error: new LoaderValidationError("input", [
          { path: "", message: "Malformed form body" },
        ]),
      };
    }
  }

  if (contentType.includes("application/json")) {
    try {
      const bodyText = await request.text();
      if (bodyText.trim() === "") {
        return { ok: true, value: {} };
      }
      return { ok: true, value: JSON.parse(bodyText) as unknown };
    } catch {
      return {
        ok: false,
        error: new LoaderValidationError("input", [
          { path: "", message: "Invalid JSON body" },
        ]),
      };
    }
  }

  // Fallback when Content-Type is omitted or non-standard.
  try {
    const bodyText = await request.text();
    const trimmed = bodyText.trim();
    if (trimmed === "") {
      return { ok: true, value: {} };
    }
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return { ok: true, value: JSON.parse(trimmed) as unknown };
      } catch {
        return {
          ok: false,
          error: new LoaderValidationError("input", [
            { path: "", message: "Invalid JSON body" },
          ]),
        };
      }
    }
    return { ok: true, value: searchParamsToRecord(new URLSearchParams(bodyText)) };
  } catch {
    return { ok: true, value: {} };
  }
}

// ─── Typed Loaders (`defineLoader`) ─────────────────────────────────────────

declare const LOADER_BRAND: unique symbol;

/** Raw arguments PRISM passes into a route `loader`. */
export interface RawLoaderArgs {
  request: Request;
  params?: Record<string, string>;
  searchParams?: RawSearchParams;
  /** @internal Hook used by `prism-runtime.ts` to forward validated params/searchParams to `Page`. */
  __bextOnParsed?: (params: unknown, searchParams: unknown) => void;
}

/** Typed context received by a `defineLoader` callback. */
export interface LoaderContext<
  TParams = Record<string, string>,
  TSearchParams = RawSearchParams,
> {
  request: Request;
  url: URL;
  params: TParams;
  searchParams: TSearchParams;
}

/** Phantom type brand carried by a `defineLoader(...)` function. */
export interface DefinedLoaderMeta<
  TData,
  TParams = Record<string, string>,
  TSearchParams = RawSearchParams,
> {
  readonly [LOADER_BRAND]: {
    readonly data: TData;
    readonly params: TParams;
    readonly searchParams: TSearchParams;
  };
}

/** Callable PRISM route loader with inferred `data`, `params`, and `searchParams` types. */
export type DefinedLoader<
  TData,
  TParams = Record<string, string>,
  TSearchParams = RawSearchParams,
> = ((args: RawLoaderArgs) => Promise<TData | Response>) &
  DefinedLoaderMeta<TData, TParams, TSearchParams> & {
    readonly __bextDefineLoader: true;
    /** @internal Validate raw route params/searchParams without running `load`. */
    readonly __bextParseInputs?: (
      rawParams: Record<string, string>,
      rawSearchParams: RawSearchParams,
    ) => Promise<
      | { ok: true; params: TParams; searchParams: TSearchParams }
      | { ok: false; error: LoaderValidationError }
    >;
  };

/** Validation error handler hook for `defineLoader`. */
export type LoaderValidationErrorHandler = (
  error: LoaderValidationError,
  raw: {
    request: Request;
    url: URL;
    params: Record<string, string>;
    searchParams: RawSearchParams;
  },
) => Response | Promise<Response>;

/** Schema-validated `defineLoader` specification object. */
export interface DefineLoaderSpec<
  TParams = Record<string, string>,
  TSearchParams = RawSearchParams,
  TResult = unknown,
> {
  params?: StandardSchemaV1<any, TParams>;
  searchParams?: StandardSchemaV1<any, TSearchParams>;
  load: (ctx: LoaderContext<TParams, TSearchParams>) => TResult | Promise<TResult>;
  onValidationError?: LoaderValidationErrorHandler;
}

/** Define a typed loader (concise form). */
export function defineLoader<TResult>(
  load: (
    ctx: LoaderContext<Record<string, string>, RawSearchParams>,
  ) => TResult | Promise<TResult>,
): DefinedLoader<Exclude<Awaited<TResult>, Response>, Record<string, string>, RawSearchParams>;

/** Define a typed loader validating both `params` and `searchParams` via Standard Schema. */
export function defineLoader<
  TParamsSchema extends StandardSchemaV1,
  TSearchSchema extends StandardSchemaV1,
  TResult,
>(spec: {
  params: TParamsSchema;
  searchParams: TSearchSchema;
  load: (
    ctx: LoaderContext<
      StandardSchemaOutput<TParamsSchema>,
      StandardSchemaOutput<TSearchSchema>
    >,
  ) => TResult | Promise<TResult>;
  onValidationError?: LoaderValidationErrorHandler;
}): DefinedLoader<
  Exclude<Awaited<TResult>, Response>,
  StandardSchemaOutput<TParamsSchema>,
  StandardSchemaOutput<TSearchSchema>
>;

/** Define a typed loader validating `params` via Standard Schema. */
export function defineLoader<TParamsSchema extends StandardSchemaV1, TResult>(spec: {
  params: TParamsSchema;
  searchParams?: undefined;
  load: (
    ctx: LoaderContext<StandardSchemaOutput<TParamsSchema>, RawSearchParams>,
  ) => TResult | Promise<TResult>;
  onValidationError?: LoaderValidationErrorHandler;
}): DefinedLoader<
  Exclude<Awaited<TResult>, Response>,
  StandardSchemaOutput<TParamsSchema>,
  RawSearchParams
>;

/** Define a typed loader validating `searchParams` via Standard Schema. */
export function defineLoader<TSearchSchema extends StandardSchemaV1, TResult>(spec: {
  params?: undefined;
  searchParams: TSearchSchema;
  load: (
    ctx: LoaderContext<Record<string, string>, StandardSchemaOutput<TSearchSchema>>,
  ) => TResult | Promise<TResult>;
  onValidationError?: LoaderValidationErrorHandler;
}): DefinedLoader<
  Exclude<Awaited<TResult>, Response>,
  Record<string, string>,
  StandardSchemaOutput<TSearchSchema>
>;

/** Define a typed loader (object form without schemas). */
export function defineLoader<TResult>(spec: {
  params?: undefined;
  searchParams?: undefined;
  load: (
    ctx: LoaderContext<Record<string, string>, RawSearchParams>,
  ) => TResult | Promise<TResult>;
  onValidationError?: LoaderValidationErrorHandler;
}): DefinedLoader<Exclude<Awaited<TResult>, Response>, Record<string, string>, RawSearchParams>;

export function defineLoader(
  specOrFn:
    | ((ctx: LoaderContext<any, any>) => unknown)
    | DefineLoaderSpec<any, any, any>,
): DefinedLoader<any, any, any> {
  const spec: DefineLoaderSpec<any, any, any> =
    typeof specOrFn === "function" ? { load: specOrFn } : specOrFn;

  const paramsSchema = spec.params;
  const searchParamsSchema = spec.searchParams;
  const onValidationError = spec.onValidationError;

  const parseInputs = async (
    rawParams: Record<string, string>,
    rawSearchParams: RawSearchParams,
  ): Promise<
    | { ok: true; params: unknown; searchParams: unknown }
    | { ok: false; error: LoaderValidationError }
  > => {
    let validatedParams: unknown = rawParams;
    if (paramsSchema) {
      const pRes = await validateStandardSchema(paramsSchema, rawParams);
      if (pRes.issues) {
        return {
          ok: false,
          error: new LoaderValidationError(
            "params",
            formatStandardIssues(pRes.issues),
          ),
        };
      }
      validatedParams = pRes.value;
    }

    let validatedSearch: unknown = rawSearchParams;
    if (searchParamsSchema) {
      const sRes = await validateStandardSchema(searchParamsSchema, rawSearchParams);
      if (sRes.issues) {
        return {
          ok: false,
          error: new LoaderValidationError(
            "searchParams",
            formatStandardIssues(sRes.issues),
          ),
        };
      }
      validatedSearch = sRes.value;
    }

    return { ok: true, params: validatedParams, searchParams: validatedSearch };
  };

  const runner = async (args: RawLoaderArgs): Promise<unknown> => {
    const request = args.request;
    const url = safeParseUrl(request);
    const rawParams = args.params ?? {};
    const rawSearchParams =
      args.searchParams !== undefined
        ? args.searchParams
        : extractSearchParams(url);

    const parsed = await parseInputs(rawParams, rawSearchParams);
    if (!parsed.ok) {
      if (onValidationError) {
        return await onValidationError(parsed.error, {
          request,
          url,
          params: rawParams,
          searchParams: rawSearchParams,
        });
      }
      return parsed.error.toResponse();
    }

    if (typeof args.__bextOnParsed === "function") {
      args.__bextOnParsed(parsed.params, parsed.searchParams);
    }

    return await spec.load({
      request,
      url,
      params: parsed.params,
      searchParams: parsed.searchParams,
    });
  };

  const defined = runner as unknown as DefinedLoader<any, any, any>;
  Object.defineProperty(defined, "__bextDefineLoader", {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  if (paramsSchema || searchParamsSchema) {
    Object.defineProperty(defined, "__bextParseInputs", {
      value: parseInputs,
      enumerable: false,
      configurable: false,
      writable: false,
    });
  }
  return defined;
}

// ─── Typed Actions (`defineAction`, `ActionResult`, `actionOk`, `actionErr`) ─

declare const ACTION_BRAND: unique symbol;

/** Discriminated success result returned by a typed server action. */
export interface ActionOk<TData> {
  readonly ok: true;
  readonly data: TData;
}

/** Discriminated error result returned by a typed server action. */
export interface ActionErr<TError = string> {
  readonly ok: false;
  readonly error: TError;
  readonly status?: number;
  readonly issues?: ReadonlyArray<FormattedValidationIssue>;
}

/** Discriminated union returned by typed PRISM actions. */
export type ActionResult<TData, TError = string> =
  | ActionOk<TData>
  | ActionErr<TError>;

/** Construct a typed `{ ok: true, data }` action result. */
export function actionOk<TData>(data: TData): ActionOk<TData> {
  return { ok: true, data };
}

/** Construct a typed `{ ok: false, error, status?, issues? }` action result. */
export function actionErr<TError = string>(
  error: TError,
  status?: number,
  issues?: ReadonlyArray<FormattedValidationIssue>,
): ActionErr<TError> {
  const result: {
    ok: false;
    error: TError;
    status?: number;
    issues?: ReadonlyArray<FormattedValidationIssue>;
  } = { ok: false, error };
  if (status !== undefined) result.status = status;
  if (issues !== undefined) result.issues = issues;
  return result;
}

/** Type guard narrowing an `ActionResult` to its `ok: true` branch. */
export function isActionOk<TData, TError>(
  result: ActionResult<TData, TError> | undefined,
): result is ActionOk<TData> {
  return result !== undefined && result.ok === true;
}

/** Type guard narrowing an `ActionResult` to its `ok: false` branch. */
export function isActionErr<TData, TError>(
  result: ActionResult<TData, TError> | undefined,
): result is ActionErr<TError> {
  return result !== undefined && result.ok === false;
}

/** Raw arguments PRISM passes into a route `action`. */
export interface RawActionArgs {
  request: Request;
  params?: Record<string, string>;
}

/** Typed context received by a `defineAction` handler. */
export interface ActionContext<
  TParams = Record<string, string>,
  TInput = unknown,
> {
  request: Request;
  url: URL;
  params: TParams;
  input: TInput;
}

/** Phantom type brand carried by a `defineAction(...)` function. */
export interface DefinedActionMeta<TResult> {
  readonly [ACTION_BRAND]: {
    readonly result: TResult;
  };
}

/** Callable PRISM route action with inferred result type for `PageProps`. */
export type DefinedAction<TResult> = ((
  args: RawActionArgs,
) => Promise<TResult | Response>) &
  DefinedActionMeta<TResult> & {
    readonly __bextDefineAction: true;
  };

/** Validation error handler hook for `defineAction`. */
export type ActionValidationErrorHandler<TValErr = ActionErr<string> | Response> = (
  error: LoaderValidationError,
  raw: {
    request: Request;
    url: URL;
    params: Record<string, string>;
  },
) => TValErr | Promise<TValErr>;

/** Schema-validated `defineAction` specification object. */
export interface DefineActionSpec<
  TParams = Record<string, string>,
  TInput = unknown,
  TResult = unknown,
  TValErr = ActionErr<string>,
> {
  params?: StandardSchemaV1<any, TParams>;
  /** Validates JSON, FormData, or URL-encoded request body via Standard Schema. */
  input?: StandardSchemaV1<any, TInput>;
  /** Explicit FormData-first alias for `input`. */
  formData?: StandardSchemaV1<any, TInput>;
  handle: (ctx: ActionContext<TParams, TInput>) => TResult | Promise<TResult>;
  onValidationError?: ActionValidationErrorHandler<TValErr>;
}

/** Define a typed action (concise form). */
export function defineAction<TResult>(
  handle: (
    ctx: ActionContext<Record<string, string>, unknown>,
  ) => TResult | Promise<TResult>,
): DefinedAction<Exclude<Awaited<TResult>, Response>>;

/** Define a typed action with `params` and `input` schemas. */
export function defineAction<
  TParamsSchema extends StandardSchemaV1,
  TInputSchema extends StandardSchemaV1,
  TResult,
  TValErr = ActionErr<string>,
>(spec: {
  params: TParamsSchema;
  input: TInputSchema;
  formData?: undefined;
  handle: (
    ctx: ActionContext<
      StandardSchemaOutput<TParamsSchema>,
      StandardSchemaOutput<TInputSchema>
    >,
  ) => TResult | Promise<TResult>;
  onValidationError?: ActionValidationErrorHandler<TValErr>;
}): DefinedAction<
  Exclude<Awaited<TResult>, Response> | Exclude<Awaited<TValErr>, Response>
>;

/** Define a typed action with `params` and `formData` schemas. */
export function defineAction<
  TParamsSchema extends StandardSchemaV1,
  TFormSchema extends StandardSchemaV1,
  TResult,
  TValErr = ActionErr<string>,
>(spec: {
  params: TParamsSchema;
  input?: undefined;
  formData: TFormSchema;
  handle: (
    ctx: ActionContext<
      StandardSchemaOutput<TParamsSchema>,
      StandardSchemaOutput<TFormSchema>
    >,
  ) => TResult | Promise<TResult>;
  onValidationError?: ActionValidationErrorHandler<TValErr>;
}): DefinedAction<
  Exclude<Awaited<TResult>, Response> | Exclude<Awaited<TValErr>, Response>
>;

/** Define a typed action with an `input` schema (auto-parses JSON or FormData). */
export function defineAction<
  TInputSchema extends StandardSchemaV1,
  TResult,
  TValErr = ActionErr<string>,
>(spec: {
  params?: undefined;
  input: TInputSchema;
  formData?: undefined;
  handle: (
    ctx: ActionContext<Record<string, string>, StandardSchemaOutput<TInputSchema>>,
  ) => TResult | Promise<TResult>;
  onValidationError?: ActionValidationErrorHandler<TValErr>;
}): DefinedAction<
  Exclude<Awaited<TResult>, Response> | Exclude<Awaited<TValErr>, Response>
>;

/** Define a typed action with a `formData` schema. */
export function defineAction<
  TFormSchema extends StandardSchemaV1,
  TResult,
  TValErr = ActionErr<string>,
>(spec: {
  params?: undefined;
  input?: undefined;
  formData: TFormSchema;
  handle: (
    ctx: ActionContext<Record<string, string>, StandardSchemaOutput<TFormSchema>>,
  ) => TResult | Promise<TResult>;
  onValidationError?: ActionValidationErrorHandler<TValErr>;
}): DefinedAction<
  Exclude<Awaited<TResult>, Response> | Exclude<Awaited<TValErr>, Response>
>;

/** Define a typed action with a `params` schema only. */
export function defineAction<
  TParamsSchema extends StandardSchemaV1,
  TResult,
  TValErr = ActionErr<string>,
>(spec: {
  params: TParamsSchema;
  input?: undefined;
  formData?: undefined;
  handle: (
    ctx: ActionContext<StandardSchemaOutput<TParamsSchema>, unknown>,
  ) => TResult | Promise<TResult>;
  onValidationError?: ActionValidationErrorHandler<TValErr>;
}): DefinedAction<
  Exclude<Awaited<TResult>, Response> | Exclude<Awaited<TValErr>, Response>
>;

/** Define a typed action (object form without schemas). */
export function defineAction<TResult>(spec: {
  params?: undefined;
  input?: undefined;
  formData?: undefined;
  handle: (
    ctx: ActionContext<Record<string, string>, unknown>,
  ) => TResult | Promise<TResult>;
  onValidationError?: ActionValidationErrorHandler<any>;
}): DefinedAction<Exclude<Awaited<TResult>, Response>>;

export function defineAction(
  specOrFn:
    | ((ctx: ActionContext<any, any>) => unknown)
    | DefineActionSpec<any, any, any, any>,
): DefinedAction<any> {
  const spec: DefineActionSpec<any, any, any, any> =
    typeof specOrFn === "function" ? { handle: specOrFn } : specOrFn;

  const paramsSchema = spec.params;
  const bodySchema = spec.input ?? spec.formData;
  const preferFormData = spec.formData !== undefined && spec.input === undefined;
  const onValidationError = spec.onValidationError;

  const fail = async (
    err: LoaderValidationError,
    raw: { request: Request; url: URL; params: Record<string, string> },
  ): Promise<unknown> => {
    if (onValidationError) {
      return await onValidationError(err, raw);
    }
    return actionErr(err.message, err.status, err.issues);
  };

  const runner = async (args: RawActionArgs): Promise<unknown> => {
    const request = args.request;
    const url = safeParseUrl(request);
    const rawParams = args.params ?? {};

    let validatedParams: unknown = rawParams;
    if (paramsSchema) {
      const pRes = await validateStandardSchema(paramsSchema, rawParams);
      if (pRes.issues) {
        return await fail(
          new LoaderValidationError("params", formatStandardIssues(pRes.issues)),
          { request, url, params: rawParams },
        );
      }
      validatedParams = pRes.value;
    }

    let validatedInput: unknown = undefined;
    if (bodySchema) {
      const payload = await readActionPayload(request, preferFormData);
      if (!payload.ok) {
        return await fail(payload.error, { request, url, params: rawParams });
      }
      const iRes = await validateStandardSchema(bodySchema, payload.value);
      if (iRes.issues) {
        return await fail(
          new LoaderValidationError("input", formatStandardIssues(iRes.issues)),
          { request, url, params: rawParams },
        );
      }
      validatedInput = iRes.value;
    }

    return await spec.handle({
      request,
      url,
      params: validatedParams,
      input: validatedInput,
    });
  };

  const defined = runner as unknown as DefinedAction<any>;
  Object.defineProperty(defined, "__bextDefineAction", {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return defined;
}

// ─── Type Extractors & `PageProps<typeof loader, typeof action>` ────────────

/** Extract the resolved data type of a `defineLoader` or plain loader function (excluding `Response`). */
export type LoaderData<TLoader> = TLoader extends DefinedLoaderMeta<infer TData, any, any>
  ? Exclude<Awaited<TData>, Response>
  : TLoader extends (...args: any[]) => infer TReturn
    ? Exclude<Awaited<TReturn>, Response>
    : never;

/** Extract the validated route `params` type of a `defineLoader`. */
export type LoaderParams<TLoader> = TLoader extends DefinedLoaderMeta<any, infer TParams, any>
  ? TParams
  : Record<string, string>;

/** Extract the validated `searchParams` type of a `defineLoader`. */
export type LoaderSearchParams<TLoader> = TLoader extends DefinedLoaderMeta<
  any,
  any,
  infer TSearchParams
>
  ? TSearchParams
  : RawSearchParams;

/** Extract the resolved action result type of a `defineAction` or plain action function (excluding `Response`). */
export type ActionData<TAction> = [TAction] extends [never]
  ? undefined
  : TAction extends DefinedActionMeta<infer TResult>
    ? Exclude<Awaited<TResult>, Response>
    : TAction extends (...args: any[]) => infer TReturn
      ? Exclude<Awaited<TReturn>, Response>
      : never;

/**
 * Strongly-typed page component props derived directly from a route's `loader`
 * (and optional `action`).
 *
 * @example
 *   export const loader = defineLoader({
 *     params: s.object({ id: s.number({ int: true }) }),
 *     searchParams: s.object({ tab: s.optional(s.enum(["info", "activity"])) }),
 *     load: async ({ params, searchParams }) => ({
 *       id: params.id,
 *       tab: searchParams.tab ?? "info",
 *     }),
 *   });
 *
 *   export default function Page({ data, params, searchParams }: PageProps<typeof loader>) {
 *     return <h1>#{data.id} ({searchParams.tab ?? "info"})</h1>;
 *   }
 */
export type PageProps<TLoader = never, TAction = never> = ([TLoader] extends [never]
  ? {
      params: Record<string, string>;
      searchParams: RawSearchParams;
    }
  : {
      data: LoaderData<TLoader>;
      params: LoaderParams<TLoader>;
      searchParams: LoaderSearchParams<TLoader>;
    }) &
  ([TAction] extends [never]
    ? { actionData?: undefined }
    : { actionData?: ActionData<TAction> });
