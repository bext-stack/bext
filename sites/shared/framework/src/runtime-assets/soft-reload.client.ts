import type { BextHmrGlobal } from "./client-config.client";

export function softReload(sel: string, reason: string): void {
  console.log("[bext] " + reason + " — refreshing");
  const getHmr = (): BextHmrGlobal | undefined =>
    (globalThis as unknown as { __bextHmr?: BextHmrGlobal }).__bextHmr;

  fetch(location.pathname, { headers: { "X-Bext-Nav": "1", "Cache-Control": "no-cache" } })
    .then((r) => r.text())
    .then((html) => {
      const doc = new DOMParser().parseFromString(html, "text/html");
      // Update external stylesheets (cache-busted URLs)
      doc.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
        const href = link.getAttribute("href");
        if (!document.querySelector('link[href="' + href + '"]')) {
          document.head.appendChild(link.cloneNode());
        }
      });
      // Remove old stylesheets not in new doc
      document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
        const href = link.getAttribute("href");
        if (!doc.querySelector('link[href="' + href + '"]')) link.remove();
      });
      // Update inline styles
      const ns = doc.querySelectorAll("style:not([data-bext-runtime])");
      const os = document.querySelectorAll("style:not([data-bext-runtime])");
      os.forEach((s, i) => {
        if (ns[i]) s.textContent = ns[i].textContent;
      });
      // Swap content
      const nc = doc.querySelector(sel);
      const oc = document.querySelector(sel);
      if (nc && oc) {
        try {
          const h1 = getHmr();
          if (h1 && h1.snapshot) h1.snapshot();
        } catch {}
        oc.replaceWith(nc);
        try {
          const hr = getHmr();
          if (hr && hr.remountIslands) hr.remountIslands();
        } catch {}
        try {
          document.dispatchEvent(new CustomEvent("bext:navigated", { detail: { path: location.pathname } }));
        } catch {}
      } else {
        try {
          const h2 = getHmr();
          if (h2 && h2.snapshot) h2.snapshot();
        } catch {}
        location.reload();
      }
    })
    .catch(() => {
      try {
        const h3 = getHmr();
        if (h3 && h3.snapshot) h3.snapshot();
      } catch {}
      location.reload();
    });
}
