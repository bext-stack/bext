import { expect, test } from "bun:test";
import { decodeRouteResult } from "./prism-response";
import { encodeResult } from "./prism-runtime";

test("current framed HTML survives newlines, Unicode and reserved bytes without a global compatibility switch", () => {
  const result = { kind: "html" as const, body: '<!doctype html>\n<h1>Été</h1>\n\x01tail', hasIslands: false };
  expect(decodeRouteResult(encodeResult(result))).toEqual(result);
  expect(decodeRouteResult(JSON.stringify(result))).toEqual(result);
});

test("response status, headers and binary encoding survive decoding", () => {
  const result = { kind: "response" as const, status: 201,
    headers: [["content-type", "image/png"]] as Array<[string, string]>,
    body: "AAECA/8=", body_encoding: "base64" as const };
  expect(decodeRouteResult(encodeResult(result))).toEqual(result);
  expect(() => decodeRouteResult("\x01v1\n{}")).toThrow("missing body separator");
  expect(() => decodeRouteResult("\x01v1\nnot-json\nbody")).toThrow();
});
