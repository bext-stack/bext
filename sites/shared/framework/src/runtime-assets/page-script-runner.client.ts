import type { BextRuntimeWindow } from "./client-config.client";

export default function runPageScript(fn: (...args: unknown[]) => void, key: string): void {
  if ((window as unknown as BextRuntimeWindow).__bextPage) {
    (window as unknown as BextRuntimeWindow).__bextPage!.run(fn, key);
    return;
  }
  fn(
    window,
    window,
    window,
    document,
    fetch,
    setTimeout,
    setInterval,
    clearTimeout,
    clearInterval,
    window.requestAnimationFrame.bind(window),
    window.cancelAnimationFrame.bind(window),
    window.MutationObserver,
    window.IntersectionObserver,
    location,
  );
}
