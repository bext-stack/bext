// Tests for the mailable renderer. Pure — no bridge.

import { describe, expect, test } from "bun:test";
import { renderMailable } from "./mail";

describe("html + text output", () => {
  const mail = renderMailable({
    subject: "Your receipt",
    greeting: "Hi Ada,",
    intro: ["Thanks for your order.", "Here is your receipt."],
    action: { text: "View receipt", url: "https://app/receipt/42" },
    outro: ["Questions? Reply to this email."],
    salutation: "— The Shop",
    brand: { name: "Shop", color: "#16a34a", footer: "© Shop 2026" },
  });

  test("subject passes through", () => {
    expect(mail.subject).toBe("Your receipt");
  });

  test("html contains greeting, paragraphs, brand, button with url + accent color", () => {
    expect(mail.html).toContain("Hi Ada,");
    expect(mail.html).toContain("Thanks for your order.");
    expect(mail.html).toContain("Here is your receipt.");
    expect(mail.html).toContain(">Shop<"); // brand name
    expect(mail.html).toContain('href="https://app/receipt/42"');
    expect(mail.html).toContain("View receipt");
    expect(mail.html).toContain("#16a34a"); // accent color applied
    expect(mail.html).toContain("© Shop 2026");
  });

  test("text alternative lists greeting, intro, action url, outro, salutation", () => {
    expect(mail.text).toContain("Hi Ada,");
    expect(mail.text).toContain("Thanks for your order.");
    expect(mail.text).toContain("View receipt: https://app/receipt/42");
    expect(mail.text).toContain("Questions? Reply to this email.");
    expect(mail.text).toContain("— The Shop");
  });
});

describe("safety", () => {
  test("HTML-escapes user content", () => {
    const mail = renderMailable({
      subject: "x",
      intro: ["<script>alert(1)</script> & <b>bold</b>"],
    });
    expect(mail.html).not.toContain("<script>alert(1)</script>");
    expect(mail.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(mail.html).toContain("&amp;");
  });

  test("non-http action urls are neutralized in the href and text", () => {
    const mail = renderMailable({
      subject: "x",
      action: { text: "Click", url: "javascript:steal()" },
    });
    expect(mail.html).not.toContain("javascript:steal()");
    expect(mail.html).toContain('href="#"');
  });

  test("invalid brand color falls back to the default accent", () => {
    const mail = renderMailable({
      subject: "x",
      action: { text: "Go", url: "https://x" }, // button carries the accent color
      brand: { color: "red; }evil" },
    });
    expect(mail.html).toContain("#4f46e5"); // default applied to the button
    expect(mail.html).not.toContain("evil"); // injected value rejected
  });
});

describe("minimal spec", () => {
  test("only subject + one intro line still renders valid html/text", () => {
    const mail = renderMailable({ subject: "Hello", intro: ["Just a note."] });
    expect(mail.html).toContain("Just a note.");
    expect(mail.html).toContain("<table");
    expect(mail.text).toBe("Just a note.");
  });
});
