import { afterEach, expect, test } from "bun:test";
import { httpFetch, type HttpFetchResult } from "./bridge";

const original = globalThis.__httpFetch;
afterEach(() => { globalThis.__httpFetch = original; });

test("synchronous fetch accepts legacy JSON without changing request options", () => {
  const response: HttpFetchResult = { ok: false, status: 401, body: '{"error":"fixture"}' };
  globalThis.__httpFetch = (url, options, rawBody) => {
    expect(rawBody).toBe(true);
    expect(url).toBe("https://fixture.invalid/data");
    expect(JSON.parse(options!)).toEqual({ method: "POST", body: "request" });
    return JSON.stringify(response);
  };
  expect(httpFetch("https://fixture.invalid/data", { method: "POST", body: "request" })).toEqual(response);
});

test("synchronous fetch preserves direct response identity and opaque body", () => {
  const response: HttpFetchResult = {
    ok: true, status: 200, body: '\0\né😊 "\\\n\x02bext-fetch-v1\n{}\n',
  };
  globalThis.__httpFetch = (_url, options, rawBody) => {
    expect(rawBody).toBe(true);
    expect(options).toBeUndefined();
    return response;
  };
  expect(httpFetch("https://fixture.invalid/data")).toBe(response);
});
