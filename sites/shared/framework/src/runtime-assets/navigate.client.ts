import type {
  BextNavigateOptions,
  BextRuntimeWindow,
  ClientRuntimeConfig,
  ViewTransitionDocument,
} from "./client-config.client";

type NavigationTrigger = "click" | "popstate" | "programmatic";

interface NavigationState {
  path: string;
  requestPath: string;
  trigger: NavigationTrigger;
  controller: AbortController | null;
  reader: ReadableStreamDefaultReader<Uint8Array> | null;
  cancelled: boolean;
  settled?: boolean;
  interrupted?: boolean;
  streaming?: boolean;
  fromHistoryCache?: boolean;
  promise: Promise<void> | null;
  wantedRouteCss?: Record<string, boolean>;
}

interface PrefetchTask extends Promise<Response> {
  controller?: AbortController | null;
  prefetchShell?: string | null;
  prefetchUntil?: number;
  touchedAt?: number;
  seq?: number;
  settled?: boolean;
  expiryTimer?: ReturnType<typeof setTimeout>;
  claimed?: boolean;
  discarded?: boolean;
  response?: Response;
  html?: string;
  htmlPromise?: Promise<string>;
}

interface HistorySnapshot {
  html: string;
  ts: number;
  touchedAt: number;
  seq: number;
}

interface HeadGroups {
  g: Record<string, Element[]>;
  order: string[];
}

type CancellableStream = {
  cancel?: () => Promise<unknown> | unknown;
};

type MinimalElement = Element & {
  closest?: (selector: string) => Element | null;
};

export default function bootNavigate(cfg: ClientRuntimeConfig): void {
  const SEL = cfg.sel;
  const VT = cfg.vt;
  const DEBUG = cfg.debug;
  const NAV_ROOT = cfg.navRoot;
  const HARD_PARAMS = cfg.hardParams;
  const PREFETCH = cfg.prefetch;
  const SOFT_ERRORS = cfg.softErrors;
  const NAV_CONTEXT = cfg.navContext;
  const win = window as unknown as BextRuntimeWindow;
  const docGlobal = document as unknown as ViewTransitionDocument;

  function dlog(...args: unknown[]): void {
    if (DEBUG) console.debug.apply(console, (["[bext]"] as unknown[]).concat(args));
  }

  const PREFETCH_LIMIT = 4;
  const PREFETCH_TTL = 15000;
  const MAX_INFLIGHT_PREFETCHES = 2;
  const PRELOAD_STYLE_LIMIT = 24;
  const HISTORY_LIMIT = 4;
  const HISTORY_TTL = 30000;
  const HISTORY_REVALIDATE_MS = 2000;

  let cache: Record<string, PrefetchTask> = {};
  let prefetchSeq = 0;
  let historyCache: Record<string, HistorySnapshot> = {};
  let historySeq = 0;
  let historyGen = 0;
  let currentRenderedPath = location.pathname + location.search;
  let activeNavigation: NavigationState | null = null;
  let prefetchTimer: ReturnType<typeof setTimeout> | undefined;
  const prefetched: Record<string, HTMLLinkElement> = {};
  const preloadedStyles: Record<string, boolean> = {};
  let preloadedStyleCount = 0;
  const stylePromises: Record<string, Promise<void>> = {};

  function navEvent(name: string, nav: NavigationState | null): void {
    try {
      const detail =
        name === "start"
          ? {
              path: nav && nav.path,
              requestPath: nav && nav.requestPath,
              trigger: nav && nav.trigger,
            }
          : { path: nav && nav.path };
      document.dispatchEvent(new CustomEvent("bext:navigation-" + name, { detail }));
    } catch {
      // Ignore environments without CustomEvent/dispatchEvent mocks
    }
  }

  function isCurrentNavigation(nav: NavigationState | null | undefined): boolean {
    return !nav || (activeNavigation === nav && !nav.cancelled);
  }

  function navigationPending(): boolean {
    return !!(activeNavigation && !activeNavigation.cancelled && !activeNavigation.settled);
  }

  // The browser owns the initial HTML stream. Fetch/AbortController cannot
  // cancel it, and its late reveal scripts still target this document's IDs.
  function initialStreamPending(): boolean {
    return document.readyState === "loading" && !!win.__bextSuspense;
  }

  function cancelReader(reader: CancellableStream | null | undefined): void {
    if (!reader || !reader.cancel) return;
    try {
      const done = reader.cancel() as Promise<unknown> | undefined;
      if (done && typeof done.catch === "function") done.catch(() => {});
    } catch {
      // Best-effort cancellation
    }
  }

  function cancelNavigation(nav: NavigationState | null): void {
    if (!nav || nav.cancelled || nav.settled) return;
    nav.cancelled = true;
    if (nav.controller) nav.controller.abort();
    cancelReader(nav.reader);
    navEvent("cancel", nav);
  }

  function discardPrefetch(entry: PrefetchTask | undefined): void {
    if (!entry || entry.claimed) return;
    entry.discarded = true;
    entry.settled = true;
    if (entry.expiryTimer) clearTimeout(entry.expiryTimer);
    if (entry.controller) entry.controller.abort();
    if (entry.response && !entry.response.bodyUsed) cancelReader(entry.response.body);
  }

  function clearPrefetchCache(): void {
    clearTimeout(prefetchTimer);
    Object.keys(cache).forEach((path) => {
      discardPrefetch(cache[path]);
    });
    cache = {};
  }

  function clearHistoryCache(): void {
    historyCache = {};
    historyGen++;
  }

  function invalidateCaches(): void {
    clearPrefetchCache();
    clearHistoryCache();
  }

  function historyKey(shell: string, requestPath: string): string {
    return shell + "\0" + requestPath;
  }

  function getHistorySnapshot(shell: string | null, requestPath: string, touch = true): HistorySnapshot | null {
    if (!shell) return null;
    const key = historyKey(shell, requestPath);
    const entry = historyCache[key];
    if (!entry) return null;
    if (Date.now() - entry.ts >= HISTORY_TTL) {
      delete historyCache[key];
      return null;
    }
    if (touch) {
      entry.touchedAt = Date.now();
      entry.seq = ++historySeq;
    }
    return entry;
  }

  function setHistorySnapshot(shell: string | null, requestPath: string, html: string): void {
    if (!shell || !html || /<bext-suspense\b/i.test(html)) return;
    const now = Date.now();
    const keys = Object.keys(historyCache);
    for (let i = 0; i < keys.length; i++) {
      if (now - historyCache[keys[i]].ts >= HISTORY_TTL) delete historyCache[keys[i]];
    }
    const key = historyKey(shell, requestPath);
    if (!historyCache[key]) {
      while (Object.keys(historyCache).length >= HISTORY_LIMIT) {
        let oldestKey: string | null = null;
        let oldest: HistorySnapshot | null = null;
        const curKeys = Object.keys(historyCache);
        for (let i = 0; i < curKeys.length; i++) {
          const k = curKeys[i];
          const item = historyCache[k];
          if (
            !oldest ||
            item.touchedAt < oldest.touchedAt ||
            (item.touchedAt === oldest.touchedAt && item.seq < oldest.seq)
          ) {
            oldestKey = k;
            oldest = item;
          }
        }
        if (!oldestKey) break;
        delete historyCache[oldestKey];
      }
    }
    historyCache[key] = { html, ts: now, touchedAt: now, seq: ++historySeq };
  }

  function escapeHtmlAttr(v: string): string {
    return v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  function escapeHtmlText(v: string): string {
    return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function snapshotCurrentDocument(shell: string, oldContent: Element): string {
    const headParts: string[] = [];
    if (document.title) {
      headParts.push("<title>" + escapeHtmlText(document.title) + "</title>");
    }
    const head = document.head;
    if (head) {
      const cssNodes = head.querySelectorAll(
        'link[rel="stylesheet"][data-bext-css],style[data-bext-css],link[rel="stylesheet"][data-mng-static-style]',
      );
      for (let i = 0; i < cssNodes.length; i++) {
        headParts.push(cssNodes[i].outerHTML);
      }
      const metaGroups = headGroups(head);
      for (let i = 0; i < metaGroups.order.length; i++) {
        const nodes = metaGroups.g[metaGroups.order[i]];
        for (let j = 0; j < nodes.length; j++) headParts.push(nodes[j].outerHTML);
      }
    }
    return (
      '<html data-bext-shell="' +
      escapeHtmlAttr(shell) +
      '"><head>' +
      headParts.join("") +
      "</head><body>" +
      oldContent.outerHTML +
      "</body></html>"
    );
  }

  function hasFocusedEditable(container: Element | null): boolean {
    if (!container) return false;
    const active = document.activeElement;
    if (!active || !container.contains(active)) return false;
    const tag = active.tagName ? active.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    if ((active as HTMLElement).isContentEditable) return true;
    if (active.hasAttribute && active.hasAttribute("contenteditable")) {
      const ce = active.getAttribute("contenteditable");
      if (ce === "" || ce === "true" || ce === "plaintext-only") return true;
    }
    return false;
  }

  function warmPrefetchedStyles(html: string): void {
    const head = document.head;
    if (!head || preloadedStyleCount >= PRELOAD_STYLE_LIMIT) return;
    const matches = html.match(/<link\b[^>]*>/gi);
    if (!matches) return;
    const liveHrefs: Record<string, boolean> = {};
    const existing = head.querySelectorAll('link[rel="stylesheet"],link[rel="preload"]');
    for (let i = 0; i < existing.length; i++) {
      const h = existing[i].getAttribute("href");
      if (h) liveHrefs[h] = true;
    }
    for (let i = 0; i < matches.length; i++) {
      if (preloadedStyleCount >= PRELOAD_STYLE_LIMIT) break;
      const tag = matches[i];
      if (!/\sdata-(?:bext-css|mng-static-style)(?=[\s=/>])/i.test(tag)) continue;
      if (!/\brel\s*=\s*(?:"[^"]*\bstylesheet\b[^"]*"|'[^']*\bstylesheet\b[^']*'|stylesheet\b)/i.test(tag)) continue;
      const hm = tag.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
      const rawHref = hm ? hm[1] || hm[2] || hm[3] || "" : "";
      const href = rawHref.replace(/&amp;/g, "&");
      if (!isLocalHref(href) || preloadedStyles[href] || liveHrefs[href]) continue;
      const l = document.createElement("link");
      l.setAttribute("rel", "preload");
      l.setAttribute("as", "style");
      l.setAttribute("href", href);
      head.appendChild(l);
      preloadedStyles[href] = true;
      liveHrefs[href] = true;
      preloadedStyleCount++;
    }
  }

  function shellOf(doc: Document): string | null {
    const meta = doc.querySelector?.('meta[name="bext-shell"]') as HTMLMetaElement | null | undefined;
    return (doc.documentElement && doc.documentElement.getAttribute("data-bext-shell")) || meta?.content || null;
  }

  function currentShell(): string | null {
    return shellOf(document);
  }

  function eligible(url: URL): boolean {
    if (url.origin !== location.origin) return false;
    if (NAV_ROOT && url.pathname !== NAV_ROOT && url.pathname.indexOf(NAV_ROOT + "/") !== 0) return false;
    for (let i = 0; i < HARD_PARAMS.length; i++) {
      const key = HARD_PARAMS[i];
      const values = url.searchParams.getAll(key);
      if (
        values.length &&
        (!Object.prototype.hasOwnProperty.call(NAV_CONTEXT, key) ||
          values.some((value) => value !== NAV_CONTEXT[key]))
      ) {
        return false;
      }
    }
    return true;
  }

  function isNavigationPath(path: string): boolean {
    return (
      path === location.pathname + location.search ||
      !!(activeNavigation && !activeNavigation.cancelled && activeNavigation.requestPath === path)
    );
  }

  function navigationHeaders(): Record<string, string> {
    const headers: Record<string, string> = { "X-Bext-Nav": "1" };
    const shell = currentShell();
    if (shell) headers["X-Bext-Shell"] = shell;
    return headers;
  }

  function cachedPage(path: string, touch = false): PrefetchTask | null | undefined {
    const entry = cache[path];
    if (entry && entry.prefetchUntil && (entry.prefetchUntil <= Date.now() || entry.prefetchShell !== currentShell())) {
      discardPrefetch(entry);
      delete cache[path];
      return null;
    }
    if (entry && touch) {
      entry.touchedAt = Date.now();
      entry.seq = ++prefetchSeq;
    }
    return entry;
  }

  function navigate(
    url: string,
    push: boolean | "replace",
    force?: boolean | number,
    trigger: NavigationTrigger = "programmatic",
  ): Promise<void> {
    const u = new URL(url, location.href);
    const requestPath = u.pathname + u.search;
    const fullPath = requestPath + u.hash;
    // Same-path guard skips a redundant click to the page you're already on. It must NOT
    // apply to popstate: the browser updates location.* to the popped URL BEFORE firing
    // popstate, so fullPath always equals the (already-changed) current location and the
    // guard would skip the swap — leaving the URL changed but the content stale. popstate
    // passes force=1 to re-render.
    if (!force && fullPath === location.pathname + location.search + location.hash) {
      if (navigationPending() && activeNavigation && activeNavigation.path !== fullPath) {
        cancelNavigation(activeNavigation);
        if (win.__bextPage) return navigate(url, push, true, trigger);
      }
      dlog("navigate: same path, skip", { url });
      return Promise.resolve();
    }
    if (!force && activeNavigation && !activeNavigation.cancelled && activeNavigation.path === fullPath) {
      return activeNavigation.promise || Promise.resolve();
    }

    const shell = currentShell();
    const historyEntry = trigger === "popstate" ? getHistorySnapshot(shell, requestPath, true) : null;
    const cached = historyEntry ? null : cachedPage(requestPath, true);
    const hit = !!(historyEntry || cached);
    dlog("navigate: starting", { fullPath, cache_hit: hit, history_hit: !!historyEntry, push, trigger });

    cancelNavigation(activeNavigation);
    const nav: NavigationState = {
      path: fullPath,
      requestPath,
      trigger,
      controller: (cached && cached.controller) || (typeof AbortController !== "undefined" ? new AbortController() : null),
      reader: null,
      cancelled: false,
      fromHistoryCache: !!historyEntry,
      promise: null,
    };
    activeNavigation = nav;
    if (win.__bextPage) win.__bextPage.cancelReads();
    navEvent("start", nav);
    if (cached) {
      cached.claimed = true;
      if (cached.expiryTimer) clearTimeout(cached.expiryTimer);
      delete cache[requestPath];
    }
    clearPrefetchCache();
    let work: Promise<void>;
    if (historyEntry) {
      work = Promise.resolve().then(() => {
        if (!isCurrentNavigation(nav)) return;
        return swap(historyEntry.html, fullPath, push, 1, nav);
      });
      if (shell && Date.now() - historyEntry.ts > HISTORY_REVALIDATE_MS) {
        const gen = historyGen;
        const expectedShell = shell;
        const bgFetch = fetch(requestPath, {
          headers: navigationHeaders(),
          cache: "no-store",
        });
        Promise.all([work, bgFetch])
          .then(([, r]) => {
            if (historyGen !== gen || currentShell() !== expectedShell) {
              if (r) cancelReader(r.body);
              return;
            }
            if (!r || !r.ok || r.redirected) {
              if (r) cancelReader(r.body);
              return;
            }
            return r.text().then((freshHtml) => {
              if (historyGen !== gen || currentShell() !== expectedShell) return;
              const freshDoc = new DOMParser().parseFromString(freshHtml, "text/html");
              if (shellOf(freshDoc) !== expectedShell || freshDoc.getElementById("__BEXT_DATA__")) return;
              setHistorySnapshot(expectedShell, requestPath, freshHtml);
              if (
                !isCurrentNavigation(nav) ||
                location.pathname + location.search !== requestPath ||
                document.querySelector('[data-dirty="1"]')
              ) {
                return;
              }
              const liveEl = document.querySelector(SEL);
              if (hasFocusedEditable(liveEl)) return;
              const freshEl = freshDoc.querySelector(SEL);
              if (!liveEl || !freshEl || freshEl.innerHTML === liveEl.innerHTML) return;
              const savedScrollY = window.scrollY;
              const reswap = swap(freshHtml, fullPath, false, 1, nav);
              const restoreScroll = (): void => {
                if (isCurrentNavigation(nav)) window.scrollTo(0, savedScrollY);
              };
              if (reswap) return reswap.then(restoreScroll);
              restoreScroll();
            });
          })
          .catch(() => {});
      }
    } else if (cached) {
      // Consume prefetched responses with the same streaming/auth rules as a live fetch.
      if (cached.html != null) {
        work = Promise.resolve().then(() => {
          if (!isCurrentNavigation(nav)) return;
          return swap(cached.html!, fullPath, push, 1, nav);
        });
      } else if (cached.htmlPromise) {
        work = cached.htmlPromise.then((html) => {
          if (!isCurrentNavigation(nav)) return;
          return swap(html, fullPath, push, 1, nav);
        });
      } else {
        work = cached.then((value) => {
          if (!isCurrentNavigation(nav)) {
            cancelReader(value.body);
            return;
          }
          if (cached.html != null) {
            return swap(cached.html, fullPath, push, 1, nav);
          }
          if (cached.htmlPromise) {
            return cached.htmlPromise.then((html) => {
              if (!isCurrentNavigation(nav)) return;
              return swap(html, fullPath, push, 1, nav);
            });
          }
          return cached.prefetchShell
            ? consumeNavigation(value, u, fullPath, push, requestPath, nav)
            : swap(value as unknown as string, fullPath, push, 0, nav);
        });
      }
    } else {
      // Live nav -> STREAM the response. A streaming page flushes its shell first, so we swap
      // <main> the moment the shell arrives and resolve Suspense reveals as they stream in.
      work = fetch(requestPath, {
        headers: navigationHeaders(),
        cache: shell ? "no-store" : "default",
        signal: nav.controller ? nav.controller.signal : undefined,
      }).then((r) => consumeNavigation(r, u, fullPath, push, requestPath, nav));
    }
    nav.promise = work
      .then(() => {
        nav.settled = true;
        if (isCurrentNavigation(nav)) navEvent("end", nav);
      })
      .catch((err) => {
        if (!isCurrentNavigation(nav)) return;
        dlog("navigate: error, falling back to location.href", { url, err: String(err) });
        cancelNavigation(nav);
        if (SOFT_ERRORS) {
          navEvent("error", nav);
          return;
        }
        location.href = url;
      });
    return nav.promise;
  }

  function consumeNavigation(
    r: Response,
    u: URL,
    fullPath: string,
    push: boolean | "replace",
    _requestPath: string,
    nav: NavigationState,
  ): Promise<void> | void {
    if (!isCurrentNavigation(nav)) {
      cancelReader(r.body);
      return;
    }
    // fetch follows HTTP redirects. A protected-page 302 therefore arrives here as the
    // login page with status 200; cross that document/auth boundary with a hard navigation.
    if (r.redirected) {
      const target = new URL(r.url, location.origin);
      // Fragments can contain sensitive UI state. Only carry one to a redirect that
      // remains on this origin, and never replace a fragment chosen by the target.
      if (target.origin === location.origin && !target.hash && u.hash) target.hash = u.hash;
      dlog("navigate: response redirected, hard navigation", { from: fullPath, to: target.href });
      cancelReader(r.body);
      clearPrefetchCache();
      cancelNavigation(nav);
      location.href = target.href;
      return;
    }
    if (!r.ok) throw r;
    if (!r.body || !r.body.getReader || typeof TextDecoder === "undefined") {
      return r.text().then((html) => {
        if (!isCurrentNavigation(nav)) return;
        return swap(html, fullPath, push, 0, nav);
      });
    }
    return streamNav(r, fullPath, push, nav);
  }

  // Stream a navigation response. A streaming page emits a shell-end sentinel comment right
  // after its shell content (before the deferred closing tags and the Suspense reveals).
  function streamNav(r: Response, path: string, push: boolean | "replace", nav: NavigationState): Promise<void> {
    const reader = r.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let shellDone = false;
    let applied = false;
    let shellScan = 0;
    let closeScan = 0;
    let loaderBuf = "";
    nav.reader = reader;
    // Markers built from char codes so THIS script (itself part of the served shell) doesn't
    // contain the literals — else indexOf would match our own source.
    const SENT = String.fromCharCode(60, 33, 45, 45) + "bext-shell-end" + String.fromCharCode(45, 45, 62);
    const TOPEN = String.fromCharCode(60) + 'template data-suspense-real="';
    const TCLOSE = String.fromCharCode(60, 47) + "template>";
    const LOPEN = String.fromCharCode(60) + "script data-bext-island-loader";
    const LCLOSE = String.fromCharCode(60, 47) + "script>";

    function applyLoaders(): void {
      let start: number;
      while ((start = loaderBuf.indexOf(LOPEN)) >= 0) {
        const end = loaderBuf.indexOf(LCLOSE, start);
        if (end < 0) {
          loaderBuf = loaderBuf.slice(start);
          if (loaderBuf.length > 1048576) throw new Error("Navigation bootstrap exceeds size limit");
          return;
        }
        const parsed = new DOMParser().parseFromString(loaderBuf.slice(start, end + LCLOSE.length), "text/html");
        const script = parsed.querySelector("script[data-bext-island-loader]");
        if (script && isCurrentNavigation(nav)) appendIslandBootstrap(script as HTMLScriptElement);
        loaderBuf = loaderBuf.slice(end + LCLOSE.length);
      }
      loaderBuf = loaderBuf.slice(-(LOPEN.length - 1));
    }

    function applyReveals(): void {
      let start: number;
      while ((start = buf.indexOf(TOPEN)) >= 0) {
        if (start) {
          buf = buf.slice(start);
          closeScan = 0;
        }
        const idEnd = buf.indexOf('"', TOPEN.length);
        const gt = idEnd >= 0 ? buf.indexOf(">", idEnd) : -1;
        const close = gt >= 0 ? buf.indexOf(TCLOSE, Math.max(gt, closeScan)) : -1;
        if (gt >= 0 && close < 0) closeScan = Math.max(gt, buf.length - TCLOSE.length + 1);
        if (idEnd < 0 || gt < 0 || close < 0) break;
        const id = buf.slice(TOPEN.length, idEnd);
        const ph = document.querySelector('bext-suspense[data-id="' + id + '"]');
        if (ph) {
          const tp = document.createElement("template");
          tp.innerHTML = buf.slice(gt + 1, close);
          ph.replaceWith(tp.content.cloneNode(true));
          applied = true;
        }
        buf = buf.slice(close + TCLOSE.length);
        closeScan = 0;
      }
      if (start < 0) {
        buf = buf.slice(-(TOPEN.length - 1));
        closeScan = 0;
      }
    }

    function pump(): Promise<void> {
      return reader.read().then((res) => {
        if (!isCurrentNavigation(nav)) return;
        let chunk = res.value ? dec.decode(res.value, { stream: true }) : "";
        if (res.done) chunk += dec.decode();
        buf += chunk;
        if (shellDone) loaderBuf += chunk;
        let swapWait: Promise<void> | void;
        if (!shellDone) {
          const si = buf.indexOf(SENT, shellScan);
          if (si >= 0) {
            shellDone = true;
            nav.streaming = true;
            swapWait = swap(buf.slice(0, si), path, push, 1, nav);
            buf = buf.slice(si + SENT.length);
            loaderBuf = buf;
          } else {
            shellScan = Math.max(0, buf.length - SENT.length + 1);
          }
        }
        const afterShell = (): Promise<void> | void => {
          if (!isCurrentNavigation(nav)) return;
          if (shellDone) {
            applyReveals();
            applyLoaders();
          }
          if (res.done) {
            const doneWait = !shellDone ? swap(buf, path, push, 1, nav) : undefined;
            const finish = (): void => {
              buf = "";
              nav.reader = null;
              if (reader.releaseLock) reader.releaseLock();
              if (applied && isCurrentNavigation(nav)) {
                try {
                  document.dispatchEvent(new CustomEvent("bext:navigated", { detail: { path: location.pathname } }));
                } catch {
                  // Ignore environments without CustomEvent
                }
              }
            };
            return doneWait ? doneWait.then(finish) : finish();
          }
          return pump();
        };
        return swapWait ? swapWait.then(afterShell) : afterShell();
      });
    }
    return pump();
  }

  // Metadata-managed <head> tags (what prism-runtime's renderMetadataHtml emits), grouped by key.
  const HEAD_META = [
    "description", "keywords", "robots", "googlebot", "referrer",
    "og:title", "og:description", "og:url", "og:type", "og:site_name", "og:locale",
    "twitter:card", "twitter:title", "twitter:description", "twitter:site", "twitter:creator",
  ];

  function headKey(el: Element): string | null {
    const tag = el.tagName.toLowerCase();
    if (tag === "meta") {
      const n = (el.getAttribute("property") || el.getAttribute("name") || "").trim().toLowerCase();
      if (!n) return null;
      if (n === "og:image" || n.indexOf("og:image:") === 0) return "og:image";
      if (n === "twitter:image" || n.indexOf("twitter:image:") === 0) return "twitter:image";
      return HEAD_META.indexOf(n) >= 0 ? "meta:" + n : null;
    }
    if (tag === "link") {
      const rel = " " + (el.getAttribute("rel") || "").toLowerCase().replace(/\s+/g, " ") + " ";
      if (rel.indexOf(" canonical ") >= 0) return "canonical";
      if (rel.indexOf(" alternate ") >= 0 && el.hasAttribute("hreflang")) return "hreflang";
    }
    return null;
  }

  function headGroups(head: HTMLHeadElement | null): HeadGroups {
    const g: Record<string, Element[]> = {};
    const order: string[] = [];
    const kids = head ? head.children : [];
    for (let i = 0; i < kids.length; i++) {
      const k = headKey(kids[i]);
      if (!k) continue;
      if (!g[k]) {
        g[k] = [];
        order.push(k);
      }
      g[k].push(kids[i]);
    }
    return { g, order };
  }

  function sameAttrs(a: Element, b: Element): boolean {
    if (a.tagName !== b.tagName || a.attributes.length !== b.attributes.length) return false;
    for (let i = 0; i < a.attributes.length; i++) {
      if (b.getAttribute(a.attributes[i].name) !== a.attributes[i].value) return false;
    }
    return true;
  }

  function syncHeadMeta(doc: Document): void {
    const head = document.head;
    if (!head) return;
    const nw = headGroups(doc.head);
    const old = headGroups(head);
    for (let i = 0; i < old.order.length; i++) {
      const k = old.order[i];
      if (nw.g[k]) continue;
      for (let j = 0; j < old.g[k].length; j++) old.g[k][j].remove();
    }
    for (let a = 0; a < nw.order.length; a++) {
      const key = nw.order[a];
      const nt = nw.g[key];
      const ot = old.g[key] || [];
      let same = nt.length === ot.length;
      for (let b = 0; same && b < nt.length; b++) same = sameAttrs(nt[b], ot[b]);
      if (same) continue;
      const ref = ot.length ? ot[0] : null;
      for (let c = 0; c < nt.length; c++) {
        const clone = document.importNode(nt[c], true);
        if (ref) head.insertBefore(clone, ref);
        else head.appendChild(clone);
      }
      for (let d = 0; d < ot.length; d++) ot[d].remove();
    }
  }

  const ROUTE_CSS_ANCHOR_SEL =
    'style:not([data-bext-css]):not([data-bext-shell-css]),link[rel="stylesheet"]:not([data-bext-css]):not([data-bext-shell-css]):not([data-bext-css-pending])';

  function isLocalHref(href: string | null): href is string {
    return !!href && href.charAt(0) === "/" && href.charAt(1) !== "/";
  }

  function ensureStaticStyles(newContent: Element, doc: Document): Promise<void> | null {
    const head = document.head;
    if (!head) return null;
    const sel = 'link[rel="stylesheet"][data-mng-static-style]';
    const contentLinks = Array.from(newContent.querySelectorAll(sel));
    const headLinks = doc.head ? Array.from(doc.head.querySelectorAll(sel)) : [];
    if (!contentLinks.length && !headLinks.length) return null;

    const existing: Record<string, boolean> = {};
    const liveLinks = head.querySelectorAll('link[rel="stylesheet"]');
    for (let i = 0; i < liveLinks.length; i++) {
      const h = liveLinks[i].getAttribute("href");
      if (h) existing[h] = true;
    }

    const pending: Promise<void>[] = [];
    const queued: Record<string, boolean> = {};
    const processLink = (link: Element, removeFromContent: boolean): void => {
      const href = link.getAttribute("href");
      if (!isLocalHref(href)) return;
      if (removeFromContent && link.parentNode) link.parentNode.removeChild(link);
      if (existing[href]) {
        if (stylePromises[href] && !queued[href]) {
          queued[href] = true;
          pending.push(stylePromises[href]);
        }
        return;
      }
      existing[href] = true;
      queued[href] = true;
      const el = document.createElement("link");
      el.setAttribute("rel", "stylesheet");
      el.setAttribute("href", href);
      el.setAttribute("data-mng-static-style", link.getAttribute("data-mng-static-style") || "");
      let done = false;
      let p: Promise<void> | undefined;
      p = new Promise<void>((resolve) => {
        const finish = (): void => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          el.removeEventListener("load", finish);
          el.removeEventListener("error", finish);
          if (p && stylePromises[href] === p) delete stylePromises[href];
          resolve();
        };
        const timer = setTimeout(finish, 2000);
        el.addEventListener("load", finish);
        el.addEventListener("error", finish);
        head.appendChild(el);
      });
      if (!done) {
        stylePromises[href] = p;
        pending.push(p);
      }
    };

    for (let i = 0; i < headLinks.length; i++) processLink(headLinks[i], false);
    for (let i = 0; i < contentLinks.length; i++) processLink(contentLinks[i], true);

    if (!pending.length) return null;
    return Promise.all(pending).then(() => {});
  }

  function ensureRouteCssLinks(
    doc: Document,
    nav: NavigationState,
  ): { wait: Promise<void> | null; cleanup: () => void } {
    const noop = { wait: null, cleanup: () => {} };
    const head = document.head;
    if (!head || !doc.head) return noop;
    const links = Array.from(doc.head.querySelectorAll('link[rel="stylesheet"][data-bext-css]'));
    if (!links.length) return noop;

    const existing: Record<string, boolean> = {};
    const liveLinks = head.querySelectorAll('link[rel="stylesheet"]');
    for (let i = 0; i < liveLinks.length; i++) {
      const h = liveLinks[i].getAttribute("href");
      if (h) existing[h] = true;
    }

    const wanted: Record<string, boolean> = {};
    const created: { el: HTMLLinkElement; href: string; promise: Promise<void> }[] = [];
    const pending: Promise<void>[] = [];
    const queued: Record<string, boolean> = {};
    const cref = head.querySelector(ROUTE_CSS_ANCHOR_SEL);

    for (let i = 0; i < links.length; i++) {
      const href = links[i].getAttribute("href");
      if (!isLocalHref(href)) continue;
      wanted[href] = true;
      if (existing[href]) {
        if (stylePromises[href] && !queued[href]) {
          queued[href] = true;
          pending.push(stylePromises[href]);
        }
        continue;
      }
      existing[href] = true;
      queued[href] = true;
      const el = document.createElement("link");
      el.setAttribute("rel", "stylesheet");
      el.setAttribute("href", href);
      el.setAttribute("data-bext-css-pending", "1");
      let done = false;
      let p: Promise<void> | undefined;
      p = new Promise<void>((resolve) => {
        const finish = (): void => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          el.removeEventListener("load", finish);
          el.removeEventListener("error", finish);
          if (p && stylePromises[href] === p) delete stylePromises[href];
          resolve();
        };
        const timer = setTimeout(finish, 2000);
        el.addEventListener("load", finish);
        el.addEventListener("error", finish);
        if (cref && cref.parentNode === head) head.insertBefore(el, cref);
        else head.appendChild(el);
      });
      created.push({ el, href, promise: p });
      if (!done) {
        stylePromises[href] = p;
        pending.push(p);
      }
    }

    nav.wantedRouteCss = wanted;

    const cleanup = (): void => {
      const activeWanted =
        activeNavigation && !activeNavigation.cancelled ? activeNavigation.wantedRouteCss : undefined;
      for (let i = 0; i < created.length; i++) {
        const item = created[i];
        if (activeWanted && activeWanted[item.href]) continue;
        if (item.el.hasAttribute("data-bext-css-pending") && item.el.parentNode) {
          item.el.parentNode.removeChild(item.el);
          if (stylePromises[item.href] === item.promise) delete stylePromises[item.href];
        }
      }
    };

    if (!pending.length) return { wait: null, cleanup };
    return {
      wait: Promise.all(pending).then(() => {
        if (!isCurrentNavigation(nav)) cleanup();
      }),
      cleanup,
    };
  }

  function swap(html: string, path: string, push: boolean | "replace", sync: number | boolean, nav: NavigationState): Promise<void> | void {
    if (!isCurrentNavigation(nav)) return;
    const doc = new DOMParser().parseFromString(html, "text/html");
    // Opt-in shells can omit persistent chrome from navigation responses. If the
    // scope/menu/identity changed, replace the document so old chrome cannot linger.
    const oldShell = currentShell();
    const newShell = shellOf(doc);
    if ((oldShell || newShell) && oldShell !== newShell) {
      invalidateCaches();
      cancelNavigation(nav);
      location.href = path;
      return;
    }

    // Full-page hydration pages need a hard navigation — SPA swap can't
    // set up hydrateRoot(document). Detect by __BEXT_DATA__ script tag.
    if (doc.getElementById("__BEXT_DATA__")) {
      dlog("swap: bail to location.href (target has __BEXT_DATA__)", { path });
      clearPrefetchCache();
      cancelNavigation(nav);
      location.href = path;
      return;
    }

    const newContent = doc.querySelector(SEL);
    const oldContent = document.querySelector(SEL);
    if (!newContent || !oldContent) {
      dlog("swap: bail to location.href (no content selector match)", {
        path,
        sel: SEL,
        has_new: !!newContent,
        has_old: !!oldContent,
      });
      clearPrefetchCache();
      cancelNavigation(nav);
      location.href = path;
      return;
    }
    dlog("swap: morphing " + SEL, { path });

    // Route-CSS: swap live <link rel="stylesheet" data-bext-css> or <style data-bext-css> atomically with content swap.
    function applyHeadCss(): void {
      const head = document.head;
      if (!head) return;
      const rawLinks = doc.head ? Array.from(doc.head.querySelectorAll('link[rel="stylesheet"][data-bext-css]')) : [];
      const desiredLinks: Record<string, boolean> = {};
      let hasExternalRouteCss = false;
      for (let i = 0; i < rawLinks.length; i++) {
        const href = rawLinks[i].getAttribute("href");
        if (isLocalHref(href)) {
          desiredLinks[href] = true;
          hasExternalRouteCss = true;
        }
      }

      if (hasExternalRouteCss) {
        if (oldShell && newShell === oldShell && !head.querySelector("[data-bext-shell-css]")) {
          const live = head.querySelectorAll('style[data-bext-css],link[rel="stylesheet"][data-bext-css]');
          for (let si = 0; si < live.length; si++) {
            live[si].removeAttribute("data-bext-css");
            live[si].setAttribute("data-bext-shell-css", "");
          }
        }
        const pendingLinks = head.querySelectorAll('link[rel="stylesheet"][data-bext-css-pending]');
        for (let pi = 0; pi < pendingLinks.length; pi++) {
          const pl = pendingLinks[pi];
          const href = pl.getAttribute("href");
          if (href && desiredLinks[href]) {
            pl.removeAttribute("data-bext-css-pending");
            pl.setAttribute("data-bext-css", "");
          } else {
            if (href) delete stylePromises[href];
            if (pl.parentNode) pl.parentNode.removeChild(pl);
          }
        }
        const oldStyles = head.querySelectorAll("style[data-bext-css]");
        for (let oi = 0; oi < oldStyles.length; oi++) {
          if (oldStyles[oi].parentNode) oldStyles[oi].parentNode!.removeChild(oldStyles[oi]);
        }
        const oldLinks = head.querySelectorAll('link[rel="stylesheet"][data-bext-css]');
        for (let li = 0; li < oldLinks.length; li++) {
          const ol = oldLinks[li];
          const href = ol.getAttribute("href");
          if (!href || !desiredLinks[href]) {
            if (ol.parentNode) ol.parentNode.removeChild(ol);
          }
        }
        return;
      }

      // Clean up any orphaned pending external route-CSS links from a cancelled navigation.
      const strayPending = head.querySelectorAll('link[rel="stylesheet"][data-bext-css-pending]');
      for (let pi = 0; pi < strayPending.length; pi++) {
        const pl = strayPending[pi];
        const href = pl.getAttribute("href");
        if (href) delete stylePromises[href];
        if (pl.parentNode) pl.parentNode.removeChild(pl);
      }

      const ncss = doc.querySelectorAll("style[data-bext-css]");
      if (!ncss.length) return;
      const ocss = document.querySelectorAll("style[data-bext-css]");
      const cref = head.querySelector(ROUTE_CSS_ANCHOR_SEL);
      if (oldShell && newShell === oldShell && !head.querySelector("style[data-bext-shell-css]")) {
        let sref: Element | null = ocss[0] || null;
        if (cref && (!sref || (cref.compareDocumentPosition(sref) & 4))) sref = cref;
        if (sref && sref.parentNode) {
          for (let si = 0; si < ocss.length; si++) {
            const shellCss = ocss[si].cloneNode(true) as Element;
            shellCss.removeAttribute("data-bext-css");
            shellCss.setAttribute("data-bext-shell-css", "");
            sref.parentNode.insertBefore(shellCss, sref);
          }
        }
      }
      if (ncss.length === 1 && ocss.length === 1) {
        if (ocss[0].textContent !== ncss[0].textContent) ocss[0].textContent = ncss[0].textContent;
      } else {
        for (let ci = 0; ci < ocss.length; ci++) {
          if (ocss[ci].parentNode) ocss[ci].parentNode!.removeChild(ocss[ci]);
        }
        const shells = document.querySelectorAll("style[data-bext-shell-css]");
        const last = shells.length ? shells[shells.length - 1] : null;
        const at = last ? last.nextSibling : cref;
        const host = (last ? last.parentNode : head) || head;
        for (let cj = 0; cj < ncss.length; cj++) {
          const cn = ncss[cj].cloneNode(true);
          if (at) host.insertBefore(cn, at);
          else host.appendChild(cn);
        }
      }
    }

    const commitSwap = (): void => {
      if (oldShell && oldShell === newShell) {
        const departingPath = push === false ? currentRenderedPath : location.pathname + location.search;
        if (
          departingPath &&
          departingPath !== nav.requestPath &&
          !getHistorySnapshot(oldShell, departingPath, false)
        ) {
          setHistorySnapshot(oldShell, departingPath, snapshotCurrentDocument(oldShell, oldContent));
        }
        if (!nav.fromHistoryCache && !nav.streaming) {
          setHistorySnapshot(newShell, nav.requestPath, html);
        }
      }
      applyHeadCss();
      if (win.__bextPage) win.__bextPage.dispose();
      oldContent.replaceWith(newContent);
      currentRenderedPath = nav.requestPath;
      if (push !== false) history[push === "replace" ? "replaceState" : "pushState"](null, "", path);
      afterSwap(doc, push);
    };

    const staticWait = ensureStaticStyles(newContent, doc);
    const routeCss = ensureRouteCssLinks(doc, nav);

    const runSwap = (): void => {
      if (!isCurrentNavigation(nav)) {
        routeCss.cleanup();
        return;
      }
      // Update <head>: title + every metadata-managed tag the PRISM runtime emits.
      const t = doc.querySelector("title");
      if (t) document.title = t.textContent || "";
      syncHeadMeta(doc);

      if (VT && docGlobal.startViewTransition && !sync) {
        docGlobal.startViewTransition(() => {
          if (!isCurrentNavigation(nav)) {
            routeCss.cleanup();
            return;
          }
          commitSwap();
        });
      } else {
        commitSwap();
      }
    };

    const styleWait =
      staticWait && routeCss.wait
        ? Promise.all([staticWait, routeCss.wait]).then(() => {})
        : staticWait || routeCss.wait;
    if (styleWait) return styleWait.then(runSwap);
    runSwap();
  }

  function appendIslandBootstrap(s: HTMLScriptElement): void {
    const n = document.createElement("script");
    Array.from(s.attributes).forEach((a) => {
      n.setAttribute(a.name, a.value);
    });
    n.textContent = s.textContent;
    n.setAttribute("data-prism-nav", "1");
    document.body.appendChild(n);
  }

  function afterSwap(doc: Document | null, push: boolean | "replace"): void {
    if (win.__bextDisposeIslandLoader) win.__bextDisposeIslandLoader();
    if (doc) {
      doc.querySelectorAll("template[data-suspense-real]").forEach((tpl) => {
        const sid = tpl.getAttribute("data-suspense-real");
        const ph = document.querySelector('bext-suspense[data-id="' + sid + '"]');
        if (ph) ph.replaceWith((tpl as HTMLTemplateElement).content.cloneNode(true));
      });
    }

    // Re-run inline scripts in new content
    document.querySelector(SEL)?.querySelectorAll("script").forEach((s) => {
      const n = document.createElement("script");
      Array.from(s.attributes).forEach((a) => {
        n.setAttribute(a.name, a.value);
      });
      if (s.src && !s.type) n.async = false;
      if (s.src) n.src = s.src;
      else n.textContent = s.textContent;
      if (s.type) n.type = s.type;
      s.replaceWith(n);
    });

    // Clean up old island/hydration scripts from previous navigation
    document.querySelectorAll("script[data-prism-nav]").forEach((s) => {
      s.remove();
    });

    // Re-run island + hydration scripts from the full response body
    if (doc) {
      doc.querySelectorAll('script[type="module"],script[data-bext-island-loader]').forEach((node) => {
        const s = node as HTMLScriptElement;
        if (s.closest(SEL)) return;
        if (s.hasAttribute("data-bext-island-loader")) {
          appendIslandBootstrap(s);
        } else if (s.src && s.src.includes("/_bext/")) {
          const n = document.createElement("script");
          n.type = "module";
          n.src = s.src;
          n.setAttribute("data-prism-nav", "1");
          document.body.appendChild(n);
        } else if (s.textContent && s.textContent.indexOf("bext-island") > -1) {
          const n = document.createElement("script");
          n.type = "module";
          n.textContent = s.textContent;
          n.setAttribute("data-prism-nav", "1");
          document.body.appendChild(n);
        }
      });
      // Update __BEXT_DATA__ if present in new page
      const newData = doc.getElementById("__BEXT_DATA__");
      const oldData = document.getElementById("__BEXT_DATA__");
      if (newData) {
        if (oldData) oldData.textContent = newData.textContent;
        else {
          const d = document.createElement("script");
          d.id = "__BEXT_DATA__";
          d.type = "application/json";
          d.textContent = newData.textContent;
          document.body.appendChild(d);
        }
      } else if (oldData) {
        oldData.remove();
      }
    }

    if (push !== false) window.scrollTo(0, 0);
    clearPrefetchCache();
    try {
      document.dispatchEvent(
        new CustomEvent("bext:navigated", { detail: { path: location.pathname + location.search } }),
      );
    } catch {
      // Ignore environments without CustomEvent
    }
  }

  function isFullHydration(): boolean {
    if (document.getElementById("__BEXT_DATA__")) return true;
    const entries = document.querySelectorAll('script[type="module"][src]');
    for (let i = 0; i < entries.length; i++) {
      const src = entries[i].getAttribute("src") || "";
      if (src.indexOf("/_bext/") !== -1) return true;
    }
    return false;
  }

  dlog("init", {
    selector: SEL,
    view_transitions: VT,
    location: location.pathname,
    bext_data_at_init: !!document.getElementById("__BEXT_DATA__"),
  });

  // Intercept link clicks (skip for full-page-hydrated docs)
  document.addEventListener("click", (e: MouseEvent) => {
    if (e.defaultPrevented || (e.button != null && e.button !== 0)) return;
    const target = e.target as MinimalElement | null;
    const a = target && target.closest ? (target.closest("a[href]") as HTMLAnchorElement | null) : null;
    if (!a) return;
    if (isFullHydration()) {
      dlog("click: skip intercept (full hydration page)", { href: a.getAttribute("href") });
      return;
    }
    if (a.hasAttribute("data-no-spa")) {
      dlog("click: skip intercept (data-no-spa)", { href: a.getAttribute("href") });
      return;
    }
    const href = a.getAttribute("href");
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
    if (a.target === "_blank" || a.hasAttribute("download")) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

    try {
      const url = new URL(href, location.href);
      if (!eligible(url)) return;
      if (url.pathname.match(/\.(pdf|zip|gz|tar|png|jpg|jpeg|gif|svg|ico|woff2?)$/i)) return;
    } catch {
      return;
    }

    if (initialStreamPending()) {
      clearPrefetchCache();
      return;
    }
    e.preventDefault();
    dlog("click: SPA intercept", { href });
    clearTimeout(prefetchTimer);
    history.replaceState({ scrollY: window.scrollY }, "", location.href);
    navigate(href, true, false, "click");
  });

  // Programmatic filters/saves use the same cancellation and history rules.
  win.__bextNavigate = (url: string, options?: BextNavigateOptions): Promise<void> => {
    const u = new URL(url, location.href);
    const opts = options || {};
    if (!eligible(u) || initialStreamPending() || isFullHydration()) {
      cancelNavigation(activeNavigation);
      clearPrefetchCache();
      location[opts.replace ? "replace" : "assign"](u.href);
      return Promise.resolve();
    }
    history.replaceState(Object.assign({}, history.state, { scrollY: window.scrollY }), "", location.href);
    return navigate(u.href, opts.replace ? "replace" : true, opts.force, "programmatic");
  };

  // Handle back/forward with scroll restoration
  window.addEventListener("popstate", (e: PopStateEvent) => {
    const pending = navigate(location.href, false, true, "popstate");
    const nav = activeNavigation;
    pending.then(() => {
      if (isCurrentNavigation(nav) && e.state && typeof e.state.scrollY === "number") {
        window.scrollTo(0, e.state.scrollY);
      }
    });
  });

  function findOldestCachePath(filter?: (entry: PrefetchTask) => boolean): string | null {
    let oldestPath: string | null = null;
    let oldestEntry: PrefetchTask | null = null;
    const keys = Object.keys(cache);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const entry = cache[k];
      if (!entry || entry.claimed) continue;
      if (filter && !filter(entry)) continue;
      if (
        !oldestEntry ||
        (entry.touchedAt || 0) < (oldestEntry.touchedAt || 0) ||
        ((entry.touchedAt || 0) === (oldestEntry.touchedAt || 0) && (entry.seq || 0) < (oldestEntry.seq || 0))
      ) {
        oldestPath = k;
        oldestEntry = entry;
      }
    }
    return oldestPath;
  }

  function prefetchShellPage(path: string): void {
    if (navigationPending() || initialStreamPending()) return;
    Object.keys(cache).forEach((k) => {
      cachedPage(k, false);
    });
    if (cachedPage(path, true)) return;

    while (true) {
      let inflightCount = 0;
      const keys = Object.keys(cache);
      for (let i = 0; i < keys.length; i++) {
        const entry = cache[keys[i]];
        if (entry && !entry.claimed && !entry.settled) inflightCount++;
      }
      if (inflightCount < MAX_INFLIGHT_PREFETCHES) break;
      const oldestInflight = findOldestCachePath((e) => !e.settled);
      if (!oldestInflight) break;
      discardPrefetch(cache[oldestInflight]);
      delete cache[oldestInflight];
    }

    while (Object.keys(cache).length >= PREFETCH_LIMIT) {
      const oldest = findOldestCachePath();
      if (!oldest) break;
      discardPrefetch(cache[oldest]);
      delete cache[oldest];
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const task = fetch(path, {
      headers: navigationHeaders(),
      priority: "low",
      cache: "no-store",
      signal: controller ? controller.signal : undefined,
    } as RequestInit).then((r) => {
      task.settled = true;
      if (task.discarded) {
        cancelReader(r.body);
        throw new Error("Discarded prefetch");
      }
      if (!r.ok || r.redirected) {
        cancelReader(r.body);
        throw new Error("Unusable prefetch");
      }
      task.response = r;
      if (
        !task.claimed &&
        r.headers &&
        typeof r.headers.get === "function" &&
        r.headers.get("content-length") != null &&
        !r.headers.get("x-bext-streaming") &&
        typeof r.text === "function"
      ) {
        const htmlPromise = r.text();
        task.htmlPromise = htmlPromise;
        htmlPromise.then(
          (html) => {
            if (task.discarded) return;
            task.html = html;
            warmPrefetchedStyles(html);
          },
          () => {
            if (cache[path] === task) {
              discardPrefetch(task);
              delete cache[path];
            }
          },
        );
      }
      return r;
    }) as PrefetchTask;
    const now = Date.now();
    task.controller = controller;
    task.prefetchShell = currentShell();
    task.prefetchUntil = now + PREFETCH_TTL;
    task.touchedAt = now;
    task.seq = ++prefetchSeq;
    task.settled = false;
    cache[path] = task;
    task.expiryTimer = setTimeout(() => {
      if (cache[path] === task) {
        discardPrefetch(task);
        delete cache[path];
      }
    }, PREFETCH_TTL);
    task.catch(() => {
      task.settled = true;
      discardPrefetch(task);
      if (cache[path] === task) delete cache[path];
    });
  }

  document.addEventListener("submit", invalidateCaches);
  document.addEventListener("bext:cache-invalidate", invalidateCaches);
  window.addEventListener("pagehide", (e: PageTransitionEvent) => {
    clearPrefetchCache();
    if (!e || !e.persisted) clearHistoryCache();
    if (activeNavigation) activeNavigation.interrupted = !activeNavigation.settled;
    cancelNavigation(activeNavigation);
  });
  window.addEventListener("pageshow", (e: PageTransitionEvent) => {
    if (e.persisted && activeNavigation && activeNavigation.interrupted) {
      navigate(location.href, false, 1, "programmatic");
    }
  });

  function findPrefetchAnchor(target: EventTarget | null): HTMLAnchorElement | null {
    const el = target as MinimalElement | null;
    return el && el.closest ? (el.closest("a[href]") as HTMLAnchorElement | null) : null;
  }

  function executePrefetch(fp: string): void {
    if (!PREFETCH || navigationPending() || initialStreamPending() || isNavigationPath(fp) || prefetched[fp] || cachedPage(fp, true)) {
      return;
    }
    if (currentShell() && !isFullHydration()) {
      prefetchShellPage(fp);
      dlog("prefetch: shell partial prefetched", { fp });
      return;
    }
    const l = document.createElement("link");
    l.rel = "prefetch";
    l.href = fp;
    l.as = "document";
    document.head.appendChild(l);
    prefetched[fp] = l;
    dlog("prefetch: <link rel=prefetch> injected", { fp });
  }

  function schedulePrefetch(a: HTMLAnchorElement | null, immediate: boolean): void {
    if (!PREFETCH || !a || navigationPending() || initialStreamPending()) return;
    if (a.hasAttribute("data-no-prefetch") || a.hasAttribute("data-no-spa")) return;
    const href = a.getAttribute("href");
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
    if (a.target === "_blank" || a.hasAttribute("download")) return;
    try {
      const url = new URL(href, location.href);
      if (!eligible(url)) return;
      if (url.pathname.match(/\.(pdf|zip|gz|tar|png|jpg|jpeg|gif|svg|ico|woff2?)$/i)) return;
      const fp = url.pathname + url.search;
      if (isNavigationPath(fp)) return;
      if (prefetched[fp] || cachedPage(fp, true)) {
        dlog("prefetch: already prefetched", { fp });
        return;
      }
      clearTimeout(prefetchTimer);
      if (immediate) {
        executePrefetch(fp);
      } else {
        prefetchTimer = setTimeout(() => {
          executePrefetch(fp);
        }, 45);
      }
    } catch {
      // Ignore malformed hrefs
    }
  }

  // Prefetch on pointerdown (0ms), hover (45ms, cancel on leave), and focusin (45ms).
  document.addEventListener("pointerdown", (e: PointerEvent) => {
    if (e.defaultPrevented) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (e.button !== 0 && e.pointerType !== "touch") return;
    schedulePrefetch(findPrefetchAnchor(e.target), true);
  });
  document.addEventListener("mouseover", (e: MouseEvent) => {
    schedulePrefetch(findPrefetchAnchor(e.target), false);
  });
  document.addEventListener("focusin", (e: FocusEvent) => {
    schedulePrefetch(findPrefetchAnchor(e.target), false);
  });
  document.addEventListener("mouseout", () => {
    clearTimeout(prefetchTimer);
  });
  document.addEventListener("focusout", () => {
    clearTimeout(prefetchTimer);
  });
}
