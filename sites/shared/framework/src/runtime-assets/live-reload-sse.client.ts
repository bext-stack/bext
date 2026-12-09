import type { ClientRuntimeConfig } from "./client-config.client";
import { softReload } from "./soft-reload.client";

export default function bootLiveReloadSse(cfg: ClientRuntimeConfig): void {
  function connectSSE(): void {
    let es: EventSource;
    try {
      es = new EventSource(cfg.sse);
    } catch {
      return;
    }
    es.addEventListener("reload", (e: Event) => {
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
      setTimeout(connectSSE, 3000);
    };
  }
  connectSSE();
}
