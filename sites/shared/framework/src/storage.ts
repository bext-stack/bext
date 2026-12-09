// Object storage — typed wrapper around bext's `__storagePresign` and
// `__storagePublicUrl` host functions. Backed by the `[storage]` section
// of bext.config.toml; supports S3, R2, MinIO. Body bytes never traverse
// the V8 ↔ host boundary — this module mints URLs, then real I/O goes
// over the regular async `fetch()` (which routes through `__httpFetch`).

import "./bridge";
import { sdkWireHeaders } from "./sdk";

const DEFAULT_STORAGE_SDK_BASE = "http://127.0.0.1/__bext/sdk/storage";

interface DirectStorageEnvelope {
  ok: boolean;
  status: number;
  contentType: string;
  headers: Record<string, string>;
  bodyBase64?: string;
  body?: string | Uint8Array;
  bodyBytes?: Uint8Array;
}

function bytesToBase64(bytes: Uint8Array): string {
  const native = (globalThis as { __bextBase64Encode?: (b: Uint8Array) => string }).__bextBase64Encode;
  if (typeof native === "function") return native(bytes);
  const CHUNK = 30_000; // multiple of 3 so each slice encodes cleanly with no mid-stream padding
  let out = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let bin = "";
    for (let j = 0; j < slice.length; j++) bin += String.fromCharCode(slice[j]);
    out += btoa(bin);
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const native = (globalThis as { __bextBase64Decode?: (s: string) => Uint8Array }).__bextBase64Decode;
  if (typeof native === "function") return native(b64);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function envelopeBytes(direct: DirectStorageEnvelope): Uint8Array {
  if (direct.bodyBytes instanceof Uint8Array) return direct.bodyBytes;
  if (direct.body instanceof Uint8Array) return direct.body;
  const b64 = direct.bodyBase64 ?? (typeof direct.body === "string" ? direct.body : "");
  return base64ToBytes(b64);
}

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** Validate a tenant-relative object key before calling native host functions
 *  or building HTTP SDK URLs. Mirrors `sdk_storage::validate_storage_key`. */
export function assertValidStorageKey(key: string): void {
  if (!key) {
    throw new Error("storage: missing key");
  }
  if (key.length > 1024) {
    throw new Error("storage: key exceeds 1024 bytes");
  }
  if (key.startsWith("/") || key.includes("\\")) {
    throw new Error("storage: invalid characters in storage key");
  }
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      throw new Error("storage: invalid control character in storage key");
    }
  }
  const segments = key.split("/");
  for (let i = 0; i < segments.length; i++) {
    if (segments[i] === ".." || segments[i] === ".") {
      throw new Error("storage: path traversal is forbidden in storage key");
    }
  }
}

function encodeStorageKeyPath(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

function currentStorageAppId(explicit?: string): string {
  if (explicit) return explicit;
  const g = globalThis as {
    __env?: (k: string) => string | null | undefined;
    process?: { env?: Record<string, string | undefined> };
  };
  const read = (k: string) =>
    (typeof g.__env === "function" ? g.__env(k) : undefined) || g.process?.env?.[k] || undefined;
  return read("__BEXT_SITE") || read("__BEXT_SDK_CALLER_SITE") || read("BEXT_APP_ID") || "default";
}

async function tryDirectStorage(
  op: "get" | "put" | "head" | "delete" | "list" | "presign",
  key: string,
  body?: Uint8Array | null,
  opts?: Record<string, unknown>,
  appId?: string,
): Promise<DirectStorageEnvelope | null> {
  const g = globalThis as {
    __bextSdkStorage?: (
      op: string,
      key: string,
      body?: Uint8Array | string | null,
      optsJson?: string | null,
      appId?: string | null,
      rawObject?: boolean,
    ) => string | DirectStorageEnvelope | Promise<string | DirectStorageEnvelope | null> | null | undefined;
    __bextBase64Decode?: unknown;
  };
  if (typeof g.__bextSdkStorage !== "function") return null;
  const directBinary = typeof g.__bextBase64Decode === "function";
  const raw = await g.__bextSdkStorage(
    op,
    key,
    body ? (directBinary ? body : bytesToBase64(body)) : null,
    opts ? JSON.stringify(opts) : "{}",
    appId ?? null,
    directBinary,
  );
  if (raw == null) return null;
  return typeof raw === "string" ? (JSON.parse(raw) as DirectStorageEnvelope) : (raw as DirectStorageEnvelope);
}

export interface StoragePutOptions {
  contentType?: string;
  cacheControl?: string;
  appId?: string;
}

/** Read an object's raw bytes via the direct in-process / master-RPC storage
 *  fast path (zero HTTP loopback in V8), falling back to HTTP SDK outside V8.
 *  Returns `null` when the object does not exist (404). */
export async function getObject(key: string, appId?: string): Promise<Uint8Array | null> {
  assertValidStorageKey(key);
  const direct = await tryDirectStorage("get", key, null, undefined, appId);
  if (direct) {
    if (direct.status === 404) return null;
    if (!direct.ok) {
      throw new Error(`storage.getObject: ${direct.status} ${decodeUtf8(envelopeBytes(direct))}`);
    }
    return envelopeBytes(direct);
  }
  const id = currentStorageAppId(appId);
  const r = await fetch(`${DEFAULT_STORAGE_SDK_BASE}/get/${encodeStorageKeyPath(key)}`, {
    method: "GET",
    headers: { "x-bext-app-id": id, ...sdkWireHeaders(id) },
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`storage.getObject: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** Store an object via the direct in-process / master-RPC storage fast path
 *  (zero HTTP loopback in V8), falling back to HTTP SDK outside V8. */
export async function putObject(
  key: string,
  body: Uint8Array | ArrayBuffer | string,
  opts?: StoragePutOptions,
): Promise<{ key: string; size: number }> {
  assertValidStorageKey(key);
  const bytes =
    typeof body === "string"
      ? new TextEncoder().encode(body)
      : body instanceof ArrayBuffer
        ? new Uint8Array(body)
        : body;
  const direct = await tryDirectStorage(
    "put",
    key,
    bytes,
    { contentType: opts?.contentType, cacheControl: opts?.cacheControl },
    opts?.appId,
  );
  if (direct) {
    const text = decodeUtf8(envelopeBytes(direct));
    if (!direct.ok) {
      throw new Error(`storage.putObject: ${direct.status} ${text}`);
    }
    const json = text ? JSON.parse(text) : {};
    return { key: String(json.key ?? key), size: Number(json.size ?? bytes.byteLength) };
  }
  const id = currentStorageAppId(opts?.appId);
  const qs = new URLSearchParams();
  if (opts?.contentType) qs.set("content_type", opts.contentType);
  if (opts?.cacheControl) qs.set("cache_control", opts.cacheControl);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const r = await fetch(`${DEFAULT_STORAGE_SDK_BASE}/put/${encodeStorageKeyPath(key)}${suffix}`, {
    method: "PUT",
    headers: { "x-bext-app-id": id, ...sdkWireHeaders(id) },
    body: bytes as BodyInit,
  });
  if (!r.ok) throw new Error(`storage.putObject: ${r.status}`);
  const json = (await r.json().catch(() => ({}))) as { size?: number };
  return { key, size: json.size ?? bytes.byteLength };
}

export type PresignMethod = "GET" | "PUT" | "DELETE" | "HEAD";

export interface PresignOptions {
  method: PresignMethod;
  key: string;
  /** Default 900 (15 min). Cap is 7 days. */
  ttlSecs?: number;
  /** Bound into the signature for PUT only. The uploader MUST send the
   *  exact same Content-Type or the upload is rejected. */
  contentType?: string;
}

/** Mint a presigned URL for the configured object store.
 *  Throws when no [storage] provider is configured. */
export function presign(opts: PresignOptions): string {
  assertValidStorageKey(opts.key);
  return __storagePresign(opts.method, opts.key, opts.ttlSecs, opts.contentType);
}

export function presignGet(key: string, ttlSecs?: number): string {
  assertValidStorageKey(key);
  return __storagePresign("GET", key, ttlSecs);
}

export function presignPut(
  key: string,
  opts?: { ttlSecs?: number; contentType?: string },
): string {
  assertValidStorageKey(key);
  return __storagePresign("PUT", key, opts?.ttlSecs, opts?.contentType);
}

export function presignDelete(key: string, ttlSecs?: number): string {
  assertValidStorageKey(key);
  return __storagePresign("DELETE", key, ttlSecs);
}

export function presignHead(key: string, ttlSecs?: number): string {
  assertValidStorageKey(key);
  return __storagePresign("HEAD", key, ttlSecs);
}

/** Public URL for a key, or null when the configured backend has no
 *  public URL convention (local filesystem, missing config). The URL
 *  is only reachable when the bucket / object policy allows it. */
export function publicUrl(key: string): string | null {
  assertValidStorageKey(key);
  return __storagePublicUrl(key);
}

/** Best-effort: delete an object via the direct in-process / master-RPC fast
 *  path when available, falling back to a short-lived presigned URL over fetch. */
export async function deleteObject(key: string, ttlSecs = 60): Promise<void> {
  assertValidStorageKey(key);
  const direct = await tryDirectStorage("delete", key);
  if (direct && direct.status !== 503) {
    if (!direct.ok && direct.status !== 404) {
      throw new Error(`storage.deleteObject: ${direct.status}`);
    }
    return;
  }
  const url = presignDelete(key, ttlSecs);
  const r = await fetch(url, { method: "DELETE" });
  if (!r.ok && r.status !== 404) {
    throw new Error(`storage.deleteObject: ${r.status}`);
  }
}

export interface HeadResult {
  size: number;
  contentType: string;
  etag: string | null;
  lastModified: string | null;
}

/** HEAD an object; returns null when it does not exist. Prefers the direct
 *  in-process / master-RPC fast path when available (zero HTTP loopback). */
export async function head(
  key: string,
  ttlSecs = 60,
): Promise<HeadResult | null> {
  assertValidStorageKey(key);
  const direct = await tryDirectStorage("head", key);
  if (direct && direct.status !== 503) {
    if (direct.status === 404) return null;
    if (!direct.ok) {
      throw new Error(`storage.head: ${direct.status}`);
    }
    const text = decodeUtf8(envelopeBytes(direct));
    const json = text ? (JSON.parse(text) as Partial<HeadResult>) : {};
    const len = direct.headers["content-length"];
    return {
      size: typeof json.size === "number" ? json.size : len ? parseInt(len, 10) : 0,
      contentType: json.contentType ?? direct.headers["content-type"] ?? "application/octet-stream",
      etag: json.etag ?? direct.headers["etag"] ?? null,
      lastModified: json.lastModified ?? direct.headers["last-modified"] ?? null,
    };
  }
  const url = presignHead(key, ttlSecs);
  const r = await fetch(url, { method: "HEAD" });
  if (r.status === 404) return null;
  if (!r.ok) {
    throw new Error(`storage.head: ${r.status}`);
  }
  const len = r.headers.get("content-length");
  return {
    size: len ? parseInt(len, 10) : 0,
    contentType: r.headers.get("content-type") ?? "application/octet-stream",
    etag: r.headers.get("etag"),
    lastModified: r.headers.get("last-modified"),
  };
}

/** Browser-side: PUT a File or Blob directly to a presigned URL the
 *  server already minted. Use `presignPut` server-side, ship the URL
 *  to the client, then call this. The browser → S3 path bypasses
 *  bext entirely; bytes never enter V8 or actix. */
export async function uploadDirect(
  presignedPutUrl: string,
  body: Blob | ArrayBuffer | Uint8Array,
  contentType?: string,
): Promise<{ etag: string | null; status: number }> {
  const headers: Record<string, string> = {};
  if (contentType) headers["content-type"] = contentType;
  const r = await fetch(presignedPutUrl, {
    method: "PUT",
    headers,
    body: body as BodyInit,
  });
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    throw new Error(`storage.uploadDirect: ${r.status} ${text}`);
  }
  return { etag: r.headers.get("etag"), status: r.status };
}
