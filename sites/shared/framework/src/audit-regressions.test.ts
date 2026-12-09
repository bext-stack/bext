import { describe, expect, test } from "bun:test";
import { createSession, createSigner, parseCookies } from "./auth";
import { h, safe } from "./jsx";
import { kvStore } from "./kv";
import { runRoute, sanitizeEnvelope, type RouteEnvelope } from "./prism-runtime";
import { redirect } from "./response";
import { signal } from "./signals/core";
import { h as sh, setRenderContext, createRenderContext } from "./signals/jsx";
import { createStandaloneFetch } from "./standalone";
import { collectRender, Suspense } from "./streaming";

describe("PRISM security & correctness audit regressions", () => {
  test("sanitizeEnvelope scrubs interleaved JSON/form sentinel smuggling and URL-encoded params/searchParams", () => {
    const env: RouteEnvelope = {
      params: { slug: "%01<script>alert(1)</script>" },
      searchParams: { q: ["%0%011<b>x</b>", "ok"] },
      request: {
        url: "https://example.test/p?q=%01foo",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"name":"\\u00%0101<img src=x onerror=alert(1)>"}',
      },
    };
    sanitizeEnvelope(env);
    expect(env.params?.slug).not.toContain("%01");
    expect(env.params?.slug).not.toContain("\x01");
    expect((env.searchParams?.q as string[])[0]).not.toContain("%01");
    const parsed = JSON.parse(env.request!.body!);
    expect(parsed.name).not.toContain("\x01");
    expect(parsed.name).toBe("<img src=x onerror=alert(1)>");
  });

  test("Suspense escapes plain string fallback, mixed array children, and </template> breakout", async () => {
    async function AsyncChild() {
      await Promise.resolve();
      return h("div", null, safe("ok</template><script>evil()</script>"));
    }
    const html = await collectRender(
      () =>
        h(
          "main",
          null,
          Suspense({
            fallback: '<img src=x onerror="1">',
            children: ['<script>bad()</script>', h(AsyncChild, null)],
          }),
        ),
      {},
    );
    expect(html).toContain("&lt;img src=x onerror=&quot;1&quot;&gt;");
    expect(html).not.toContain('<img src=x onerror="1">');
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
    expect(html).not.toContain("<script>bad()</script>");
    expect(html).toContain("ok&lt;/template>");
    expect(html).not.toContain("ok</template><script>evil()</script>");
  });

  test("signals JSX runtime drops dangerous URL schemes and invalid attribute names", () => {
    setRenderContext(createRenderContext("server"));
    try {
      const badUrl = signal("javascript:alert(1)");
      const out = sh("a", {
        href: "java\tscript:alert(1)",
        "bad attr": "x",
        "data-ok": "1",
      });
      expect(out).not.toContain("javascript:");
      expect(out).not.toContain("href=");
      expect(out).not.toContain("bad attr");
      expect(out).toContain('data-ok="1"');

      const reactiveOut = sh("a", { href: badUrl });
      expect(reactiveOut).not.toContain("javascript:");
      expect(reactiveOut).not.toContain(' href="');
      expect(reactiveOut).toContain('data-bs-attr0="href"');
    } finally {
      setRenderContext(null);
    }
  });

  test("buffered render-time errorBoundary returns HTTP 500 response and preserves thrown redirect", async () => {
    const env: RouteEnvelope = {
      params: {},
      searchParams: {},
      request: { url: "https://example.test/boom", method: "GET", headers: {}, body: null },
    };

    const errRes = await runRoute({
      Page: () => {
        throw new Error("render boom");
      },
      layouts: [],
      errorBoundary: ({ error }: any) => h("p", null, error.message),
      envelope: env,
    });
    expect(errRes.kind).toBe("response");
    if (errRes.kind === "response") {
      expect(errRes.status).toBe(500);
      expect(errRes.body).toContain("render boom");
    }

    const redirRes = await runRoute({
      Page: () => {
        throw redirect("/login", 302);
      },
      layouts: [],
      errorBoundary: () => h("p", null, "wrong"),
      envelope: env,
    });
    expect(redirRes.kind).toBe("response");
    if (redirRes.kind === "response") {
      expect(redirRes.status).toBe(302);
      expect(redirRes.headers.some(([k, v]) => k.toLowerCase() === "location" && v === "/login")).toBe(true);
    }
  });

  test("auto loader cache skips requests with Authorization header", async () => {
    const g = globalThis as any;
    const prevGet = g.__bextCacheGet;
    const prevSet = g.__bextCacheSet;
    let gets = 0;
    let sets = 0;
    g.__bextCacheGet = () => {
      gets++;
      return null;
    };
    g.__bextCacheSet = () => {
      sets++;
    };
    try {
      await runRoute({
        Page: ({ data }: any) => h("div", null, String(data?.v ?? "")),
        loader: async () => ({ v: "secret" }),
        layouts: [],
        envelope: {
          params: {},
          searchParams: {},
          request: {
            url: "https://example.test/private",
            method: "GET",
            headers: { Authorization: "Bearer tok-123" },
            body: null,
          },
        },
      });
      expect(gets).toBe(0);
      expect(sets).toBe(0);
    } finally {
      g.__bextCacheGet = prevGet;
      g.__bextCacheSet = prevSet;
    }
  });

  test("createSession.verify rejects null/non-object/missing-exp payloads and parseCookies uses null prototype", () => {
    const cookies = parseCookies("a=1; __proto__=polluted");
    expect(Object.getPrototypeOf(cookies)).toBeNull();
    expect(cookies.a).toBe("1");

    const secret = "test-secret-0123456789";
    const signer = createSigner(secret);
    const sess = createSession<{ user: string }>({ secret });

    const nullPayload = Buffer.from("null").toString("base64url");
    expect(sess.verify(`${nullPayload}.${signer.sign(nullPayload)}`)).toBeNull();

    const noExpPayload = Buffer.from(JSON.stringify({ user: "alice" })).toString("base64url");
    expect(sess.verify(`${noExpPayload}.${signer.sign(noExpPayload)}`)).toBeNull();

    const valid = sess.issue({ user: "alice" });
    expect(sess.verify(valid)).toEqual({ user: "alice" });
  });

  test("standalone fetch handles malformed percent-encoding without throwing 500", async () => {
    const handler = createStandaloneFetch({
      pages: [{ path: "/blog/[slug]", page: { default: () => h("p", null, "ok") }, layouts: [] }],
      apiRoutes: [],
      islandLoaderHtml: "",
    });
    const res = await handler(new Request("https://example.test/blog/%E0%A4%A"));
    expect(res.status).toBe(404);
  });

  test("kvStore resolves sdkWireHeaders dynamically on each call", async () => {
    const g = globalThis as any;
    const origFetch = globalThis.fetch;
    const origEnv = g.__env;
    const seenTokens: Array<string | undefined> = [];
    let currentToken = "tok-1";
    g.__env = (k: string) => (k === "__BEXT_SDK_TOKEN" ? currentToken : undefined);
    globalThis.fetch = (async (_url: any, init: any) => {
      const hdrs = init?.headers as Record<string, string>;
      seenTokens.push(hdrs["X-Bext-Sdk-Token"] ?? hdrs["x-bext-sdk-token"]);
      return new Response(JSON.stringify({ value: "ok" }), { status: 200 });
    }) as any;
    try {
      const store = kvStore({ appId: "demo-app" });
      await store.get("k1");
      currentToken = "tok-2";
      await store.get("k2");
      expect(seenTokens).toEqual(["tok-1", "tok-2"]);
    } finally {
      globalThis.fetch = origFetch;
      g.__env = origEnv;
    }
  });
});
