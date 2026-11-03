import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { AbortError, classifyError } from './claudeRunner.js';

export const CODEX_BIN = process.env.CODEX_BIN || 'codex';

/** Used when `codex debug models` cannot be read. Kept in the same order the CLI lists them. */
export const CODEX_MODEL_FALLBACK = [
  { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', note: 'latest workhorse for coding and everyday work' },
  { id: 'gpt-6-astra', label: 'GPT-6-Astra', note: 'frontier intelligence for the hardest work' },
  { id: 'gpt-6-sol', label: 'GPT-6-Sol', note: 'previous generation workhorse' },
  { id: 'gpt-6-luna', label: 'GPT-6-Luna', note: 'fast and affordable for easier tasks' },
  { id: 'gpt-5.6-sol', label: 'GPT-5.6-Sol', note: 'older workhorse' },
  { id: 'gpt-5.6-terra', label: 'GPT-5.6-Terra', note: 'older balanced model' },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna', note: 'older fast model' },
];

function parseCodexModels(out) {
  const line = String(out).split('\n').find((l) => l.startsWith('{"models"'));
  if (!line) return CODEX_MODEL_FALLBACK;
  try {
    const data = JSON.parse(line);
    const list = (data.models || [])
      .filter((m) => m.visibility === 'list' && m.slug)
      .map((m) => ({
        id: m.slug,
        label: m.display_name || m.slug,
        note: String(m.description || '').replace(/\.$/, '').slice(0, 90),
      }));
    return list.length ? list : CODEX_MODEL_FALLBACK;
  } catch {
    return CODEX_MODEL_FALLBACK;
  }
}

/** Models the signed-in Codex CLI will actually accept. Falls back to the last known list. */
export function listCodexModels() {
  return new Promise((resolve) => {
    let out = '';
    let child;
    let settled = false;
    const finish = (models) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(models);
    };
    const timer = setTimeout(() => {
      child?.kill();
      finish(parseCodexModels(out));
    }, 8000);
    try {
      child = spawn(CODEX_BIN, ['debug', 'models'], { env: codexEnv(null), stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      finish(CODEX_MODEL_FALLBACK);
      return;
    }
    child.stdout.on('data', (d) => {
      if (out.length < 2_000_000) out += d;
    });
    child.on('error', () => finish(CODEX_MODEL_FALLBACK));
    child.on('close', () => finish(parseCodexModels(out)));
  });
}

/**
 * Environment for a `codex` child. API keys are stripped so the CLI uses the
 * ChatGPT subscription cached in CODEX_HOME (default ~/.codex).
 */
export function codexEnv(account) {
  const env = { ...process.env };
  if (!process.env.OFFICE_ALLOW_API_KEY) {
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
  }
  if (account?.configDir) env.CODEX_HOME = account.configDir;
  return env;
}

function toml(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Turns the Claude MCP json config (assistant + connectors) into a Codex profile the exec can load. */
function writeAssistantProfile(mcpConfig, env) {
  const home = env.CODEX_HOME || path.join(os.homedir(), '.codex');
  if (!fs.existsSync(home)) return null;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(mcpConfig, 'utf8'));
  } catch {
    return null;
  }
  const lines = [];
  for (const [name, server] of Object.entries(parsed.mcpServers ?? {})) {
    if (server.url) {
      lines.push(`[mcp_servers.${toml(name)}]`, `url = ${toml(server.url)}`, '');
      const headers = Object.entries(server.headers ?? {});
      if (headers.length) lines.push(`[mcp_servers.${toml(name)}.http_headers]`, ...headers.map(([k, v]) => `${toml(k)} = ${toml(v)}`), '');
      continue;
    }
    if (!server.command) continue;
    lines.push(
      `[mcp_servers.${toml(name)}]`,
      `command = ${toml(server.command)}`,
      `args = [${(server.args ?? []).map(toml).join(', ')}]`,
      '',
      `[mcp_servers.${toml(name)}.env]`,
      ...Object.entries(server.env ?? {}).map(([k, v]) => `${k} = ${toml(v)}`),
      '',
    );
  }
  if (!lines.length) return null;
  const file = path.join(home, 'office.config.toml');
  fs.writeFileSync(file, lines.join('\n'), { mode: 0o600 });
  return 'office';
}

function itemText(item) {
  if (!item) return '';
  if (typeof item.text === 'string') return item.text;
  if (typeof item.message === 'string') return item.message;
  if (Array.isArray(item.content)) {
    return item.content.map((c) => (typeof c === 'string' ? c : c.text || '')).join('\n');
  }
  return '';
}

function toolFromItem(item) {
  const type = item.type || item.kind || '';
  if (type === 'command_execution' || type === 'shell' || type === 'local_shell_call') {
    return { name: 'Bash', input: { command: item.command || item.cmd || '' }, result: item.aggregated_output || item.output || '' };
  }
  if (type === 'web_search' || type === 'web_search_call') {
    return { name: 'WebSearch', input: { query: item.query || itemText(item) }, result: itemText(item) || 'Search finished' };
  }
  if (type === 'file_change' || type === 'apply_patch') {
    const file = item.changes?.[0]?.path || item.path || 'a file';
    return { name: 'Edit', input: { file_path: file }, result: `Updated ${file}` };
  }
  if (type.includes('mcp') || type === 'tool_call' || type === 'function_call') {
    const name = item.tool || item.name || item.server || 'tool';
    return { name, input: item.arguments || item.input || {}, result: itemText(item) || item.output || '' };
  }
  return null;
}

/** Codex strict output schemas reject objects that omit additionalProperties: false. */
function strictSchema(schema) {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(strictSchema);
  const out = { ...schema };
  if (out.type === 'object') {
    out.additionalProperties = false;
    if (out.properties) {
      out.properties = Object.fromEntries(Object.entries(out.properties).map(([k, v]) => [k, strictSchema(v)]));
    }
  }
  if (out.items) out.items = strictSchema(out.items);
  for (const key of ['anyOf', 'oneOf', 'allOf']) if (Array.isArray(out[key])) out[key] = out[key].map(strictSchema);
  return out;
}

/**
 * One headless Codex turn on the ChatGPT subscription.
 * Same result shape as runClaude: { text, structured, costUsd, durationMs, numTurns, model }.
 */
export function runCodex({
  prompt,
  system,
  tools = [],
  model,
  effort,
  schema,
  cwd,
  account,
  mcpConfig,
  chrome,
  onEvent = () => {},
  signal,
}) {
  const env = codexEnv(account);
  const writes = tools.some((t) => ['Write', 'Edit', 'Bash'].includes(t));
  const args = [
    'exec',
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    '--color', 'never',
    '--sandbox', writes ? 'workspace-write' : 'read-only',
    '-c', 'approval_policy="never"',
  ];
  if (model) args.push('--model', model);
  if (effort && ['low', 'medium', 'high'].includes(effort)) args.push('-c', `model_reasoning_effort="${effort}"`);
  const profile = mcpConfig ? writeAssistantProfile(mcpConfig, env) : null;
  if (profile) args.push('--profile', profile);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'office-codex-'));
  let schemaFile = null;
  const outFile = path.join(tmp, 'last.txt');
  if (schema) {
    schemaFile = path.join(tmp, 'schema.json');
    fs.writeFileSync(schemaFile, JSON.stringify(strictSchema(schema)));
    args.push('--output-schema', schemaFile);
  }
  args.push('--output-last-message', outFile, '-');

  const fullPrompt = [
    system || '',
    chrome ? 'Browser checkout is not available on the ChatGPT engine. Fill nothing that requires paying, and use purchase_request_approval before any spend.' : '',
    prompt || '',
  ].filter(Boolean).join('\n\n');

  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError());
    const child = spawn(CODEX_BIN, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    let lastText = '';
    let stderr = '';
    let failed = '';
    let structured = null;
    const started = Date.now();
    const onAbort = () => child.kill('SIGTERM');
    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdin.on('error', () => {});
    child.stdin.end(fullPrompt);
    onEvent({ kind: 'system', text: `Session started · ChatGPT${model ? ` · ${model}` : ''}`, model: model || 'chatgpt' });

    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.msg?.type) msg = msg.msg;
      if (msg.type === 'error' || msg.type === 'turn.failed') {
        failed = msg.error?.message || msg.message || msg.error || 'Codex turn failed';
        return;
      }
      const item = msg.item;
      if (!item || (msg.type !== 'item.started' && msg.type !== 'item.completed' && msg.type !== 'item.updated')) return;
      if (item.type === 'agent_message' || item.type === 'message') {
        const text = itemText(item);
        if (text && msg.type === 'item.completed') {
          lastText = text;
          onEvent({ kind: 'text', text });
        }
        return;
      }
      if (item.type === 'reasoning') {
        const text = itemText(item);
        if (text && msg.type === 'item.completed') onEvent({ kind: 'thinking', text });
        return;
      }
      const tool = toolFromItem(item);
      if (!tool) return;
      const id = item.id || `codex_${crypto.randomBytes(3).toString('hex')}`;
      if (msg.type === 'item.started') onEvent({ kind: 'tool_use', id, name: tool.name, input: tool.input });
      else if (msg.type === 'item.completed') onEvent({ kind: 'tool_result', toolUseId: id, text: String(tool.result || 'done'), isError: Boolean(item.exit_code && item.exit_code !== 0) });
    });

    child.stderr.on('data', (d) => {
      stderr = (stderr + d).slice(-8000);
    });
    child.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort);
      const missing = err.code === 'ENOENT';
      reject(new Error(missing
        ? 'ChatGPT needs the Codex CLI. Install it with `npm i -g @openai/codex`, then sign in under Settings → Accounts.'
        : `Could not start "${CODEX_BIN}": ${err.message}`));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return reject(new AbortError());
      let fileText = '';
      try { fileText = fs.readFileSync(outFile, 'utf8').trim(); } catch {}
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
      const text = fileText || lastText;
      if (schema && text) {
        try { structured = JSON.parse(text); } catch {}
      }
      if (code !== 0 || failed) {
        const message = failed || stderr.trim() || `codex exited with code ${code}`;
        const err = classifyError(message);
        if (/model_reasoning_effort|unknown config|invalid effort/i.test(message)) err.code = 'EFFORT';
        return reject(err);
      }
      resolve({
        text,
        structured,
        costUsd: 0,
        durationMs: Date.now() - started,
        numTurns: 1,
        model: model || 'chatgpt',
      });
    });
  });
}
