// Tests for the password helpers (steal: Bun.password). Under bun test the
// native calls are Bun's, so these pin the API shape and the PBKDF2 vectors.
import { describe, expect, test } from "bun:test";
import { password, pbkdf2 } from "./password";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

describe("pbkdf2", () => {
  test("matches the published SHA-256 vector", async () => {
    expect(hex(await pbkdf2("password", "salt", { iterations: 4096 }))).toBe(
      "c5e478d59288c841aa530db6845c4c8d962893a001ce4e11a4963873aa98134a",
    );
  });

  test("honours hash and length", async () => {
    const out = await pbkdf2("password", "salt", { iterations: 4096, hash: "SHA-1", length: 20 });
    expect(hex(out)).toBe("4b007901b765489abead49d926f721d065a429c1");
  });
});

describe("password", () => {
  test("hash then verify, argon2id by default", async () => {
    const h = await password.hash("correct horse");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(await password.verify("correct horse", h)).toBe(true);
    expect(await password.verify("wrong horse", h)).toBe(false);
  });

  test("bcrypt on request", async () => {
    const h = await password.hash("s3cret", { algorithm: "bcrypt", cost: 4 });
    expect(h.startsWith("$2")).toBe(true);
    expect(await password.verify("s3cret", h)).toBe(true);
  });
});
