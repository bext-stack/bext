// parseMultipart unit tests — text fields, files, mixed payloads,
// edge cases, base64 input, malformed input.

import { describe, expect, test } from "bun:test";
import { parseMultipart, MultipartFormData, type MultipartFile } from "./multipart";

const BOUNDARY = "----WebKitFormBoundary7MA4YWxkTrZu0gW";
const CT = `multipart/form-data; boundary=${BOUNDARY}`;

function build(parts: string[]): string {
  // Standard CRLF-terminated multipart body.
  return parts.join("");
}

function part(headers: string, body: string): string {
  return `--${BOUNDARY}\r\n${headers}\r\n\r\n${body}\r\n`;
}

const TERMINATOR = `--${BOUNDARY}--\r\n`;

describe("parseMultipart — text fields", () => {
  test("single text field", () => {
    const body = build([
      part('Content-Disposition: form-data; name="email"', "alice@example.com"),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    expect(fd.get("email")).toBe("alice@example.com");
    expect(fd.has("email")).toBe(true);
    expect(fd.has("missing")).toBe(false);
    expect(fd.size).toBe(1);
  });

  test("multiple text fields", () => {
    const body = build([
      part('Content-Disposition: form-data; name="first"', "Alice"),
      part('Content-Disposition: form-data; name="last"', "Smith"),
      part('Content-Disposition: form-data; name="age"', "30"),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    expect(fd.get("first")).toBe("Alice");
    expect(fd.get("last")).toBe("Smith");
    expect(fd.get("age")).toBe("30");
  });

  test("repeated field name → getAll returns both", () => {
    const body = build([
      part('Content-Disposition: form-data; name="tag"', "rust"),
      part('Content-Disposition: form-data; name="tag"', "ts"),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    expect(fd.get("tag")).toBe("rust");
    expect(fd.getAll("tag")).toEqual(["rust", "ts"]);
    expect(fd.size).toBe(2);
  });

  test("UTF-8 content survives the round trip", () => {
    const body = build([
      part('Content-Disposition: form-data; name="msg"', "héllo, 世界 🌍"),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    expect(fd.get("msg")).toBe("héllo, 世界 🌍");
  });

  test("empty value is preserved", () => {
    const body = build([
      part('Content-Disposition: form-data; name="empty"', ""),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    expect(fd.get("empty")).toBe("");
  });
});

describe("parseMultipart — files", () => {
  test("single text file", async () => {
    const body = build([
      part(
        'Content-Disposition: form-data; name="readme"; filename="README.txt"\r\nContent-Type: text/plain',
        "hello world",
      ),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    const f = fd.get("readme") as MultipartFile;
    expect(typeof f).toBe("object");
    expect(f.name).toBe("README.txt");
    expect(f.type).toBe("text/plain");
    expect(f.size).toBe(11);
    expect(await f.text()).toBe("hello world");
    const arr = await f.bytes();
    expect(arr.byteLength).toBe(11);
    expect(arr[0]).toBe(0x68); // 'h'
  });

  test("file without explicit Content-Type defaults to octet-stream", () => {
    const body = build([
      part(
        'Content-Disposition: form-data; name="upload"; filename="data.bin"',
        "abc",
      ),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    const f = fd.get("upload") as MultipartFile;
    expect(f.type).toBe("application/octet-stream");
  });

  test("binary file via base64 input", async () => {
    // Build the multipart bytes manually with a 4-byte binary body.
    const enc = (s: string) => {
      const out = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
      return out;
    };
    const header = enc(
      `--${BOUNDARY}\r\n` +
      'Content-Disposition: form-data; name="img"; filename="cat.bin"\r\n' +
      "Content-Type: application/octet-stream\r\n\r\n",
    );
    const body = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]); // not valid UTF-8
    const tail = enc(`\r\n--${BOUNDARY}--\r\n`);
    const total = new Uint8Array(header.length + body.length + tail.length);
    total.set(header, 0);
    total.set(body, header.length);
    total.set(tail, header.length + body.length);

    // Encode total as base64 like the dispatcher would for non-UTF-8 bytes.
    let s = "";
    for (let i = 0; i < total.length; i++) s += String.fromCharCode(total[i]);
    const b64 = (globalThis as any).btoa
      ? (globalThis as any).btoa(s)
      : Buffer.from(total).toString("base64");

    const fd = parseMultipart(b64, CT, "base64");
    const f = fd.get("img") as MultipartFile;
    expect(f.size).toBe(4);
    const bytes = await f.bytes();
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
    expect(bytes[2]).toBe(0xff);
    expect(bytes[3]).toBe(0xe0);
    const ab = await f.arrayBuffer();
    expect(ab.byteLength).toBe(4);
  });

  test("two files in same field", () => {
    const body = build([
      part(
        'Content-Disposition: form-data; name="files"; filename="a.txt"\r\nContent-Type: text/plain',
        "AAA",
      ),
      part(
        'Content-Disposition: form-data; name="files"; filename="b.txt"\r\nContent-Type: text/plain',
        "BBBBB",
      ),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    const all = fd.getAll("files") as MultipartFile[];
    expect(all.length).toBe(2);
    expect(all[0].name).toBe("a.txt");
    expect(all[0].size).toBe(3);
    expect(all[1].name).toBe("b.txt");
    expect(all[1].size).toBe(5);
  });
});

describe("parseMultipart — mixed", () => {
  test("text + file together, in any order", () => {
    const body = build([
      part('Content-Disposition: form-data; name="email"', "alice@example.com"),
      part(
        'Content-Disposition: form-data; name="avatar"; filename="cat.jpg"\r\nContent-Type: image/jpeg',
        "<jpeg-bytes-here>",
      ),
      part('Content-Disposition: form-data; name="bio"', "I love cats."),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    expect(fd.get("email")).toBe("alice@example.com");
    expect(fd.get("bio")).toBe("I love cats.");
    const f = fd.get("avatar") as MultipartFile;
    expect(f.name).toBe("cat.jpg");
    expect(f.type).toBe("image/jpeg");
  });
});

describe("parseMultipart — boundary handling", () => {
  test("quoted boundary in content-type is accepted", () => {
    const body = build([
      part('Content-Disposition: form-data; name="x"', "v"),
      TERMINATOR,
    ]);
    const ctQuoted = `multipart/form-data; boundary="${BOUNDARY}"`;
    const fd = parseMultipart(body, ctQuoted);
    expect(fd.get("x")).toBe("v");
  });

  test("missing boundary throws", () => {
    expect(() => parseMultipart("", "multipart/form-data")).toThrow(/boundary/);
  });

  test("body without parts returns empty FormData", () => {
    const fd = parseMultipart(`--${BOUNDARY}--\r\n`, CT);
    expect(fd.size).toBe(0);
  });
});

describe("parseMultipart — disposition parsing", () => {
  test("filename with spaces (quoted)", () => {
    const body = build([
      part(
        `Content-Disposition: form-data; name="file"; filename="my report.pdf"\r\nContent-Type: application/pdf`,
        "%PDF",
      ),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    const f = fd.get("file") as MultipartFile;
    expect(f.name).toBe("my report.pdf");
  });

  test("unnamed parts are skipped", () => {
    const body = build([
      part("Content-Disposition: form-data", "orphan"),
      part('Content-Disposition: form-data; name="real"', "kept"),
      TERMINATOR,
    ]);
    const fd = parseMultipart(body, CT);
    expect(fd.size).toBe(1);
    expect(fd.get("real")).toBe("kept");
  });
});

describe("MultipartFormData API", () => {
  test("set replaces, append adds", () => {
    const fd = new MultipartFormData();
    fd.append("x", "1");
    fd.append("x", "2");
    expect(fd.getAll("x")).toEqual(["1", "2"]);
    fd.set("x", "3");
    expect(fd.getAll("x")).toEqual(["3"]);
  });

  test("delete removes all matches", () => {
    const fd = new MultipartFormData();
    fd.append("a", "1"); fd.append("a", "2"); fd.append("b", "3");
    fd.delete("a");
    expect(fd.size).toBe(1);
    expect(fd.get("a")).toBeNull();
    expect(fd.get("b")).toBe("3");
  });

  test("iteration order matches insertion order", () => {
    const fd = new MultipartFormData();
    fd.append("a", "1");
    fd.append("b", "2");
    fd.append("a", "3");
    const got: Array<[string, string | MultipartFile]> = [];
    for (const e of fd) got.push(e);
    expect(got).toEqual([["a", "1"], ["b", "2"], ["a", "3"]]);
  });

  test("toObject groups duplicates into arrays", () => {
    const fd = new MultipartFormData();
    fd.append("k", "1"); fd.append("k", "2"); fd.append("only", "x");
    const obj = fd.toObject();
    expect(obj.only).toBe("x");
    expect(obj.k).toEqual(["1", "2"]);
  });
});
