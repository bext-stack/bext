// Authoritative TypeScript declarations for every host function registered by
// `crates/bext-v8/src/` (bridge.rs, text_codec.rs, test_runner.rs).
//
// Enforced in CI by `scripts/host/check-v8-globals-parity.py`.
// Keep this file aligned with Rust registrations so application code never
// needs scattered `(globalThis as any).__bext*` casts.

export {};

export interface BextHttpFetchResult {
  ok: boolean;
  status: number;
  body: string;
  bodyBase64?: string;
  headers?: Record<string, string | string[]>;
  url?: string;
  redirected?: boolean;
  error?: string;
}

export interface BextLocalRouteResult {
  status: number;
  headers?: Record<string, string | string[]>;
  body: string;
}

declare global {
  // ── Core IO & Environment ────────────────────────────────────────────────
  function __readFile(path: string): string;
  function __readFileExists(path: string): boolean;
  function __readDir(path: string): string;
  function __bextFileSize(path: string): number;
  function __bextReadChunk(path: string, offset: number, length: number): Uint8Array;
  function __cwd(): string;
  function __env(key: string): string | null;
  function __log(level: string, msg: string): void;
  function __write(fd: number, data: string | Uint8Array): number;
  function __bextMonotonicNow(): number;

  // ── HTTP Fetch & Streaming ───────────────────────────────────────────────
  function __httpFetch(
    url: string,
    optsJson?: string,
    rawBody?: boolean,
  ): string | BextHttpFetchResult;
  function __httpFetchCreateAbort(): number;
  function __httpFetchAbort(handle: number): boolean;
  function __httpFetchReleaseAbort(handle: number): void;
  function __httpFetchStreamOwn(streamId: number): boolean;
  function __httpFetchReadChunk(streamId: number): Uint8Array | null;
  function __httpFetchStreamClose(streamId: number): void;
  function __scriptFetch(url: string, optsJson?: string): string | BextHttpFetchResult;

  // ── SQLite, Postgres & Storage Fast Paths ────────────────────────────────
  function __dbQuery(dbPath: string, sql: string, paramsJson?: string): unknown;
  function __dbQueryEach(
    dbPath: string,
    sql: string,
    paramsJson: string | undefined,
    cb: (row: unknown) => void,
  ): number;
  function __storagePresign(
    method: "GET" | "PUT" | "DELETE" | "HEAD",
    key: string,
    ttlSecs?: number,
    contentType?: string,
  ): string;
  function __storagePublicUrl(key: string): string | null;
  function __bextSdkPg(
    op: string,
    bodyJson: string,
    appId?: string,
    binary?: boolean,
  ): string | Promise<string> | null;
  function __bextSdkStorage(
    op: string,
    key: string,
    bodyBase64?: string | null,
    optsJson?: string | null,
    appId?: string | null,
  ): string | Promise<string> | null;
  function __search(op: string, payloadJson: string): string;

  // ── Cache, ISR, Tags & Request Dispatch ──────────────────────────────────
  function __bextCacheGet(hi: number, lo: number, site?: string): string | null;
  function __bextCacheSet(
    hi: number,
    lo: number,
    value: string,
    ttlSecs?: number,
    tagsJson?: string,
    site?: string,
  ): boolean;
  function __bextCacheGetOrClaim(
    hi: number,
    lo: number,
    site?: string,
  ): string | null;
  function __bextCacheRelease(
    hi: number,
    lo: number,
    claimToken: string,
    site?: string,
  ): boolean;
  function __bextCacheTag(tag: string): void;
  function __bextRevalidateTag(tag: string, site?: string): number;
  function __bextResetRenderTags(): void;
  function __bextTakeRenderTags(): string[];
  function __bextIsrFragmentLookup(key: string): string | null;
  function __bextIsrFragmentStore(
    key: string,
    html: string,
    ttlSecs: number,
    tagsJson?: string,
  ): boolean;
  function __bextStoreFetchCache(
    key: string,
    body: string,
    ttlSecs: number,
    tagsJson?: string,
  ): boolean;
  function __bextInstallRequestHooks(): void;
  function __bextRegisterLocalRoute(pattern: string, handlerId: string): void;
  function __bextClearLocalRoutes(): void;
  function __bextInvokeLocalRoute(
    method: string,
    url: string,
    headersJson?: string,
    body?: string,
  ): string | BextLocalRouteResult | null;

  // ── HTML Rewriting & Text / Binary Codecs ────────────────────────────────
  function __htmlRewrite(html: string, rulesJson: string): string;
  function __bextTextEncode(input: string): Uint8Array;
  function __bextTextEncodeInto(
    input: string,
    dest: Uint8Array,
  ): { read: number; written: number };
  function __bextTextDecode(bytes: ArrayBufferView | ArrayBuffer, fatal?: boolean): string;
  function __bextUtf8ByteLength(input: string): number;
  function __bextBufferFromUtf8(input: string): Uint8Array;
  function __bextBase64Encode(data: ArrayBufferView | ArrayBuffer | string): string;
  function __bextBase64Decode(input: string): Uint8Array;
  function __bextHexEncode(data: ArrayBufferView | ArrayBuffer): string;
  function __bextHexDecode(input: string): Uint8Array;

  // ── Native Crypto, Passwords & Compression ───────────────────────────────
  function __bextCryptoRandom(length: number): Uint8Array;
  function __bextCryptoDigest(
    algorithm: string,
    data: ArrayBufferView | ArrayBuffer | string,
  ): Uint8Array;
  function __bextCryptoHmac(
    algorithm: string,
    key: ArrayBufferView | ArrayBuffer | string,
    data: ArrayBufferView | ArrayBuffer | string,
  ): Uint8Array;
  function __bextCryptoSha256(data: ArrayBufferView | ArrayBuffer | string): string;
  function __bextCryptoSha256Bytes(data: ArrayBufferView | ArrayBuffer | string): Uint8Array;
  function __bextCryptoHmacSha256(
    key: ArrayBufferView | ArrayBuffer | string,
    data: ArrayBufferView | ArrayBuffer | string,
  ): string;
  function __bextCryptoHmacSha256Bytes(
    key: ArrayBufferView | ArrayBuffer | string,
    data: ArrayBufferView | ArrayBuffer | string,
  ): Uint8Array;
  function __bextCryptoAeadSeal(
    key: ArrayBufferView | ArrayBuffer | string,
    nonce: ArrayBufferView | ArrayBuffer | string,
    plaintext: ArrayBufferView | ArrayBuffer | string,
    aad?: ArrayBufferView | ArrayBuffer | string | null,
  ): Uint8Array;
  function __bextCryptoAeadOpen(
    key: ArrayBufferView | ArrayBuffer | string,
    nonce: ArrayBufferView | ArrayBuffer | string,
    ciphertext: ArrayBufferView | ArrayBuffer | string,
    aad?: ArrayBufferView | ArrayBuffer | string | null,
  ): Uint8Array;
  function __bextPasswordJob(op: string, payloadJson: string): string;
  function __bextCrc32(data: ArrayBufferView | ArrayBuffer | string): number;
  function __bextDeflateRaw(
    data: ArrayBufferView | ArrayBuffer | string,
    level?: number,
  ): Uint8Array;
  function __bextInflateRaw(
    data: ArrayBufferView | ArrayBuffer | string,
    maxOutputBytes?: number,
  ): Uint8Array;

  // ── Native Document, Spreadsheet, Financial & Web Parsers ────────────────
  function __bextParseXlsxSheet(
    bytes: ArrayBufferView | ArrayBuffer | string,
    optsJson?: string,
  ): string;
  function __bextBuildXlsx(specJson: string): Uint8Array;
  function __bextParseCsvGrid(input: string, maxRows?: number): string;
  function __bextBuildCsv(specJson: string): string;
  function __bextParseCamt053(xml: string): string;
  function __bextParseOfx(input: string): string;
  function __bextParseXml(xml: string, optsJson?: string): string;
  function __bextExtractOoxmlText(
    bytes: ArrayBufferView | ArrayBuffer | string,
    kind?: string,
  ): string;
  function __bextParseFeedXml(xml: string, optsJson?: string): string;
  function __bextParseHtml(html: string, optsJson?: string): string;
  function __bextPdfInspect(bytes: ArrayBufferView | ArrayBuffer | string): string;
  function __bextPdfStamp(
    bytes: ArrayBufferView | ArrayBuffer | string,
    specJson: string,
  ): Uint8Array;

  // ── Native NLP, Vector, Knowledge, Atlas & QuickJS Sandbox ───────────────
  function __bextExtractEntities(text: string, optsJson?: string): string;
  function __bextExtractThemes(text: string, optsJson?: string): string;
  function __bextCosineInt8(a: Int8Array, b: Int8Array): number;
  function __bextCosineTopKInt16(
    query: Int16Array,
    corpus: Int16Array,
    dims: number,
    topK: number,
    minScore?: number,
  ): string;
  function __bextClusterNewsItems(itemsJson: string, optsJson?: string): string;
  function __bextKnowledgeReady(revision: string): boolean;
  function __bextKnowledgeLoad(revision: string, docsJson: string): boolean;
  function __bextKnowledgeLoadFile(revision: string, filePath: string): boolean;
  function __bextKnowledgeScore(revision: string, queryJson: string): string;
  function __bextSemanticReady(revision: string): boolean;
  function __bextSemanticLoadFile(revision: string, filePath: string): boolean;
  function __bextSemanticQuery(
    revision: string,
    termsJson: string,
    topK: number,
    minScore?: number,
  ): string;
  function __bextAtlasResolvePaths(specJson: string): string;
  function __bextQuickJsStart(code: string, optsJson?: string): string;
  function __bextQuickJsResume(sessionId: string, resumeJson: string): string;
  function __bextQuickJsCancel(sessionId: string): boolean;

  // ── V8 Isolate Test Runner Hooks ─────────────────────────────────────────
  function __bextTestFsExists(path: string): boolean;
  function __bextTestFsRead(path: string): string;
}
