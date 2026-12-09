// pg.ts: Postgres from PRISM isolates and on-host workers through bext's SDK
// (`/__bext/sdk/pg/{query,execute,transaction,tx/*}`).
//
// The DSN never reaches JavaScript: the server maps this app's identity to a
// pooled connection from the operator-owned BEXT_SDK_PG_URLS, and the app
// needs the `sdk:pg:raw` capability.
//
// Reads & caching:
//   import { pg } from "@bext-stack/framework/pg";
//   import { sql } from "@bext-stack/framework/sql";
//   const rows = await pg.all(
//     sql`SELECT id, name FROM lead WHERE "siteId" = ${siteId} LIMIT 50`,
//     { cache: { ttlSeconds: 30, tags: ["leads"], scope: siteId } },
//   );
//
// Interactive tenant-scoped write transactions (pinned to one pooled connection
// until COMMIT/ROLLBACK, with transaction-local `SELECT set_config(..., true)`):
//   import { pg, tenantContextFromRequest } from "@bext-stack/framework/pg";
//   const tenantCtx = await tenantContextFromRequest(req, (r) => authSession.read(r));
//   const created = await pg.withTenantTransaction(tenantCtx, async (tx) => {
//     const existing = await tx.queryOne(sql`SELECT id FROM lead WHERE email = ${email}`);
//     if (existing) return existing;
//     const inserted = await tx.queryOne(
//       sql`INSERT INTO lead (email) VALUES (${email}) RETURNING id`,
//     );
//     return inserted;
//   });
//
// Pooler safety: NEVER runs session-level `SET` on Postgres / Neon / PgBouncer.
// Tenant context is ALWAYS injected via transaction-local
// `SELECT set_config('app.tenant_id', $1, true)` (and optional `app.site_id`,
// `app.user_id`, `app.rls_mode` with `is_local = true`) inside `BEGIN`.
//
// Values: plain JSON, encoded server-side in the type Postgres infers for each
// placeholder (numbers or numeric strings for ints, ISO strings or Date for
// timestamps, objects for json/jsonb, Uint8Array for bytea). Arrays: the sql
// tag expands `${ids}` into an IN-list; bind a Postgres array (`text[]`,
// `= ANY(...)`) as one value with `${sql.param(ids)}`. Results: int8 beyond 2^53
// and numeric come back as strings, timestamptz as ISO strings with `Z`, bytea
// as base64.

import { sdkWireHeaders } from "./sdk";
import { POSTGRES_DIALECT, SQL_QUERY, type SqlQuery } from "./sql";

export interface PgColumn {
  name: string;
  type: string;
}

export interface PgResult<T = Record<string, unknown>> {
  columns: PgColumn[];
  rows: T[];
  /** Rows affected (INSERT/UPDATE/DELETE) or returned (SELECT). */
  rowCount: number;
}

export interface PgOptions {
  /** Refuse results larger than this (server default 10 000, cap 100 000). */
  maxRows?: number;
  /** Server-side time limit in ms (default 15 000, cap 120 000). */
  timeoutMs?: number;
}

export interface PgCacheOptions {
  /** Cache freshness window in seconds (must be > 0 to enable caching). */
  ttlSeconds: number;
  /** Optional invalidation tags for `revalidateTag()`. */
  tags?: string[];
  /** Optional explicit cache key; defaults to `[sql, params, maxRows]`. */
  key?: string;
  /** Optional tenant/host scope discriminator folded into the cache key. */
  scope?: string;
}

export interface PgReadOptions extends PgOptions {
  /**
   * Opt-in read-through cache for hot, idempotent read queries.
   * Uses the process-wide `__bextCacheGet`/`__bextCacheSet` bridge in PRISM
   * isolates (or a bounded per-client TTL Map fallback outside isolates).
   * Never used for `execute()` or inside interactive transactions.
   */
  cache?: PgCacheOptions;
}

export interface PgClientOptions {
  /** App id whose DSN to use; defaults to the runtime identity. */
  appId?: string;
  /** SDK base URL (default `http://127.0.0.1/__bext/sdk`). */
  base?: string;
}

export type PgStatement = SqlQuery | { text: string; params?: unknown[] };

export type PgRlsMode = "enforced" | "strict";

export type PgIsolationLevel = "read_committed" | "repeatable_read" | "serializable";

const VERIFIED_TENANT_BRAND: unique symbol = Symbol.for("bext.pg.verifiedTenantContext") as never;
const SAVEPOINT_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/;
const MAX_CONTEXT_FIELD_LEN = 256;
const PG_CACHE_ENVELOPE = "__bextPgCache";
const LOCAL_CACHE_MAX_ENTRIES = 512;

/**
 * Payload returned by a cryptographic session verifier (e.g. `createSession.read`
 * or `createOidcClient.readSession` or a verified JWT middleware).
 */
export interface VerifiedSessionPayload {
  tenantId?: string | null;
  tenant_id?: string | null;
  siteId?: string | null;
  site_id?: string | null;
  userId?: string | null;
  user_id?: string | null;
  sub?: string | null;
  rlsMode?: PgRlsMode;
  /** Optional UNIX epoch expiry in seconds; rejected fail-closed if <= now. */
  exp?: number;
  /** Explicit expiry flag; rejected fail-closed if true. */
  expired?: boolean;
}

/**
 * A verified session object explicitly marked `verified: true` by the auth
 * layer. Plain unverified objects (such as raw request bodies or headers) lack
 * `verified: true` and are rejected fail-closed.
 */
export interface VerifiedTenantSession extends VerifiedSessionPayload {
  readonly verified: true;
}

/**
 * Branded, validated tenant context derived from a verified session.
 * Construct ONLY via `verifyTenantContext` / `tenantContextFromSession` /
 * `tenantContextFromRequest`.
 */
export interface VerifiedTenantContext {
  readonly [VERIFIED_TENANT_BRAND]: true;
  readonly tenantId: string;
  readonly siteId?: string;
  readonly userId?: string;
  readonly rlsMode?: PgRlsMode;
  readonly source: "session" | "request-verifier";
}

export interface PgTransactionOptions extends PgOptions {
  /**
   * Verified tenant context injected transaction-locally via
   * `SELECT set_config('app.tenant_id', $1, true)` inside `BEGIN`.
   * Required for write transactions unless `allowUntenantedWrite: true` is set.
   */
  tenantContext?: VerifiedTenantContext | VerifiedTenantSession;
  /**
   * Explicit escape hatch for platform-level maintenance transactions without a
   * tenant context. Defaults to `false` (fail-closed).
   */
  allowUntenantedWrite?: boolean;
  /** Open the transaction `READ ONLY` (Postgres rejects writes with 25006). */
  readOnly?: boolean;
  /** Optional Postgres transaction isolation level. */
  isolationLevel?: PgIsolationLevel;
  /** Idle TTL between statements on the pinned connection (default 15 000 ms, cap 30 000 ms). */
  idleTimeoutMs?: number;
  /** Hard max duration for the pinned connection (default 30 000 ms, cap 60 000 ms). */
  maxDurationMs?: number;
}

export interface PgBatchTransactionOptions extends PgOptions {
  /** Optional verified tenant context for single-request batch transactions. */
  tenantContext?: VerifiedTenantContext | VerifiedTenantSession;
}

export interface PgTransaction {
  readonly txId: string;
  readonly tenantContext: VerifiedTenantContext | null;
  query<T = Record<string, unknown>>(stmt: PgStatement, opts?: PgOptions): Promise<PgResult<T>>;
  all<T = Record<string, unknown>>(stmt: PgStatement, opts?: PgOptions): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(stmt: PgStatement, opts?: PgOptions): Promise<T | null>;
  one<T = Record<string, unknown>>(stmt: PgStatement, opts?: PgOptions): Promise<T | null>;
  execute(stmt: PgStatement, opts?: PgOptions): Promise<number>;
  /**
   * Execute `fn` inside a nested Postgres `SAVEPOINT`. On error, rolls back to
   * the savepoint and rethrows without aborting the outer transaction.
   */
  savepoint<R>(name: string, fn: (tx: PgTransaction) => Promise<R>): Promise<R>;
}

export class PgError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** SQLSTATE when the database raised it, e.g. "23505". */
    readonly code?: string,
  ) {
    super(message);
    this.name = "PgError";
  }
}

function readEnv(key: string): string | undefined {
  const g = globalThis as {
    __env?: (k: string) => string | null | undefined;
    process?: { env?: Record<string, string | undefined> };
  };
  return (typeof g.__env === "function" ? g.__env(key) : undefined) || g.process?.env?.[key] || undefined;
}

function toWire(value: unknown): unknown {
  if (value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Uint8Array) {
    const CHUNK = 30_000;
    let b64 = "";
    for (let i = 0; i < value.length; i += CHUNK) {
      const slice = value.subarray(i, Math.min(i + CHUNK, value.length));
      let s = "";
      for (let j = 0; j < slice.length; j++) s += String.fromCharCode(slice[j]);
      b64 += btoa(s);
    }
    return { $bytes: b64 };
  }
  if (value instanceof ArrayBuffer) return toWire(new Uint8Array(value));
  if (Array.isArray(value)) return value.map(toWire);
  return value;
}

function compile(stmt: PgStatement): { sql: string; params: unknown[] } {
  if (stmt && typeof stmt === "object" && (stmt as unknown as Record<symbol, unknown>)[SQL_QUERY] === true) {
    const { text, params } = (stmt as SqlQuery).compile(POSTGRES_DIALECT);
    return { sql: text, params: params.map(toWire) };
  }
  const plain = stmt as { text: string; params?: unknown[] };
  return { sql: plain.text, params: (plain.params ?? []).map(toWire) };
}

function stripLeadingSqlTrivia(input: string): string {
  let s = input;
  for (;;) {
    s = s.trimStart();
    if (s.startsWith("--")) {
      const nl = s.indexOf("\n");
      s = nl < 0 ? "" : s.slice(nl + 1);
      continue;
    }
    if (s.startsWith("/*")) {
      const end = s.indexOf("*/", 2);
      s = end < 0 ? "" : s.slice(end + 2);
      continue;
    }
    return s;
  }
}

function assertNotSessionSet(sqlText: string): void {
  const s = stripLeadingSqlTrivia(sqlText);
  const tokens = s.split(/\s+/);
  const first = (tokens[0] ?? "").toUpperCase();
  if (first === "RESET") {
    throw new PgError(
      "Session-level RESET is forbidden on pooled Postgres connections; use transaction-local set_config(..., true)",
      400,
      "0A000",
    );
  }
  if (first === "SET") {
    const second = (tokens[1] ?? "").toUpperCase();
    if (second !== "LOCAL" && second !== "TRANSACTION" && second !== "CONSTRAINTS") {
      throw new PgError(
        "Session-level SET is forbidden on pooled Postgres connections; use transaction-local SELECT set_config(..., true)",
        400,
        "0A000",
      );
    }
  }
}

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x7f) return true;
  }
  return false;
}

function validateContextString(field: string, value: unknown, required: true): string;
function validateContextString(field: string, value: unknown, required: false): string | undefined;
function validateContextString(field: string, value: unknown, required: boolean): string | undefined {
  if (value === undefined || value === null) {
    if (required) {
      throw new PgError(`Verified tenant context requires a non-empty ${field}`, 400, "28000");
    }
    return undefined;
  }
  if (typeof value !== "string") {
    throw new PgError(`Tenant context ${field} must be a string`, 400, "28000");
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new PgError(`Tenant context ${field} must not be empty`, 400, "28000");
  }
  if (trimmed.length > MAX_CONTEXT_FIELD_LEN) {
    throw new PgError(`Tenant context ${field} exceeds ${MAX_CONTEXT_FIELD_LEN} characters`, 400, "28000");
  }
  if (hasControlChars(trimmed)) {
    throw new PgError(`Tenant context ${field} must not contain control characters`, 400, "28000");
  }
  return trimmed;
}

function validateRlsMode(mode: unknown): PgRlsMode | undefined {
  if (mode === undefined || mode === null) return undefined;
  if (mode === "enforced" || mode === "strict") return mode;
  throw new PgError(
    `Invalid tenant context rlsMode "${String(mode)}": expected "enforced" or "strict"`,
    400,
    "28000",
  );
}

function isDisallowedCarrier(v: unknown): boolean {
  if (typeof Headers !== "undefined" && v instanceof Headers) return true;
  if (typeof Request !== "undefined" && v instanceof Request) return true;
  if (typeof URLSearchParams !== "undefined" && v instanceof URLSearchParams) return true;
  if (typeof FormData !== "undefined" && v instanceof FormData) return true;
  return Array.isArray(v);
}

function checkSessionNotExpired(session: VerifiedSessionPayload): void {
  if (session.expired === true) {
    throw new PgError("Verified session has expired", 401, "28000");
  }
  if (typeof session.exp === "number" && Number.isFinite(session.exp)) {
    const nowSecs = Math.floor(Date.now() / 1000);
    if (session.exp <= nowSecs) {
      throw new PgError("Verified session has expired", 401, "28000");
    }
  }
}

function freezeTenantContext(
  payload: VerifiedSessionPayload,
  source: "session" | "request-verifier",
  rlsModeOverride?: PgRlsMode,
): VerifiedTenantContext {
  checkSessionNotExpired(payload);
  const tenantId = validateContextString("tenantId", payload.tenantId ?? payload.tenant_id, true);
  const siteId = validateContextString("siteId", payload.siteId ?? payload.site_id, false);
  const userId = validateContextString("userId", payload.userId ?? payload.user_id ?? payload.sub, false);
  const rlsMode = validateRlsMode(rlsModeOverride ?? payload.rlsMode);

  const ctx: VerifiedTenantContext = {
    [VERIFIED_TENANT_BRAND]: true,
    tenantId,
    ...(siteId !== undefined ? { siteId } : {}),
    ...(userId !== undefined ? { userId } : {}),
    ...(rlsMode !== undefined ? { rlsMode } : {}),
    source,
  };
  return Object.freeze(ctx);
}

/** Structural + brand check for a `VerifiedTenantContext`. */
export function isVerifiedTenantContext(value: unknown): value is VerifiedTenantContext {
  if (!value || typeof value !== "object" || isDisallowedCarrier(value)) return false;
  const candidate = value as Partial<VerifiedTenantContext>;
  if (candidate[VERIFIED_TENANT_BRAND] !== true) return false;
  if (typeof candidate.tenantId !== "string" || !candidate.tenantId.trim()) return false;
  if (candidate.tenantId.length > MAX_CONTEXT_FIELD_LEN || hasControlChars(candidate.tenantId)) return false;
  return true;
}

/**
 * Validate and brand a verified session object into a `VerifiedTenantContext`.
 * Rejects unverified objects (missing `verified: true`), raw Request/Headers,
 * expired sessions, and empty/invalid `tenantId` fail-closed.
 */
export function verifyTenantContext(
  session: VerifiedTenantContext | VerifiedTenantSession | null | undefined,
  opts?: { rlsMode?: PgRlsMode },
): VerifiedTenantContext {
  if (!session || typeof session !== "object" || isDisallowedCarrier(session)) {
    throw new PgError(
      "Tenant transaction requires a verified session or VerifiedTenantContext",
      401,
      "28000",
    );
  }
  if (isVerifiedTenantContext(session)) {
    return freezeTenantContext(session, session.source, opts?.rlsMode);
  }
  const candidate = session as Partial<VerifiedTenantSession>;
  if (candidate.verified !== true) {
    throw new PgError(
      "Unverified session rejected: pass a VerifiedTenantContext (from tenantContextFromRequest / verifyTenantContext) or a verified session with verified: true",
      401,
      "28000",
    );
  }
  return freezeTenantContext(candidate, "session", opts?.rlsMode);
}

/** Alias of `verifyTenantContext` for session-first call sites. */
export const tenantContextFromSession = verifyTenantContext;

/**
 * Derive a `VerifiedTenantContext` from an incoming `Request` using an explicit
 * cryptographic session verifier (e.g. `createSession.read` or `oidc.readSession`).
 * Never reads raw client headers (`x-tenant-id`, etc.) or unverified request bodies.
 */
export async function tenantContextFromRequest(
  request: Request,
  verifier: (request: Request) => VerifiedSessionPayload | null | undefined | Promise<VerifiedSessionPayload | null | undefined>,
  opts?: { rlsMode?: PgRlsMode },
): Promise<VerifiedTenantContext> {
  if (!request || typeof request !== "object") {
    throw new PgError("tenantContextFromRequest requires a valid Request", 400, "28000");
  }
  if (typeof verifier !== "function") {
    throw new PgError("tenantContextFromRequest requires a cryptographic session verifier function", 400, "28000");
  }
  const verified = await verifier(request);
  if (!verified || typeof verified !== "object" || isDisallowedCarrier(verified)) {
    throw new PgError("Unauthenticated or unverified session for tenant transaction", 401, "28000");
  }
  return freezeTenantContext(verified, "request-verifier", opts?.rlsMode);
}

/**
 * Build the transaction-local `SELECT set_config(..., $n, true)` statement for
 * a `VerifiedTenantContext`. Always uses `is_local = true` and bound parameters,
 * never session-level `SET`.
 */
export function buildTenantContextStatement(ctx: VerifiedTenantContext): { text: string; params: string[] } {
  if (!isVerifiedTenantContext(ctx)) {
    throw new PgError("buildTenantContextStatement requires a VerifiedTenantContext", 400, "28000");
  }
  const exprs: string[] = [];
  const params: string[] = [];
  params.push(ctx.tenantId);
  exprs.push(`set_config('app.tenant_id', $${params.length}, true)`);
  if (ctx.siteId !== undefined) {
    params.push(ctx.siteId);
    exprs.push(`set_config('app.site_id', $${params.length}, true)`);
  }
  if (ctx.userId !== undefined) {
    params.push(ctx.userId);
    exprs.push(`set_config('app.user_id', $${params.length}, true)`);
  }
  if (ctx.rlsMode !== undefined) {
    params.push(ctx.rlsMode);
    exprs.push(`set_config('app.rls_mode', $${params.length}, true)`);
  }
  return { text: `SELECT ${exprs.join(", ")}`, params };
}

function serializeTenantContextForWire(ctx: VerifiedTenantContext): Record<string, string> {
  const out: Record<string, string> = { tenantId: ctx.tenantId };
  if (ctx.siteId !== undefined) out.siteId = ctx.siteId;
  if (ctx.userId !== undefined) out.userId = ctx.userId;
  if (ctx.rlsMode !== undefined) out.rlsMode = ctx.rlsMode;
  return out;
}

// ---------------------------------------------------------------------------
// Hot read cache helpers (process-wide PRISM bridge + bounded local fallback)

function fnv1a32(s: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

interface LocalCacheEntry {
  expiresAt: number;
  value: PgResult<any>;
}

function clonePgResult<T>(value: PgResult<T>): PgResult<T> {
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch {
      /* fall back to JSON clone */
    }
  }
  return JSON.parse(JSON.stringify(value)) as PgResult<T>;
}

function readHostCache<T>(keyStr: string, site: string): PgResult<T> | null {
  const g = globalThis as unknown as {
    __bextCacheGet?: (hi: number, lo: number, site?: string) => string | null;
  };
  if (typeof g.__bextCacheGet !== "function") return null;
  const hi = fnv1a32(keyStr, 0x811c9dc5);
  const lo = fnv1a32(keyStr, 0x9e3779b9);
  try {
    const raw = g.__bextCacheGet(hi, lo, site);
    if (raw == null) return null;
    const entry = JSON.parse(raw) as { [PG_CACHE_ENVELOPE]?: number; k?: unknown; v?: PgResult<T> } | null;
    if (entry && entry[PG_CACHE_ENVELOPE] === 1 && entry.k === keyStr && entry.v) {
      return entry.v;
    }
  } catch {
    /* ignore corrupt cache entry */
  }
  return null;
}

function writeHostCache<T>(
  keyStr: string,
  value: PgResult<T>,
  ttlMs: number,
  tags: string[],
  startedAt: number,
  site: string,
): boolean {
  const g = globalThis as unknown as {
    __bextCacheSet?: (
      hi: number,
      lo: number,
      json: string,
      ttlMs: number,
      tagsJson: string,
      startedAt?: number,
      site?: string,
    ) => void;
  };
  if (typeof g.__bextCacheSet !== "function") return false;
  const hi = fnv1a32(keyStr, 0x811c9dc5);
  const lo = fnv1a32(keyStr, 0x9e3779b9);
  try {
    g.__bextCacheSet(
      hi,
      lo,
      JSON.stringify({ [PG_CACHE_ENVELOPE]: 1, k: keyStr, v: value }),
      ttlMs,
      JSON.stringify(tags),
      startedAt,
      site,
    );
    return true;
  } catch {
    return false;
  }
}

export interface PgClient {
  query<T = Record<string, unknown>>(stmt: PgStatement, opts?: PgReadOptions): Promise<PgResult<T>>;
  all<T = Record<string, unknown>>(stmt: PgStatement, opts?: PgReadOptions): Promise<T[]>;
  one<T = Record<string, unknown>>(stmt: PgStatement, opts?: PgReadOptions): Promise<T | null>;
  execute(stmt: PgStatement, opts?: PgOptions): Promise<number>;
  /**
   * Interactive multi-statement transaction pinned to one pooled connection
   * until COMMIT/ROLLBACK, with automatic ROLLBACK on thrown error or timeout.
   * Requires a verified `tenantContext` or explicit `allowUntenantedWrite: true`
   * (or `readOnly: true`).
   */
  transaction<R>(fn: (tx: PgTransaction) => Promise<R>, opts: PgTransactionOptions): Promise<R>;
  /** All-or-nothing batch: statements run in order on one connection in a single request. */
  transaction(stmts: PgStatement[], opts?: PgBatchTransactionOptions): Promise<PgResult[]>;
  /**
   * Convenience wrapper for tenant-scoped interactive write transactions.
   * Validates the verified session fail-closed and injects transaction-local
   * `SELECT set_config('app.tenant_id', $1, true)` inside `BEGIN`.
   */
  withTenantTransaction<R>(
    session: VerifiedTenantContext | VerifiedTenantSession,
    fn: (tx: PgTransaction) => Promise<R>,
    opts?: Omit<PgTransactionOptions, "tenantContext" | "allowUntenantedWrite"> & { rlsMode?: PgRlsMode },
  ): Promise<R>;
}

export function pgClient(options: PgClientOptions = {}): PgClient {
  const base = options.base ?? "http://127.0.0.1/__bext/sdk";
  const appId = () =>
    options.appId || readEnv("__BEXT_SITE") || readEnv("__BEXT_SDK_CALLER_SITE") || readEnv("BEXT_APP_ID") || "default";
  const localReadCache = new Map<string, LocalCacheEntry>();

  async function call(path: string, body: Record<string, unknown>, opts?: PgOptions): Promise<any> {
    const id = appId();
    const timeoutMs = Math.min(opts?.timeoutMs ?? 15_000, 120_000);
    const payloadJson = JSON.stringify({ ...body, maxRows: opts?.maxRows, timeoutMs });

    // RUN-06: Prefer the direct in-process / master-RPC bridge when talking to
    // the local platform SDK (zero HTTP loopback, zero second V8 pool slot).
    // Falls through cleanly to HTTP when options.base is customized or when
    // __bextSdkPg is absent / returns null (e.g. standalone Bun tests).
    if (!options.base) {
      const g = globalThis as {
        __bextSdkPg?: (
          op: string,
          bodyJson: string,
          appId?: string,
          rawObject?: boolean,
        ) =>
          | string
          | Record<string, unknown>
          | Promise<string | Record<string, unknown> | null>
          | null
          | undefined;
      };
      if (typeof g.__bextSdkPg === "function") {
        const directRaw = await g.__bextSdkPg(path, payloadJson, id, true);
        if (directRaw != null) {
          const env = typeof directRaw === "string" ? JSON.parse(directRaw) : directRaw;
          const status = typeof env?.status === "number" ? env.status : 500;
          let json: any = {};
          if (env && "data" in env && env.data !== undefined) {
            json = env.data;
          } else if (env?.body && typeof env.body === "object") {
            json = env.body;
          } else {
            const text = typeof env?.body === "string" ? env.body : "";
            try {
              json = text ? JSON.parse(text) : {};
            } catch {
              throw new PgError(`Postgres SDK ${path}: HTTP ${status}, non-JSON body`, status);
            }
          }
          if (status < 200 || status >= 300) {
            const message = String(json?.error ?? `HTTP ${status}`);
            throw new PgError(message, status, /SQLSTATE (\w{5})/.exec(message)?.[1]);
          }
          return json;
        }
      }
    }

    const ctl = new AbortController();
    // The server enforces the limit; the client margin covers the round trip.
    const timer = setTimeout(() => ctl.abort(), timeoutMs + 5_000);
    let res: Response;
    try {
      res = await fetch(`${base}/pg/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "x-bext-app-id": id,
          ...sdkWireHeaders(id),
        },
        body: payloadJson,
        signal: ctl.signal,
      });
    } catch (error) {
      const aborted = (error as { name?: string } | null)?.name === "AbortError";
      throw new PgError(aborted ? `Postgres SDK ${path} timed out` : `Postgres SDK ${path}: ${String(error)}`, 0);
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let json: any = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new PgError(`Postgres SDK ${path}: HTTP ${res.status}, non-JSON body`, res.status);
    }
    if (!res.ok) {
      const message = String(json?.error ?? `HTTP ${res.status}`);
      throw new PgError(message, res.status, /SQLSTATE (\w{5})/.exec(message)?.[1]);
    }
    return json;
  }

  function readLocalCache<T>(keyStr: string): PgResult<T> | null {
    const entry = localReadCache.get(keyStr);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      localReadCache.delete(keyStr);
      return null;
    }
    return clonePgResult(entry.value as PgResult<T>);
  }

  function writeLocalCache<T>(keyStr: string, value: PgResult<T>, ttlMs: number): void {
    const now = Date.now();
    if (localReadCache.size >= LOCAL_CACHE_MAX_ENTRIES) {
      for (const [k, v] of localReadCache) {
        if (now >= v.expiresAt) localReadCache.delete(k);
      }
      if (localReadCache.size >= LOCAL_CACHE_MAX_ENTRIES) {
        const oldestKey = localReadCache.keys().next().value;
        if (oldestKey !== undefined) localReadCache.delete(oldestKey);
      }
    }
    localReadCache.set(keyStr, { expiresAt: now + ttlMs, value: clonePgResult(value) });
  }

  async function runInteractiveTransaction<R>(
    fn: (tx: PgTransaction) => Promise<R>,
    opts: PgTransactionOptions,
  ): Promise<R> {
    if (typeof fn !== "function") {
      throw new PgError("Interactive transaction requires a callback function", 400, "22023");
    }

    // Fail-closed validation BEFORE opening any DB connection or transaction.
    let verifiedCtx: VerifiedTenantContext | null = null;
    if (opts?.tenantContext !== undefined && opts?.tenantContext !== null) {
      verifiedCtx = verifyTenantContext(opts.tenantContext);
    } else if (opts?.allowUntenantedWrite !== true && opts?.readOnly !== true) {
      throw new PgError(
        "Interactive Postgres transaction requires a verified tenantContext (use pg.withTenantTransaction(session, fn) or pass { tenantContext }) or explicit { allowUntenantedWrite: true }",
        400,
        "28000",
      );
    }

    const beginBody: Record<string, unknown> = {};
    if (verifiedCtx) {
      beginBody.tenantContext = serializeTenantContextForWire(verifiedCtx);
    }
    if (opts?.allowUntenantedWrite === true) {
      beginBody.allowUntenantedWrite = true;
    }
    if (opts?.readOnly === true) {
      beginBody.readOnly = true;
    }
    if (opts?.isolationLevel !== undefined) {
      beginBody.isolationLevel = opts.isolationLevel;
    }
    if (opts?.idleTimeoutMs !== undefined) {
      beginBody.idleTimeoutMs = opts.idleTimeoutMs;
    }
    if (opts?.maxDurationMs !== undefined) {
      beginBody.maxDurationMs = opts.maxDurationMs;
    }

    const beginRes = await call("tx/begin", beginBody, opts);
    const txId = typeof beginRes?.txId === "string" && beginRes.txId.length > 0 ? beginRes.txId : "";
    if (!txId) {
      throw new PgError("Postgres SDK tx/begin returned no txId", 500);
    }

    let closed = false;
    const assertOpen = () => {
      if (closed) {
        throw new PgError("Postgres interactive transaction is already closed", 400, "25P01");
      }
    };

    const runTxStmt = async <T = Record<string, unknown>>(
      endpoint: "tx/query" | "tx/execute",
      stmt: PgStatement,
      stmtOpts?: PgOptions,
    ): Promise<PgResult<T>> => {
      assertOpen();
      const compiled = compile(stmt);
      assertNotSessionSet(compiled.sql);
      return call(endpoint, { txId, ...compiled }, stmtOpts ?? opts);
    };

    const tx: PgTransaction = {
      txId,
      tenantContext: verifiedCtx,
      query: (stmt, stmtOpts) => runTxStmt("tx/query", stmt, stmtOpts),
      all: async (stmt, stmtOpts) => (await runTxStmt("tx/query", stmt, stmtOpts)).rows as any,
      queryOne: async (stmt, stmtOpts) => ((await runTxStmt("tx/query", stmt, stmtOpts)).rows[0] ?? null) as any,
      one: async (stmt, stmtOpts) => ((await runTxStmt("tx/query", stmt, stmtOpts)).rows[0] ?? null) as any,
      execute: async (stmt, stmtOpts) => (await runTxStmt("tx/execute", stmt, stmtOpts)).rowCount ?? 0,
      savepoint: async <SR>(name: string, spFn: (innerTx: PgTransaction) => Promise<SR>): Promise<SR> => {
        assertOpen();
        if (typeof name !== "string" || !SAVEPOINT_NAME_RE.test(name)) {
          throw new PgError(
            `Invalid savepoint name "${String(name)}": must match /^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/`,
            400,
            "42602",
          );
        }
        await runTxStmt("tx/execute", { text: `SAVEPOINT "${name}"`, params: [] });
        try {
          const out = await spFn(tx);
          if (!closed) {
            await runTxStmt("tx/execute", { text: `RELEASE SAVEPOINT "${name}"`, params: [] });
          }
          return out;
        } catch (spErr) {
          if (!closed) {
            try {
              await runTxStmt("tx/execute", { text: `ROLLBACK TO SAVEPOINT "${name}"`, params: [] });
              await runTxStmt("tx/execute", { text: `RELEASE SAVEPOINT "${name}"`, params: [] });
            } catch {
              /* If rollback-to-savepoint fails (e.g. tx expired), outer handler rolls back */
            }
          }
          throw spErr;
        }
      },
    };

    try {
      // If the server did not already apply tenant context atomically during
      // tx/begin (e.g. custom/legacy transport), inject transaction-local
      // `SELECT set_config('app.tenant_id', $1, true)` as the first statement.
      if (verifiedCtx && beginRes?.tenantContextApplied !== true) {
        const cfgStmt = buildTenantContextStatement(verifiedCtx);
        await runTxStmt("tx/query", cfgStmt);
      }
      const result = await fn(tx);
      closed = true;
      await call("tx/commit", { txId }, opts);
      return result;
    } catch (error) {
      closed = true;
      try {
        await call("tx/rollback", { txId }, { timeoutMs: 5_000 });
      } catch {
        /* Preserve the original error; server reaper cleans up if rollback request fails */
      }
      throw error;
    }
  }

  async function runTransaction(
    fnOrStmts: ((tx: PgTransaction) => Promise<any>) | PgStatement[],
    opts?: PgTransactionOptions | PgBatchTransactionOptions,
  ): Promise<any> {
    if (typeof fnOrStmts === "function") {
      return runInteractiveTransaction(fnOrStmts, (opts ?? {}) as PgTransactionOptions);
    }
    if (!Array.isArray(fnOrStmts)) {
      throw new PgError("pg.transaction expects a callback function or an array of statements", 400, "22023");
    }
    const batchOpts = opts as PgBatchTransactionOptions | undefined;
    const body: Record<string, unknown> = {
      statements: fnOrStmts.map((s) => {
        const compiled = compile(s);
        assertNotSessionSet(compiled.sql);
        return compiled;
      }),
    };
    if (batchOpts?.tenantContext !== undefined && batchOpts?.tenantContext !== null) {
      const verified = verifyTenantContext(batchOpts.tenantContext);
      body.tenantContext = serializeTenantContextForWire(verified);
    }
    return (await call("transaction", body, opts)).results ?? [];
  }

  const client: PgClient = {
    query: async <T = Record<string, unknown>>(stmt: PgStatement, opts?: PgReadOptions): Promise<PgResult<T>> => {
      const compiled = compile(stmt);
      assertNotSessionSet(compiled.sql);
      const cache = opts?.cache;
      if (cache && cache.ttlSeconds > 0) {
        const ttlMs = Math.floor(cache.ttlSeconds * 1000);
        const site = readEnv("__BEXT_SITE") || appId();
        const startedAt = Date.now();
        const keyStr =
          "pg:" +
          JSON.stringify([
            appId(),
            cache.scope ?? "",
            cache.key ?? [compiled.sql, compiled.params, opts?.maxRows ?? null],
          ]);
        const hostHit = readHostCache<T>(keyStr, site);
        if (hostHit) return hostHit;
        const localHit = readLocalCache<T>(keyStr);
        if (localHit) return localHit;
        const fresh: PgResult<T> = await call("query", compiled, opts);
        if (!writeHostCache(keyStr, fresh, ttlMs, cache.tags ?? [], startedAt, site)) {
          writeLocalCache(keyStr, fresh, ttlMs);
        }
        return fresh;
      }
      return call("query", compiled, opts);
    },
    all: async (stmt, opts) => (await client.query(stmt, opts)).rows as any,
    one: async (stmt, opts) => ((await client.query(stmt, opts)).rows[0] ?? null) as any,
    execute: async (stmt, opts) => {
      const compiled = compile(stmt);
      assertNotSessionSet(compiled.sql);
      return (await call("execute", compiled, opts)).rowCount ?? 0;
    },
    transaction: runTransaction as PgClient["transaction"],
    withTenantTransaction: async (session, fn, opts) => {
      const verified = verifyTenantContext(session, { rlsMode: opts?.rlsMode });
      return runInteractiveTransaction(fn, {
        ...opts,
        tenantContext: verified,
      });
    },
  };
  return client;
}

/** Client bound to the runtime's own app identity. */
export const pg: PgClient = pgClient();
