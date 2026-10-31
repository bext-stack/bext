import { expect, test } from "bun:test";
import { encodeResult, renderMetadataHtml, runRoute } from "./prism-runtime";
import { safe } from "./jsx";

// A root layout that renders a full document, like every PRISM site's.
const RootLayout = (props: any) =>
  safe(`<html lang="fr"><head><title>Site</title></head><body>${String(props.children ?? "")}</body></html>`);

function envelope(path: string) {
  return {
    request: { method: "GET", url: `https://site.test${path}`, headers: {} },
    params: {},
    searchParams: {},
  } as any;
}

function wireBody(wire: string): string {
  const sep = wire.indexOf("\n", 4);
  return wire.slice(sep + 1);
}

function countDoctypes(s: string): number {
  return (s.match(/<!doctype/gi) || []).length;
}

// ── 1. Every full HTML document starts with <!DOCTYPE html>, exactly once ──

test("a normal page render starts with the doctype once", async () => {
  const r: any = await runRoute({ Page: () => safe("<p>ok</p>"), layouts: [RootLayout], envelope: envelope("/") } as any);
  expect(r.kind).toBe("html");
  expect(r.body.startsWith("<!DOCTYPE html><html")).toBe(true);
  expect(countDoctypes(wireBody(encodeResult(r)))).toBe(1);
});

test("the not-found.tsx fallback (loader throws a 404 Response) is a standards-mode document", async () => {
  const loader = async () => {
    throw new Response(null, { status: 404 });
  };
  const r: any = await runRoute({
    Page: () => safe("<p>never</p>"),
    layouts: [RootLayout],
    loader,
    notFoundComponent: () => safe("<h1>Introuvable</h1>"),
    envelope: envelope("/missing"),
    dynamic: "force-dynamic",
  } as any);
  expect(r.kind).toBe("response");
  expect(r.status).toBe(404);
  expect(r.body.startsWith("<!DOCTYPE html><html")).toBe(true);
  expect(r.body).toContain("<h1>Introuvable</h1>");
  const body = wireBody(encodeResult(r));
  expect(body.startsWith("<!DOCTYPE html><html")).toBe(true);
  expect(countDoctypes(body)).toBe(1);
});

test("the error.tsx boundary render is a standards-mode document", async () => {
  const loader = async () => {
    throw new Error("boom");
  };
  const r: any = await runRoute({
    Page: () => safe("<p>never</p>"),
    layouts: [RootLayout],
    loader,
    errorBoundary: () => safe("<h1>Erreur</h1>"),
    envelope: envelope("/err"),
    dynamic: "force-dynamic",
  } as any);
  expect(r.status).toBe(500);
  expect(r.body.startsWith("<!DOCTYPE html><html")).toBe(true);
  expect(countDoctypes(wireBody(encodeResult(r)))).toBe(1);
});

test("a loader-returned HTML Response body gets the doctype on the wire", async () => {
  const loader = async () =>
    new Response("<html><body>custom</body></html>", { status: 410, headers: { "content-type": "text/html; charset=utf-8" } });
  const r: any = await runRoute({ Page: () => safe(""), layouts: [RootLayout], loader, envelope: envelope("/gone"), dynamic: "force-dynamic" } as any);
  expect(r.kind).toBe("response");
  const body = wireBody(encodeResult(r));
  expect(body).toBe("<!DOCTYPE html><html><body>custom</body></html>");
});

test("encodeResult never doubles a doctype and leaves fragments, non-HTML and binary bodies alone", () => {
  const html = [["content-type", "text/html"]] as Array<[string, string]>;
  expect(wireBody(encodeResult({ kind: "response", status: 200, headers: html, body: "<!doctype html><html></html>" }))).toBe("<!doctype html><html></html>");
  expect(wireBody(encodeResult({ kind: "response", status: 200, headers: html, body: "<p>fragment</p>" }))).toBe("<p>fragment</p>");
  expect(wireBody(encodeResult({ kind: "response", status: 200, headers: [["content-type", "text/plain"]], body: "<html></html>" }))).toBe("<html></html>");
  expect(wireBody(encodeResult({ kind: "response", status: 302, headers: [["location", "/"]], body: "" }))).toBe("");
  const b64 = Buffer.from("<html></html>").toString("base64");
  expect(wireBody(encodeResult({ kind: "response", status: 200, headers: html, body: b64, body_encoding: "base64" }))).toBe(b64);
});

test("the streaming sink gets the doctype on the first chunk only", async () => {
  const chunks: string[] = [];
  await runRoute({
    Page: () => safe("<p>stream</p>"),
    layouts: [RootLayout],
    envelope: envelope("/s"),
    chunkSink: (s: string) => chunks.push(s),
  } as any);
  const all = chunks.join("");
  expect(all.startsWith("<!DOCTYPE html>")).toBe(true);
  expect(countDoctypes(all)).toBe(1);
});

// ── 2. openGraph.images / twitter.images like Next.js ──

async function headFor(metadata: Record<string, unknown>): Promise<string> {
  const r: any = await runRoute({
    Page: () => safe("<p>x</p>"),
    layouts: [RootLayout],
    staticMetadata: metadata,
    envelope: envelope("/m"),
  } as any);
  const body: string = r.body;
  return body.slice(body.indexOf("<head>"), body.indexOf("</head>"));
}

test("single-string image output is unchanged (og + twitter)", async () => {
  const head = await headFor({
    openGraph: { title: "T", image: "https://x.test/a.jpg" },
    twitter: { card: "summary_large_image", image: "https://x.test/a.jpg" },
  });
  expect(head).toContain('<meta property="og:title" content="T"><meta property="og:image" content="https://x.test/a.jpg"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="https://x.test/a.jpg">');
  expect(head).not.toContain("og:image:");
});

test("Next.js images: string form", async () => {
  const head = await headFor({ openGraph: { images: "https://x.test/a.jpg" }, twitter: { images: "https://x.test/t.jpg" } });
  expect(head).toContain('<meta property="og:image" content="https://x.test/a.jpg">');
  expect(head).toContain('<meta name="twitter:image" content="https://x.test/t.jpg">');
});

test("Next.js images: array of strings and objects, one og:image per item with its properties", async () => {
  const head = await headFor({
    openGraph: {
      images: [
        { url: "https://x.test/1.jpg", width: 1200, height: 630, alt: 'Vue "large"' },
        "https://x.test/2.jpg",
        { url: new URL("https://x.test/3.png"), type: "image/png", secureUrl: "https://x.test/3.png" },
        { width: 10 }, // no url → skipped
      ],
    },
    twitter: { images: [{ url: "https://x.test/t.jpg", alt: "Alt" }, "https://x.test/t2.jpg"] },
  });
  expect(head).toContain(
    '<meta property="og:image" content="https://x.test/1.jpg">' +
      '<meta property="og:image:width" content="1200">' +
      '<meta property="og:image:height" content="630">' +
      '<meta property="og:image:alt" content="Vue &quot;large&quot;">' +
      '<meta property="og:image" content="https://x.test/2.jpg">' +
      '<meta property="og:image" content="https://x.test/3.png">' +
      '<meta property="og:image:secure_url" content="https://x.test/3.png">' +
      '<meta property="og:image:type" content="image/png">',
  );
  expect((head.match(/property="og:image"/g) || []).length).toBe(3);
  expect(head).toContain(
    '<meta name="twitter:image" content="https://x.test/t.jpg"><meta name="twitter:image:alt" content="Alt"><meta name="twitter:image" content="https://x.test/t2.jpg">',
  );
});

test("Next.js images: single object form", async () => {
  const head = await headFor({ openGraph: { images: { url: "/og.png", width: "800", height: "600" } } });
  expect(head).toContain('<meta property="og:image" content="/og.png"><meta property="og:image:width" content="800"><meta property="og:image:height" content="600">');
});

test("image and images together: image first, identical URL emitted once", async () => {
  const head = await headFor({ openGraph: { image: "/a.jpg", images: ["/a.jpg", "/b.jpg"] } });
  expect(head).toContain('<meta property="og:image" content="/a.jpg"><meta property="og:image" content="/b.jpg">');
  expect((head.match(/property="og:image"/g) || []).length).toBe(2);
});

// ── Parallel implementation guard: the bext-lite React entry carries a hand-
// kept JS copy of renderMetadataHtml (crates/bext-turbopack/src/bin/
// bext-lite-build.rs, REACT_ENTRY_HELPERS). Both must render the same tags.
test("bext-lite React entry metadata renderer matches the PRISM runtime", async () => {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const rs = readFileSync(
    fileURLToPath(new URL("../../../../crates/bext-turbopack/src/bin/bext-lite-build.rs", import.meta.url)),
    "utf-8",
  );
  const open = 'const REACT_ENTRY_HELPERS: &str = r##"';
  const start = rs.indexOf(open) + open.length;
  const src = rs.slice(start, rs.indexOf('"##;', start));
  const liteRender = new Function(src + "\nreturn __bextRenderMetadataHtml;")() as (m: unknown) => string;
  const cases: Record<string, unknown>[] = [
    { title: "T", openGraph: { title: "T", url: "/u", image: "/a.jpg" }, twitter: { card: "summary", image: "/a.jpg" } },
    { openGraph: { images: [{ url: "/1.jpg", width: 1200, height: 630, alt: "A" }, "/2.jpg"] }, twitter: { images: { url: "/t.jpg", alt: "x" } } },
    { openGraph: { image: "/a.jpg", images: ["/a.jpg", { url: "/b.png", type: "image/png", secureUrl: "/b.png" }] } },
  ];
  for (const meta of cases) {
    const lite = liteRender(meta);
    expect(lite.length).toBeGreaterThan(0);
    expect(await headFor(meta)).toContain(lite);
  }
  // Every key runRoute renders: the two renderers must agree byte for byte, so
  // a key added to one and not the other fails here.
  const full: Record<string, unknown>[] = [
    {
      title: "T",
      description: "D",
      keywords: ["a", "b"],
      referrer: "origin",
      robots: {
        index: false,
        follow: true,
        noarchive: true,
        nosnippet: true,
        noimageindex: true,
        nocache: true,
        notranslate: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
        googleBot: { index: true, nosnippet: true, "max-snippet": 10 },
      },
      openGraph: { title: "OT", description: "OD", url: "/u", type: "article", siteName: "S", locale: "fr_FR", images: [{ url: "/1.jpg", width: 1, height: 2, alt: "A" }] },
      twitter: { card: "summary", site: "@s", creator: "@c", title: "TT", description: "TD", image: "/t.jpg" },
      alternates: { canonical: "https://x.test/", languages: { en: "https://x.test/en" } },
    },
    { robots: "noindex, follow" },
    { robots: {} },
    { robots: { googleBot: { index: false } } },
    { keywords: "k" },
  ];
  for (const meta of full) expect(liteRender(meta)).toBe(renderMetadataHtml(meta));
});

test("a doctype is never put in front of a BOM or non-ASCII space (would push <head> into <body>)", async () => {
  for (const lead of ["﻿", " "]) {
    const Layout = (props: any) => safe(`${lead}<html><head><title>t</title></head><body>${String(props.children ?? "")}</body></html>`);
    const r: any = await runRoute({ Page: () => safe("<p>ok</p>"), layouts: [Layout], envelope: envelope("/") } as any);
    expect(r.body.startsWith(lead + "<html")).toBe(true);
    expect(countDoctypes(wireBody(encodeResult(r)))).toBe(0);
  }
  // ASCII whitespace before the root is still a document.
  const Ws = (props: any) => safe(`\r\n\t <html><body>${String(props.children ?? "")}</body></html>`);
  const r: any = await runRoute({ Page: () => safe("x"), layouts: [Ws], envelope: envelope("/") } as any);
  expect(r.body.startsWith("<!DOCTYPE html>\r\n\t <html")).toBe(true);
});

// ── 3. robots (string + Next-style object) ──

test("metadata.robots renders a robots meta in <head>", async () => {
  expect(await headFor({ title: "T", robots: "noindex, follow" })).toContain('<meta name="robots" content="noindex, follow">');
  expect(await headFor({ robots: { index: false, follow: true } })).toContain('<meta name="robots" content="noindex, follow">');
  expect(await headFor({ title: "T" })).not.toContain('name="robots"');
});
