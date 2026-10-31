// Tests for Server Islands (steal from Astro). Pure render/encode semantics.

import { describe, expect, test } from "bun:test";
import {
  ServerIsland,
  serverIslandScript,
  encodeServerIslandProps,
  readServerIslandProps,
  isServerIslandRequest,
} from "./server-island";
import { isSafe } from "./jsx";

describe("ServerIsland", () => {
  test("renders a cacheable placeholder with src + fallback", () => {
    const out = String(ServerIsland({ src: "/_frag/menu", fallback: "<span>…</span>" }));
    expect(out).toContain('<bext-server-island data-src="/_frag/menu" data-on="load">');
    expect(out).toContain("<span>…</span></bext-server-island>");
    expect(out).toContain("<script>"); // self-guarding loader is emitted
    expect(out).toContain("__bextScanServerIslands");
  });

  test("returns branded SafeHtml (passes through unescaped)", () => {
    expect(isSafe(ServerIsland({ src: "/x" }))).toBe(true);
  });

  test("escapes the src attribute (no injection via src)", () => {
    const out = String(ServerIsland({ src: '/x"><img onerror=1>' }));
    // `"` and `<` are escaped so the value can't break out of the attribute.
    expect(out).toContain("&quot;");
    expect(out).toContain("&lt;img");
    expect(out).not.toContain('data-src="/x"><img'); // no attribute breakout
  });

  test("props round-trip through data-props -> readServerIslandProps", () => {
    const props = { id: 42, q: "a&b <c> 100% %2F café", nested: { x: true } };
    const out = String(ServerIsland({ src: "/_frag/p", props }));
    const m = out.match(/data-props="([^"]*)"/);
    expect(m).not.toBeNull();
    // The attribute value is HTML-escaped; un-escape, then decode like the loader.
    const attr = m![1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&lt;/g, "<");
    const decoded = readServerIslandProps(`__props=${attr}`);
    expect(decoded).toEqual(props);
  });

  test("on=visible / idle honored; invalid falls back to load", () => {
    expect(String(ServerIsland({ src: "/x", on: "visible" }))).toContain('data-on="visible"');
    expect(String(ServerIsland({ src: "/x", on: "idle" }))).toContain('data-on="idle"');
    // @ts-expect-error invalid value
    expect(String(ServerIsland({ src: "/x", on: "bogus" }))).toContain('data-on="load"');
  });

  test("no data-props attr on the element when no props given", () => {
    // (the loader script references getAttribute('data-props') — check the element)
    const el = String(ServerIsland({ src: "/x" })).match(/<bext-server-island[^>]*>/)![0];
    expect(el).not.toContain("data-props");
  });

  test("serverIslandScript emits the loader once", () => {
    const s = String(serverIslandScript());
    expect(s).toContain("__bextScanServerIslands");
    expect(s.startsWith("<script>")).toBe(true);
  });

  test("readServerIslandProps tolerates missing/garbage", () => {
    expect(readServerIslandProps("")).toEqual({});
    expect(readServerIslandProps("__props=%%%bad")).toEqual({});
    expect(readServerIslandProps(new URLSearchParams("__props=" + encodeServerIslandProps({ a: 1 })))).toEqual({ a: 1 });
  });
});

test("named partial hints require both headers and carry no access authority", () => {
  const req = (headers: Record<string, string>) => new Request("https://fixture.test/page", { headers });
  expect(isServerIslandRequest(req({ "X-Bext-Fragment": "stats" }), "stats")).toBe(false);
  expect(isServerIslandRequest(req({ "X-Bext-Server-Island": "1", "X-Bext-Fragment": "other" }), "stats")).toBe(false);
  expect(isServerIslandRequest(req({ "X-Bext-Server-Island": "1", "X-Bext-Fragment": "stats" }), "stats")).toBe(true);
  for (const value of [null, [], true, "string"]) expect(readServerIslandProps(new URLSearchParams({ __props: JSON.stringify(value) }))).toEqual({});
});
