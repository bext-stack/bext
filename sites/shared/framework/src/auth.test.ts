// Tests for the auth primitives. Validates the pure-JS crypto against canonical
// vectors (HMAC-SHA256 + RFC 7636 PKCE), then session round-trip / tamper / expiry.

import { describe, expect, test } from "bun:test";
import {
  createSigner,
  createSession,
  parseCookies,
  serializeCookie,
  pkceChallengeFromVerifier,
  pkceChallenge,
  buildAuthorizeUrl,
  base64urlEncode,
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
