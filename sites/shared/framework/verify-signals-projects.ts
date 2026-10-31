// Headless verifier for ui.bext.dev signals play projects.
//
//   bun run verify-signals-projects.ts <abs-path-to-play-signals-N.ts> <ExportName>
//
// For every project in the file, finds the "use signals" island file (the one
// with the @jsxImportSource pragma), transpiles it the way play does (classic
// pragma H), evals it with the REAL vendored signals runtime bound as H, then
// SSRs + hydrates it in a linkedom DOM and asserts it renders without throwing.
// This catches transpile/signal/render/hydrate breakage before it ships.
import { parseHTML } from "linkedom";
import { readFileSync } from "fs";

const [, , filePath, exportName] = process.argv;
if (!filePath || !exportName) { console.error("usage: bun run verify-signals-projects.ts <file> <ExportName>"); process.exit(2); }

const dom = parseHTML("<html><body></body></html>");
const win: any = {};
(globalThis as any).window = win;
(globalThis as any).document = dom.document;
(globalThis as any).Node = dom.Node; (globalThis as any).Comment = dom.Comment; (globalThis as any).HTMLElement = dom.HTMLElement;
const bundle = readFileSync("/home/infra-sj278/bext/sites/play/public/vendor/signals/signals.js", "utf8");
new Function("window", bundle + "; window.BextSignals = BextSignals;")(win);
const B = win.BextSignals;

const tx = new Bun.Transpiler({ loader: "tsx", tsconfig: JSON.stringify({ compilerOptions: { jsx: "react", jsxFactory: "H", jsxFragmentFactory: "Fragment" } }) });

function evalIsland(code: string): any {
  let js = tx.transformSync(code);
  // Emulate play's commonjs interop (Babel modules:commonjs): rewrite imports to
  // require() and exports to module.exports.
  js = js.replace(/import\s+\{([^}]*)\}\s+from\s+(['"][^'"]+['"]);?/g, "const {$1} = require($2);");
  js = js.replace(/import\s+([A-Za-z0-9_]+)\s+from\s+(['"][^'"]+['"]);?/g, "const $1 = (require($2).default || require($2));");
  js = js.replace(/import\s+\*\s+as\s+([A-Za-z0-9_]+)\s+from\s+(['"][^'"]+['"]);?/g, "const $1 = require($2);");
  js = js.replace(/^\s*import\s+(['"][^'"]+['"]);?\s*$/gm, "");
  js = js.replace(/export\s+default\s+function\s+([A-Za-z0-9_]+)/, "module.exports.default = function $1");
  js = js.replace(/export\s+default\s+function/, "module.exports.default = function");
  js = js.replace(/export\s+function\s+([A-Za-z0-9_]+)/g, "module.exports.$1 = function $1");
  js = js.replace(/export\s+(const|let|var)\s+/g, "$1 ");
  const mod: any = { exports: {} };
  const req = (s: string) => B; // signals imports → runtime; (islands shouldn't import siblings)
  new Function("require", "module", "exports", "H", "Fragment", js)(req, mod, mod.exports, B.h, B.Fragment);
  return mod.exports;
}

const mod = await import(filePath);
const MAP = mod[exportName];
if (!MAP) { console.error("export " + exportName + " not found in " + filePath); process.exit(2); }

let ok = 0, fail = 0;
for (const slug of Object.keys(MAP)) {
  const proj = MAP[slug];
  const files: Record<string, string> = proj.files || {};
  const islandPath = Object.keys(files).find((p) => /@jsxImportSource\s+@bext-stack\/framework\/signals/.test(files[p]));
  if (!islandPath) { console.error(`✗ ${slug}: no "use signals" island file (missing @jsxImportSource pragma)`); fail++; continue; }
  // page must embed the island via signalsIsland(...)
  const hasPage = Object.keys(files).some((p) => /signalsIsland\s*\(/.test(files[p]));
  try {
    // Parse-check EVERY .ts(x) file — including page.tsx, which the island eval
    // below never touches. A JSX syntax error anywhere (e.g. a literal `<Show>`
    // in prose that the parser reads as an unclosed tag) must fail here, not
    // only in the browser play compiler.
    for (const p of Object.keys(files)) {
      if (!/\.(t|j)sx?$/.test(p)) continue;
      try { tx.transformSync(files[p]); }
      catch (e: any) { throw new Error(`${p} failed to parse: ${((e && e.message) || String(e)).split("\n")[0]}`); }
    }
    const ex = evalIsland(files[islandPath]);
    const Comp = ex.default || ex[Object.keys(ex)[0]];
    if (typeof Comp !== "function") throw new Error("island has no component export");
    const res = B.renderSignalsToString(Comp, {});
    if (!res.html || !res.html.length) throw new Error("empty SSR output");
    dom.document.body.innerHTML = '<div data-bext-island="1" data-runtime="signals">' + res.html + "</div>";
    const host = dom.document.querySelector("[data-bext-island]");
    B.hydrateSignalsIsland(host, Comp, {});
    if (!hasPage) throw new Error("no page file calls signalsIsland(...)");
    console.log(`✓ ${slug}  (island ${islandPath}, ${res.markerCount} bindings)`);
    ok++;
  } catch (e: any) {
    console.error(`✗ ${slug}: ${e && e.message || e}`);
    fail++;
  }
}
console.log(`\n${ok} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
