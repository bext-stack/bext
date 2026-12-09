// Escaping, SafeHtml, and single-source invariants for the PRISM JSX runtime.
// Run with: bun test sites/shared/framework/src/jsx.test.ts
//
// Mirrors the V8-side tests in crates/bext-v8/src/framework_jsx.rs, which
// evaluate the CJS compiled directly from this exact `./jsx.ts` source.

import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  Fragment,
  HTML_SENTINEL,
  Raw,
  SafeHtml,
  asAsyncIterable,
  attr,
  collect,
  escapeHtml,
  h,
  isSafe,
  isSafeHtmlString,
  jsx,
  jsxDEV,
  jsxs,
  renderChild,
  safe,
  stripSentinel,
} from "./jsx";

describe("single JSX runtime source", () => {
  test("hand-maintained src/jsx.js fallback does not exist", () => {
    const legacyJs = resolve(import.meta.dir, "jsx.js");
    expect(existsSync(legacyJs)).toBe(false);
  });
});

describe("JSX escaping and SafeHtml contract", () => {
  const xss = '<script>alert("xss") & </script>';
  const escXss = "&lt;script&gt;alert(&quot;xss&quot;) &amp; &lt;/script&gt;";

  test("auto-escapes untrusted string children across h(), jsx(), jsxs(), jsxDEV(), Fragment, and renderChild()", () => {
    expect(String(h("div", null, xss))).toBe(`<div>${escXss}</div>`);
    expect(String(h("div", null, "a ", xss, " b"))).toBe(`<div>a ${escXss} b</div>`);
    expect(String(h("div", null, [xss, h("b", null, "ok")]))).toBe(`<div>${escXss}<b>ok</b></div>`);
    expect(String(jsx("p", { children: xss }))).toBe(`<p>${escXss}</p>`);
    expect(String(jsxs("p", { children: ["hi ", xss] }))).toBe(`<p>hi ${escXss}</p>`);
    expect(String(jsxDEV("p", { children: xss }))).toBe(`<p>${escXss}</p>`);
    expect(String(Fragment({ children: xss }))).toBe(escXss);
    expect(renderChild(xss)).toBe(escXss);
    expect(renderChild([xss, safe("<i>ok</i>"), null, false, true])).toBe(`${escXss}<i>ok</i>`);
  });

  test("preserves SafeHtml, Raw, and dangerouslySetInnerHTML without double-escaping", () => {
    const inner = h("span", { className: "tag" }, "OK");
    expect(isSafe(inner)).toBe(true);
    expect(inner).toBeInstanceOf(SafeHtml);
    expect(String(h("div", null, inner))).toBe('<div><span class="tag">OK</span></div>');
    expect(String(jsx("div", { children: safe("<em>trusted</em>") }))).toBe("<div><em>trusted</em></div>");

    const raw = Raw({ html: "<b>bold</b>" });
    expect(isSafe(raw)).toBe(true);
    expect(String(h("p", null, raw))).toBe("<p><b>bold</b></p>");

    const dsi = h("div", { dangerouslySetInnerHTML: { __html: "<em>raw</em>" } }, "ignored");
    expect(isSafe(dsi)).toBe(true);
    expect(String(dsi)).toBe("<div><em>raw</em></div>");
  });

  test("treats script/style as raw-text while escaping textarea/title", () => {
    expect(String(h("script", null, "if (a < b && c > d) {}"))).toBe("<script>if (a < b && c > d) {}</script>");
    expect(String(h("style", null, 'a > b { content: "x"; }'))).toBe('<style>a > b { content: "x"; }</style>');
    expect(String(h("textarea", null, "</textarea><script>x</script>"))).toBe(
      "<textarea>&lt;/textarea&gt;&lt;script&gt;x&lt;/script&gt;</textarea>",
    );
    expect(String(h("title", null, "</title><img src=x>"))).toBe(
      "<title>&lt;/title&gt;&lt;img src=x&gt;</title>",
    );
  });

  test("drops dangerous URL schemes on URL attrs while allowing safe data: media", () => {
    expect(String(h("a", { href: "javascript:alert(1)" }, "click"))).toBe("<a>click</a>");
    expect(String(h("a", { href: "  JaVa\tScRiPt:\nalert(1)" }, "click"))).toBe("<a>click</a>");
    expect(String(h("a", { href: "vbscript:msgbox(1)" }, "click"))).toBe("<a>click</a>");
    expect(String(h("a", { href: "data:text/html,<script>1</script>" }, "click"))).toBe("<a>click</a>");
    expect(String(h("button", { formaction: "javascript:evil()" }, "go"))).toBe("<button>go</button>");
    expect(String(h("img", { src: "javascript:evil()" }))).toBe("<img>");
    expect(String(h("img", { src: "data:image/png;base64,AA==" }))).toBe(
      '<img src="data:image/png;base64,AA==">',
    );
    expect(attr("href", "javascript:alert(1)")).toBe("");
    expect(attr("href", "data:text/html,hi")).toBe("");
    expect(escapeHtml('a & b < c > "d"')).toBe("a &amp; b &lt; c &gt; &quot;d&quot;");
  });

  test("retains legacy sentinel helpers while emitting sentinel-free HTML", () => {
    expect(HTML_SENTINEL).toBe("\x01");
    expect(isSafeHtmlString("\x01<b>ok</b>")).toBe(true);
    expect(isSafeHtmlString("<b>no</b>")).toBe(false);
    expect(stripSentinel("a\x01b\x01c")).toBe("abc");
    expect(String(h("div", null, "\x01<b>legacy</b>"))).toBe("<div><b>legacy</b></div>");
    expect(renderChild("\x01<b>legacy</b>")).toBe("<b>legacy</b>");
  });

  test("async streaming path escapes sync string siblings and preserves SafeHtml / async Raw", async () => {
    const tree = h(
      "div",
      null,
      "<script>x</script>",
      Promise.resolve(h("em", null, "ok & <safe>")),
      Fragment({ children: ["<raw>", Promise.resolve(Raw({ html: "<b>raw</b>" }))] }),
    );
    const html = await collect(asAsyncIterable(tree));
    expect(html).toBe(
      "<div>&lt;script&gt;x&lt;/script&gt;<em>ok &amp; &lt;safe&gt;</em>&lt;raw&gt;<b>raw</b></div>",
    );
  });
});
