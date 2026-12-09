// Host-only SDK transport. Never import into browser or PRISM bundles.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const VALID_APP = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
let installedToken;
let installedCaller;
function validateApp(app) {
  if (typeof app !== 'string' || !VALID_APP.test(app)) throw new Error('Invalid SDK app identity');
  return app;
}
function credential(app) {
  validateApp(app);
  const env = process.env;
  const token = env.__BEXT_SDK_TOKEN || env.BEXT_SDK_TOKEN;
  const caller = env.__BEXT_SITE || env.__BEXT_SDK_CALLER_SITE || env.BEXT_SDK_CALLER_SITE || env.BEXT_APP_ID;
  // Credentials injected by the platform are authoritative. Credentials we
  // loaded ourselves are reread so file rotation reaches long-lived workers.
  if (token && token !== installedToken) {
    if (!caller) throw new Error('SDK token has no authoritative caller identity');
    validateApp(caller);
    if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid SDK credential');
    return { caller_site: caller, token, injected: true };
  }
  const fileCaller = token && token === installedToken ? installedCaller : app;
  let value;
  try {
    value = JSON.parse(readFileSync(join(env.BEXT_SDK_CREDENTIALS_DIR || '/run/bext-sdk/credentials', `${fileCaller}.json`), 'utf8'));
  } catch {
    throw new Error(`Scoped SDK credential unavailable for ${app}`);
  }
  if (!value || typeof value !== 'object' || value.caller_site !== fileCaller || typeof value.token !== 'string' || !/^[a-f0-9]{64}$/.test(value.token)) {
    throw new Error(`Invalid scoped SDK credential for ${app}`);
  }
  return value;
}
export function sdkHostHeaders(appId) {
  const value = credential(appId);
  return { 'Content-Type': 'application/json', 'X-Bext-App-Id': appId,
    'X-Bext-Caller-Site': value.caller_site, 'X-Bext-Sdk-Token': value.token };
}
export function installSdkHostAuth(appId) {
  const value = credential(appId);
  if (value.caller_site !== appId) throw new Error('Cannot replace an injected SDK caller identity');
  process.env.__BEXT_SDK_CALLER_SITE = value.caller_site;
  process.env.BEXT_SDK_CALLER_SITE = value.caller_site;
  process.env.__BEXT_SDK_TOKEN = value.token;
  process.env.BEXT_SDK_TOKEN = value.token;
  if (!value.injected) {
    delete process.env.__BEXT_SITE;
    process.env.BEXT_APP_ID = value.caller_site;
    installedToken = value.token;
    installedCaller = value.caller_site;
  }
}
export async function sdkHostPost(appId, path, body, base = 'http://127.0.0.1/__bext/sdk') {
  const url = new URL(base);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) || url.username || url.password || url.search || url.hash) {
    throw new Error('SDK base must be an HTTP loopback URL');
  }
  if (!/^\/[a-z][a-z0-9/-]*$/.test(path)) throw new Error('Invalid SDK endpoint');
  const response = await fetch(`${base.replace(/\/$/, '')}${path}`, { method: 'POST',
    headers: sdkHostHeaders(appId), body: JSON.stringify(body), signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!response.ok) throw new Error(`SDK ${path} failed (HTTP ${response.status})`);
  return response.json();
}

// For a long-lived host process that imports a site's render-side libraries
// (which build their own `X-Bext-App-Id` requests): present this process's
// scoped credential on every loopback `/__bext/sdk/*` call, the way the
// native bridge does for a render. The caller identity is always `appId`;
// the credential is reread per call, so key rotation needs no restart.
export function installSdkHostFetch(appId) {
  validateApp(appId);
  sdkHostHeaders(appId); // fail at startup when the credential is missing
  const inner = globalThis.fetch;
  if (inner.__bextSdkHostFetch) return;
  const wrapped = function (input, init) {
    let url;
    try {
      url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    } catch {
      return inner(input, init);
    }
    if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) || !url.pathname.startsWith('/__bext/sdk/')) {
      return inner(input, init);
    }
    const headers = new Headers(typeof input === 'object' && !(input instanceof URL) ? input.headers : undefined);
    if (init && init.headers) new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    const auth = sdkHostHeaders(appId);
    headers.set('X-Bext-Caller-Site', auth['X-Bext-Caller-Site']);
    headers.set('X-Bext-Sdk-Token', auth['X-Bext-Sdk-Token']);
    // A redirect response cannot choose the recipient of a site credential.
    return inner(input, { ...init, headers, redirect: 'error' });
  };
  wrapped.__bextSdkHostFetch = true;
  if (typeof inner.preconnect === 'function') wrapped.preconnect = inner.preconnect.bind(inner);
  globalThis.fetch = wrapped;
}
