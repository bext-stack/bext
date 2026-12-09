// cells.ts: authoring helpers for bext cells (plan/cells/00-design.md, 4.1-4.2).
//
// A cell bundle default-exports a map of class name -> definition built with
// `cell({...})`. `cell` is an identity function: it exists so the definition
// is typed (state, ctx, actions). The runtime contract lives in bext itself
// (crates/bext-cells, crates/bext-cells-v8); nothing here runs on the server
// except the identity call.
//
//   import { cell } from "@bext-stack/framework/cells";
//   export const SeatMap = cell({
//     migrations: ["CREATE TABLE holds (seat TEXT PRIMARY KEY, holder TEXT, expires_at INTEGER)"],
//     state: () => ({ version: 0 }),
//     authorize: (c, req) => req.caller.claims?.tenant === c.key.split(":")[0],
//     actions: { hold(c, args: { seat: string }) { ... } },
//   });
//   export default { SeatMap };
//
// The browser side is `@bext-stack/framework/cells/client`.

export type CallerKind = "anonymous" | "user" | "server" | "system";

/** Who is calling (design 7). `claims` were validated by the auth layer. */
export interface Caller {
  kind: CallerKind;
  id?: string | null;
  roles: string[];
  claims?: {
    tenant?: string;
    site?: string | null;
    role?: string;
    permissions?: string[];
    [k: string]: unknown;
  } | null;
}

export interface SqlResult<Row = Record<string, unknown>> {
  rows: Row[];
  columns: string[];
  changes: number;
  lastInsertRowid: number | null;
}

export interface CellSql {
  /** One statement. `_bext_*` tables, ATTACH, pragmas writes, BEGIN/COMMIT are refused. */
  exec<Row = Record<string, unknown>>(sql: string, ...params: unknown[]): SqlResult<Row>;
  all<Row = Record<string, unknown>>(sql: string, ...params: unknown[]): Row[];
  one<Row = Record<string, unknown>>(sql: string, ...params: unknown[]): Row | null;
}

export interface CellKv {
  get<T = unknown>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): boolean;
  list(prefix?: string, limit?: number): Array<{ key: string; value: unknown }>;
}

export interface CellSchedule {
  at(when: number | Date, action: string, args?: unknown): string;
  after(ms: number, action: string, args?: unknown): string;
  cancel(id: string): boolean;
  /** Live schedules of this cell, as stored (shape owned by the host). */
  list(): unknown[];
}

export interface CellConn<A = unknown> {
  readonly id: string;
  readonly caller: Caller;
  readonly attachment: A | null;
  /** `{t:"msg"}` to this socket, released when the turn commits. */
  send(data: unknown): void;
  /** At most 2 KiB of JSON, kept by bext with the socket; survives hibernation. */
  setAttachment(value: A): void;
  close(code?: number, reason?: string): void;
}

export interface UserErrorCtor {
  new (code: string, message: string, data?: unknown): Error & { code: string; data?: unknown };
}

/** The `c` of every turn (design 4.2). */
export interface Ctx<S = Record<string, unknown>> {
  readonly app: string;
  readonly class: string;
  readonly key: string;
  readonly id: string;
  readonly caller: Caller;
  state: S;
  readonly sql: CellSql;
  readonly kv: CellKv;
  readonly schedule: CellSchedule;
  readonly conns: ReadonlyArray<CellConn>;
  /** Fan out `{t:"event"}` after commit; returns the broadcast seq. */
  broadcast(event: string, data?: unknown, opts?: { except?: string[] }): number;
  sleep(): void;
  waitUntil(p: Promise<unknown>): void;
  readonly UserError: UserErrorCtor;
}

export interface AuthorizeRequest {
  kind: "action" | "connect";
  name?: string;
  caller: Caller;
}

export interface CellOptions {
  idleTimeoutMs?: number;
  actionTimeoutMs?: number;
  /** Skip `authorize` and allow every caller. Default false (deny by default). */
  public?: boolean;
  durability?: "local" | "replicated";
}

// Actions take `any` args on purpose: each action narrows its own type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Action<S> = (c: Ctx<S>, args: any) => unknown;

export interface CellDefinition<S, A extends Record<string, Action<S>>> {
  /** Append-only. Index = migration version. Applied once each, in order. */
  migrations?: string[];
  state?: () => S;
  options?: CellOptions;
  onStart?(c: Ctx<S>): void | Promise<void>;
  /**
   * Mandatory unless `options.public`. Only a truthy return allows. Runs for
   * actions and socket connects; alarm turns, `onStart` and `onSleep` run as
   * the `system` caller without it.
   */
  authorize?(c: Ctx<S>, req: AuthorizeRequest): unknown;
  actions: A;
  onConnect?(c: Ctx<S>, conn: CellConn): void | Promise<void>;
  onMessage?(c: Ctx<S>, conn: CellConn, data: unknown): void | Promise<void>;
  onClose?(c: Ctx<S>, conn: CellConn, info: { code: number; reason: string }): void | Promise<void>;
  onSleep?(c: Ctx<S>): void | Promise<void>;
}

/** Identity function that types a cell definition. */
export function cell<S, A extends Record<string, Action<S>>>(def: CellDefinition<S, A>): CellDefinition<S, A> {
  return def;
}
