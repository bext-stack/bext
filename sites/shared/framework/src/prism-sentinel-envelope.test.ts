// Regression for pentest 2026-11-16 XSS-01 (caisse.bzh): the request
// envelope scrub removed the raw \x01 safe-HTML sentinel only, so `%01` in a
// query/urlencoded body and `\u0001` in a JSON body were decoded by the route
// into a leading \x01 and the child was emitted as raw HTML.
// Run with: bun test sites/shared/framework/src/prism-sentinel-envelope.test.ts
import { test, expect } from "bun:test";
import { h } from "./jsx";
import { sanitizeEnvelope, stripEncodedSentinel } from "./prism-runtime";

function envelope(url: string, body?: string, contentType?: string): any {
  return { params: {}, searchParams: {}, request: { url, method: body === undefined ? "GET" : "POST", headers: contentType ? { "content-type": contentType } : {}, body } };
}

test("XSS-01: %01 in the query no longer reaches the page as a raw-HTML child", () => {
  const env = envelope("https://caisse.bzh/auth/error?reason=%01%3Cpentestmarker9271%3E");
  sanitizeEnvelope(env);
  const reason = new URL(env.request.url).searchParams.get("reason")!;
  expect(reason.indexOf("\x01")).toBe(-1);
  const html = String(h("div", { class: "r" }, reason));
  expect(html).toBe('<div class="r">&lt;pentestmarker9271&gt;</div>');
});

test("XSS-01: JSON \\u0001 escapes are removed, escaped backslashes are kept", () => {
  const env = envelope("https://caisse.bzh/api/establishment", JSON.stringify({ name: "\u0001<img src=x onerror=1>", keep: "a\\u0001b" }), "application/json");
  // JSON.stringify writes the control byte as the escape \u0001
  expect(env.request.body).toContain("\\u0001<img");
  sanitizeEnvelope(env);
  const parsed = JSON.parse(env.request.body);
  expect(parsed.name).toBe("<img src=x onerror=1>");
  expect(parsed.keep).toBe("a\\u0001b");
  expect(String(h("p", null, parsed.name))).toBe("<p>&lt;img src=x onerror=1&gt;</p>");
});

test("XSS-01: urlencoded and untyped bodies lose %01; multipart is left to its parser", () => {
  const form = envelope("https://caisse.bzh/api/shops", "name=%01%3Cb%3E&x=1", "application/x-www-form-urlencoded");
  sanitizeEnvelope(form);
  expect(new URLSearchParams(form.request.body).get("name")).toBe("<b>");
  const untyped = envelope("https://caisse.bzh/api/shops", '{"a":"\\u0001<b>","b":"%01<i>"}');
  sanitizeEnvelope(untyped);
  expect(JSON.parse(untyped.request.body)).toEqual({ a: "<b>", b: "<i>" });
  const multi = envelope("https://caisse.bzh/api/upload", "--x\r\n%01", "multipart/form-data; boundary=x");
  sanitizeEnvelope(multi);
  expect(multi.request.body).toBe("--x\r\n%01");
});

test("stripEncodedSentinel keeps ordinary text, including %2501 and adjacent escapes", () => {
  expect(stripEncodedSentinel("https://x.test/a?q=%2501", "url")).toBe("https://x.test/a?q=%2501");
  expect(stripEncodedSentinel("a%01%01b", "url")).toBe("ab");
  expect(stripEncodedSentinel('"\\u0001\\u0001x"', "json")).toBe('"x"');
  expect(stripEncodedSentinel('"\\\\\\u0001x"', "json")).toBe('"\\\\x"');
  expect(stripEncodedSentinel("plain", "json")).toBe("plain");
});
