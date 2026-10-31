// Tests for the i18n primitive. Pure — no bridge needed.

import { describe, expect, test } from "bun:test";
import { createI18n } from "./i18n";

const i18n = createI18n({
  default: "en",
  locales: {
    en: {
      greeting: "Hello, {name}!",
      items: "{count} item | {count} items",
      apples: "no apples | one apple | {count} apples",
      "en.only": "english only",
    },
    fr: {
      greeting: "Bonjour, {name} !",
      items: "{count} article | {count} articles",
    },
  },
});

describe("translation + interpolation", () => {
  test("t interpolates {placeholders}", () => {
    expect(i18n.for("en").t("greeting", { name: "Ada" })).toBe("Hello, Ada!");
    expect(i18n.for("fr").t("greeting", { name: "Ada" })).toBe("Bonjour, Ada !");
  });

  test("missing key in active locale falls back to default, then to the key", () => {
    // fr has no "en.only" → falls back to en
    expect(i18n.for("fr").t("en.only")).toBe("english only");
    // nobody has "nope" → returns the key
    expect(i18n.for("en").t("nope")).toBe("nope");
  });

  test("unknown locale resolves to default", () => {
    expect(i18n.for("de").locale).toBe("en");
    expect(i18n.for("de").t("greeting", { name: "X" })).toBe("Hello, X!");
  });

  test("has() reflects presence (incl. fallback)", () => {
    expect(i18n.for("fr").has("greeting")).toBe(true);
    expect(i18n.for("fr").has("en.only")).toBe(true); // via fallback
    expect(i18n.for("fr").has("nope")).toBe(false);
  });
});

describe("pluralization", () => {
  test("two-form (one | other)", () => {
    expect(i18n.for("en").n("items", 1)).toBe("1 item");
    expect(i18n.for("en").n("items", 5)).toBe("5 items");
    expect(i18n.for("fr").n("items", 2)).toBe("2 articles");
  });
  test("three-form (zero | one | other)", () => {
    expect(i18n.for("en").n("apples", 0)).toBe("no apples");
    expect(i18n.for("en").n("apples", 1)).toBe("one apple");
    expect(i18n.for("en").n("apples", 3)).toBe("3 apples");
  });
});

describe("request locale detection", () => {
  const req = (opts: { path?: string; cookie?: string; accept?: string }) =>
    new Request(`https://x${opts.path ?? "/"}`, {
      headers: {
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
        ...(opts.accept ? { "accept-language": opts.accept } : {}),
      },
    });

  test("path prefix wins", () => {
    expect(i18n.detect(req({ path: "/fr/dashboard", cookie: "locale=en" }))).toBe("fr");
  });
  test("cookie next", () => {
    expect(i18n.detect(req({ path: "/dashboard", cookie: "locale=fr", accept: "en-US" }))).toBe("fr");
  });
  test("Accept-Language with q-weights, base-language match", () => {
    expect(i18n.detect(req({ accept: "de;q=0.9, fr-CA;q=0.8, en;q=0.5" }))).toBe("fr"); // de not offered → fr-CA→fr
  });
  test("falls through to default", () => {
    expect(i18n.detect(req({ accept: "de, es" }))).toBe("en");
    expect(i18n.detect(req({}))).toBe("en");
  });
});
