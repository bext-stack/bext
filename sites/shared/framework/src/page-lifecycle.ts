/** Opt-in lifecycle for classic page scripts in server-rendered applications.
 * The shell installs the bootstrap before page scripts; resources belong to the
 * current content element, not to the document that survives a soft navigation.
 * No eval, global API patching, or cancellation of submitted mutations.
 *
 * The browser runtime lives in `./runtime-assets/page-lifecycle.client.ts` and
 * `./runtime-assets/page-script-runner.client.ts`.
 */
import { asAsyncIterable, type Renderable, SafeHtml } from "./jsx";
import { PAGE_LIFECYCLE_ARGUMENTS } from "./runtime-assets/page-lifecycle-args";
import {
  PAGE_LIFECYCLE_RUNTIME_JS,
  PAGE_SCRIPT_RUNNER_FN,
} from "./runtime-assets/generated/manifest";

export function pageScript(source: string, key = ""): string {
  return `${PAGE_SCRIPT_RUNNER_FN}(function(${PAGE_LIFECYCLE_ARGUMENTS}){\n${source}\n},${JSON.stringify(key)});`;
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

export function pageLifecycleBody(): string {
  return PAGE_LIFECYCLE_RUNTIME_JS;
}
