#!/usr/bin/env node
/**
 * Stdio MCP server that stands in front of one connector. Read tools pass straight through.
 * Write tools (send, post, delete, create, push…) first ask the CEO on the office's approval
 * screen and only run once approved. In read-only mode write tools are not offered at all.
 */
import { connect } from '../mcpClient.js';
import { isReadTool } from '../connectors.js';

const OFFICE = process.env.OFFICE_ASSISTANT_URL;
const TOKEN = process.env.OFFICE_ASSISTANT_TOKEN;
const AGENT = process.env.OFFICE_ASSISTANT_AGENT || '';
const CONNECTOR = JSON.parse(process.env.OFFICE_CONNECTOR || '{}');
const UPSTREAM = JSON.parse(process.env.OFFICE_UPSTREAM || '{}');
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

if (process.stdout._handle?.setBlocking) process.stdout._handle.setBlocking(true);
const write = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

let upstream = null;
const up = async () => (upstream ??= await connect(UPSTREAM));

async function askOffice(tool, args) {
  const res = await fetch(OFFICE, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method: 'connector_action', params: { agentId: AGENT, connectorId: CONNECTOR.id, connectorName: CONNECTOR.name, tool, arguments: args } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Office returned ${res.status}`);
  return data;
}

async function handle(msg) {
  if (msg.method === 'initialize') {
    const v = msg.params?.protocolVersion;
    return write({ id: msg.id, result: { protocolVersion: PROTOCOLS.includes(v) ? v : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: CONNECTOR.id || 'connector', version: '1.0.0' } } });
  }
  if (msg.method === 'notifications/initialized' || msg.method === 'initialized') return;
  if (msg.method === 'ping') return write({ id: msg.id, result: {} });
  if (msg.method === 'tools/list') {
    try {
      const res = await (await up()).request('tools/list', msg.params ?? {});
      const tools = (res?.tools ?? []).filter((t) => !CONNECTOR.readOnly || isReadTool(t.name)).map((t) => (isReadTool(t.name) ? t : { ...t, description: `${t.description ?? ''} (Needs the CEO's approval each time; the call waits for it.)`.trim() }));
      return write({ id: msg.id, result: { ...res, tools } });
    } catch (err) {
      return write({ id: msg.id, error: { code: -32603, message: err.message } });
    }
  }
  if (msg.method === 'tools/call') {
    const name = String(msg.params?.name ?? '');
    const args = msg.params?.arguments ?? {};
    const text = (t) => write({ id: msg.id, result: { content: [{ type: 'text', text: t }], isError: true } });
    if (!isReadTool(name)) {
      if (CONNECTOR.readOnly) return text(`${name} changes something, and this connector is read only. Tell the CEO what you wanted to do instead.`);
      try {
        const decision = await askOffice(name, args);
        if (!decision.approved) return text(decision.reason || 'The CEO did not approve this action. Do not try it another way.');
      } catch (err) {
        return text(`Could not get approval: ${err.message}`);
      }
    }
    try {
      const res = await (await up()).request('tools/call', { name, arguments: args }, 300_000);
      return write({ id: msg.id, result: res });
    } catch (err) {
      return text(err.message);
    }
  }
  if (msg.id != null) {
    try {
      const res = await (await up()).request(msg.method, msg.params ?? {});
      write({ id: msg.id, result: res });
    } catch (err) {
      write({ id: msg.id, error: { code: -32601, message: err.message } });
    }
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    try {
      handle(JSON.parse(line));
    } catch {}
  }
});
process.stdin.on('end', () => {
  upstream?.close();
  process.exit(0);
});
