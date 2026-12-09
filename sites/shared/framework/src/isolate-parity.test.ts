// Production V8 isolate parity tests (CMP-07).
// Run inside the exact production V8 isolate via:
//   bext-server test sites/shared/framework/src/isolate-parity.test.ts
//   scripts/host/bext-test-isolate sites/shared/framework/src/isolate-parity.test.ts

import { describe, expect, test } from "bun:test";

describe("CMP-07: Intl & IANA timezone parity", () => {
  test("Europe/Paris formats winter (CET +1) and summer (CEST +2) accurately", () => {
    const fmt = new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    expect(fmt.format(new Date("2026-01-15T12:00:00Z"))).toBe("13:00");
    expect(fmt.format(new Date("2026-07-15T12:00:00Z"))).toBe("14:00");
    expect(fmt.resolvedOptions().timeZone).toBe("Europe/Paris");
  });

  test("Europe/Paris honors spring and autumn DST transitions", () => {
    const fmt = new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    // Spring forward: 2026-03-29 01:00 UTC (+1 -> +2)
    expect(fmt.format(new Date("2026-03-29T00:59:00Z"))).toBe("01:59");
    expect(fmt.format(new Date("2026-03-29T01:01:00Z"))).toBe("03:01");
    // Fall back: 2026-10-25 01:00 UTC (+2 -> +1)
    expect(fmt.format(new Date("2026-10-25T00:59:00Z"))).toBe("02:59");
    expect(fmt.format(new Date("2026-10-25T01:01:00Z"))).toBe("02:01");
  });

  test("Date.prototype.toLocaleString respects Europe/Paris (caisse.bzh receipt regression)", () => {
    const rendered = new Date("2026-10-08T02:02:57Z").toLocaleString("fr-FR", {
      timeZone: "Europe/Paris",
    });
    expect(rendered).toContain("08/10/2026");
    expect(rendered).toContain("04:02:57");
  });

  test("America/New_York and Asia/Tokyo offsets are accurate", () => {
    const ny = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    expect(ny.format(new Date("2026-01-15T12:00:00Z"))).toBe("07:00");
    expect(ny.format(new Date("2026-07-15T12:00:00Z"))).toBe("08:00");

    const tokyo = new Intl.DateTimeFormat("ja-JP", {
      timeZone: "Asia/Tokyo",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    expect(tokyo.format(new Date("2026-01-15T12:00:00Z"))).toBe("21:00");
  });

  test("invalid IANA timeZone throws RangeError", () => {
    expect(() => new Intl.DateTimeFormat("fr-FR", { timeZone: "Not/A_Zone" })).toThrow(RangeError);
  });
});

describe("CMP-07: application/x-www-form-urlencoded Request.prototype.formData()", () => {
  test("decodes + spaces, UTF-8 percent-encoding, repeated keys, empty values, and charset parameter", async () => {
    const req = new Request("https://example.test/form", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
      },
      body: "greeting=hello+world&drink=caf%C3%A9+%26+th%C3%A9&tag=a&tag=b&flag=&other=1&token=a=b==&pct=100%25",
    });
    const fd = await req.formData();
    expect(fd).toBeInstanceOf(FormData);
    expect(fd.get("greeting")).toBe("hello world");
    expect(fd.get("drink")).toBe("café & thé");
    expect(fd.get("tag")).toBe("a");
    expect(fd.getAll("tag")).toEqual(["a", "b"]);
    expect(fd.get("flag")).toBe("");
    expect(fd.has("flag")).toBe(true);
    expect(fd.get("other")).toBe("1");
    expect(fd.get("token")).toBe("a=b==");
    expect(fd.get("pct")).toBe("100%");
    expect(fd.has("missing")).toBe(false);

    const collected: Array<[string, string]> = [];
    fd.forEach((v, k) => collected.push([k, String(v)]));
    expect(collected.length).toBe(8);
    expect(Array.from(fd.entries()).length).toBe(8);
  });

  test("accepts URLSearchParams and Uint8Array bodies cleanly", async () => {
    const params = new URLSearchParams();
    params.append("city", "Saint-Étienne");
    params.append("tag", "one");
    params.append("tag", "two");

    const reqUsp = new Request("https://example.test/usp", {
      method: "POST",
      body: params,
    });
    const fdUsp = await reqUsp.formData();
    expect(fdUsp.get("city")).toBe("Saint-Étienne");
    expect(fdUsp.getAll("tag")).toEqual(["one", "two"]);

    const bytes = new TextEncoder().encode("name=Fran%C3%A7ois+Dupont&empty=");
    const reqBytes = new Request("https://example.test/bytes", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: bytes,
    });
    const fdBytes = await reqBytes.formData();
    expect(fdBytes.get("name")).toBe("François Dupont");
    expect(fdBytes.get("empty")).toBe("");
    expect(fdBytes.has("empty")).toBe(true);
  });
});

describe("CMP-07: new Function / eval policy (plan/adr-v8-new-function-policy.md)", () => {
  test("production V8 isolate refuses eval() and new Function() with EvalError", () => {
    if ((globalThis as any).__bextIsolate === true) {
      expect(() => new Function("return 1")()).toThrow(EvalError);
      expect(() => (0, eval)("1 + 1")).toThrow(EvalError);
      // Libraries probing JIT with try/catch cleanly take their fallback path.
      const mode = (() => {
        try {
          new Function("");
          return "jit";
        } catch {
          return "fallback";
        }
      })();
      expect(mode).toBe("fallback");
    } else {
      // Under non-isolate runtimes (e.g. bun test), note that this policy is
      // enforced by `bext test` inside the production V8 isolate.
      expect(true).toBe(true);
    }
  });
});
