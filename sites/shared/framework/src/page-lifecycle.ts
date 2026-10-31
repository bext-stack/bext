/** Opt-in lifecycle for classic page scripts in server-rendered applications.
 * The shell installs the bootstrap before page scripts; resources belong to the
 * current content element, not to the document that survives a soft navigation.
 * No eval, global API patching, or cancellation of submitted mutations.
 */
import { asAsyncIterable, type Renderable, SafeHtml } from "./jsx";

const ARGUMENTS = "window,globalThis,self,document,fetch,setTimeout,setInterval,clearTimeout,clearInterval,requestAnimationFrame,cancelAnimationFrame,MutationObserver,IntersectionObserver,location";

export function pageScript(source: string, key = ""): string {
  const fallback = "window,window,window,document,fetch,setTimeout,setInterval,clearTimeout,clearInterval,window.requestAnimationFrame.bind(window),window.cancelAnimationFrame.bind(window),window.MutationObserver,window.IntersectionObserver,location";
  return `(window.__bextPage?window.__bextPage.run:function(fn){fn(${fallback});})(function(${ARGUMENTS}){\n${source}\n},${JSON.stringify(key)});`;
}

/** Transform trusted SSR markup only. JSON and module scripts keep their own
 * semantics. External classic scripts are loaded in document order and execute
 * only while their originating content is still mounted. */
export function scopePageScripts(html: string): string {
  return html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (tag, attrs: string, source: string) => {
    const type = /\btype\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1]?.toLowerCase();
    if (type && type !== "text/javascript" && type !== "application/javascript") return tag;
    if (/\bdata-bext-(?:runtime|page)\b/i.test(attrs)) return tag;
    const src = /\bsrc\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1];
    if (src) {
      // Local vendors share the ordered queue; CDN/integrity scripts retain
      // their native loading/security contract.
      if (!(src.startsWith("/islands/") || src.startsWith("/vendor/")) || /\b(?:integrity|nomodule)\b/i.test(attrs)) return tag;
      const url = JSON.stringify(src.replace(/&amp;/g, "&")).replace(/</g, "\\u003c");
      return `<script data-bext-page>window.__bextPage.load(${url},document.currentScript,${src.startsWith("/vendor/")});</script>`;
    }
    return `<script${attrs} data-bext-page>${pageScript(source)}</script>`;
  });
}

/** Keep the synchronous fast path and preserve asynchronous page streaming.
 * Buffer only incomplete script tags, including a tag split across chunks. */
export function scopedPageContent(content: Renderable): string | AsyncIterable<string> {
  if (content == null || typeof content === "boolean") return "";
  if (typeof content === "string" || typeof content === "number" || content instanceof SafeHtml) return scopePageScripts(String(content));
  return (async function* () {
    let buffer = "";
    for await (const chunk of asAsyncIterable(content)) {
      buffer += chunk;
      const lower = buffer.toLowerCase();
      let keep = buffer.length, cursor = 0;
      while (cursor < buffer.length) {
        const open = lower.indexOf("<script", cursor);
        if (open < 0) break;
        const close = lower.indexOf("</script", open);
        const end = close < 0 ? -1 : lower.indexOf(">", close);
        if (end < 0) { keep = open; break; }
        cursor = end + 1;
      }
      if (keep === buffer.length) {
        const suffix = /<(?:s(?:c(?:r(?:i(?:p(?:t)?)?)?)?)?)?$/i.exec(buffer);
        if (suffix) keep = suffix.index;
      }
      if (keep) yield scopePageScripts(buffer.slice(0, keep));
      buffer = buffer.slice(keep);
    }
    if (buffer) yield scopePageScripts(buffer);
  })();
}

export function pageLifecycleBody(): string { return BOOTSTRAP; }

const BOOTSTRAP = `(function(){
  if(window.__bextPage)return;
  var scopes=new WeakMap(),current=null,vendors=new Set();
  var nativeFetch=window.fetch.bind(window);
  // Each abandoned chain must become unreachable; a shared pending promise retains its reactions.
  function pending(){return new Promise(function(){});}
  function rootOf(script){return script&&script.closest('main')||document.querySelector('main');}
  function scopeFor(root){
    if(!root||!root.isConnected)return null;
    var hit=scopes.get(root);if(hit)return hit;
    var cleanups=[],reads=new Set(),globals=new Map(),keys=new Set(),alive=true,queue=Promise.resolve();
    function guard(p){return Promise.resolve(p).then(function(v){return alive?v:pending();},function(e){if(!alive)return pending();throw e;});}
    function listen(target,type,fn,opts){
      if(!alive)return;
      target.addEventListener(type,fn,opts);
      cleanups.push(function(){target.removeEventListener(type,fn,opts);});
    }
    function timer(kind,fn,ms,args){
      if(!alive)return 0;
      var id=window[kind](function(){if(alive)fn.apply(window,args);},ms);
      cleanups.push(function(){(kind==='setInterval'?window.clearInterval:window.clearTimeout)(id);});
      return id;
    }
    function timeout(fn,ms){return timer('setTimeout',fn,ms,[].slice.call(arguments,2));}
    function interval(fn,ms){return timer('setInterval',fn,ms,[].slice.call(arguments,2));}
    function frame(fn){
      if(!alive)return 0;
      var id=window.requestAnimationFrame(function(t){if(alive)fn(t);});
      cleanups.push(function(){window.cancelAnimationFrame(id);});return id;
    }
    function observer(Ctor){
      if(!Ctor)return undefined;
      return function(fn){var args=[].slice.call(arguments,1);var o=new (Function.prototype.bind.apply(Ctor,[null,function(){if(alive)fn.apply(this,arguments);}].concat(args)))();cleanups.push(function(){o.disconnect();});return o;};
    }
    function request(input,options){
      if(!alive)return pending();
      var method=String(options&&options.method||input&&input.method||'GET').toUpperCase();
      var read=method==='GET'||method==='HEAD',init=Object.assign({},options),controller=null,signal=init.signal||input&&input.signal,remove=null;
      if(read){
        controller=new AbortController();reads.add(controller);init.signal=controller.signal;
        if(signal){var abort=function(){controller.abort(signal.reason);};if(signal.aborted)abort();else{signal.addEventListener('abort',abort,{once:true});remove=function(){signal.removeEventListener('abort',abort);};}}
      }
      function release(){if(controller)reads.delete(controller);if(remove)remove();}
      return guard(nativeFetch(input,init).then(function(response){
        if(!alive){release();return pending();}
        return new Proxy(response,{get:function(target,key){
          var value=Reflect.get(target,key,target);
          if(typeof value!=='function')return value;
          if(['json','text','blob','arrayBuffer','formData'].indexOf(key)>=0)return function(){
            return guard(value.apply(target,arguments).catch(function(error){if(controller&&controller.signal.aborted&&!signal?.aborted)return pending();throw error;}).finally(release));
          };
          return value.bind(target);
        }});
      },function(error){release();if(controller&&controller.signal.aborted&&!signal?.aborted)return pending();throw error;}));
    }
    // Location's methods are non-configurable in browsers: a Proxy cannot
    // replace them. A facade also prevents a stale callback redirecting a new page.
    var loc={assign:function(url){if(alive){if(window.__bextNavigate)window.__bextNavigate(url);else window.location.assign(url);}},
      replace:function(url){if(alive){if(window.__bextNavigate)window.__bextNavigate(url,{replace:true});else window.location.replace(url);}},
      reload:function(){if(alive){if(window.bextReload)window.bextReload();else window.location.reload();}},
      toString:function(){return window.location.href;}};
    ['href','origin','protocol','host','hostname','port','pathname','search','hash'].forEach(function(key){Object.defineProperty(loc,key,{
      get:function(){return window.location[key];},set:function(value){if(alive){if(key==='href')loc.assign(value);else window.location[key]=value;}}
    });});
    var doc=new Proxy(document,{get:function(target,key){
      if(key==='addEventListener')return function(type,fn,opts){listen(target,type,fn,opts);};
      var value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
    },set:function(target,key,value){if(alive)Reflect.set(target,key,value,target);return true;}});
    var win=new Proxy(window,{get:function(target,key){
      if(key==='document')return doc;if(key==='location')return loc;if(key==='fetch')return request;
      if(key==='setTimeout')return timeout;if(key==='setInterval')return interval;if(key==='requestAnimationFrame')return frame;
      if(key==='MutationObserver')return mutation;if(key==='IntersectionObserver')return intersection;
      if(key==='addEventListener')return function(type,fn,opts){listen(target,type,fn,opts);};
      var value=Reflect.get(target,key,target);return typeof value==='function'&&/^(?:alert|confirm|prompt|scroll|open|close|matchMedia|clear|cancel)/.test(String(key))?value.bind(target):value;
    },set:function(target,key,value){
      if(!alive)return true;
      if(key==='location'){loc.href=value;return true;}
      if(!globals.has(key))globals.set(key,{before:Object.getOwnPropertyDescriptor(target,key),value:value});else globals.get(key).value=value;
      Reflect.set(target,key,value,target);return true;
    }});
    var mutation=observer(window.MutationObserver),intersection=observer(window.IntersectionObserver);
    var scope={root:root,get alive(){return alive;},run:function(fn,key){
      if(!alive||!root.isConnected||key&&keys.has(key))return;
      if(key)keys.add(key);
      fn(win,win,win,doc,request,timeout,interval,window.clearTimeout.bind(window),window.clearInterval.bind(window),frame,window.cancelAnimationFrame.bind(window),mutation,intersection,loc);
    },onDispose:function(fn){if(alive)cleanups.push(fn);else fn();},load:function(url,script,vendor){
      if(vendor&&vendors.has(url))return;
      var body=request(url,{cache:'default'}).then(function(r){if(!r.ok)throw Error('Script '+r.status);return r.text();});
      // Observe rejection immediately even when an earlier script is still loading.
      body.catch(function(){});
      queue=queue.then(function(){return body;}).then(function(code){
        if(!alive||!script.isConnected)return;
        var node=document.createElement('script');node.setAttribute('data-bext-page','');
        node.textContent=vendor?code:'window.__bextPage.run(function(${ARGUMENTS}){\\n'+code+'\\n});';
        script.replaceWith(node);if(vendor)vendors.add(url);
      }).catch(function(error){if(alive){console.error('[bext page script]',error);document.dispatchEvent(new CustomEvent('bext:script-error',{detail:{url:url}}));}});
    },cancelReads:function(){reads.forEach(function(c){c.abort();});reads.clear();},dispose:function(){
      if(!alive)return;alive=false;scope.cancelReads();
      cleanups.splice(0).forEach(function(clean){try{clean();}catch(e){}});
      globals.forEach(function(entry,key){if(window[key]!==entry.value)return;try{if(entry.before)Object.defineProperty(window,key,entry.before);else delete window[key];}catch(e){}});globals.clear();
    }};
    scopes.set(root,scope);current=scope;return scope;
  }
  window.__bextPage={run:function(fn,key){var scope=scopeFor(rootOf(document.currentScript));if(scope)scope.run(fn,key);},
    load:function(url,script,vendor){var scope=scopeFor(rootOf(script));if(scope)scope.load(url,script,vendor);},
    onDispose:function(fn){var scope=scopeFor(rootOf(document.currentScript));if(scope)scope.onDispose(fn);},
    dispose:function(){if(current)current.dispose();current=null;},
    cancelReads:function(){if(current)current.cancelReads();}};
  window.addEventListener('pagehide',function(e){if(!e.persisted)window.__bextPage.dispose();});
})();`;
