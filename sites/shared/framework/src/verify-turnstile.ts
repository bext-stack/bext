export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export type TurnstileResult = "verified" | "invalid" | "unavailable";

/** Validate every token with Cloudflare; hostname and action bind its purpose.
 * The provider enforces the five-minute lifetime and single use. */
export async function verifyTurnstileToken(input: {
  token: string; siteKey: string; secret: string; hostname: string; action: string; clientIp?: string;
}, fetcher: typeof fetch = fetch): Promise<TurnstileResult> {
  if (!input.siteKey || !input.secret) return "unavailable";
  if (!input.token || input.token.length > 2048) return "invalid";
  const ip = (input.clientIp || "").trim();
  try {
    const response = await fetcher(TURNSTILE_VERIFY_URL, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: input.secret, response: input.token,
        ...(/^[0-9a-f:.]{3,64}$/i.test(ip) ? { remoteip: ip } : {}) }),
      redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return "unavailable";
    const result = await response.json();
    return result?.success === true && result.hostname === input.hostname &&
      result.action === input.action ? "verified" : "invalid";
  } catch { return "unavailable"; }
}
