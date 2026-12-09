// Tests for RUN-03 Partial Prerendering primitives (`./ppr.ts`).
// Run with: bun test sites/shared/framework/src/ppr.test.ts

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { Window } from "happy-dom";
import { h, Raw } from "./jsx";
import {
  PPR_SCHEMA_VERSION,
  PprHole,
  PprSuspense,
  buildPprRouteShell,
  definePprRoute,
  escapePprHoleHtml,
  formatPprHoleChunk,
  renderPprStaticShell,
  sha256Hex,
  streamPprRoute,
} from "./ppr";
import { SUSPENSE_CLIENT_RUNTIME } from "./streaming";

function nodeSha256(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}

function executeInlineScripts(win: Window, htmlChunk: string): void {
  const container = win.document.createElement("div");
  container.innerHTML = htmlChunk;
  const scripts: string[] = [];
  for (const node of Array.from(container.childNodes)) {
    if ((node as any).tagName === "SCRIPT") {
      scripts.push((node as any).textContent ?? "");
    } else {
      win.document.body.appendChild(node);
    }
  }
  for (const code of scripts) {
    new Function("window", "document", code)(win, win.document);
  }
}

describe("RUN-03 PPR static shell & pure-TS SHA-256", () => {
  test("sha256Hex matches node:crypto across ASCII and multi-byte UTF-8", () => {
    const samples = [
      "",
      "hello world",
      "Hello, Alice — 3 items in cart (€42.50) 🚀",
      "a".repeat(1000),
      "<!DOCTYPE html><html><body><bext-suspense data-id=\"cart\">…</bext-suspense></body></html>",
    ];
    for (const s of samples) {
      expect(sha256Hex(s)).toBe(nodeSha256(s));
    }
  });

  test("renderPprStaticShell replaces PprHole with placeholder and skips dynamic children", async () => {
    let dynamicInvoked = false;
    const DynamicChild = () => {
      dynamicInvoked = true;
      return h("p", null, "should never run at build time");
    };

    const manifest = await renderPprStaticShell(
      () =>
        h(
          "html",
          { lang: "en" },
          h("head", null, h("title", null, "Bext Shop")),
          h(
            "body",
            null,
            h("header", null, h("h1", null, "Static Storefront")),
            h(
              "main",
              null,
              h(
                PprHole,
                {
                  id: "user_greeting",
                  fallback: h("span", { class: "skeleton" }, "Loading greeting…"),
                },
                // Passed as a lazy thunk/promise-free child; PprHole must not evaluate it.
                {
                  [Symbol.asyncIterator]() {
                    dynamicInvoked = true;
                    throw new Error("dynamic hole evaluated during static build");
                  },
                } as any,
              ),
              h(PprSuspense, {
                id: "cart_badge",
                fallback: h("span", { class: "skeleton" }, "Loading cart…"),
              }),
            ),
          ),
        ),
      {
        route: "/shop",
        releaseId: "pilot-shop@a1b2c3d4e5f6",
      },
    );

    expect(dynamicInvoked).toBe(false);
    expect(manifest.schemaVersion).toBe(PPR_SCHEMA_VERSION);
    expect(manifest.route).toBe("/shop");
    expect(manifest.releaseId).toBe("pilot-shop@a1b2c3d4e5f6");
    expect(manifest.holeIds).toEqual(["user_greeting", "cart_badge"]);
    expect(manifest.shellPrefix).toContain(
      '<bext-suspense id="bext-s-user_greeting" data-id="user_greeting" data-bext-ppr-hole="user_greeting"><span class="skeleton">Loading greeting…</span></bext-suspense>',
    );
    expect(manifest.shellPrefix).toContain(
      '<bext-suspense id="bext-s-cart_badge" data-id="cart_badge" data-bext-ppr-hole="cart_badge"><span class="skeleton">Loading cart…</span></bext-suspense>',
    );
    expect(manifest.shellPrefix).toContain(SUSPENSE_CLIENT_RUNTIME);
    expect(manifest.shellSuffix).toBe("</body></html>");
    expect(manifest.shellHtml).toBe(manifest.shellPrefix + manifest.shellSuffix);
    expect(manifest.shellSha256).toBe(nodeSha256(manifest.shellHtml));
    expect(manifest.shellPrefixSha256).toBe(nodeSha256(manifest.shellPrefix));
    expect(manifest.shellBytes).toBe(Buffer.byteLength(manifest.shellHtml, "utf8"));
  });

  test("rejects duplicate hole IDs, invalid hole IDs, invalid releaseId, and missing resolvers", async () => {
    await expect(
      renderPprStaticShell(
        () =>
          h(
            "div",
            null,
            h(PprHole, { id: "dup", fallback: "a" }),
            h(PprHole, { id: "dup", fallback: "b" }),
          ),
        { route: "/", releaseId: "site@0123456789ab" },
      ),
    ).rejects.toThrow(/Duplicate PPR hole id/);

    expect(() =>
      definePprRoute({
        route: "/",
        staticShell: () => h("div", null, "ok"),
        holes: { 'bad"id': () => "x" },
      }),
    ).toThrow(/Invalid PPR hole id/);

    await expect(
      renderPprStaticShell(() => h("div", null, "ok"), {
        route: "/",
        releaseId: "not-a-release",
      }),
    ).rejects.toThrow(/Invalid PPR releaseId/);

    const routeMissingResolver = definePprRoute({
      route: "/checkout",
      staticShell: () =>
        h("body", null, h(PprHole, { id: "cart", fallback: "…" })),
      holes: {},
    });
    await expect(
      buildPprRouteShell(routeMissingResolver, "shop@0123456789ab"),
    ).rejects.toThrow(/no resolver/);
  });
});

describe("RUN-03 XSS-safe chunk formatting", () => {
  test("formatPprHoleChunk neutralizes closing </template> and <script>/<\\/script>", () => {
    const payload =
      '<div>Hello</template><script>window.__pwned=1</script></TEMPLATE><SCRIPT>alert(1)</SCRIPT></div>';
    const chunk = formatPprHoleChunk("profile", payload);

    expect(chunk.startsWith('<template id="bext-t-profile" data-suspense-real="profile">')).toBe(
      true,
    );
    expect(chunk.endsWith('</template><script>window.__bextSuspense.swap("profile")</script>')).toBe(
      true,
    );

    const inner = chunk.slice(
      chunk.indexOf(">") + 1,
      chunk.lastIndexOf("</template><script>"),
    );
    expect(inner.toLowerCase()).not.toContain("</template");
    expect(inner.toLowerCase()).not.toContain("<script");
    expect(inner.toLowerCase()).not.toContain("</script");
    expect(escapePprHoleHtml("<b>ok</b>")).toBe("<b>ok</b>");
  });

  test("formatPprHoleChunk rejects malicious hole IDs", () => {
    expect(() => formatPprHoleChunk('a")</script><script>x', "<p>hi</p>")).toThrow(
      /Invalid PPR hole id/,
    );
  });
});

describe("RUN-03 Out-of-order streaming & happy-dom window.__bextSuspense.swap", () => {
  test("streams static shell immediately, resolves holes out-of-order, and swaps DOM cleanly", async () => {
    const routeDef = definePprRoute<{ user: string; cartCount: number }>({
      route: "/pilot",
      staticShell: () =>
        h(
          Raw,
          {
            html:
              "<!DOCTYPE html><html><head><title>Pilot</title></head><body>" +
              "<header><h1>Bext Pilot Store</h1></header>" +
              "<main>" +
              String(
                h(PprHole, {
                  id: "cart",
                  fallback: h("p", { class: "fallback-cart" }, "Loading personalized cart…"),
                }),
              ) +
              String(
                h(PprHole, {
                  id: "recs",
                  fallback: h("p", { class: "fallback-recs" }, "Loading recommendations…"),
                }),
              ) +
              "</main></body></html>",
          },
        ),
      holes: {
        // Slower hole (80ms)
        cart: async (ctx) => {
          await new Promise((r) => setTimeout(r, 80));
          return h(
            "div",
            { id: "resolved-cart" },
            `Hello, ${ctx.user} — ${ctx.cartCount} items in cart`,
          );
        },
        // Faster hole (20ms) — resolves BEFORE `cart`!
        recs: async (ctx) => {
          await new Promise((r) => setTimeout(r, 20));
          return h("div", { id: "resolved-recs" }, `Top picks for ${ctx.user}`);
        },
      },
    });

    const manifest = await buildPprRouteShell(routeDef, "pilot@deadbeef0123");
    const t0 = performance.now();
    const chunks: Array<{ chunk: string; elapsedMs: number }> = [];

    for await (const chunk of streamPprRoute(manifest, routeDef.holes, {
      user: "Alice",
      cartCount: 3,
    })) {
      chunks.push({ chunk, elapsedMs: performance.now() - t0 });
    }

    // Chunk 0 = static shell prefix (immediate, < 20ms)
    // Chunk 1 = faster hole (`recs`, ~20ms)
    // Chunk 2 = slower hole (`cart`, ~80ms)
    // Chunk 3 = `</body></html>`
    expect(chunks.length).toBe(4);
    expect(chunks[0]!.elapsedMs).toBeLessThan(20);
    expect(chunks[0]!.chunk).toContain("Bext Pilot Store");
    expect(chunks[0]!.chunk).toContain("Loading personalized cart…");
    expect(chunks[1]!.chunk).toContain('data-suspense-real="recs"');
    expect(chunks[1]!.chunk).toContain("Top picks for Alice");
    expect(chunks[2]!.chunk).toContain('data-suspense-real="cart"');
    expect(chunks[2]!.chunk).toContain("Hello, Alice — 3 items in cart");
    expect(chunks[3]!.chunk).toBe("</body></html>");

    // Verify real DOM execution with happy-dom + SUSPENSE_CLIENT_RUNTIME
    const win = new Window({ url: "https://pilot.bext.test/pilot" });
    win.document.write(chunks[0]!.chunk);
    // Execute the inline SUSPENSE_CLIENT_RUNTIME script from the shell
    const shellScript = win.document.querySelector("script");
    expect(shellScript).not.toBeNull();
    new Function("window", "document", shellScript!.textContent ?? "")(win, win.document);
    expect(typeof (win as any).__bextSuspense?.swap).toBe("function");

    // Before streamed chunks arrive: both fallbacks are visible
    expect(win.document.querySelectorAll("bext-suspense").length).toBe(2);
    expect(win.document.querySelector(".fallback-cart")?.textContent).toBe(
      "Loading personalized cart…",
    );

    // Apply out-of-order chunk 1 (`recs`)
    executeInlineScripts(win, chunks[1]!.chunk);
    expect(win.document.querySelector("#resolved-recs")?.textContent).toBe(
      "Top picks for Alice",
    );
    expect(win.document.querySelectorAll("bext-suspense").length).toBe(1);

    // Apply out-of-order chunk 2 (`cart`)
    executeInlineScripts(win, chunks[2]!.chunk);
    expect(win.document.querySelector("#resolved-cart")?.textContent).toBe(
      "Hello, Alice — 3 items in cart",
    );
    expect(win.document.querySelectorAll("bext-suspense").length).toBe(0);
  });

  test("per-hole timeout preserves static shell fallback without breaking sibling holes", async () => {
    const manifest = await renderPprStaticShell(
      () =>
        h(
          "body",
          null,
          h(PprHole, { id: "fast", fallback: "loading fast" }),
          h(PprHole, { id: "stuck", fallback: "fallback stays intact" }),
        ),
      { route: "/timeout-test", releaseId: "pilot@001122334455" },
    );

    const errors: string[] = [];
    const chunks: string[] = [];
    for await (const c of streamPprRoute(
      manifest,
      {
        fast: async () => "<p>fast ok</p>",
        stuck: async () => {
          await new Promise((r) => setTimeout(r, 300));
          return "<p>too late</p>";
        },
      },
      {},
      {
        holeTimeoutMs: 40,
        onHoleError: (id) => {
          errors.push(id);
          return undefined;
        },
      },
    )) {
      chunks.push(c);
    }

    expect(errors).toEqual(["stuck"]);
    const full = chunks.join("");
    expect(full).toContain("fast ok");
    expect(full).toContain("fallback stays intact");
    expect(full).not.toContain("too late");
  });
});
