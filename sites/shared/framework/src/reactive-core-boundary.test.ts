// Reactive core boundary verification (CLI-05 — plan/adr-reactive-core.md).
//
// Proves:
//   1. The chosen signals core (`@bext-stack/framework/signals`) works cleanly
//      (signal, computed, effect, batch, untracked, isSignal, signalsIsland).
//   2. Default product exports (`src/index.ts`, `src/signals/index.ts`, and
//      non-`./experimental/*` entries in `package.json`) do NOT re-export
//      resumable, cells, React/Solid/Preact adapters, or Next shims.
//   3. Every `package.json` export target resolves to an existing file on disk,
//      moved experimental modules live under `experimental/`, and `src/` has
//      zero broken relative imports.

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import * as frameworkBarrel from "./index";
import * as signalsBarrel from "./signals/index";
import {
  batch,
  computed,
  effect,
  h,
  isSignal,
  signal,
  signalsIsland,
  untracked,
} from "./signals/index";

const FRAMEWORK_ROOT = resolve(import.meta.dir, "..");
const SRC_DIR = resolve(FRAMEWORK_ROOT, "src");
const EXPERIMENTAL_DIR = resolve(FRAMEWORK_ROOT, "experimental");

describe("CLI-05: chosen signals reactive core", () => {
  test("signal, computed, effect, batch, untracked, and isSignal work cleanly", () => {
    const count = signal(2);
    const factor = signal(3);
    const product = computed(() => count.value * factor.value);

    expect(isSignal(count)).toBe(true);
    expect(isSignal(product)).toBe(true);
    expect(isSignal({ value: 1 })).toBe(false);
    expect(product.value).toBe(6);

    const seen: number[] = [];
    const dispose = effect(() => {
      seen.push(product.value);
    });
    expect(seen).toEqual([6]);

    // Batch coalesces multiple signal writes into a single effect run.
    batch(() => {
      count.value = 4;
      factor.value = 5;
    });
    expect(product.value).toBe(20);
    expect(seen).toEqual([6, 20]);

    // Untracked reads do not subscribe the active effect.
    const extra = signal(100);
    let runs = 0;
    const disposeUntracked = effect(() => {
      void count.value;
      void untracked(() => extra.value);
      runs++;
    });
    expect(runs).toBe(1);
    extra.value = 200;
    expect(runs).toBe(1);
    count.value = 5;
    expect(runs).toBe(2);
    expect(seen).toEqual([6, 20, 25]);

    dispose();
    disposeUntracked();
    count.value = 99;
    expect(seen).toEqual([6, 20, 25]);
  });

  test("signalsIsland renders a server island host with reactive markers", () => {
    function Counter(props: { start: number }) {
      const n = signal(props.start);
      return h("button", { type: "button" }, "Count: ", n);
    }

    const html = String(signalsIsland("Counter", Counter, { start: 7 }, { lazy: "visible" }));
    expect(html).toContain('data-component="Counter"');
    expect(html).toContain('data-runtime="signals"');
    expect(html).toContain('data-lazy="visible"');
    expect(html).toContain("<!--bs0-->7<!--/bs0-->");
  });
});

describe("CLI-05: product boundary — no experimental cores, adapters, or Next shims", () => {
  const FORBIDDEN_SYMBOLS = [
    // Resumable
    "resumableIsland",
    "renderResumableToString",
    "wrapResumableIsland",
    "resumeIsland",
    "__rsig",
    "__rcomp",
    "__rread",
    "__rhref",
    // Cells
    "cell",
    "cellClient",
    "callCell",
    "CellCallError",
    // React / Solid / Preact adapters
    "renderReact",
    "renderReactElement",
    "Island",
    "islandLoaderScript",
    "renderSolid",
    "renderPreact",
    "renderPreactComponent",
    // Next shims
    "NextRequest",
    "NextResponse",
    "useRouter",
    "usePathname",
    "useSearchParams",
  ];

  test("default barrel src/index.ts exports no experimental reactive/adapter/shim symbols", () => {
    const keys = Object.keys(frameworkBarrel);
    for (const sym of FORBIDDEN_SYMBOLS) {
      expect(keys).not.toContain(sym);
    }
  });

  test("product signals barrel src/signals/index.ts exports no resumable symbols", () => {
    const keys = Object.keys(signalsBarrel);
    for (const sym of FORBIDDEN_SYMBOLS) {
      expect(keys).not.toContain(sym);
    }
    expect(keys).toContain("signal");
    expect(keys).toContain("computed");
    expect(keys).toContain("effect");
    expect(keys).toContain("batch");
    expect(keys).toContain("signalsIsland");
  });

  test("package.json non-./experimental/* exports exclude resumable, cells, react/solid/preact, and next/*", () => {
    const pkg = JSON.parse(readFileSync(join(FRAMEWORK_ROOT, "package.json"), "utf8")) as {
      exports: Record<string, string>;
    };

    const productSubpaths = Object.keys(pkg.exports).filter(
      (k) => !k.startsWith("./experimental/"),
    );

    const forbiddenPatterns = [
      /^\.\/resumable(\/|$)/,
      /^\.\/signals\/resum/,
      /^\.\/cells(\/|$)/,
      /^\.\/react(\/|$)/,
      /^\.\/island-react(\/|$)/,
      /^\.\/solid(\/|$)/,
      /^\.\/preact(\/|$)/,
      /^\.\/next(\/|$)/,
    ];

    for (const subpath of productSubpaths) {
      for (const re of forbiddenPatterns) {
        expect(re.test(subpath)).toBe(false);
      }
      // No product export may point into ./experimental/
      expect(pkg.exports[subpath].startsWith("./experimental/")).toBe(false);
    }

    // Every export target (product AND experimental) must exist on disk.
    for (const [subpath, target] of Object.entries(pkg.exports)) {
      const fullPath = resolve(FRAMEWORK_ROOT, target);
      expect(existsSync(fullPath)).toBe(true);
      if (subpath.startsWith("./experimental/")) {
        expect(target.startsWith("./experimental/")).toBe(true);
      }
    }
  });

  test("moved experimental modules live under experimental/ and self-contained ones load", async () => {
    const expectedExperimentalFiles = [
      "resumable/index.ts",
      "resumable/resumable.ts",
      "resumable/resume-client.ts",
      "cells.ts",
      "cells-client.ts",
      "react.ts",
      "island-react.ts",
      "solid.ts",
      "preact.ts",
      "next/index.ts",
      "next/link.tsx",
      "next/image.tsx",
      "next/navigation.ts",
      "next/headers.ts",
      "next/font.ts",
      "next/server.ts",
      "next/dynamic.ts",
      "next/cache.ts",
      "next/script.tsx",
    ];
    for (const rel of expectedExperimentalFiles) {
      expect(existsSync(join(EXPERIMENTAL_DIR, rel))).toBe(true);
    }

    // Moved adapters and shims must no longer exist under src/.
    for (const removed of [
      "react.ts",
      "island-react.ts",
      "solid.ts",
      "preact.ts",
      "cells-client.ts",
      "signals/resumable.ts",
      "next",
    ]) {
      expect(existsSync(join(SRC_DIR, removed))).toBe(false);
    }

    const resumableMod = await import("../experimental/resumable/index");
    expect(typeof resumableMod.resumableIsland).toBe("function");
    expect(typeof resumableMod.resumeIsland).toBe("function");

    const cellsMod = await import("../experimental/cells");
    expect(typeof cellsMod.cell).toBe("function");

    const cellsClientMod = await import("../experimental/cells-client");
    expect(typeof cellsClientMod.cellClient).toBe("function");
    expect(typeof cellsClientMod.callCell).toBe("function");
  });

  test("zero broken relative imports across sites/shared/framework/src", () => {
    const tsFiles: string[] = [];
    function walk(dir: string) {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        const st = statSync(full);
        if (st.isDirectory()) walk(full);
        else if (/\.(ts|tsx|mjs)$/.test(entry) && !entry.endsWith(".d.ts")) {
          tsFiles.push(full);
        }
      }
    }
    walk(SRC_DIR);

    // Use Bun's real TS/TSX AST scanner (matching each file's extension) so doc
    // comments and codegen template strings (e.g. build.ts / serve.ts) are not
    // mistaken for live imports.
    const tsScanner = new Bun.Transpiler({ loader: "ts" });
    const tsxScanner = new Bun.Transpiler({ loader: "tsx" });
    const jsScanner = new Bun.Transpiler({ loader: "js" });
    const broken: string[] = [];

    for (const file of tsFiles) {
      const content = readFileSync(file, "utf8");
      const scanner = file.endsWith(".tsx")
        ? tsxScanner
        : file.endsWith(".mjs")
          ? jsScanner
          : tsScanner;
      for (const imp of scanner.scanImports(content)) {
        const spec = imp.path;
        if (!spec.startsWith(".")) continue;
        // Support ESM `.js` specifiers referencing `.ts`/`.tsx` sources.
        const stripped = spec.replace(/\.js$/, "");
        const base = resolve(dirname(file), spec);
        const strippedBase = resolve(dirname(file), stripped);
        const candidates = [
          base,
          `${base}.ts`,
          `${base}.tsx`,
          `${base}.js`,
          `${base}.mjs`,
          `${base}.json`,
          `${strippedBase}.ts`,
          `${strippedBase}.tsx`,
          join(base, "index.ts"),
          join(base, "index.tsx"),
        ];
        if (!candidates.some((c) => existsSync(c))) {
          broken.push(`${file} -> ${spec}`);
        }
      }
    }

    expect(broken).toEqual([]);
  });
});
