import { expect, test } from "bun:test";
import { runRoute } from "./prism-runtime";
import { safe } from "./jsx";

// route.host: layouts and generateMetadata see the host of the request url,
// read from the url (never from the headers), so no header name is tracked
// and ISR stays on for the page.

function envelope(url: string, headers: Record<string, string> = {}) {
  return { request: { method: "GET", url, headers }, params: {}, searchParams: {} } as any;
}

test("the root layout and generateMetadata receive route.host from the envelope url", async () => {
  let seenLayout: any = null;
  let seenMeta: any = null;
  const RootLayout = (props: any) => {
    seenLayout = props.route;
    return safe(`<html><head></head><body data-host="${props.route?.host ?? ""}">${String(props.children ?? "")}</body></html>`);
  };
  (RootLayout as any).generateMetadata = undefined;
  const generateMetadata = (a: any) => { seenMeta = a.route; return { title: "t " + (a.route?.host ?? "") }; };
  const r: any = await runRoute({
    Page: () => safe("<p>ok</p>"),
    layouts: [RootLayout],
    generateMetadata,
    envelope: envelope("https://pos.inklura.fr/x?y=1", { host: "pos.inklura.fr" }),
  } as any);
  expect(seenLayout).toEqual({ pathname: "/x", host: "pos.inklura.fr" });
  expect(seenMeta).toEqual({ pathname: "/x", host: "pos.inklura.fr" });
  expect(r.body).toContain('data-host="pos.inklura.fr"');
  expect(r.body).toContain("<title>t pos.inklura.fr</title>");
  // reading route.host tracked no header
  const vh = (r as any).__varyHdrs;
  expect(vh === undefined || (Array.isArray(vh) && vh.length === 0)).toBe(true);
});

test("a url without a host gives an empty host and the root path", async () => {
  let seen: any = null;
  const RootLayout = (props: any) => { seen = props.route; return safe(`<html><body>${String(props.children ?? "")}</body></html>`); };
  await runRoute({ Page: () => safe("<p>ok</p>"), layouts: [RootLayout], envelope: envelope("") } as any);
  expect(seen).toEqual({ pathname: "/", host: "" });
});

test("the not-found render hands route.host to the layouts", async () => {
  let seen: any = null;
  const RootLayout = (props: any) => { seen = props.route; return safe(`<html><body>${String(props.children ?? "")}</body></html>`); };
  const r: any = await runRoute({
    Page: () => safe("<p>never</p>"),
    layouts: [RootLayout],
    loader: async () => { throw new Response(null, { status: 404 }); },
    notFoundComponent: () => safe("<h1>Introuvable</h1>"),
    envelope: envelope("https://caisse.bzh/missing"),
    dynamic: "force-dynamic",
  } as any);
  expect(r.status).toBe(404);
  expect(seen).toEqual({ pathname: "/missing", host: "caisse.bzh" });
});

test("the error render hands route.host to the layouts", async () => {
  let seen: any = null;
  const RootLayout = (props: any) => { seen = props.route; return safe(`<html><body>${String(props.children ?? "")}</body></html>`); };
  const r: any = await runRoute({
    Page: () => safe("<p>never</p>"),
    layouts: [RootLayout],
    loader: async () => { throw new Error("boom"); },
    errorBoundary: () => safe("<h1>Erreur</h1>"),
    envelope: envelope("https://pos.inklura.fr/err"),
    dynamic: "force-dynamic",
  } as any);
  expect(r.status).toBe(500);
  expect(seen).toEqual({ pathname: "/err", host: "pos.inklura.fr" });
});

test("layouts can vary shell responses on tracked navigation headers without exposing the Request to Page", async () => {
  let pageRequest: unknown;
  const r: any = await runRoute({
    Page: (props: any) => { pageRequest = props.request; return safe("<main>Content</main>"); },
    layouts: [(props: any) => safe(`<html><body data-shell="${props.request.headers.get("x-bext-shell")}" data-nav="${props.request.headers.get("x-bext-nav")}">${props.children}</body></html>`)],
    envelope: envelope("https://example.test/app", { "x-bext-shell": "same", "x-bext-nav": "1" }),
  } as any);
  expect(r.body).toContain('data-shell="same" data-nav="1"');
  expect(r.__varyHdrs.sort()).toEqual(["x-bext-nav", "x-bext-shell"]);
  expect(pageRequest).toBeUndefined();
});
