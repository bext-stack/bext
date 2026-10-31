/** One public entry point. Published scenarios and their readiness come from
 * this host's versioned catalogue; callers never provision their own demos. */
export const PUBLIC_DEMO_ORIGIN = "https://demo.inklura.fr";
export function publicDemoHref(industry?: string): string {
  return PUBLIC_DEMO_ORIGIN + (industry && /^[a-z-]{3,50}$/.test(industry) ? "/?industry=" + encodeURIComponent(industry) : "/");
}
