// oidc.test.ts — proves createOidcClient is BYTE-COMPATIBLE with the ~30
// hand-rolled site copies (so a migrated site keeps validating already-issued
// live cookies), plus the flow/gate/token logic.
//
// The "oracle" below is an inlined, verbatim copy of the sites' exact algorithm
// (sha256 → hmac → b64url → pack). The parity tests assert the factory's output
// is identical, character for character, to what the copies emit.

import { expect, test, describe } from "bun:test";
import { createOidcClient } from "./oidc";

// ===========================================================================
// Oracle: the sites' exact crypto/envelope (copied from seo-inklura-prism/oidc.ts)
// ===========================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
function oSha256Bytes(bytes: Uint8Array): Uint8Array {
  const bitLen = bytes.length * 8;
  const padLen = (bytes.length % 64 < 56 ? 56 : 120) - (bytes.length % 64);
  const buf = new Uint8Array(bytes.length + padLen + 8);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 4, bitLen >>> 0, false);
  view.setUint32(buf.length - 8, Math.floor(bitLen / 0x100000000), false);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < buf.length; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const mj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + mj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, H[i], false);
  return out;
}
function oHmac(key: string, message: string): Uint8Array {
  const enc = new TextEncoder();
  let keyBytes: Uint8Array = enc.encode(key);
  if (keyBytes.length > 64) keyBytes = oSha256Bytes(enc.encode(key));
  const padded = new Uint8Array(64);
  padded.set(keyBytes);
  const oKeyPad = new Uint8Array(64);
  const iKeyPad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    oKeyPad[i] = padded[i] ^ 0x5c;
    iKeyPad[i] = padded[i] ^ 0x36;
  }
  const msgBytes = enc.encode(message);
  const inner = new Uint8Array(64 + msgBytes.length);
  inner.set(iKeyPad);
  inner.set(msgBytes, 64);
  const innerHash = oSha256Bytes(inner);
  const outer = new Uint8Array(96);
  outer.set(oKeyPad);
  outer.set(innerHash, 64);
  return oSha256Bytes(outer);
}
function oB64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function oSign(secret: string, payload: string): string {
  return oB64url(oHmac(secret, payload));
}
function oPack(secret: string, obj: Record<string, unknown>): string {
  const payload = oB64url(new TextEncoder().encode(JSON.stringify(obj)));
  return payload + "." + oSign(secret, payload);
}

// ===========================================================================

const SECRET = "a7f3c9e21d8b46f0a5c7e9b3d1f8264a0c5e7b9d3f1a6c8e2b4d6f80a1c3e5d7";
interface Sess extends Record<string, unknown> {
  sub: string;
  name: string;
  email: string;
  firstName: string;
  lastName: string;
  tenant_id: string;
  iat: number;
  exp: number;
}
const SAMPLE: Sess = {
  sub: "user_123",
  name: "Ada Lovelace",
  email: "ada@example.com",
  firstName: "Ada",
  lastName: "Lovelace",
  tenant_id: "acme",
  iat: 1000,
  exp: 9999999999,
};

function mk(overrides: Partial<Parameters<typeof createOidcClient>[0]> = {}) {
  return createOidcClient<Sess>({
    clientId: "inklura-admin",
    redirectUri: "https://seo.inklura.fr/auth/callback",
    sessionSecret: SECRET,
    sessionCookieName: "inkadmin_session",
    flowCookieName: "inkadmin_flow",
    flowCarrier: "ret",
    ...overrides,
  });
}

describe("byte-compatibility with the hand-rolled site copies", () => {
  test("packSession is byte-identical to the oracle", () => {
    const client = mk();
    expect(client.packSession(SAMPLE)).toBe(oPack(SECRET, SAMPLE));
  });

  test("factory unpacks a token packed by the oracle (old cookie → new code)", () => {
    const client = mk();
    const legacyToken = oPack(SECRET, SAMPLE);
    expect(client.unpackSession(legacyToken)).toEqual(SAMPLE);
  });

  test("oracle unpacks a token packed by the factory (new cookie → old code)", () => {
    const client = mk();
    const token = client.packSession(SAMPLE);
    // reproduce the oracle's verify: recompute the sig over the received payload
    const dot = token.lastIndexOf(".");
    const payload = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    expect(sig).toBe(oSign(SECRET, payload));
  });

  test("PKCE challenge is byte-identical to the oracle", async () => {
    const client = mk();
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(await client.generateCodeChallenge(verifier)).toBe(oB64url(oSha256Bytes(new TextEncoder().encode(verifier))));
  });

  test("session cookie attributes match the copies (Lax, Secure, NOT HttpOnly)", () => {
    const cookie = mk().sessionCookie("TOK", 86400);
    expect(cookie).toBe("inkadmin_session=TOK; Path=/; SameSite=Lax; Secure; Max-Age=86400");
    expect(cookie.includes("HttpOnly")).toBe(false);
  });

  test("flow cookie attributes match the copies (HttpOnly, SameSite=None)", () => {
    const client = mk();
    const f = client.buildFlowState({ pkce: "p", state: "s", nonce: "n", ret: "/dash" });
    const cookie = client.flowEnvelopeCookie(f);
    expect(cookie.startsWith("inkadmin_flow=")).toBe(true);
    expect(cookie.includes("; HttpOnly")).toBe(true);
    expect(cookie.includes("; SameSite=None")).toBe(true);
    expect(cookie.includes("Max-Age=600")).toBe(true);
  });
});

describe("session verify semantics", () => {
  test("rejects a tampered payload", () => {
    const client = mk();
    const token = client.packSession(SAMPLE);
    const dot = token.lastIndexOf(".");
    const tampered = oB64url(new TextEncoder().encode(JSON.stringify({ ...SAMPLE, sub: "attacker" }))) + "." + token.slice(dot + 1);
    expect(client.unpackSession(tampered)).toBeNull();
  });

  test("rejects an expired session", () => {
    const client = mk();
    const expired = client.packSession({ ...SAMPLE, exp: 1 });
    expect(client.unpackSession(expired)).toBeNull();
  });

  test("rejects a session with an empty sub", () => {
    const client = mk();
    const noSub = client.packSession({ ...SAMPLE, sub: "" });
    expect(client.unpackSession(noSub)).toBeNull();
  });

  test("rejects garbage", () => {
    const client = mk();
    expect(client.unpackSession("not-a-token")).toBeNull();
    expect(client.unpackSession("")).toBeNull();
  });

  test("a different secret does not validate", () => {
    const a = mk();
    const b = mk({ sessionSecret: "b7f3c9e21d8b46f0a5c7e9b3d1f8264a0c5e7b9d3f1a6c8e2b4d6f80a1c3e5d7" });
    expect(b.unpackSession(a.packSession(SAMPLE))).toBeNull();
  });
});

describe("readSession / gate", () => {
  function reqWithCookie(cookie: string): Request {
    return new Request("https://seo.inklura.fr/dashboard", { headers: { cookie } });
  }

  test("readSession reads the session cookie", () => {
    const client = mk();
    const token = client.packSession(SAMPLE);
    expect(client.readSession(reqWithCookie("inkadmin_session=" + encodeURIComponent(token)))).toEqual(SAMPLE);
  });

  test("readSession returns null with no cookie", () => {
    expect(mk().readSession(new Request("https://x/"))).toBeNull();
  });

  test("requireSession 303s an anonymous visitor to login with return", () => {
    const r = mk().requireSession(new Request("https://seo.inklura.fr/reports?tab=live"));
    expect(r).toBeInstanceOf(Response);
    const res = r as Response;
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/auth/login?return=" + encodeURIComponent("/reports?tab=live"));
  });

  test("requireSession returns the session when present", () => {
    const client = mk();
    const token = client.packSession(SAMPLE);
    const r = client.requireSession(reqWithCookie("inkadmin_session=" + encodeURIComponent(token)));
    expect(r).toEqual(SAMPLE);
  });

  test("requireSessionJson 401s a fetch", async () => {
    const r = mk().requireSessionJson(new Request("https://x/api/poll")) as Response;
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: "unauthorized" });
  });

  test("sanitizeReturnPath blocks off-origin and protocol-relative", () => {
    const client = mk();
    expect(client.sanitizeReturnPath("/ok?x=1")).toBe("/ok?x=1");
    expect(client.sanitizeReturnPath("//evil.com")).toBe("/");
    expect(client.sanitizeReturnPath("https://evil.com")).toBe("/");
    expect(client.sanitizeReturnPath(null)).toBe("/");
  });
});

describe("flow envelope", () => {
  test("round-trips a ret flow state", () => {
    const client = mk();
    const f = client.buildFlowState({ pkce: "verifier", state: "st", nonce: "no", ret: "/dash" });
    const cookie = client.flowEnvelopeCookie(f);
    const raw = cookie.slice("inkadmin_flow=".length, cookie.indexOf(";"));
    const req = new Request("https://x/", { headers: { cookie: "inkadmin_flow=" + raw } });
    const got = client.readFlowEnvelope(req);
    expect(got?.pkce).toBe("verifier");
    expect(got?.state).toBe("st");
    expect(got?.ret).toBe("/dash");
  });

  test("popup carrier stores popup instead of ret", () => {
    const client = mk({ flowCarrier: "popup" });
    const f = client.buildFlowState({ pkce: "p", state: "s", nonce: "n", popup: true });
    expect(f.popup).toBe(true);
    expect(f.ret).toBeUndefined();
  });

  test("rejects a tampered flow cookie", () => {
    const client = mk();
    const f = client.buildFlowState({ pkce: "p", state: "s", nonce: "n", ret: "/" });
    const cookie = client.flowEnvelopeCookie(f);
    const raw = cookie.slice("inkadmin_flow=".length, cookie.indexOf(";"));
    const broken = raw.slice(0, -3) + "AAA";
    const req = new Request("https://x/", { headers: { cookie: "inkadmin_flow=" + broken } });
    expect(client.readFlowEnvelope(req)).toBeNull();
  });
});

describe("authorize url + token exchange", () => {
  test("buildAuthorizeUrl carries client_id, PKCE, S256", () => {
    const url = new URL(
      mk().buildAuthorizeUrl({ codeChallenge: "CHAL", state: "ST", nonce: "NO" }),
    );
    expect(url.origin + url.pathname).toBe("https://auth.1clic.pro/oauth2/authorize");
    expect(url.searchParams.get("client_id")).toBe("inklura-admin");
    expect(url.searchParams.get("redirect_uri")).toBe("https://seo.inklura.fr/auth/callback");
    expect(url.searchParams.get("code_challenge")).toBe("CHAL");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("response_type")).toBe("code");
  });

  test("multi-host redirect resolver is honored", () => {
    const client = createOidcClient<Sess>({
      clientId: "c",
      redirectUri: (req) => new URL(req.url).origin + "/auth/callback",
      sessionSecret: SECRET,
    });
    const url = new URL(
      client.buildAuthorizeUrl({
        codeChallenge: "C",
        state: "S",
        nonce: "N",
        request: new Request("https://tenant-b.example.com/auth/login"),
      }),
    );
    expect(url.searchParams.get("redirect_uri")).toBe("https://tenant-b.example.com/auth/callback");
  });

  test("exchangeCode posts the code+verifier and returns tokens (stubbed fetch)", async () => {
    let seenBody = "";
    const client = mk({
      fetchImpl: (async (_url: string, init: any) => {
        seenBody = String(init.body);
        return new Response(
          JSON.stringify({ access_token: "AT", token_type: "Bearer", expires_in: 3600, id_token: "ID" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as unknown as typeof fetch,
    });
    const tok = await client.exchangeCode({ code: "abc", codeVerifier: "ver" });
    expect(tok.access_token).toBe("AT");
    expect(seenBody).toContain("grant_type=authorization_code");
    expect(seenBody).toContain("code=abc");
    expect(seenBody).toContain("code_verifier=ver");
  });

  test("exchangeCode throws with the status on a non-ok response", async () => {
    const client = mk({
      fetchImpl: (async () => new Response("bad", { status: 400 })) as unknown as typeof fetch,
    });
     expect(client.exchangeCode({ code: "x", codeVerifier: "y" })).rejects.toThrow("token_exchange_400");
  });

  test("decodeIdToken extracts claims from a JWT payload", () => {
    const claims = { iss: "https://auth.1clic.pro", sub: "u1", aud: "inklura-admin", exp: 9999999999, iat: 1, email: "a@b.co" };
    const payload = oB64url(new TextEncoder().encode(JSON.stringify(claims)));
    const jwt = "hdr." + payload + ".sig";
    expect(mk().decodeIdToken(jwt).sub).toBe("u1");
    expect(mk().decodeIdToken(jwt).email).toBe("a@b.co");
  });
});

describe("verifyTokenWith (cross-app SSO hand-off)", () => {
  test("verifies a token signed with an explicit secret", () => {
    const ssoSecret = "0123456789abcdef0123456789abcdef0123456789abcdef";
    const payload = oB64url(new TextEncoder().encode(JSON.stringify({ sub: "u", exp: 9999999999 })));
    const token = payload + "." + oB64url(oHmac(ssoSecret, payload));
    const out = mk().verifyTokenWith<{ sub: string }>(ssoSecret, token);
    expect(out?.sub).toBe("u");
  });

  test("rejects a short secret and a bad signature", () => {
    const client = mk();
    expect(client.verifyTokenWith("short", "a.b")).toBeNull();
    const good = "0123456789abcdef0123456789abcdef0123456789abcdef";
    expect(client.verifyTokenWith(good, "payload.wrongsig")).toBeNull();
  });
});

describe("lazy secret resolver (landmine: per-site env resolved per call)", () => {
  test("resolves the secret on every use, not at construction", () => {
    let current = "";
    const client = createOidcClient<Sess>({
      clientId: "c",
      redirectUri: "https://x/cb",
      sessionSecret: () => current,
      sessionCookieName: "s",
      flowCookieName: "f",
    });
    current = SECRET;
    const token = client.packSession(SAMPLE);
    expect(client.unpackSession(token)).toEqual(SAMPLE);
    // a later rotation invalidates old tokens
    current = "z7f3c9e21d8b46f0a5c7e9b3d1f8264a0c5e7b9d3f1a6c8e2b4d6f80a1c3e5d7";
    expect(client.unpackSession(token)).toBeNull();
  });
});
