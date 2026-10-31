import { expect, test } from "bun:test";
import { __alcJsonSafe, __autoLoaderPathTags } from "./prism-runtime";

test("plain JSON data is cacheable", () => {
  expect(__alcJsonSafe({ order: { id: "o1", total_cents: 1390, lines: [{ q: 1 }], note: null, flag: true } })).toBe(true);
  expect(__alcJsonSafe({ maybe: undefined, list: [] })).toBe(true);
  expect(__alcJsonSafe(Object.create(null))).toBe(true);
});

test("values JSON would mangle are refused", () => {
  expect(__alcJsonSafe({ productsById: new Map([["p1", { id: "p1" }]]) })).toBe(false);
  expect(__alcJsonSafe({ tags: new Set(["a"]) })).toBe(false);
  expect(__alcJsonSafe({ at: new Date() })).toBe(false);
  expect(__alcJsonSafe({ list: [1, undefined, 3] })).toBe(false);
  expect(__alcJsonSafe({ ratio: NaN })).toBe(false);
  expect(__alcJsonSafe({ big: 1n })).toBe(false);
  expect(__alcJsonSafe({ fn: () => 1 })).toBe(false);
  class Money { cents = 1 }
  expect(__alcJsonSafe({ price: new Money() })).toBe(false);
});

test("deeply nested unsafe values are found", () => {
  expect(__alcJsonSafe({ a: [{ b: { c: [{ d: new Map() }] } }] })).toBe(false);
});

test("entries are tagged with the normalized request path bext purges by", () => {
  expect(__autoLoaderPathTags("https://www.example.fr/pieces/?cat=ecrans")).toEqual(["bext:path:/pieces"]);
  expect(__autoLoaderPathTags("https://www.example.fr/")).toEqual(["bext:path:/"]);
  expect(__autoLoaderPathTags("not a url")).toEqual([]);
});
