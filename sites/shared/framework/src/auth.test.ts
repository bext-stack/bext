// Tests for the auth primitives. Validates the pure-JS crypto against canonical
// vectors (HMAC-SHA256 + RFC 7636 PKCE), then session round-trip / tamper / expiry.

import { afterEach, describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import {
  createSigner,
  createSession,
  parseCookies,
  serializeCookie,
  pkceChallengeFromVerifier,
  pkceChallenge,
  buildAuthorizeUrl,
  base64urlEncode,
  hmacSha256Bytes,
  hmacSha256Hex,
  sha256Bytes,
  timingSafeEqual,
} from "./auth";

function hexToBytes(hex: string): Uint8Array {
  const b = new Uint8Array(hex.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return b;
}

describe("pure-JS crypto matches canonical vectors", () => {
  test("HMAC-SHA256(key, 'The quick brown fox...') matches the known digest", () => {
    // Canonical: hex f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8
    const expected = base64urlEncode(hexToBytes("f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8"));
    const got = createSigner("key").sign("The quick brown fox jumps over the lazy dog");
    expect(got).toBe(expected);
  });

  test("PKCE S256 matches RFC 7636 Appendix B", () => {
    // verifier → challenge from the spec's worked example
    expect(pkceChallengeFromVerifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
});

describe("signer", () => {
  test("verify accepts a valid sig, rejects a tampered one (constant-time)", () => {
    const s = createSigner("secret");
    const sig = s.sign("hello");
    expect(s.verify("hello", sig)).toBe(true);
    expect(s.verify("hell0", sig)).toBe(false);
    expect(s.verify("hello", sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A"))).toBe(false);
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
  });
});

interface Sess extends Record<string, unknown> {
  userId: string;
  role: string;
}

describe("signed session", () => {
  const session = createSession<Sess>({ secret: "s3cr3t", cookie: "sid", maxAgeSecs: 3600 });

  test("issue → verify round-trips the payload (iat/exp stripped)", () => {
    const token = session.issue({ userId: "u1", role: "admin" });
    expect(session.verify(token)).toEqual({ userId: "u1", role: "admin" });
  });

  test("read() pulls the session from a request cookie", () => {
    const token = session.issue({ userId: "u2", role: "user" });
    const req = new Request("https://x", { headers: { cookie: `other=1; sid=${encodeURIComponent(token)}` } });
    expect(session.read(req)).toEqual({ userId: "u2", role: "user" });
  });

  test("a tampered payload fails verification", () => {
    const token = session.issue({ userId: "u1", role: "user" });
    const [payload, sig] = token.split(".");
    // forge: swap in a different (but validly-signed-looking) payload
    const forged = base64urlEncode(new TextEncoder().encode(JSON.stringify({ userId: "admin", role: "admin", iat: 0, exp: 9999999999 })));
    expect(session.verify(`${forged}.${sig}`)).toBeNull();
    expect(payload).toBeTruthy();
  });

  test("an expired token is rejected", () => {
    // hand-craft a validly-signed but already-expired token
    const signer = createSigner("s3cr3t");
    const payload = base64urlEncode(new TextEncoder().encode(JSON.stringify({ userId: "u1", iat: 0, exp: 1 })));
    const token = `${payload}.${signer.sign(payload)}`;
    expect(session.verify(token)).toBeNull();
  });

  test("cookie() / clearCookie() shape", () => {
    const c = session.cookie({ userId: "u1", role: "user" });
    expect(c).toContain("sid=");
    expect(c).toContain("HttpOnly");
    expect(c).toContain("Max-Age=3600");
    expect(session.clearCookie()).toContain("Max-Age=0");
  });
});

describe("cookie utils", () => {
  test("parseCookies handles url-encoding and whitespace", () => {
    expect(parseCookies("a=1; b=hello%20world; c=")).toEqual({ a: "1", b: "hello world", c: "" });
    expect(parseCookies(null)).toEqual({});
  });
  test("serializeCookie defaults are safe (HttpOnly + Secure + Lax)", () => {
    const c = serializeCookie("n", "v", { maxAge: 60 });
    expect(c).toBe("n=v; Path=/; Max-Age=60; SameSite=Lax; HttpOnly; Secure");
  });
});

describe("oauth helpers", () => {
  test("pkceChallenge produces a 43-char verifier and a matching S256 challenge", () => {
    const p = pkceChallenge();
    expect(p.method).toBe("S256");
    expect(pkceChallengeFromVerifier(p.verifier)).toBe(p.challenge);
  });
  test("buildAuthorizeUrl assembles the query, adds S256 method when challenged", () => {
    const url = buildAuthorizeUrl({
      authorizationEndpoint: "https://idp.example/authorize",
      clientId: "abc",
      redirectUri: "https://app/cb",
      scope: "openid email",
      state: "xyz",
      codeChallenge: "CHAL",
    });
    const u = new URL(url);
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("client_id")).toBe("abc");
    expect(u.searchParams.get("scope")).toBe("openid email");
    expect(u.searchParams.get("code_challenge")).toBe("CHAL");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
  });
});

function bytesToHex(b: Uint8Array): string {
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

describe("tiered native crypto offload (Tier 1 → Tier 2 → Tier 3)", () => {
  const g = globalThis as Record<string, unknown>;
  const HOOKS = [
    "__bextCryptoSha256Bytes",
    "__bextCryptoHmacSha256Bytes",
    "__bextCryptoSha256",
    "__bextCryptoHmacSha256",
  ] as const;

  afterEach(() => {
    for (const k of HOOKS) delete g[k];
  });

  const NIST_SHA256_VECTORS: Array<[string, string]> = [
    ["", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    [
      "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq",
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    ],
  ];

  // RFC 4231 Test Case 2 + canonical fox vector + >64-byte key
  const HMAC_VECTORS: Array<[string, string, string]> = [
    [
      "Jefe",
      "what do ya want for nothing?",
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    ],
    [
      "key",
      "The quick brown fox jumps over the lazy dog",
      "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
    ],
    [
      "k".repeat(131),
      "Test Using Larger Than Block-Size Key - Hash Key First",
      createHmac("sha256", "k".repeat(131))
        .update("Test Using Larger Than Block-Size Key - Hash Key First")
        .digest("hex"),
    ],
  ];

  const LARGE_PAYLOAD = "A".repeat(200_000) + "é€😀".repeat(1_000);
  const LARGE_SHA256_HEX = createHash("sha256").update(LARGE_PAYLOAD, "utf8").digest("hex");
  const LARGE_HMAC_HEX = createHmac("sha256", "large-secret").update(LARGE_PAYLOAD, "utf8").digest("hex");

  test("byte-for-byte parity across Tier 1, Tier 2, and Tier 3 (NIST, RFC 4231, >128 KB)", () => {
    // Tier 3 (pure JS — no globals)
    for (const [msg, expected] of NIST_SHA256_VECTORS) {
      expect(bytesToHex(sha256Bytes(msg))).toBe(expected);
    }
    for (const [key, msg, expected] of HMAC_VECTORS) {
      expect(hmacSha256Hex(key, msg)).toBe(expected);
    }
    expect(bytesToHex(sha256Bytes(LARGE_PAYLOAD))).toBe(LARGE_SHA256_HEX);
    expect(hmacSha256Hex("large-secret", LARGE_PAYLOAD)).toBe(LARGE_HMAC_HEX);

    // Tier 2 (base64 bridge)
    let t2ShaCalls = 0;
    let t2HmacCalls = 0;
    g.__bextCryptoSha256 = (dataB64: string) => {
      t2ShaCalls++;
      return createHash("sha256").update(Buffer.from(dataB64, "base64")).digest("base64");
    };
    g.__bextCryptoHmacSha256 = (keyB64: string, dataB64: string) => {
      t2HmacCalls++;
      return createHmac("sha256", Buffer.from(keyB64, "base64"))
        .update(Buffer.from(dataB64, "base64"))
        .digest("base64");
    };

    for (const [msg, expected] of NIST_SHA256_VECTORS) {
      expect(bytesToHex(sha256Bytes(msg))).toBe(expected);
    }
    for (const [key, msg, expected] of HMAC_VECTORS) {
      expect(hmacSha256Hex(key, msg)).toBe(expected);
    }
    expect(bytesToHex(sha256Bytes(LARGE_PAYLOAD))).toBe(LARGE_SHA256_HEX);
    expect(hmacSha256Hex("large-secret", LARGE_PAYLOAD)).toBe(LARGE_HMAC_HEX);
    expect(t2ShaCalls).toBe(NIST_SHA256_VECTORS.length + 1);
    expect(t2HmacCalls).toBe(HMAC_VECTORS.length + 1);

    // Tier 1 (zero-copy binary) takes precedence over Tier 2
    let t1ShaCalls = 0;
    let t1HmacCalls = 0;
    g.__bextCryptoSha256Bytes = (data: Uint8Array) => {
      t1ShaCalls++;
      return new Uint8Array(createHash("sha256").update(data).digest());
    };
    g.__bextCryptoHmacSha256Bytes = (key: Uint8Array, data: Uint8Array) => {
      t1HmacCalls++;
      return new Uint8Array(createHmac("sha256", key).update(data).digest());
    };

    const t2ShaBefore = t2ShaCalls;
    const t2HmacBefore = t2HmacCalls;
    for (const [msg, expected] of NIST_SHA256_VECTORS) {
      expect(bytesToHex(sha256Bytes(msg))).toBe(expected);
    }
    for (const [key, msg, expected] of HMAC_VECTORS) {
      expect(bytesToHex(hmacSha256Bytes(key, msg))).toBe(expected);
    }
    expect(bytesToHex(sha256Bytes(LARGE_PAYLOAD))).toBe(LARGE_SHA256_HEX);
    expect(hmacSha256Hex("large-secret", LARGE_PAYLOAD)).toBe(LARGE_HMAC_HEX);
    expect(t1ShaCalls).toBe(NIST_SHA256_VECTORS.length + 1);
    expect(t1HmacCalls).toBe(HMAC_VECTORS.length + 1);
    expect(t2ShaCalls).toBe(t2ShaBefore);
    expect(t2HmacCalls).toBe(t2HmacBefore);
  });

  test("gracefully falls back Tier 1 → Tier 2 → Tier 3 when native hooks throw or return invalid output", () => {
    let t2ShaCalls = 0;
    let t2HmacCalls = 0;
    g.__bextCryptoSha256Bytes = () => {
      throw new Error("tier1 sha256 boom");
    };
    g.__bextCryptoHmacSha256Bytes = () => new Uint8Array(5); // invalid digest length
    g.__bextCryptoSha256 = (dataB64: string) => {
      t2ShaCalls++;
      return createHash("sha256").update(Buffer.from(dataB64, "base64")).digest("base64");
    };
    g.__bextCryptoHmacSha256 = (keyB64: string, dataB64: string) => {
      t2HmacCalls++;
      return createHmac("sha256", Buffer.from(keyB64, "base64"))
        .update(Buffer.from(dataB64, "base64"))
        .digest("base64");
    };

    expect(bytesToHex(sha256Bytes("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(hmacSha256Hex("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
    expect(t2ShaCalls).toBe(1);
    expect(t2HmacCalls).toBe(1);

    // Now make Tier 2 throw as well → must still succeed via Tier 3 pure JS
    g.__bextCryptoSha256 = () => {
      throw new Error("tier2 sha256 boom");
    };
    g.__bextCryptoHmacSha256 = () => {
      throw new Error("tier2 hmac boom");
    };
    expect(bytesToHex(sha256Bytes("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(hmacSha256Hex("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });
});
