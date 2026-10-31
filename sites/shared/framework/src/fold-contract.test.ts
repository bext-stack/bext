// Fold↔runtime contract test (zerostrip).
//
// The PRISM compile fold (bext-core/src/transform/prism_compile.rs) rewrites JSX
// into plain JS that imports three helpers from "@bext-stack/framework/jsx-runtime":
//   safe        as __bextSafe   — brand a folded element/fragment/component body
//   renderChild as __bextChild  — emit an undecidable {expr} child
//   escapeHtml  as __bextEsc    — emit a known-string dynamic attribute value
//
// This test reproduces, by hand, the EXACT shape the fold emits for a few
// representative pages and renders it through the REAL runtime helpers — the
// integration the V8 byte-equivalence test covers but that can't link in this
// sandbox. The invariants: (1) ZERO \x01 anywhere in the output, (2) nested
// component/folded bodies pass through verbatim, (3) user data in {expr} children
// is HTML-escaped, (4) the whole thing composes via + into a clean string.

import { test, expect, describe } from "bun:test";
// Import via the SAME entry the fold's emitted imports resolve to.
import { safe as __bextSafe, renderChild as __bextChild, escapeHtml as __bextEsc, attr as __bextAttr, SafeHtml, h } from "./jsx";

describe("fold → runtime contract (zerostrip)", () => {
  test("Tier 1: fully-static element brands, no sentinel", () => {
    // <title>Hello</title>  →  __bextSafe("<title>Hello</title>")
    const out = __bextSafe("<title>Hello</title>");
    expect(out).toBeInstanceOf(SafeHtml);
    expect(String(out)).toBe("<title>Hello</title>");
    expect(String(out).indexOf("\x01")).toBe(-1);
  });

  test("Tier 2: dynamic child is escaped, body branded, no sentinel", () => {
    // function P({name}) { return <h1>Hello, {name}!</h1>; }
    //   → __bextSafe(("<h1>Hello, " + __bextChild(name) + "!</h1>"))
    const P = (name: unknown) => __bextSafe("<h1>Hello, " + __bextChild(name) + "!</h1>");
    const out = P("<b>world</b>"); // user data — MUST be escaped
    expect(out).toBeInstanceOf(SafeHtml);
    expect(String(out)).toBe("<h1>Hello, &lt;b&gt;world&lt;/b&gt;!</h1>");
    expect(String(out).indexOf("\x01")).toBe(-1);
  });

  test("Tier 3a: dynamic attribute value escaped via __bextEsc", () => {
    // <button class={cn}>x</button> → "<button class=\"" + __bextEsc(cn) + "\">x</button>"
    const cn = 'a"b';
    const out = __bextSafe('<button class="' + __bextEsc(cn) + '">x</button>');
    expect(String(out)).toBe('<button class="a&quot;b">x</button>');
    expect(String(out).indexOf("\x01")).toBe(-1);
  });

  test("Tier 3a': a whole dynamic attribute matches h() exactly", () => {
    // <option value="x" selected={cond ? true : undefined}>L</option>
    //   → "<option value=\"x\"" + __bextAttr("selected", cond ? true : undefined) + ">L</option>"
    //
    // The fold used to bake ` selected="` + esc(v) + `"`, so the undefined case
    // shipped selected="undefined" — a PRESENT boolean attribute as far as HTML
    // is concerned, which makes a browser keep the LAST <option> of a list.
    // Compiled and runtime output must agree in BOTH branches.
    for (const cond of [true, false]) {
      const folded = String(
        __bextSafe('<option value="x"' + __bextAttr("selected", cond ? true : undefined) + ">L</option>"),
      );
      const runtime = String(
        h("option", { value: "x", selected: cond ? true : undefined }, "L"),
      );
      expect(folded).toBe(runtime);
    }
    // And concretely: bare when true, absent when undefined.
    expect(String(__bextSafe("<option" + __bextAttr("selected", true) + ">L</option>")))
      .toBe("<option selected>L</option>");
    expect(String(__bextSafe("<option" + __bextAttr("selected", undefined) + ">L</option>")))
      .toBe("<option>L</option>");
  });

  test("attr() drops null/false and escapes everything else", () => {
    expect(__bextAttr("disabled", null)).toBe("");
    expect(__bextAttr("disabled", false)).toBe("");
    expect(__bextAttr("disabled", undefined)).toBe("");
    expect(__bextAttr("disabled", true)).toBe(" disabled");
    expect(__bextAttr("class", 'a"b')).toBe(' class="a&quot;b"');
    // A dangerous URL scheme is still dropped, as formatAttrs does.
    expect(__bextAttr("href", "javascript:alert(1)")).toBe("");
  });

  test("nested component body passes through (NOT re-escaped)", () => {
    // const Badge = () => <span class="b">OK</span>;
    // <div>{<Badge/>}</div> → __bextSafe(("<div>" + __bextChild(Badge()) + "</div>"))
    const Badge = () => __bextSafe('<span class="b">OK</span>');
    const out = __bextSafe("<div>" + __bextChild(Badge()) + "</div>");
    expect(String(out)).toBe('<div><span class="b">OK</span></div>');
    expect(String(out)).not.toContain("&lt;span"); // brand passed through, not escaped
    expect(String(out).indexOf("\x01")).toBe(-1);
  });

  test(".map of a folded component — array child + nested brands, no sentinel", () => {
    // <ul>{items.map(it => <li>{it}</li>)}</ul>
    //   → __bextSafe(("<ul>" + __bextChild(items.map(it => __bextSafe(("<li>" + __bextChild(it) + "</li>")))) + "</ul>"))
    const items = ["a", "<x>", "c"];
    const out = __bextSafe(
      "<ul>" + __bextChild(items.map((it) => __bextSafe("<li>" + __bextChild(it) + "</li>"))) + "</ul>",
    );
    // user data <x> escaped; the <li> markup (branded) passes through
    expect(String(out)).toBe("<ul><li>a</li><li>&lt;x&gt;</li><li>c</li></ul>");
    expect(String(out).indexOf("\x01")).toBe(-1);
  });

  test("whole-page compose via + is a clean string", () => {
    const Header = () => __bextSafe("<header>H</header>");
    const page = __bextSafe(
      "<html><body>" + __bextChild(Header()) + "<main>" + __bextChild("user & co") + "</main></body></html>",
    );
    const wire = String(page); // what encodeResult ships — must be byte-clean
    expect(wire).toBe("<html><body><header>H</header><main>user &amp; co</main></body></html>");
    expect(wire.indexOf("\x01")).toBe(-1);
  });
});
