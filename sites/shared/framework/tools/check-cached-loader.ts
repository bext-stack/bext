// Check: `cachedLoader` must never wrap a per-user or per-tenant loader.
//
// `cachedLoader` keys on host + path + params + query and deliberately ignores
// cookies and headers, so a wrapped loader that reads a session, a cookie, an
// auth header or a tenant serves one person's (or one workspace's) data to the
// next visitor of the same URL. This check reads every source file that calls
// `cachedLoader(`, takes the call's arguments and the bodies of the local
// functions they name (three levels deep, same file only), drops comments, and
// fails on any per-user or per-tenant signal.
//
// Limits (a guard against honest mistakes, not a proof): functions imported
// from another file are not followed, and a signal hidden behind an unusual
// name is not seen. Keep loaders that need the viewer out of `cachedLoader`.
//
// Usage: bun tools/check-cached-loader.ts [repo root]   (default: ../../.. from here)
// Known older findings live in `cached-loader-baseline.json` (path + signal);
// only findings not listed there fail. Shrink the baseline, never grow it.

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, relative, resolve } from "node:path";

export interface CachedLoaderFinding { path: string; line: number; signal: string; kind: "user" | "tenant" }

const SIGNALS: { kind: "user" | "tenant"; name: string; re: RegExp }[] = [
  { kind: "user", name: "cookie", re: /\bcookies?\b/i },
  { kind: "user", name: "session", re: /\b(?:get|read|require|load|resolve)?Session\b|\bsession(?:Token|Id|User)?\b/ },
  { kind: "user", name: "authorization", re: /\bauthorization\b/i },
  { kind: "user", name: "user", re: /\b(?:currentUser|getUser|requireUser|userId|viewer)\b/ },
  { kind: "user", name: "auth", re: /\b(?:requireAuth|getAuth|resolveFrontendEditor|manageSession|signedIn)\b/ },
  { kind: "tenant", name: "tenant", re: /\b(?:tenantId|tenant|workspaceId|activeSiteId|siteIdFromSession)\b/ },
];

/** Source with comments blanked (newlines kept so line numbers hold). Strings are kept:
 *  `headers.get("cookie")` is a signal. */
export function stripComments(src: string): string {
  let out = "", i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") { out += " "; i++; } continue; }
    if (c === "/" && n === "*") {
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) { out += src[i] === "\n" ? "\n" : " "; i++; }
      out += "  "; i += 2; continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const q = c; out += c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === "\\") { out += src[i++]; } out += src[i++] ?? ""; }
      out += src[i++] ?? ""; continue;
    }
    out += c; i++;
  }
  return out;
}

/** Index just past the bracket matching the one at `open` (`(`, `{` or `[`), skipping strings. */
function matchBracket(src: string, open: number): number {
  const pairs: Record<string, string> = { "(": ")", "{": "}", "[": "]" };
  const stack: string[] = [];
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      const q = c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; }
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) { stack.pop(); if (!stack.length) return i + 1; }
  }
  return src.length;
}

/** Body text of a local function or arrow bound to `name`, or null. */
function localFunction(src: string, name: string): string | null {
  const decl = new RegExp(`(?:function\\s*\\*?\\s+${name}\\s*(?:<[^>]*>)?\\s*\\(|(?:const|let|var)\\s+${name}\\s*(?::[^=]+)?=\\s*(?:async\\s+)?(?:function\\b[^(]*)?\\(?)`).exec(src);
  if (!decl) return null;
  // From the declaration, take the parameter list and the body that follows it.
  let i = decl.index + decl[0].length - 1;
  if (src[i] === "(") i = matchBracket(src, i);
  const brace = src.indexOf("{", i), arrow = src.indexOf("=>", i);
  if (arrow !== -1 && (brace === -1 || arrow < brace)) {
    const after = src.slice(arrow + 2).match(/^\s*/)![0].length + arrow + 2;
    if (src[after] === "{" || src[after] === "(") return src.slice(decl.index, matchBracket(src, after));
    const end = src.indexOf("\n", after);
    return src.slice(decl.index, end === -1 ? src.length : end);
  }
  if (brace === -1) return null;
  return src.slice(decl.index, matchBracket(src, brace));
}

/** Findings for one file's source. */
export function findCachedLoaderViolations(path: string, source: string): CachedLoaderFinding[] {
  const src = stripComments(source), out: CachedLoaderFinding[] = [];
  const call = /\bcachedLoader\s*(?:<[^()]*?>)?\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = call.exec(src))) {
    // Skip the import / export lines and the definition itself.
    const lineStart = src.lastIndexOf("\n", m.index) + 1;
    if (/^\s*(?:import|export\s*\{|export\s+function\s+cachedLoader)/.test(src.slice(lineStart, m.index + 1)) || /function\s+cachedLoader/.test(src.slice(lineStart, m.index + m[0].length))) continue;
    const open = m.index + m[0].length - 1, args = src.slice(open, matchBracket(src, open));
    const line = src.slice(0, m.index).split("\n").length;
    const texts = [args], seen = new Set<string>();
    let frontier = [args];
    for (let depth = 0; depth < 3 && frontier.length; depth++) {
      const next: string[] = [];
      for (const t of frontier) {
        for (const id of new Set(t.match(/\b[A-Za-z_$][\w$]*\b/g) || [])) {
          if (seen.has(id) || id === "cachedLoader") continue;
          seen.add(id);
          const body = localFunction(src, id);
          if (body) { texts.push(body); next.push(body); }
        }
      }
      frontier = next;
    }
    const all = texts.join("\n");
    for (const s of SIGNALS) if (s.re.test(all)) out.push({ path, line, signal: s.name, kind: s.kind });
  }
  return out;
}

const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".bext", "target", "vendor",
  "public", "data", "uploads", "backups", "assets", "static", "out", "coverage",
]);
function* sourceFiles(dir: string): Generator<string> {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const name = e.name;
    if (SKIP_DIRS.has(name) || name.startsWith(".") || e.isSymbolicLink()) continue;
    const p = join(dir, name);
    if (e.isDirectory()) yield* sourceFiles(p);
    else if (e.isFile() && /\.(?:ts|tsx|js|jsx|mjs)$/.test(name) && !/\.(?:test|spec)\.|\.generated\.|\.d\.ts$/.test(name)) yield p;
  }
}

/** Scan `<root>/sites` (every site present in this checkout) and `<root>/packages`. */
export function scanRepo(root: string): CachedLoaderFinding[] {
  const out: CachedLoaderFinding[] = [];
  for (const top of ["sites", "packages"]) {
    for (const file of sourceFiles(join(root, top))) {
      if (file.endsWith(join("framework", "src", "cached-loader.ts")) || file.includes(join("framework", "tools", "check-cached-loader"))) continue;
      let text: string; try { text = readFileSync(file, "utf8"); } catch { continue; }
      if (!text.includes("cachedLoader")) continue;
      out.push(...findCachedLoaderViolations(relative(root, file), text));
    }
  }
  return out;
}

export interface BaselineEntry { path: string; signal: string; reason: string }
export function loadBaseline(): BaselineEntry[] {
  const p = join(import.meta.dir, "cached-loader-baseline.json");
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")).findings as BaselineEntry[]) : [];
}
export function newFindings(found: CachedLoaderFinding[], baseline: BaselineEntry[]): CachedLoaderFinding[] {
  return found.filter(f => !baseline.some(b => b.path === f.path && b.signal === f.signal));
}

if (import.meta.main) {
  const root = resolve(process.argv[2] || join(import.meta.dir, "../../../.."));
  const found = scanRepo(root), fresh = newFindings(found, loadBaseline());
  for (const f of found) console.log(`${fresh.includes(f) ? "FAIL" : "baseline"} ${f.path}:${f.line} cachedLoader wraps a per-${f.kind} loader (${f.signal})`);
  if (fresh.length) {
    console.error(`${fresh.length} cachedLoader use(s) on per-user or per-tenant loaders. Remove the wrapper, or key the data elsewhere.`);
    process.exit(1);
  }
  console.log(`check-cached-loader: ok (${found.length} baseline finding(s))`);
}
