import { describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { clientRuntimeBody } from "./client";

/** Boot the nav runtime in a happy-dom page whose <head> is `liveHead`, click a link to a
 *  page whose document has `nextHead`, and return the live <head> after the soft swap. */
async function navigateHead(
  liveHead: string,
  nextHead: string,
  beforeClick?: (head: HTMLHeadElement) => void,
): Promise<{ head: HTMLHeadElement; title: string }> {
  const win = new Window({ url: "https://example.test/a" });
  // happy-dom's selector parser can read an undefined `window.SyntaxError` (see testing.ts).
  const w = win as unknown as Record<string, unknown>;
  if (!w.SyntaxError) w.SyntaxError = SyntaxError;
  const document = win.document as unknown as Document;
  document.write(`<!doctype html><html><head>${liveHead}</head><body><main><a id="go" href="/b">b</a></main></body></html>`);
  const nextHtml = `<!doctype html><html><head>${nextHead}</head><body><main><p>b</p></main></body></html>`;
  const fetch = async () => ({ ok: true, redirected: false, body: null, text: async () => nextHtml });
  new Function(
    "document", "window", "location", "history", "fetch", "URL", "TextDecoder",
    "DOMParser", "CustomEvent", "clearTimeout", "setTimeout", "console",
    clientRuntimeBody({ navigation: true, viewTransitions: false }),
  )(
    document, win, win.location, win.history, fetch, URL, TextDecoder,
    win.DOMParser, win.CustomEvent, clearTimeout, setTimeout, console,
  );
  beforeClick?.(document.head as HTMLHeadElement);
  (document.getElementById("go") as HTMLElement).click();
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  expect(document.querySelector("main p")?.textContent).toBe("b");
  return { head: document.head as HTMLHeadElement, title: document.title };
}

/** The live head's children as `tag attr=value …`, in order. */
function dump(head: HTMLHeadElement): string[] {
  return Array.from(head.children).map((el) =>
    [el.tagName.toLowerCase(), ...Array.from(el.attributes).map((a) => `${a.name}=${a.value}`)].join(" "));
}

describe("client navigation head sync", () => {
  it("syncs every managed key, removes stale ones and leaves unmanaged tags alone", async () => {
    const { head, title } = await navigateHead(
      `<meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width">` +
      `<title>A</title>` +
      `<meta name="description" content="desc A">` +
      `<meta name="robots" content="index, follow">` +
      `<meta name="googlebot" content="noimageindex">` +
      `<meta name="keywords" content="a,b">` +
      `<meta property="og:type" content="website">` +
      `<meta property="og:image" content="https://x/a1.png">` +
      `<meta property="og:image:width" content="800">` +
      `<meta property="og:image" content="https://x/a2.png">` +
      `<meta name="twitter:site" content="@a">` +
      `<link rel="stylesheet" href="/s.css">` +
      `<link rel="canonical" href="https://example.test/a">` +
      `<link rel="alternate" hreflang="fr" href="https://example.test/fr/a">` +
      `<link rel="alternate" hreflang="en" href="https://example.test/en/a">` +
      `<link rel="icon" href="/favicon.ico">` +
      `<script type="application/ld+json">{"@type":"Thing"}</script>`,
      `<meta charset="utf-8">` +
      `<meta name="viewport" content="width=1024">` +
      `<title>B</title>` +
      `<meta name="description" content="desc B">` +
      `<meta name="robots" content="noindex, nofollow">` +
      `<meta name="referrer" content="no-referrer">` +
      `<meta property="og:type" content="article">` +
      `<meta property="og:site_name" content="Site">` +
      `<meta property="og:locale" content="fr_FR">` +
      `<meta property="og:image" content="https://x/b.png">` +
      `<meta property="og:image:alt" content="B">` +
      `<meta name="twitter:creator" content="@b">` +
      `<meta name="twitter:image" content="https://x/tb.png">` +
      `<link rel="canonical" href="https://example.test/b">` +
      `<link rel="alternate" hreflang="de" href="https://example.test/de/b">` +
      `<link rel="icon" href="/other.ico">` +
      `<script type="application/ld+json">{"@type":"Other"}</script>`,
    );
    expect(title).toBe("B");
    expect(dump(head)).toEqual([
      "meta charset=utf-8",
      "meta name=viewport content=width=device-width",
      "title",
      "meta name=description content=desc B",
      "meta name=robots content=noindex, nofollow",
      "meta property=og:type content=article",
      "meta property=og:image content=https://x/b.png",
      "meta property=og:image:alt content=B",
      "link rel=stylesheet href=/s.css",
      "link rel=canonical href=https://example.test/b",
      "link rel=alternate hreflang=de href=https://example.test/de/b",
      "link rel=icon href=/favicon.ico",
      "script type=application/ld+json",
      "meta name=referrer content=no-referrer",
      "meta property=og:site_name content=Site",
      "meta property=og:locale content=fr_FR",
      "meta name=twitter:creator content=@b",
      "meta name=twitter:image content=https://x/tb.png",
    ]);
    expect(head.querySelector('script[type="application/ld+json"]')?.textContent).toBe(`{"@type":"Thing"}`);
  });

  it("keeps duplicate tags of one key equal to the new page (count and order)", async () => {
    const { head } = await navigateHead(
      `<meta name="robots" content="index">` +
      `<meta name="robots" content="follow">` +
      `<meta name="description" content="same">`,
      `<meta name="description" content="same">` +
      `<meta name="robots" content="noindex">`,
    );
    expect(dump(head)).toEqual([
      "meta name=robots content=noindex",
      "meta name=description content=same",
    ]);
  });

  it("leaves unchanged managed tags as the same live nodes", async () => {
    let before: Element[] = [];
    const { head } = await navigateHead(
      `<meta property="og:image" content="https://x/i.png"><meta property="og:image:width" content="1">`,
      `<meta property="og:image" content="https://x/i.png"><meta property="og:image:width" content="1">`,
      (h) => { before = Array.from(h.children); },
    );
    expect(Array.from(head.children)).toEqual(before);
    expect(Array.from(head.children)[0]).toBe(before[0]);
    expect(dump(head)).toEqual([
      "meta property=og:image content=https://x/i.png",
      "meta property=og:image:width content=1",
    ]);
  });

  it("removes every managed tag when the new page emits none", async () => {
    const { head } = await navigateHead(
      `<meta charset="utf-8"><meta name="description" content="d"><meta name="twitter:card" content="summary">` +
      `<meta name="twitter:image" content="https://x/t.png"><link rel="canonical" href="https://example.test/a">` +
      `<link rel="alternate" hreflang="fr" href="https://example.test/fr">` +
      `<link rel="alternate" type="application/rss+xml" href="/feed.xml">`,
      `<meta charset="utf-8">`,
    );
    expect(dump(head)).toEqual([
      "meta charset=utf-8",
      "link rel=alternate type=application/rss+xml href=/feed.xml",
    ]);
  });

  it("emits a real whitespace class for the rel regex (not a bare `s`)", () => {
    const body = clientRuntimeBody({ navigation: true, viewTransitions: false });
    expect(body).toContain(".replace(/\\s+/g,\" \")");
    expect(body).not.toContain("/s+/g");
  });

  it("matches rel tokens split or padded by tabs and newlines, and not `alternates`", async () => {
    const { head } = await navigateHead(
      `<link rel="canonical\n" href="https://example.test/a">` +
      `<link rel="alternate\tnext" hreflang="fr" href="https://example.test/fr/a">` +
      `<link rel="alternates" hreflang="de" href="https://example.test/de/a">`,
      `<link rel="\ncanonical" href="https://example.test/b">` +
      `<link rel="next\talternate" hreflang="fr" href="https://example.test/fr/b">`,
    );
    expect(dump(head)).toEqual([
      "link rel=\ncanonical href=https://example.test/b",
      "link rel=next\talternate hreflang=fr href=https://example.test/fr/b",
      "link rel=alternates hreflang=de href=https://example.test/de/a",
    ]);
  });
});
