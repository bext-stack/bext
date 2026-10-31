import type { RouteResult } from "./prism-runtime";

/** Decode the current V8 wire frame, retaining support for older JSON bundles. */
export function decodeRouteResult(encoded: string): RouteResult {
  if (!encoded.startsWith("\x01v1\n")) return JSON.parse(encoded) as RouteResult;
  const separator = encoded.indexOf("\n", 4);
  if (separator < 0) throw new Error("Invalid PRISM response: missing body separator");
  return { ...JSON.parse(encoded.slice(4, separator)), body: encoded.slice(separator + 1) } as RouteResult;
}
