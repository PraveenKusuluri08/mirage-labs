import { spawn } from 'node:child_process';
import readline from 'node:readline';

const PROTOCOL = '2025-06-18';
const CLIENT = { name: 'mirage-labs-office', version: '0.1.0' };

/**
 * Connects to one MCP server just long enough to run initialize + tools/list.
 * Used to test a connector and show which tools it brings, like Claude's connector screen.
 */
export async function listTools(server, { timeoutMs = 90_000 } = {}) {
  return server.type === 'http' || server.type === 'sse' ? listHttp(server, timeoutMs) : listStdio(server, timeoutMs);
}

function listStdio(server, timeoutMs) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(server.command, server.args ?? [], { env: { ...process.env, ...(server.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      return reject(err);
    }
    let stderr = '';
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill('SIGTERM');
      err ? reject(err) : resolve(val);
    };
    const timer = setTimeout(() => finish(new Error(`No answer after ${Math.round(timeoutMs / 1000)}s${stderr ? `: ${stderr.trim().slice(-300)}` : ''}`)), timeoutMs);
    const send = (msg) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
    child.on('error', (err) => finish(new Error(`Could not start "${server.command}": ${err.message}`)));
    child.on('close', (code) => finish(new Error(`The server exited (code ${code})${stderr ? `: ${stderr.trim().slice(-300)}` : ''}`)));
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)));
    child.stdin.on('error', () => {});
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.id === 1) {
        if (msg.error) return finish(new Error(msg.error.message || 'initialize failed'));
        send({ method: 'notifications/initialized' });
        send({ id: 2, method: 'tools/list', params: {} });
      } else if (msg.id === 2) {
        if (msg.error) return finish(new Error(msg.error.message || 'tools/list failed'));
        finish(null, { serverInfo: null, tools: simplify(msg.result?.tools) });
      }
    });
    send({ id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT } });
  });
}

async function listHttp(server, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let session = null;
  const post = async (body) => {
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(server.headers ?? {}) };
    if (session) headers['Mcp-Session-Id'] = session;
    const res = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', ...body }), signal: ctrl.signal });
    session = res.headers.get('mcp-session-id') || session;
    if (res.status === 401 || res.status === 403) throw new Error(`The server refused the credentials (${res.status}). Check the token or header.`);
    if (!res.ok && res.status !== 202) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    if (body.id == null) return null;
    const type = res.headers.get('content-type') || '';
    const text = await res.text();
    if (type.includes('text/event-stream')) {
      for (const line of text.split('\n')) {
        if (!line.startsWith('data:')) continue;
        try {
          const msg = JSON.parse(line.slice(5).trim());
          if (msg.id === body.id) return msg;
        } catch {}
      }
      throw new Error('No reply in the event stream');
    }
    return JSON.parse(text);
  };
  try {
    const init = await post({ id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT } });
    if (init?.error) throw new Error(init.error.message || 'initialize failed');
    await post({ method: 'notifications/initialized' });
    const list = await post({ id: 2, method: 'tools/list', params: {} });
    if (list?.error) throw new Error(list.error.message || 'tools/list failed');
    return { serverInfo: init?.result?.serverInfo ?? null, tools: simplify(list?.result?.tools) };
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`No answer after ${Math.round(timeoutMs / 1000)}s`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const simplify = (tools) => (Array.isArray(tools) ? tools : []).slice(0, 80).map((t) => ({ name: String(t.name), description: String(t.description ?? '').slice(0, 240) }));

/**
 * A lasting connection to one MCP server, for passing calls through (the approval proxy uses this).
 * request(method, params) resolves with the JSON-RPC result or throws its error.
 */
export async function connect(server) {
  return server.type === 'http' || server.type === 'sse' ? connectHttp(server) : connectStdio(server);
}

async function connectStdio(server) {
  const child = spawn(server.command, server.args ?? [], { env: { ...process.env, ...(server.env ?? {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let next = 1;
  let stderr = '';
  let dead = null;
  child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)));
  child.stdin.on('error', () => {});
  const fail = (err) => {
    dead = err;
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
  };
  child.on('error', (err) => fail(new Error(`Could not start "${server.command}": ${err.message}`)));
  child.on('close', (code) => fail(new Error(`The connector stopped (code ${code})${stderr ? `: ${stderr.trim().slice(-300)}` : ''}`)));
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    const w = msg.id != null ? waiting.get(msg.id) : null;
    if (!w) return;
    waiting.delete(msg.id);
    msg.error ? w.reject(new Error(msg.error.message || 'Connector error')) : w.resolve(msg.result);
  });
  const send = (msg) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  const request = (method, params = {}, timeoutMs = 120_000) => new Promise((resolve, reject) => {
    if (dead) return reject(dead);
    const id = next++;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${method} took too long`)); }, timeoutMs);
    waiting.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    send({ id, method, params });
  });
  await request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT }, 90_000);
  send({ method: 'notifications/initialized' });
  return { request, close: () => child.kill('SIGTERM') };
}

async function connectHttp(server) {
  let session = null;
  let next = 1;
  const post = async (body, timeoutMs = 120_000) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(server.headers ?? {}) };
      if (session) headers['Mcp-Session-Id'] = session;
      const res = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', ...body }), signal: ctrl.signal });
      session = res.headers.get('mcp-session-id') || session;
      if (res.status === 401 || res.status === 403) throw new Error(`The connector refused the credentials (${res.status})`);
      if (!res.ok && res.status !== 202) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      if (body.id == null) return null;
      const type = res.headers.get('content-type') || '';
      const text = await res.text();
      let msg = null;
      if (type.includes('text/event-stream')) {
        for (const line of text.split('\n')) {
          if (!line.startsWith('data:')) continue;
          try {
            const m = JSON.parse(line.slice(5).trim());
            if (m.id === body.id) msg = m;
          } catch {}
        }
      } else msg = JSON.parse(text);
      if (!msg) throw new Error('No reply from the connector');
      if (msg.error) throw new Error(msg.error.message || 'Connector error');
      return msg.result;
    } finally {
      clearTimeout(timer);
    }
  };
  const request = (method, params = {}, timeoutMs) => post({ id: next++, method, params }, timeoutMs);
  await request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT }, 90_000);
  await post({ method: 'notifications/initialized' });
  return { request, close: () => {} };
}
