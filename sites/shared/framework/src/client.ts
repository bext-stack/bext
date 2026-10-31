/**
 * Client-side runtime for bext template sites.
 *
 * Provides:
 * 1. **Client-side navigation** — intercepts link clicks, fetches HTML,
 *    morphs the page without full reload (like Turbo/PJAX)
 * 2. **Live reload** — listens for server rebuild events via SSE,
 *    refreshes the page when the bundle changes
 * 3. **View transitions** — uses the View Transitions API when available
 *
 * Include in your template:
 * ```tsx
 * import { clientRuntime } from "@bext-stack/framework/client";
 * // In template <body>:
 * {clientRuntime({ liveReload: true })}
 * ```
 */

export interface ClientRuntimeOptions {
  /** Enable client-side navigation (SPA-like link interception). Default: true */
  navigation?: boolean;
  /** Restrict soft navigation to this pathname subtree. Other documents load normally. */
  navigationRoot?: string;
  /** Query keys that change document-owned context and require a full navigation. */
  hardNavigationParams?: string[];
  /** Values already represented by the rendered shell. Matching query values may navigate softly.
   * Capture these on the server; mutable browser cookies may already name a different shell. */
  navigationContext?: Record<string, string>;
  /** Disable speculative requests on private/data-heavy consoles. Default: true. */
  prefetch?: boolean;
  /** Keep the current page and emit bext:navigation-error on failure. Default: false. */
  softErrors?: boolean;
  /** Enable live reload (auto-refresh on server rebuild). Default: false.
   *  - `"sse"` — uses Server-Sent Events (requires realtime feature)
   *  - `"poll"` — polls a version endpoint every few seconds (no server deps)
   *  - `true` — auto-detect: tries SSE, falls back to polling
   *  - `false` — disabled
   */
  liveReload?: boolean | "sse" | "poll";
  /** Polling interval in ms (for "poll" mode). Default: 2000 */
  pollInterval?: number;
  /** CSS selector for the content container to swap. Default: "main" */
  contentSelector?: string;
  /** CSS selector for elements to persist across navigations. Default: "nav, header, footer" */
  persistSelector?: string;
  /** Enable View Transitions API. Default: true */
  viewTransitions?: boolean;
  /** SSE endpoint for live reload events. Default: "/__bext/events?topics=reload" */
  sseEndpoint?: string;
  /** Emit `console.debug` lines from the runtime for diagnosing nav /
   *  prefetch behaviour. Default: false. Enabled output is gated under
   *  the `[bext]` prefix and grouped, so filtering for "bext" in
   *  DevTools shows the full lifecycle of each navigation. */
  debug?: boolean;
}

/**
 * Generate the client-side runtime `<script>` tag.
 *
 * This is a self-contained ~2KB script that runs in the browser.
 * No build step needed — it's injected directly into the HTML.
 */
export function clientRuntime(opts: ClientRuntimeOptions = {}): string {
  const nav = opts.navigation !== false;
  const lr = opts.liveReload;
  const sel = opts.contentSelector ?? "main";
  const vt = opts.viewTransitions !== false;
  const sse = opts.sseEndpoint ?? "/__bext/events?topics=reload";
  const pollMs = opts.pollInterval ?? 2000;

  // Determine reload mode
  const useSSE = lr === "sse" || lr === true;
  const usePoll = lr === "poll" || lr === true;

  let reloadScript = "";
  if (useSSE && usePoll) {
    // Auto-detect: try SSE first, fall back to polling
    reloadScript = LIVE_RELOAD_SSE_WITH_POLL_FALLBACK;
  } else if (useSSE) {
    reloadScript = LIVE_RELOAD_SSE_ONLY;
  } else if (usePoll) {
    reloadScript = LIVE_RELOAD_POLL;
  }

  return `<script data-bext-runtime>${clientRuntimeBody(opts)}</script>`;
}

/**
 * Same as `clientRuntime()` but returns just the JavaScript body (no
 * `<script>` tag wrapper). Use this from React layouts where you want
 * to render a `<script>` element via JSX:
 *
 * ```tsx
 * <script
 *   data-bext-runtime
 *   dangerouslySetInnerHTML={{ __html: clientRuntimeBody({ navigation: true }) }}
 * />
 * ```
 *
 * `<script>` tags inserted via `innerHTML` don't execute, but JSX-rendered
 * `<script>` elements with `dangerouslySetInnerHTML` are emitted as part
 * of the SSR HTML and run on parse like any other inline script.
 */
export function clientRuntimeBody(opts: ClientRuntimeOptions = {}): string {
  const nav = opts.navigation !== false;
  const lr = opts.liveReload;
  const sel = opts.contentSelector ?? "main";
  const vt = opts.viewTransitions !== false;
  const sse = opts.sseEndpoint ?? "/__bext/events?topics=reload";
  const pollMs = opts.pollInterval ?? 2000;
  const debug = !!opts.debug;

  const useSSE = lr === "sse" || lr === true;
  const usePoll = lr === "poll" || lr === true;
  let reloadScript = "";
  if (useSSE && usePoll) reloadScript = LIVE_RELOAD_SSE_WITH_POLL_FALLBACK;
  else if (useSSE) reloadScript = LIVE_RELOAD_SSE_ONLY;
  else if (usePoll) reloadScript = LIVE_RELOAD_POLL;

  return `(function(){
"use strict";
var SEL=${JSON.stringify(sel)},VT=${vt},SSE=${JSON.stringify(sse)},POLL_MS=${pollMs},DEBUG=${debug};
var NAV_ROOT=${JSON.stringify(opts.navigationRoot ?? "")},HARD_PARAMS=${JSON.stringify(opts.hardNavigationParams ?? [])},PREFETCH=${opts.prefetch !== false},SOFT_ERRORS=${!!opts.softErrors};
var NAV_CONTEXT=${JSON.stringify(opts.navigationContext ?? {}).replace(/</g, "\\u003c")};
function dlog(){if(DEBUG)console.debug.apply(console,["[bext]"].concat([].slice.call(arguments)));}
${nav ? NAVIGATE_SCRIPT : ""}
${reloadScript}
})();`;
}

// ─── Client-side Navigation Script ──────────────────────────────────────────

const NAVIGATE_SCRIPT = `
  // Client-side navigation: intercept <a> clicks, fetch HTML, swap content
  var cache={};
  var activeNavigation=null;
  function navEvent(name,nav){try{document.dispatchEvent(new CustomEvent('bext:navigation-'+name,{detail:{path:nav&&nav.path}}));}catch(e){}}
  function isCurrentNavigation(nav){return !nav||(activeNavigation===nav&&!nav.cancelled);}
  function navigationPending(){return activeNavigation&&!activeNavigation.cancelled&&!activeNavigation.settled;}
  // The browser owns the initial HTML stream. Fetch/AbortController cannot
  // cancel it, and its late reveal scripts still target this document's IDs.
  function initialStreamPending(){return document.readyState==="loading"&&!!window.__bextSuspense;}
  function cancelReader(reader){
    if(!reader||!reader.cancel)return;
    try{var done=reader.cancel();if(done&&done.catch)done.catch(function(){});}catch(e){}
  }
  function cancelNavigation(nav){
    if(!nav||nav.cancelled)return;
    nav.cancelled=true;
    if(nav.controller)nav.controller.abort();
    cancelReader(nav.reader);
    navEvent('cancel',nav);
  }
  function discardPrefetch(entry){
    if(!entry||entry.claimed)return;
    entry.discarded=true;
    if(entry.expiryTimer)clearTimeout(entry.expiryTimer);
    if(entry.controller)entry.controller.abort();
    if(entry.response)cancelReader(entry.response.body);
  }
  function clearPrefetchCache(){
    clearTimeout(prefetchTimer);
    Object.keys(cache).forEach(function(path){discardPrefetch(cache[path]);});
    cache={};
  }
  function shellOf(doc){return doc.documentElement&&doc.documentElement.getAttribute("data-bext-shell")||doc.querySelector?.('meta[name="bext-shell"]')?.content||null;}
  function currentShell(){return shellOf(document);}
  function eligible(url){
    if(url.origin!==location.origin)return false;
    if(NAV_ROOT&&url.pathname!==NAV_ROOT&&url.pathname.indexOf(NAV_ROOT+'/')!==0)return false;
    for(var i=0;i<HARD_PARAMS.length;i++){
      var key=HARD_PARAMS[i],values=url.searchParams.getAll(key);
      if(values.length&&(!Object.prototype.hasOwnProperty.call(NAV_CONTEXT,key)||values.some(function(value){return value!==NAV_CONTEXT[key];})))return false;
    }
    return true;
  }
  function isNavigationPath(path){
    return path===location.pathname+location.search||(activeNavigation&&!activeNavigation.cancelled&&activeNavigation.requestPath===path);
  }
  function navigationHeaders(){
    var headers={"X-Bext-Nav":"1"},shell=currentShell();
    if(shell)headers["X-Bext-Shell"]=shell;
    return headers;
  }
  function cachedPage(path){
    var entry=cache[path];
    if(entry&&entry.prefetchUntil&&(entry.prefetchUntil<=Date.now()||entry.prefetchShell!==currentShell())){
      discardPrefetch(entry);
      delete cache[path];return null;
    }
    return entry;
  }

  function navigate(url,push,force){
    var u=new URL(url,location.href);
    var requestPath=u.pathname+u.search;
    var fullPath=requestPath+u.hash;
    // Same-path guard skips a redundant click to the page you're already on. It must NOT
    // apply to popstate: the browser updates location.* to the popped URL BEFORE firing
    // popstate, so fullPath always equals the (already-changed) current location and the
    // guard would skip the swap — leaving the URL changed but the content stale. popstate
    // passes force=1 to re-render.
    if(!force&&fullPath===location.pathname+location.search+location.hash){
      if(navigationPending()&&activeNavigation.path!==fullPath){cancelNavigation(activeNavigation);if(window.__bextPage)return navigate(url,push,true);}
      dlog("navigate: same path, skip",{url:url});return Promise.resolve();
    }
    if(!force&&activeNavigation&&!activeNavigation.cancelled&&activeNavigation.path===fullPath)return activeNavigation.promise;

    var cached=cachedPage(requestPath);
    var hit=!!cached;
    dlog("navigate: starting",{fullPath:fullPath,cache_hit:hit,push:push});

    cancelNavigation(activeNavigation);
    var nav={path:fullPath,requestPath:requestPath,controller:cached&&cached.controller||(typeof AbortController!=="undefined"?new AbortController():null),reader:null,cancelled:false,promise:null};
    activeNavigation=nav;
    if(window.__bextPage)window.__bextPage.cancelReads();
    navEvent('start',nav);
    if(cached){cached.claimed=true;if(cached.expiryTimer)clearTimeout(cached.expiryTimer);delete cache[requestPath];}
    clearPrefetchCache();
    var work;
    // Consume prefetched responses with the same streaming/auth rules as a live fetch.
    if(cached){
      work=cached.then(function(value){
        if(!isCurrentNavigation(nav)){cancelReader(value.body);return;}
        return cached.prefetchShell ? consumeNavigation(value,u,fullPath,push,requestPath,nav) : swap(value,fullPath,push,0,nav);
      });
    }else{
    // Live nav → STREAM the response. A streaming page flushes its shell first, so we swap
    // <main> the moment the shell arrives and resolve Suspense reveals as they stream in —
    // instead of buffering the whole response and waiting on the slowest boundary. A
    // non-streaming page (no shell sentinel) just buffers + swaps once at the end (same as
    // before). Falls back to a buffered swap when ReadableStream/TextDecoder are unavailable.
      work=fetch(requestPath,{headers:navigationHeaders(),cache:currentShell()?"no-store":"default",signal:nav.controller?nav.controller.signal:undefined}).then(function(r){
        return consumeNavigation(r,u,fullPath,push,requestPath,nav);
      });
    }
    nav.promise=work.then(function(){nav.settled=true;if(isCurrentNavigation(nav))navEvent('end',nav);}).catch(function(err){
      if(!isCurrentNavigation(nav))return;
      dlog("navigate: error, falling back to location.href",{url:url,err:String(err)});
      cancelNavigation(nav);
      if(SOFT_ERRORS){navEvent('error',nav);return;}
      location.href=url;
    });
    return nav.promise;
  }

  function consumeNavigation(r,u,fullPath,push,requestPath,nav){
    if(!isCurrentNavigation(nav)){cancelReader(r.body);return;}
    // fetch follows HTTP redirects. A protected-page 302 therefore arrives here as the
    // login page with status 200; swapping only its main would strand it inside the old
    // authenticated chrome and omit login scripts outside main. Cross that document/auth
    // boundary with a hard navigation, carrying the requested fragment that HTTP never sent.
    if(r.redirected){
      var target=new URL(r.url,location.origin);
      // Fragments can contain sensitive UI state. Only carry one to a redirect that
      // remains on this origin, and never replace a fragment chosen by the target.
      if(target.origin===location.origin&&!target.hash&&u.hash)target.hash=u.hash;
      dlog("navigate: response redirected, hard navigation",{from:fullPath,to:target.href});
      cancelReader(r.body);cancelNavigation(nav);
      location.href=target.href;
      return;
    }
    if(!r.ok)throw r;
    if(!r.body||!r.body.getReader||typeof TextDecoder==="undefined"){
      return r.text().then(function(html){
        if(!isCurrentNavigation(nav))return;
        swap(html,fullPath,push,0,nav);
      });
    }
    return streamNav(r,fullPath,push,nav);
  }

  // Stream a navigation response. A streaming page emits a shell-end sentinel comment right
  // after its shell content (before the deferred closing tags and the Suspense reveals). We
  // swap main the instant that sentinel arrives — a SYNC swap (no View Transition) so the
  // placeholder is live before reveals apply — then replace each bext-suspense placeholder
  // with its template as it streams in. No sentinel (a non-streaming page) → buffer and swap
  // once at the end.
  function streamNav(r,path,push,nav){
    var reader=r.body.getReader(),dec=new TextDecoder(),buf="",shellDone=false,applied=false,shellScan=0,closeScan=0,loaderBuf="";
    nav.reader=reader;
    // Markers built from char codes so THIS script (itself part of the served shell) doesn't
    // contain the literals — else indexOf would match our own source. (String concat gets
    // constant-folded back to the literal by the bundler, so fromCharCode for the lt char.)
    var SENT=String.fromCharCode(60,33,45,45)+"bext-shell-end"+String.fromCharCode(45,45,62);
    var TOPEN=String.fromCharCode(60)+'template data-suspense-real="',TCLOSE=String.fromCharCode(60,47)+"template>";
    var LOPEN=String.fromCharCode(60)+'script data-bext-island-loader',LCLOSE=String.fromCharCode(60,47)+'script>';
    function applyLoaders(){
      var start;
      while((start=loaderBuf.indexOf(LOPEN))>=0){
        var end=loaderBuf.indexOf(LCLOSE,start);
        if(end<0){
          loaderBuf=loaderBuf.slice(start);
          if(loaderBuf.length>1048576)throw new Error("Navigation bootstrap exceeds size limit");
          return;
        }
        var parsed=new DOMParser().parseFromString(loaderBuf.slice(start,end+LCLOSE.length),"text/html");
        var script=parsed.querySelector('script[data-bext-island-loader]');
        if(script&&isCurrentNavigation(nav))appendIslandBootstrap(script);
        loaderBuf=loaderBuf.slice(end+LCLOSE.length);
      }
      loaderBuf=loaderBuf.slice(-(LOPEN.length-1));
    }
    function applyReveals(){
      var start;
      while((start=buf.indexOf(TOPEN))>=0){
        if(start){buf=buf.slice(start);closeScan=0;}
        var idEnd=buf.indexOf('"',TOPEN.length);
        var gt=idEnd>=0?buf.indexOf(">",idEnd):-1;
        var close=gt>=0?buf.indexOf(TCLOSE,Math.max(gt,closeScan)):-1;
        if(gt>=0&&close<0)closeScan=Math.max(gt,buf.length-TCLOSE.length+1);
        if(idEnd<0||gt<0||close<0)break; // incomplete → wait for the next chunk
        var id=buf.slice(TOPEN.length,idEnd);
        var ph=document.querySelector('bext-suspense[data-id="'+id+'"]');
        if(ph){var tp=document.createElement("template");tp.innerHTML=buf.slice(gt+1,close);ph.replaceWith(tp.content.cloneNode(true));applied=true;}
        buf=buf.slice(close+TCLOSE.length);closeScan=0;
      }
      // Completed HTML already lives in the DOM. Retain only an unfinished
      // boundary or a marker split across chunks, never the full response.
      if(start<0){buf=buf.slice(-(TOPEN.length-1));closeScan=0;}
    }
    function pump(){
      return reader.read().then(function(res){
        if(!isCurrentNavigation(nav))return;
        var chunk=res.value?dec.decode(res.value,{stream:true}):"";
        if(res.done)chunk+=dec.decode();
        buf+=chunk;
        if(shellDone)loaderBuf+=chunk;
        if(!shellDone){
          var si=buf.indexOf(SENT,shellScan);
          // Scan for reveals only AFTER the sentinel — the shell itself can contain the
          // literal "<template data-suspense-real" (e.g. inside this very runtime's comments),
          // which would otherwise be mis-matched as a reveal.
          if(si>=0){shellDone=true;swap(buf.slice(0,si),path,push,1,nav);buf=buf.slice(si+SENT.length);loaderBuf=buf;}
          else shellScan=Math.max(0,buf.length-SENT.length+1);
        }
        if(!isCurrentNavigation(nav))return;
        if(shellDone){applyReveals();applyLoaders();}
        if(res.done){
          if(!shellDone)swap(buf,path,push,1,nav); // no sentinel → whole response is the shell
          buf="";
          nav.reader=null;
          if(reader.releaseLock)reader.releaseLock();
          if(applied){try{document.dispatchEvent(new CustomEvent("bext:navigated",{detail:{path:location.pathname}}));}catch(e){}}
          return;
        }
        return pump();
      });
    }
    return pump();
  }

  // Metadata-managed <head> tags (what prism-runtime's renderMetadataHtml emits), grouped
  // by key. A key's live tags are made exactly equal (count, order, attributes) to the
  // fetched document's, and a key the new page no longer has is removed. Families that
  // repeat or go together (og:image + og:image:*, twitter:image + twitter:image:*, all
  // hreflang alternates) are one key, replaced as a block. Anything else in <head>
  // (charset, viewport, stylesheets, scripts, JSON-LD, icons, preconnect) is never touched.
  // Only direct <head> children count: a <meta> inside <noscript> is not the page's.
  var HEAD_META=["description","keywords","robots","googlebot","referrer",
    "og:title","og:description","og:url","og:type","og:site_name","og:locale",
    "twitter:card","twitter:title","twitter:description","twitter:site","twitter:creator"];
  function headKey(el){
    var tag=el.tagName.toLowerCase();
    if(tag==="meta"){
      var n=(el.getAttribute("property")||el.getAttribute("name")||"").trim().toLowerCase();
      if(!n)return null;
      if(n==="og:image"||n.indexOf("og:image:")===0)return "og:image";
      if(n==="twitter:image"||n.indexOf("twitter:image:")===0)return "twitter:image";
      return HEAD_META.indexOf(n)>=0?"meta:"+n:null;
    }
    if(tag==="link"){
      var rel=" "+(el.getAttribute("rel")||"").toLowerCase().replace(/\\s+/g," ")+" ";
      if(rel.indexOf(" canonical ")>=0)return "canonical";
      if(rel.indexOf(" alternate ")>=0&&el.hasAttribute("hreflang"))return "hreflang";
    }
    return null;
  }
  function headGroups(head){
    var g={},order=[],kids=head?head.children:[];
    for(var i=0;i<kids.length;i++){
      var k=headKey(kids[i]);
      if(!k)continue;
      if(!g[k]){g[k]=[];order.push(k);}
      g[k].push(kids[i]);
    }
    return {g:g,order:order};
  }
  function sameAttrs(a,b){
    if(a.tagName!==b.tagName||a.attributes.length!==b.attributes.length)return false;
    for(var i=0;i<a.attributes.length;i++){
      if(b.getAttribute(a.attributes[i].name)!==a.attributes[i].value)return false;
    }
    return true;
  }
  function syncHeadMeta(doc){
    var head=document.head;
    if(!head)return;
    var nw=headGroups(doc.head),old=headGroups(head);
    // Keys gone from the new page: drop their live tags.
    for(var i=0;i<old.order.length;i++){
      var k=old.order[i];
      if(nw.g[k])continue;
      for(var j=0;j<old.g[k].length;j++)old.g[k][j].remove();
    }
    for(var a=0;a<nw.order.length;a++){
      var key=nw.order[a],nt=nw.g[key],ot=old.g[key]||[];
      var same=nt.length===ot.length;
      for(var b=0;same&&b<nt.length;b++)same=sameAttrs(nt[b],ot[b]);
      if(same)continue; // unchanged: leave the live nodes alone
      // Insert where the key's first live tag sat (keeps head order), else at the end.
      var ref=ot.length?ot[0]:null;
      for(var c=0;c<nt.length;c++){
        var clone=document.importNode(nt[c],true);
        if(ref)head.insertBefore(clone,ref);else head.appendChild(clone);
      }
      for(var d=0;d<ot.length;d++)ot[d].remove();
    }
  }

  function swap(html,path,push,sync,nav){
    if(!isCurrentNavigation(nav))return;
    var doc=new DOMParser().parseFromString(html,"text/html");
    // Opt-in shells can omit persistent chrome from navigation responses. If the
    // scope/menu/identity changed, replace the document so old chrome cannot linger.
    var oldShell=currentShell();
    var newShell=shellOf(doc);
    if((oldShell||newShell)&&oldShell!==newShell){cancelNavigation(nav);location.href=path;return;}

    // Full-page hydration pages need a hard navigation — SPA swap can't
    // set up hydrateRoot(document). Detect by __BEXT_DATA__ script tag.
    if(doc.getElementById("__BEXT_DATA__")){
      dlog("swap: bail to location.href (target has __BEXT_DATA__)",{path:path});
      cancelNavigation(nav);
      location.href=path;
      return;
    }

    var newContent=doc.querySelector(SEL);
    var oldContent=document.querySelector(SEL);
    if(!newContent||!oldContent){
      dlog("swap: bail to location.href (no content selector match)",{path:path,sel:SEL,has_new:!!newContent,has_old:!!oldContent});
      cancelNavigation(nav);
      location.href=path;
      return;
    }
    dlog("swap: morphing "+SEL,{path:path});

    // Update <head>: title + every metadata-managed tag the PRISM runtime emits.
    var t=doc.querySelector("title");
    if(t)document.title=t.textContent;
    syncHeadMeta(doc);

    // Route-CSS: each route ships its own per-route JIT <style data-bext-css> in <head>.
    // A content-only swap leaves the OLD route-css in place, so a class the new page uses
    // that the previous page didn't (tables/badges/toolbars on a list reached from a card
    // hub) renders unstyled. Swap the live block(s) in — but ATOMICALLY with the content
    // swap (same synchronous block, and INSIDE the View-Transition callback which runs
    // AFTER the "before" snapshot) so the browser never paints OLD content under NEW css.
    // Doing it earlier flashes the still-visible old page unstyled for a frame. (The
    // X-Bext-Nav fetch is a full render, not a partial, so doc carries the new route-css.)
    function applyHeadCss(){
      var ncss=doc.querySelectorAll("style[data-bext-css]");
      if(!ncss.length)return;
      var ocss=document.querySelectorAll("style[data-bext-css]");
      var cref=document.head.querySelector("style:not([data-bext-css]):not([data-bext-shell-css]),link[rel=stylesheet]");
      // A fragment may generate CSS for its main only. Retain the first full
      // document's utilities for persistent chrome, including on non-complete
      // CSS sites; newer route CSS stays later in the cascade. One copy per page.
      // The copy goes before BOTH the old route CSS and the other stylesheets: a page
      // whose route CSS sits at the end of <head> (several streamed blocks) would
      // otherwise leave its .hidden / grid-cols-2 after the next route's
      // md:block / lg:grid-cols-4, which then lose (same specificity, later wins).
      if(oldShell&&newShell===oldShell&&!document.head.querySelector("style[data-bext-shell-css]")){
        var sref=ocss[0];
        if(cref&&(!sref||(cref.compareDocumentPosition(sref)&4)))sref=cref;
        for(var si=0;si<ocss.length;si++){
          var shellCss=ocss[si].cloneNode(true);
          shellCss.removeAttribute("data-bext-css");shellCss.setAttribute("data-bext-shell-css","");
          sref.parentNode.insertBefore(shellCss,sref);
        }
      }
      if(ncss.length===1&&ocss.length===1){
        if(ocss[0].textContent!==ncss[0].textContent)ocss[0].textContent=ncss[0].textContent;
      }else{
        for(var ci=0;ci<ocss.length;ci++)if(ocss[ci].parentNode)ocss[ci].parentNode.removeChild(ocss[ci]);
        // Right after the retained shell CSS when there is one, so the route wins over it.
        var shells=document.querySelectorAll("style[data-bext-shell-css]");
        var last=shells.length?shells[shells.length-1]:null;
        var at=last?last.nextSibling:cref,host=last?last.parentNode:document.head;
        for(var cj=0;cj<ncss.length;cj++){var cn=ncss[cj].cloneNode(true);if(at)host.insertBefore(cn,at);else host.appendChild(cn);}
      }
    }

    // Swap content + route-css together so the page is never styled by the wrong CSS.
    // sync (streamed nav) skips the View Transition: the swap must be synchronous so the
    // Suspense placeholders are live in the DOM before the streamed reveals apply to them.
    if(VT&&document.startViewTransition&&!sync){
      document.startViewTransition(function(){
        if(!isCurrentNavigation(nav))return;
        applyHeadCss();
        if(window.__bextPage)window.__bextPage.dispose();
        oldContent.replaceWith(newContent);
        if(push!==false)history[push==='replace'?'replaceState':'pushState'](null,"",path);
        afterSwap(doc,push);
      });
    }else{
      applyHeadCss();
      if(window.__bextPage)window.__bextPage.dispose();
      oldContent.replaceWith(newContent);
      if(push!==false)history[push==='replace'?'replaceState':'pushState'](null,"",path);
      afterSwap(doc,push);
    }
  }

  function appendIslandBootstrap(s){
    var n=document.createElement("script");
    Array.from(s.attributes).forEach(function(a){n.setAttribute(a.name,a.value);});
    n.textContent=s.textContent;n.setAttribute("data-prism-nav","1");
    document.body.appendChild(n);
  }

  function afterSwap(doc,push){
    if(window.__bextDisposeIslandLoader)window.__bextDisposeIslandLoader();
    // Resolve streamed Suspense boundaries (buffered-swap path). The server emits each
    // boundary's real content as a template[data-suspense-real] AFTER the main content —
    // outside the swapped container — plus an inline swap script that only fires on a hard
    // document load, NOT when we soft-swap main. So apply them here from the fetched doc:
    // replace each bext-suspense placeholder (now live) with its template content. Done BEFORE
    // the script re-run so islands inside resolved content re-init. (No-op without Suspense.)
    if(doc){
      doc.querySelectorAll('template[data-suspense-real]').forEach(function(tpl){
        var sid=tpl.getAttribute('data-suspense-real');
        var ph=document.querySelector('bext-suspense[data-id="'+sid+'"]');
        if(ph)ph.replaceWith(tpl.content.cloneNode(true));
      });
    }

    // Re-run inline scripts in new content
    document.querySelector(SEL)?.querySelectorAll("script").forEach(function(s){
      var n=document.createElement("script");
      Array.from(s.attributes).forEach(function(a){n.setAttribute(a.name,a.value);});
      if(s.src&&!s.type)n.async=false;
      if(s.src)n.src=s.src;else n.textContent=s.textContent;
      if(s.type)n.type=s.type;
      s.replaceWith(n);
    });

    // Clean up old island/hydration scripts from previous navigation
    document.querySelectorAll('script[data-prism-nav]').forEach(function(s){s.remove();});

    // Re-run island + hydration scripts from the full response body
    // (these live outside the content selector, near the end of body)
    if(doc){
      doc.querySelectorAll('script[type="module"],script[data-bext-island-loader]').forEach(function(s){
        if(s.closest(SEL))return;
        // Island loader or full-page hydration entry
        if(s.hasAttribute("data-bext-island-loader")){
          appendIslandBootstrap(s);
        }else if(s.src&&s.src.includes("/_bext/")){
          var n=document.createElement("script");
          n.type="module";n.src=s.src;n.setAttribute("data-prism-nav","1");
          document.body.appendChild(n);
        }else if(s.textContent&&s.textContent.indexOf("bext-island")>-1){
          var n=document.createElement("script");
          n.type="module";n.textContent=s.textContent;n.setAttribute("data-prism-nav","1");
          document.body.appendChild(n);
        }
      });
      // Update __BEXT_DATA__ if present in new page
      var newData=doc.getElementById("__BEXT_DATA__");
      var oldData=document.getElementById("__BEXT_DATA__");
      if(newData){
        if(oldData)oldData.textContent=newData.textContent;
        else{var d=document.createElement("script");d.id="__BEXT_DATA__";d.type="application/json";d.textContent=newData.textContent;document.body.appendChild(d);}
      }else if(oldData){oldData.remove();}
    }

    // Scroll to top on forward navigation (back/forward restores via popstate)
    if(push!==false)window.scrollTo(0,0);
    // Clear prefetch cache on navigation
    clearPrefetchCache();
    // Lifecycle hook: content scripts (syntax highlighting, charts, analytics)
    // re-initialize on this event after a soft navigation. Mirrors Astro's
    // astro:page-load. The event also fires once on initial load (see init).
    try{document.dispatchEvent(new CustomEvent("bext:navigated",{detail:{path:location.pathname+location.search}}));}catch(e){}
  }

  // Detect full-page-hydration pages. PRISM injects a script with
  // id=__BEXT_DATA__ near the end of body, plus a hydration entry script
  // typically pointing at /_bext/. The detection has to run lazily, NOT
  // at init time: this inline runtime is parsed earlier in body than
  // the framework data + entry scripts, so a synchronous check at
  // init would always see them missing. Some frameworks also remove
  // __BEXT_DATA__ after consuming it, so we double-check for the
  // hydration entry too. Re-evaluated on each click.
  function isFullHydration(){
    if(document.getElementById("__BEXT_DATA__"))return true;
    var entries=document.querySelectorAll('script[type="module"][src]');
    for(var i=0;i<entries.length;i++){
      var src=entries[i].getAttribute("src")||"";
      if(src.indexOf("/_bext/")!==-1)return true;
    }
    return false;
  }
  dlog("init",{selector:SEL,view_transitions:VT,location:location.pathname,bext_data_at_init:!!document.getElementById("__BEXT_DATA__")});

  // Intercept link clicks (skip for full-page-hydrated docs, see above).
  document.addEventListener("click",function(e){
    if(e.defaultPrevented||(e.button!=null&&e.button!==0))return;
    var a=e.target.closest&&e.target.closest("a[href]");
    if(!a)return;
    if(isFullHydration()){dlog("click: skip intercept (full hydration page)",{href:a.getAttribute("href")});return;}
    // Escape hatches via attributes: data-no-spa leaves the click alone
    // (full-page reload, used for auth flows + same-origin sub-apps).
    // data-no-prefetch alone disables hover prefetch but still SPA-navs.
    if(a.hasAttribute("data-no-spa")){dlog("click: skip intercept (data-no-spa)",{href:a.getAttribute("href")});return;}
    var href=a.getAttribute("href");
    if(!href||href.startsWith("#")||href.startsWith("mailto:")||href.startsWith("tel:"))return;
    if(a.target==="_blank"||a.hasAttribute("download"))return;
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;

    try{
      var url=new URL(href,location.href);
      if(!eligible(url))return;
      if(url.pathname.match(/\\.(pdf|zip|gz|tar|png|jpg|jpeg|gif|svg|ico|woff2?)$/i))return; // File
    }catch(x){return;}

    // Let native navigation abort an unfinished initial document. Soft swaps
    // are safe once its parser (and ordered defer scripts) have completed.
    if(initialStreamPending()){clearPrefetchCache();return;}
    e.preventDefault();
    dlog("click: SPA intercept",{href:href});
    // Cancel any pending hover-prefetch — otherwise a fast click (under
    // the 65ms prefetch delay) races: click fires its own fetch and
    // populates cache, then the prefetch timer fires and overwrites
    // cache with a duplicate fetch. Two requests for one navigation.
    clearTimeout(prefetchTimer);
    // Save scroll position before navigating
    history.replaceState({scrollY:window.scrollY},"",location.href);
    navigate(href,true);
  });

  // Programmatic filters/saves use the same cancellation and history rules.
  window.__bextNavigate=function(url,options){
    var u=new URL(url,location.href),opts=options||{};
    if(!eligible(u)||initialStreamPending()||isFullHydration()){
      cancelNavigation(activeNavigation);clearPrefetchCache();
      location[opts.replace?'replace':'assign'](u.href);return Promise.resolve();
    }
    history.replaceState(Object.assign({},history.state,{scrollY:window.scrollY}),"",location.href);
    return navigate(u.href,opts.replace?'replace':true,opts.force);
  };

  // Handle back/forward with scroll restoration
  window.addEventListener("popstate",function(e){
    {
      var pending=navigate(location.href,false,true),nav=activeNavigation;
      pending.then(function(){
        if(isCurrentNavigation(nav)&&e.state&&typeof e.state.scrollY==="number")window.scrollTo(0,e.state.scrollY);
      });
    }
  });

  // Shell-aware pages prefetch the same partial used by click navigation. A
  // document prefetch cannot carry X-Bext-Shell, so it renders discarded chrome
  // and cannot reliably satisfy the differently-headered navigation fetch.
  // Keep document prefetch for other pages, including full React hydration.
  // A Response may still be rendering its streamed tail after headers arrive.
  // Retain at most one speculative response, and start none while navigation is
  // loading. Otherwise sweeping the rail can launch many competing server renders.
  // The existing ten-second expiry and shell identity still bound its lifetime.
  function prefetchShellPage(path){
    if(navigationPending()||initialStreamPending())return;
    Object.keys(cache).forEach(cachedPage);
    if(Object.keys(cache).length>=1)return;
    var controller=typeof AbortController!=="undefined"?new AbortController():null;
    var task=fetch(path,{headers:navigationHeaders(),priority:"low",cache:"no-store",signal:controller?controller.signal:undefined}).then(function(r){
      if(task.discarded){cancelReader(r.body);throw new Error("Discarded prefetch");}
      // Hover must never navigate or keep a login/error document as page content.
      if(!r.ok||r.redirected){cancelReader(r.body);throw new Error("Unusable prefetch");}
      // Keep the Response so a click can consume its stream immediately,
      // without waiting for every deferred section to finish buffering.
      task.response=r;
      return r;
    });
    task.controller=controller;
    task.prefetchShell=currentShell();
    task.prefetchUntil=Date.now()+10000;
    cache[path]=task;
    task.expiryTimer=setTimeout(function(){if(cache[path]===task){discardPrefetch(task);delete cache[path];}},10000);
    task.catch(function(){discardPrefetch(task);if(cache[path]===task)delete cache[path];});
  }
  // After a form submission, discard speculative data from before the mutation.
  document.addEventListener("submit",clearPrefetchCache);
  window.addEventListener("pagehide",function(){
    clearPrefetchCache();
    if(activeNavigation)activeNavigation.interrupted=!activeNavigation.settled;
    cancelNavigation(activeNavigation);
  });
  window.addEventListener("pageshow",function(e){if(e.persisted&&activeNavigation&&activeNavigation.interrupted)navigate(location.href,false,1);});
  // Prefetch on hover (after 65ms, cancel on leave). Escape hatches apply to both.
  var prefetchTimer;
  var prefetched={};
  document.addEventListener("mouseover",function(e){
    if(!PREFETCH||navigationPending()||initialStreamPending())return;
    var a=e.target.closest("a[href]");
    if(!a)return;
    if(a.hasAttribute("data-no-prefetch")||a.hasAttribute("data-no-spa"))return;
    var href=a.getAttribute("href");
    if(!href||href.startsWith("#")||a.target==="_blank"||a.hasAttribute("download"))return;
    try{
      var url=new URL(href,location.href);
      if(!eligible(url))return;
      var fp=url.pathname+url.search;
      if(isNavigationPath(fp))return;
      if(prefetched[fp]||cachedPage(fp)){dlog("hover: already prefetched",{fp:fp});return;}
      prefetchTimer=setTimeout(function(){
        if(navigationPending()||initialStreamPending()||isNavigationPath(fp)||prefetched[fp]||cachedPage(fp))return;
        if(currentShell()&&!isFullHydration()){
          prefetchShellPage(fp);
          dlog("hover: shell partial prefetched",{fp:fp});
          return;
        }
        var l=document.createElement("link");
        l.rel="prefetch";
        l.href=fp;
        l.as="document";
        document.head.appendChild(l);
        prefetched[fp]=l;
        dlog("hover: <link rel=prefetch> injected",{fp:fp});
      },65);
    }catch(x){}
  });
  document.addEventListener("mouseout",function(){clearTimeout(prefetchTimer);});
`;

// ─── Live Reload Scripts ────────────────────────────────────────────────────

// Shared: soft-reload function (re-fetch page, swap content + styles)
const SOFT_RELOAD_FN = `
  function softReload(reason){
    console.log("[bext] "+reason+" — refreshing");
    fetch(location.pathname,{headers:{"X-Bext-Nav":"1","Cache-Control":"no-cache"}})
      .then(function(r){return r.text();})
      .then(function(html){
        var doc=new DOMParser().parseFromString(html,"text/html");
        // Update external stylesheets (cache-busted URLs)
        doc.querySelectorAll('link[rel="stylesheet"]').forEach(function(link){
          var href=link.getAttribute("href");
          if(!document.querySelector('link[href="'+href+'"]')){
            document.head.appendChild(link.cloneNode());
          }
        });
        // Remove old stylesheets not in new doc
        document.querySelectorAll('link[rel="stylesheet"]').forEach(function(link){
          var href=link.getAttribute("href");
          if(!doc.querySelector('link[href="'+href+'"]'))link.remove();
        });
        // Update inline styles
        var ns=doc.querySelectorAll("style:not([data-bext-runtime])");
        var os=document.querySelectorAll("style:not([data-bext-runtime])");
        os.forEach(function(s,i){if(ns[i])s.textContent=ns[i].textContent;});
        // Swap content
        var nc=doc.querySelector(SEL),oc=document.querySelector(SEL);
        if(nc&&oc){try{var H1=globalThis.__bextHmr;if(H1)H1.snapshot();}catch(e){}oc.replaceWith(nc);try{var Hr=globalThis.__bextHmr;if(Hr&&Hr.remountIslands)Hr.remountIslands();}catch(e){}try{document.dispatchEvent(new CustomEvent("bext:navigated",{detail:{path:location.pathname}}));}catch(e){}}
        else {try{var H2=globalThis.__bextHmr;if(H2)H2.snapshot();}catch(e){}location.reload();}
      })
      .catch(function(){try{var H3=globalThis.__bextHmr;if(H3)H3.snapshot();}catch(e){}location.reload();});
  }
`;

// Mode 1: SSE only (requires bext realtime feature)
const LIVE_RELOAD_SSE_ONLY = SOFT_RELOAD_FN + `
  function connectSSE(){
    var es;try{es=new EventSource(SSE);}catch(x){return;}
    es.addEventListener("reload",function(e){
      var d;try{d=JSON.parse(e.data);}catch(x){d={};}
      softReload("Server rebuilt ("+(d.build_ms||"?")+"ms)");
    });
    es.onerror=function(){es.close();setTimeout(connectSSE,3000);};
  }
  connectSSE();
`;

// Mode 2: Polling only (no server deps — works everywhere)
const LIVE_RELOAD_POLL = SOFT_RELOAD_FN + `
  // Poll: check ETag/Last-Modified of current page
  var lastEtag=null;
  function pollForChanges(){
    fetch(location.pathname,{method:"HEAD",headers:{"Cache-Control":"no-cache"}})
      .then(function(r){
        var etag=r.headers.get("etag")||r.headers.get("x-bext-render-us")||"";
        if(lastEtag===null){lastEtag=etag;return;}
        if(etag&&etag!==lastEtag){
          lastEtag=etag;
          softReload("Content changed");
        }
      })
      .catch(function(){});
  }
  setInterval(pollForChanges,POLL_MS);
  pollForChanges();
`;

// Mode 3: Auto-detect — try SSE, fall back to polling
const LIVE_RELOAD_SSE_WITH_POLL_FALLBACK = SOFT_RELOAD_FN + `
  var sseOk=false;
  function connectSSE(){
    var es;try{es=new EventSource(SSE);}catch(x){startPoll();return;}
    es.addEventListener("reload",function(e){
      sseOk=true;
      var d;try{d=JSON.parse(e.data);}catch(x){d={};}
      softReload("Server rebuilt ("+(d.build_ms||"?")+"ms)");
    });
    es.onerror=function(){
      es.close();
      if(!sseOk){startPoll();}
      else{setTimeout(connectSSE,3000);}
    };
  }
  var polling=false;
  function startPoll(){
    if(polling)return;polling=true;
    console.log("[bext] SSE unavailable — using polling for live reload");
    var lastEtag=null;
    setInterval(function(){
      fetch(location.pathname,{method:"HEAD",headers:{"Cache-Control":"no-cache"}})
        .then(function(r){
          var etag=r.headers.get("etag")||r.headers.get("x-bext-render-us")||"";
          if(lastEtag===null){lastEtag=etag;return;}
          if(etag&&etag!==lastEtag){lastEtag=etag;softReload("Content changed");}
        }).catch(function(){});
    },POLL_MS);
  }
  connectSSE();
`;

/**
 * Generate a content-hashed URL for cache busting.
 * The hash is computed from the file content at build time.
 */
export function hashedUrl(path: string, hash: string): string {
  const ext = path.lastIndexOf(".");
  if (ext === -1) return `${path}?v=${hash}`;
  return `${path.slice(0, ext)}.${hash}${path.slice(ext)}`;
}
