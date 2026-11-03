import crypto from 'node:crypto';

/**
 * "Connect" with a sign-in window, the way Claude connects apps: no tokens or URLs to paste.
 * It follows the MCP authorization spec: find the app's sign-in server from the MCP server's
 * metadata, register this office as a client on the fly, then run the browser sign-in with PKCE.
 * Tokens come back to /oauth/callback on this Mac and are kept in the Keychain with the connector.
 */

const TIMEOUT = 10_000;
const PENDING_MS = 10 * 60 * 1000;
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function getJson(url) {
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Well-known URLs for an issuer or resource, path-aware first (RFC 8414 / RFC 9728), then at the root. */
function wellKnown(base, name) {
  const u = new URL(base);
  const p = u.pathname.replace(/\/$/, '');
  return [...new Set([p && p !== '/' ? `${u.origin}/.well-known/${name}${p}` : null, `${u.origin}/.well-known/${name}`].filter(Boolean))];
}

/** Where to sign in for this MCP server, and how to register. */
export async function discover(mcpUrl) {
  let metaUrl = null;
  try {
    const res = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Mirage Labs', version: '1.0' } } }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    metaUrl = /resource_metadata="([^"]+)"/.exec(res.headers.get('www-authenticate') ?? '')?.[1] ?? null;
  } catch (err) {
    throw new Error(`Could not reach the app (${err.message})`);
  }
  let resource = null;
  for (const u of [metaUrl, ...wellKnown(mcpUrl, 'oauth-protected-resource')].filter(Boolean)) {
    resource = await getJson(u);
    if (resource) break;
  }
  const issuer = resource?.authorization_servers?.[0] ?? new URL(mcpUrl).origin;
  let as = null;
  for (const u of [...wellKnown(issuer, 'oauth-authorization-server'), ...wellKnown(issuer, 'openid-configuration')]) {
    as = await getJson(u);
    if (as?.authorization_endpoint && as?.token_endpoint) break;
    as = null;
  }
  if (!as) throw new Error('This app does not offer sign-in for outside apps yet. Use a token instead.');
  if (!as.registration_endpoint) throw new Error('This app only lets pre-approved apps sign in. Use a token instead.');
  return { resource: resource?.resource ?? mcpUrl, scopes: resource?.scopes_supported ?? as.scopes_supported ?? [], as };
}

async function register(as, redirectUri) {
  const res = await fetch(as.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'Mirage Labs',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!res.ok) throw new Error(`The app would not register this office (${res.status}): ${(await res.text()).slice(0, 160)}`);
  const reg = await res.json();
  if (!reg.client_id) throw new Error('The app did not give this office a client id');
  return { clientId: reg.client_id, clientSecret: reg.client_secret ?? null };
}

async function tokenRequest(endpoint, params, clientSecret) {
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  if (clientSecret) headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(params.client_id)}:${encodeURIComponent(clientSecret)}`).toString('base64')}`;
  const res = await fetch(endpoint, { method: 'POST', headers, body: new URLSearchParams(params), signal: AbortSignal.timeout(TIMEOUT) });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = Object.fromEntries(new URLSearchParams(text));
  }
  if (!res.ok || !body.access_token) throw new Error(body.error_description || body.error || `Sign-in failed (${res.status})`);
  return body;
}

const toGrant = (t, ctx, previous = {}) => ({
  accessToken: t.access_token,
  refreshToken: t.refresh_token ?? previous.refreshToken ?? null,
  expiresAt: t.expires_in ? Date.now() + Number(t.expires_in) * 1000 : null,
  clientId: ctx.clientId,
  clientSecret: ctx.clientSecret ?? null,
  tokenEndpoint: ctx.tokenEndpoint,
  resource: ctx.resource,
});

export class OAuth {
  constructor({ redirectUri }) {
    this.redirectUri = redirectUri;
    this.pending = new Map();
  }

  /** Starts a sign-in for one connector. Returns the URL to open in the browser. */
  async start(connectorId, mcpUrl, { clientId, clientSecret } = {}) {
    const { resource, scopes, as } = await discover(mcpUrl);
    const client = clientId ? { clientId, clientSecret } : await register(as, this.redirectUri);
    const verifier = b64url(crypto.randomBytes(32));
    const state = b64url(crypto.randomBytes(24));
    for (const [k, p] of this.pending) if (Date.now() - p.at > PENDING_MS) this.pending.delete(k);
    this.pending.set(state, { connectorId, verifier, at: Date.now(), clientId: client.clientId, clientSecret: client.clientSecret, tokenEndpoint: as.token_endpoint, resource });
    const url = new URL(as.authorization_endpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', client.clientId);
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('code_challenge', b64url(crypto.createHash('sha256').update(verifier).digest()));
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('state', state);
    url.searchParams.set('resource', resource);
    if (scopes.length) url.searchParams.set('scope', scopes.join(' '));
    return url.toString();
  }

  /** The browser came back from the app's sign-in page. Swaps the code for tokens. */
  async finish({ code, state, error, error_description: why }) {
    const p = this.pending.get(String(state ?? ''));
    if (!p || Date.now() - p.at > PENDING_MS) throw new Error('This sign-in link has expired. Click Connect again.');
    this.pending.delete(String(state));
    if (error) throw Object.assign(new Error(why || (error === 'access_denied' ? 'You cancelled the sign-in.' : error)), { connectorId: p.connectorId });
    const t = await tokenRequest(p.tokenEndpoint, {
      grant_type: 'authorization_code',
      code: String(code ?? ''),
      redirect_uri: this.redirectUri,
      client_id: p.clientId,
      code_verifier: p.verifier,
      resource: p.resource,
    }, p.clientSecret);
    return { connectorId: p.connectorId, grant: toGrant(t, p) };
  }

  /** A fresh access token from the refresh token, when the old one is close to running out. */
  async refresh(grant) {
    if (!grant?.refreshToken) throw new Error('Signed out. Click Reconnect to sign in again.');
    const t = await tokenRequest(grant.tokenEndpoint, {
      grant_type: 'refresh_token',
      refresh_token: grant.refreshToken,
      client_id: grant.clientId,
      resource: grant.resource,
    }, grant.clientSecret);
    return toGrant(t, grant, grant);
  }
}

/** True when the token runs out within the next few minutes. */
export const expiresSoon = (grant, ms = 5 * 60 * 1000) => Boolean(grant?.expiresAt && grant.expiresAt - Date.now() < ms);
