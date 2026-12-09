import { afterEach, describe, expect, it } from "bun:test";
import {
  assertValidStorageKey,
  getObject,
  presignGet,
  publicUrl,
  putObject,
} from "./storage";

const g = globalThis as Record<string, unknown>;
const origPresign = g.__storagePresign;
const origPublicUrl = g.__storagePublicUrl;
const origDirect = g.__bextSdkStorage;
const origFetch = globalThis.fetch;

afterEach(() => {
  g.__storagePresign = origPresign;
  g.__storagePublicUrl = origPublicUrl;
  g.__bextSdkStorage = origDirect;
  globalThis.fetch = origFetch;
});

describe("storage key validation & paths", () => {
  it("rejects traversal, leading slashes, backslashes, control chars, and empty keys", () => {
    for (const bad of [
      "",
      "/etc/passwd",
      "../secret",
      "uploads/../secret",
      "./file",
      "a\\b",
      "bad\0key",
      "bad\nkey",
      "x".repeat(1025),
    ]) {
      expect(() => assertValidStorageKey(bad)).toThrow();
    }
    expect(() => assertValidStorageKey("uploads/2026/avatar.png")).not.toThrow();
  });

  it("validates keys before calling __storagePresign and __storagePublicUrl", () => {
    let called = false;
    g.__storagePresign = () => {
      called = true;
      return "https://example.test/signed";
    };
    g.__storagePublicUrl = () => {
      called = true;
      return "https://example.test/public";
    };

    expect(() => presignGet("../escape.txt")).toThrow();
    expect(() => publicUrl("/leading.txt")).toThrow();
    expect(called).toBe(false);

    expect(presignGet("uploads/a.png")).toBe("https://example.test/signed");
    expect(publicUrl("uploads/a.png")).toBe("https://example.test/public");
    expect(called).toBe(true);
  });

  it("encodes nested key segments cleanly on HTTP fallback", async () => {
    g.__bextSdkStorage = undefined;
    const seenUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      seenUrls.push(String(input));
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }) as typeof fetch;

    const bytes = await getObject("docs/my file.txt", "site-a");
    expect(bytes).toEqual(new Uint8Array([1, 2, 3]));
    expect(seenUrls[0]).toBe("http://127.0.0.1/__bext/sdk/storage/get/docs/my%20file.txt");

    await putObject("docs/my file.txt", "hello", { appId: "site-a" });
    expect(seenUrls[1]).toBe("http://127.0.0.1/__bext/sdk/storage/put/docs/my%20file.txt");
  });
});
