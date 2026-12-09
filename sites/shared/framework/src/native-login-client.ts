/**
 * Progressive enhancement for PRISM password-login forms.
 *
 * It discovers the existing server-rendered form, so sites keep their own
 * presentation and no-JS POST fallback. Routes opt into the JSON contract by
 * honoring Accept: application/json.
 *
 * Browser source lives in real `*.client.ts` and `*.css` files under
 * `./runtime-assets/`:
 *   - `native-login-legacy-core.client.ts` + `native-login-legacy.css`
 *   - `native-login-inklura-core.client.ts` + `native-login-inklura.css` + `native-login-busy.css`
 *   - `native-login-inklura.client.ts`
 *   - `native-login.client.ts`
 */
import {
  NATIVE_LOGIN_INKLURA_RUNTIME_JS,
  NATIVE_LOGIN_RUNTIME_JS,
} from "./runtime-assets/generated/manifest";

/** Shared native password/OTP flow; passkeys use the common branded OIDC RP. */
export const INKLURA_LOGIN_CLIENT_SCRIPT = NATIVE_LOGIN_INKLURA_RUNTIME_JS;

export const NATIVE_LOGIN_CLIENT_SCRIPT = NATIVE_LOGIN_RUNTIME_JS;
