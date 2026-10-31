// server-island.ts — Astro-style Server Islands for bext/PRISM.
// (steal from Astro server islands — see plan/bun-steals/)
//
// THE PROBLEM: today any personalized fragment (logged-in menu, cart count, an
// A/B block) forces the whole route to `force-dynamic` → no ISR caching at all.
//
// THE FIX: keep the page shell aggressively ISR-cached and render the dynamic
// hole separately. `<ServerIsland src="/_frag/user-menu" />` emits a cacheable
// placeholder in the page; on the client a tiny loader fetches `src` (a
// force-dynamic PRISM route that reads the session) and swaps the fragment in.
// So "one personalized block" no longer un-caches the entire page.
//
// Pure framework — no server change. The placeholder is plain HTML baked into
// the ISR-cached page; the loader is a self-guarding inline script (zero-config);
// the fragment is just another PRISM route.

import { safe, SafeHtml } from "./jsx";

export interface ServerIslandProps {
  /** URL of a route/handler that renders this island's HTML fragment
   *  server-side. Typically a force-dynamic PRISM route that reads cookies. */
  src: string;
  /** Named partial in the same route. The route must still authenticate the
   * request, then return its HTML inside `data-bext-fragment="name"`. */
  fragment?: string;
  /** Optional props passed to `src` as a `?__props=` query param. NOT encrypted
   *  — the fragment route must treat them as untrusted; read the session for
   *  anything sensitive. (Encryption is a planned hardening.) */
  props?: Record<string, unknown>;
  /** HTML shown until the fragment loads (a skeleton/spinner). */
  fallback?: SafeHtml | string;
  /** When to fetch: "load" (default), "visible" (on scroll-into-view), or
   *  "idle" (requestIdleCallback). */
  on?: "load" | "visible" | "idle";
}

function escAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** URL-safe encode of props JSON. URLSearchParams performs the URL decoding. */
export function encodeServerIslandProps(props: Record<string, unknown>): string {
  return encodeURIComponent(JSON.stringify(props));
}

// One lifecycle for full loads, SPA swaps and nested islands. Keep incomplete
// elements in the map so a navigation can cancel observers, idle jobs and fetches.
// Completed/error elements are marked, so repeated scans never refetch them.
const LOADER = `<script>(function(){
  if(window.__bextSI===2){window.__bextScanServerIslands();return;}
  window.__bextSI=2;
  var pending=new Map();
  function cancel(el,state){
    if(pending.get(el)!==state)return;
    if(state.controller)state.controller.abort();
    if(state.io)state.io.disconnect();
    if(state.idle!=null&&window.cancelIdleCallback)window.cancelIdleCallback(state.idle);
    pending.delete(el);el.removeAttribute('data-bext-island-state');
  }
  function load(el,state){
    if(pending.get(el)!==state)return;
    if(!el.isConnected){cancel(el,state);return;}
    if(state.controller)return;
    if(state.io){state.io.disconnect();state.io=null;}
    state.idle=null;
    state.controller=new AbortController();
    el.setAttribute('aria-busy','true');
    Promise.resolve().then(function(){
      var url=new URL(el.getAttribute('data-src'),location.href);
      var props=el.getAttribute('data-props');
      if(props)url.searchParams.set('__props',decodeURIComponent(props));
      var fragment=el.getAttribute('data-fragment');
      var headers={'x-bext-server-island':'1'};
      if(fragment)headers['x-bext-fragment']=fragment;
      return fetch(url.href,{headers:headers,credentials:'same-origin',cache:'no-store',signal:state.controller.signal});
    }).then(function(response){
      if(!response.ok||response.redirected)throw new Error('Unavailable server island');
      return response.text();
    }).then(function(html){
      if(!el.isConnected||pending.get(el)!==state)return;
      var fragment=el.getAttribute('data-fragment');
      if(fragment){
        var doc=new DOMParser().parseFromString(html,'text/html');
        var match=Array.from(doc.querySelectorAll('[data-bext-fragment]')).find(function(node){return node.getAttribute('data-bext-fragment')===fragment;});
        if(!match)throw new Error('Missing server island fragment');
        html=match.innerHTML;
      }
      el.innerHTML=html;
      el.setAttribute('data-bext-island-state','ready');
      el.removeAttribute('aria-busy');
      pending.delete(el);
      el.querySelectorAll('script').forEach(function(old){
        var script=document.createElement('script');
        Array.from(old.attributes).forEach(function(attr){script.setAttribute(attr.name,attr.value);});
        script.textContent=old.textContent;
        old.replaceWith(script);
      });
      el.dispatchEvent(new CustomEvent('bext:island-loaded',{bubbles:true}));
    }).catch(function(error){
      if(!el.isConnected||pending.get(el)!==state)return;
      pending.delete(el);
      el.setAttribute('data-bext-island-state','error');
      el.removeAttribute('aria-busy');
      el.querySelectorAll('[data-bext-island-loading]').forEach(function(node){node.hidden=true;});
      el.querySelectorAll('[data-bext-island-error]').forEach(function(node){node.hidden=false;});
      el.dispatchEvent(new CustomEvent('bext:island-error',{bubbles:true}));
    });
  }
  function scan(){
    pending.forEach(function(state,el){if(!el.isConnected)cancel(el,state);});
    document.querySelectorAll('bext-server-island').forEach(function(el){
      if(el.hasAttribute('data-bext-island-state'))return;
      var state={};pending.set(el,state);el.setAttribute('data-bext-island-state','pending');
      var on=el.getAttribute('data-on');
      if(on==='visible'&&window.IntersectionObserver){
        state.io=new window.IntersectionObserver(function(entries){
          if(entries.some(function(entry){return entry.isIntersecting;}))load(el,state);
        });
        state.io.observe(el);
      }else if(on==='idle'&&window.requestIdleCallback){
        state.idle=window.requestIdleCallback(function(){load(el,state);});
      }else load(el,state);
    });
  }
  window.__bextScanServerIslands=scan;
  document.addEventListener('bext:navigated',scan);
  document.addEventListener('bext:island-loaded',scan);
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',scan,{once:true});else scan();
})();</script>`;

/**
 * Render a server island: a cacheable placeholder + a deferred client fetch of
 * `src`. The enclosing page stays ISR-cacheable; the fragment loads dynamically.
 */
export function ServerIsland(p: ServerIslandProps): SafeHtml {
  const fb =
    p.fallback == null ? "" : typeof p.fallback === "string" ? p.fallback : String(p.fallback);
  const propsAttr = p.props ? ` data-props="${escAttr(encodeServerIslandProps(p.props))}"` : "";
  const fragmentAttr = p.fragment ? ` data-fragment="${escAttr(p.fragment)}"` : "";
  const on = p.on === "visible" || p.on === "idle" ? p.on : "load";
  return safe(
    `<bext-server-island data-src="${escAttr(p.src)}" data-on="${on}"${propsAttr}${fragmentAttr}>${fb}</bext-server-island>` +
      LOADER,
  );
}

/** Optional: emit the loader once in a layout instead of relying on the
 *  per-island self-guarding copy (identical guard, so mixing is safe). */
export function serverIslandScript(): SafeHtml {
  return safe(LOADER);
}

/** Rendering hint only: never replaces a route's session/scope/permission gate. */
export function isServerIslandRequest(request: { headers: { get(name: string): string | null } }, fragment: string): boolean {
  return request.headers.get("x-bext-server-island") === "1" && request.headers.get("x-bext-fragment") === fragment;
}

/** Server-side helper for the FRAGMENT route: decode `?__props=` back to an
 *  object (returns `{}` when absent/invalid). */
export function readServerIslandProps(search: URLSearchParams | string): Record<string, unknown> {
  const raw =
    typeof search === "string"
      ? new URLSearchParams(search).get("__props")
      : search.get("__props");
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
