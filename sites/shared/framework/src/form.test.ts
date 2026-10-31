// Form helper + PE wire-format tests.

import { describe, expect, test } from "bun:test";
import { Form, FORM_CLIENT_RUNTIME } from "./form";
import { collect, asAsyncIterable } from "./jsx";

describe("<Form>", () => {
  test("renders a form with action=/_bext/action/{name}, method=POST, data-bext-form", async () => {
    const out = await collect(asAsyncIterable(
      Form({ name: "subscribe", children: "x" }) as any,
    ));
    expect(out).toContain('action="/_bext/action/subscribe"');
    expect(out).toContain('method="POST"');
    expect(out).toContain('data-bext-form="subscribe"');
    expect(out).toContain(">x</form>");
  });

  test("preserves passthrough attributes (className, id, enctype)", async () => {
    const out = await collect(asAsyncIterable(
      Form({
        name: "upload",
        className: "stack",
        id: "f1",
        enctype: "multipart/form-data",
        children: "",
      } as any) as any,
    ));
    expect(out).toContain('class="stack"');
    expect(out).toContain('id="f1"');
    expect(out).toContain('enctype="multipart/form-data"');
  });

  test("explicit method overrides default POST (lowercase too)", async () => {
    const out = await collect(asAsyncIterable(
      Form({ name: "x", method: "post", children: "" }) as any,
    ));
    expect(out).toMatch(/method="post"/);
  });
});

describe("FORM_CLIENT_RUNTIME", () => {
  test("is a single inline <script> block", () => {
    expect(FORM_CLIENT_RUNTIME.startsWith("<script>")).toBe(true);
    expect(FORM_CLIENT_RUNTIME.endsWith("</script>")).toBe(true);
    // No other <script> tags inside.
    const inner = FORM_CLIENT_RUNTIME.slice(8, -9);
    expect(inner).not.toContain("<script");
  });

  test("intercepts only forms with data-bext-form", () => {
    expect(FORM_CLIENT_RUNTIME).toContain("dataset.bextForm");
  });

  test("sends x-bext-form: 1 so the server returns JSON instead of 303", () => {
    expect(FORM_CLIENT_RUNTIME).toContain('"x-bext-form":"1"');
  });

  test("dispatches bext:result with {ok,status,result} on the form", () => {
    expect(FORM_CLIENT_RUNTIME).toContain('"bext:result"');
    expect(FORM_CLIENT_RUNTIME).toMatch(/CustomEvent\("bext:result"/);
  });

  test("dispatches bext:pending before submission", () => {
    expect(FORM_CLIENT_RUNTIME).toContain('"bext:pending"');
  });

  test("stays under 1KB", () => {
    // Soft budget — alarm if it grows unexpectedly.
    expect(FORM_CLIENT_RUNTIME.length).toBeLessThan(1024);
  });
});
