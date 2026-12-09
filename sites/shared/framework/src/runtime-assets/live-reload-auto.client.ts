import type { ClientRuntimeConfig } from "./client-config.client";
import { softReload } from "./soft-reload.client";

export default function bootLiveReloadAuto(cfg: ClientRuntimeConfig): void {
  let sseOk = false;
  let polling = false;

  function startPoll(): void {
    if (polling) return;
    polling = true;
    console.log("[bext] SSE unavailable — using polling for live reload");
    let lastEtag: string | null = null;
    setInterval(() => {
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
    }, cfg.pollMs);
  }

  function connectSSE(): void {
    let es: EventSource;
    try {
      es = new EventSource(cfg.sse);
    } catch {
      startPoll();
      return;
    }
    es.addEventListener("reload", (e: Event) => {
      sseOk = true;
      let d: { build_ms?: number | string } = {};
      try {
        d = JSON.parse((e as MessageEvent).data) as { build_ms?: number | string };
      } catch {
        d = {};
      }
      softReload(cfg.sel, "Server rebuilt (" + (d.build_ms || "?") + "ms)");
    });
    es.onerror = () => {
      es.close();
      if (!sseOk) startPoll();
      else setTimeout(connectSSE, 3000);
    };
  }
  connectSSE();
}
