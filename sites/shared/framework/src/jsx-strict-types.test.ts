// Automated verification for CLI-06: Strict JSX typings by default.
//
// Proves:
//   1. `jsx-strict-types.test-d.tsx` compiles cleanly with ONLY
//      `jsx: "react-jsx"` + `jsxImportSource: "@bext-stack/framework"` (no
//      `"types": ["@bext-stack/framework/jsx"]` opt-in), verifying both
//      positive valid HTML/SVG/component cases and all `@ts-expect-error`
//      negative cases.
//   2. SVG camelCase misuse (`strokeWidth`, `strokeLinecap`, `strokeLinejoin`,
//      `fillRule`, `clipRule`, `strokeDasharray`) and React HTML aliases
//      (`className`, `htmlFor`) produce real TS2322 compile errors by default
//      (both for `@bext-stack/framework` and `@bext-stack/framework/signals`).
//   3. 100% of PRISM kit & site tsconfigs under `sites/` use strict JSX
//      typings by default without legacy opt-in boilerplate.

import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const FRAMEWORK_DIR = resolve(import.meta.dir, "..");
const SITES_DIR = resolve(FRAMEWORK_DIR, "../..");
const TSC_BIN = resolve(SITES_DIR, "node_modules/.bin/tsc");

function runTsc(tsconfigPath: string): { status: number; output: string } {
  const proc = Bun.spawnSync([TSC_BIN, "--noEmit", "-p", tsconfigPath, "--pretty", "false"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    status: proc.exitCode ?? 1,
    output: (proc.stdout?.toString() ?? "") + (proc.stderr?.toString() ?? ""),
  };
}

function makeDefaultTsconfig(include: string[]) {
  return JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "bundler",
        jsx: "react-jsx",
        jsxImportSource: "@bext-stack/framework",
        strict: true,
        skipLibCheck: true,
        noEmit: true,
        types: [],
        paths: {
          "@bext-stack/framework": [join(FRAMEWORK_DIR, "src/index.ts")],
          "@bext-stack/framework/jsx-runtime": [join(FRAMEWORK_DIR, "src/jsx.ts")],
          "@bext-stack/framework/jsx-dev-runtime": [join(FRAMEWORK_DIR, "src/jsx.ts")],
          "@bext-stack/framework/signals": [join(FRAMEWORK_DIR, "src/signals/index.ts")],
          "@bext-stack/framework/signals/jsx-runtime": [join(FRAMEWORK_DIR, "src/signals/jsx.ts")],
          "@bext-stack/framework/signals/jsx-dev-runtime": [join(FRAMEWORK_DIR, "src/signals/jsx.ts")],
          "@bext-stack/framework/*": [join(FRAMEWORK_DIR, "src/*")],
        },
      },
      include,
    },
    null,
    2,
  );
}

describe("strict JSX typings by default (CLI-06)", () => {
  test("positive + @ts-expect-error suite passes with default jsxImportSource (base + signals, no opt-in types)", () => {
    const dir = mkdtempSync(join(tmpdir(), "bext-jsx-strict-pos-"));
    try {
      writeFileSync(
        join(dir, "tsconfig.json"),
        makeDefaultTsconfig([
          join(FRAMEWORK_DIR, "src/jsx-strict-types.test-d.tsx"),
          "signals-valid.tsx",
        ]),
        "utf8",
      );
      writeFileSync(
        join(dir, "signals-valid.tsx"),
        `/** @jsxImportSource @bext-stack/framework/signals */
import { signal } from "@bext-stack/framework/signals";
const n = signal(2);
export const GoodSignals = () => (
  <svg viewBox="0 0 24 24" stroke-width={n}>
    <path d="M0 0" stroke-linecap="round" />
  </svg>
);
export const BadSignalsSvg = () => (
  // @ts-expect-error SVG presentation attr must be kebab-case even under signals runtime
  <svg viewBox="0 0 24 24" strokeWidth={2} />
);
`,
        "utf8",
      );
      const res = runTsc(join(dir, "tsconfig.json"));
      expect(res.status, res.output).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("rejects SVG camelCase misuse and React className/htmlFor by default without opt-in", () => {
    const dir = mkdtempSync(join(tmpdir(), "bext-jsx-strict-neg-"));
    try {
      writeFileSync(join(dir, "tsconfig.json"), makeDefaultTsconfig(["*.tsx"]), "utf8");
      writeFileSync(
        join(dir, "bad.tsx"),
        `export const BadSvg = () => (
  <svg viewBox="0 0 24 24" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path fillRule="evenodd" clipRule="evenodd" d="M0 0" />
    <circle cx={12} cy={12} r={8} strokeDasharray="4 2" />
  </svg>
);

export const BadHtml = () => (
  <div className="box">
    <label htmlFor="x">X</label>
  </div>
);
`,
        "utf8",
      );
      const res = runTsc(join(dir, "tsconfig.json"));
      expect(res.status).not.toBe(0);
      expect(res.output).toContain("error TS2322");
      expect(res.output).toContain("strokeWidth");
      expect(res.output).toContain("fillRule");
      expect(res.output).toContain("strokeDasharray");
      expect(res.output).toContain("className");
      expect(res.output).toContain("htmlFor");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("strict JSX definitions have no permissive [attr: string]: unknown catch-all on HTML/SVG", () => {
    const jsxTypes = readFileSync(join(FRAMEWORK_DIR, "src/jsx-types.ts"), "utf8");
    const jsxDtsCode = readFileSync(join(FRAMEWORK_DIR, "jsx.d.ts"), "utf8")
      .split("\n")
      .filter((l) => !l.trim().startsWith("//"))
      .join("\n");

    const htmlBlock = jsxTypes.match(/export interface HTMLAttributes[\s\S]*?\n\}/)?.[0] ?? "";
    const svgBlock = jsxTypes.match(/export interface SVGAttributes[\s\S]*?\n\}/)?.[0] ?? "";
    expect(htmlBlock.length).toBeGreaterThan(0);
    expect(svgBlock.length).toBeGreaterThan(0);
    expect(htmlBlock).not.toMatch(/\[\s*\w+\s*:\s*string\s*\]/);
    expect(svgBlock).not.toMatch(/\[\s*\w+\s*:\s*string\s*\]/);
    expect(jsxDtsCode).not.toMatch(/\[\s*\w+\s*:\s*string\s*\]/);
  });

  test("100% of PRISM kit and site tsconfigs under sites/ use strict JSX typings by default", () => {
    const prismTsconfigs: string[] = [];
    const violations: string[] = [];

    const SKIP_DIRS = new Set([
      "node_modules", "dist", "build", "src", "public", "data",
      "tests", "test", "content", "assets", "migrations", "docs",
      "scripts", "coverage", "out", "static", "uploads", "backups",
    ]);

    function walk(dir: string, depth: number) {
      if (depth > 4) return;
      for (const entry of readdirSync(dir)) {
        if (entry.startsWith(".") || entry.startsWith("_") || entry.startsWith("backups") || SKIP_DIRS.has(entry)) {
          continue;
        }
        const full = join(dir, entry);
        let st;
        try {
          st = statSync(full);
        } catch {
          continue;
        }
        if (st.isDirectory()) {
          walk(full, depth + 1);
        } else if (entry === "tsconfig.json") {
          const raw = readFileSync(full, "utf8");
          const stripped = raw
            .split("\n")
            .filter((l) => !l.trim().startsWith("//"))
            .join("\n");
          let parsed: any;
          try {
            parsed = JSON.parse(stripped);
          } catch {
            continue;
          }
          const baseCo =
            parsed.extends === "@bext-stack/framework/tsconfig.base.json"
              ? JSON.parse(readFileSync(join(FRAMEWORK_DIR, "tsconfig.base.json"), "utf8")).compilerOptions ?? {}
              : {};
          const co = { ...baseCo, ...(parsed.compilerOptions ?? {}) };
          const jis = co.jsxImportSource;
          const isFrameworkSelf = full === join(FRAMEWORK_DIR, "tsconfig.json");
          if (jis !== "@bext-stack/framework" && !isFrameworkSelf) continue;

          prismTsconfigs.push(full);

          if (co.jsx !== "react-jsx" && co.jsx !== "react-jsxdev") {
            violations.push(`${full}: jsx must be react-jsx (got ${String(co.jsx)})`);
          }
          if (co.strict !== true) {
            violations.push(`${full}: compilerOptions.strict must be true`);
          }
          if (Array.isArray(co.types) && co.types.includes("@bext-stack/framework/jsx")) {
            violations.push(`${full}: redundant opt-in "@bext-stack/framework/jsx" in types`);
          }
          if (
            Array.isArray(parsed.files) &&
            parsed.files.some((f: string) => f.endsWith("framework/jsx.d.ts"))
          ) {
            violations.push(`${full}: redundant opt-in framework/jsx.d.ts in files`);
          }
        }
      }
    }

    walk(SITES_DIR, 0);

    expect(prismTsconfigs.length).toBeGreaterThanOrEqual(140);
    expect(violations).toEqual([]);
  });
});
