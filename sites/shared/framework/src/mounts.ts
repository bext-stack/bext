// mounts.ts: per-app storage mounts through bext's SDK
// (`/__bext/sdk/mount/{mount}/{path}`).
//
// The operator gives an app named mounts (a local directory or an S3/R2
// bucket prefix) in /etc/bext/sdk-storage.json. Site code reads and writes by
// mount name and relative path; it never sees where the bytes live or the
// credentials. Works from PRISM isolates and on-host workers alike.
//
//   import { mount, mountFs } from "@bext-stack/framework/mounts";
//   const uploads = mount("uploads");
//   await uploads.write(`invoices/${id}.pdf`, pdfBytes, { contentType: "application/pdf" });
//   const bytes = await uploads.read(`invoices/${id}.pdf`);
//   for await (const o of uploads.list("invoices/")) console.log(o.path, o.size);
//   const { url } = await mount("media").url("hero.jpg", { ttl: 600 }); // s3 mounts
//
//   const fs = mountFs("uploads");            // node:fs/promises-shaped
//   await fs.writeFile("notes/a.txt", "hello");
//   await fs.readFile("notes/a.txt", "utf8");  // "hello"
//   await fs.readdir("notes");                 // ["a.txt"]
//
// Large bodies: `write` accepts a ReadableStream (for example an incoming
// request's `req.body`), streamed to local mounts without buffering.

import { sdkWireHeaders } from "./sdk";

export interface MountObject {
  path: string;
  size: number;
  /** Milliseconds since the epoch. */
  modified: number;
  etag?: string;
}

export interface MountStat extends MountObject {
  contentType?: string;
}

export interface MountOptions {
  appId?: string;
  base?: string;
}

export type MountBody = string | Uint8Array | ArrayBuffer | Blob | ReadableStream<Uint8Array>;

export class MountError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "MountError";
  }
}

function readEnv(key: string): string | undefined {
  const g = globalThis as {
    __env?: (k: string) => string | null | undefined;
    process?: { env?: Record<string, string | undefined> };
  };
  return (typeof g.__env === "function" ? g.__env(key) : undefined) || g.process?.env?.[key] || undefined;
}

function encodePath(path: string): string {
  const clean = path.replace(/^\/+/, "");
  return clean
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

export interface Mount {
  read(path: string): Promise<Uint8Array>;
  text(path: string): Promise<string>;
  json<T = unknown>(path: string): Promise<T>;
  /** The raw Response (streams; honours a `range` header you pass). */
  fetch(path: string, init?: { headers?: Record<string, string> }): Promise<Response>;
  write(path: string, body: MountBody, opts?: { contentType?: string; cacheControl?: string }): Promise<{ size: number }>;
  delete(path: string): Promise<boolean>;
  /** `null` when absent. */
  stat(path: string): Promise<MountStat | null>;
  exists(path: string): Promise<boolean>;
  listPage(prefix?: string, token?: string): Promise<{ objects: MountObject[]; next: string | null }>;
  list(prefix?: string): AsyncIterable<MountObject>;
  /** Presigned URL (S3 mounts only). */
  url(path: string, opts?: { ttl?: number; method?: "GET" | "PUT" }): Promise<{ url: string; expiresIn: number }>;
}

export function mount(name: string, options: MountOptions = {}): Mount {
  const base = options.base ?? "http://127.0.0.1/__bext/sdk";
  const appId = () =>
    options.appId || readEnv("__BEXT_SITE") || readEnv("__BEXT_SDK_CALLER_SITE") || readEnv("BEXT_APP_ID") || "default";
  const root = `${base}/mount/${encodeURIComponent(name)}`;

  async function call(method: string, path: string, query: Record<string, string> = {}, init: RequestInit = {}) {
    const id = appId();
    const qs = new URLSearchParams(query).toString();
    const url = `${root}${path ? `/${encodePath(path)}` : ""}${qs ? `?${qs}` : ""}`;
    const res = await fetch(url, {
      ...init,
      method,
      headers: { "x-bext-app-id": id, ...sdkWireHeaders(id), ...(init.headers as Record<string, string>) },
    });
    if (!res.ok && res.status !== 206) {
      let message = `HTTP ${res.status}`;
      try {
        message = (await res.json())?.error ?? message;
      } catch {}
      throw new MountError(`mount ${name}: ${message}`, res.status);
    }
    return res;
  }

  const self: Mount = {
    fetch: (path, init) => call("GET", path, {}, { headers: init?.headers }),
    read: async (path) => new Uint8Array(await (await call("GET", path)).arrayBuffer()),
    text: async (path) => (await call("GET", path)).text(),
    json: async (path) => (await call("GET", path)).json(),
    async write(path, body, opts = {}) {
      const query: Record<string, string> = {};
      if (opts.contentType) query.contentType = opts.contentType;
      if (opts.cacheControl) query.cacheControl = opts.cacheControl;
      const init: RequestInit & { duplex?: string } = { body: body as BodyInit };
      if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) init.duplex = "half";
      if (opts.contentType) init.headers = { "content-type": opts.contentType };
      const out = await (await call("PUT", path, query, init)).json();
      return { size: out.size ?? 0 };
    },
    delete: async (path) => !!(await (await call("DELETE", path)).json()).deleted,
    async stat(path) {
      try {
        const s = await (await call("GET", path, { op: "stat" })).json();
        return s.directory ? null : (s as MountStat);
      } catch (e) {
        if (e instanceof MountError && e.status === 404) return null;
        throw e;
      }
    },
    exists: async (path) => (await self.stat(path)) !== null,
    async listPage(prefix = "", token) {
      const query: Record<string, string> = { op: "list", prefix };
      if (token) query.token = token;
      const out = await (await call("GET", "", query)).json();
      return { objects: out.objects ?? [], next: out.next ?? null };
    },
    async *list(prefix = "") {
      let token: string | undefined;
      do {
        const page = await self.listPage(prefix, token);
        yield* page.objects;
        token = page.next ?? undefined;
      } while (token);
    },
    async url(path, opts = {}) {
      const query: Record<string, string> = { op: "url" };
      if (opts.ttl) query.ttl = String(opts.ttl);
      if (opts.method === "PUT") query.method = "put";
      return (await call("GET", path, query)).json();
    },
  };
  return self;
}

// ---------------------------------------------------------------------------
// node:fs/promises-shaped facade over one mount. Paths are relative to the
// mount; directories are implicit (they exist when a file lives under them).

export interface MountFsStats {
  size: number;
  mtimeMs: number;
  mtime: Date;
  isFile(): boolean;
  isDirectory(): boolean;
}

function enoent(path: string): Error {
  const e = new Error(`ENOENT: no such file or directory, '${path}'`) as Error & { code: string };
  e.code = "ENOENT";
  return e;
}

function rethrow404(path: string) {
  return (e: unknown) => {
    if (e instanceof MountError && e.status === 404) throw enoent(path);
    throw e;
  };
}

export function mountFs(name: string, options: MountOptions = {}) {
  const m = mount(name, options);
  const norm = (p: string) => p.replace(/^\.?\/+/, "").replace(/\/+$/, "");
  return {
    readFile(path: string, encoding?: "utf8" | "utf-8" | { encoding?: string | null } | null): Promise<any> {
      const enc = typeof encoding === "string" ? encoding : encoding?.encoding;
      return (enc ? m.text(norm(path)) : m.read(norm(path))).catch(rethrow404(path));
    },
    async writeFile(path: string, data: MountBody): Promise<void> {
      await m.write(norm(path), data);
    },
    async appendFile(path: string, data: string | Uint8Array): Promise<void> {
      const old = await m.read(norm(path)).catch((e) => {
        if (e instanceof MountError && e.status === 404) return new Uint8Array();
        throw e;
      });
      const add = typeof data === "string" ? new TextEncoder().encode(data) : data;
      const next = new Uint8Array(old.length + add.length);
      next.set(old);
      next.set(add, old.length);
      await m.write(norm(path), next);
    },
    async unlink(path: string): Promise<void> {
      if (!(await m.delete(norm(path)))) throw enoent(path);
    },
    async rm(path: string, opts: { force?: boolean; recursive?: boolean } = {}): Promise<void> {
      const p = norm(path);
      if (opts.recursive) {
        const keys: string[] = [];
        for await (const o of m.list(p ? `${p}/` : "")) keys.push(o.path);
        for (const k of keys) await m.delete(k);
        if (keys.length) return;
      }
      if (!(await m.delete(p)) && !opts.force && !opts.recursive) throw enoent(path);
    },
    async readdir(path = ""): Promise<string[]> {
      const p = norm(path);
      const prefix = p ? `${p}/` : "";
      const names = new Set<string>();
      for await (const o of m.list(prefix)) names.add(o.path.slice(prefix.length).split("/")[0]);
      // Directories are implicit: an empty one does not exist.
      if (!names.size && p) throw enoent(path);
      return [...names].sort();
    },
    async stat(path: string): Promise<MountFsStats> {
      const p = norm(path);
      const s = p ? await m.stat(p) : null;
      if (s) {
        return { size: s.size, mtimeMs: s.modified, mtime: new Date(s.modified), isFile: () => true, isDirectory: () => false };
      }
      const page = await m.listPage(p ? `${p}/` : "");
      if (!page.objects.length && p) throw enoent(path);
      return { size: 0, mtimeMs: 0, mtime: new Date(0), isFile: () => false, isDirectory: () => true };
    },
    async access(path: string): Promise<void> {
      await this.stat(path);
    },
    /** Directories are implicit; kept for API compatibility. */
    async mkdir(_path: string, _opts?: unknown): Promise<undefined> {
      return undefined;
    },
    async rename(from: string, to: string): Promise<void> {
      const bytes = await m.read(norm(from)).catch(rethrow404(from));
      await m.write(norm(to), bytes);
      await m.delete(norm(from));
    },
    async copyFile(from: string, to: string): Promise<void> {
      await m.write(norm(to), await m.read(norm(from)).catch(rethrow404(from)));
    },
  };
}
