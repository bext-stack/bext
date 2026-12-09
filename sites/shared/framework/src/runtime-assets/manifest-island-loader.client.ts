interface ManifestIslandElement extends HTMLElement {
  __prism?: boolean;
  __bs_mounted?: boolean;
}

interface ManifestIslandModule {
  mount?: () => void;
}

export interface ManifestIslandLoaderConfig {
  rm: Record<string, string>;
  sm: Record<string, string>;
}

export default function bootManifestIslandLoader(cfg: ManifestIslandLoaderConfig): void {
  const { rm, sm } = cfg;
  document.querySelectorAll("bext-island[data-component]").forEach((node) => {
    const el = node as ManifestIslandElement;
    if (el.__prism || el.__bs_mounted) return;
    const n = el.dataset.component;
    if (!n) return;
    const rt = el.dataset.runtime;
    const u = rt === "signals" ? sm[n] : rm[n];
    if (!u) return;
    import(u)
      .then((mod: ManifestIslandModule) => {
        if (mod.mount) mod.mount();
      })
      .catch((e: unknown) => {
        console.error("[bext]", n, e);
      });
  });
}
