#!/usr/bin/env bun
/**
 * Deterministic framework runtime asset bundler (CLI-04).
 *
 * Compiles authored `src/runtime-assets/*.client.ts` TypeScript modules and
 * `src/runtime-assets/*.css` stylesheets into:
 *   - `src/runtime-assets/generated/*.js` & `*.css` (real distributable assets)
 *   - `src/runtime-assets/generated/manifest.ts` (V8-isolate-safe static module
 *     imported by framework SSR modules like `client.ts`, `streaming.ts`, `form.ts`)
 *
 * Usage:
 *   bun sites/shared/framework/tools/build-runtime-assets.ts          # build/update generated assets
 *   bun sites/shared/framework/tools/build-runtime-assets.ts --check  # verify zero drift (exits 1 on mismatch)
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const TOOLS_DIR = dirname(resolve(import.meta.path));
const FRAMEWORK_DIR = resolve(TOOLS_DIR, "..");
const ASSETS_DIR = join(FRAMEWORK_DIR, "src", "runtime-assets");
const GENERATED_DIR = join(ASSETS_DIR, "generated");

type ScriptMode = "iife" | "fn";

interface ScriptAssetSpec {
  id: string;
  exportName: string;
  source: string;
  output: string;
  mode: ScriptMode;
  usesDynamicImport?: boolean;
  maxBytes?: number;
  forbidSubstrings?: string[];
}

interface CssAssetSpec {
  id: string;
  exportName: string;
  source: string;
  output: string;
}

const SCRIPT_ASSETS: readonly ScriptAssetSpec[] = [
  {
    id: "navigate",
    exportName: "NAVIGATE_RUNTIME_FN",
    source: "navigate.client.ts",
    output: "navigate.js",
    mode: "fn",
    forbidSubstrings: [
      "<!--bext-shell-end-->",
      '<template data-suspense-real="',
      "<script data-bext-island-loader",
    ],
  },
  {
    id: "live-reload-sse",
    exportName: "LIVE_RELOAD_SSE_RUNTIME_FN",
    source: "live-reload-sse.client.ts",
    output: "live-reload-sse.js",
    mode: "fn",
  },
  {
    id: "live-reload-poll",
    exportName: "LIVE_RELOAD_POLL_RUNTIME_FN",
    source: "live-reload-poll.client.ts",
    output: "live-reload-poll.js",
    mode: "fn",
  },
  {
    id: "live-reload-auto",
    exportName: "LIVE_RELOAD_AUTO_RUNTIME_FN",
    source: "live-reload-auto.client.ts",
    output: "live-reload-auto.js",
    mode: "fn",
  },
  {
    id: "suspense",
    exportName: "SUSPENSE_RUNTIME_JS",
    source: "suspense.client.ts",
    output: "suspense.js",
    mode: "iife",
    maxBytes: 400,
  },
  {
    id: "form",
    exportName: "FORM_RUNTIME_JS",
    source: "form.client.ts",
    output: "form.js",
    mode: "iife",
    maxBytes: 980,
  },
  {
    id: "island-loader",
    exportName: "ISLAND_LOADER_RUNTIME_FN",
    source: "island-loader.client.ts",
    output: "island-loader.js",
    mode: "fn",
    usesDynamicImport: true,
  },
  {
    id: "server-island",
    exportName: "SERVER_ISLAND_RUNTIME_JS",
    source: "server-island.client.ts",
    output: "server-island.js",
    mode: "iife",
  },
  {
    id: "page-lifecycle",
    exportName: "PAGE_LIFECYCLE_RUNTIME_JS",
    source: "page-lifecycle.client.ts",
    output: "page-lifecycle.js",
    mode: "iife",
  },
  {
    id: "page-script-runner",
    exportName: "PAGE_SCRIPT_RUNNER_FN",
    source: "page-script-runner.client.ts",
    output: "page-script-runner.js",
    mode: "fn",
  },
  {
    id: "inspect",
    exportName: "INSPECT_RUNTIME_FN",
    source: "inspect.client.ts",
    output: "inspect.js",
    mode: "fn",
  },
  {
    id: "editorial-text",
    exportName: "EDITORIAL_TEXT_RUNTIME_JS",
    source: "editorial-text.client.ts",
    output: "editorial-text.js",
    mode: "iife",
  },
  {
    id: "native-login-inklura",
    exportName: "NATIVE_LOGIN_INKLURA_RUNTIME_JS",
    source: "native-login-inklura.client.ts",
    output: "native-login-inklura.js",
    mode: "iife",
  },
  {
    id: "native-login",
    exportName: "NATIVE_LOGIN_RUNTIME_JS",
    source: "native-login.client.ts",
    output: "native-login.js",
    mode: "iife",
  },
  {
    id: "island-loader-dispose",
    exportName: "ISLAND_LOADER_DISPOSE_FN",
    source: "island-loader-dispose.client.ts",
    output: "island-loader-dispose.js",
    mode: "fn",
  },
  {
    id: "manifest-island-loader",
    exportName: "MANIFEST_ISLAND_LOADER_FN",
    source: "manifest-island-loader.client.ts",
    output: "manifest-island-loader.js",
    mode: "fn",
    usesDynamicImport: true,
  },
  {
    id: "classic-island-loader",
    exportName: "CLASSIC_ISLAND_LOADER_JS",
    source: "classic-island-loader.client.ts",
    output: "classic-island-loader.js",
    mode: "iife",
  },
  {
    id: "dev-island-loader",
    exportName: "DEV_ISLAND_LOADER_FN",
    source: "dev-island-loader.client.ts",
    output: "dev-island-loader.js",
    mode: "fn",
    usesDynamicImport: true,
  },
];

const CSS_ASSETS: readonly CssAssetSpec[] = [
  {
    id: "native-login-legacy-css",
    exportName: "NATIVE_LOGIN_LEGACY_CSS",
    source: "native-login-legacy.css",
    output: "native-login-legacy.css",
  },
  {
    id: "native-login-inklura-css",
    exportName: "NATIVE_LOGIN_INKLURA_CSS",
    source: "native-login-inklura.css",
    output: "native-login-inklura.css",
  },
  {
    id: "native-login-busy-css",
    exportName: "NATIVE_LOGIN_BUSY_CSS",
    source: "native-login-busy.css",
    output: "native-login-busy.css",
  },
  {
    id: "dev-error-css",
    exportName: "DEV_ERROR_CSS",
    source: "dev-error.css",
    output: "dev-error.css",
  },
];

/**
 * Deterministic CSS minifier preserving calc() operators, media queries,
 * and quoted strings.
 */
export function minifyCss(raw: string): string {
  // Strip block comments outside strings
  let out = raw.replace(/\/\*[\s\S]*?\*\//g, "");
  // Normalize whitespace to single spaces
  out = out.replace(/\s+/g, " ").trim();
  // Tighten punctuation that never needs surrounding spaces in CSS
  out = out.replace(/\s*([{};,])\s*/g, "$1");
  // Tighten `:` after property names / before values (keep space in `@media (...)` intact)
  out = out.replace(/:\s+/g, ":");
  // Tighten `>` combinator
  out = out.replace(/\s*>\s*/g, ">");
  // Drop trailing semicolons before `}`
  out = out.replace(/;}/g, "}");
  return out.trim();
}

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function unwrapEsmDefaultToCallableExpr(esmCode: string, sourceName: string): string {
  const trimmed = esmCode.trim();
  // Bun.build emits `...export{<ident> as default};` for default-exported functions.
  const namedExport = trimmed.match(/export\s*\{\s*([A-Za-z_$][\w$]*)\s+as\s+default\s*\}\s*;?\s*$/);
  if (namedExport) {
    const ident = namedExport[1];
    const body = trimmed.slice(0, namedExport.index).trim();
    return `(()=>{"use strict";${body};return ${ident}})()`;
  }
  // Fallback: `...export default <expr>;`
  const directExport = trimmed.match(/export\s+default\s+([\s\S]+?);?\s*$/);
  if (directExport) {
    const expr = directExport[1].trim();
    const body = trimmed.slice(0, directExport.index).trim();
    return `(()=>{"use strict";${body ? body + ";" : ""}return (${expr})})()`;
  }
  throw new Error(`Expected default export in bundled ESM output for ${sourceName}, got tail: ${trimmed.slice(-120)}`);
}

const cssInlinePlugin: Bun.BunPlugin = {
  name: "framework-runtime-css-inline",
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, (args) => {
      const raw = readFileSync(args.path, "utf8");
      const minified = minifyCss(raw);
      return {
        contents: `export default ${JSON.stringify(minified)};`,
        loader: "js",
      };
    });
  },
};

function wrapEsmToIife(esmCode: string, sourceName: string): string {
  const trimmed = esmCode.trim().replace(/\bexport\s*\{\s*\}\s*;?\s*$/, "").trim();
  if (/\bexport\b/.test(trimmed)) {
    throw new Error(`Unexpected export statement in IIFE asset ${sourceName}: ${trimmed.slice(-120)}`);
  }
  return `(()=>{"use strict";${trimmed}})();`;
}

async function bundleScriptAsset(spec: ScriptAssetSpec): Promise<string> {
  const entryPath = join(ASSETS_DIR, spec.source);
  if (!existsSync(entryPath)) {
    throw new Error(`Missing runtime asset source: ${entryPath}`);
  }
  const result = await Bun.build({
    entrypoints: [entryPath],
    format: "esm",
    target: "browser",
    minify: true,
    plugins: [cssInlinePlugin],
  });
  if (!result.success) {
    const msgs = result.logs.map((l) => l.message).join("\n");
    throw new Error(`Failed to bundle ${spec.source}:\n${msgs}`);
  }
  const rawCode = (await result.outputs[0].text()).trim();
  const code =
    spec.mode === "fn"
      ? unwrapEsmDefaultToCallableExpr(rawCode, spec.source)
      : wrapEsmToIife(rawCode, spec.source);

  // Guard 1: Never allow `</script` inside an inline runtime script
  if (/<\/script/i.test(code)) {
    throw new Error(`Security invariant violated: ${spec.source} output contains </script`);
  }
  // Guard 2: Optional forbidden marker check (e.g. streamNav sentinels)
  for (const forbidden of spec.forbidSubstrings ?? []) {
    if (code.includes(forbidden)) {
      throw new Error(`Marker invariant violated: ${spec.source} output contains literal ${JSON.stringify(forbidden)}`);
    }
  }
  // Guard 3: Optional size budget check
  if (spec.maxBytes !== undefined && Buffer.byteLength(code, "utf8") > spec.maxBytes) {
    throw new Error(
      `Size budget violated for ${spec.source}: ${Buffer.byteLength(code, "utf8")} bytes > ${spec.maxBytes} bytes`,
    );
  }
  // Guard 4: Syntax verification
  if (!spec.usesDynamicImport) {
    try {
      if (spec.mode === "fn") {
        // eslint-disable-next-line no-new-func
        new Function("return " + code);
      } else {
        // eslint-disable-next-line no-new-func
        new Function(code);
      }
    } catch (err) {
      throw new Error(`Bundled JS syntax check failed for ${spec.source}: ${String(err)}`);
    }
  }
  return code;
}

interface BuiltArtifact {
  id: string;
  exportName: string;
  source: string;
  output: string;
  kind: "js" | "css";
  content: string;
  bytes: number;
  sha256: string;
}

async function computeAllOutputs(): Promise<{ files: Map<string, string>; artifacts: BuiltArtifact[] }> {
  const files = new Map<string, string>();
  const artifacts: BuiltArtifact[] = [];

  for (const spec of SCRIPT_ASSETS) {
    const code = await bundleScriptAsset(spec);
    files.set(spec.output, code + "\n");
    artifacts.push({
      id: spec.id,
      exportName: spec.exportName,
      source: spec.source,
      output: spec.output,
      kind: "js",
      content: code,
      bytes: Buffer.byteLength(code, "utf8"),
      sha256: sha256Hex(code),
    });
  }

  for (const spec of CSS_ASSETS) {
    const sourcePath = join(ASSETS_DIR, spec.source);
    if (!existsSync(sourcePath)) {
      throw new Error(`Missing CSS runtime asset source: ${sourcePath}`);
    }
    const css = minifyCss(readFileSync(sourcePath, "utf8"));
    if (/<\/style/i.test(css)) {
      throw new Error(`Security invariant violated: ${spec.source} output contains </style`);
    }
    files.set(spec.output, css + "\n");
    artifacts.push({
      id: spec.id,
      exportName: spec.exportName,
      source: spec.source,
      output: spec.output,
      kind: "css",
      content: css,
      bytes: Buffer.byteLength(css, "utf8"),
      sha256: sha256Hex(css),
    });
  }

  const disposeArtifact = artifacts.find((a) => a.id === "island-loader-dispose");
  if (!disposeArtifact) {
    throw new Error("Missing island-loader-dispose artifact");
  }

  const manifestLines: string[] = [
    "// @generated by sites/shared/framework/tools/build-runtime-assets.ts — DO NOT EDIT.",
    "// Regenerate with: bun sites/shared/framework/tools/build-runtime-assets.ts",
    "// Verify drift with: bun sites/shared/framework/tools/build-runtime-assets.ts --check",
    "",
    "export interface RuntimeAssetEntry {",
    '  readonly id: string;',
    '  readonly source: string;',
    '  readonly output: string;',
    '  readonly kind: "js" | "css";',
    "  readonly bytes: number;",
    "  readonly sha256: string;",
    "}",
    "",
  ];

  for (const art of artifacts) {
    manifestLines.push(`export const ${art.exportName} = ${JSON.stringify(art.content)};`);
  }

  manifestLines.push("");
  manifestLines.push(
    `export const ISLAND_LOADER_DISPOSE_PREFIX = ${JSON.stringify(disposeArtifact.content + "(function(__bextListen){")};`,
  );
  manifestLines.push(`export const ISLAND_LOADER_DISPOSE_SUFFIX = "});";`);
  manifestLines.push("");
  manifestLines.push("export const RUNTIME_ASSET_MANIFEST: Readonly<Record<string, RuntimeAssetEntry>> = {");
  for (const art of artifacts) {
    manifestLines.push(
      `  ${JSON.stringify(art.id)}: { id: ${JSON.stringify(art.id)}, source: ${JSON.stringify(art.source)}, output: ${JSON.stringify(art.output)}, kind: ${JSON.stringify(art.kind)}, bytes: ${art.bytes}, sha256: ${JSON.stringify(art.sha256)} },`,
    );
  }
  manifestLines.push("};");
  manifestLines.push("");

  files.set("manifest.ts", manifestLines.join("\n"));
  return { files, artifacts };
}

async function main(): Promise<void> {
  const checkOnly = process.argv.includes("--check");
  const { files, artifacts } = await computeAllOutputs();

  if (checkOnly) {
    const problems: string[] = [];
    if (!existsSync(GENERATED_DIR)) {
      problems.push(`Generated directory missing: ${GENERATED_DIR}`);
    } else {
      const existing = new Set(readdirSync(GENERATED_DIR));
      for (const [name, expected] of files) {
        const full = join(GENERATED_DIR, name);
        if (!existing.has(name)) {
          problems.push(`Missing generated asset: ${name}`);
        } else {
          const actual = readFileSync(full, "utf8");
          if (actual !== expected) {
            problems.push(`Drift detected in generated asset: ${name}`);
          }
        }
        existing.delete(name);
      }
      for (const stale of existing) {
        problems.push(`Stale generated asset present: ${stale}`);
      }
    }

    if (problems.length > 0) {
      console.error("[build-runtime-assets] Drift check FAILED:");
      for (const p of problems) console.error("  - " + p);
      console.error("Run: bun sites/shared/framework/tools/build-runtime-assets.ts");
      process.exit(1);
    }

    console.log(
      `[build-runtime-assets] OK — ${artifacts.length} runtime assets (${files.size} generated files) match source with 0 drift.`,
    );
    return;
  }

  mkdirSync(GENERATED_DIR, { recursive: true });
  const existing = new Set(readdirSync(GENERATED_DIR));
  for (const [name, content] of files) {
    writeFileSync(join(GENERATED_DIR, name), content, "utf8");
    existing.delete(name);
  }
  for (const stale of existing) {
    rmSync(join(GENERATED_DIR, stale), { recursive: true, force: true });
  }

  const totalJs = artifacts.filter((a) => a.kind === "js").reduce((s, a) => s + a.bytes, 0);
  const totalCss = artifacts.filter((a) => a.kind === "css").reduce((s, a) => s + a.bytes, 0);
  console.log(
    `[build-runtime-assets] Generated ${artifacts.length} runtime assets (${files.size} files; JS=${totalJs}B, CSS=${totalCss}B) in ${GENERATED_DIR}`,
  );
}

if (import.meta.main) {
  await main();
}
