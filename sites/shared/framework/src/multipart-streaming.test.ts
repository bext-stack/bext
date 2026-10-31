// Streaming parser tests. We don't need a real file/V8 bridge —
// `parseMultipartFromFile` takes a `readChunk` callback; we back it
// with an in-memory Uint8Array slice so the test exercises the
// chunk-walking + boundary-scanning logic at all chunk sizes.

import { describe, expect, test } from "bun:test";
import {
  parseMultipartFromFile,
  type ReadChunkFn,
} from "./multipart-streaming";
import type { MultipartFile } from "./multipart";

const BOUNDARY = "----StreamBoundary42";
const CT = `multipart/form-data; boundary=${BOUNDARY}`;

function build(parts: Array<[string, string | { filename: string; type: string; bytes: Uint8Array }]>): Uint8Array {
  const segs: Uint8Array[] = [];
  const utf8 = (s: string) => {
    const out = new Uint8Array(s.length * 4);
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) out[n++] = c;
      else if (c < 0x800) { out[n++] = 0xc0 | (c >> 6); out[n++] = 0x80 | (c & 0x3f); }
      else { out[n++] = 0xe0 | (c >> 12); out[n++] = 0x80 | ((c >> 6) & 0x3f); out[n++] = 0x80 | (c & 0x3f); }
    }
    return out.subarray(0, n);
  };
  for (const [name, val] of parts) {
    if (typeof val === "string") {
      const headers =
        `--${BOUNDARY}\r\n` +
        `Content-Disposition: form-data; name="${name}"\r\n\r\n`;
      segs.push(utf8(headers));
      segs.push(utf8(val));
      segs.push(utf8("\r\n"));
    } else {
      const headers =
        `--${BOUNDARY}\r\n` +
        `Content-Disposition: form-data; name="${name}"; filename="${val.filename}"\r\n` +
        `Content-Type: ${val.type}\r\n\r\n`;
      segs.push(utf8(headers));
      segs.push(val.bytes);
      segs.push(utf8("\r\n"));
    }
  }
  segs.push(utf8(`--${BOUNDARY}--\r\n`));

  const total = segs.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const s of segs) {
    out.set(s, off);
    off += s.length;
  }
  return out;
}

function makeReader(buf: Uint8Array, expectedPath: string): ReadChunkFn {
  return (path, offset, length) => {
    if (path !== expectedPath) {
      throw new Error(`unexpected path: ${path}`);
    }
    const start = Math.max(0, Math.min(offset, buf.length));
    const end = Math.max(start, Math.min(offset + length, buf.length));
    if (start >= buf.length) return null;
    return buf.subarray(start, end);
  };
}

describe("streaming parser — small inputs", () => {
  test("text fields only", async () => {
    const buf = build([
      ["email", "alice@example.com"],
      ["name", "Alice"],
    ]);
    const path = "/tmp/bext-stream-test";
    const fd = await parseMultipartFromFile(path, CT, buf.length, makeReader(buf, path));
    expect(fd.size).toBe(2);
    expect(fd.get("email")).toBe("alice@example.com");
    expect(fd.get("name")).toBe("Alice");
  });

  test("single small file via streaming", async () => {
    const buf = build([
      ["upload", { filename: "hi.txt", type: "text/plain", bytes: new Uint8Array([0x68, 0x69]) }],
    ]);
    const path = "/tmp/bext-stream-test";
    const fd = await parseMultipartFromFile(path, CT, buf.length, makeReader(buf, path));
    const f = fd.get("upload") as MultipartFile;
    expect(f.size).toBe(2);
    expect(f.name).toBe("hi.txt");
    expect(f.type).toBe("text/plain");
    expect(await f.text()).toBe("hi");
    const bytes = await f.bytes();
    expect(bytes[0]).toBe(0x68);
    expect(bytes[1]).toBe(0x69);
  });

  test("mixed text + binary file", async () => {
    const binary = new Uint8Array(256);
    for (let i = 0; i < 256; i++) binary[i] = i;
    const buf = build([
      ["title", "test"],
      ["data", { filename: "data.bin", type: "application/octet-stream", bytes: binary }],
      ["author", "alice"],
    ]);
    const path = "/tmp/bext-stream-test";
    const fd = await parseMultipartFromFile(path, CT, buf.length, makeReader(buf, path));
    expect(fd.get("title")).toBe("test");
    expect(fd.get("author")).toBe("alice");
    const f = fd.get("data") as MultipartFile;
    expect(f.size).toBe(256);
    const bytes = await f.bytes();
    for (let i = 0; i < 256; i++) {
      expect(bytes[i]).toBe(i);
    }
  });
});

describe("streaming parser — chunk-boundary stress", () => {
  test("boundary straddles a chunk border", async () => {
    // Build a body where the boundary marker lies across the natural
    // chunk size we pick. Force chunk size = 32 so a 70+-byte
    // boundary needle definitely straddles.
    const buf = build([
      ["a", "x".repeat(50)],
      ["b", "y".repeat(50)],
    ]);
    const path = "/tmp/bext-stream-test";
    const fd = await parseMultipartFromFile(
      path, CT, buf.length, makeReader(buf, path),
      32 /* tiny chunk to force overlap-scan */,
    );
    expect(fd.get("a")).toBe("x".repeat(50));
    expect(fd.get("b")).toBe("y".repeat(50));
  });

  test("file content larger than chunk size streams correctly", async () => {
    const big = new Uint8Array(200 * 1024); // 200 KB
    for (let i = 0; i < big.length; i++) big[i] = (i * 7) & 0xff;
    const buf = build([
      ["doc", { filename: "big.bin", type: "application/octet-stream", bytes: big }],
    ]);
    const path = "/tmp/bext-stream-test";
    const fd = await parseMultipartFromFile(
      path, CT, buf.length, makeReader(buf, path),
      4096 /* small enough to require many chunks */,
    );
    const f = fd.get("doc") as MultipartFile;
    expect(f.size).toBe(big.length);
    const bytes = await f.bytes();
    expect(bytes.length).toBe(big.length);
    // Sample a few positions for round-trip integrity.
    for (const i of [0, 1024, 65536, 131072, big.length - 1]) {
      expect(bytes[i]).toBe(big[i]);
    }
  });

  test("multiple large files in one upload", async () => {
    const a = new Uint8Array(100 * 1024).fill(0xaa);
    const b = new Uint8Array(100 * 1024).fill(0xbb);
    const buf = build([
      ["files", { filename: "a.bin", type: "application/octet-stream", bytes: a }],
      ["files", { filename: "b.bin", type: "application/octet-stream", bytes: b }],
    ]);
    const path = "/tmp/bext-stream-test";
    const fd = await parseMultipartFromFile(
      path, CT, buf.length, makeReader(buf, path),
      8192,
    );
    const all = fd.getAll("files") as MultipartFile[];
    expect(all.length).toBe(2);
    expect(all[0].name).toBe("a.bin");
    expect(all[1].name).toBe("b.bin");
    const bytesA = await all[0].bytes();
    const bytesB = await all[1].bytes();
    expect(bytesA.every((v) => v === 0xaa)).toBe(true);
    expect(bytesB.every((v) => v === 0xbb)).toBe(true);
  });
});

describe("streaming parser — error handling", () => {
  test("missing boundary throws", async () => {
    const path = "/tmp/bext-stream-test";
     expect(
      parseMultipartFromFile(path, "multipart/form-data", 0, () => null),
    ).rejects.toThrow(/boundary/);
  });

  test("empty file returns empty form", async () => {
    const path = "/tmp/bext-stream-test";
    const fd = await parseMultipartFromFile(path, CT, 0, () => null);
    expect(fd.size).toBe(0);
  });
});

describe("streaming parser — laziness invariant", () => {
  test("parse phase doesn't materialize file content into the FormData; bytes() reads on demand", async () => {
    // Build a 5 MB file payload. Two invariants:
    //   1. After parse, `f.size` is known without accessing bytes.
    //   2. `f.bytes()` triggers further I/O — the file isn't held
    //      in memory by the parser.
    //
    // Note: the parser's *total I/O* during the boundary scan IS
    // proportional to file size (it must walk past every byte
    // looking for `--BOUNDARY`), but its *working set* is bounded
    // to one chunk + needle overlap. The bound test is on holding,
    // not on reading.
    const big = new Uint8Array(5 * 1024 * 1024).fill(0x42);
    const buf = build([
      ["upload", { filename: "huge.bin", type: "application/octet-stream", bytes: big }],
    ]);
    const path = "/tmp/bext-stream-test";

    let bytesReadDuringParse = 0;
    let largestSingleRead = 0;
    const inner = makeReader(buf, path);
    const reader: ReadChunkFn = (p, off, len) => {
      const out = inner(p, off, len);
      const n = out ? out.length : 0;
      bytesReadDuringParse += n;
      if (n > largestSingleRead) largestSingleRead = n;
      return out;
    };

    const chunkSize = 64 * 1024;
    const fd = await parseMultipartFromFile(path, CT, buf.length, reader, chunkSize);
    const beforeAccess = bytesReadDuringParse;
    const largestDuringParse = largestSingleRead;

    const f = fd.get("upload") as MultipartFile;
    // Metadata access is free.
    expect(f.size).toBe(big.length);
    expect(bytesReadDuringParse).toBe(beforeAccess);

    // Working-set invariant: no single read during parse exceeded
    // chunkSize + overlap (~70 bytes for the boundary needle). The
    // parser never tried to slurp the whole file in one go.
    expect(largestDuringParse).toBeLessThan(chunkSize + 256);

    // Now actually read; we go back to the reader for the bytes.
    const bytes = await f.bytes();
    expect(bytes.length).toBe(big.length);
    expect(bytesReadDuringParse).toBeGreaterThanOrEqual(beforeAccess + big.length);
  });
});
