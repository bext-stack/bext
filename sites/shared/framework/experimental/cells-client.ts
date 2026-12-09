// cells-client.ts: browser client for bext cells (plan/cells/00-design.md 4.3, 6).
//
//   import { cellClient, callCell } from "@bext-stack/framework/cells/client";
//   const seats = cellClient("SeatMap", `${tenantId}:${eventId}`);  // WS, opened lazily
//   await seats.action("hold", { seat: "14B", ttlMs: 480_000 });
//   const off = seats.on("held", (data) => render(data));
//   seats.close();
//
//   // One-shot HTTP, no socket:
//   await callCell("SeatMap", key, "hold", { seat: "14B" });
//
// Same-origin only: bext resolves the app from the Host and refuses a foreign
// Origin, so a page can only reach its own app's cells. The session cookie
// (or `bearer`) identifies the caller; the class's `authorize` decides.
//
// Wire frames are bext_cells::protocol::{ClientFrame, ServerFrame}; keep this
// file in step with crates/bext-cells/src/protocol.rs.

export interface CellErrorBody {
  code: string;
  message: string;
  data?: unknown;
  retryable: boolean;
  /** True when `code` comes from `c.UserError` in the cell. */
  user: boolean;
}

/** Error thrown by `action` / `callCell`. */
export class CellCallError extends Error {
  readonly code: string;
  readonly data: unknown;
  readonly retryable: boolean;
  readonly user: boolean;
  readonly status: number | null;
  constructor(body: CellErrorBody, status: number | null = null) {
    super(body.message || body.code);
    this.name = "CellCallError";
    this.code = body.code;
    this.data = body.data ?? null;
    this.retryable = !!body.retryable;
    this.user = !!body.user;
    this.status = status;
  }
}

/** WebSocket close codes (design 6.2). */
export const CLOSE = {
  NORMAL: 1000,
  GOING_AWAY: 1001,
  BAD_FRAME: 4400,
  UNAUTHORIZED: 4401,
  FORBIDDEN: 4403,
  UNKNOWN_CLASS: 4404,
  MOVED: 4409,
  TOO_LARGE: 4413,
  OVERLOADED: 4429,
} as const;

/** Close codes after which reconnecting cannot help. */
const FATAL = new Set<number>([CLOSE.BAD_FRAME, CLOSE.UNAUTHORIZED, CLOSE.FORBIDDEN, CLOSE.UNKNOWN_CLASS, CLOSE.TOO_LARGE]);

function cellPath(cls: string, key: string): string {
  return `/__bext/cells/${encodeURIComponent(cls)}/${encodeURIComponent(key)}`;
}

export interface CallOptions {
  /** Origin to call, default the page's (`""`: same-origin relative URL). */
  base?: string;
  /** `Authorization: Bearer ...` for non-cookie callers. */
  bearer?: string;
  signal?: AbortSignal;
}

/** `POST /__bext/cells/<class>/<key>/action/<name>`. */
export async function callCell<R = unknown>(
  cls: string,
  key: string,
  action: string,
  args?: unknown,
  opts: CallOptions = {},
): Promise<R> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  const res = await fetch(`${opts.base ?? ""}${cellPath(cls, key)}/action/${encodeURIComponent(action)}`, {
    method: "POST",
    headers,
    credentials: "same-origin",
    body: JSON.stringify({ args: args ?? null }),
    signal: opts.signal,
  });
  let body: { ok: boolean; result?: R; error?: CellErrorBody } | null = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (body && body.ok) return body.result as R;
  throw new CellCallError(
    body?.error ?? {
      code: "outcome_unknown",
      message: `HTTP ${res.status} without a cell response; the action may have run`,
      retryable: false,
      user: false,
    },
    res.status,
  );
}

export interface CellClientOptions {
  /** ws(s)://host, default derived from `location`. */
  url?: string;
  /** Reconnect after an unexpected close. Default true. */
  reconnect?: boolean;
  /** Called when a broadcast `seq` skips ahead (missed events: refetch). */
  onGap?: (expected: number, got: number) => void;
  /** Raw `conn.send` frames. */
  onMessage?: (data: unknown) => void;
  /** The socket closed for good (fatal code, or `close()`). */
  onClose?: (code: number, reason: string) => void;
}

export interface CellClient {
  /** Run an action over the socket; resolves with its result. */
  action<R = unknown>(name: string, args?: unknown): Promise<R>;
  /** Subscribe to `c.broadcast(event, ...)`; returns an unsubscribe function. */
  on(event: string, fn: (data: unknown, seq: number) => void): () => void;
  /** `{t:"msg"}` to the cell's `onMessage`. */
  send(data: unknown): void;
  /** Connection id from `hello` (changes on reconnect). */
  readonly conn: string | null;
  close(): void;
}

type Pending = { resolve: (v: unknown) => void; reject: (e: unknown) => void };

/** A lazily opened, auto-reconnecting socket to one cell. */
export function cellClient(cls: string, key: string, opts: CellClientOptions = {}): CellClient {
  const base =
    opts.url ??
    (typeof location !== "undefined" ? `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}` : "");
  const url = `${base}${cellPath(cls, key)}/ws`;
  const listeners = new Map<string, Set<(data: unknown, seq: number) => void>>();
  const pending = new Map<number, Pending>();
  let queue: string[] = [];
  let ws: WebSocket | null = null;
  let ready = false;
  let closedForGood = false;
  let conn: string | null = null;
  let nextId = 1;
  let lastSeq = -1;
  let backoff = 500;

  const failPending = (err: unknown) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };

  const open = () => {
    if (ws || closedForGood) return;
    const sock = new WebSocket(url);
    ws = sock;
    sock.onmessage = (ev) => {
      let f: any;
      try {
        f = JSON.parse(typeof ev.data === "string" ? ev.data : "");
      } catch {
        return;
      }
      switch (f.t) {
        case "hello":
          conn = f.conn;
          ready = true;
          backoff = 500;
          for (const q of queue) sock.send(q);
          queue = [];
          break;
        case "result": {
          const p = pending.get(f.id);
          if (!p) break;
          pending.delete(f.id);
          if (f.ok) p.resolve(f.result);
          else p.reject(new CellCallError(f.error));
          break;
        }
        case "event":
          if (lastSeq >= 0 && f.seq > lastSeq + 1) opts.onGap?.(lastSeq + 1, f.seq);
          if (f.seq > lastSeq) lastSeq = f.seq;
          listeners.get(f.name)?.forEach((fn) => fn(f.data, f.seq));
          break;
        case "msg":
          opts.onMessage?.(f.data);
          break;
        default:
          // "pong", "closing": nothing to do; the close event follows.
          break;
      }
    };
    sock.onclose = (ev) => {
      ws = null;
      ready = false;
      conn = null;
      // An action whose reply never came may or may not have run: bext never
      // retries actions (design 11.4), so neither does the client.
      // Drop frames queued before hello too: their callers are rejected
      // below, so a later connection must not execute those abandoned calls.
      queue = [];
      failPending(new CellCallError({ code: "disconnected", message: "socket closed", retryable: false, user: false }));
      const fatal = FATAL.has(ev.code) || opts.reconnect === false;
      if (closedForGood || fatal) {
        closedForGood = true;
        opts.onClose?.(ev.code, ev.reason);
        return;
      }
      const wait = backoff;
      backoff = Math.min(backoff * 2, 30_000);
      setTimeout(open, wait);
    };
  };

  const sendFrame = (frame: unknown) => {
    if (closedForGood) throw new CellCallError({ code: "closed", message: "client closed", retryable: false, user: false });
    const s = JSON.stringify(frame);
    if (ready && ws) ws.send(s);
    else {
      queue.push(s);
      open();
    }
  };

  return {
    action<R>(name: string, args?: unknown): Promise<R> {
      if (closedForGood) return Promise.reject(new CellCallError({ code: "closed", message: "client closed", retryable: false, user: false }));
      const id = nextId++;
      return new Promise<R>((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        sendFrame({ t: "action", id, name, args: args ?? null });
      });
    },
    on(event, fn) {
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      set.add(fn);
      open();
      return () => set!.delete(fn);
    },
    send(data) {
      sendFrame({ t: "msg", data });
    },
    get conn() {
      return conn;
    },
    close() {
      closedForGood = true;
      queue = [];
      if (ws) ws.close(CLOSE.NORMAL);
      else failPending(new CellCallError({ code: "closed", message: "client closed", retryable: false, user: false }));
    },
  };
}
