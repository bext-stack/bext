import { afterEach, expect, test } from "bun:test";
import { runRoute } from "./prism-runtime";
import { registerRequestPlan, requestIsUnused } from "./render-plan";
import { safe } from "./jsx";

const OriginalRequest = globalThis.Request;
let constructions = 0;
function countRequests() {
  constructions = 0;
  globalThis.Request = class extends OriginalRequest {
    constructor(...args: ConstructorParameters<typeof Request>) {
      super(...args);
      constructions++;
    }
  } as typeof Request;
}
afterEach(() => { globalThis.Request = OriginalRequest; });

function envelope(url = "https://fixture.invalid/p", method = "GET", body: string | null = null) {
  return { params: {}, searchParams: {}, request: { url, method, body, headers: { "x-test": "fresh" } } };
}
function Frame(props: any) { return safe("<html><head></head><body>" + String(props.children) + "</body></html>"); }
function Page(props: any) { return safe("<p>" + props.data + "</p>"); }

test("unknown functions keep the original Request construction path", async () => {
  countRequests();
  const result = await runRoute({ Page, layouts: [Frame], loader: () => "ok", envelope: envelope(), dynamic: "force-dynamic" });
  expect(result.kind).toBe("html");
  expect(constructions).toBe(2);
});

test("compiler facts remove both unused Requests while loader/render remain fresh", async () => {
  countRequests();
  let calls = 0;
  function loader() { return ++calls; }
  function Layout(props: any) { return Frame(props); }
  // Registration is the compiler/runtime ABI. The native compiler separately
  // proves eligibility; Frame here is a semantic-only wrapper used by tests.
  registerRequestPlan(loader); registerRequestPlan(Layout, "layout");
  const before = await runRoute({ Page, layouts: [Layout], loader, envelope: envelope(), dynamic: "force-dynamic" });
  const after = await runRoute({ Page, layouts: [Layout], loader, envelope: envelope(), dynamic: "force-dynamic" });
  expect(before.kind).toBe("html"); expect(after.kind).toBe("html");
  if (before.kind === "html" && after.kind === "html") expect(before.body).not.toBe(after.body);
  expect(calls).toBe(2); expect(constructions).toBe(0);
});

test("a request-reading loader retains headers/body while an unused layout Request is omitted", async () => {
  countRequests();
  function Layout(props: any) { return Frame(props); }
  registerRequestPlan(Layout, "layout");
  const loader = async ({ request }: { request: Request }) => request.headers.get("x-test") + ":" + await request.text();
  const result = await runRoute({ Page, layouts: [Layout], loader, envelope: envelope(undefined, "POST", "payload"), dynamic: "force-dynamic" });
  expect(result.kind).toBe("html");
  if (result.kind === "html") expect(result.body).toContain("fresh:payload");
  expect(constructions).toBe(1);
});

test("unknown layouts still receive a Request with the original URL", async () => {
  countRequests();
  let seen = "";
  const layout = (props: any) => { seen = props.request.url; return Frame(props); };
  function loader() { return "ok"; } registerRequestPlan(loader);
  await runRoute({ Page, layouts: [layout], loader, envelope: envelope(), dynamic: "force-dynamic" });
  expect(seen).toBe("https://fixture.invalid/p"); expect(constructions).toBe(1);
});

test("invalid URL validation is retained for planned functions", async () => {
  countRequests();
  function loader() { return "ok"; } registerRequestPlan(loader);
  await expect(runRoute({ Page, layouts: [], loader, envelope: envelope("not-an-absolute-url"), dynamic: "force-dynamic" })).rejects.toThrow();
});

test("credential-bearing URLs retain the ordinary Request construction behavior", async () => {
  countRequests();
  function loader() { return "ok"; } registerRequestPlan(loader);
  const result = await runRoute({ Page, layouts: [], loader, envelope: envelope("https://user:pass@fixture.invalid/p"), dynamic: "force-dynamic" });
  expect(result.kind).toBe("html");
  expect(constructions).toBe(2);
});

test("unusual HTTP methods retain Request construction for planned functions", async () => {
  countRequests();
  function loader() { return "ok"; } registerRequestPlan(loader);
  const result = await runRoute({ Page, layouts: [], loader, envelope: envelope(undefined, "CUSTOM"), dynamic: "force-dynamic" });
  expect(result.kind).toBe("html"); expect(constructions).toBe(2);
});

test("facts follow original function identity without mutation or spreading to replacements", () => {
  function original() {}
  const properties = Reflect.ownKeys(original);
  registerRequestPlan(original);
  expect(Reflect.ownKeys(original)).toEqual(properties);
  expect(requestIsUnused(original)).toBe(true);
  expect(requestIsUnused(() => {})).toBe(false);
  expect(requestIsUnused(undefined)).toBe(false);
});

test("layout facts cannot skip a loader Request through an inherited property", async () => {
  countRequests();
  function loader(props: any) { return props.children; }
  registerRequestPlan(loader, "layout");
  Object.defineProperty(Object.prototype, "children", { configurable: true, get() { return (this as any).request.url; } });
  try {
    const result = await runRoute({ Page, layouts: [], loader, envelope: envelope(), dynamic: "force-dynamic" });
    expect(result.kind).toBe("html");
    if (result.kind === "html") expect(result.body).toContain("https://fixture.invalid/p");
    expect(constructions).toBe(1);
  } finally { delete (Object.prototype as any).children; }
});
