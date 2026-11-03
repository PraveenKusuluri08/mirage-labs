#!/usr/bin/env node
/**
 * Stdio MCP server for Personal Assistants. Forwards tool calls to the office
 * on loopback; send and checkout wait there until the CEO approves.
 */
const URL = process.env.OFFICE_ASSISTANT_URL;
const TOKEN = process.env.OFFICE_ASSISTANT_TOKEN;
const AGENT = process.env.OFFICE_ASSISTANT_AGENT || '';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

if (process.stdout._handle?.setBlocking) process.stdout._handle.setBlocking(true);

const TOOLS = [
  {
    name: 'email_list',
    description: 'List unread Gmail messages (from, subject, date, snippet). Never send mail with this tool.',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    name: 'email_search',
    description: 'Search the Gmail inbox. Returns matching messages. Does not send.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] },
  },
  {
    name: 'email_read',
    description: 'Read one message body by id from email_list or email_search.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'email_request_send',
    description: 'Ask the CEO to approve sending this email. Blocks until they approve or decline. Never send any other way.',
    inputSchema: {
      type: 'object',
      properties: { to: { type: 'string' }, subject: { type: 'string' }, body: { type: 'string' } },
      required: ['to', 'subject', 'body'],
    },
  },
  {
    name: 'purchase_request_approval',
    description: 'Ask the CEO to approve a checkout. Pass merchant, items, and the exact total. Blocks until they decide. Do not click pay before this returns approved.',
    inputSchema: {
      type: 'object',
      properties: {
        merchant: { type: 'string' },
        items: { type: 'string' },
        amountUsd: { type: 'number' },
      },
      required: ['merchant', 'items', 'amountUsd'],
    },
  },
];

function write(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function callOffice(method, args) {
  if (!URL || !TOKEN) throw new Error('Assistant MCP is missing OFFICE_ASSISTANT_URL or token');
  const res = await fetch(URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ method, params: { ...args, agentId: AGENT } }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Office returned ${res.status}`);
  return data;
}

async function handle(msg) {
  if (msg.method === 'server/discover') {
    write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'server/discover is not used; initialize instead' } });
    return;
  }
  if (msg.method === 'initialize') {
    const requested = msg.params?.protocolVersion;
    write({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: PROTOCOLS.includes(requested) ? requested : '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'assistant', version: '1.0.0' },
      },
    });
    return;
  }
  if (msg.method === 'notifications/initialized' || msg.method === 'initialized') return;
  if (msg.method === 'tools/list') {
    write({ jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } });
    return;
  }
  if (msg.method === 'tools/call') {
    const name = msg.params?.name;
    const args = msg.params?.arguments ?? {};
    try {
      const result = await callOffice(name, args);
      write({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] } });
    } catch (err) {
      write({
        jsonrpc: '2.0',
        id: msg.id,
        result: { content: [{ type: 'text', text: err.message }], isError: true },
      });
    }
    return;
  }
  if (msg.method === 'ping') {
    write({ jsonrpc: '2.0', id: msg.id, result: {} });
    return;
  }
  if (msg.id != null) write({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Unknown method ${msg.method}` } });
}

let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const split = buf.indexOf('\r\n\r\n');
    if (split === -1) {
      const nl = buf.indexOf('\n');
      if (nl !== -1 && buf[0] === 0x7b) {
        try {
          const msg = JSON.parse(buf.slice(0, nl).toString('utf8'));
          buf = buf.slice(nl + 1);
          handle(msg);
          continue;
        } catch {
          break;
        }
      }
      break;
    }
    const header = buf.slice(0, split).toString('utf8');
    const m = header.match(/Content-Length:\s*(\d+)/i);
    if (!m) {
      buf = buf.slice(split + 4);
      continue;
    }
    const len = Number(m[1]);
    const start = split + 4;
    if (buf.length < start + len) break;
    try {
      handle(JSON.parse(buf.slice(start, start + len).toString('utf8')));
    } catch {}
    buf = buf.slice(start + len);
  }
});
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();
