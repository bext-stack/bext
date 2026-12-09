interface BextIslandElement extends HTMLElement {
  __bextHydrated?: boolean;
  __bextFire?: () => void;
}

interface IslandModule {
  mount?: (el: HTMLElement, props: Record<string, unknown>) => void;
}

export default function bootIslandLoader(basePath: string): void {
  function hydrate(el: BextIslandElement): void {
    if (el.__bextHydrated) return;
    el.__bextHydrated = true;
    const n = el.dataset.component;
    let p: Record<string, unknown> = {};
    try {
      p = JSON.parse(el.dataset.props || "{}") as Record<string, unknown>;
    } catch {
      // Fall back to empty props
    }
    import(basePath + "/" + n + ".js")
      .then((m: IslandModule) => {
        if (m && m.mount) m.mount(el, p);
      })
      .catch((e: unknown) => {
        console.warn("Island " + n + ":", e);
      });
  }

  const els = document.querySelectorAll("bext-island") as NodeListOf<BextIslandElement>;
  if (!("IntersectionObserver" in window)) {
    els.forEach(hydrate);
    return;
  }

  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        const el = en.target as BextIslandElement;
        if (el.__bextFire) el.__bextFire();
        else hydrate(el);
      });
    },
    { rootMargin: "200px" },
  );

  const EV = ["focusin", "pointerover", "touchstart"] as const;
  const OPT: AddEventListenerOptions = { once: true, passive: true, capture: true };

  els.forEach((el) => {
    if (el.dataset.eager != null) {
      hydrate(el);
      return;
    }
    function fire(): void {
      EV.forEach((t) => {
        el.removeEventListener(t, fire, OPT);
      });
      io.unobserve(el);
      hydrate(el);
    }
    el.__bextFire = fire;
    EV.forEach((t) => {
      el.addEventListener(t, fire, OPT);
    });
    io.observe(el);
  });
}
