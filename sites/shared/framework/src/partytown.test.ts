// Tests for the Partytown helper output (steal from Builder.io Partytown).

import { describe, expect, test } from "bun:test";
import { Partytown, partytownScript, partytownSrc } from "./partytown";
import { isSafe } from "./jsx";

describe("Partytown", () => {
  test("emits config + bootstrap from the default lib", () => {
    const out = String(Partytown());
    expect(out).toContain('window.partytown={"lib":"/~partytown/","forward":[]}');
    expect(out).toContain('<script src="/~partytown/partytown.js"></script>');
    expect(isSafe(Partytown())).toBe(true);
  });

  test("forward + custom lib (trailing slash normalized)", () => {
    const out = String(Partytown({ lib: "/pt", forward: ["dataLayer.push", "gtag"] }));
    expect(out).toContain('"forward":["dataLayer.push","gtag"]');
    expect(out).toContain('<script src="/pt/partytown.js">');
  });

  test("partytownScript wraps inline JS with the magic type", () => {
    expect(String(partytownScript("console.log(1)"))).toBe(
      '<script type="text/partytown">console.log(1)</script>',
    );
  });

  test("partytownSrc loads an external worker script", () => {
    expect(String(partytownSrc("https://x/a.js"))).toContain(
      'type="text/partytown" src="https://x/a.js"',
    );
  });
});
