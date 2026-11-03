import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { OAuth, discover } from '../server/oauth.js';

/** A tiny app that speaks the MCP sign-in spec: metadata, client registration, PKCE codes and refresh. */
function fakeApp() {
  const codes = new Map();
  const server = http.createServer(async (req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    const body = await new Promise((r) => { let s = ''; req.on('data', (d) => (s += d)).on('end', () => r(s)); });
    const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (url.pathname === '/mcp') {
      res.writeHead(401, { 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
      return res.end();
    }
    if (url.pathname === '/.well-known/oauth-protected-resource/mcp') return json(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['read'] });
    if (url.pathname === '/.well-known/oauth-authorization-server') return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register` });
    if (url.pathname === '/register') return json(201, { client_id: 'client-1', ...JSON.parse(body) });
    if (url.pathname === '/token') {
      const p = new URLSearchParams(body);
      if (p.get('grant_type') === 'authorization_code') {
        const want = codes.get(p.get('code'));
        const got = crypto.createHash('sha256').update(p.get('code_verifier')).digest('base64url');
        if (!want || want !== got) return json(400, { error: 'invalid_grant' });
        return json(200, { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 60 });
      }
      if (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === 'refresh-1') return json(200, { access_token: 'access-2', expires_in: 3600 });
      return json(400, { error: 'invalid_grant' });
    }
    res.writeHead(404);
    res.end();
  });
  server.issue = (challenge) => {
    const code = crypto.randomBytes(8).toString('hex');
    codes.set(code, challenge);
    return code;
  };
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

test('connect by signing in: discover, register, PKCE code for tokens, then refresh', async () => {
  const app = await fakeApp();
  const base = `http://127.0.0.1:${app.address().port}`;
  try {
    const found = await discover(`${base}/mcp`);
    assert.equal(found.as.registration_endpoint, `${base}/register`);

    const oauth = new OAuth({ redirectUri: 'http://localhost:4317/oauth/callback' });
    const page = new URL(await oauth.start('demo', `${base}/mcp`));
    assert.equal(page.origin + page.pathname, `${base}/authorize`);
    assert.equal(page.searchParams.get('client_id'), 'client-1');
    assert.equal(page.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(page.searchParams.get('resource'), `${base}/mcp`);

    const code = app.issue(page.searchParams.get('code_challenge'));
    const { connectorId, grant } = await oauth.finish({ code, state: page.searchParams.get('state') });
    assert.equal(connectorId, 'demo');
    assert.equal(grant.accessToken, 'access-1');
    assert.equal(grant.refreshToken, 'refresh-1');

    // The same state can't be used twice.
    await assert.rejects(oauth.finish({ code, state: page.searchParams.get('state') }), /expired/);

    const renewed = await oauth.refresh(grant);
    assert.equal(renewed.accessToken, 'access-2');
    assert.equal(renewed.refreshToken, 'refresh-1', 'keeps the refresh token when the app does not send a new one');
  } finally {
    app.close();
  }
});
