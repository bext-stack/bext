import type { ClientRuntimeConfig } from "./client-config.client";
import { softReload } from "./soft-reload.client";

export default function bootLiveReloadPoll(cfg: ClientRuntimeConfig): void {
  let lastEtag: string | null = null;
  function pollForChanges(): void {
    fetch(location.pathname, { method: "HEAD", headers: { "Cache-Control": "no-cache" } })
      .then((r) => {
        const etag = r.headers.get("etag") || r.headers.get("x-bext-render-us") || "";
        if (lastEtag === null) {
          lastEtag = etag;
          return;
        }
        if (etag && etag !== lastEtag) {
          lastEtag = etag;
          softReload(cfg.sel, "Content changed");
        }
      })
      .catch(() => {});
  }
  setInterval(pollForChanges, cfg.pollMs);
  pollForChanges();
}
