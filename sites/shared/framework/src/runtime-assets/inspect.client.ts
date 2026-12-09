interface InspectWindow extends Window {
  __bextInspectReady?: boolean;
}

export default function bootInspect(version: number): void {
  try {
    const win = window as unknown as InspectWindow;
    if (win.__bextInspectReady) return;
    win.__bextInspectReady = true;
    function send(): void {
      try {
        const msg = {
          type: "bext:inspect-ready",
          v: version,
          ts: Date.now(),
          href: String(location.href || ""),
          phase: "phase-1-noop",
        };
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(msg, "*");
        }
      } catch {
        // Ignore cross-origin postMessage errors
      }
    }
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", send, { once: true });
    } else {
      send();
    }
  } catch {
    // Keep inspect handshake strictly non-fatal
  }
}
