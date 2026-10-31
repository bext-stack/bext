import { expect, test } from "bun:test";
import { injectMetadata, mergeMetadataLevels, mergeRobotsDirectives, renderMetadataHtml, runRoute } from "./prism-runtime";
import { SUSPENSE_CLIENT_RUNTIME, Suspense } from "./streaming";
import { h, safe } from "./jsx";

// Metadata ownership of <head> tags: layout + page metadata merged Next.js-
// style, the layout's hand-written tags with the same keys removed, robots
// merged restrictively, and the same head from the buffered and streaming paths.

function envelope(path: string) {
  return {
    request: { method: "GET", url: `https://site.test${path}`, headers: {} },
    params: {},
    searchParams: {},
  } as any;
}

const docLayout = (head: string) => (props: any) =>
  safe(`<html lang="fr"><head>${head}</head><body><main>${String(props.children ?? "")}</main></body></html>`);

function headOf(body: string): string {
  return body.slice(body.indexOf("<head>") + 6, body.indexOf("</head>"));
}

async function render(extra: Record<string, unknown>, layoutHead = "<title>Site</title>", path = "/p"): Promise<string> {
  const r: any = await runRoute({
    Page: () => safe("<p>x</p>"),
    layouts: [docLayout(layoutHead)],
    envelope: envelope(path),
    ...extra,
  } as any);
  return r.body;
}

async function renderStreamed(extra: Record<string, unknown>, layoutHead = "<title>Site</title>", path = "/p"): Promise<string> {
  const chunks: string[] = [];
  await runRoute({
    Page: () => safe("<p>x</p>"),
    layouts: [docLayout(layoutHead)],
    envelope: envelope(path),
    chunkSink: (s: string) => chunks.push(s),
    ...extra,
  } as any);
  // The streaming path adds a shell-end comment marker for the SPA consumer.
  return chunks.join("").replace("<!--bext-shell-end-->", "");
}

// ── byte-identity when nothing is emitted ──

test("no metadata: the document is byte-identical to the plain render", async () => {
  const head = '<meta charset="utf-8"><title data-x="">Site</title><meta name="description" content="d"><style>b{}</style>';
  const body = await render({}, head);
  expect(body).toBe(`<!DOCTYPE html><html lang="fr"><head>${head}${SUSPENSE_CLIENT_RUNTIME}</head><body><main><p>x</p></main></body></html>`);
  // An old wrapper (no layoutMetadata) and a layoutMetadata of empty levels agree.
  expect(await render({ layoutMetadata: [null] }, head)).toBe(body);
  expect(await render({ layoutMetadata: [{}] }, head)).toBe(body);
  expect(await render({ staticMetadata: {} }, head)).toBe(body);
  expect(injectMetadata("<html><head><title>a</title></head></html>", "")).toBe("<html><head><title>a</title></head></html>");
});

test("metadata without layout collisions lands where it always did", async () => {
  const body = await render({ staticMetadata: { title: "T", description: "D" } }, '<meta charset="utf-8"><style>b{}</style>');
  expect(headOf(body)).toBe(`<meta charset="utf-8"><title>T</title><meta name="description" content="D"><style>b{}</style>${SUSPENSE_CLIENT_RUNTIME}`);
});

test("new keys are additive: a metadata object without them renders as before", () => {
  const meta = {
    title: "T",
    description: "D",
    keywords: ["a", "b"],
    openGraph: { title: "OG", description: "OD", url: "/u", image: "/i.jpg" },
    twitter: { card: "summary", title: "TT", description: "TD", image: "/t.jpg" },
    alternates: { canonical: "https://x.test/p", languages: { en: "https://x.test/en/p" } },
  };
  expect(renderMetadataHtml(meta)).toBe(
    '<title>T</title><meta name="description" content="D"><meta name="keywords" content="a,b">' +
      '<meta property="og:title" content="OG"><meta property="og:description" content="OD"><meta property="og:url" content="/u"><meta property="og:image" content="/i.jpg">' +
      '<meta name="twitter:card" content="summary"><meta name="twitter:title" content="TT"><meta name="twitter:description" content="TD"><meta name="twitter:image" content="/t.jpg">' +
      '<link rel="canonical" href="https://x.test/p"><link rel="alternate" hreflang="en" href="https://x.test/en/p">',
  );
});

// ── rendering additions ──

test("og:type / og:site_name / og:locale, twitter:site / twitter:creator, referrer", () => {
  const html = renderMetadataHtml({
    referrer: "strict-origin-when-cross-origin",
    openGraph: { title: "T", type: "article", siteName: "Régal'Terre", locale: "fr_FR", image: "/i.jpg" },
    twitter: { card: "summary", site: "@site", creator: "@me", title: "T" },
  });
  expect(html).toBe(
    '<meta name="referrer" content="strict-origin-when-cross-origin">' +
      '<meta property="og:title" content="T"><meta property="og:type" content="article"><meta property="og:site_name" content="Régal\'Terre"><meta property="og:locale" content="fr_FR"><meta property="og:image" content="/i.jpg">' +
      '<meta name="twitter:card" content="summary"><meta name="twitter:site" content="@site"><meta name="twitter:creator" content="@me"><meta name="twitter:title" content="T">',
  );
});

test("robots object follows Next.js: only the set directives, {} emits nothing, googleBot is its own tag", () => {
  expect(renderMetadataHtml({ robots: "noindex, follow" })).toBe('<meta name="robots" content="noindex, follow">');
  expect(renderMetadataHtml({ robots: 'a"b' })).toBe('<meta name="robots" content="a&quot;b">');
  expect(renderMetadataHtml({ robots: { index: false, follow: true } })).toBe('<meta name="robots" content="noindex, follow">');
  expect(renderMetadataHtml({ robots: { index: false } })).toBe('<meta name="robots" content="noindex">');
  expect(renderMetadataHtml({ robots: {} })).toBe("");
  expect(renderMetadataHtml({ robots: { nocache: false } })).toBe("");
  expect(
    renderMetadataHtml({
      robots: {
        index: true,
        follow: false,
        noarchive: true,
        nosnippet: true,
        noimageindex: true,
        nocache: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
        googleBot: { index: true, "max-image-preview": "large" },
      },
    }),
  ).toBe(
    '<meta name="robots" content="index, nofollow, noarchive, nosnippet, noimageindex, nocache, max-video-preview:-1, max-image-preview:large, max-snippet:-1">' +
      '<meta name="googlebot" content="index, max-image-preview:large">',
  );
  expect(renderMetadataHtml({ robots: { googleBot: { index: false } } })).toBe('<meta name="googlebot" content="noindex">');
  expect(renderMetadataHtml({ robots: { googleBot: {} } })).toBe("");
});

// ── each de-duplication key ──

test("a metadata title removes the layout's <title>, attributes or not", async () => {
  const head = headOf(await render({ staticMetadata: { title: "T" } }, '<title data-x="">Site</title><TITLE>Old</TITLE>'));
  expect(head).toBe(`${SUSPENSE_CLIENT_RUNTIME}<title>T</title>`);
});

test("description, canonical, og:title, twitter:card and hreflang are owned by the metadata", async () => {
  const layoutHead =
    '<meta charset="utf-8">' +
    '<meta name="description" content="layout">' +
    '<link rel="canonical" href="https://x.test/">' +
    '<meta property="og:title" content="layout">' +
    '<meta name="twitter:card" content="summary_large_image" />' +
    '<link rel="alternate" hreflang="en" href="https://x.test/en">' +
    '<link rel="alternate" hreflang="de" href="https://x.test/de">' +
    '<link rel="alternate" type="application/rss+xml" href="/feed.xml">' +
    '<link rel="icon" href="/i.png">' +
    '<meta name="theme-color" content="#fff">' +
    '<style>b{}</style>';
  const head = headOf(
    await render(
      {
        staticMetadata: {
          description: "page",
          openGraph: { title: "page" },
          twitter: { card: "summary" },
          alternates: { canonical: "https://x.test/p", languages: { en: "https://x.test/en/p" } },
        },
      },
      layoutHead,
    ),
  );
  expect(head).toBe(
    '<meta charset="utf-8">' +
      '<link rel="alternate" hreflang="de" href="https://x.test/de">' +
      '<link rel="alternate" type="application/rss+xml" href="/feed.xml">' +
      '<link rel="icon" href="/i.png">' +
      '<meta name="theme-color" content="#fff">' +
      '<meta name="description" content="page"><meta property="og:title" content="page"><meta name="twitter:card" content="summary">' +
      '<link rel="canonical" href="https://x.test/p"><link rel="alternate" hreflang="en" href="https://x.test/en/p">' +
      "<style>b{}</style>" +
      SUSPENSE_CLIENT_RUNTIME,
  );
});

test("the key ignores which attribute and case the layout used (property= vs name=)", async () => {
  const head = headOf(await render({ staticMetadata: { twitter: { card: "summary" } } }, '<meta property="Twitter:Card" content="x">'));
  expect(head).toBe(`${SUSPENSE_CLIENT_RUNTIME}<meta name="twitter:card" content="summary">`);
});

test("image families are replaced as a block (og:image and twitter:image)", async () => {
  const layoutHead =
    '<meta property="og:image" content="/layout.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:alt" content="L">' +
    '<meta name="twitter:image" content="/lt.jpg"><meta name="twitter:image:alt" content="LT">';
  const both = headOf(await render({ staticMetadata: { openGraph: { image: "/p.jpg" }, twitter: { image: "/pt.jpg" } } }, layoutHead));
  expect(both).toBe(`${SUSPENSE_CLIENT_RUNTIME}<meta property="og:image" content="/p.jpg"><meta name="twitter:image" content="/pt.jpg">`);
  // Only og:image set → the twitter family stays.
  const og = headOf(await render({ staticMetadata: { openGraph: { image: "/p.jpg" } } }, layoutHead));
  expect(og).toBe(
    `<meta name="twitter:image" content="/lt.jpg"><meta name="twitter:image:alt" content="LT">${SUSPENSE_CLIENT_RUNTIME}<meta property="og:image" content="/p.jpg">`,
  );
});

test("file-convention tags claim nothing: a layout's own og:image family stays (the demo.bext.dev case)", async () => {
  const layoutHead =
    '<meta property="og:image" content="https://x.test/__bext/api/og?t=1"><meta property="og:image:secure_url" content="https://x.test/__bext/api/og?t=1">' +
    '<meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">' +
    '<meta property="og:image:alt" content="A"><link rel="icon" href="/l.ico">';
  const head = headOf(await render({ opengraphImageUrl: "/opengraph-image.svg", iconUrl: "/icon.png" }, layoutHead));
  expect(head).toBe(
    `${layoutHead}${SUSPENSE_CLIENT_RUNTIME}<link rel="icon" href="/icon.png"><meta property="og:image" content="/opengraph-image.svg">`,
  );
  // The same with page metadata: only the page's own keys are owned.
  const withMeta = headOf(await render({ opengraphImageUrl: "/opengraph-image.svg", staticMetadata: { title: "T" } }, "<title>L</title>" + layoutHead));
  expect(withMeta).toBe(`${layoutHead}${SUSPENSE_CLIENT_RUNTIME}<meta property="og:image" content="/opengraph-image.svg"><title>T</title>`);
});

test("layout og:image:* without its own og:image describe the metadata image and stay (the webdesign29 case)", async () => {
  const layoutHead = '<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="A">';
  const head = headOf(await render({ staticMetadata: { openGraph: { image: "/card.png" } } }, layoutHead));
  expect(head).toBe(`${layoutHead}${SUSPENSE_CLIENT_RUNTIME}<meta property="og:image" content="/card.png">`);
});

test("a stray quote in an unquoted attribute value does not hide the tags after it", () => {
  const html = "<html><head><meta name=x content=it's><title>L</title><meta name=robots content=noindex></head></html>";
  expect(injectMetadata(html, renderMetadataHtml({ title: "T", robots: { index: true } }))).toBe(
    '<html><head><meta name=x content=it\'s><title>T</title><meta name="robots" content="noindex"></head></html>',
  );
  // Quoted values still hide a `>` inside them.
  expect(injectMetadata('<html><head><meta name="x" content="a>b"><title>L</title></head></html>', "<title>T</title>")).toBe(
    '<html><head><meta name="x" content="a>b"><title>T</title></head></html>',
  );
});

test("tags inside script, style, template, noscript and comments are never touched", async () => {
  const layoutHead =
    '<script>var s = "<title>x</title><meta name=\\"description\\" content=\\"s\\">";</script>' +
    '<!-- <meta name="description" content="c"> -->' +
    '<noscript><meta name="description" content="n"></noscript>' +
    '<template><title>tpl</title></template>' +
    '<meta name="description" content="real">';
  const head = headOf(await render({ staticMetadata: { title: "T", description: "D" } }, layoutHead));
  expect(head).toBe(
    '<script>var s = "<title>x</title><meta name=\\"description\\" content=\\"s\\">";</script>' +
      '<!-- <meta name="description" content="c"> -->' +
      '<noscript><meta name="description" content="n"></noscript>' +
      '<template><title>tpl</title></template>' +
      SUSPENSE_CLIENT_RUNTIME +
      '<title>T</title><meta name="description" content="D">',
  );
});

test("the body is never touched", () => {
  const html = '<html><head><title>a</title></head><body><svg><title>icon</title></svg><meta name="description" content="b"></body></html>';
  expect(injectMetadata(html, '<title>T</title><meta name="description" content="D">')).toBe(
    '<html><head><title>T</title><meta name="description" content="D"></head><body><svg><title>icon</title></svg><meta name="description" content="b"></body></html>',
  );
});

// ── robots: restrictive merge ──

test("robots: a metadata index never re-enables a layout noindex", async () => {
  const head = headOf(await render({ staticMetadata: { robots: { index: true, follow: true } } }, '<meta name="robots" content="noindex,nofollow">'));
  expect(head).toBe(`${SUSPENSE_CLIENT_RUNTIME}<meta name="robots" content="noindex, nofollow">`);
  expect((head.match(/name="robots"/g) || []).length).toBe(1);
});

test("robots: a metadata noindex wins over a layout index (the /panier/reprendre case)", async () => {
  const head = headOf(
    await render({ staticMetadata: { robots: "noindex, nofollow" } }, '<meta name="robots" content="index,follow,max-image-preview:large">'),
  );
  expect(head).toBe(`${SUSPENSE_CLIENT_RUNTIME}<meta name="robots" content="noindex, nofollow, max-image-preview:large">`);
});

test("robots merge: flags unioned, metadata wins key:value, none/all expand, googlebot merged separately", () => {
  expect(mergeRobotsDirectives(["index, follow, max-snippet:10, noarchive", "max-snippet:-1, nocache"])).toBe(
    "index, follow, noarchive, nocache, max-snippet:-1",
  );
  expect(mergeRobotsDirectives(["none", "index, follow"])).toBe("noindex, nofollow");
  expect(mergeRobotsDirectives(["all", "nofollow"])).toBe("index, nofollow");
  const html = injectMetadata(
    '<html><head><meta name="googlebot" content="noindex"><meta name="robots" content="index"></head></html>',
    renderMetadataHtml({ robots: { index: true, googleBot: { index: true, nosnippet: true } } }),
  );
  expect(html).toBe('<html><head><meta name="robots" content="index"><meta name="googlebot" content="noindex, nosnippet"></head></html>');
});

test("robots only in the layout or only in the metadata passes through unchanged", async () => {
  expect(headOf(await render({ staticMetadata: { title: "T" } }, '<meta name="robots" content="noindex">'))).toBe(
    `<meta name="robots" content="noindex">${SUSPENSE_CLIENT_RUNTIME}<title>T</title>`,
  );
  expect(headOf(await render({ staticMetadata: { robots: "index, follow" } }, ""))).toBe(
    `${SUSPENSE_CLIENT_RUNTIME}<meta name="robots" content="index, follow">`,
  );
});

// ── layout merge + title template/default/absolute ──

test("merge: deeper level wins per top-level key, objects are replaced whole", () => {
  const m = mergeMetadataLevels([
    { description: "root", openGraph: { siteName: "S", type: "website" }, robots: { index: true } },
    null,
    { openGraph: { title: "page" }, keywords: undefined, robots: null },
  ]);
  expect(m).toEqual({ description: "root", openGraph: { title: "page" }, robots: null });
  expect(mergeMetadataLevels([null, undefined])).toBeNull();
});

test("title: template from an ancestor, default when unset, absolute bypass, own template for descendants only", () => {
  const root = { title: { default: "Site", template: "%s | Site" } };
  expect(mergeMetadataLevels([root, { title: "Page" }])!.title).toBe("Page | Site");
  expect(mergeMetadataLevels([root, { description: "d" }])!.title).toBe("Site");
  expect(mergeMetadataLevels([root, { title: { absolute: "Alone" } }])!.title).toBe("Alone");
  // A level's own template doesn't format its own default.
  expect(mergeMetadataLevels([{ title: { default: "Home", template: "%s · X" } }])!.title).toBe("Home");
  // Nested: the section's default is formatted by the root template, the page by the section's.
  const section = { title: { default: "Blog", template: "%s — Blog" } };
  expect(mergeMetadataLevels([root, section])!.title).toBe("Blog | Site");
  expect(mergeMetadataLevels([root, section, { title: "Post" }])!.title).toBe("Post — Blog");
  // "$&" in a title is literal, not a replacement pattern.
  expect(mergeMetadataLevels([root, { title: "A $& B" }])!.title).toBe("A $& B | Site");
  // A template-only title emits no <title>.
  expect(mergeMetadataLevels([{ title: { template: "%s | S" } }])!.title).toBeUndefined();
});

test("layout metadata flows through runRoute (static + generateMetadata with route/status)", async () => {
  const seen: any[] = [];
  const body = await render(
    {
      layoutMetadata: [
        {
          generateMetadata: (a: any) => {
            seen.push(a);
            return { title: { default: "Site", template: "%s | Site" }, twitter: { card: "summary_large_image" } };
          },
        },
      ],
      generateMetadata: (a: any) => {
        seen.push(a);
        return { title: "Panier" };
      },
    },
    '<title>Site</title><meta name="twitter:card" content="summary_large_image">',
    "/panier",
  );
  expect(headOf(body)).toBe(`${SUSPENSE_CLIENT_RUNTIME}<title>Panier | Site</title><meta name="twitter:card" content="summary_large_image">`);
  expect(seen.length).toBe(2);
  for (const a of seen) {
    expect(a.route).toEqual({ pathname: "/panier", host: "site.test" });
    expect(a.status).toBe(200);
    expect(a.params).toEqual({});
  }
});

test("a throwing generateMetadata skips its level only, warns once, and never 5xxes", async () => {
  const warns: unknown[] = [];
  const orig = console.warn;
  console.warn = (...a: unknown[]) => void warns.push(a);
  try {
    const boom = () => {
      throw new Error("nope");
    };
    const args = {
      layoutMetadata: [{ generateMetadata: boom }, { metadata: { description: "section" } }],
      staticMetadata: { title: "T" },
    };
    const head = headOf(await render(args));
    expect(head).toBe(`${SUSPENSE_CLIENT_RUNTIME}<title>T</title><meta name="description" content="section">`);
    await render(args);
    expect(warns.length).toBe(1);
  } finally {
    console.warn = orig;
  }
});

// ── not-found and error paths get the layout metadata ──

test("404 (not-found.tsx) injects layout-only metadata resolved with status 404", async () => {
  const seen: any[] = [];
  const r: any = await runRoute({
    Page: () => safe("never"),
    layouts: [docLayout('<title>Site</title><meta name="robots" content="index,follow">')],
    layoutMetadata: [
      {
        generateMetadata: (a: any) => {
          seen.push(a);
          return a.status === 404 ? { title: "Page introuvable", robots: { index: false } } : {};
        },
      },
    ],
    staticMetadata: { title: "PAGE ONLY" },
    loader: async () => {
      throw new Response(null, { status: 404 });
    },
    notFoundComponent: () => safe("<h1>404</h1>"),
    envelope: envelope("/missing"),
    dynamic: "force-dynamic",
  } as any);
  expect(r.status).toBe(404);
  expect(headOf(r.body)).toBe('<title>Page introuvable</title><meta name="robots" content="noindex, follow">');
  expect(seen[0].status).toBe(404);
  expect(seen[0].route).toEqual({ pathname: "/missing", host: "site.test" });
});

test("error.tsx path injects layout-only metadata resolved with status 500", async () => {
  const seen: any[] = [];
  const r: any = await runRoute({
    Page: () => safe("never"),
    layouts: [docLayout("<title>Site</title>")],
    layoutMetadata: [
      {
        generateMetadata: (a: any) => {
          seen.push(a);
          return { title: a.status === 500 ? "Erreur" : "Site", robots: "noindex" };
        },
      },
    ],
    staticMetadata: { title: "PAGE ONLY" },
    loader: async () => {
      throw new Error("boom");
    },
    errorBoundary: () => safe("<h1>Erreur</h1>"),
    envelope: envelope("/err"),
    dynamic: "force-dynamic",
  } as any);
  expect(r.status).toBe(500);
  expect(headOf(r.body)).toBe('<title>Erreur</title><meta name="robots" content="noindex">');
  expect(seen[0].status).toBe(500);
});

test("404 / error paths without layoutMetadata are unchanged (old wrapper)", async () => {
  const r: any = await runRoute({
    Page: () => safe("never"),
    layouts: [docLayout("<title>Site</title>")],
    staticMetadata: { title: "PAGE ONLY" },
    loader: async () => {
      throw new Response(null, { status: 404 });
    },
    notFoundComponent: () => safe("<h1>404</h1>"),
    envelope: envelope("/missing"),
    dynamic: "force-dynamic",
  } as any);
  expect(r.body).toBe('<!DOCTYPE html><html lang="fr"><head><title>Site</title></head><body><main><h1>404</h1></main></body></html>');
});

// ── buffered vs streaming parity ──

test("buffered and streaming paths produce the same document", async () => {
  const layoutHead =
    '<meta charset="utf-8"><title>Site</title><meta name="description" content="layout"><meta name="robots" content="noindex">' +
    '<meta property="og:image" content="/l.jpg"><meta property="og:image:width" content="1"><link rel="stylesheet" href="/a.css"><style>b{}</style>';
  const cases: Array<Record<string, unknown>> = [
    {},
    { staticMetadata: { title: "T", description: "D", robots: { index: true }, openGraph: { images: ["/p.jpg"] } } },
    {
      layoutMetadata: [{ metadata: { title: { default: "S", template: "%s | S" }, twitter: { card: "summary" } } }],
      staticMetadata: { title: "T" },
      iconUrl: "/icon.png",
    },
  ];
  for (const extra of cases) {
    for (const lh of [layoutHead, "<title>Site</title>"]) {
      expect(await renderStreamed(extra, lh)).toBe(await render(extra, lh));
    }
  }
});

test("streaming parity holds when an async child splits the head across chunks", async () => {
  const AsyncFonts = async () => safe('<link rel="preconnect" href="https://fonts.test">');
  const Layout = (props: any) =>
    h(
      "html",
      { lang: "fr" },
      h(
        "head",
        null,
        h("title", null, "Site"),
        h("meta", { name: "robots", content: "noindex" }),
        h(AsyncFonts, null),
        h("meta", { name: "description", content: "L" }),
      ),
      h("body", null, h("main", null, props.children)),
    );
  const extra = { staticMetadata: { title: "T", description: "D", robots: { index: true } } };
  const base = { Page: () => safe("<p>x</p>"), layouts: [Layout], envelope: envelope("/p"), ...extra } as any;
  const buffered: any = await runRoute(base);
  const chunks: string[] = [];
  await runRoute({ ...base, chunkSink: (s: string) => chunks.push(s) });
  // The head really was split by the async pump...
  expect(chunks.length).toBeGreaterThan(2);
  const streamed = chunks.join("").replace("<!--bext-shell-end-->", "");
  expect(streamed).toBe(buffered.body);
  // ...and de-duplicated with the restrictive robots merge.
  const head = headOf(streamed);
  expect((head.match(/<title/g) || []).length).toBe(1);
  expect((head.match(/name="description"/g) || []).length).toBe(1);
  expect((head.match(/name="robots"/g) || []).length).toBe(1);
  expect(head).toContain('<title>T</title><meta name="description" content="D"><meta name="robots" content="noindex">');
});

test("streaming without metadata keeps the head chunks flowing unbuffered", async () => {
  const AsyncBit = async () => safe('<link rel="preconnect" href="https://fonts.test">');
  const Layout = (props: any) =>
    h("html", null, h("head", null, h("title", null, "Site"), h(AsyncBit, null)), h("body", null, props.children));
  const chunks: string[] = [];
  const base = { Page: () => safe("<p>x</p>"), layouts: [Layout], envelope: envelope("/p") } as any;
  await runRoute({ ...base, chunkSink: (s: string) => chunks.push(s) });
  const buffered: any = await runRoute(base);
  expect(chunks.join("").replace("<!--bext-shell-end-->", "")).toBe(buffered.body);
  // The chunk opening <head> went out before the head closed.
  expect(chunks.some((c) => c.indexOf("<head>") >= 0 && c.indexOf("</head>") < 0)).toBe(true);
});

// ── only the real head: comments and raw-text content are not markup ──

test("streaming: a '<body' inside a head script does not end the head hold", async () => {
  const AsyncFonts = async () => safe('<link rel="preconnect" href="https://fonts.test">');
  const Layout = (props: any) =>
    h(
      "html",
      null,
      h(
        "head",
        null,
        h("title", null, "Site"),
        h(AsyncFonts, null),
        safe('<script>var t="<body class=x>";</script>'),
        h("meta", { name: "description", content: "L" }),
      ),
      h("body", null, props.children),
    );
  const base = { Page: () => safe("<p>x</p>"), layouts: [Layout], envelope: envelope("/p"), staticMetadata: { title: "T", description: "D" } } as any;
  const buffered: any = await runRoute(base);
  const chunks: string[] = [];
  await runRoute({ ...base, chunkSink: (s: string) => chunks.push(s) });
  expect(chunks.length).toBeGreaterThan(2);
  const streamed = chunks.join("").replace("<!--bext-shell-end-->", "");
  expect(streamed).toBe(buffered.body);
  const head = headOf(streamed);
  expect(head).toContain('<script>var t="<body class=x>";</script>');
  expect((head.match(/<title/g) || []).length).toBe(1);
  expect((head.match(/name="description"/g) || []).length).toBe(1);
  // Runtime then metadata at the real head end, not inside the script string.
  expect(head.endsWith(SUSPENSE_CLIENT_RUNTIME + '<title>T</title><meta name="description" content="D">')).toBe(true);
});

test("a literal '</head>' inside a head script: runtime and metadata go to the real head end", async () => {
  const layoutHead = '<title>Site</title><script>var s="</head>";</script><meta name="description" content="L">';
  const extra = { staticMetadata: { title: "T", description: "D" } };
  const buffered = await render(extra, layoutHead);
  expect(await renderStreamed(extra, layoutHead)).toBe(buffered);
  expect(buffered).toContain('<script>var s="</head>";</script>');
  expect(buffered).toContain(SUSPENSE_CLIENT_RUNTIME + '<title>T</title><meta name="description" content="D"></head><body>');
  expect((buffered.match(/<title/g) || []).length).toBe(1);
  expect((buffered.match(/name="description"/g) || []).length).toBe(1);
  // Without metadata the runtime alone also lands at the real </head>.
  const plain = await render({}, layoutHead);
  expect(plain).toContain('<script>var s="</head>";</script><meta name="description" content="L">' + SUSPENSE_CLIENT_RUNTIME + "</head>");
});

test("streaming: a '<head>' string in a headless fragment holds nothing; reveals follow their placeholder", async () => {
  const Slow = async () => {
    await new Promise((r) => setTimeout(r, 80));
    return safe("<b>done</b>");
  };
  const Page = () =>
    h("div", null, safe('<script>var s="<head>";</script>'), h(Suspense, { fallback: "wait" }, h(Slow, null)), h("p", null, "after"));
  const chunks: string[] = [];
  const t0 = Date.now();
  const times: number[] = [];
  await runRoute({
    Page,
    layouts: [],
    envelope: envelope("/p"),
    staticMetadata: { title: "T", description: "D" },
    chunkSink: (s: string) => {
      chunks.push(s);
      times.push(Date.now() - t0);
    },
  } as any);
  const all = chunks.join("");
  const placeholder = all.indexOf("<bext-suspense");
  const swap = all.indexOf("__bextSuspense.swap(");
  expect(placeholder).toBeGreaterThanOrEqual(0);
  expect(swap).toBeGreaterThan(placeholder);
  // The shell (placeholder + "after") went out before the Suspense resolved.
  const shellChunk = chunks.findIndex((c) => c.indexOf("<p>after</p>") >= 0);
  expect(shellChunk).toBeGreaterThanOrEqual(0);
  expect(times[shellChunk]).toBeLessThan(60);
});

test("placement ignores a stylesheet inside a comment, noscript or script", () => {
  const cases = [
    '<!--[if lt IE 9]><link rel="stylesheet" href="/ie.css"><![endif]-->',
    '<noscript><link rel="stylesheet" href="/nojs.css"></noscript>',
    '<script>document.write("<style>b{}</style>")</script>',
  ];
  for (const opaque of cases) {
    const html = `<html><head><meta name="description" content="layout"><meta property="og:title" content="L">${opaque}<link rel="stylesheet" href="/a.css"></head><body></body></html>`;
    const out = injectMetadata(html, '<meta name="description" content="page"><meta property="og:title" content="P">');
    expect(out).toBe(
      `<html><head>${opaque}<meta name="description" content="page"><meta property="og:title" content="P"><link rel="stylesheet" href="/a.css"></head><body></body></html>`,
    );
  }
});

test("an abruptly closed comment (<!--> / <!--->) does not hide the tags after it", () => {
  for (const c of ["<!-->", "<!--->"]) {
    const out = injectMetadata(`<html><head>${c}<title>Old</title><!-- x --></head><body></body></html>`, "<title>T</title>");
    expect(out).toBe(`<html><head>${c}<!-- x --><title>T</title></head><body></body></html>`);
  }
});

test("robots merge keeps an RFC 850 unavailable_after date whole", () => {
  expect(
    mergeRobotsDirectives(["noindex, unavailable_after: Friday, 25-Jun-2010 15:00:00 PST", "unavailable_after: Monday, 01-Jan-2030 10:00:00 PST"]),
  ).toBe("noindex, unavailable_after:Monday, 01-Jan-2030 10:00:00 PST");
  expect(mergeRobotsDirectives(["unavailable_after: Fri, 25 Jun 2010 15:00:00 GMT, nofollow"])).toBe(
    "nofollow, unavailable_after:Fri, 25 Jun 2010 15:00:00 GMT",
  );
});

test("a metadata og:image repeating the layout's url keeps the layout's dimensions", () => {
  const layout =
    '<html><head><meta property="og:image" content="https://s.test/og.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"></head><body></body></html>';
  const same = injectMetadata(layout, '<meta property="og:image" content="https://s.test/og.jpg">');
  expect(same).toBe(
    '<html><head><meta property="og:image" content="https://s.test/og.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"></head><body></body></html>',
  );
  // A different url: the layout's dimensions described the image that is gone.
  const other = injectMetadata(layout, '<meta property="og:image" content="https://s.test/p.jpg">');
  expect(other).toBe('<html><head><meta property="og:image" content="https://s.test/p.jpg"></head><body></body></html>');
  // The metadata's own dimensions win over the layout's.
  const own = injectMetadata(
    layout,
    '<meta property="og:image" content="https://s.test/og.jpg"><meta property="og:image:width" content="800">',
  );
  expect(own).toBe('<html><head><meta property="og:image" content="https://s.test/og.jpg"><meta property="og:image:width" content="800"></head><body></body></html>');
});
