export interface NativeLoginUser {
  id: string;
  email?: string | null;
  name?: string | null;
  tenant_id?: string | null;
}

export interface NativeLoginTenant {
  id: string;
  name?: string | null;
}

export type NativeLoginResult =
  | { kind: "mfa_required"; proof: string }
  | {
      kind: "success";
      user: NativeLoginUser;
      token?: string;
      sessionId?: string;
    }
  | {
      kind: "tenant_selection_required";
      tenants: NativeLoginTenant[];
      message: string;
    };

interface NativeLoginPayload {
  mfa_required?: boolean;
  status?: string;
  error?: string;
  user?: NativeLoginUser;
  token?: string;
  session_id?: string;
  tenants?: NativeLoginTenant[];
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class NativeLoginError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "NativeLoginError";
  }
}

/**
 * Tenant-aware password authentication against auth-rust.
 *
 * The first request deliberately omits tenant_id so an email attached to
 * several workspaces produces a picker. The selected tenant is then sent on
 * the follow-up request, making the resulting identity deterministic.
 */
interface NativePasswordArgs {
  issuer: string;
  email: string;
  password: string;
  tenantId?: string;
  fetcher?: FetchLike;
  request?: Request;
  complete?: boolean;
  origins?: readonly string[];
}
type LegacyNativeResult = Exclude<NativeLoginResult, {kind: "mfa_required"}>;
export function nativePasswordLogin(args: NativePasswordArgs & {request?: never}): Promise<LegacyNativeResult>;
export function nativePasswordLogin(args: NativePasswordArgs): Promise<NativeLoginResult>;
export async function nativePasswordLogin(args: NativePasswordArgs): Promise<NativeLoginResult> {
  const fetcher = args.fetcher ?? fetch;
  if (args.request) assertNativeOrigin(args.request, args.origins);
  if (args.complete) {
    if (!args.request) throw new NativeLoginError(401, "expired", "Reconnectez-vous.");
    return verifiedNativeLogin(args.request, args.issuer, fetcher);
  }
  const body: Record<string, string> = {
    email: args.email,
    password: args.password,
    redirect_to: "/",
  };
  if (args.tenantId) body.tenant_id = args.tenantId;

  let response: Response;
  try {
    response = await fetcher(args.issuer.replace(/\/$/, "") + "/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new NativeLoginError(
      502,
      "upstream_unreachable",
      "Service d'authentification injoignable. Réessayez dans un instant.",
    );
  }

  let payload: NativeLoginPayload = {};
  try {
    payload = (await response.json()) as NativeLoginPayload;
  } catch {
    // Status mapping below intentionally avoids reflecting upstream content.
  }

  if (!response.ok) {
    if (response.status === 429) {
      throw new NativeLoginError(
        429,
        "locked",
        "Trop de tentatives. Réessayez dans quelques minutes.",
      );
    }
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new NativeLoginError(
        response.status === 400 ? 400 : 401,
        response.status === 400 ? "invalid_request" : "invalid_credentials",
        response.status === 400
          ? "Requête de connexion invalide. Recommencez."
          : "Email ou mot de passe incorrect.",
      );
    }
    throw new NativeLoginError(
      502,
      "upstream_error",
      "Réponse inattendue du service d'authentification. Réessayez dans un instant.",
    );
  }

  if (payload.status === "tenant_selection_required") {
    const tenants = (payload.tenants ?? []).filter(
      (tenant): tenant is NativeLoginTenant => Boolean(tenant?.id),
    );
    if (!tenants.length) {
      throw new NativeLoginError(502, "upstream_error", "La liste des espaces est vide.");
    }
    return {
      kind: "tenant_selection_required",
      tenants,
      message: "Plusieurs espaces sont associés à cette adresse. Choisissez celui à ouvrir.",
    };
  }

  // A primary session is never an application login. Keep its opaque proof in
  // an HttpOnly cookie until auth-rust confirms the second factor.
  if (payload.mfa_required === true) {
    if (!args.request) throw new NativeLoginError(403, "mfa_required", "Validez votre double authentification pour continuer.");
    const proof = (response.headers.get("set-cookie") || "").match(/(?:^|,\s*)auth_session=([A-Za-z0-9_-]{20,512})(?:;|$)/)?.[1];
    if (!proof) throw new NativeLoginError(502, "upstream_error", "Réponse d'authentification incomplète.");
    return { kind: "mfa_required", proof };
  }

  if (!payload.user?.id) {
    throw new NativeLoginError(
      502,
      "upstream_error",
      "Réponse d'authentification incomplète.",
    );
  }
  return {
    kind: "success",
    user: payload.user,
    token: payload.token,
    sessionId: payload.session_id,
  };
}

/** First-party token exchange after full assurance, preserving tenant checks. */
export async function nativeSessionTokens(issuer: string, clientId: string, proof: string | undefined, fetcher: FetchLike = fetch): Promise<{access_token: string; id_token: string}> {
  if (!proof || !/^[A-Za-z0-9_-]{20,512}$/.test(proof)) throw new NativeLoginError(401, "expired", "Reconnectez-vous.");
  let res: Response;
  try {
    res = await fetcher(issuer.replace(/\/$/, "") + "/oauth2/token", {
      method: "POST", headers: {"content-type": "application/x-www-form-urlencoded", accept: "application/json"},
      body: new URLSearchParams({grant_type: "urn:inklura:params:oauth:grant-type:session", client_id: clientId, auth_session: proof, scope: "openid profile email offline_access"}).toString(),
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
  } catch { throw new NativeLoginError(503, "upstream_error", "Service de connexion indisponible. Réessayez."); }
  const tokens = await res.json().catch(() => null);
  if (!res.ok || typeof tokens?.access_token !== "string" || typeof tokens?.id_token !== "string") throw new NativeLoginError(res.status >= 500 ? 503 : 401, "upstream_error", "Connexion refusée. Réessayez.");
  return tokens;
}

const IDENTITY_COOKIE = "__Host-inklura_verification";
const PROOF_PATTERN = /(?:^|;\s*)__Host-inklura_verification=([A-Za-z0-9_-]{20,512})(?:;|$)/;
const verificationCookie = (proof: string) => `${IDENTITY_COOKIE}=${proof}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=300`;

export function assertNativeOrigin(request: Request, origins: readonly string[] = [new URL(request.url).origin]): void {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if ((!origin || !origins.includes(origin)) || (site && !["same-origin", "none"].includes(site))) {
    throw new NativeLoginError(403, "invalid_request", "Requête refusée.");
  }
}

/** Return a pending response without leaking identity/session material. */
export function nativeVerificationRequired(result: Extract<NativeLoginResult, {kind: "mfa_required"}>, request: Request, loginPath = "/auth/login"): Response {
  const headers = { "cache-control": "no-store", "set-cookie": verificationCookie(result.proof) };
  if ((request.headers.get("accept") || "").includes("application/json")) {
    return new Response(JSON.stringify({ok: false, status: "mfa_required"}), {headers: {...headers, "content-type": "application/json"}});
  }
  const next = new URL(loginPath, "https://local.invalid");
  next.searchParams.set("verification", "required");
  return new Response(null, {status: 303, headers: {...headers, location: next.pathname + next.search}});
}

/** Validate full assurance upstream; browser fields never select the user. */
async function verifiedNativeLogin(request: Request, issuer: string, fetcher: FetchLike): Promise<NativeLoginResult> {
  const proof = (request.headers.get("cookie") || "").match(PROOF_PATTERN)?.[1];
  if (!proof) throw new NativeLoginError(401, "expired", "Votre vérification a expiré. Reconnectez-vous.");
  let response: Response;
  try {
    response = await fetcher(issuer.replace(/\/$/, "") + "/api/v1/auth/session", {
      headers: {accept: "application/json", cookie: `auth_session=${proof}`},
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
  } catch { throw new NativeLoginError(503, "upstream_error", "Service de vérification indisponible. Réessayez."); }
  if (!response.ok) throw new NativeLoginError(response.status >= 500 ? 503 : 401, "expired", "Votre vérification a expiré. Reconnectez-vous.");
  const data = await response.json().catch(() => null);
  if (!data?.user?.id || !data.user.tenant_id) throw new NativeLoginError(502, "upstream_error", "Réponse d'authentification incomplète.");
  return {kind: "success", user: data.user, token: proof};
}

/** Same-origin, fixed-action bridge for codes; WebAuthn stays on its shared RP. */
export async function nativeVerification(request: Request, fetcher: FetchLike = fetch, origins?: readonly string[]): Promise<Response> {
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), {status, headers: {"content-type": "application/json", "cache-control": "no-store", "referrer-policy": "no-referrer"}});
  try {
    assertNativeOrigin(request, origins);
    if (request.method !== "POST") return reply({error: "Requête invalide."}, 405);
    const raw = await request.text();
    if (raw.length > 2048) return reply({error: "Requête trop volumineuse."}, 413);
    let data: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return reply({error: "Requête invalide."}, 400);
      data = parsed;
    } catch { return reply({error: "Requête invalide."}, 400); }
    const action = data.action;
    if (action === "clear") {
      const response = reply({ok: true});
      response.headers.set("set-cookie", `${IDENTITY_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`);
      return response;
    }
    if (typeof action !== "string" || !["status", "send", "verify"].includes(action)) return reply({error: "Requête invalide."}, 400);
    const proof = (request.headers.get("cookie") || "").match(PROOF_PATTERN)?.[1];
    if (!proof) return reply({error: "Votre vérification a expiré. Reconnectez-vous."}, 401);
    if (action !== "status" && (typeof data.method !== "string" || !["email", "sms", "totp"].includes(data.method))) return reply({error: "Méthode invalide."}, 400);
    const body = action === "send" ? {method: data.method} : {method: data.method, challenge: String(data.challenge || "").slice(0,80), code: String(data.code || "").slice(0,10), enrollment: false};
    const res = await fetcher("https://auth.inklura.fr/api/v1/auth/factors/" + action, {
      method: action === "status" ? "GET" : "POST",
      headers: {"content-type": "application/json", accept: "application/json", origin: "https://auth.inklura.fr", cookie: `auth_session=${proof}`},
      ...(action === "status" ? {} : {body: JSON.stringify(body)}),
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return reply({error: res.status === 429 ? "Trop de tentatives. Patientez avant de réessayer." : res.status === 401 ? "Votre vérification a expiré. Reconnectez-vous." : res.status >= 500 ? "Service de vérification indisponible. Réessayez." : "Code invalide ou expiré."}, res.status);
    const payload = await res.json();
    if (action === "status") {
      if (typeof payload.mfa_required !== "boolean" || !Array.isArray(payload.methods)) return reply({error: "Réponse de vérification invalide."}, 502);
      return reply({mfa_required: payload.mfa_required, methods: payload.methods.filter((method: string) => ["email", "sms", "totp"].includes(method))});
    }
    if (action === "send" && typeof payload.challenge === "string") return reply({challenge: payload.challenge});
    if (action === "verify" && payload.ok === true) return reply({ok: true});
    return reply({error: "Réponse de vérification invalide."}, 502);
  } catch (error) {
    if (error instanceof NativeLoginError) return reply({error: error.message}, error.status);
    return reply({error: "Service de vérification indisponible. Réessayez."}, 503);
  }
}
