import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createHref,
  isKnownRoute,
  normalizeRoutePattern,
  RouteHrefError,
  type ExtractRouteParams,
} from "./routes";

const ROUTES = [
  "/",
  "/pricing",
  "/(marketing)/about",
  "/@modal/preview",
  "/blog/[slug]",
  "/store/[slug]/produit/[handle]",
  "/docs/[...path]",
  "/shop/[[...segments]]",
  "/[locale]/shop/[[...segments]]",
] as const;

const href = createHref(ROUTES);

describe("createHref runtime behavior", () => {
  test("static routes emit exact paths with optional query and hash", () => {
    expect(href("/")).toBe("/");
    expect(href("/pricing")).toBe("/pricing");
    expect(href("/pricing", {})).toBe("/pricing");
    expect(
      href("/pricing", {
        query: { z: "last", a: 1, flag: true, omit: undefined },
        hash: "faq",
      }),
    ).toBe("/pricing?a=1&flag=true&z=last#faq");
    expect(href("/", { hash: "#top" })).toBe("/#top");
    expect(href("/", { hash: "" })).toBe("/");
  });

  test("deterministic query serialization with arrays and URL encoding", () => {
    expect(
      href("/pricing", {
        query: {
          tag: ["pro plan", "2026+"],
          "a b": "c&d=e",
          empty: undefined,
        },
      }),
    ).toBe("/pricing?a%20b=c%26d%3De&tag=pro%20plan&tag=2026%2B");
    expect(href("/pricing", { query: { only: undefined } })).toBe("/pricing");
  });

  test("route groups (group) and parallel slots @slot are stripped", () => {
    expect(href("/(marketing)/about")).toBe("/about");
    expect(href("/@modal/preview")).toBe("/preview");
    expect(normalizeRoutePattern("/(marketing)/(landing)/@modal/pricing/")).toBe(
      "/pricing",
    );
    expect(normalizeRoutePattern("/(group)/")).toBe("/");
  });

  test("dynamic [param] and multi-param routes interpolate and URL-encode safely", () => {
    expect(href("/blog/[slug]", { slug: "hello-world" })).toBe("/blog/hello-world");
    expect(href("/blog/[slug]", { slug: "café & thé?" })).toBe(
      "/blog/caf%C3%A9%20%26%20th%C3%A9%3F",
    );
    expect(href("/blog/[slug]", { slug: "100%" })).toBe("/blog/100%25");
    expect(
      href(
        "/store/[slug]/produit/[handle]",
        { slug: "ma-boutique", handle: "cidre-brut" },
        { query: { qty: 2 }, hash: "details" },
      ),
    ).toBe("/store/ma-boutique/produit/cidre-brut?qty=2#details");
  });

  test("catch-all [...path] accepts string or readonly string[]", () => {
    expect(href("/docs/[...path]", { path: "guides/routing" })).toBe(
      "/docs/guides/routing",
    );
    expect(
      href("/docs/[...path]", { path: ["guides", "typed links", "intro"] }),
    ).toBe("/docs/guides/typed%20links/intro");
  });

  test("optional catch-all [[...segments]] strips when omitted or empty", () => {
    expect(href("/shop/[[...segments]]")).toBe("/shop");
    expect(href("/shop/[[...segments]]", {})).toBe("/shop");
    expect(href("/shop/[[...segments]]", { segments: "" })).toBe("/shop");
    expect(href("/shop/[[...segments]]", { segments: [] })).toBe("/shop");
    expect(href("/shop/[[...segments]]", undefined, { query: { page: 2 } })).toBe(
      "/shop?page=2",
    );
    expect(
      href("/shop/[[...segments]]", { segments: ["shoes", "trail running"] }),
    ).toBe("/shop/shoes/trail%20running");
    expect(href("/shop/[[...segments]]", { segments: "shoes/trail" })).toBe(
      "/shop/shoes/trail",
    );
  });

  test("mixed required param + optional catch-all works cleanly", () => {
    expect(href("/[locale]/shop/[[...segments]]", { locale: "fr" })).toBe(
      "/fr/shop",
    );
    expect(
      href("/[locale]/shop/[[...segments]]", {
        locale: "fr",
        segments: ["pulls", "laine"],
      }),
    ).toBe("/fr/shop/pulls/laine");
  });

  test("root optional catch-all emits / when omitted", () => {
    const rootOpt = createHref(["/[[...slug]]"] as const);
    expect(rootOpt("/[[...slug]]")).toBe("/");
    expect(rootOpt("/[[...slug]]", { slug: [] })).toBe("/");
    expect(rootOpt("/[[...slug]]", { slug: ["a", "b"] })).toBe("/a/b");
  });

  test("isKnownRoute runtime guard", () => {
    expect(isKnownRoute(ROUTES, "/pricing")).toBe(true);
    expect(isKnownRoute(ROUTES, "/blog/[slug]")).toBe(true);
    expect(isKnownRoute(ROUTES, "/does-not-exist")).toBe(false);
  });
});

describe("createHref fail-closed runtime validation", () => {
  test("rejects unknown routes at runtime", () => {
    const untyped = href as unknown as (p: string) => string;
    expect(() => untyped("/does-not-exist")).toThrow(RouteHrefError);
    try {
      untyped("/does-not-exist");
    } catch (e) {
      expect((e as RouteHrefError).code).toBe("UNKNOWN_ROUTE");
    }
  });

  test("rejects missing or empty required params", () => {
    const untyped = href as unknown as (p: string, params?: unknown) => string;
    expect(() => untyped("/blog/[slug]")).toThrow(RouteHrefError);
    expect(() => untyped("/blog/[slug]", {})).toThrow(RouteHrefError);
    expect(() => href("/blog/[slug]", { slug: "" })).toThrow(RouteHrefError);
    expect(() => untyped("/docs/[...path]")).toThrow(RouteHrefError);
    expect(() => href("/docs/[...path]", { path: "" })).toThrow(RouteHrefError);
    expect(() => href("/docs/[...path]", { path: [] })).toThrow(RouteHrefError);
  });

  test("rejects path traversal and unsafe characters in params", () => {
    const badSegments = [
      "..",
      ".",
      "../admin",
      "a/b",
      "a\\b",
      "foo\0bar",
      "%2e%2e",
      "%2E",
      "a%2fb",
    ];
    for (const seg of badSegments) {
      expect(() => href("/blog/[slug]", { slug: seg })).toThrow(RouteHrefError);
      expect(() => href("/docs/[...path]", { path: ["ok", seg] })).toThrow(
        RouteHrefError,
      );
    }

    expect(() => href("/docs/[...path]", { path: "a/../b" })).toThrow(
      RouteHrefError,
    );
    expect(() => href("/docs/[...path]", { path: "/leading" })).toThrow(
      RouteHrefError,
    );
    expect(() => href("/docs/[...path]", { path: "trailing/" })).toThrow(
      RouteHrefError,
    );
    expect(() => href("/docs/[...path]", { path: "a//b" })).toThrow(
      RouteHrefError,
    );
  });

  test("rejects invalid route patterns at creation time", () => {
    expect(() => createHref(["no-leading-slash"] as const)).toThrow(
      RouteHrefError,
    );
    expect(() => createHref(["/blog/[slug]/[slug]"] as const)).toThrow(
      RouteHrefError,
    );
    expect(() => createHref(["/docs/[...rest]/tail"] as const)).toThrow(
      RouteHrefError,
    );
    expect(() => createHref(["/shop/[[...opt]]/tail"] as const)).toThrow(
      RouteHrefError,
    );
    expect(() => createHref(["/bad/[]"] as const)).toThrow(RouteHrefError);
  });

  test("rejects invalid hash control characters", () => {
    expect(() => href("/", { hash: "ok\nInjected" })).toThrow(RouteHrefError);
    expect(() => href("/", { hash: "ok\0" })).toThrow(RouteHrefError);
  });
});

// Compile-time type assertions (verified by `tsc --noEmit`).
// Never executed at runtime, only type-checked.
function _compileTimeTypeChecks() {
  // Valid calls
  const _a: string = href("/");
  const _b: string = href("/pricing", { query: { plan: "pro" }, hash: "faq" });
  const _c: string = href("/(marketing)/about");
  const _d: string = href("/blog/[slug]", { slug: "hello" });
  const _e: string = href("/docs/[...path]", { path: ["a", "b"] });
  const _f: string = href("/shop/[[...segments]]");
  const _g: string = href("/shop/[[...segments]]", { segments: ["x"] });
  const _h: ExtractRouteParams<"/blog/[slug]"> = { slug: "ok" };

  // Invalid calls — every @ts-expect-error MUST produce a real TS error
  // @ts-expect-error unknown route pattern must fail type-check
  href("/does-not-exist");

  // @ts-expect-error typo in static route must fail type-check
  href("/pricin");

  // @ts-expect-error missing required param on dynamic route
  href("/blog/[slug]");

  // @ts-expect-error misnamed param on dynamic route
  href("/blog/[slug]", { id: "1" });

  // @ts-expect-error missing second required param on multi-param route
  href("/store/[slug]/produit/[handle]", { slug: "shop" });

  // @ts-expect-error missing required catch-all param
  href("/docs/[...path]");

  // @ts-expect-error unknown option key on static route
  href("/pricing", { slug: "unexpected" });

  // @ts-expect-error misnamed param on optional catch-all route
  href("/shop/[[...segments]]", { wrong: "x" });

  void [_a, _b, _c, _d, _e, _f, _g, _h];
}
void _compileTimeTypeChecks;

describe("compile-time negative tsc checks on adopted PRISM kits", () => {
  const repoRoot = resolve(import.meta.dir, "../../../..");
  const tscCandidates = [
    join(repoRoot, "sites/blog/node_modules/.bin/tsc"),
    join(repoRoot, "sites/docs/node_modules/.bin/tsc"),
    join(repoRoot, "node_modules/.bin/tsc"),
  ];
  const tscBin = tscCandidates.find((p) => existsSync(p));

  function runTscCheck(source: string): { exitCode: number; output: string } {
    if (!tscBin) {
      throw new Error("tsc binary not found in workspace");
    }
    const dir = mkdtempSync(join(tmpdir(), "bext-routes-tsc-"));
    try {
      const entry = join(dir, "check.ts");
      const tsconfig = join(dir, "tsconfig.json");
      writeFileSync(entry, source, "utf8");
      writeFileSync(
        tsconfig,
        JSON.stringify({
          compilerOptions: {
            target: "ES2022",
            module: "ESNext",
            moduleResolution: "bundler",
            strict: true,
            noEmit: true,
            skipLibCheck: true,
          },
          files: [entry],
        }),
        "utf8",
      );
      const proc = Bun.spawnSync([tscBin, "-p", tsconfig, "--pretty", "false"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const output =
        new TextDecoder().decode(proc.stdout) +
        new TextDecoder().decode(proc.stderr);
      return { exitCode: proc.exitCode, output };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("valid internal links pass tsc --noEmit across adopted kits", () => {
    const uiRoutes = join(repoRoot, "sites/ui-prism/src/lib/routes.generated");
    const docsRoutes = join(
      repoRoot,
      "sites/docs-inklura-prism/src/lib/routes.generated",
    );
    const cbRoutes = join(
      repoRoot,
      "sites/commerces-bretons-prism/src/lib/routes.generated",
    );
    const aiRoutes = join(
      repoRoot,
      "sites/ai-ui-prism/src/lib/routes.generated",
    );

    const res = runTscCheck(`
      import { href as uiHref } from ${JSON.stringify(uiRoutes)};
      import { href as docsHref } from ${JSON.stringify(docsRoutes)};
      import { href as cbHref } from ${JSON.stringify(cbRoutes)};
      import { href as aiHref } from ${JSON.stringify(aiRoutes)};

      export const links = [
        uiHref("/"),
        uiHref("/docs"),
        uiHref("/charts/area"),
        uiHref("/examples/[slug]", { slug: "music" }),
        uiHref("/[...rest]", { rest: ["docs", "components", "button"] }),
        docsHref("/"),
        docsHref("/[...slug]", { slug: ["sdk", "routing"] }),
        cbHref("/", { hash: "communes" }),
        cbHref("/[...path]", { path: ["marches", "brest"] }),
        aiHref("/en"),
        aiHref("/fr"),
        aiHref("/paysagiste"),
      ];
    `);

    expect(res.exitCode).toBe(0);
    expect(res.output.trim()).toBe("");
  });

  test("broken internal links in adopted kits fail tsc --noEmit with TS2345/TS2554/TS2353", () => {
    const uiRoutes = join(repoRoot, "sites/ui-prism/src/lib/routes.generated");
    const aiRoutes = join(
      repoRoot,
      "sites/ai-ui-prism/src/lib/routes.generated",
    );

    // 1. Typo / non-existent route in ui-prism
    const typoRes = runTscCheck(`
      import { href } from ${JSON.stringify(uiRoutes)};
      export const bad = href("/typo-route");
    `);
    expect(typoRes.exitCode).not.toBe(0);
    expect(typoRes.output).toContain("TS2345");

    // 2. Missing required dynamic param in ui-prism (/examples/[slug])
    const missingParamRes = runTscCheck(`
      import { href } from ${JSON.stringify(uiRoutes)};
      export const bad = href("/examples/[slug]");
    `);
    expect(missingParamRes.exitCode).not.toBe(0);
    expect(missingParamRes.output).toContain("TS2554");

    // 3. Misnamed dynamic param in ui-prism (/examples/[slug])
    const wrongParamRes = runTscCheck(`
      import { href } from ${JSON.stringify(uiRoutes)};
      export const bad = href("/examples/[slug]", { wrong: "x" });
    `);
    expect(wrongParamRes.exitCode).not.toBe(0);
    expect(wrongParamRes.output).toMatch(/TS2353|TS2345/);

    // 4. Unknown locale route in ai-ui-prism (/de does not exist)
    const unknownLocaleRes = runTscCheck(`
      import { href } from ${JSON.stringify(aiRoutes)};
      export const bad = href("/de");
    `);
    expect(unknownLocaleRes.exitCode).not.toBe(0);
    expect(unknownLocaleRes.output).toContain("TS2345");
  });
});
