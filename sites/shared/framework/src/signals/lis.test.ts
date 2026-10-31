// Unit tests for the LIS helper used by keyed-list reconciliation.

import { describe, expect, test } from "bun:test";
import { longestIncreasingSubsequence } from "./hydrate";

function lisValues(arr: number[]): number[] {
  const indices = longestIncreasingSubsequence(arr);
  // Sort ascending so the result is deterministic.
  return Array.from(indices).sort((a, b) => a - b).map((i) => arr[i]);
}

describe("longestIncreasingSubsequence", () => {
  test("empty array → empty set", () => {
    expect(longestIncreasingSubsequence([]).size).toBe(0);
  });

  test("strictly increasing → full LIS", () => {
    expect(lisValues([0, 1, 2, 3])).toEqual([0, 1, 2, 3]);
  });

  test("strictly decreasing → length-1 LIS", () => {
    expect(longestIncreasingSubsequence([3, 2, 1, 0]).size).toBe(1);
  });

  test("standard example [10,22,9,33,21,50,41,60,80]", () => {
    // Classical LIS length is 6. We don't constrain which 6 — only length.
    expect(longestIncreasingSubsequence([10, 22, 9, 33, 21, 50, 41, 60, 80]).size).toBe(6);
  });

  test("-1 sentinels are skipped (new items)", () => {
    // Old indices: [-1, 0, -1, 1, 2] — LIS is [0, 1, 2] at indices [1, 3, 4].
    const indices = longestIncreasingSubsequence([-1, 0, -1, 1, 2]);
    expect(indices.size).toBe(3);
    expect(indices.has(1)).toBe(true);
    expect(indices.has(3)).toBe(true);
    expect(indices.has(4)).toBe(true);
  });

  test("all sentinels → empty LIS", () => {
    expect(longestIncreasingSubsequence([-1, -1, -1]).size).toBe(0);
  });

  test("reverse ordering — only one element survives", () => {
    // [3, 2, 1, 0] → LIS is any single element (length 1).
    const idx = longestIncreasingSubsequence([3, 2, 1, 0]);
    expect(idx.size).toBe(1);
  });

  test("mixed reorder — preserves the longest in-order subsequence", () => {
    // arr = [2, 0, 1, 3] — LIS values are [0, 1, 3] at indices [1, 2, 3].
    const idx = longestIncreasingSubsequence([2, 0, 1, 3]);
    expect(idx.size).toBe(3);
    expect(idx.has(1)).toBe(true);
    expect(idx.has(2)).toBe(true);
    expect(idx.has(3)).toBe(true);
  });
});
