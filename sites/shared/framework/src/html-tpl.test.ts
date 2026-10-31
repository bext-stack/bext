// htmlTpl / rawHtml / safeHtml + renderToString tests (T1.2).

import { describe, expect, test } from "bun:test";
import { htmlTpl, safeHtml, rawHtml } from "./html-tpl";
import { renderToString } from "./render-component";
import { h, stripSentinel, SafeHtml } from "./jsx";

// htmlTpl / rawHtml now return the out-of-band SafeHtml brand (zerostrip): the
// result carries NO in-band \x01 sentinel — String() yields clean HTML, and the
// brand is recognized (passthrough, not re-escaped) at any {expr}/`${}` slot.
describe("htmlTpl", () => {
  test("escapes a plain string interpolation", () => {
    const evil = `<img src=x onerror="alert(1)">`;
    const out = htmlTpl`<p>${evil}</p>`;
    expect(out).toBeInstanceOf(SafeHtml);
    expect(String(out)).toBe(`<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>`);
    expect(String(out)).not.toContain("<img");
  });

  test("rawHtml() passes a string through unescaped", () => {
    const out = htmlTpl`<div>${rawHtml("<b>bold</b>")}</div>`;
    // No sentinel — the brand is out-of-band, so the string is already clean.
    expect(String(out)).toBe(`<div><b>bold</b></div>`);
    expect(String(out).indexOf("\x01")).toBe(-1);
  });

  test("a framework component result (branded) passes through", () => {
    // h() now returns a branded SafeHtml object (not a sentinel-carrying string).
    const badge = h("span", { class: "badge" }, "OK");
    expect(badge).toBeInstanceOf(SafeHtml);
    const out = htmlTpl`<button>${badge}</button>`;
    // The nested element survives verbatim (not re-escaped).
    expect(String(out)).toBe(`<button><span class="badge">OK</span></button>`);
    expect(String(out)).not.toContain("&lt;span");
  });

  test("arrays join (and each item follows the escape rule)", () => {
    const items = ["a", "<b>", rawHtml("<i>raw</i>")];
    const out = htmlTpl`<ul>${items}</ul>`;
    expect(String(out)).toBe(`<ul>a&lt;b&gt;<i>raw</i></ul>`);
  });

  test("numbers stringify (and escaped, though they have no special chars)", () => {
    const out = htmlTpl`<span>${42}</span>`;
    expect(String(out)).toBe(`<span>42</span>`);
  });

  test("null / undefined / false / true are skipped", () => {
    const out = htmlTpl`<p>${null}${undefined}${false}${true}x</p>`;
    expect(String(out)).toBe(`<p>x</p>`);
  });

  test("safeHtml is an alias of htmlTpl", () => {
    expect(safeHtml).toBe(htmlTpl);
    expect(String(safeHtml`<p>${"<x>"}</p>`)).toBe(`<p>&lt;x&gt;</p>`);
  });

  test("rawHtml is idempotent on an already-branded value", () => {
    const once = rawHtml("<b>x</b>");
    expect(once).toBeInstanceOf(SafeHtml);
    expect(rawHtml(once)).toBe(once); // returns the same brand, not a re-wrap
  });
});

describe("renderToString", () => {
  test("renders a sync component to its final HTML string", async () => {
    const Card = ({ title }: { title: string }) => h("h2", null, title);
    const out = await renderToString(Card, { title: "Hi <there>" });
    // user data inside an element child is escaped by the JSX path
    expect(stripSentinel(out)).toBe(`<h2>Hi &lt;there&gt;</h2>`);
  });

  test("awaits an async component", async () => {
    const Async = async () => {
      await Promise.resolve();
      return h("p", null, "done");
    };
    const out = await renderToString(Async);
    expect(stripSentinel(out)).toBe(`<p>done</p>`);
  });

  test("works with no props", async () => {
    const Static = () => h("hr", null);
    const out = await renderToString(Static);
    expect(stripSentinel(out)).toBe(`<hr>`);
  });
});
