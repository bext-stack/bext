/**
 * Canonical PRISM route precedence and matching for TypeScript.
 *
 * Mirrors `crates/bext-core/src/route/prism_match.rs` so dev (`serve.ts`),
 * standalone Bun builds (`standalone.ts`), production builds (`build.ts`),
 * and programmatic routers (`router.ts`) agree 100% with `bext-server`:
 *
 *  - Precedence is decided segment-by-segment, left to right:
 *    `Literal < [param] < [...rest] < [[...opt]]`.
 *  - A shorter exact pattern precedes a longer pattern with the same prefix.
 *  - Empty-tail deferral: a catch-all matching its own prefix (0 trailing
 *    segments) yields to any non-catch-all route that matches the URL,
 *    even if the catch-all had a more specific earlier prefix.
 *  - Malformed percent-encoding in dynamic segments fails cleanly (returns
 *    `null`) instead of throwing `URIError`.
 */

const enum SegmentKind {
  Literal = 0,
  Param = 1,
  CatchAll = 2,
  OptionalCatchAll = 3,
}

function segmentKind(segment: string): SegmentKind {
  if (segment.startsWith("[[...") && segment.endsWith("]]") && segment.length > 7) {
    return SegmentKind.OptionalCatchAll;
  }
  if (segment.startsWith("[...") && segment.endsWith("]") && segment.length > 5) {
    return SegmentKind.CatchAll;
  }
  if (segment.startsWith("[") && segment.endsWith("]") && segment.length > 2) {
    return SegmentKind.Param;
  }
  // Support Express-style `:param` / `:rest+` used by `router.ts`.
  if (segment.startsWith(":") && segment.endsWith("+") && segment.length > 2) {
    return SegmentKind.CatchAll;
  }
  if (segment.startsWith(":") && segment.length > 1) {
    return SegmentKind.Param;
  }
  return SegmentKind.Literal;
}

function splitSegments(path: string): string[] {
  return path.split("/").filter(Boolean);
}

function safeDecode(seg: string): string | null {
  try {
    return decodeURIComponent(seg);
  } catch {
    return null;
  }
}

/** Total, deterministic route specificity comparator (most specific first).
 *  Matches `bext_core::route::prism_match::specificity_cmp`. */
export function specificityCmp(a: string, b: string): number {
  const left = splitSegments(a);
  const right = splitSegments(b);
  const minLen = Math.min(left.length, right.length);
  for (let i = 0; i < minLen; i++) {
    const l = left[i]!;
    const r = right[i]!;
    const lk = segmentKind(l);
    const rk = segmentKind(r);
    if (lk !== rk) return lk - rk;
    if (lk === SegmentKind.Literal && l !== r) {
      return l < r ? -1 : 1;
    }
    if (lk === SegmentKind.CatchAll || lk === SegmentKind.OptionalCatchAll) {
      return a < b ? -1 : a > b ? 1 : 0;
    }
  }
  if (left.length !== right.length) return left.length - right.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

export interface PatternMatch {
  params: Record<string, string>;
  catchAll: boolean;
  emptyTail: boolean;
}

export interface MatchPatternOptions {
  /** Decode percent-encoded URL segments (default: true). */
  decode?: boolean;
}

/** Match `path` against a single PRISM route `pattern`. */
export function matchPattern(
  path: string,
  pattern: string,
  opts?: MatchPatternOptions,
): PatternMatch | null {
  const decode = opts?.decode !== false;
  const pathSegs = splitSegments(path);
  const patSegs = splitSegments(pattern);
  const params: Record<string, string> = Object.create(null);

  for (let i = 0; i < patSegs.length; i++) {
    const seg = patSegs[i]!;
    const kind = segmentKind(seg);
    if (kind === SegmentKind.CatchAll || kind === SegmentKind.OptionalCatchAll) {
      const name =
        kind === SegmentKind.OptionalCatchAll
          ? seg.slice(5, -2)
          : seg.startsWith("[...")
            ? seg.slice(4, -1)
            : seg.slice(1, -1);
      const rest: string[] = [];
      for (let j = i; j < pathSegs.length; j++) {
        const raw = pathSegs[j]!;
        if (decode) {
          const d = safeDecode(raw);
          if (d === null) return null;
          rest.push(d);
        } else {
          rest.push(raw);
        }
      }
      const remainder = rest.join("/");
      params[name] = remainder;
      return {
        params,
        catchAll: true,
        emptyTail: remainder.length === 0,
      };
    }

    if (i >= pathSegs.length) return null;
    const part = pathSegs[i]!;
    if (kind === SegmentKind.Param) {
      const name = seg.startsWith("[") ? seg.slice(1, -1) : seg.slice(1);
      if (decode) {
        const d = safeDecode(part);
        if (d === null) return null;
        params[name] = d;
      } else {
        params[name] = part;
      }
    } else if (part !== seg) {
      return null;
    }
  }

  if (pathSegs.length !== patSegs.length) return null;
  return {
    params,
    catchAll: false,
    emptyTail: false,
  };
}

/** Pick the winning route for `path` from candidates ALREADY ordered by
 *  `specificityCmp`, enforcing empty-tail deferral identically to Rust's
 *  `bext_core::route::prism_match::first_match`. */
export function firstMatch<T>(
  path: string,
  ordered: readonly T[],
  patternOf: (item: T) => string,
  opts?: MatchPatternOptions,
): { route: T; params: Record<string, string> } | null {
  let emptyTail: { route: T; params: Record<string, string> } | null = null;
  for (const candidate of ordered) {
    const found = matchPattern(path, patternOf(candidate), opts);
    if (!found) continue;
    if (found.emptyTail) {
      if (emptyTail === null) {
        emptyTail = { route: candidate, params: found.params };
      }
      continue;
    }
    if (found.catchAll && emptyTail !== null) {
      return emptyTail;
    }
    return { route: candidate, params: found.params };
  }
  return emptyTail;
}

/** Pick the winning route for `path` from candidates in ANY order. */
export function bestMatch<T>(
  path: string,
  candidates: readonly T[],
  patternOf: (item: T) => string,
  opts?: MatchPatternOptions,
): { route: T; params: Record<string, string> } | null {
  const sorted = [...candidates].sort((a, b) => specificityCmp(patternOf(a), patternOf(b)));
  return firstMatch(path, sorted, patternOf, opts);
}
