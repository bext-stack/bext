// Compiler-proven facts about immutable function bodies. Weak keys avoid
// retaining old route functions across bundle/context invalidation. A missing
// fact always keeps the ordinary Request construction path.
const unusedRequests = new WeakMap<Function, "any" | "layout">();

/** Internal compiler entry point; registration does not execute/mutate fn. */
export function registerRequestPlan(fn: Function, adapter: "any" | "layout" = "any"): void {
  unusedRequests.set(fn, adapter);
}

export function requestIsUnused(fn: unknown, adapter: "layout" | "other" = "other"): boolean {
  if (typeof fn !== "function") return false;
  const fact = unusedRequests.get(fn);
  return fact === "any" || (fact === "layout" && adapter === "layout");
}
